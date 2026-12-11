# RUNBOOK

核验时间：2026-12-11。凡标「未执行」的步骤仅来自代码推导，**不是已验证结论**；执行前先确认前置条件。

## 1. 本地运行 Node 服务

前置条件：

- Node.js 26.x（`package.json` 的 `engines`）；本机 v26.14.0（[D-014](./DECISIONS.md)）。
- 依赖已安装（`node_modules/`）；项目根目录 `.env` 提供 9 项配置（见 [MAP.md](./MAP.md)）。

步骤（未执行）：

```powershell
# 在项目根目录 d:\code\img2color-go 执行
npm ci
node server.js
```

预期（代码推导）：监听 `PORT`（未设置时 `3000`），启动日志 `服务器监听在：<port>...`。

## 2. 请求验证

服务启动后逐个验证（未执行）：

| 场景 | 请求 | 预期 |
|---|---|---|
| 正常取色 | `GET /api?img=<图片URL>` | `200`，`Content-Type: application/json`，正文 `{"RGB":"#RRGGBB"}` 且末尾有换行 |
| 缺参 | `GET /api` | `400`，`text/plain; charset=utf-8`，`X-Content-Type-Options: nosniff`，正文 `缺少img参数` + 换行 |
| 预检 | `OPTIONS /api` | `200`，空正文 |
| 其他路径 | `GET /foo` | `404`，正文 `404 page not found` + 换行，**不带 CORS 头** |
| Referer 被拒 | `GET /api?img=...` 且 `Referer` 不匹配 `ALLOWED_REFERERS` | `403`，正文 `禁止访问` + 换行 |
| 提取失败 | 上游 4xx/5xx 或不可解码内容 | `500`，正文 `提取主色调失败：<错误原文>` + 换行 |
| 极端宽高比 | 宽高比超过 100:1（缩放后高度为 0） | 无响应、连接被关闭（复刻原 Go 的除零 panic） |

除 404 外，所有响应都带 `Access-Control-Allow-Origin: *`、`Access-Control-Allow-Methods: GET, OPTIONS`、`Access-Control-Allow-Headers: Content-Type, Referer`（代码位置：[src/handler.js](../../src/handler.js)）。

PowerShell 示例（未执行）：

```powershell
$u = "http://127.0.0.1:3000/api?img=" + [uri]::EscapeDataString("<图片URL>")
Invoke-WebRequest -Uri $u -Headers @{ Referer = "http://localhost/" } | Select-Object StatusCode, Headers, Content
```

## 3. 进程清理

- `Ctrl+C` 停止 `node server.js`；已注册 SIGINT / SIGTERM，退出时关闭服务并释放 Redis / MongoDB 连接。
- 结束后确认监听端口已释放（本机常用 3000）。

## 4. Vercel 部署（未执行）

- [vercel.json](../../vercel.json) 不含 routes，[api/index.js](../../api/index.js) 由文件系统路由映射到 `/api`。
- 需在 Vercel 项目设置中选择 Node.js 26.x（用户已确认平台支持，见 [R-005](./RISKS.md)），并配置 9 项环境变量。
- [readme.md](../../readme.md) 已改写为 Node 部署说明。

## 5. 测试与基准（已删除）

- 测试与基准代码已于 2026-12-11 全部删除（[D-016](./DECISIONS.md)），`package.json` 不再有 `test` / `test:parity` / `golden` 脚本。
- 验证只能按 §2 手工发起请求；历史测试结论（最后一次 `npm test` 55 项通过）保留在 [DECISIONS.md](./DECISIONS.md) 与 [RISKS.md](./RISKS.md)，不再可复现。

## 6. 变更环境变量

只改 `.env` 文件；没有命令行参数或其他配置源。`.env` 仍被 Git 跟踪（[R-006](./RISKS.md)），提交前确认其中不含需要保密的真实值。

## 7. 恢复已删除的 Go 实现（回滚，未执行）

Go 代码保留在 Git 历史（`93d52b5` 及之前），当前提交尚未推送远端：

```powershell
git checkout 93d52b5 -- api/img2color.go go.mod go.sum vercel.json
```

恢复后如需重新运行原实现，需重新下载便携版 Go（已删除，见 [D-010](./DECISIONS.md)）；测试与基准代码已删除（[D-016](./DECISIONS.md)），不再提供重采流程。
