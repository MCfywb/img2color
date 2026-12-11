// Vercel Serverless Function 入口（/api）
import { config } from '../src/config.js';
import { initStore } from '../src/store.js';
import { createHandler } from '../src/handler.js';

initStore(config);

export default createHandler(config);
