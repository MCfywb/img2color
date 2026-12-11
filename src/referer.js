// 逐字符复刻 Go 的 Referer 白名单：先转义 "."，再把 "*" 换成 ".*"，正则未锚定。
// 已知行为（按原样保留，不修复）：example.com 可匹配 evil-example.com；空配置放行全部。

function toGoPattern(allowedReferer) {
  return allowedReferer.replaceAll('.', '\\.').replaceAll('*', '.*');
}

export function createRefererGuard(allowedReferers) {
  const patterns = allowedReferers.map((s) => {
    try {
      return new RegExp(toGoPattern(s));
    } catch {
      // Go 的 regexp.MatchString 对非法正则返回 error，调用处忽略并视为不匹配
      return null;
    }
  });

  return function isRefererAllowed(referer) {
    if (allowedReferers.length === 0) return true; // Go: len == 0 时直接放行
    for (const re of patterns) {
      if (!re) continue;
      try {
        if (re.test(referer)) return true; // 未锚定匹配
      } catch {
        // 与 Go 一致：正则错误忽略
      }
    }
    return false;
  };
}
