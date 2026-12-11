// Redis / MongoDB 单例与读写。读写失败仅记录日志，不影响响应（与 Go 一致）。
// 缓存命中由调用方直接返回，不在此写 MongoDB（Go 的既有行为）。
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
    // Go: mongo.Connect 是懒连接，首次操作才建立连接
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
    await mongoCollection.insertOne({ url, color }); // 每次计算成功后都写，无去重、无 TTL
  } catch (err) {
    console.error('[mongo] insert failed:', err.message);
  }
}

export async function closeStore() {
  if (redis) await redis.quit().catch(() => {});
  if (mongoClient) await mongoClient.close().catch(() => {});
}
