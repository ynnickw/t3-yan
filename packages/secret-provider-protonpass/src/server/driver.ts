import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import { defineSecretProviderDriver } from "@t3tools/secret-provider-core/server/driver";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ChildProcess } from "effect/process";

import { definition, parseLoginReference } from "../shared/definition.ts";

const PassId = Schema.String.check(Schema.isPattern(/^[\w-]+={0,2}$/u));

const decodeVaults = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ vaults: Schema.Array(Schema.Struct({ share_id: PassId })) }),
  ),
);
const decodeItems = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      items: Schema.Array(Schema.Struct({ id: PassId, share_id: PassId, title: Schema.String })),
    }),
  ),
);

const LoginItem = Schema.fromJsonString(
  Schema.Struct({
    item: Schema.Struct({
      state: Schema.String,
      content: Schema.Struct({
        content: Schema.Struct({
          Login: Schema.Struct({
            email: Schema.String,
            username: Schema.String,
            password: Schema.String,
            urls: Schema.optionalKey(Schema.Array(Schema.String)),
          }),
        }),
      }),
    }),
  }),
);

const decodeLoginItem = Schema.decodeUnknownOption(LoginItem);

export const approvedOrigin = (url: string) => {
  const parsed = URL.parse(url);
  if (!parsed || parsed.username || parsed.password) return undefined;
  if (
    parsed.protocol === "https:" ||
    (parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname))
  ) {
    return parsed.origin;
  }
  return undefined;
};

const readCli = Effect.fn("ProtonPass.readCli")(function* (args: ReadonlyArray<string>) {
  const binary = "pass-cli";
  const command = yield* resolveSpawnCommand(binary, [...args, "--output", "json"]);
  const result = yield* spawnAndCollect(
    binary,
    ChildProcess.make(command.command, command.args, {
      shell: command.shell,
      extendEnv: true,
      env: { PROTON_PASS_AGENT_REASON: "Fill an approved T3 browser login" },
    }),
    { maxStdoutBytes: 256 * 1024 },
  );
  return result.code === 0 ? result.stdout : undefined;
});

const savedOrigin = (url: string) => approvedOrigin(url.includes("://") ? url : `https://${url}`);

const readActiveItem = Effect.fn("ProtonPass.readActiveItem")(function* (item: string) {
  const output = yield* readCli(["item", "view", item]);
  const decoded = decodeLoginItem(output);
  if (Option.isNone(decoded) || decoded.value.item.state.toLowerCase() !== "active") {
    return undefined;
  }
  return decoded.value.item.content.content.Login;
});

const read = Effect.fn("ProtonPass.read")(function* (item: string, origin: string) {
  const login = yield* readActiveItem(item);
  if (!login?.password || !login.urls?.some((url) => savedOrigin(url) === origin)) return undefined;
  return { email: login.email, username: login.username, password: login.password };
});

export type Login = NonNullable<Effect.Success<ReturnType<typeof read>>>;

type LookupResult =
  | { readonly kind: "found"; readonly login: Login }
  | { readonly kind: "unavailable" | "missing" | "ambiguous" | "timeout" };

export const find = Effect.fn("ProtonPass.find")(function* (
  origin: string,
  itemTitle: string | undefined,
  timeoutMs: number,
) {
  const result = yield* Effect.gen(function* () {
    const vaults = decodeVaults(yield* readCli(["vault", "list"]));
    if (Option.isNone(vaults)) return { kind: "unavailable" } as const;
    const lists = yield* Effect.forEach(
      vaults.value.vaults,
      (vault) =>
        Effect.map(
          readCli([
            "item",
            "list",
            "--share-id",
            vault.share_id,
            "--filter-type",
            "login",
            "--filter-state",
            "active",
          ]),
          decodeItems,
        ),
      { concurrency: 4 },
    );
    const items = lists.flatMap((list) => (Option.isSome(list) ? list.value.items : []));
    if (lists.some(Option.isNone)) return { kind: "unavailable" } as const;

    const labels = new URL(origin).hostname
      .split(".")
      .slice(0, -1)
      .filter((label) => label.length >= 4);
    const candidates = itemTitle
      ? items.filter((item) => item.title.toLowerCase() === itemTitle.trim().toLowerCase())
      : items.filter((item) => labels.some((label) => item.title.toLowerCase().includes(label)));
    const matchingItems = (entries: typeof items) =>
      Effect.filter(
        entries,
        (item) =>
          Effect.map(
            readCli(["item", "view", `pass://${item.share_id}/${item.id}/urls`]),
            (urls) =>
              urls?.split(/[,\r\n]+/u).some((url) => savedOrigin(url.trim()) === origin) ?? false,
          ),
        { concurrency: 12 },
      );

    let matches = yield* matchingItems(candidates);
    if (matches.length === 0 && !itemTitle) {
      const checked = new Set(candidates);
      matches = yield* matchingItems(items.filter((item) => !checked.has(item)));
    }
    if (matches.length > 1) return { kind: "ambiguous" } as const;
    const match = matches[0];
    if (!match) return { kind: "missing" } as const;
    const login = yield* read(`pass://${match.share_id}/${match.id}`, origin);
    return login ? ({ kind: "found", login } as const) : ({ kind: "unavailable" } as const);
  }).pipe(
    Effect.timeoutOption(timeoutMs),
    Effect.orElseSucceed(() => Option.some<LookupResult>({ kind: "unavailable" })),
  );
  return Option.getOrElse(result, (): LookupResult => ({ kind: "timeout" }));
});

export const isSignedIn = readCli(["info"]).pipe(
  Effect.map((value) => value !== undefined),
  Effect.timeoutOrElse({ duration: "2 seconds", orElse: () => Effect.succeed(false) }),
  Effect.orElseSucceed(() => false),
);

export const driver = defineSecretProviderDriver({
  kind: definition.kind,
  definition,
  read: Effect.fn("ProtonPass.readReferences")(function* (_config, references) {
    const entries = references.map(parseLoginReference);
    const items = [...new Set(entries.flatMap((entry) => (entry ? [entry.item] : [])))];
    const resolved = yield* Effect.forEach(items, (item) => readActiveItem(item), {
      concurrency: 4,
    }).pipe(
      Effect.timeoutOrElse({ duration: "15 seconds", orElse: () => Effect.succeed([]) }),
      Effect.orElseSucceed(() => []),
    );
    const byItem = new Map(items.map((item, index) => [item, resolved[index]]));
    return entries.map((entry) => (entry ? byItem.get(entry.item)?.[entry.field] : undefined));
  }),
});
