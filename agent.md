# Agent Maintenance Guide (`zen-free-proxy`)

This package (`packages/zen-free` on `main`, published as root on `zen-free-dist`) is a fork of upstream `magpie-community/plugins` (`packages/zen-free`) with multi-proxy HTTP 429 automatic failover and distinct identifiers so it can coexist side-by-side with the upstream plugin in Magpie.

## Repository & Branch Layout

- `origin`: `https://github.com/xysele/magpie-plugins`
- `upstream`: `https://github.com/magpie-community/plugins`
- `main`: Full monorepo synced with `upstream/main`; edits live in `packages/zen-free/`.
- `zen-free-dist`: Subtree-split branch of `packages/zen-free/` (single-plugin root) used for direct installation via `magpie plugin add github:xysele/magpie-plugins#zen-free-dist`.

## Coexistence Invariants (Do Not Revert When Syncing Upstream)

To keep this plugin installable alongside upstream `@magpie-community/opencode-zen-free-auth`, preserve these identifiers on every upstream merge:

- `package.json`:
  - `"name": "@xysele/opencode-zen-free-proxy-auth"`
  - `"files"` must include `"proxy.mjs"` (alongside upstream's `"opencode.mjs"`, `"opencode2.mjs"`, etc.)
  - `"magpie.options"` must keep `{ "proxies": [], "cooldownMs": 60000 }`
- `models.mjs`:
  - `export const PROVIDER = "opencode-zen-free-proxy"`
- `index.mjs` & `opencode.mjs`:
  - Export name: `ZenFreeProxyPlugin`
- `provider.mjs`:
  - Display name: `"OpenCode Zen Free Proxy"`
  - Wire `createProxyPool(...)` into `readRemote`, `latestVersion`, and the main inference `fetch` call.

## Proxy Implementation Constraints (`proxy.mjs`)

- **Bun `proxy` option MUST be a plain string URL** (`proxy: proxies[index]`). Bun 1.2.x silently ignores object forms like `{ url, respectNoProxy }` and falls back to direct connections. A plain string works across Bun 1.2+ and 1.3+ and overrides `NO_PROXY`.
- **Config priority**: `options.proxies` -> `options.proxy` -> `process.env.ZEN_FREE_PROXIES` (only this single env var should be used).
- **Failover behavior**: Sticky to the last healthy proxy; tracks per-request `tried` indices to never retry the same proxy twice in one request; guards concurrent `advance()` updates; falls back to the earliest-expiring cooldown proxy if all proxies are cooling.

## Syncing Upstream & Releasing

Do **not** run a full `git merge upstream/main`: that pulls in upstream `.github/workflows/*` commits (which fail to push without `workflow` token scope and trigger unwanted CI on this fork) as well as unrelated packages. Sync **only** `packages/zen-free/`:

1. On `main`, fetch upstream and inspect changes to `packages/zen-free`:
   ```sh
   git fetch upstream main
   git log --oneline main..upstream/main -- packages/zen-free
   git diff main..upstream/main -- packages/zen-free
   ```
2. Apply upstream updates strictly inside `packages/zen-free/` (e.g., via `git checkout upstream/main -- packages/zen-free` or selective patching, then re-applying/preserving the coexistence invariants and `proxy.mjs` wiring above). Never add or modify `.github/workflows/`.
3. Run tests in `packages/zen-free/`:
   ```sh
   bun test
   ```
4. Commit on `main`, update `zen-free-dist` via subtree split, and push:
   ```sh
   git add packages/zen-free/
   git commit -m "zen-free-proxy: sync upstream packages/zen-free"
   SPLIT=$(git subtree split --prefix=packages/zen-free HEAD)
   git branch -f zen-free-dist "$SPLIT"
   git push origin main zen-free-dist
   ```
