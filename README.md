# OpenCode Zen Free Proxy

OpenCode Zen 免费模型插件（多代理 429 自动切换版），基于上游 `@magpie-community/opencode-zen-free-auth` 同步维护。

- 包名：`@xysele/opencode-zen-free-proxy-auth`
- Provider ID：`opencode-zen-free-proxy`（可与上游 `opencode-zen-free` 同时安装并存）

## 安装与登录

```sh
magpie plugin add github:xysele/magpie-plugins
magpie plugin login opencode-zen-free-proxy
```

> 注：`main` 分支根目录即为插件本身（`zen-free-dist` 与 `main` 保持同步，兼容旧安装地址）。

登录时无需个人 Key，直接启用免费访问（或填写 `public`）。安装后通过 `opencode-zen-free-proxy/<model>` 使用（例如 `opencode-zen-free-proxy/big-pickle`）。

## 配置多代理（429 自动切换）

仅支持 `http://` 和 `https://` 代理（不支持 `socks5://`）。请求会粘滞使用当前可用代理，遇到 HTTP `429` 或网络错误时自动冷却并切换到下一个代理；当所有代理都返回 `429` 时透传最后的 `429` 响应。

### 方式一：在 Magpie 插件选项中配置（推荐）

在 Magpie 客户端的插件列表中打开本插件的 **选项（Options）**，或使用 CLI 设置：

```sh
magpie plugin options @xysele/opencode-zen-free-proxy-auth '{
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
