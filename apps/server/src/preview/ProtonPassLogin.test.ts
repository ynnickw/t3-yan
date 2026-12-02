import { it } from "@effect/vitest";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import * as Effect from "effect/Effect";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { afterAll, afterEach, beforeAll, beforeEach, expect } from "vite-plus/test";

import { approvedOrigin, find, submit } from "./ProtonPassLogin.ts";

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

it("submits a same-origin form with its CSRF field, clears the inputs and keeps the session", async () => {
  const posts: URLSearchParams[] = [];
  await context.route("**/*", (route) => {
    if (route.request().method() === "POST") {
      posts.push(new URLSearchParams(route.request().postData() ?? ""));
      return route.fulfill({
        status: 303,
        headers: { location: "/account", "set-cookie": "session=active; Secure; Path=/" },
      });
    }
    return route.fulfill({ contentType: "text/html", body: form() });
  });
  await page.goto(`${origin}/login`);
  const cdp = await context.newCDPSession(page);

  await expect(submit(cdp, origin, login, 3000)).resolves.toBe("submitted");
  expect(posts.map((post) => Object.fromEntries(post))).toEqual([
    { email: login.email, password: login.password, csrf: "fixture-token" },
  ]);
  expect(await page.locator('input[type="password"]').inputValue()).toBe("");
  expect(await page.locator('input[type="email"]').inputValue()).toBe("");
  expect(await context.cookies(origin)).toEqual(
    expect.arrayContaining([expect.objectContaining({ name: "session", value: "active" })]),
  );
});

it("does not forward credentials after a 307 redirect to another site", async () => {
  const destinations: string[] = [];
  await context.route("**/*", (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      return route.fulfill({ contentType: "text/html", body: form() });
    }
    destinations.push(request.url());
    return route.fulfill({ status: 307, headers: { location: "https://other.example.test/" } });
  });
  await page.goto(`${origin}/login`);
  const cdp = await context.newCDPSession(page);

  await expect(submit(cdp, origin, login, 3000)).resolves.toBe("submitted");
  expect(destinations).toEqual([`${origin}/login`]);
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
  await expect(submit(cdp, "https://other.example.test", login, 3000)).resolves.toBe("siteChanged");
  await expect(submit(cdp, origin, login, 3000)).resolves.toBe("unsupportedForm");
  await page.goto(`${origin}/get`);
  await expect(submit(cdp, origin, login, 3000)).resolves.toBe("unsupportedForm");
  expect(await page.locator('input[type="password"]').inputValue()).toBe("");
  expect(posts).toEqual([]);
  expect(approvedOrigin("http://example.test/login")).toBeUndefined();
  expect(approvedOrigin("http://127.0.0.1:45678/login")).toBe("http://127.0.0.1:45678");
});
