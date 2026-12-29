# Agent Maintenance Guide (`opencode-multi-proxy`)

This repository is a single-plugin OpenCode Zen free-models plugin for Magpie/OpenCode with multi-proxy HTTP 429 automatic failover and distinct identifiers so it can coexist side-by-side with the upstream plugin in Magpie.

## Upstream Tracking (Two Sources)

- **Protocol & anti-429 alignment (primary)**: `yetone/magpie` built-in OpenCode Zen (`internal/provider/opencode_*.go`, `internal/provider/opencode_prompt_2.4.4.txt`, `internal/gateway/zenfree*.go`, `internal/gateway/opencode_session.go`). Magpie's built-in OpenCode Zen receives OpenCode 2.4.4+ anti-429 fixes (gzip request compression, full harness system prompt, 12 core tool schemas, `Bash`->`shell` stand-in, Chat body shaping, subagent parent session lineage) ahead of `magpie-community/plugins`.
- **Plugin scaffold / streaming / model discovery**: `magpie-community/plugins` (`packages/zen-free/`), tracked via `upstream` remote (`git subtree split --prefix=packages/zen-free upstream/main`).

## Repository & Branch Layout

- `origin`: `https://github.com/xysele/opencode-multi-proxy` (standalone non-fork repo)
- `upstream`: `https://github.com/magpie-community/plugins` (monorepo; plugin scaffold corresponds to `packages/zen-free/`)
- `main`: Single-plugin root branch (installable directly via `magpie plugin add github:xysele/opencode-multi-proxy`).

## Coexistence & Protocol Invariants (Do Not Revert When Syncing)

To keep this plugin installable alongside upstream `@magpie-community/opencode-zen-free-auth` and aligned with `yetone/magpie`'s OpenCode 2.4.4+ protocol, preserve these on every sync:

- `package.json`:
  - `"name": "@xysele/opencode-multi-proxy"`
  - `"files"` must include `"proxy.mjs"`, `"shell.mjs"`, and `"opencode-prompt.txt"` (alongside `"opencode.mjs"`, `"opencode2.mjs"`, `"unc.mjs"`, etc.)
  - `"magpie.options"` must keep `{ "proxies": [], "cooldownMs": 60000 }`
  - `"repository"` points to `https://github.com/xysele/opencode-multi-proxy` (no `directory` field)
- `models.mjs`:
  - `export const PROVIDER = "opencode-multi-proxy"`
- `index.mjs` & `opencode.mjs`:
  - Export name: `ZenFreeProxyPlugin`
- `provider.mjs`:
  - Display name: `"OpenCode Zen Free Proxy"`
  - Wire `createProxyPool(...)` into `readRemote`, `latestVersion`, and the main inference `fetch` call.
  - Keep `yetone/magpie` OpenCode 2.4.4+ alignment:
    - `OPENCODE_VERSION >= "2.4.4"` + `compressOpenCodeBody()` (`Content-Encoding: gzip` on HTTPS `opencode.ai` POSTs)
    - Full OpenCode 2.4.4 system prompt (`opencode-prompt.txt`) prepended ahead of the agent's prompt
    - All 12 `CORE_TOOLS` with exact `CORE_SCHEMAS` + compatible `Bash` -> `shell` stand-in (`shell.mjs` + `tool-response.mjs`)
    - `shapeChatBody()` (`max_completion_tokens`, strip `max_tokens`/`prompt_cache_key`, `strict: false`, OpenCode 2.4.4 key order)
    - `sessionLineage()` (subagent parent session headers + cache affinity)

## Proxy Implementation Constraints (`proxy.mjs`)

- **Bun `proxy` option MUST be a plain string URL** (`proxy: proxies[index]`). Bun 1.2.x silently ignores object forms like `{ url, respectNoProxy }` and falls back to direct connections. A plain string works across Bun 1.2+ and 1.3+ and overrides `NO_PROXY`.
- **Config priority**: `options.proxies` -> `options.proxy` -> `process.env.ZEN_FREE_PROXIES` (keep only `ZEN_FREE_PROXIES` as the env var).
- **Failover behavior**: Sticky to the last healthy proxy; tracks per-request `tried` indices to never retry the same proxy twice in one request; honors `retry-after-ms` before `retry-after`; guards concurrent `advance()` updates; falls back to the earliest-expiring cooldown proxy if all proxies are cooling; emits redacted logs via `redactProxy` (never logging proxy credentials).

## Syncing Upstream & Releasing

1. Check `yetone/magpie` for any new OpenCode Zen changes in:
   - `internal/provider/opencode_client.go`
   - `internal/provider/opencode_gzip.go`
   - `internal/provider/opencode_prompt.go` & `internal/provider/opencode_prompt_*.txt`
   - `internal/gateway/zenfree.go` & `internal/gateway/zenfree_shell.go`
   - `internal/gateway/opencode_session.go`
2. Optionally sync `magpie-community/plugins`'s `packages/zen-free` (never merge `upstream/main` directly):
   ```sh
   git remote add upstream https://github.com/magpie-community/plugins.git 2>/dev/null || true
   git fetch upstream main
   UPSTREAM_ZEN=$(git subtree split --prefix=packages/zen-free upstream/main)
   git merge "$UPSTREAM_ZEN"
   ```
3. Resolve any conflicts while preserving all coexistence, `proxy.mjs`, and `yetone/magpie` OpenCode 2.4.4+ invariants above.
   - **`README.md` conflicts**: Keep ours (`git checkout --ours README.md && git add README.md`).
4. Run both Bun and Node test suites:
   ```sh
   bun test
   node --test index.test.mjs models.test.mjs session.test.mjs stream.test.mjs tool-response.test.mjs
   ```
5. Push `main`:
   ```sh
   git push origin main
   ```
