// oxlint-disable effecttsgo/node-builtin-import -- Exercise real browser navigations with loopback HTTP fixtures.
import { it } from "@effect/vitest";
import * as NodeHttp from "node:http";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import * as Effect from "effect/Effect";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { afterAll, afterEach, beforeAll, beforeEach, expect } from "vite-plus/test";

import { approvedOrigin, find } from "@t3tools/secret-provider-protonpass/server/driver";
import { submit } from "./ProtonPassLogin.ts";

const origin = "https://sign-in.example.test";
const login = {
  username: "test-user",
  email: "test@example.test",
  password: "  disposable+secret&  ",
};
const form = (action = "/login", method = "post") =>
  `<form action="${action}" method="${method}">
    <input type="hidden" name="csrf" value="fixture-token">
    <input type="email" name="email">
    <input type="password" name="password" autocomplete="current-password">
  </form>`;

async function serve(handler: NodeHttp.RequestListener) {
  const server = NodeHttp.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Missing fixture port");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    [Symbol.asyncDispose]: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

async function readForm(request: NodeJS.ReadableStream) {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  return Object.fromEntries(new URLSearchParams(body));
}

let browser: Browser;
let context: BrowserContext;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
beforeEach(async () => {
  context = await browser.newContext();
  page = await context.newPage();
});
afterEach(async () => {
  await context.close();
});
afterAll(async () => {
  await browser?.close();
});

it.effect("matches saved URLs before reading a password and checks them again on read", () =>
  Effect.gen(function* () {
    const reference = "pass://fixture-share/fixture-item";
    const makeOutput = (savedUrl: string) =>
      JSON.stringify({
        item: {
          state: "Active",
          content: {
            content: { Login: { ...login, urls: [savedUrl], totp_uri: "not-for-the-browser" } },
          },
        },
      });
    const findItem = (metadataUrl: string, savedUrl: string) => {
      const reads: string[] = [];
      return Effect.map(
        Effect.provideService(
          find(origin, undefined, 3000),
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) =>
            Effect.sync(() => {
              if (!ChildProcess.isStandardCommand(command))
                throw new Error("Expected a direct CLI call");
              expect(command.command).toBe("pass-cli");
              const args = command.args;
              let stdout: string;
              if (args[0] === "vault") {
                stdout = JSON.stringify({ vaults: [{ share_id: "fixture-share" }] });
              } else if (args[1] === "list") {
                stdout = JSON.stringify({
                  items: [{ share_id: "fixture-share", id: "fixture-item", title: "Sign-in" }],
                });
              } else if (args[2] === reference + "/urls") {
                stdout = metadataUrl;
              } else {
                expect(args).toEqual(["item", "view", reference, "--output", "json"]);
                reads.push(reference);
                stdout = makeOutput(savedUrl);
              }
              expect(command.options.extendEnv).toBe(true);
              expect(command.options.shell).toBe(false);
              return ChildProcessSpawner.makeHandle({
                pid: ChildProcessSpawner.ProcessId(1),
                exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
                exitStatus: Effect.succeed({
                  _tag: "Exited",
                  code: ChildProcessSpawner.ExitCode(0),
                }),
                isRunning: Effect.succeed(false),
                kill: () => Effect.void,
                unref: Effect.succeed(Effect.void),
                stdin: Sink.drain,
                stdout: Stream.make(new TextEncoder().encode(stdout)),
                stderr: Stream.empty,
                all: Stream.empty,
                getInputFd: () => Sink.drain,
                getOutputFd: () => Stream.empty,
              });
            }),
          ),
        ),
        (result) => ({ result, reads }),
      );
    };
    expect(yield* findItem(origin + "/login", origin)).toEqual({
      result: { kind: "found", login },
      reads: [reference],
    });
    expect(yield* findItem("https://other.example.test", origin)).toEqual({
      result: { kind: "missing" },
      reads: [],
    });
    expect(yield* findItem(origin, "https://other.example.test")).toEqual({
      result: { kind: "unavailable" },
      reads: [reference],
    });
  }),
);

it("completes a browser SSO form handoff and keeps the authenticated session", async () => {
  const loginPosts: unknown[] = [];
  const servicePosts: unknown[] = [];
  await using service = await serve(async (request, response) => {
    if (request.method === "POST") {
      servicePosts.push(await readForm(request));
      response.writeHead(303, { Location: "/courses", "Set-Cookie": "session=active; Path=/" });
      response.end();
      return;
    }
    response.setHeader("Content-Type", "text/html");
    response.end(
      request.headers.cookie?.includes("session=active") ? "<h1>All Courses</h1>" : "Sign in",
    );
  });
  await using idp = await serve(async (request, response) => {
    response.setHeader("Content-Type", "text/html");
    if (request.method !== "POST") {
      response.writeHead(200, { "Set-Cookie": "challenge=active; Path=/" });
      response.end(form().replace('type="email" name="email"', 'type="text" name="Ecom_User_ID"'));
      return;
    }
    loginPosts.push(await readForm(request));
    if (request.headers.cookie !== "challenge=active") {
      response.writeHead(403).end("Missing challenge");
      return;
    }
    response.end(`<form action="${service.origin}/sso" method="post">
      <input type="hidden" name="SAMLResponse" value="fixture-assertion">
    </form><script>document.forms[0].submit()</script>`);
  });
  await page.goto(`${idp.origin}/login`);
  const cdp = await context.newCDPSession(page);

  await expect(submit(page, cdp, idp.origin, login, 3000)).resolves.toBe("submitted");
  expect(loginPosts).toEqual([
    { Ecom_User_ID: login.username, password: login.password, csrf: "fixture-token" },
  ]);
  await page.waitForURL(`${service.origin}/courses`);
  expect(await page.locator("h1").textContent()).toBe("All Courses");
  expect(servicePosts).toEqual([{ SAMLResponse: "fixture-assertion" }]);
});

it("does not forward credentials after a 307 redirect to another site", async () => {
  const destinations: string[] = [];
  await using other = await serve((request, response) => {
    if (request.method === "POST") destinations.push("other");
    response.end();
  });
  await using idp = await serve(async (request, response) => {
    if (request.method !== "POST") {
      response.setHeader("Content-Type", "text/html");
      response.end(form());
      return;
    }
    await readForm(request);
    destinations.push("idp");
    response.writeHead(307, { Location: other.origin }).end();
  });
  await page.goto(`${idp.origin}/login`);
  const cdp = await context.newCDPSession(page);

  await expect(submit(page, cdp, idp.origin, login, 3000)).resolves.toBe("rejected");
  expect(destinations).toEqual(["idp"]);
});

it("refuses changed origins, cross-origin actions and forms that would submit in the URL", async () => {
  const posts: string[] = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "POST") posts.push(url.href);
    return route.fulfill({
      contentType: "text/html",
      body: url.pathname === "/cross" ? form("https://other.example.test/") : form("/login", "get"),
    });
  });
  await page.goto(`${origin}/cross`);
  const cdp = await context.newCDPSession(page);
  await expect(submit(page, cdp, "https://other.example.test", login, 3000)).resolves.toBe(
    "siteChanged",
  );
  await expect(submit(page, cdp, origin, login, 3000)).resolves.toBe("unsupportedForm");
  await page.goto(`${origin}/get`);
  await expect(submit(page, cdp, origin, login, 3000)).resolves.toBe("unsupportedForm");
  expect(await page.locator('input[type="password"]').inputValue()).toBe("");
  expect(posts).toEqual([]);
  expect(approvedOrigin("http://example.test/login")).toBeUndefined();
  expect(approvedOrigin("http://127.0.0.1:45678/login")).toBe("http://127.0.0.1:45678");
});
