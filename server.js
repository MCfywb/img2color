// 常驻服务器入口：仅用 node:http，与 Vercel 入口共用同一份 handler
import http from 'node:http';
import { config } from './src/config.js';
import { initStore, closeStore } from './src/store.js';
import { createHandler } from './src/handler.js';

initStore(config);

const handler = createHandler(config);
const server = http.createServer((req, res) => {
  handler(req, res);
});

server.listen(Number.parseInt(config.port, 10), () => {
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
