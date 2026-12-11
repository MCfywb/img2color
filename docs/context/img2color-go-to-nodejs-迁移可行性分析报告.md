# img2color-go → Node.js 迁移可行性分析报告

| 项目 | 内容 |
|---|---|
| 分析对象 | `D:/code/img2color-go` |
| 分析日期 | 2026-12-10 |
| 迁移范围 | 完全替换为 Node.js，不再维护 Go 版本 |
| **行为约束** | **除明确授权的 WebP 新增能力外，迁移后所有行为必须与原有实现完全一致；不修改、不新增、不删除任何其他功能或逻辑，包括现有缺陷行为** |
| **新增能力** | **WebP 格式图片支持（唯一授权的行为扩展）；原有 JPEG/PNG/GIF 等格式行为保持不变** |
| **Node.js 版本** | **锁定 Node.js 24 LTS；本地、CI、Vercel、自管环境保持一致** |
| 部署形态 | Vercel Serverless + 自管服务器常驻进程，两者均需支持 |
| 外部依赖 | Redis 缓存、MongoDB 记录全部保留，行为不变 |
| 结论 | **可行，建议迁移**；主要风险集中在像素级结果一致性与原生依赖部署，均可控 |

> 本版相对上一版的变更：撤回多版本兼容改动，恢复锁定 Node.js 24 LTS 及配套依赖版本；WebP 支持作为唯一授权的行为扩展保留。其余"零行为变更"约束保持不变。

---

## 1. 执行摘要

本项目是一个**单接口、无状态计算型**服务：接收一个图片 URL，下载、缩放到宽 50px、计算平均 RGB、返回十六进制颜色，并顺带写 Redis 缓存和 MongoDB 记录。核心代码仅 `api/img2color.go` 一个文件，约 250 行，没有测试、没有构建流程、没有复杂业务规则。

本次迁移的唯一目标是**用 Node.js 重新实现同一份行为**，外加**一项明确授权的新能力：WebP 格式图片支持**。Go 版本中现存的每一处行为——包括无超时、无 URL 过滤、未锚定的 Referer 正则、回传内部错误原文、无 TTL 的缓存写入、每次请求无条件插入 MongoDB——都属于必须逐项复刻的契约，**不得视为待修问题**。WebP 是唯一例外：Node 版必须能解码 WebP，且处理管线与原有格式完全相同。

从技术角度看，Node.js 生态存在**可精确复刻现有行为**的成熟库，且"同一 handler + 双部署适配层"可以低成本同时满足 Vercel 与常驻服务器两种形态。迁移的难点**不在语言转换本身**，而在三件事：

1. **像素级结果一致性**：Go 与 Node 在缩放算法、alpha 预乘、取整方式上的细微差异，必须被逐项消除，不接受"近似一致"；WebP 复用同一管线，不改变这一要求；
2. **原生二进制跨平台部署**：`sharp` 依赖平台相关的预编译二进制，Vercel 构建机、本地开发机、CI、自管服务器的架构必须对齐；统一使用 Node.js 24 LTS 与 `sharp@0.35.6`；
3. **Serverless 下的连接管理**：Redis/MongoDB 客户端必须模块级单例复用，否则冷启动或高并发下会打满连接数——这是**实现手段**，不改变对外的任何行为。

这三项都有成熟的工程解法，详见第 5、6 节。**综合判断：在 Node.js 24 LTS 与 WebP 新增的约束下，迁移仍然可行，风险可控，建议执行。**

---

## 2. 现状分析

### 2.1 技术栈与依赖

| 类别 | 现状 |
|---|---|
| 语言 / 运行时 | Go 1.20 |
| HTTP | 标准库 `net/http`，单路由 `/api` |
| 图片解码 | `imaging.Decode`（标准库注册 JPEG/PNG/GIF；WebP 支持存疑，需实测确认）；`nfnt/resize` 做 Lanczos3 缩放 |
| 颜色计算 | `go-colorful`，把 0~1 浮点 RGB 转 Hex |
| 缓存 | `go-redis/redis/v8`，以 `base64(md5(imgURL))` 为键，无 TTL |
| 持久化 | MongoDB 官方 driver v1.12，每次请求 `InsertOne({url, color})` |
| 配置 | `godotenv` 读取项目根目录 `.env` |
| 部署 | `vercel.json` 的 `routes` 把 `/api` 指向 Go 文件；也可 `go run` 常驻 |

### 2.2 核心处理流程

```mermaid
flowchart TD
    A[客户端 GET /api?img=URL] --> B{OPTIONS?}
    B -->|是| Z1[200 空响应]
    B -->|否| C{Referer 白名单校验}
    C -->|拒绝| Z2[403 禁止访问]
    C -->|通过| D{img 参数为空?}
    D -->|是| Z3[400 缺少 img 参数]
    D -->|否| E[计算 base64(md5(URL)) 作为缓存键]
    E --> F{Redis 命中?}
    F -->|命中| I[写入 MongoDB]
    F -->|未命中| G[下载图片: 固定 UA, 无超时, 无 URL 过滤, 不检查状态码]
    G --> H[解码: JPEG/PNG/GIF + WebP 新增]
    H --> I2[等比缩放到宽 50px → 逐像素求平均 → Hex]
    I2 --> H1[写 Redis 缓存]
    H1 --> I
    I --> J[返回 JSON: {"RGB": "#RRGGBB"}]
```

### 2.3 必须逐项复刻的既有行为（WebP 除外）

下表列出的都是 Go 版本的**既有行为特征**，不是待办事项。Node 版本必须原样保留，任何一项发生改变都视为迁移不合格。**唯一例外是 WebP 支持，见 2.4。**

| 编号 | 既有行为 | 复刻要求 |
|---|---|---|
| P1 | `img` 参数可为任意 URL，不做协议校验、不做私网地址过滤、不做域名白名单 | **不得新增**任何 URL 或 IP 校验逻辑；`file://`、私网地址等输入必须保持 Go 版原有的失败/成功结果 |
| P2 | `http.DefaultClient` 无超时、无响应体大小限制；不检查 HTTP 状态码，直接把响应体交给解码器 | **不得新增**超时、大小上限、`limitInputPixels` 或状态码检查；上游返回非 2xx 时仍按 Go 的方式解码失败并报错 |
| P3 | Go 实测支持的格式集合（预计 JPEG/PNG/GIF，WebP 存疑） | 原有格式集合逐项复刻；**WebP 为例外，见 2.4**；不得启用其他 Go 不支持的格式（AVIF/TIFF/SVG） |
| P4 | Referer 白名单用 `.`/`*` 替换后的**未锚定**正则做模糊匹配；逗号分隔、trim；空配置等价于放行全部 | **不得修复**未锚定匹配；必须逐字符复刻同一正则语义，包括 `example.com` 可匹配 `evil-example.com` 等行为 |
| P5 | 500 响应把内部错误原文回传给客户端（`提取主色调失败：<err>`） | **不得收敛**为通用文案；必须回传同样的错误文本 |
| P6 | MongoDB 每次请求无条件 `InsertOne({url, color})`，无去重、无 TTL；插入失败仅记录日志，不影响响应 | **不得改**为 upsert、TTL 索引或忽略写入；失败处理必须保持"仅日志、不中断" |
| P7 | Redis 命中直接返回缓存值；写入不设 TTL；读写失败仅记录日志，不影响响应 | 逐项复刻，包括失败时的降级表现 |
| P8 | 响应头固定为 `Access-Control-Allow-Origin: *`、`GET, OPTIONS`、`Content-Type, Referer`；成功响应 `Content-Type: application/json`；错误响应为 `text/plain; charset=utf-8` 并带 `X-Content-Type-Options: nosniff` | 全部原样输出，不增不减 |
| P9 | 无测试、无监控埋点 | 迁移期建立的 golden 样本与测试**仅用于验证一致性**，不属于产品功能，不得引入运行时埋点或指标 |

> 说明：P1/P2/P4/P5 在通用安全实践中属于弱点，但在本次迁移中**不作为改造对象**。任何"顺手修一下"的改动都会破坏行为一致性，必须排除在范围之外。

### 2.4 唯一新增能力：WebP 支持

- **范围**：Node 版必须能解码 WebP 格式的图片 URL，这是本次迁移**唯一授权**的行为扩展。
- **处理管线**：WebP 图片走与 JPEG/PNG/GIF **完全相同**的处理链路——下载（固定 UA、无超时、无过滤、不检查状态码）→ 缓存键计算 → 缓存查询 → 解码 → 等比缩放至宽 50px（Lanczos3）→ 逐像素预乘平均 → Hex → 写 Redis（无 TTL）→ 写 MongoDB → 返回同样的 `{"RGB":"#RRGGBB"}`。
- **不改变的部分**：缓存键算法、缓存 TTL、MongoDB 写入方式、错误响应、Referer 校验、CORS 头、请求方法处理、超时与过滤行为，对 WebP 与原有格式**一视同仁**，没有任何分支差异。
- **与 Go 版的关系**：Go 版是否支持 WebP 需在迁移前实测；无论实测结果如何，Node 版都支持 WebP。
  - 若 Go 版实测支持 WebP → WebP 样本纳入 golden 全样本 100% 一致断言；
  - 若 Go 版实测不支持 WebP → WebP 样本单独断言"成功返回合法颜色值"，**不要求与 Go 一致**，因为它属于新增能力。
- **不扩展到其他格式**：AVIF、TIFF、SVG、BMP 等 Go 不支持的格式仍保持 Go 原有行为，不得因 `sharp` 默认支持而启用。

---

## 3. 迁移目标与边界

根据用户确认，本次迁移的硬约束为：

- **除 WebP 外零行为变更**：迁移后所有行为必须与原有实现完全一致，不修改、不新增、不删除任何功能或逻辑；P1–P9 全部原样保留；
- **WebP 为唯一新增能力**：仅增加 WebP 解码支持，且处理管线与原有格式完全相同；
- **Node.js 版本固定**：锁定 Node.js 24 LTS，本地、CI、Vercel、自管环境使用同一版本，依赖与 `engines` 与之匹配；
- **完全替换**：Go 代码不再维护，Node.js 是唯一实现；保留 Git tag 仅作为回滚手段，不改变产品行为；
- **双部署形态**：Vercel Serverless 与自管服务器常驻进程都要能跑，且业务逻辑必须共用同一份实现；两个入口的对外行为必须一致；
- **存储全保留**：Redis 缓存与 MongoDB 记录的键、值、写入时机、失败表现全部保持原样。

**明确不在本次范围内**（任何一项出现即视为越界）：

- 新增 URL 过滤、IP 校验、超时、体积限制等防护逻辑；
- 新增环境变量、配置项、命令行参数或功能开关（WebP 支持不通过开关实现）；
- 修改 Referer 正则、错误文案、响应头、响应体格式；
- **除 WebP 外**扩展图片格式支持范围，或修改缩放/取整/平均色算法；
- 修改缓存键算法、TTL、MongoDB 写入方式或失败处理；
- 新增鉴权、限流、监控埋点、日志字段或可观测性功能；
- 更换 Node.js 版本或调整依赖版本组合。

---

## 4. 目标架构设计

### 4.1 总体结构

```mermaid
flowchart LR
    subgraph Common[共用业务层 src/]
        H[handler: 校验 / 编排 / 响应]
        C[color: 下载 / 解码 / 缩放 / 色彩 / Hex]
        S[store: Redis + MongoDB 单例]
        CFG[config: 9 个原有环境变量]
    end
    V[api/index.js<br/>Vercel 入口] --> H
    N[server.js<br/>常驻入口] --> H
    H --> C
    H --> S
    H --> CFG
```

同一个 `createHandler()` 返回 `(req, res) => Promise<void>`，Vercel 入口 `export default` 它，常驻入口用 `node:http` 包一层。Vercel 的 Node.js Runtime 提供的 `req/res` 与 Node 内置对象兼容，因此**不需要 framework 适配层**。两个入口必须共用同一份业务代码，以保证行为一致。WebP 支持在 `src/color.js` 内实现，不新增模块、不改变 handler 结构。

### 4.2 关键选型对比

选型原则：**库能力只要足以复刻 Go 行为 + 支持 WebP 即可，不得使用其他超出 Go 的能力**。

**图片处理库**

| 方案 | 能力 | Node 版本要求 | 评价 |
|---|---|---|---|
| **sharp@0.35.6**（推荐） | 覆盖 Go 原有格式 + **WebP**；通过显式限制禁止 AVIF/TIFF/SVG 等其他格式 | `>=20.9.0`，Node 24 LTS 满足 | 精确控制解码范围；提供主流平台预编译二进制；需 golden 验证逐字节一致 |
| sharp@0.34.x | 能力相同，但为兼容旧 Node 版本而降档 | 兼容范围更广 | 本次已锁定 Node 24 LTS，无需降档，不选用 |
| jimp | 纯 JS，核心包无 WebP | 较广 | 需额外插件支持 WebP，增加不一致风险；不推荐 |
| @napi-rs/canvas | Canvas 语义 | 较广 | API 与"解码+缩放+取统计"不匹配，难以逐字节复刻 Go 算法 |
| Node 调 Go 子进程 / WASM | 复用现有二进制 | 广 | 进程开销大，违背"完全替换为 Node.js"目标 |

**其余依赖（Node.js 24 LTS 组合）**

| 职责 | 推荐版本 | `engines.node` | 理由 |
|---|---|---|---|
| HTTP | Node 内置 `node:http` + `fetch` | Node 24 内置 | 零框架；需显式对齐 Go 默认 HTTP 行为 |
| Redis | `ioredis@^6.1.1` | `>=20.0.0` | 懒连接，读写语义与 `go-redis` 对齐 |
| MongoDB | `mongodb@^7.10.0` | `>=20.19.0` | 惰性连接语义与 Go driver 一致 |
| 配置 | `dotenv@^18.0.10` | `>=12` | 仅本地/常驻开发读取 `.env` |
| Node 版本 | **锁定 Node.js 24 LTS** | `24.x` | 满足上述全部依赖的 `engines` 要求，环境统一 |

### 4.3 推荐目录结构

```text
img2color-node/
├── api/
│   └── index.js              # Vercel Serverless Function 入口（/api）
├── src/
│   ├── handler.js            # 共用请求处理逻辑
│   ├── color.js              # 下载 + 解码（含 WebP）+ 逐像素平均色计算
│   ├── store.js              # Redis / MongoDB 单例与读写
│   ├── config.js             # 仅解析原有 9 个环境变量
│   └── referer.js            # 逐字符复刻 Go 的未锚定正则逻辑
├── server.js                 # 常驻入口，node:http
├── test/
│   ├── golden/               # Go 版输出快照，作为一致性基准
│   │   ├── cases.json        # 原有格式基准
│   │   └── webp.json         # WebP 样本（视 Go 是否支持决定断言方式）
│   └── parity.test.js        # Go/Node 对比测试（原有格式全样本 100%）
├── package.json
├── vercel.json
└── README.md
```

> 不设 `ssrf.js`、不设任何防护模块或 WebP 开关。这类文件本身就是行为变更的证据。WebP 支持是 `sharp` 的原生能力，只需在解码范围中放行，不需要新增模块。不使用容器化配置：`sharp` 作为普通依赖安装，由部署环境提供与 Vercel 一致的 Linux/glibc 运行时即可。

### 4.4 核心逻辑骨架（严格复刻版 + WebP）

```js
// src/color.js — 仅示意，完整实现见《img2color-nodejs-开发方案》
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ...'; // 与 Go 版逐字符一致

async function extractMainColor(imgUrl) {
  const key = crypto.createHash('md5').update(imgUrl).digest('base64'); // 与 Go 缓存键逐字节一致

  const cached = await store.redisGet(key);
  if (cached) return cached;

  // 不校验 URL、不设超时、不限制大小、不检查响应状态码
  const res = await fetch(imgUrl, { headers: { 'User-Agent': UA } });
  const buf = Buffer.from(await res.arrayBuffer());

  // 解码范围 = Go 原有格式 + WebP；禁止 AVIF/TIFF/SVG 等其他格式
  // 所有格式共用同一缩放与平均色管线，无分支差异
  const color = await computeGoEquivalentColor(buf);

  await store.redisSet(key, color);       // 无 TTL
  await store.mongoInsert(imgUrl, color); // 每次请求都写，失败仅记日志
  return color;
}
```

> **透明图片**：Go 的 `RGBA()` 返回预乘 alpha 的 16bit 值且忽略 alpha 通道，透明区域会把颜色拉向黑色。这是**既有行为**，Node 必须逐字节复刻，包括这个表现（WebP 也走同一规则）；不得改为白底合成、`raw` 通道直取或其他"更合理"的算法，也不得提供模式开关。

### 4.5 部署适配

**Vercel Serverless**

- `api/index.js` 由 Vercel 文件系统路由自动映射到 `/api`，无需 `rewrites`、`routes` 或 `functions.maxDuration`；保持平台默认，与 Go 版部署条件一致；
- **在项目设置中锁定 Node.js 24.x**，与本地、CI、自管环境保持一致；`package.json` 的 `engines` 为 `24.x`；
- `sharp` 必须作为**普通依赖**安装；若使用打包器，标记为 `external`；
- 本地若用 macOS ARM 开发而 Vercel 用 Linux x64，锁文件不要跨 OS 直接复用；CI 中用 `npm install --os=linux --cpu=x64 --libc=glibc` 生成部署产物；
- Vercel 限制参考（Fluid compute）：Hobby 内存 2 GB / 1 vCPU、函数最长 300s；Pro 可配至 4 GB / 2 vCPU、最长 800s；请求与响应体默认 4.5 MB；函数包未压缩 250 MB。本服务远低于这些上限，**不是瓶颈**。此处仅陈述平台约束，不调整任何应用行为。

**自管服务器常驻**

- `server.js` 用 `node:http` 启动，监听 `PORT`（默认 3000），仅把 `/api` 交给 handler；与 Go 版 `http.ListenAndServe(":"+port, nil)` 的路由范围一致；
- 在 Node.js 24 LTS 环境中以 `node server.js` 直接启动；部署机需提供与 Vercel 构建环境一致的 Linux/glibc 运行时，避免 `sharp` 原生二进制差异；**不使用容器化方式**；
- Redis/MongoDB 客户端在模块顶层初始化一次，跨请求复用；这是实现手段，不改变请求/响应内容；
- **不新增**请求耗时、错误计数、上游状态等运行时指标或日志字段。

---

## 5. 行为一致性保障

### 5.1 必须保持的行为对照

| 行为 | Go 现状 | Node 目标 | 一致性判断 |
|---|---|---|---|
| 缓存键 | `base64(md5(URL))` | `crypto.createHash('md5').update(URL).digest('base64')` | 必须逐字节一致（含 WebP） |
| 请求方法 | 仅 OPTIONS 特判，其余方法均走完整流程 | 完全一致 | 必须一致 |
| 响应头 | CORS 三项；成功 `application/json`；错误 `text/plain; charset=utf-8` + `X-Content-Type-Options: nosniff` | 原样输出 | 必须一致 |
| 响应体 | `{"RGB":"#RRGGBB"}`，末尾带换行 | 原样输出，含换行 | 必须一致 |
| Referer 校验 | 逗号分隔、trim、**不过滤空串**、未锚定正则、空配置放行 | 逐字符复刻，不修复 | 必须一致 |
| Redis 读写 | 命中直接返回；写入无 TTL；失败仅记日志 | 相同 | 必须一致 |
| MongoDB 写入 | 每次请求插入 `{url, color}`；失败仅记日志 | 相同（含 WebP） | 必须一致 |
| 错误响应 | 400 / 403 / 500，500 回传错误原文 | 相同，不收敛文案 | 必须一致 |
| 格式范围 | Go 实测支持的格式集合 | 原有格式严格复刻；**WebP 为唯一新增**；其他格式不放行 | 原有格式必须一致 |
| 无超时/无过滤/无大小限制 | 既有行为 | 原样保留，不新增防护（WebP 同样适用） | 必须一致 |
| 两个部署入口 | Go 可 Vercel / 常驻 | 两个入口行为一致 | 必须一致 |
| Node 版本 | 不适用 | 锁定 Node.js 24 LTS | 不适用 |

### 5.2 必须逐项消除的差异点

| 差异点 | 对齐要求 |
|---|---|
| 缩放实现 | `nfnt/resize` 与 libvips 的 Lanczos3 实现细节不同；必须显式指定 `kernel: 'lanczos3'` 并用 golden 验证到逐字节一致，不接受"差 1–2 个色阶" |
| 平均色精度 | Go 用 16bit 预乘值累加后除以 65535；必须用等价的整数算法复刻，不得用 8bit 均值近似 |
| Alpha 处理 | 必须复刻 Go 的预乘语义（透明区域贡献黑色），WebP 同样适用；不得提供模式开关 |
| 格式覆盖 | 原有格式以 Go 实测为准；**WebP 放行**；AVIF/TIFF/SVG 等仍禁止，避免引入 Go 不具备的能力 |
| HTTP 默认行为 | 重定向次数、User-Agent、自动解压、状态码处理均须与 `http.DefaultClient` 对齐；不检查 `res.ok` |
| 并发模型 | Go 每请求 goroutine；Node 事件循环属于实现细节，不得造成任何响应差异 |

### 5.3 验证方案

1. **迁移前**：从生产流量中挑选 30–50 个 URL，覆盖 Go 实测支持的每种格式、透明/不透明、横图/竖图/极端宽高比、小图/大图，记录 Go 版输出作为 golden 快照；**额外准备一组 WebP 样本**；
2. **迁移中**：Node 版跑同一批原有格式 URL，与快照逐条比对，**全部样本必须 100% 一致**；任何差异都是缺陷，必须修正 Node 实现，**不得通过修改 Go 行为、放宽断言或"接受差异"来绕过**；
3. **WebP 验证**：按 2.4 的两种情况处理——Go 支持则纳入 golden 100% 断言；Go 不支持则断言"成功返回合法颜色值且与原有格式走同一处理链路"，并额外断言其缓存、MongoDB 记录、响应头与原有格式一致；
4. **迁移后**：Vercel Preview 与常驻实例并行双跑，比对状态码、响应头、响应体、缓存命中路径与 MongoDB 记录，连续 1–3 天无任何差异后再切生产；全程使用统一的 Node.js 24 LTS 环境；
5. **回滚**：保留 Go 版 Git tag 与旧部署，切换后至少保留 1–2 周可回滚窗口。

---

## 6. 风险分析与缓解

| 风险 | 等级 | 说明 | 缓解措施 |
|---|---|---|---|
| 颜色结果不一致 | 高 | 直接影响页面展示，且零差异约束下不可接受 | golden 全样本 100% 断言；逐字节复刻整数算法；显式指定 kernel；双跑比对 |
| WebP 引入导致原有格式回归 | 中–高 | 解码范围扩展时可能误改共用管线 | WebP 只放行解码，不新增分支；原有格式 golden 断言保持不变且必须先通过 |
| WebP 在 Go 不支持时的语义差异 | 中 | Go 返回错误而 Node 返回颜色，属于授权的新增能力 | 单独维护 WebP 样本集，不混入原有格式 golden；README 明确标注为新增能力 |
| sharp 原生二进制跨平台不一致 | 中 | 本地/CI/Vercel/自管架构不同会导致安装或运行失败 | 统一 Node.js 24 LTS；锁文件按目标平台生成；CI 显式指定 os/cpu/libc；自管环境使用与 Vercel 一致的 Linux/glibc |
| Serverless 连接数打满 | 中 | 每请求新建 Redis/Mongo 连接会耗尽连接数 | 模块级单例；不在 handler 内 `connect()`；属于实现手段，不改变行为 |
| 无意中引入行为变更 | 高 | 迁移中最常见的越界：顺手加防护、改文案、扩格式 | 以第 3 节"不在范围内"清单为红线（WebP 除外）；每次提交做 golden 回归；评审逐项对照 5.1 |
| 现有安全弱点被误认为需修 | 中 | P1/P2/P4/P5 属于既有行为，修复即违反约束 | 在 README 与代码注释中明确标注"按原行为保留，不修" |
| 完全替换缺少回退 | 中 | 无 Go 兜底 | 保留 Git tag 与旧部署 1–2 周；灰度期间保留双跑对比能力 |
| 运维习惯切换 | 低 | 团队需熟悉 Node 部署与排障 | 文档化启动/日志/健康检查；统一 Node.js 24 LTS 运行时 |

---

## 7. 工作量估算

粗估，假设一人执行、已具备 Node.js 基础，**不含安全加固、功能新增或行为调整（WebP 除外）**：

| 阶段 | 内容 | 估算 |
|---|---|---|
| 1. 基础骨架 | 目录、`package.json`（`engines` 锁定 Node 24）、9 项配置解析、两个入口 | 0.5 人日 |
| 2. HTTP 与 Referer 逐字符复刻 | 响应头/响应体/错误文本/未锚定正则 | 0.5 人日 |
| 3. 图片处理逐字节对齐 | 解码范围、Lanczos3、预乘平均色、golden 比对 | 1 人日 |
| 4. **WebP 支持与回归验证** | 放行 WebP 解码、WebP 样本集、原有格式回归 | 0.5 人日 |
| 5. 缓存与存储复刻 | Redis/Mongo 单例、写入时机、失败仅日志 | 0.5 人日 |
| 6. 双部署适配 | Vercel 入口 + 常驻入口（直接 `node server.js` 启动） | 0.5 人日 |
| 7. 验证与切换 | golden 全量比对、双跑、灰度、回滚预案 | 0.5–1 人日 |
| **合计** | | **约 4–5 人日** |

其中"图片处理与逐字节对齐"是唯一可能超时的环节；如果 `sharp@0.35.6` 无法在 golden 上做到全样本一致，需要改用逐像素读取并按 Go 的整数算法计算，工作量另计。

---

## 8. 成本与运维影响

- **运行时成本**：本服务计算量极小（50px 缩略图 + 平均色），主要耗时在网络下载。Vercel 按 active CPU time 与预置内存时间计费，等待 I/O 不计入 active CPU，Node 版成本预计与 Go 版接近；`sharp` 的 libvips 线程池会略增内存占用，但远低于 2 GB 上限。
- **依赖成本**：Node 版引入 `sharp@0.35.6`、`ioredis@6.1.1`、`mongodb@7.10.0`、`dotenv@18.0.10`，依赖数量多于 Go 版，但均为成熟稳定包；这些依赖**仅用于实现等价行为 + WebP 支持**，不带来其他新能力。
- **环境一致性**：本地、CI、Vercel 与自管服务器均使用 Node.js 24 LTS，减少跨环境差异带来的不确定性。
- **运维复杂度**：需要同时维护 Vercel 与自管两套部署，建议用同一份 9 项环境变量清单与同一 Node.js 版本，避免配置漂移；自管侧直接以 `node server.js` 启动，不引入容器化层。
- **可维护性**：Node 版更容易被前端/全栈团队接手；但迁移本身**不改善**现有健壮性、安全性或除 WebP 外的功能范围，这些方面与 Go 版完全相同。

---

## 9. 结论与建议

**结论：在 Node.js 24 LTS 与 WebP 新增的约束下，迁移可行，建议执行。**

理由：

1. 服务形态极简（单接口、无状态、无复杂业务规则），Node.js 有足以逐字节复刻现有行为的成熟库，且 `sharp` 原生支持 WebP；
2. 双部署形态可通过"共用 handler + 薄入口适配"实现，无需引入框架，工程量可控（约 4–5 人日）；
3. 主要风险是像素级一致性与原生二进制部署，二者都有明确、可验证的缓解手段；
4. 全程以 golden 全样本 100% 一致为硬性验收线（WebP 按授权例外单独处理），任何行为差异都视为迁移失败，从而保证"行为一一对应"可验证。

**执行建议（按顺序）：**

1. 先采集 golden 样本并记录 Go 版输出，包括一组 WebP 样本，这是迁移的回归基准；
2. 用 Node 实现核心计算并完成一致性比对，**原有格式全部样本必须 100% 一致**，包括透明图片；WebP 单独验证；
3. 接入 Redis/MongoDB 单例，实现 Vercel 与常驻两个入口；
4. 在统一的 Node.js 24 LTS 环境下完成全量 golden 验证；
5. 在 Vercel Preview 与一台自管机器双跑，观察 1–3 天；
6. 再切生产流量，保留 Go 版 Git tag 与旧部署至少 1–2 周；
7. 全程对照第 3 节"不在范围内"清单评审（WebP 除外），确保没有任何顺手加固或功能扩展。

**什么情况下不建议迁移**：如果团队 Go 熟练度显著高于 Node.js、且现有 Vercel Go 部署长期稳定，则本次迁移的净收益有限（因为除 WebP 外不带来任何行为或功能改善），可维持现状。

---

## 10. 参考依据

- Vercel Functions 限制（内存、时长、请求/响应体、包大小）：<https://vercel.com/docs/functions/serverless-functions/limits>
- sharp 0.35.6 安装与 Node 版本要求（`>=20.9.0`）：<https://sharp.pixelplumbing.com/install>
- Node.js 发布状态：<https://nodejs.org/en/about/previous-releases>
- 项目现状来源：`D:/code/img2color-go` 的 `readme.md`、`go.mod`、`vercel.json`、`api/img2color.go`

> 报告中的 Vercel 限额与依赖 `engines` 基于 2026-12-10 查阅的官方数据，实施前建议再次核对。配套实施文档为 `img2color-nodejs-开发方案.md`，两者口径一致：锁定 Node.js 24 LTS、WebP 为唯一新增能力、其余零行为变更、约 4–5 人日、golden 原有格式全样本 100% 一致、仅保留原有 9 个环境变量、不使用容器化部署。
