# Agent Maintenance Guide (`opencode-multi-proxy`)

This repository is a standalone Magpie/OpenCode plugin for OpenCode Zen free models with multi-proxy HTTP 429 automatic failover and distinct identifiers so it can coexist side-by-side with `@magpie-community/opencode-zen-free-auth`.

## Upstream Tracking Strategy (Read First!)

Because **Magpie built-in OpenCode Zen** (`yetone/magpie`, Go) and the **community plugin** (`magpie-community/plugins/packages/zen-free`, JS) are **not always in sync**, this repo tracks **both**, with clear roles:

| Upstream | Role | Priority | What to sync from it |
| --- | --- | --- | --- |
| **`yetone/magpie`** (built-in OpenCode Zen, Go) | **Primary protocol & anti-429 upstream** | **First (always check)** | OpenCode CLI version, `Content-Encoding: gzip`, full system prompt template (`opencode_prompt_*.txt`), core tool list & schemas, `Bash`→`shell` stand-in, Chat body shaping, session/subagent headers, `Retry-After-Ms` handling |
| **`magpie-community/plugins`** (`packages/zen-free`, JS) | **Secondary plugin-layer upstream** | **Second** | Model discovery (`models.mjs`), SSE stream collapse (`stream.mjs`), tool-response guard (`tool-response.mjs`), OpenCode 2.x adapter (`opencode2.mjs`), Windows UNC safety (`unc.mjs`) |

> **Why `yetone/magpie` is primary**: Zen's anti-429 / client-fingerprint checks (such as gzip body compression since OpenCode 2.4.3, full 2.4.4 system prompt, 12 core tool schemas, `openCodeChatBody`, `Bash`→`shell` stand-in) land in `yetone/magpie` first and may lag weeks behind in `magpie-community/plugins`.

### Last Synced Checkpoints (Update These After Every Sync!)

- `yetone/magpie` (`main`): `c59ad8d5813c25f746e8559a10772c7a548723f4` (2026-12-29)
- `magpie-community/plugins` (`packages/zen-free`): `470dbf278ed5098adb4fb65b6670c7c54c2c9104` (2026-12-27, `zen-free 0.1.39`)

### File Mapping: `yetone/magpie` → This Repo

| `yetone/magpie` file | Local target | What to check |
| --- | --- | --- |
| `internal/provider/opencode_client.go` | `provider.mjs` | `OpenCodeVersion`, `OpenCodeUserAgent`, `OpenCodeTools`, `OpenCodeToolSchemas`, `OpenCodeClient` headers, `OpenCodeEnvironment`, `OpenCodeProject` |
| `internal/provider/opencode_gzip.go` | `provider.mjs` (`compressOpenCodeBody`) | Gzip threshold, OS header byte, target host/scheme rules |
| `internal/provider/opencode_prompt.go` + `internal/provider/opencode_prompt_*.txt` | `provider.mjs` (`opencodePrompt`, `openCodeOutput`) + `opencode-prompt.txt` | System prompt template updates, placeholders, output limit cap |
| `internal/gateway/zenfree.go` | `provider.mjs` (`normalizeTools`, `shapeChatBody`, `addEnvironment`) | Tool hashing/spacing, Chat JSON key order, `max_completion_tokens`, `strict: false`, prompt injection |
| `internal/gateway/zenfree_shell.go` | `shell.mjs` + `tool-response.mjs` | `Bash`→`shell` schema matching & bidirectional parameter translation |
| `internal/gateway/opencode_session.go` | `provider.mjs` (`sessionLineage`) | Session seed priority, subagent parent session headers, affinity rules |
| `internal/gateway/opencode_zen_free_rest_test.go` | `proxy.mjs` (`retryAfter`) | Rate-limit rest headers (`retry-after-ms`, `retry-after`) |

## Fast Sync Workflow

### Step 1: Check `yetone/magpie` (Primary Protocol Upstream)

Run this one-liner using the checkpoint SHA above to see ONLY commits touching OpenCode Zen files since our last sync:

```sh
LAST_MAGPIE=c59ad8d5813c25f746e8559a10772c7a548723f4
gh api "repos/yetone/magpie/compare/${LAST_MAGPIE}...main" \
  --jq '.files[] | select(.filename | test("opencode_|zenfree|zen_bun")) | "\(.status)\t\(.filename)\t+\(.additions)/-\(.deletions)"'
```

Inspect diffs for any changed files directly via `gh api repos/yetone/magpie/contents/<path> --jq '.content' | base64 -d`, port changes according to the mapping table above, and update the `yetone/magpie` checkpoint SHA in this file.

### Step 2: Check `magpie-community/plugins` (Secondary Plugin Scaffold)

Never run `git merge upstream/main` directly (upstream is a monorepo). Split `packages/zen-free` first and inspect new commits before merging:

```sh
git remote add upstream https://github.com/magpie-community/plugins.git 2>/dev/null || true
git fetch upstream main
git log --oneline 470dbf278ed5098adb4fb65b6670c7c54c2c9104..upstream/main -- packages/zen-free
```

If there are new plugin-layer commits (`models.mjs`, `stream.mjs`, `tool-response.mjs`, `opencode2.mjs`, `unc.mjs`, or non-conflicting `provider.mjs` fixes):

```sh
UPSTREAM_ZEN=$(git subtree split --prefix=packages/zen-free upstream/main)
git merge "$UPSTREAM_ZEN"
```

- **`README.md` conflicts**: Always keep ours (`git checkout --ours README.md && git add README.md`).
- **`provider.mjs` / `tool-response.mjs` conflicts**: Keep our `yetone/magpie` 2.4.4+ protocol alignment and `proxy.mjs` wiring; never downgrade `OPENCODE_VERSION`, `CORE_TOOLS`/`CORE_SCHEMAS`, `opencode-prompt.txt`, `compressOpenCodeBody`, `shapeChatBody`, `shell.mjs`, or `sessionLineage`.
- Update the `magpie-community/plugins` checkpoint SHA in this file.

### Step 3: Verify Invariants, Test, and Push

```sh
bun test
node --test models.test.mjs session.test.mjs stream.test.mjs tool-response.test.mjs index.test.mjs
git push origin main
```

> Note: `index.test.mjs`, `models.test.mjs`, `session.test.mjs`, `stream.test.mjs`, and `tool-response.test.mjs` use `node:test` (run via `node --test`), while `proxy.test.mjs` and `keyless.test.mjs` use `bun:test` (run via `bun test`). Always run **both**.

## Coexistence & Protocol Invariants (Do Not Revert)

- `package.json`:
  - `"name": "@xysele/opencode-multi-proxy"`
  - `"files"` must include `"proxy.mjs"`, `"shell.mjs"`, and `"opencode-prompt.txt"` (alongside `"opencode.mjs"`, `"opencode2.mjs"`, `"unc.mjs"`, etc.)
  - `"magpie.options"` must keep `{ "proxies": [], "cooldownMs": 60000 }`
  - `"repository"` points to `https://github.com/xysele/opencode-multi-proxy` (no `directory` field)
- `models.mjs`: `export const PROVIDER = "opencode-multi-proxy"`
- `index.mjs` & `opencode.mjs`: Export name `ZenFreeProxyPlugin`
- `provider.mjs`:
  - Display name: `"OpenCode Zen Free Proxy"`
  - Wire `createProxyPool(...)` into `readRemote`, `latestVersion`, and the main inference `fetch` call.
  - Preserve `yetone/magpie` OpenCode 2.4.4+ alignment (gzip, full system prompt, 12 core schemas, `Bash`→`shell` stand-in, Chat body shaping, subagent lineage).
- `proxy.mjs`:
  - **Bun `proxy` option MUST be a plain string URL** (`proxy: proxies[index]`) — Bun 1.2.x silently ignores object forms.
  - **Config priority**: `options.proxies` → `options.proxy` → `process.env.ZEN_FREE_PROXIES`.
  - **Failover**: Sticky healthy proxy; per-request `tried` set; `retry-after-ms` before `retry-after`; concurrent `advance()` guard; earliest-expiring cooldown fallback; redacted logs via `redactProxy` (never log proxy credentials).
