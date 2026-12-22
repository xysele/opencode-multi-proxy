# Agent Maintenance Guide (`zen-free-proxy`)

This repository is a single-plugin fork of upstream `magpie-community/plugins`'s `packages/zen-free` subdirectory, with multi-proxy HTTP 429 automatic failover and distinct identifiers so it can coexist side-by-side with the upstream plugin in Magpie.

## Repository & Branch Layout

- `origin`: `https://github.com/xysele/magpie-plugins`
- `upstream`: `https://github.com/magpie-community/plugins` (monorepo; this plugin corresponds to `packages/zen-free/`)
- `main`: Single-plugin root branch (installable directly via `magpie plugin add github:xysele/magpie-plugins`). Its git history is the `git subtree split --prefix=packages/zen-free` history of upstream, so it shares common ancestors with upstream's `packages/zen-free` without carrying `.github/workflows` or other unrelated packages.
- `zen-free-dist`: Kept fast-forwarded to the same commit as `main` for backward compatibility with existing `#zen-free-dist` installs.

## Coexistence Invariants (Do Not Revert When Syncing Upstream)

To keep this plugin installable alongside upstream `@magpie-community/opencode-zen-free-auth`, preserve these identifiers on every upstream merge:

- `package.json`:
  - `"name": "@xysele/opencode-zen-free-proxy-auth"`
  - `"files"` must include `"proxy.mjs"` (alongside upstream's `"opencode.mjs"`, `"opencode2.mjs"`, etc.)
  - `"magpie.options"` must keep `{ "proxies": [], "cooldownMs": 60000 }`
  - `"repository"` points to `https://github.com/xysele/magpie-plugins` (no `directory` field)
- `models.mjs`:
  - `export const PROVIDER = "opencode-zen-free-proxy"`
- `index.mjs` & `opencode.mjs`:
  - Export name: `ZenFreeProxyPlugin`
- `provider.mjs`:
  - Display name: `"OpenCode Zen Free Proxy"`
  - Wire `createProxyPool(...)` into `readRemote`, `latestVersion`, and the main inference `fetch` call.

## Proxy Implementation Constraints (`proxy.mjs`)

- **Bun `proxy` option MUST be a plain string URL** (`proxy: proxies[index]`). Bun 1.2.x silently ignores object forms like `{ url, respectNoProxy }` and falls back to direct connections. A plain string works across Bun 1.2+ and 1.3+ and overrides `NO_PROXY`.
- **Config priority**: `options.proxies` -> `options.proxy` -> `process.env.ZEN_FREE_PROXIES` (keep only `ZEN_FREE_PROXIES` as the env var).
- **Failover behavior**: Sticky to the last healthy proxy; tracks per-request `tried` indices to never retry the same proxy twice in one request; guards concurrent `advance()` updates; falls back to the earliest-expiring cooldown proxy if all proxies are cooling.

## Syncing Upstream & Releasing

Do **not** run `git merge upstream/main` directly (upstream is a monorepo with `.github/workflows` and other packages). Instead, split upstream's `packages/zen-free` into a temporary commit and 3-way merge it into `main`:

1. Ensure `upstream` remote exists and fetch upstream `main`:
   ```sh
   git remote add upstream https://github.com/magpie-community/plugins.git 2>/dev/null || true
   git fetch upstream main
   ```
2. Extract upstream `packages/zen-free` history and 3-way merge into `main`:
   ```sh
   UPSTREAM_ZEN=$(git subtree split --prefix=packages/zen-free upstream/main)
   git merge "$UPSTREAM_ZEN"
   ```
3. Resolve any conflicts while preserving the coexistence invariants and `proxy.mjs` wiring above.
4. Run tests:
   ```sh
   bun test
   ```
5. Fast-forward `zen-free-dist` to `main` and push both:
   ```sh
   git branch -f zen-free-dist main
   git push origin main zen-free-dist
   ```
