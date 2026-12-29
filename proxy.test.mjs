import assert from "node:assert/strict";
import { gunzipSync, gzipSync } from "node:zlib";
import { test } from "bun:test";
import { createProxyPool, redactProxy } from "./proxy.mjs";

test("passes through directly when no proxies are configured", async () => {
  const calls = [];
  const pool = createProxyPool({
    proxies: [],
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response("ok", { status: 200 });
    },
  });
  const res = await pool.fetch("https://example.com/test", { method: "GET" });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init?.proxy, undefined);
});

test("fails over on 429 and sticks to the healthy proxy", async () => {
  const seen = [];
  const pool = createProxyPool({
    proxies: ["http://p1.invalid:8080", "http://p2.invalid:8080"],
    cooldownMs: 60_000,
    fetchImpl: async (_url, init) => {
      seen.push(init.proxy);
      if (init.proxy === "http://p1.invalid:8080/") {
        return new Response("rate limited", { status: 429 });
      }
      return new Response("ok", { status: 200 });
    },
  });

  const r1 = await pool.fetch("https://opencode.ai/test");
  assert.equal(r1.status, 200);
  assert.equal(await r1.text(), "ok");
  assert.equal(pool.current, "http://p2.invalid:8080/");

  const r2 = await pool.fetch("https://opencode.ai/test");
  assert.equal(r2.status, 200);
  assert.deepEqual(seen, [
    "http://p1.invalid:8080/",
    "http://p2.invalid:8080/",
    "http://p2.invalid:8080/",
  ]);
});

test("returns the last 429 response unread when all proxies return 429", async () => {
  const seen = [];
  const pool = createProxyPool({
    proxies: ["http://p1.invalid:8080", "http://p2.invalid:8080"],
    cooldownMs: 60_000,
    fetchImpl: async (_url, init) => {
      seen.push(init.proxy);
      return new Response(`429 from ${init.proxy}`, { status: 429 });
    },
  });

  const res = await pool.fetch("https://opencode.ai/test");
  assert.equal(res.status, 429);
  assert.equal(await res.text(), "429 from http://p2.invalid:8080/");
  assert.deepEqual(seen, ["http://p1.invalid:8080/", "http://p2.invalid:8080/"]);
});

test("never retries the same proxy twice in one request even with Retry-After: 0", async () => {
  const seen = [];
  const pool = createProxyPool({
    proxies: ["http://p1.invalid:8080", "http://p2.invalid:8080", "http://p3.invalid:8080"],
    cooldownMs: 0,
    fetchImpl: async (_url, init) => {
      seen.push(init.proxy);
      return new Response("busy", { status: 429, headers: { "retry-after": "0" } });
    },
  });

  const res = await pool.fetch("https://opencode.ai/test");
  assert.equal(res.status, 429);
  assert.deepEqual(seen, [
    "http://p1.invalid:8080/",
    "http://p2.invalid:8080/",
    "http://p3.invalid:8080/",
  ]);
});

test("when all proxies are cooling, picks the one whose cooldown expires soonest", async () => {
  const seen = [];
  let phase = 1;
  const pool = createProxyPool({
    proxies: ["http://p1.invalid:8080", "http://p2.invalid:8080"],
    cooldownMs: 60_000,
    fetchImpl: async (_url, init) => {
      seen.push(init.proxy);
      if (phase === 1) {
        const ra = init.proxy === "http://p1.invalid:8080/" ? "120" : "5";
        return new Response("busy", { status: 429, headers: { "retry-after": ra } });
      }
      return new Response("ok", { status: 200 });
    },
  });

  const r1 = await pool.fetch("https://opencode.ai/test");
  assert.equal(r1.status, 429);
  phase = 2;
  const r2 = await pool.fetch("https://opencode.ai/test");
  assert.equal(r2.status, 200);
  // p2 had the shorter 5s Retry-After, so it should be picked first.
  assert.equal(seen[2], "http://p2.invalid:8080/");
});

test("does not retry when caller aborts", async () => {
  const controller = new AbortController();
  const seen = [];
  const pool = createProxyPool({
    proxies: ["http://p1.invalid:8080", "http://p2.invalid:8080"],
    fetchImpl: async (_url, init) => {
      seen.push(init.proxy);
      controller.abort(new Error("user cancelled"));
      throw init.signal.reason;
    },
  });

  await assert.rejects(
    () => pool.fetch("https://opencode.ai/test", { signal: controller.signal }),
    /user cancelled/,
  );
  assert.equal(seen.length, 1);
});

test("throws on invalid-only proxy configuration", () => {
  assert.throws(
    () => createProxyPool({ proxies: ["socks5://127.0.0.1:1080", "not-a-url"] }),
    /no usable HTTP\(S\) proxy/,
  );
});

test("real Bun HTTP proxy failover end-to-end", async () => {
  let p1Hits = 0;
  let p2Hits = 0;
  const p1 = Bun.serve({
    port: 0,
    fetch() {
      p1Hits++;
      return new Response("rate limited", { status: 429, headers: { "retry-after": "60" } });
    },
  });
  const p2 = Bun.serve({
    port: 0,
    fetch(req) {
      p2Hits++;
      return new Response(`ok via p2: ${req.url}`, { status: 200 });
    },
  });

  try {
    const pool = createProxyPool({
      proxies: [`http://127.0.0.1:${p1.port}`, `http://127.0.0.1:${p2.port}`],
    });
    const res = await pool.fetch("http://example.invalid/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ hello: "world" }),
    });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /^ok via p2:/);
    assert.equal(p1Hits, 1);
    assert.equal(p2Hits, 1);
    assert.equal(pool.current, `http://127.0.0.1:${p2.port}/`);
  } finally {
    p1.stop();
    p2.stop();
  }
});

test("redactProxy masks credentials and logs never expose passwords", async () => {
  assert.equal(redactProxy("http://alice:s3cr3t@1.2.3.4:8080/"), "http://***@1.2.3.4:8080");
  assert.equal(redactProxy("http://1.2.3.4:8080/"), "http://1.2.3.4:8080");
  const logs = [];
  const pool = createProxyPool({
    proxies: ["http://alice:supersecret@p1.invalid:8080", "http://bob:topsecret@p2.invalid:8080"],
    logger: (msg) => logs.push(msg),
    fetchImpl: async (_url, init) => {
      if (init.proxy.includes("p1.invalid")) {
        return new Response("limited", { status: 429, headers: { "retry-after-ms": "1500", "retry-after": "60" } });
      }
      return new Response("ok", { status: 200 });
    },
  });
  const res = await pool.fetch("https://opencode.ai/inference/openai/v1/chat/completions");
  assert.equal(res.status, 200);
  assert.ok(logs.length >= 3, logs.join("\n"));
  const joined = logs.join("\n");
  assert.doesNotMatch(joined, /alice|bob|supersecret|topsecret/);
  assert.match(joined, /http:\/\/\*\*\*@p1\.invalid:8080/);
  assert.match(joined, /cooldown 1500ms/);
  assert.match(joined, /failover succeeded via proxy #2\/2 \(http:\/\/\*\*\*@p2\.invalid:8080\)/);
});

test("real Bun HTTP proxy failover replays gzipped Uint8Array body cleanly", async () => {
  let receivedGzip;
  const p1 = Bun.serve({
    port: 0,
    fetch() {
      return new Response("rate limited", { status: 429 });
    },
  });
  const p2 = Bun.serve({
    port: 0,
    async fetch(req) {
      const buf = Buffer.from(await req.arrayBuffer());
      receivedGzip = gunzipSync(buf).toString("utf8");
      return new Response("ok-gzip", { status: 200 });
    },
  });

  try {
    const pool = createProxyPool({
      proxies: [`http://127.0.0.1:${p1.port}`, `http://127.0.0.1:${p2.port}`],
      logger: null,
    });
    const raw = JSON.stringify({ model: "big-pickle", hello: "gzip-failover" });
    const res = await pool.fetch("http://example.invalid/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", "content-encoding": "gzip" },
      body: gzipSync(Buffer.from(raw, "utf8")),
    });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "ok-gzip");
    assert.equal(receivedGzip, raw);
  } finally {
    p1.stop();
    p2.stop();
  }
});

