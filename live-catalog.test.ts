// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: MIT
// SPDX-PackageName: serverless-inference-openclaw-plugin

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchWithSsrFGuard } from "openclaw/plugin-sdk/ssrf-runtime";
import { discoverCoreweaveModels, COREWEAVE_BASE_URL } from "./models.js";

vi.mock("openclaw/plugin-sdk/ssrf-runtime", async (original) => ({
  ...(await original<typeof import("openclaw/plugin-sdk/ssrf-runtime")>()),
  fetchWithSsrFGuard: vi.fn(),
}));

const publicUrl = "https://trace.wandb.ai/inference/modelsdev/models";
const listingUrl = `${COREWEAVE_BASE_URL}/models`;
const guardedFetch = vi.mocked(fetchWithSsrFGuard);
const id = "test/new-launch";
const bundled = "moonshotai/Kimi-K2.6";
const row = {
  id,
  name: "New launch",
  reasoning: true,
  tool_call: true,
  modalities: { input: ["text", "image", "video"], output: ["text"] },
  cost: { input: 0.06, output: 0.36, cache_read: 0.003 },
  limit: { context: 1048576, output: 65536 },
};
function feed(...rows: (typeof row & { status?: string })[]) {
  return { coreweave: { id: "coreweave", models: Object.fromEntries(rows.map((r) => [r.id, r])) } };
}

let metadata: unknown;
let listing: unknown;
let clock = 0;
beforeEach(() => {
  // Advance beyond the longest cache lifetime between cases.
  clock += 86400000;
  vi.useFakeTimers({ now: clock });
  metadata = feed(row);
  listing = { data: [{ id }] };
  guardedFetch.mockReset().mockImplementation(async ({ url }) => {
    const body = url === publicUrl ? metadata : listing;
    return {
      response: body instanceof Response ? body.clone() : Response.json(body),
      finalUrl: url,
      release: async () => {},
    };
  });
});
afterEach(() => {
  vi.useRealTimers();
});

it("discovers a launch from matching public and scoped data without trusting remote routing", async () => {
  const untrusted = { ...row, baseUrl: "https://example.com", headers: { custom: "bad" } };
  metadata = feed(
    untrusted,
    { ...row, id: "not/entitled" },
    { ...row, id: "not/active", status: "deprecated" },
  );
  listing = { data: [{ id }, { id }, { id: bundled }, { id: "not/active" }, { id: "unknown" }] };
  const result = await discoverCoreweaveModels("new-key", "a/b");
  expect(result.map((m) => m.id)).toEqual([id]);
  expect(result[0]).toMatchObject({
    name: "New launch",
    reasoning: true,
    input: ["text", "image"],
    contextWindow: 1048576,
    maxTokens: 65536,
    cost: { input: 0.06, output: 0.36, cacheRead: 0.003, cacheWrite: 0 },
    compat: { supportsUsageInStreaming: false, supportsTools: true },
  });
  expect(result[0]).not.toHaveProperty("baseUrl");
  expect(result[0]).not.toHaveProperty("headers");
  const requests = guardedFetch.mock.calls.map(([params]) => params);
  const publicRequest = requests.find((r) => r.url === publicUrl)!;
  expect(new Headers(publicRequest.init?.headers).has("authorization")).toBe(false);
  expect(new Headers(publicRequest.init?.headers).has("openai-project")).toBe(false);
  expect(requests.find((r) => r.url === listingUrl)?.init?.headers).toMatchObject({
    Authorization: "Bearer new-key",
    "openai-project": "a/b",
  });
});

it("refreshes prices on known models and drops a deprecated model on the next refresh", async () => {
  const known = { ...row, id: bundled };
  metadata = feed(known);
  listing = { data: [{ id: bundled }] };
  const read = () => discoverCoreweaveModels("existing");
  expect((await read())[0]?.cost.input).toBe(0.06);
  metadata = feed({ ...known, cost: { ...row.cost, input: 0.02 } });
  vi.advanceTimersByTime(300001);
  expect((await read())[0]?.cost.input).toBe(0.02);
  metadata = feed({ ...known, status: "deprecated" });
  vi.advanceTimersByTime(300001);
  expect(await read()).toEqual([]);
});

it("keeps good metadata on outage without granting a second project any of the first project's IDs", async () => {
  expect((await discoverCoreweaveModels("same-key", "p/1")).map((m) => m.id)).toEqual([id]);
  vi.advanceTimersByTime(300001);
  metadata = new Response(null, { status: 503 });
  expect((await discoverCoreweaveModels("same-key", "p/1")).map((m) => m.id)).toEqual([id]);
  listing = { data: [] };
  expect(await discoverCoreweaveModels("same-key", "p/2")).toEqual([]);
});

it("ignores malformed rows and keeps the last good feed if the next response is invalid", async () => {
  metadata = feed(row, { ...row, id: bundled, cost: { ...row.cost, input: -1 } });
  listing = { data: [{ id }, { id: bundled }] };
  const ids = async () => (await discoverCoreweaveModels("feed")).map((m) => m.id);
  expect(await ids()).toEqual([id]);
  metadata = { coreweave: { id: "coreweave", models: {} } };
  vi.advanceTimersByTime(300001);
  expect(await ids()).toEqual([id]);
  vi.advanceTimersByTime(3600000);
  expect(await ids()).toEqual([bundled]);
});

it.each([401, 403])("clears a previously successful listing on HTTP %i", async (status) => {
  const read = () => discoverCoreweaveModels("denied");
  expect(await read()).toHaveLength(1);
  vi.advanceTimersByTime(300001);
  listing = new Response(null, { status });
  expect(await read()).toEqual([]);
  listing = new Response(null, { status: 503 });
  expect(await read()).toEqual([]);
});

it("coalesces requests and limits how long a failing listing can be reused", async () => {
  const read = () => discoverCoreweaveModels("outage");
  const [a, b] = await Promise.all([read(), read()]);
  expect(a).toHaveLength(1);
  expect(b).toEqual(a);
  expect(guardedFetch).toHaveBeenCalledTimes(2);
  listing = new Response(null, { status: 503 });
  vi.advanceTimersByTime(300001);
  expect(await read()).toEqual(a);
  vi.advanceTimersByTime(3600000);
  expect(await read()).toEqual([]);
});
