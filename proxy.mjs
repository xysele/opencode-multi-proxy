// A pool of HTTP proxies for Zen's requests, used one at a time and sticky:
// the proxy a request succeeded through stays current until it fails, so a
// conversation doesn't look like a new address every turn. A proxy that
// answers 429 (Zen's free-tier limit) or can't be reached rests for a
// cooldown while the next one is tried, and the caller still sees the real
// 429 when every proxy has one. Bun's fetch takes a `proxy` option; another
// runtime can't use these, so configured proxies there throw rather than
// quietly going direct.

const DEFAULT_RETRY_STATUSES = [429];
const DEFAULT_COOLDOWN = 60_000;
const MAX_COOLDOWN = 5 * 60_000;

// Proxy strings as a list: an array, a JSON array, or one per line or comma.
function proxyList(value) {
  if (Array.isArray(value)) return value.filter((entry) => typeof entry === "string");
  if (typeof value !== "string") return [];
  const text = value.trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.filter((entry) => typeof entry === "string");
    } catch {}
  }
  return text.split(/[\n,]+/);
}

// The proxies to use, in priority order: the options first, then the
// environment, which lets a host set them once for every provider.
function configured(options) {
  for (const value of [
    options.proxies,
    options.proxy,
    globalThis.process?.env?.ZEN_FREE_PROXIES,
  ]) {
    if (value === undefined) continue;
    const list = proxyList(value).map((entry) => entry.trim()).filter(Boolean);
    if (list.length) return list;
  }
  return [];
}

// Only HTTP(S) proxies; blank or malformed entries are ignored. Credentials
// stay in the URL for fetch and are never put in an error.
function validProxies(values) {
  const proxies = [];
  for (const value of values) {
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol)) continue;
      proxies.push(url.href);
    } catch {}
  }
  return proxies;
}

// Redact proxy credentials before logging: http://user:pass@1.2.3.4:8080/ -> http://***@1.2.3.4:8080
export function redactProxy(value) {
  try {
    const url = new URL(value);
    const auth = url.username || url.password ? "***@" : "";
    return `${url.protocol}//${auth}${url.host}`;
  } catch {
    return String(value).replace(/\/\/[^/]*@/, "//***@");
  }
}

// A retryable response's cooldown: retry-after-ms first (as OpenCode 2.4.4
// reads it), then Retry-After in seconds or as a date, capped so a bad one
// can't bench a proxy for long, else the default.
function retryAfter(response, cooldownMs, maxCooldownMs) {
  const msHeader = response.headers?.get?.("retry-after-ms");
  if (msHeader) {
    const ms = Number(msHeader);
    if (Number.isFinite(ms)) return Math.max(0, Math.min(ms, maxCooldownMs));
  }
  const header = response.headers?.get?.("retry-after");
  if (header) {
    const seconds = Number(header);
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
    if (Number.isFinite(ms)) return Math.max(0, Math.min(ms, maxCooldownMs));
  }
  return Math.max(0, Math.min(cooldownMs, maxCooldownMs));
}

export function createProxyPool(options = {}) {
  const customFetch = options.fetchImpl !== undefined || options.fetch !== undefined;
  const fetchImpl = options.fetchImpl ?? options.fetch ?? globalThis.fetch;
  const log = typeof options.logger === "function" ? options.logger : options.logger === null ? null : console.error;
  const wanted = configured(options);
  const proxies = validProxies(wanted);
  // A typo or a SOCKS URL leaves nothing usable; going direct would hide
  // the mistake and send the request from the wrong address.
  if (wanted.length && !proxies.length)
    throw new Error("zen-free-proxy: no usable HTTP(S) proxy in the configured proxy list");
  // Bun's fetch is the one that knows `proxy`; going direct would defeat a
  // route the user configured, so fail with a clear error instead.
  if (proxies.length && !customFetch && typeof Bun === "undefined") {
    throw new Error(
      "zen-free-proxy: proxy failover needs Bun's fetch (the `proxy` option); this runtime is not Bun",
    );
  }

  const statuses = Array.isArray(options.retryStatuses)
    ? options.retryStatuses
    : DEFAULT_RETRY_STATUSES;
  const cooldownMs = Number.isFinite(options.cooldownMs) ? options.cooldownMs : DEFAULT_COOLDOWN;
  const maxCooldownMs = Number.isFinite(options.maxCooldownMs)
    ? options.maxCooldownMs
    : MAX_COOLDOWN;
  const maxAttempts = Math.max(
    1,
    Math.floor(Number(options.maxAttempts) || proxies.length || 1),
  );

  if (log) {
    if (proxies.length) {
      log(
        `[opencode-multi-proxy] proxy pool initialized: ${proxies.length} proxy(ies) [${proxies.map(redactProxy).join(", ")}], cooldownMs=${cooldownMs}`,
      );
    } else {
      log("[opencode-multi-proxy] proxy pool initialized: 0 proxies configured (using default/direct route)");
    }
  }

  // When each proxy may be used again, and the one to prefer.
  const cooldowns = new Array(proxies.length).fill(0);
  let current = 0;

  function pick(tried) {
    const now = Date.now();
    let fallback = -1;
    let earliest = Infinity;
    for (let step = 0; step < proxies.length; step++) {
      const next = (current + step) % proxies.length;
      if (tried.has(next)) continue;
      if (cooldowns[next] <= now) return (current = next);
      if (cooldowns[next] < earliest) {
        earliest = cooldowns[next];
        fallback = next;
      }
    }
    // Every untried proxy is resting: use the one expiring soonest rather than block forever.
    return fallback === -1 ? current : (current = fallback);
  }

  function cool(index, ms) {
    cooldowns[index] = Date.now() + Math.max(0, ms);
  }

  function advance(index) {
    if (current === index) current = (index + 1) % proxies.length;
  }

  async function proxyFetch(input, init) {
    if (!proxies.length) return fetchImpl(input, init);

    // A streamed body can't be replayed, so it gets exactly one attempt.
    const streaming = typeof init?.body?.getReader === "function";
    const attempts = streaming ? 1 : Math.min(maxAttempts, proxies.length);
    const tried = new Set();
    let response;

    for (let attempt = 0; attempt < attempts; attempt++) {
      const index = pick(tried);
      tried.add(index);
      const label = `#${index + 1}/${proxies.length} (${redactProxy(proxies[index])})`;
      try {
        // Pass proxy as a plain URL string: Bun 1.2.x ignores object forms
        // and falls back to direct connections, while a string URL works
        // across Bun 1.2+ and 1.3+ and overrides NO_PROXY.
        response = await fetchImpl(input, {
          ...init,
          proxy: proxies[index],
        });
      } catch (error) {
        // The caller asked to stop: don't hide that behind another proxy.
        if (init?.signal?.aborted) throw error;
        cool(index, cooldownMs);
        advance(index);
        if (log) {
          const reason = error?.code || error?.message || String(error);
          const action = attempt + 1 < attempts ? "retrying next proxy" : "all attempts failed";
          log(`[opencode-multi-proxy] proxy ${label} network error (${reason}), cooldown ${cooldownMs}ms, ${action}`);
        }
        if (attempt + 1 >= attempts) throw error;
        continue;
      }

      // A real answer (even an error) ends the failover: don't retry it.
      if (!statuses.includes(response.status)) {
        current = index;
        if (log && attempt > 0) {
          log(`[opencode-multi-proxy] failover succeeded via proxy ${label} (HTTP ${response.status})`);
        }
        return response;
      }

      const waitMs = retryAfter(response, cooldownMs, maxCooldownMs);
      cool(index, waitMs);
      advance(index);
      if (log) {
        const action = attempt + 1 < attempts ? "switching to next proxy" : "all proxies exhausted";
        log(`[opencode-multi-proxy] proxy ${label} returned HTTP ${response.status} (cooldown ${waitMs}ms), ${action}`);
      }
      // The last response goes back as it is, so the caller can read the
      // real 429 body; only a response being retried is cancelled.
      if (attempt + 1 >= attempts) return response;
      await response.body?.cancel().catch(() => {});
    }

    return response;
  }

  return {
    fetch: proxyFetch,
    proxies,
    // For a host or a manual test that wants to say which proxy is current.
    get current() {
      return proxies[current];
    },
  };
}
