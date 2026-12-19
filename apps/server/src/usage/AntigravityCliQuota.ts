import {
  ProviderDriverKind,
  UsageLimitSourceId,
  type ServerProviderUsageWindow,
  type UsageLimitSourceSnapshot,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as PtyAdapter from "@t3tools/shared/PtyAdapter";
import { resolveNodeExecutable } from "@t3tools/shared/nodeRuntime";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

export const ANTIGRAVITY_CLI_QUOTA_SOURCE_ID = UsageLimitSourceId.make("t3-yan-antigravity-cli");

const bucketSchema = Schema.Struct({
  remaining_fraction: Schema.optional(Schema.Number),
  reset_time: Schema.optional(Schema.String),
  disabled: Schema.optional(Schema.Boolean),
});
const sampleSchema = Schema.Struct({
  quota: Schema.Record(Schema.String, bucketSchema),
  account: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  plan: Schema.optional(Schema.String),
});
const decodeSample = Schema.decodeUnknownOption(Schema.fromJsonString(sampleSchema));
const encodeSettings = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      statusLine: Schema.Struct({
        type: Schema.Literal("command"),
        command: Schema.String,
        enabled: Schema.Boolean,
      }),
      useG1Credits: Schema.Boolean,
    }),
  ),
);

const bucketDefinitions = [
  { id: "gemini-5h", kind: "session", label: "5-hour · Gemini", windowDurationMins: 300 },
  { id: "gemini-weekly", kind: "weekly", label: "Weekly · Gemini", windowDurationMins: 10080 },
  { id: "3p-5h", kind: "session", label: "5-hour · Claude & GPT", windowDurationMins: 300 },
  { id: "3p-weekly", kind: "weekly", label: "Weekly · Claude & GPT", windowDurationMins: 10080 },
] as const;

const sourceBase = (checkedAt: string) =>
  ({
    id: ANTIGRAVITY_CLI_QUOTA_SOURCE_ID,
    kind: "antigravity-cli",
    label: "Antigravity CLI",
    checkedAt,
  }) as const;

/** The documented status-line payload names quota buckets, independently of ACP's model list. */
export function parseAntigravityCliQuota(
  text: string,
  checkedAt: string,
): UsageLimitSourceSnapshot | undefined {
  const decoded = decodeSample(text);
  if (Option.isNone(decoded)) return undefined;
  const { quota, account, plan } = decoded.value;
  const windows: ServerProviderUsageWindow[] = [];
  for (const definition of bucketDefinitions) {
    const bucket = quota[definition.id];
    const fraction = bucket?.remaining_fraction;
    if (
      bucket?.disabled ||
      typeof fraction !== "number" ||
      !Number.isFinite(fraction) ||
      fraction < 0 ||
      fraction > 1
    ) {
      continue;
    }
    const reset = DateTime.make(bucket?.reset_time ?? "");
    // An idle, unused bucket may carry the Unix epoch instead of a reset deadline.
    windows.push({
      ...definition,
      usedPercent: (1 - fraction) * 100,
      ...(Option.isSome(reset) && DateTime.toEpochMillis(reset.value) > 0
        ? { resetsAt: DateTime.formatIso(reset.value) }
        : {}),
    });
  }
  if (windows.length === 0) return undefined;
  return {
    ...sourceBase(checkedAt),
    accounts: [
      {
        id: "Antigravity CLI",
        driver: ProviderDriverKind.make("antigravity"),
        ...(plan?.trim() ? { plan: plan.trim().slice(0, 80) } : {}),
        usageLimits: {
          checkedAt,
          windows,
          credentialFingerprint: "antigravity-cli:" + account,
        },
      },
    ],
  };
}

// The CLI sends a documented statusLine JSON object to stdin. Keep only quota and a
// one-way account identifier; conversation details and other fields never reach T3.
const captureScript = `
const fs = require("node:fs");
const crypto = require("node:crypto");
let data = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => {
  if (data.length + chunk.length > 1024 * 1024) process.exit(1);
  data += chunk;
});
process.stdin.on("end", () => {
  try {
    const value = JSON.parse(data);
    if (value.product !== "antigravity" || typeof value.email !== "string" ||
        !value.email.trim() || !value.quota || typeof value.quota !== "object" ||
        value.agent_state === "authenticating" || value.agent_state === "error") return;
    const quota = {};
    for (const id of ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"]) {
      const bucket = value.quota[id];
      if (!bucket || typeof bucket !== "object") continue;
      const { remaining_fraction, reset_time, disabled } = bucket;
      if (typeof remaining_fraction !== "number" || !Number.isFinite(remaining_fraction)) continue;
      quota[id] = {
        remaining_fraction,
        ...(typeof reset_time === "string" ? { reset_time } : {}),
        ...(typeof disabled === "boolean" ? { disabled } : {}),
      };
    }
    if (!Object.keys(quota).length) return;
    const account = crypto.createHash("sha256").update(value.email.trim().toLowerCase()).digest("hex");
    const filename = process.argv[2];
    const temporary = filename + "." + process.pid;
    fs.writeFileSync(temporary, JSON.stringify({
      quota, account, ...(typeof value.plan_tier === "string" ? { plan: value.plan_tier } : {}),
    }), { mode: 0o600 });
    fs.renameSync(temporary, filename);
  } catch {}
});
`;

const quotePosix = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

export class AntigravityCliQuota extends Context.Reference<{
  readonly read: Effect.Effect<UsageLimitSourceSnapshot | undefined>;
}>("t3/usage/AntigravityCliQuota", {
  defaultValue: () => ({ read: Effect.undefined }),
}) {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pty = yield* PtyAdapter.PtyAdapter;
  const environment = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;

  const read = Effect.gen(function* () {
    // This probe uses the standalone terminal CLI's login. ACP instances are isolated.
    if (platform !== "darwin" && platform !== "linux") return undefined;
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const unavailable = (message: string): UsageLimitSourceSnapshot => ({
      ...sourceBase(checkedAt),
      accounts: [],
      error: message,
    });
    const fallback = path.join(home, ".local", "bin", "agy");
    const onPath = yield* resolveCommandPath("agy", { env: environment });
    const executable =
      onPath ??
      ((yield* fs.exists(fallback).pipe(Effect.orElseSucceed(() => false))) ? fallback : null);
    if (executable === null) return undefined;

    const result = yield* Effect.gen(function* () {
      const runtime = yield* resolveNodeExecutable("Antigravity", environment);
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-yan-agy-quota-" });
      const scriptPath = path.join(directory, "capture.cjs");
      const outputPath = path.join(directory, "quota.json");
      yield* fs.writeFileString(scriptPath, captureScript, { mode: 0o600 });
      const settings = yield* encodeSettings({
        statusLine: {
          type: "command",
          command: [runtime, scriptPath, outputPath].map(quotePosix).join(" "),
          enabled: true,
        },
        useG1Credits: false,
      });
      const env = { ...environment };
      for (const key of [
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "GOOGLE_APPLICATION_CREDENTIALS",
        "GOOGLE_CLOUD_PROJECT",
        "GOOGLE_CLOUD_LOCATION",
        "GOOGLE_GENAI_USE_VERTEXAI",
        "AGY_ACP_FORCE_FILE_STORAGE",
      ]) {
        delete env[key];
      }
      // No prompt or slash command is sent. The idle CLI emits its quota via statusLine.
      const child = yield* Effect.acquireRelease(
        pty.spawn({
          shell: executable,
          args: ["--settings", settings],
          cwd: directory,
          cols: 100,
          rows: 30,
          env: {
            ...env,
            TERM: "xterm-256color",
            AGY_CLI_DISABLE_AUTO_UPDATE: "true",
            ELECTRON_RUN_AS_NODE: "1",
            BROWSER: "/usr/bin/false",
          },
        }),
        (process) => Effect.sync(() => process.kill()).pipe(Effect.ignoreCause),
      );
      // Drain the terminal without retaining or logging the CLI's account or conversation output.
      const detachData = yield* Effect.sync(() => child.onData(() => {}));
      yield* Effect.addFinalizer(() => Effect.sync(detachData));
      const capture = fs.readFileString(outputPath).pipe(
        // oxlint-disable-next-line effecttsgo/flat-map-map-to-zip-with -- Timestamp the quota sample after the status-line file is read.
        Effect.flatMap((text) =>
          DateTime.now.pipe(
            Effect.map((now) => parseAntigravityCliQuota(text, DateTime.formatIso(now))),
          ),
        ),
        Effect.orElseSucceed(() => undefined),
        Effect.repeat({
          while: (sample) => sample === undefined,
          schedule: Schedule.spaced("200 millis"),
        }),
      );
      return yield* capture.pipe(
        Effect.timeoutOption("20 seconds"),
        Effect.map(Option.getOrUndefined),
      );
    }).pipe(
      Effect.scoped,
      Effect.orElseSucceed(() => undefined),
    );
    return (
      result ??
      unavailable("Could not read quota from the standalone Antigravity CLI. Check its sign-in.")
    );
  }).pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.orElseSucceed(() => undefined),
  );
  return { read };
});

export const layer = Layer.effect(AntigravityCliQuota, make);
