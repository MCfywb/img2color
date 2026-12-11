# MAP

核验时间：2026-12-11；范围：`d:\code\img2color-go` 当前工作区（`main` 分支，无 tag，未推送）。本文件只记录必要映射关系，不虚构环境。

## 目录与职责

```text
img2color-go/
├── api/index.js          # Vercel Serverless 入口（/api）
├── src/
│   ├── handler.js        # 共用请求处理：路由、CORS、状态码、错误原文、panic 复刻
│   ├── color.js          # 下载（含重定向上限）、解码、缩放、平均色（无格式白名单）
│   ├── config.js         # 解析 9 个环境变量
│   ├── referer.js        # 未锚定 Referer 正则
│   └── store.js          # Redis / MongoDB 单例与读写
├── server.js             # 常驻入口（node:http）
├── docs/context/         # 项目上下文文档
├── package.json / package-lock.json
├── vercel.json           # 无 routes，依赖文件系统路由
├── readme.md             # 面向使用者的部署与配置说明（Node）
├── .env / .env.example
└── .gitignore
```

## 依赖（package.json）

| 依赖 | 版本 | 用途 |
|---|---|---|
| `sharp` | ^0.35.6（libvips 8.18.8） | 解码 + Lanczos3 缩放；支持 JPEG/PNG/GIF/WebP/AVIF/TIFF/SVG，不支持 BMP（[D-015](./DECISIONS.md)） |
| `ioredis` | ^6.1.1 | Redis 客户端，懒连接 |
| `mongodb` | ^7.10.0 | MongoDB 客户端，惰性连接 |
| `dotenv` | ^18.0.10 | 读取 `.env` |

原 Go 依赖（`go-redis`、`mongo-driver`、`imaging`、`nfnt/resize`、`go-colorful`、`godotenv`、`chai2010/webp`）已随 `go.mod` / `go.sum` 一并删除，见 [D-013](./DECISIONS.md)。

## 配置（9 项，均来自 `.env`，无其他配置源）

| 变量 | 读取方式（[src/config.js](../../src/config.js)） | 默认/回退 |
|---|---|---|
| `REDIS_ADDRESS` | 拆分为 host / port | 空 → `127.0.0.1:6379` |
| `REDIS_PASSWORD` | 空串视为无密码 | — |
| `USE_REDIS_CACHE` | `=== 'true'`，大小写敏感 | 非 `true` 即关闭 |
| `REDIS_DB` | 严格整数解析（等价 `strconv.Atoi`） | 非法回退 `0` |
| `USE_MONGODB` | `=== 'true'`，大小写敏感 | 非 `true` 即关闭 |
| `MONGO_URI` | `new MongoClient(uri)` | 空字符串 |
| `MONGO_DB` | `db(name)`，集合名固定 `colors` | 空字符串 |
| `PORT` | 常驻入口监听 | 空时 `3000` |
| `ALLOWED_REFERERS` | 逗号分隔 + `trim`，不删空串 | 空值 → `['']` → 正则匹配全部 → 放行全部 |

## 部署映射

| 形态 | 入口 | 说明 |
|---|---|---|
| Vercel | [api/index.js](../../api/index.js) | 文件系统路由映射到 `/api`；[vercel.json](../../vercel.json) 不含 routes；Node 版本需在项目设置锁定 |
| 常驻服务器 | [server.js](../../server.js) | `node server.js`，监听 `PORT`（默认 3000），非 `/api` 路径返回 Go 风格 404（不带 CORS） |

## 运行时环境（本机，2026-12-11 核验）

| 项 | 实际值 | 备注 |
|---|---|---|
| Node.js | `v26.14.0`（npm 12.2.3） | `engines` 为 `26.x`（[D-014](./DECISIONS.md)） |
| Go | 仓库内已移除；便携版已删除 | 如需重新运行原实现需重新下载（[D-010](./DECISIONS.md)、[RUNBOOK.md](./RUNBOOK.md) §7） |
| Git | `main`，无 tag，未推送 | Go 实现可从历史 `93d52b5` 恢复 |

## 运行目标关系

- 业务代码：[src/handler.js](../../src/handler.js)、[src/color.js](../../src/color.js)、[src/config.js](../../src/config.js)、[src/referer.js](../../src/referer.js)、[src/store.js](../../src/store.js)；两个入口共用同一 handler。
- 测试与基准：已于 2026-12-11 全部删除（[D-016](./DECISIONS.md)），仓库只保留生产代码；历史实测结论见 [DECISIONS.md](./DECISIONS.md) 与 [RISKS.md](./RISKS.md)，相关文件仅存于 Git 历史。
