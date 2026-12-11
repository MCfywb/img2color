# PROJECT_INDEX

## 项目定位

Img2color：单体、单路由的图片平均色提取 HTTP 服务。请求 `GET /api?img=<图片URL>`，返回 `{"RGB":"#RRGGBB"}`；按配置可选写 Redis 缓存（无 TTL）与 MongoDB `colors` 集合。

- 当前实现：Node.js（`src/` 业务层 + [api/index.js](./api/index.js) Vercel 入口 + [server.js](./server.js) 常驻入口），依赖见 [MAP.md](./docs/context/MAP.md)。
- 部署形态：Vercel Serverless（文件系统路由，`vercel.json` 不含 routes）与常驻进程（`node server.js`）。
- 历史：原 Go 1.20 实现已于 2026-12-11 从工作区移除（[D-013](./docs/context/DECISIONS.md)），仅保留在 Git 历史（`93d52b5` 及之前）。
- 测试与基准：全部测试与基准代码已于 2026-12-11 删除，仓库只保留生产代码（[D-016](./docs/context/DECISIONS.md)）。

> 详细关系见 [MAP.md](./docs/context/MAP.md)；当前进度见 [NOW.md](./docs/context/NOW.md)。

## 任务 → 入口

| 任务 | 先读 | 再定位 |
|---|---|---|
| 修改请求处理与响应 | [src/handler.js](./src/handler.js) | 响应头、状态码、错误原文、panic 无响应 |
| 修改颜色计算 | [src/color.js](./src/color.js) | 下载与重定向、解码与缩放、平均色（无格式白名单）；已知偏差见 [RISKS.md](./docs/context/RISKS.md) R-010 |
| 修改配置 / Referer / 存储 | [src/config.js](./src/config.js)、[src/referer.js](./src/referer.js)、[src/store.js](./src/store.js) | 9 项环境变量、未锚定正则、Redis/MongoDB |
| 查看/调整环境变量 | [docs/context/MAP.md](./docs/context/MAP.md)、[.env.example](./.env.example) | `.env`（只读，含密钥，勿复制内容） |
| 本地运行或验证服务 | [docs/context/RUNBOOK.md](./docs/context/RUNBOOK.md) | 前置条件、验证命令 |
| Vercel 部署 | [vercel.json](./vercel.json)、[api/index.js](./api/index.js) | 文件系统路由；Node 版本需在项目设置锁定 |
| 追溯迁移背景与旧方案 | [迁移可行性分析报告](./docs/context/img2color-go-to-nodejs-迁移可行性分析报告.md)、[Node.js 开发方案](./docs/context/img2color-nodejs-开发方案.md) | 与实测冲突处见 [RISKS.md](./docs/context/RISKS.md) |
| 恢复已删除的 Go 实现 | [docs/context/RUNBOOK.md](./docs/context/RUNBOOK.md) | 从 Git 历史检出 |
| 接续上次进度 | [NOW.md](./docs/context/NOW.md) | — |
| 追溯历史决策与归档 | [history/README.md](./docs/context/history/README.md) | — |

## 现有文档

| 文件 | 说明 |
|---|---|
| [readme.md](./readme.md) | 使用与部署说明（Node 部署步骤） |
| [docs/context/](./docs/context/) | 项目上下文专题，入口见 [AGENTS.md](./AGENTS.md) 文档地图 |
