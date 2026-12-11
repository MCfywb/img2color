# RISKS

核验时间：2026-12-11。仅记录有证据的问题或验证缺口；状态变化时直接修订。原 Go 实现已于 2026-12-11 从工作区移除（[D-013](./DECISIONS.md)），涉及它的证据均指向 Git 历史 `93d52b5`。

## R-001 颜色一致性基线已删除（中高）

- 证据：曾采集 47 条用例 + 5 条 Referer 分支基准（来源是已删除的 Go 实现）；测试与基准文件已于 2026-12-11 全部删除（[D-016](./DECISIONS.md)）；仓库无 CI。
- 影响：仓库不再有任何自动化验证手段，行为回归只能按 [RUNBOOK.md](./RUNBOOK.md) §2 手工验证；测试与基准文件仅存于 Git 历史（删除前提交 `cda7e1e`），本地重采需先恢复 Go 实现并重新下载便携版 Go。
- 状态（2026-12-11）：用户确认不再补充样本（[D-017](./DECISIONS.md)）；仍缺更多生产真实 URL、动画 WebP/AVIF、TIFF 压缩变体（deflate/packbits/ccittfax4）与 CMYK、BMP 其余位深、Redis/MongoDB 写入路径的覆盖。

## R-002 缓存命中不写 MongoDB（运行期未验证）（中高）

- 证据：已删除的 Go 实现（Git 历史 `93d52b5`）中 `extractMainColor` 在缓存命中时直接 `return`，**不会**执行 `InsertOne`；而[可行性报告 §2.3 P6](./img2color-go-to-nodejs-迁移可行性分析报告.md) 与 §2.2 流程图称「每次请求无条件插入」。
- 结论（2026-12-10）：以代码为准——缓存命中不写 MongoDB；文档 P6 与流程图有误。Node 实现按此实现。
- 缺口：本机无 Redis / MongoDB，运行期未验证。
- 状态（2026-12-11）：用户确认不做运行期验证（[D-017](./DECISIONS.md)），该缺口保持开放。
- 保护措施：获得 Redis / MongoDB 环境后补一次运行期验证（两次请求观察写入次数）。

## R-003 支持格式集合（中高）

- 证据：已删除的 Go 实现使用 `imaging.Decode`（经 `golang.org/x/image` 注册 TIFF/BMP）；[可行性报告 §2.3 P3](./img2color-go-to-nodejs-迁移可行性分析报告.md) 假定「预计 JPEG/PNG/GIF」并要求禁止 TIFF/BMP。
- 结论（2026-12-11 实测，47 条用例）：JPEG / PNG（含 16 位与透明调色板）/ GIF（含动画，取首帧）/ **BMP（8、24、32 位）** 返回 200；手写 TIFF 的 RGB（未压缩、LZW、16 位）、灰度（BlackIsZero / WhiteIsZero）与调色板变体返回 200，而 libvips 写出的默认与灰度 TIFF 返回 `tiff: unsupported feature: color model`；AVIF / SVG / WebP（含真实外部 URL）报 `image: unknown format`。报告「仅 JPEG/PNG/GIF、禁止 BMP」的假设有误。
- 现状（2026-12-11，[D-015](./DECISIONS.md)）：Node 不设格式白名单，sharp 可解码即接受——TIFF（含原实现报错的变体）、AVIF、SVG、WebP 均成功；BMP sharp 不支持，仍返回 500。
- 决定（2026-12-11）：不自行实现 BMP 解码，格式支持完全以 sharp 能力为准（[D-015](./DECISIONS.md)）。

## R-004 新增能力不限于 WebP（中）

- 证据：2026-12-10 实测，原实现对 WebP / AVIF / SVG 返回 `500 image: unknown format`，对部分 TIFF 返回 `tiff: unsupported feature: color model`。
- 现状（2026-12-11，[D-015](./DECISIONS.md)）：这些格式在 Node 侧均成功返回颜色值；已删除的 parity 测试曾将其归为新增能力（断言 200 + 合法颜色），不与原实现比对。
- 状态（2026-12-11）：相关测试与 WebP 单独样本集已随 [D-016](./DECISIONS.md) 删除，仅存于 Git 历史。

## R-005 本地环境与目标环境不一致（中）

- 证据：`package.json` 的 `engines.node` 为 `26.x`（[D-014](./DECISIONS.md)）；本机 `v26.14.0`，与目标一致。
- 状态（2026-12-11）：用户确认 Vercel 支持 Node 26；部署时仍需在项目设置中选中该版本。

## R-006 `.env` 被 Git 跟踪（中）

- 证据：2026-12-10 核验，`git ls-files --error-unmatch .env` 成功（文件被跟踪）；[.gitignore](../../.gitignore) 已加入 `.env` 规则，但规则对已跟踪文件无效。
- 影响：配置中的真实凭据可能已进入提交历史，且后续改动会继续入库。
- 保护措施：本文档不记录任何值；是否停止跟踪、清理历史或轮换凭据需单独授权后处理。
- 状态（2026-12-11）：用户确认继续跟踪，不做处理（[D-017](./DECISIONS.md)）。

## R-007 Serverless 下 Redis/MongoDB 连接管理（中）

- 证据：[src/store.js](../../src/store.js) 使用模块级单例与惰性连接。
- 影响：每请求新建连接会耗尽连接数；连接失败时必须保持「仅日志、不改变响应」。
- 保护措施：获得 Redis / MongoDB 环境后验证失败路径不改变响应内容与状态码。
- 状态（2026-12-11）：用户确认不做运行期验证（[D-017](./DECISIONS.md)），该缺口保持开放。

## R-008 回滚依赖 Git 历史，尚无 tag（中）

- 证据：仓库无 tag；当前提交未推送，远端仍是 Go 版本；Go 实现可从 Git 历史 `93d52b5` 恢复（[RUNBOOK.md](./RUNBOOK.md) §7）。
- 影响：本地回滚可行，但缺少明确的发布回退点。
- 保护措施：推送与部署前打 tag 并记录旧部署位置。

## R-009 方案中的版本与平台限额具有时效性（低）

- 证据：报告与方案的依赖版本、Vercel 限额均标注核实于 2026-12-10。
- 影响：实施时可能已变化。
- 保护措施：实施当天重新核对 `npm view <pkg> version` 与官方限额页。

## R-010 `sharp` 无法与原实现逐字节一致（高，已接受）

- 证据（2026-12-10 实验，sharp 0.35.6 + libvips 8.18.8）：与 Go 基准逐条对比，图片样本中仅少数完全一致，其余偏差 1–3 个色阶（例：png-opaque Go `#615c7a` vs Node `#625d7b`；jpeg-opaque Go `#7d807d` vs Node `#808080`）。
- 额外证据：sharp 不支持 BMP，而原实现支持 BMP；sharp 会解码 AVIF/SVG/WebP/TIFF（现已按 D-015 全部接受）。
- 状态：**已接受**（[D-012](./DECISIONS.md)、[D-015](./DECISIONS.md)）。2026-12-11 最后一次复跑 `npm test` 55 项通过：颜色最大偏差 3 色阶（jpeg-opaque），其余 ≤ 2；解码失败类错误原文来自 sharp；BMP 仍不支持。测试已随 [D-016](./DECISIONS.md) 删除，该结论不再可复现。

## R-011 极端宽高比的无响应行为（中高，已复刻）

- 证据：1000×4 样本在原 Go 实现上无任何响应，基准日志为 `runtime error: integer divide by zero`（Git 历史 `93d52b5` 的 `extractMainColor` 第 143 行）；缩放高度按 `floor(50*h/w + 0.5)` 计算，为 0 时 `totalPixels = 0`。
- 结论（2026-12-10）：已在 [src/color.js](../../src/color.js) 与 [src/handler.js](../../src/handler.js) 复刻为「关闭连接、不写响应、不写 Redis 与 MongoDB」，曾由 parity 用例 `png-wide` 验证通过（测试已随 [D-016](./DECISIONS.md) 删除）。

## R-012 500 错误原文中的 URL 取值规则（已确认）

- 结论（2026-12-10 实验）：错误原文中的 URL 是**触发超限那一次 `Location` 的原始值**——相对 `Location` 得到相对路径（`Get "/redirect-loop"`），绝对 `Location` 得到绝对 URL（`Get "http://127.0.0.1:3200/redirect-loop-abs"`），链式跳转为第 11 次请求的目标（`Get "/redirect-chain?n=10"`）。
- 状态：已在 [src/color.js](../../src/color.js) 实现，曾由 parity 三个用例验证通过（测试已随 [D-016](./DECISIONS.md) 删除）。

## R-013 累加与除法的 32 位无符号语义（已复刻）

- 证据：原 Go 实现用 `uint32` 累加 16 位预乘值后做整数除法（Git 历史 `93d52b5`），大图单通道累加可超过 2^32 并回绕。
- 结论（2026-12-10）：已在 [src/color.js](../../src/color.js) 的 `goAverageHex` 中按 `>>> 0` 回绕实现，曾由 parity 用例 `png-tall`（50×12500）验证通过（测试已随 [D-016](./DECISIONS.md) 删除）。

## R-014 readme.md 曾为 Go 部署步骤（已解决）

- 证据：2026-12-11 已将 [readme.md](../../readme.md) 改写为 Node 部署说明（`npm ci` + `node server.js`、Vercel 文件系统路由、格式支持说明）。
- 状态：已解决。
