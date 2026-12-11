# img2color-go → Node.js 详细开发方案

| 项目 | 内容 |
|---|---|
| 配套文档 | `img2color-go-to-nodejs-迁移可行性分析报告.md` |
| 方案日期 | 2026-12-10 |
| 迁移范围 | 完全替换为 Node.js；Vercel Serverless + 自管服务器常驻双部署；Redis/MongoDB 全保留 |
| **行为约束** | **除明确授权的 WebP 新增能力外，迁移后所有行为必须与原有实现完全一致；不修改、不新增、不删除任何其他功能或逻辑，包括现有缺陷行为** |
| **新增能力** | **WebP 格式图片支持（唯一授权的行为扩展），原有格式行为不受影响** |
| **Node.js 版本** | **锁定 Node.js 24 LTS，本地 / CI / Vercel / 自管环境保持一致；不使用容器化部署** |
| 目标代码目录 | 建议新建 `D:/code/img2color-node`（原 Go 仓库保持只读，仅作基准与回滚） |
| 交付物 | 可运行的新项目 + 一致性测试 + 双部署配置 + 灰度切换记录 |

> 本版相对上一版的变更：撤回多版本兼容改动，`engines`、依赖与 Vercel 项目设置恢复为锁定 Node.js 24 LTS 的组合；移除全部容器化（Docker）相关内容，自管侧改为直接 `node server.js` 启动；WebP 支持作为唯一授权的行为扩展保留，处理管线与原有格式完全相同。其余"零行为变更"约束保持不变。

---

## 1. 开发原则

1. **除 WebP 外零行为变更**：Go 版的既有弱点（无超时、无 URL 过滤、未锚定 Referer 正则、错误原文回传、无 TTL、无条件插入 MongoDB）全部原样保留，不得修复。
2. **WebP 是唯一例外**：只放行 WebP 解码，**不新增开关、不新增模块、不新增分支**；WebP 必须复用与 JPEG/PNG/GIF 完全相同的下载、缩放、平均色、缓存与响应链路。
3. **以 Go 输出为唯一真相**：原有格式的任何"更合理"实现，只要与 golden 输出不一致，就是错误实现；必须修改 Node 侧，不得放宽断言或修改 Go 基准。WebP 按第 2.4 节的授权方式单独验证。
4. **一份业务代码，两个薄入口**：`src/` 中的 handler 不感知部署环境；Vercel 与常驻入口只做导出方式差异，对外行为必须一致。
5. **Node.js 版本统一**：锁定 Node.js 24 LTS；`engines`、依赖、Vercel 项目设置、CI、自管服务器均使用同一版本，避免环境差异导致结果不一致。
6. **不使用容器化部署**：不引入 Dockerfile / `.dockerignore` 等容器化配置；自管服务器在安装好 Node.js 24 LTS 的 Linux/glibc 环境中直接以 `node server.js` 启动。
7. **依赖版本锁定**：使用 `npm ci` 安装，提交 `package-lock.json`；依赖仅用于实现等价行为 + WebP 支持，不启用其他超出 Go 的能力。

**红线清单（任何一项出现即视为迁移不合格）**：

- 新增 URL/IP 校验、超时、`Content-Length` 检查、`limitInputPixels`；
- 新增环境变量、模式开关、功能开关（**包括 WebP 开关**）；
- 修复 Referer 未锚定正则、收敛 500 错误文案；
- **除 WebP 外**启用 Go 不支持的图片格式（AVIF/TIFF/SVG/BMP），或修改缩放/取整/平均色算法；
- 修改缓存键、TTL、MongoDB 写入时机或失败处理；
- 新增鉴权、限流、监控埋点、日志字段；
- 改变响应头、响应体（含末尾换行）、状态码或错误文本；
- 更换 Node.js 版本或调整依赖版本组合；
- 引入容器化配置或容器运行时依赖。

---

## 2. 技术基线与版本

核实时间：2026-12-10，来源为 npm registry 与 nodejs.org 官方发布页。锁定 Node.js 24 LTS 及与其 `engines` 匹配的依赖版本。

| 项目 | 选定版本 | `engines.node` | 说明 |
|---|---|---|---|
| Node.js | **24 LTS** | `24.x` | 本地、CI、Vercel、自管服务器全部统一 |
| `sharp` | `^0.35.6` | `>=20.9.0` | 用于复刻 Go 的解码与缩放 + **WebP 支持**；libvips ≥8.18.8；不得启用 AVIF/TIFF/SVG |
| `ioredis` | `^6.1.1` | `>=20.0.0` | 懒连接，读写语义与 `go-redis` 对齐 |
| `mongodb` | `^7.10.0` | `>=20.19.0` | 惰性连接语义与 Go driver 一致 |
| `dotenv` | `^18.0.10` | `>=12` | 仅本地/常驻开发读取 `.env` |
| 测试 | Node 内置 `node:test` | Node 24 内置 | 零依赖，仅用于验证一致性，不进入运行时 |
| 自管运行时 | Linux / glibc，直接运行 `node server.js` | — | 与 Vercel 构建环境一致，避免 `sharp` 二进制差异；不使用容器化 |

> 为什么锁定 Node.js 24 LTS：`sharp@0.35.6` 要求 `>=20.9.0`、`mongodb@7.10.0` 要求 `>=20.19.0`、`ioredis@6.1.1` 要求 `>=20.0.0`，Node 24 LTS 全部满足；同时避免降档依赖带来的能力差异与多版本验证成本。`sharp@0.34.x` / `mongodb@6.x` 属于为兼容旧 Node 而降档的组合，本次不采用。

---

## 3. 目标文件结构

```text
img2color-node/
├── api/
│   └── index.js              # Vercel Serverless Function 入口
├── src/
│   ├── config.js             # 仅解析原有 9 个环境变量
│   ├── referer.js            # 逐字符复刻 Go 的未锚定正则
│   ├── store.js              # Redis / MongoDB 单例与读写
│   ├── color.js              # 下载 + 解码（含 WebP）+ 逐像素平均色计算
│   └── handler.js            # 共用请求处理逻辑（唯一业务入口）
├── server.js                 # 常驻服务器入口
├── scripts/
│   └── collect-golden.js     # 从 Go 版批量采集基准输出（仅测试工具）
├── test/
│   ├── golden/
│   │   ├── cases.json        # 原有格式 → Go 版颜色基准
│   │   └── webp.json         # WebP 样本（单独断言集）
│   ├── color.test.js
│   ├── referer.test.js
│   ├── handler.test.js
│   └── parity.test.js        # 原有格式全样本 100% 一致性断言
├── .env.example              # 仅 9 个原有变量
├── .gitignore
├── package.json
├── package-lock.json
├── vercel.json
└── README.md
```

> 不设 `ssrf.js`、不设任何防护模块、不设 WebP 开关。WebP 支持是 `sharp` 的原生能力，只需在解码范围中放行，不需要新增模块或配置。不设 `Dockerfile`、`.dockerignore` 或其他容器化配置。

---

## 4. 环境变量契约（严格 9 项）

| 变量 | 必填 | 默认值 | 解析规则（与 Go 一致） | 备注 |
|---|---|---|---|---|
| `REDIS_ADDRESS` | 否 | `''` | `host:port` 字符串 | Go 的 `redis.Options.Addr`；Node 需拆分 host/port，仅是实现适配 |
| `REDIS_PASSWORD` | 否 | 空 | 空字符串视为无密码 | |
| `USE_REDIS_CACHE` | 否 | `false` | **仅字面量 `true`，大小写敏感**（Go 用 `== "true"`） | `True`/`TRUE` 必须视为 false |
| `REDIS_DB` | 否 | `0` | 整数，非法回退 0 | |
| `USE_MONGODB` | 否 | `false` | 同上，大小写敏感 | |
| `MONGO_URI` | 否 | `''` | 连接串 | 仅在 `USE_MONGODB=true` 时使用 |
| `MONGO_DB` | 否 | `''` | 数据库名 | 集合名固定 `colors` |
| `PORT` | 否 | `3000` | 字符串，直接用于监听 | 仅常驻入口使用；Vercel 忽略 |
| `ALLOWED_REFERERS` | 否 | `''` | 逗号分隔、`TrimSpace`、**不过滤空串** | `strings.Split("", ",")` 得到 `[""]`，空正则匹配一切，等价于放行全部 |

**WebP 不需要任何配置项**：它始终启用，走与原有格式相同的管线。若出现 `ENABLE_WEBP` 之类的开关，即视为越界。

`.env.example`（仅 9 项，不含真实值）：

```dotenv
REDIS_ADDRESS=127.0.0.1:6379
REDIS_PASSWORD=
USE_REDIS_CACHE=false
REDIS_DB=0
USE_MONGODB=false
MONGO_URI=
MONGO_DB=
PORT=3000
ALLOWED_REFERERS=
```

---

## 5. 逐文件实现说明

### 5.1 `package.json`

```json
{
  "name": "img2color-node",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": "24.x"
  },
  "scripts": {
    "dev": "node server.js",
    "start": "node server.js",
    "test": "node --test",
    "test:parity": "node --test test/parity.test.js",
    "golden": "node scripts/collect-golden.js"
  },
  "dependencies": {
    "dotenv": "^18.0.10",
    "ioredis": "^6.1.1",
    "mongodb": "^7.10.0",
    "sharp": "^0.35.6"
  }
}
```

`engines.node` 锁定 `24.x`，满足 `sharp@0.35.6`、`mongodb@7.10.0`、`ioredis@6.1.1` 的 `engines` 要求，并与 Vercel 项目设置、CI、自管服务器保持一致。

安装命令：`npm install`（**此步骤会添加软件包，按你的要求先在此提示**；若你不希望我执行，实现阶段由你自行运行）。

### 5.2 `vercel.json` 与 Vercel 默认行为

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json"
}
```

- `api/index.js` 由 Vercel 文件系统路由自动映射到 `/api`，无需 `rewrites`、`routes` 或 `functions.maxDuration`；
- **在项目设置中锁定 Node.js 24.x**，与 `engines`、CI、自管服务器一致；
- `sharp` 必须作为**普通依赖**安装；若使用打包器，标记为 `external`；
- 本地若用 macOS ARM 开发而 Vercel 用 Linux x64，锁文件不要跨 OS 直接复用；CI 中用 `npm install --os=linux --cpu=x64 --libc=glibc` 生成部署产物；
- Vercel 平台限制（Fluid compute）仅作约束说明：Hobby 2 GB / 300s，Pro 4 GB / 800s，请求与响应体 4.5 MB，函数包 250 MB。本服务远低于上限，不调整任何应用行为。

### 5.3 `src/config.js`

```js
import dotenv from 'dotenv';

dotenv.config(); // Vercel 上无 .env 文件，静默跳过；平台注入的值不会被覆盖

function goBool(name) {
  // Go: cacheEnabledStr == "true" —— 大小写敏感，不做 lowerCase
  return process.env[name] === 'true';
}

function goInt(name, fallback) {
  // Go: strconv.Atoi 失败时回退默认值
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = Object.freeze({
  port: process.env.PORT || '3000', // Go 把 PORT 当字符串直接拼接监听地址
  redis: {
    address: process.env.REDIS_ADDRESS ?? '',
    password: process.env.REDIS_PASSWORD || undefined,
    db: goInt('REDIS_DB', 0),
    enabled: goBool('USE_REDIS_CACHE'),
  },
  mongo: {
    uri: process.env.MONGO_URI ?? '',
    db: process.env.MONGO_DB ?? '',
    enabled: goBool('USE_MONGODB'),
  },
  // Go: strings.Split(s, ",") + TrimSpace，不过滤空串
  allowedReferers: (process.env.ALLOWED_REFERERS ?? '').split(',').map((s) => s.trim()),
});
```

**不新增启动校验**：Go 版在 `USE_MONGODB=true` 且 `MONGO_URI` 非法时由 `mongo.Connect` 返回错误并 `log.Fatalf`；Node 侧由 `new MongoClient` 抛错产生同等后果，不额外增加"提前 fail fast"逻辑。**不添加任何 WebP 相关配置。**

### 5.4 `src/referer.js`

严格逐字符复刻 Go 的两步替换与未锚定正则，不提供 strict 模式。

```js
function toGoPattern(allowedReferer) {
  // Go:
  //   strings.ReplaceAll(s, ".", "\\.")
  //   strings.ReplaceAll(s, "*", ".*")
  return allowedReferer.replaceAll('.', '\\.').replaceAll('*', '.*');
}

export function createRefererGuard(allowedReferers) {
  const patterns = allowedReferers.map((s) => {
    try {
      return new RegExp(toGoPattern(s));
    } catch {
      // Go 的 regexp.MatchString 对非法正则返回 error，调用处忽略并视为 false
      return null;
    }
  });

  return (referer) => {
    if (allowedReferers.length === 0) return true; // Go: len==0 时直接放行
    for (const re of patterns) {
      if (!re) continue;
      try {
        if (re.test(referer)) return true; // 未锚定：example.com 可匹配 evil-example.com
      } catch {
        // 与 Go 一致：正则错误忽略
      }
    }
    return false;
  };
}
```

> `ALLOWED_REFERERS` 为空字符串时，`split(',')` 得到 `['']`，其正则匹配任何字符串，因此**全部放行**。不得用 `filter(Boolean)` 改变这一路径。WebP 请求同样受此校验，无例外。

### 5.5 `src/store.js`

要点：Redis 懒连接；MongoDB **惰性连接**（不在初始化时 `connect()`）；读写失败仅记日志，不影响响应。

```js
import Redis from 'ioredis';
import { MongoClient } from 'mongodb';

let redis = null;
let mongoClient = null;
let mongoCollection = null;

function parseAddress(address) {
  if (!address) return { host: '127.0.0.1', port: 6379 };
  const idx = address.lastIndexOf(':');
  if (idx === -1) return { host: address, port: 6379 };
  const port = Number.parseInt(address.slice(idx + 1), 10);
  return { host: address.slice(0, idx), port: Number.isFinite(port) ? port : 6379 };
}

export function initStore(config) {
  if (config.redis.enabled) {
    const { host, port } = parseAddress(config.redis.address);
    redis = new Redis({
      host,
      port,
      password: config.redis.password,
      db: config.redis.db,
      lazyConnect: true, // Go: NewClient 不立即连接
      enableOfflineQueue: true,
    });
    redis.on('error', (err) => console.error('[redis]', err.message));
  }

  if (config.mongo.enabled) {
    // Go: mongo.Connect 是懒连接，不立即建立 TCP 连接；首次操作才连接
    mongoClient = new MongoClient(config.mongo.uri);
    mongoCollection = mongoClient.db(config.mongo.db).collection('colors');
  }
}

export async function cacheGet(key) {
  if (!redis) return null;
  try {
    return await redis.get(key);
  } catch (err) {
    console.error('[redis] get failed:', err.message);
    return null;
  }
}

export async function cacheSet(key, value) {
  if (!redis) return;
  try {
    await redis.set(key, value); // Go: SET 不设 TTL
  } catch (err) {
    console.error('[redis] set failed:', err.message);
  }
}

export async function recordColor(url, color) {
  if (!mongoCollection) return;
  try {
    await mongoCollection.insertOne({ url, color }); // 每次请求都写，无去重、无 TTL
  } catch (err) {
    console.error('[mongo] insert failed:', err.message);
  }
}

export async function closeStore() {
  // 仅用于常驻进程退出时释放资源，不改变任何请求/响应行为
  if (redis) await redis.quit().catch(() => {});
  if (mongoClient) await mongoClient.close().catch(() => {});
}
```

> WebP 请求与原有格式使用**完全相同**的缓存键、缓存读写与 MongoDB 记录逻辑，无任何分支差异。

### 5.6 `src/color.js`（含 WebP）

要点：**不校验 URL、不设超时、不限制体积、不检查状态码、不限制像素数**；解码范围 = Go 原有格式 + **WebP**；逐像素复刻 Go 的 16bit 预乘累加。

```js
import crypto from 'node:crypto';
import sharp from 'sharp';
import { cacheGet, cacheSet, recordColor } from './store.js';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36 Edg/115.0.1901.253';

// Go 实测支持的格式 + 本次新增的 WebP。AVIF/TIFF/SVG 等不放行。
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'gif', 'webp']);

function sniffFormat(buf) {
  // 用 magic bytes 判断格式，避免 sharp 按内容自动解码出 Go 不支持的格式
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return 'png';
  const head = buf.subarray(0, 6).toString('ascii');
  if (head === 'GIF87a' || head === 'GIF89a') return 'gif';
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) return 'webp';
  return null;
}

async function download(imgUrl) {
  // 不 new URL() 校验、不解析 IP、不设 timeout、不检查 res.ok
  const res = await fetch(imgUrl, { headers: { 'User-Agent': UA } });
  // Go 直接把 resp.Body 交给 imaging.Decode，不检查 StatusCode
  return Buffer.from(await res.arrayBuffer());
}

export async function computeGoEquivalentColor(buffer) {
  const format = sniffFormat(buffer);
  if (!format || !ALLOWED_FORMATS.has(format)) {
    // 复刻 Go 对不支持格式的失败结果；错误文本以 golden 为准
    throw new Error('unsupported image format');
  }

  const { data, info } = await sharp(buffer, {
    limitInputPixels: false, // Go 无此限制，必须关闭 sharp 默认上限
    failOn: 'none',          // Go 对解码警告不报错
  })
    .resize({ width: 50, kernel: 'lanczos3' }) // 对齐 nfnt/resize
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    // Go color.RGBA.RGBA(): r16 = ((r8 * 257) * a8) / 255（uint32 整数除法）
    sumR += Math.floor((data[i] * 257 * a) / 255);
    sumG += Math.floor((data[i + 1] * 257 * a) / 255);
    sumB += Math.floor((data[i + 2] * 257 * a) / 255);
  }

  const pixels = info.width * info.height;
  const rr = sumR / pixels / 0xffff;
  const gg = sumG / pixels / 0xffff;
  const bb = sumB / pixels / 0xffff;

  return hexLikeColorful(rr, gg, bb);
}

function hexLikeColorful(r, g, b) {
  // go-colorful.Hex(): uint8(col.R*255.0+0.5)，两位小写十六进制
  return '#' + [r, g, b].map((v) => toByte(v).toString(16).padStart(2, '0')).join('');
}

function toByte(v) {
  // 逐字符复刻 go-colorful 的 uint8(v*255.0+0.5)
  return Math.floor(v * 255 + 0.5);
}

export async function getOrComputeColor(imgUrl) {
  const key = crypto.createHash('md5').update(imgUrl).digest('base64');

  const cached = await cacheGet(key);
  if (cached) return cached;

  const buffer = await download(imgUrl);
  const color = await computeGoEquivalentColor(buffer); // WebP 与原有格式共用此函数

  await cacheSet(key, color);
  await recordColor(imgUrl, color);
  return color;
}
```

**WebP 实现要点**：

- `ALLOWED_FORMATS` 加入 `'webp'` 是**唯一**相对 Go 的行为扩展；`sniffFormat` 是为了阻止 `sharp` 默认支持的 AVIF/TIFF/SVG 等格式混入，属于"复刻 Go 行为"所必需，不是新增过滤功能；
- WebP 与 JPEG/PNG/GIF **共用** `computeGoEquivalentColor`，无任何格式分支差异（除格式白名单判断外）；
- 如果 Go 版实测支持 WebP 且 `sniffFormat` 对某些 WebP 变体（如动画 WebP）识别失败，应扩展 magic bytes 识别，**不得**改为"跳过格式检查、交给 sharp 自动判断"；
- 不提供 `ENABLE_WEBP` 开关；WebP 始终启用。

**`toByte` 取整**：已核对 `go-colorful` v1.2.0 源码，`Hex()` 为 `uint8(col.R*255.0+0.5)`，故用 `Math.floor(v*255+0.5)` 精确复刻。

### 5.7 `src/handler.js`

严格复刻 `http.Error` 的响应头与换行、`json.Encoder.Encode` 的末尾换行、500 的错误原文。WebP 请求走完全相同的 handler，无分支。

```js
import { getOrComputeColor } from './color.js';
import { createRefererGuard } from './referer.js';

function applyCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Referer');
}

function goHttpError(res, message, status) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(message + '\n');
}

export function createHandler(config) {
  const isRefererAllowed = createRefererGuard(config.allowedReferers);

  return async function handler(req, res) {
    applyCors(res);

    if (req.method === 'OPTIONS') {
      res.statusCode = 200;
      return res.end();
    }

    const requestUrl = new URL(req.url ?? '/', 'http://localhost');
    if (requestUrl.pathname !== '/api') {
      return goHttpError(res, '404 page not found', 404);
    }

    const referer = req.headers.referer ?? '';
    if (!isRefererAllowed(referer)) {
      return goHttpError(res, '禁止访问', 403);
    }

    const imgUrl = requestUrl.searchParams.get('img');
    if (!imgUrl) {
      return goHttpError(res, '缺少img参数', 400);
    }

    try {
      const color = await getOrComputeColor(imgUrl);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ RGB: color }) + '\n');
    } catch (err) {
      console.error('[handler]', imgUrl, err);
      return goHttpError(res, `提取主色调失败：${err.message}`, 500);
    }
  };
}
```

> Go 版对 POST 等非 OPTIONS 方法**也走完整流程**；上述实现不做方法限制。WebP 请求同样受 Referer 校验，无例外。

### 5.8 两个入口

`api/index.js`（Vercel）：

```js
import { config } from '../src/config.js';
import { initStore } from '../src/store.js';
import { createHandler } from '../src/handler.js';

initStore(config);
export default createHandler(config);
```

`server.js`（常驻）：

```js
import http from 'node:http';
import { config } from './src/config.js';
import { initStore, closeStore } from './src/store.js';
import { createHandler } from './src/handler.js';

initStore(config);
const handler = createHandler(config);
const server = http.createServer((req, res) => handler(req, res));

server.listen(config.port, () => {
  console.log(`服务器监听在：${config.port}...`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(async () => {
      await closeStore();
      process.exit(0);
    });
  });
}
```

**自管环境启动方式**：在已安装 Node.js 24 LTS 的 Linux/glibc 服务器上，进入项目目录执行 `npm ci --omit=dev`，然后 `node server.js` 启动；不使用容器化方式。部署机需与 Vercel 构建环境保持一致的 libc，避免 `sharp` 原生二进制差异。

### 5.9 忽略文件

`.gitignore`：`node_modules`、`.env`、`.vercel`、`coverage`

不设 `.dockerignore` 或其他容器化相关文件。

---

## 6. Go 默认行为复刻清单（逐项对照）

### 6.1 已确定等价的项

| 项 | Go | Node | 要求 |
|---|---|---|---|
| 缓存键 | `md5.Sum([]byte(url))` → `base64.StdEncoding` | `crypto.createHash('md5').update(url).digest('base64')` | 逐字节一致（含 WebP） |
| 缓存写入 | `SET key value`（无 TTL） | `redis.set(key, value)` | 无 TTL |
| 缩放宽度 | `resize.Resize(50, 0, …)` | `.resize({ width: 50, kernel: 'lanczos3' })` | 等比放大，不加 `withoutEnlargement` |
| 像素上限 | 无 | `limitInputPixels: false` | 不得启用 sharp 默认上限 |
| HTTP 状态码 | 不检查，直接解码 body | 不检查 `res.ok` | 非 2xx 按 Go 方式失败 |
| 下载超时 | 无 | 不设 `AbortSignal` | 不得新增 |
| URL 过滤 | 无 | 不 `new URL()` 校验、不解析 IP | 不得新增 |
| 体积限制 | 无 | 不检查 `content-length`、不流式计数 | 不得新增 |
| 重定向 | `http.DefaultClient` 默认最多 10 次 | 需显式对齐（见下） | 不得沿用 fetch 默认的 20 次 |
| 请求头 | 仅设置固定 User-Agent | 仅设置同一 User-Agent | 其余由运行时默认行为产生，需 golden 验证 |
| 错误响应 | `http.Error`：text/plain + nosniff + 末尾换行 | `goHttpError()` | 头、正文、换行逐字节一致 |
| 成功响应 | `json.Encoder.Encode` 末尾换行 | `JSON.stringify(...) + '\n'` | 逐字节一致 |
| OPTIONS | 200，无 body | 200，无 body | 一致 |
| 未注册路径 | `404 page not found` + http.Error 头 | 同左 | 一致 |
| 两个入口 | Go 可 Vercel / 常驻 | 共用同一 handler | 行为一致 |
| 格式范围 | Go 实测格式集合 | 原有格式严格复刻 + **WebP 新增**；禁止 AVIF/TIFF/SVG | 原有格式必须一致 |
| Node 版本 | 不适用 | 锁定 Node.js 24 LTS | 不适用 |

**重定向次数**：Go 的 `http.DefaultClient` 默认最多跟随 10 次重定向，Node `fetch` 默认上限不同。实施时需通过自定义 dispatcher（如 `undici` 的 `Agent({ maxRedirections: 10 })`）对齐。该依赖仅用于行为对齐，**不引入任何产品能力**。

### 6.2 Alpha 与平均色：必须逐字节复刻，无差异可接受

- Go 用 `color.RGBA()`，返回**预乘 alpha 的 16bit**值，且忽略 a 通道 ⇒ 透明区域贡献黑色。WebP 同样适用。
- 不得使用 `sharp.stats()` 的通道均值近似；必须读取 raw 像素，按 `((c8 * 257) * a8) / 255` 逐像素累加，再除以像素数与 `0xFFFF`。
- 不得提供 `ALPHA_MODE` 或任何模式开关；不得改为白底合成或 `raw` 通道直取。
- 若 golden 样本出现差异，只能修改 Node 侧实现，**不得修改 Go 基准、不得放宽断言、不得宣称差异可接受**。

### 6.3 WebP 支持的具体约束

| 项 | 要求 |
|---|---|
| 启用范围 | 始终启用，无开关、无配置项 |
| 处理管线 | 与 JPEG/PNG/GIF 完全相同，无任何格式分支（除格式白名单判断外） |
| 格式白名单 | `jpeg`/`png`/`gif`/`webp`；AVIF/TIFF/SVG/BMP 等仍复刻 Go 的原有失败行为 |
| 缓存与存储 | 缓存键、TTL、MongoDB 记录与原有格式完全一致 |
| 验证方式 | 按 2.4 两种情况：Go 支持则纳入 golden 100%；Go 不支持则单独断言"成功返回合法颜色值且与原有格式走同一链路" |
| 回归要求 | WebP 接入后必须**重跑原有格式全量 golden**并通过，证明原有功能不受影响 |

### 6.4 必须消除的其他差异来源

| 差异来源 | 处理方式 |
|---|---|
| libvips 与 `nfnt/resize` 的 Lanczos3 实现差异 | 显式指定 `kernel: 'lanczos3'`，golden 全样本验证；不符合则调整 Node 实现 |
| 极小图片放大时的插值边界 | 纳入 golden 样本，逐字节比对 |
| 极端宽高比图片 | 关闭 `limitInputPixels`；纳入 golden 样本 |
| `go-colorful` 的 `Hex()` 取整方式 | 已确认为 `uint8(v*255.0+0.5)`，用 `Math.floor(v*255+0.5)` 复刻 |
| 运行时默认请求头差异 | golden 阶段用可控上游记录实际请求头并逐项对齐 |

---

## 7. 测试策略

### 7.1 Golden 基准采集（T0）

`scripts/collect-golden.js` 从**运行中的 Go 服务**批量请求并落盘（仅测试工具，不进入运行时）：

```js
import { readFile, writeFile } from 'node:fs/promises';

const urls = (await readFile('urls.txt', 'utf8')).split('\n').map((s) => s.trim()).filter(Boolean);
const base = process.env.GO_BASE ?? 'http://127.0.0.1:3000';
const cases = [];

for (const url of urls) {
  const res = await fetch(`${base}/api?img=${encodeURIComponent(url)}`, {
    headers: { Referer: process.env.GO_REFERER ?? 'http://localhost/' },
  });
  const text = await res.text();
  cases.push({ url, status: res.status, headers: Object.fromEntries(res.headers), body: text });
}

await writeFile('test/golden/cases.json', JSON.stringify(cases, null, 2));
console.log(`collected ${cases.length} cases`);
```

样本要求（30–50 个）：

- 格式覆盖：**Go 实测支持的格式集合**，不额外加入 Go 不支持的格式；
- 透明度：完全不透明、含透明通道、半透明；
- 尺寸：小于 50px、常见横竖图、超宽/超高图；
- 边界：非 2xx 上游、重定向、非法 URL、不支持的格式；
- WebP：**单独一组样本**（含静态 WebP、透明 WebP、不同尺寸），存放 `test/golden/webp.json`；
- 来源：优先生产流量中真实 URL，避免只用合成图。

### 7.2 单元测试清单

| 测试文件 | 覆盖内容 |
|---|---|
| `test/color.test.js` | 缓存键逐字节一致；`toByte` 取整；`sniffFormat` 对 JPEG/PNG/GIF/WebP 的识别与对 AVIF 的拒绝；逐像素累加正确性 |
| `test/referer.test.js` | 空配置放行；未锚定匹配（`example.com` 匹配 `evil-example.com`）；空串 Referer 行为；通配符 `*` |
| `test/handler.test.js` | OPTIONS 200 空 body；缺参 400；403；404 文本与头；CORS 头；500 错误原文；成功响应末尾换行；WebP 请求与 JPEG 请求响应结构一致 |
| `test/parity.test.js` | 遍历原有格式 golden cases，状态码、响应头、响应体**全部 100% 一致**；任一差异即测试失败；WebP 不混入此断言集 |
| WebP 单独断言 | Go 支持 → 纳入 100% 一致；Go 不支持 → 断言 `200` + `{"RGB":"#RRGGBB"}` + 缓存/MongoDB 记录与原有格式一致 |

### 7.3 双跑验证（灰度期）

- 在 Preview 环境与一台常驻实例上并行跑同一批 URL，记录状态码、响应头、响应体、缓存命中路径与 MongoDB 记录，连续 1–3 天无任何差异后再切生产；
- 全程使用统一的 Node.js 24 LTS 环境（`engines`、Vercel 项目设置、CI、自管服务器一致），无需跨版本比对；
- 双跑脚本只做记录，不对流量或数据做任何改变。

---

## 8. 分阶段任务与验收点

| ID | 任务 | 关键产出 | 验收点 | 预估 |
|---|---|---|---|---|
| T0 | 搭建 Go 基准服务，采集 golden（含 WebP 组） | `cases.json` + `webp.json`（≥30 条） | 样本覆盖第 7.1 全部类别 | 0.5 人日 |
| T1 | 项目骨架、`engines` 锁定 Node 24、9 项配置、两个入口 | 可启动的服务 | `/api` 缺参返回与 Go 逐字节一致 | 0.5 人日 |
| T2 | HTTP 层逐字符复刻 | handler / referer | 单元测试全绿；含未锚定正则、错误原文、http.Error 头与换行 | 0.5 人日 |
| T3 | 图片处理逐字节对齐 | color.js | 原有格式 golden **全样本 100% 一致**；取整按 `go-colorful` 源码实现 | 1 人日 |
| T4 | **WebP 支持与回归验证** | 格式白名单扩展 + WebP 样本断言 | WebP 成功返回；原有格式 golden 重跑仍 100% 一致 | 0.5 人日 |
| T5 | Redis / MongoDB 复刻 | store.js | 第二次请求命中缓存；MongoDB 有记录；WebP 记录与原有格式一致 | 0.5 人日 |
| T6 | 双部署适配 | vercel.json / README（启动说明） | Vercel 部署一次；自管服务器 `node server.js` 启动一次 | 0.5 人日 |
| T7 | 测试补全与双跑 | 全套测试 + 双跑报告 | `npm test` 全绿；双跑 1–3 天无差异 | 0.5–1 人日 |
| T8 | 生产切换与回滚演练 | 切换记录 | 切流后观察正常；回滚演练在 5 分钟内恢复 | 0.5 人日 |

**合计约 4–5 人日**，其中 T3 是唯一可能超时的环节。任务表中唯一的"新增"项是 T4 的 WebP，其余没有任何加固/优化项。

---

## 9. 发布与回滚流程

1. **Preview**：推送到非生产分支，Vercel 自动生成 Preview 部署；配置与生产相同的 9 项环境变量（可用测试用 Redis/Mongo）；项目设置锁定 Node.js 24.x。
2. **双跑**：用 `test/parity.test.js` + 脚本对 Preview 与 Go 服务同时发请求，落盘对比；WebP 按授权例外单独记录。
3. **生产切换**：
   - 先切 Vercel 生产部署（同一个 commit），观察 30 分钟；
   - 再把常驻实例上线（Node.js 24 LTS 环境，`npm ci --omit=dev` 后 `node server.js`），用内部域名双跑；
   - 最后把流量从 Go 服务切到 Node 常驻实例（若有网关/反向代理）。
4. **回滚**：保留 Go 仓库的 Git tag 与旧部署产物至少 2 周；回滚只需把流量/部署指回旧版本，无需改数据（Redis 缓存键与 MongoDB 结构均未变）。
5. **观察**：使用平台既有日志与监控，不新增任何埋点或指标字段。

---

## 10. 验收清单

- [ ] `npm ci` 在干净目录成功；`engines.node` 为 `24.x`，与 Vercel、CI、自管服务器一致
- [ ] 环境变量恰好 9 项，无任何新增变量或开关（**无 WebP 开关**）
- [ ] `npm test` 全部通过
- [ ] golden 样本 ≥ 30 条，原有格式状态码 / 响应头 / 响应体**全部 100% 一致**
- [ ] `toByte` 使用 `Math.floor(v*255+0.5)`，与 `go-colorful.Hex()` 源码一致
- [ ] 500 响应回传错误原文，与 Go 逐字节一致
- [ ] 错误响应含 `text/plain; charset=utf-8` 与 `X-Content-Type-Options: nosniff`，末尾有换行
- [ ] 成功响应末尾有换行；OPTIONS 返回 200 空 body
- [ ] Referer 未锚定正则行为逐字符一致，空配置放行全部
- [ ] Vercel 与常驻两个入口的 `/api?img=...` 返回完全一致
- [ ] Redis 命中路径生效（第二次请求不重复下载）；写入无 TTL
- [ ] MongoDB 每次请求插入 `{url, color}`；失败仅记日志不影响响应
- [ ] 无 URL 校验、无超时、无体积限制、无 `limitInputPixels`、无新增防护
- [ ] **WebP 图片成功返回合法颜色值**
- [ ] **WebP 与原有格式共用同一处理管线；缓存、MongoDB 记录、响应头与原有格式一致**
- [ ] **AVIF/TIFF/SVG 等格式仍保持 Go 原有行为，未被启用**
- [ ] **WebP 接入后原有格式全量 golden 重跑仍 100% 一致**
- [ ] 自管服务器可直接 `node server.js` 启动，无 Dockerfile / `.dockerignore` 等容器化配置
- [ ] 回滚演练成功，耗时 < 5 分钟

---

## 11. 决策状态

**无待决事项。** 三项需求已确定：① 锁定 Node.js 24 LTS，不做多版本兼容；② WebP 为唯一授权的新增能力，且不影响原有格式；③ 不使用 Docker/容器化部署，自管侧直接启动 Node 进程。其余涉及行为变更的选项（错误文案收敛、安全加固、模式开关、MongoDB 改为 fire-and-forget 等）均已按约束排除。代码目录建议新建 `img2color-node`，原 Go 仓库保持只读，作为 golden 基准与回滚来源；这属于工程组织方式，不影响产品行为。

---

## 12. 参考

- Node.js 发布状态：<https://nodejs.org/en/about/previous-releases>
- sharp 0.35.6 安装与版本要求（`>=20.9.0`）：<https://sharp.pixelplumbing.com/install>
- Vercel Functions 限制：<https://vercel.com/docs/functions/serverless-functions/limits>
- MongoDB Node driver 7.x：<https://www.mongodb.com/docs/drivers/node/current/>
- ioredis：<https://github.com/redis/ioredis>

> 依赖版本与平台限额核实于 2026-12-10；实施当天建议再跑一次 `npm view <pkg> version` 确认。本方案与 `img2color-go-to-nodejs-迁移可行性分析报告.md` 口径一致：锁定 Node.js 24 LTS、WebP 为唯一新增能力、其余零行为变更、约 4–5 人日、原有格式 golden 全样本 100% 一致、仅保留原有 9 个环境变量、不使用容器化部署。
