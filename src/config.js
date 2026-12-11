// 仅解析原有 9 个环境变量，语义与 Go 版一致（不新增任何配置项或开关）。
import dotenv from 'dotenv';

dotenv.config(); // 无 .env 时静默跳过；已存在的环境变量不会被覆盖

function goBool(name) {
  // Go: cacheEnabledStr == "true" —— 大小写敏感
  return process.env[name] === 'true';
}

function goInt(name, fallback) {
  // Go: strconv.Atoi，非法（含空串、带尾随字符）回退默认值
  const raw = process.env[name] ?? '';
  if (!/^[+-]?\d+$/.test(raw)) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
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
