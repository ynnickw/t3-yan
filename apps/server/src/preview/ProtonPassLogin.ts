import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ChildProcess } from "effect/process";
import type { CDPSession } from "playwright-core";

const PassItemReference = Schema.String.check(
  Schema.isPattern(/^pass:\/\/[\w-]+={0,2}\/[\w-]+={0,2}$/u),
);

export const ApprovedLogins = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      origin: Schema.String,
      profileId: Schema.String,
      item: PassItemReference,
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

export const read = Effect.fn("ProtonPassLogin.read")(function* (item: string, timeoutMs: number) {
  const binary = "pass-cli";
  const command = yield* resolveSpawnCommand(binary, ["item", "view", item, "--output", "json"]);
  const result = yield* spawnAndCollect(
    binary,
    ChildProcess.make(command.command, command.args, {
      shell: command.shell,
      extendEnv: true,
      env: { PROTON_PASS_AGENT_REASON: "Fill an approved T3 browser login" },
    }),
    { maxStdoutBytes: 256 * 1024 },
  ).pipe(Effect.timeoutOption(timeoutMs));
  if (Option.isNone(result) || result.value.code !== 0) return undefined;
  const decoded = decodeLoginItem(result.value.stdout);
  if (Option.isNone(decoded) || decoded.value.item.state.toLowerCase() !== "active") {
    return undefined;
  }
  const login = decoded.value.item.content.content.Login;
  if (!login.password) return undefined;
  return { email: login.email, username: login.username, password: login.password };
});

type Login = NonNullable<Effect.Success<ReturnType<typeof read>>>;
type SubmitResult = "submitted" | "siteChanged" | "unsupportedForm" | "rejected";

const SUBMIT_FORM_SCRIPT = `async ({ origin, login, timeoutMs }) => {
  if (location.origin !== origin || window !== window.top) return "siteChanged";

  const enabled = (field) =>
    !field.matches(":disabled") && !field.readOnly && field.getClientRects().length > 0;
  const fields = Array.from(document.querySelectorAll('input[type="password"]'))
    .filter(enabled)
    .filter((field) => field.autocomplete !== "new-password");
  const password = fields[0];
  const form = password?.form;
  if (fields.length !== 1 || !password?.name || !form || password.value) {
    return "unsupportedForm";
  }
  const action = new URL(form.action, location.href);
  if (
    action.origin !== origin ||
    action.username ||
    action.password ||
    form.method !== "post" ||
    form.enctype !== "application/x-www-form-urlencoded"
  ) {
    return "unsupportedForm";
  }

  const usernames = Array.from(document.querySelectorAll("input")).filter(
    (field) =>
      field.form === form &&
      enabled(field) &&
      (field.type === "email" ||
        (field.type === "text" &&
          (field.autocomplete === "username" ||
            /^(?:username|email|login|identifier)$/iu.test(field.name)))),
  );
  if (usernames.length > 1) return "unsupportedForm";
  const username = usernames[0];
  const userValue =
    username?.type === "email" ? login.email || login.username : login.username || login.email;
  if (username && (!userValue || (username.value && username.value !== userValue))) {
    return "unsupportedForm";
  }
  const oldUsername = username?.value ?? "";
  const body = new URLSearchParams();
  try {
    if (username) username.value = userValue;
    password.value = login.password;
    const data = new FormData(form);
    if (data.getAll(password.name).length !== 1 || data.get(password.name) !== login.password) {
      return "unsupportedForm";
    }
    for (const [name, value] of data) {
      if (typeof value !== "string") return "unsupportedForm";
      body.append(name, value);
    }
  } finally {
    password.value = "";
    if (username) username.value = oldUsername;
  }

  // Manual redirects prevent a redirect from forwarding the credential POST to another origin.
  try {
    const response = await fetch(action, {
      method: "POST",
      body,
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok || response.type === "opaqueredirect" ? "submitted" : "rejected";
  } catch {
    return "rejected";
  }
}`;

export async function submit(
  cdp: CDPSession,
  origin: string,
  login: Login,
  timeoutMs: number,
): Promise<SubmitResult> {
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", {
    frameId: frameTree.frame.id,
    worldName: "t3-proton-pass-login",
  });
  // The browser receives the value directly in its isolated world. Never forward its error
  // details or response body, which are under the website's control.
  const result = await cdp.send("Runtime.evaluate", {
    contextId: executionContextId,
    expression: `(${SUBMIT_FORM_SCRIPT})(${JSON.stringify({ origin, login, timeoutMs })})`,
    awaitPromise: true,
    returnByValue: true,
    timeout: timeoutMs,
  });
  const value: unknown = result.result.value;
  if (value === "submitted" || value === "siteChanged" || value === "unsupportedForm") {
    return value;
  }
  return "rejected";
}
