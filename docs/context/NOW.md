# NOW

更新：2026-12-11

## 当前目标

1. 已完成：Node 版本在当前仓库内实现（[D-008](./DECISIONS.md)）。
2. 已完成：移除所有 Go 代码与文件（[D-013](./DECISIONS.md)）；readme 改写为 Node 部署说明；便携版 Go 已删除。
3. 已完成：格式支持以 sharp 能力为准，不追求与原 Go 版本一致（[D-015](./DECISIONS.md)）；不自行实现 BMP 解码。
4. 已完成：目标运行时为 Node.js 26.x（[D-014](./DECISIONS.md)），用户确认 Vercel 支持 Node 26。
5. 已完成：删除全部测试与基准代码，只保留生产代码（[D-016](./DECISIONS.md)）。
6. 已确认：不再补样本、不做 Redis / MongoDB 运行期验证、`.env` 继续跟踪（[D-017](./DECISIONS.md)）；`debug.log` 不提交、不处理。
7. 待用户通知：推送远端（当前领先 `origin/main` 30 个提交，未推送）。

## 进展

- 2026-12-10：建立上下文文档体系；便携版 Go 采集基准并实测否定方案四处假设；实现 `src/`、两个入口。
- 2026-12-11：删除 Go 代码与模块文件，`vercel.json` 改为文件系统路由；readme、`.gitignore`、`engines`（26.x）同步。
- 2026-12-11：两轮补样本并重采基准（最终 47 条用例 + 5 条 Referer 分支），最后一轮 `npm test` 55 项通过；随后移除 Go 代码并删除便携版 Go。
- 2026-12-11：移除格式白名单，改为 sharp 能解码即接受。
- 2026-12-11：按用户决定删除 `scripts/` 与 `test/`（36 个文件）并移除 `package.json` 的测试脚本，仓库只保留生产代码；AGENTS / PROJECT_INDEX / MAP / RUNBOOK / DECISIONS / RISKS 同步。
- 所有测试进程已关闭；未推送远端。

## 已确认事实（摘要）

- 业务代码：[src/handler.js](../../src/handler.js)、[src/color.js](../../src/color.js)、[src/config.js](../../src/config.js)、[src/referer.js](../../src/referer.js)、[src/store.js](../../src/store.js)；入口 [api/index.js](../../api/index.js) 与 [server.js](../../server.js)。
- 格式策略：不做白名单，sharp 可解码即接受（JPEG / PNG / GIF / WebP / AVIF / TIFF / SVG 等）；BMP 不支持。
- 仓库内无 Go 代码、无测试与基准代码；原实现与历史基准仅存于 Git 历史。
- 本机 Node `v26.14.0`，与 `engines` `26.x` 一致；用户确认 Vercel 支持 Node 26。

## 阻塞与验证缺口

| 事项 | 状态 | 详见 |
|---|---|---|
| 无自动化验证手段 | 测试与基准已删除，只能手工验证 | [D-016](./DECISIONS.md)、[R-001](./RISKS.md) |
| BMP 不支持（原实现支持） | 已确认不补，以 sharp 能力为准 | [D-015](./DECISIONS.md)、[R-003](./RISKS.md) |
| 缓存命中不写 MongoDB 仅代码证据 | 用户确认不做运行期验证 | [D-017](./DECISIONS.md)、[R-002](./RISKS.md) |
| `.env` 被 Git 跟踪 | 用户确认继续跟踪 | [D-017](./DECISIONS.md)、[R-006](./RISKS.md) |
| 无 tag，回滚依赖 Git 历史 | 待办；部署准备用户已确认不需要 | [R-008](./RISKS.md) |
| 根目录 `debug.log` | 用户确认不提交、不处理 | — |

## 下一步（待用户决定后执行）

1. 推送远端：需用户明确通知，命令为 `git -c http.proxy=http://127.0.0.1:7897 push`（不写入 git 配置）。
2. 部署准备（打 tag、Vercel 项目设置）用户已确认不需要。

## 证据入口

- Node 代码：[src/handler.js](../../src/handler.js)、[src/color.js](../../src/color.js)、[src/config.js](../../src/config.js)、[src/referer.js](../../src/referer.js)、[src/store.js](../../src/store.js)
- 部署：[vercel.json](../../vercel.json)、[readme.md](../../readme.md)
- 历史与方案：[可行性报告](./img2color-go-to-nodejs-迁移可行性分析报告.md)、[开发方案](./img2color-nodejs-开发方案.md)、[history/README.md](./history/README.md)
