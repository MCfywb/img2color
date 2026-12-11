// 下载 + 解码 + 逐像素平均色计算。
// 约束：不校验 URL、不设超时、不限制体积、不检查状态码、不限制像素数（与原实现一致）。
// 格式：sharp 能解码什么就接受什么，不设白名单（见 docs/context/DECISIONS.md D-015）；
//       sharp 不支持的格式（如 BMP）会在解码时抛错，500 响应回传该错误原文。
import crypto from 'node:crypto';
import sharp from 'sharp';
import { cacheGet, cacheSet, recordColor } from './store.js';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36 Edg/115.0.1901.253';

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 10; // Go: http.DefaultClient 最多跟随 10 次

// limitInputPixels: false —— Go 无像素上限
// failOn: 'truncated' —— Go 对截断数据报错（短 Huffman 数据等），对普通警告不报错
// fastShrinkOnLoad: false —— Go 是完整解码后再缩放，不能用 JPEG/PNG/WebP 的 shrink-on-load
const SHARP_OPTIONS = { limitInputPixels: false, failOn: 'truncated', fastShrinkOnLoad: false };

function schemeOf(url) {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url);
  return m ? m[1].toLowerCase() : '';
}

function goRequestError(imgUrl) {
  // 复刻 Go 在发起请求前后的两类确定性错误原文
  const scheme = schemeOf(imgUrl);
  if (scheme !== 'http' && scheme !== 'https') {
    return new Error(`Get "${imgUrl}": unsupported protocol scheme "${scheme}"`);
  }
  let parsed = null;
  try {
    parsed = new URL(imgUrl);
  } catch {
    parsed = null;
  }
  if (parsed && !parsed.host) {
    return new Error(`Get "${imgUrl}": http: no Host in request URL`);
  }
  return null;
}

async function download(imgUrl) {
  const preError = goRequestError(imgUrl);
  if (preError) throw preError;

  let current = imgUrl;
  for (let hop = 1; ; hop++) {
    const res = await fetch(current, { headers: { 'User-Agent': UA }, redirect: 'manual' });
    if (!REDIRECT_STATUS.has(res.status)) {
      // Go 不检查状态码，直接把响应体交给解码器
      return Buffer.from(await res.arrayBuffer());
    }
    const loc = res.headers.get('location');
    if (!loc) return Buffer.from(await res.arrayBuffer()); // 无 Location 时 Go 不重定向
    if (hop >= MAX_REDIRECTS) {
      // Go: 错误原文中的 URL 是这次 Location 的原始值（相对即相对、绝对即绝对）
      throw new Error(`Get "${loc}": stopped after 10 redirects`);
    }
    current = new URL(loc, current).toString();
  }
}

function goAverageHex(data, pixels) {
  // Go: color.RGBA() 返回预乘 alpha 的 16bit 值（透明区域贡献黑色），
  // 用 uint32 累加后做整数除法，再由 go-colorful 的 Hex() 取整。
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    r = (r + Math.floor((data[i] * 257 * a) / 255)) >>> 0;
    g = (g + Math.floor((data[i + 1] * 257 * a) / 255)) >>> 0;
    b = (b + Math.floor((data[i + 2] * 257 * a) / 255)) >>> 0;
  }
  const avg = [r, g, b].map((sum) => Math.floor(sum / pixels) >>> 0);
  // go-colorful: uint8(col.R*255.0+0.5)，两位小写十六进制
  return '#' + avg.map((v) => (Math.floor((v / 0xffff) * 255 + 0.5) & 0xff).toString(16).padStart(2, '0')).join('');
}

export async function computeColor(buffer) {
  // 先完整解码为原始像素（不做 resize，避免 libvips 的 shrink-on-load 改变像素值）
  // 不设格式白名单：sharp 能解码就接受，不能解码则抛出其错误原文
  const decoded = await sharp(buffer, SHARP_OPTIONS)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = decoded.info;

  // Go: resize.Resize(50, 0, ...) 的目标高度 = floor(50*h/w + 0.5)
  const goHeight = Math.floor((50 * height) / width + 0.5);
  if (goHeight === 0) {
    // Go 在 totalPixels == 0 时整数除零 panic，连接被关闭且不写任何响应
    const err = new Error('go panic: integer divide by zero');
    err.goPanic = true;
    throw err;
  }

  const { data, info } = await sharp(decoded.data, { raw: { width, height, channels } })
    .resize({ width: 50, kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  return goAverageHex(data, info.width * info.height);
}

export async function getOrComputeColor(imgUrl) {
  const key = crypto.createHash('md5').update(imgUrl).digest('base64');

  const cached = await cacheGet(key);
  if (cached) return cached; // Go: 命中直接返回，不写 MongoDB

  const buffer = await download(imgUrl);
  const color = await computeColor(buffer); // WebP 与原有格式共用此函数

  await cacheSet(key, color); // 无 TTL
  await recordColor(imgUrl, color); // 失败仅记日志
  return color;
}
