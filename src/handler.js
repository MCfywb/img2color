// 共用请求处理逻辑（唯一业务入口），Vercel 与常驻入口都调用它。
// 严格复刻 Go 的响应头、响应体（含末尾换行）、状态码与错误原文。
import { getOrComputeColor } from './color.js';
import { createRefererGuard } from './referer.js';

function applyCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Referer');
}

// 复刻 http.Error：text/plain + nosniff + 末尾换行
function goHttpError(res, message, status) {
  const body = Buffer.from(`${message}\n`, 'utf8');
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Length', String(body.length));
  res.end(body);
}

export function createHandler(config) {
  const isRefererAllowed = createRefererGuard(config.allowedReferers);

  return async function handler(req, res) {
    const requestUrl = new URL(req.url ?? '/', 'http://localhost');

    // Go 的 ServeMux 只注册了 "/api"：其他路径由 mux 返回 404，且不带 CORS 头
    if (requestUrl.pathname !== '/api') {
      return goHttpError(res, '404 page not found', 404);
    }

    applyCors(res);

    if (req.method === 'OPTIONS') {
      res.statusCode = 200;
      res.setHeader('Content-Length', '0');
      return res.end();
    }

    // Go 只特判 OPTIONS，其余方法（POST/HEAD 等）都走完整流程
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
      const body = Buffer.from(`${JSON.stringify({ RGB: color })}\n`, 'utf8');
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Length', String(body.length));
      return res.end(body);
    } catch (err) {
      if (err && err.goPanic) {
        // 复刻 Go 的除零 panic：无响应、连接关闭
        res.socket?.destroy();
        return;
      }
      console.error('[handler]', imgUrl, err);
      return goHttpError(res, `提取主色调失败：${err.message}`, 500);
    }
  };
}
