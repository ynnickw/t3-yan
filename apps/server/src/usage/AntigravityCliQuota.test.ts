import { expect, it } from "vite-plus/test";
import { parseAntigravityCliQuota } from "./AntigravityCliQuota.ts";

const checkedAt = "2026-12-05T11:30:00.000Z";
const account = "a".repeat(64);

it("maps the CLI's Gemini and third-party buckets into distinct five-hour and weekly windows", () => {
  const result = parseAntigravityCliQuota(
    JSON.stringify({
      account,
      plan: "Pro",
      quota: {
        "gemini-5h": { remaining_fraction: 1, reset_time: "2026-12-05T16:30:00Z" },
        "gemini-weekly": { remaining_fraction: 0.020489216, reset_time: "2026-12-10T05:39:30Z" },
        "3p-5h": { remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
        "3p-weekly": { remaining_fraction: 0.5, reset_time: "2026-12-06T10:39:07Z" },
        credits: { remaining_amount: 42 },
      },
    }),
    checkedAt,
  );
  expect(result).toMatchObject({
    kind: "antigravity-cli",
    label: "Antigravity CLI",
    accounts: [
      {
        driver: "antigravity",
        plan: "Pro",
        usageLimits: {
          checkedAt,
          credentialFingerprint: "antigravity-cli:" + account,
          windows: [
            {
              id: "gemini-5h",
              kind: "session",
              usedPercent: 0,
              windowDurationMins: 300,
              resetsAt: "2026-12-05T16:30:00.000Z",
            },
            {
              id: "gemini-weekly",
              kind: "weekly",
              usedPercent: 97.9510784,
              windowDurationMins: 10080,
            },
            { id: "3p-5h", kind: "session", usedPercent: 0 },
            { id: "3p-weekly", kind: "weekly", usedPercent: 50 },
          ],
        },
      },
    ],
  });
  expect(result?.accounts[0]?.usageLimits.windows[2]?.resetsAt).toBeUndefined();
});

it("does not invent quotas for disabled, unrecognized or invalid buckets", () => {
  const result = parseAntigravityCliQuota(
    JSON.stringify({
      account,
      quota: {
        "gemini-5h": { remaining_fraction: 1, disabled: true },
        "gemini-weekly": { remaining_fraction: 1.1 },
        "3p-5h": { remaining_fraction: -0.01 },
        "3p-weekly": { remaining_fraction: 0 },
        credits: { remaining_fraction: 0.9 },
      },
    }),
    checkedAt,
  );
  expect(result?.accounts[0]?.usageLimits.windows).toMatchObject([
    { id: "3p-weekly", usedPercent: 100 },
  ]);
  expect(parseAntigravityCliQuota("{}", checkedAt)).toBeUndefined();
  expect(
    parseAntigravityCliQuota(JSON.stringify({ account, quota: {} }), checkedAt),
  ).toBeUndefined();
  expect(
    parseAntigravityCliQuota(
      JSON.stringify({ account: "bad", quota: { "gemini-5h": { remaining_fraction: 1 } } }),
      checkedAt,
    ),
  ).toBeUndefined();
});
