# OpenCode Zen Free Proxy

OpenCode Zen 免费模型插件（多代理 429 自动切换版）：

- **协议与抗 429 对齐**（主上游）：对齐 [yetone/magpie](https://github.com/yetone/magpie) 内置 OpenCode Zen 的 OpenCode 2.4.4 协议（请求体 `gzip` 压缩、完整 2.4.4 系统提示词、12 个核心工具完整 Schema、`Bash`→`shell` 双向适配、Chat 请求体字段整形、子代理父会话亲和）。
- **插件框架与模型发现**（辅上游）：基于 [magpie-community/plugins](https://github.com/magpie-community/plugins) 的 `packages/zen-free`（自动模型发现、原生流式协议、SSE 断流保护）。
- **包名**：`@xysele/opencode-multi-proxy`
- **Provider ID**：`opencode-multi-proxy`（可与原版 `opencode-zen-free` 及 Magpie 内置 OpenCode Zen 同时并存）

## 安装与登录

```sh
magpie plugin add github:xysele/opencode-multi-proxy
magpie plugin login opencode-multi-proxy
```

登录时无需个人 Key，直接启用免费访问（或填写 `public`）。安装后通过 `opencode-multi-proxy/<model>` 使用（例如 `opencode-multi-proxy/big-pickle`）。

## 配置多代理（429 自动切换）

仅支持 `http://` 和 `https://` 代理（不支持 `socks5://`）：
- 请求粘滞使用当前可用代理，遇到 HTTP `429` 或网络错误时自动冷却（优先遵循响应头 `retry-after-ms`，其次 `retry-after`，默认 `cooldownMs`）并切换到下一个代理；当所有代理都返回 `429` 时透传最后的 `429` 响应。
- 当代理池已配置时，会显式传入 Bun 的 `proxy` 参数，**覆盖** Magpie 提供商页面的单代理设置；当代理池为空时，回退走 Magpie 默认/提供商代理或直连。
- 启动、切换代理与 429 诊断均会输出带 `[opencode-multi-proxy]` 前缀的**脱敏日志**（账号密码自动隐藏为 `***@host:port`），方便在 Magpie 插件日志中排查。

### 方式一：在 Magpie 插件选项中配置（推荐）

在 Magpie 客户端的插件列表中打开本插件的 **选项（Options）**，或使用 CLI 设置：

```sh
magpie plugin options @xysele/opencode-multi-proxy '{
  "proxies": [
    "http://user1:pass1@1.2.3.4:8080",
    "http://user2:pass2@5.6.7.8:8080"
  ],
  "cooldownMs": 60000
}'
```

### 方式二：通过环境变量配置

未在插件选项中配置 `proxies` 时，会回退读取环境变量 `ZEN_FREE_PROXIES`（支持逗号分隔、换行分隔或 JSON 数组）：

```sh
# 逗号分隔
export ZEN_FREE_PROXIES="http://user1:pass1@1.2.3.4:8080,http://user2:pass2@5.6.7.8:8080"

# 密码含逗号时可使用 JSON 数组
export ZEN_FREE_PROXIES='["http://user1:pa,ss1@1.2.3.4:8080","http://user2:pass2@5.6.7.8:8080"]'
```

> 提示：用户名或密码若包含 `@`、`:`、`/`、`#`、`%`、`?` 等特殊字符，需进行 URL 编码（例如 `@` 写为 `%40`）。
