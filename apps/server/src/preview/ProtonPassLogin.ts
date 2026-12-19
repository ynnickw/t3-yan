// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- Playwright routing runs outside the Effect runtime.
import { approvedOrigin, type Login } from "@t3tools/secret-provider-protonpass/server/driver";
import * as Schema from "effect/Schema";
import * as NodeCrypto from "node:crypto";
import type { CDPSession, Page, Route } from "playwright-core";

type SubmitResult = "submitted" | "siteChanged" | "unsupportedForm" | "rejected";

const FORM_SCRIPT = `({ origin, email, username: loginUsername }) => {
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
            /(?:^|[_-])(?:user[_-]?(?:name|id)|email|login|identifier)(?:$|[_-])/iu.test(field.name)))),
  );
  if (usernames.length > 1) return "unsupportedForm";
  const username = usernames[0];
  const userValue =
    username?.type === "email" ? email || loginUsername : loginUsername || email;
  if (username && (!username.name || !userValue || (username.value && username.value !== userValue))) {
    return "unsupportedForm";
  }
  const data = new FormData(form);
  if (data.getAll(password.name).length !== 1 || data.get(password.name) !== "") {
    return "unsupportedForm";
  }
  if (username) {
    if (username.name === password.name || data.getAll(username.name).length !== 1) {
      return "unsupportedForm";
    }
    data.set(username.name, userValue);
  }
  const body = new URLSearchParams();
  for (const [name, value] of data) {
    if (typeof value !== "string") return "unsupportedForm";
    body.append(name, value);
  }
  action.hash = "";
  return { action: action.href, body: body.toString(), passwordName: password.name };
}`;

const isFormPayload = Schema.is(
  Schema.Struct({
    action: Schema.String,
    body: Schema.String,
    passwordName: Schema.String,
  }),
);

const NAVIGATE_SCRIPT = `({ startUrl, action, nonce }) => {
  if (location.href !== startUrl || window !== window.top) return false;
  const form = document.createElement("form");
  form.action = action;
  form.method = "post";
  form.target = "_self";
  form.hidden = true;
  const marker = document.createElement("input");
  marker.type = "hidden";
  marker.name = "t3-proton-pass";
  marker.value = nonce;
  form.append(marker);
  document.documentElement.append(form);
  try {
    form.submit();
    return true;
  } finally {
    form.remove();
  }
}`;

export async function submit(
  page: Page,
  cdp: CDPSession,
  origin: string,
  login: Login,
  timeoutMs: number,
): Promise<SubmitResult> {
  const deadline = performance.now() + timeoutMs;
  const remaining = () => Math.floor(deadline - performance.now());
  const startUrl = page.url();
  if (approvedOrigin(startUrl) !== origin) return "siteChanged";
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", {
    frameId: frameTree.frame.id,
    worldName: "t3-proton-pass-login",
  });
  if (remaining() <= 0) return "rejected";
  const result = await cdp.send("Runtime.evaluate", {
    contextId: executionContextId,
    expression: `(${FORM_SCRIPT})(${JSON.stringify({ origin, email: login.email, username: login.username })})`,
    returnByValue: true,
    timeout: Math.max(1, remaining()),
  });
  const value: unknown = result.result.value;
  if (value === "siteChanged" || value === "unsupportedForm") return value;
  if (!isFormPayload(value) || approvedOrigin(value.action) !== origin) return "rejected";
  if (remaining() <= 0) return "rejected";

  const body = new URLSearchParams(value.body);
  body.set(value.passwordName, login.password);
  const nonce = NodeCrypto.randomUUID();
  const matchesAction = (url: URL) => url.href === value.action;
  const completion = Promise.withResolvers<SubmitResult>();
  let active = true;
  let used = false;
  const handlePost = async (route: Route) => {
    const request = route.request();
    if (
      !request.isNavigationRequest() ||
      request.method() !== "POST" ||
      request.frame() !== page.mainFrame() ||
      request.postData() !== `t3-proton-pass=${nonce}`
    ) {
      await route.fallback();
      return;
    }
    if (!active || used || page.url() !== startUrl || remaining() <= 0) {
      await route.abort("blockedbyclient");
      return;
    }
    used = true;
    try {
      // Only the isolated request carries credentials. Commit its response to the
      // browser navigation so SSO pages can run their continuation scripts.
      const response = await route.fetch({
        postData: body.toString(),
        maxRedirects: 0,
        timeout: Math.max(1, remaining()),
      });
      try {
        const status = response.status();
        if (!active || status === 307 || status === 308) {
          await route.abort("blockedbyclient");
          completion.resolve("rejected");
          return;
        }
        const loaded = page
          .waitForEvent("domcontentloaded", { timeout: Math.max(1, remaining()) })
          .catch(() => undefined);
        await route.fulfill({ response });
        await loaded;
        completion.resolve(
          response.ok() || [301, 302, 303].includes(status) ? "submitted" : "rejected",
        );
      } finally {
        await response.dispose().catch(() => undefined);
      }
    } catch {
      await route.abort("failed").catch(() => undefined);
      completion.resolve("rejected");
    }
  };
  await page.route(matchesAction, handlePost);
  const timer = setTimeout(() => completion.resolve("rejected"), Math.max(1, remaining()));
  try {
    const dispatched = await cdp.send("Runtime.evaluate", {
      contextId: executionContextId,
      expression: `(${NAVIGATE_SCRIPT})(${JSON.stringify({ startUrl, action: value.action, nonce })})`,
      returnByValue: true,
      timeout: Math.max(1, remaining()),
    });
    if (dispatched.result.value !== true) return "siteChanged";
    return await completion.promise;
  } finally {
    active = false;
    clearTimeout(timer);
    await page.unroute(matchesAction, handlePost).catch(() => undefined);
  }
}
