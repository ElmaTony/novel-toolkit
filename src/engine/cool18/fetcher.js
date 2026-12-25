'use strict';

// cool18 HTTP 层: 复用公共 HTTP/CONNECT 代理传输层; 重定向安全校验 + 重试 + 解码
// cool18 在本机需走代理（默认 http://127.0.0.1:7897），代理直连均可配置

const https = require('https');
const http = require('http');
const { URL } = require('url');
const { decodePage } = require('./parse');
const { isPrivateOrLocalHost, parseRetryAfter } = require('../proxy');
const { requestHttpBuffer } = require('../http');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

// 可中断 sleep：取消时立即 reject，重试退避不阻塞“取消”
const { sleep } = require('../async');

function headers(referer) {
  const h = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,*/*',
    'Accept-Encoding': 'gzip, deflate, br',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  };
  if (referer) h['Referer'] = referer;
  return h;
}

// 返回原始 Buffer（解码交给 parse.decodePage，便于离线测试；自动跟随最多 5 次重定向）
async function requestBuffer(urlStr, { proxy, timeoutMs, signal, referer }, redirectsLeft = 5) {
  let currentUrl = urlStr;
  for (let hop = 0; ; hop++) {
    let cleanHost = '';
    try {
      cleanHost = new URL(currentUrl).hostname.replace(/^\[|\]$/g, '');
    } catch (_) {
      // 非法地址交由 requestHttpBuffer 统一抛出 noRetry 错误
    }
    const res = await requestHttpBuffer(currentUrl, {
      proxy,
      headers: headers(referer),
      timeoutMs,
      signal,
      acceptRedirects: true,
      consumeBodyOnError: false,
      httpModule: http,
      httpsModule: https,
    });
    if (res.location) {
      if (hop >= redirectsLeft) {
        throw new Error('重定向次数过多');
      }
      let nextUrl;
      try {
        nextUrl = new URL(res.location, currentUrl).toString();
      } catch (e) {
        throw new Error('无效的重定向地址');
      }
      const nextHost = new URL(nextUrl).hostname;
      if (cleanHost && !isPrivateOrLocalHost(cleanHost) && isPrivateOrLocalHost(nextHost)) {
        const err = new Error('拒绝重定向到本机、内网或链路本地地址: ' + nextUrl);
        err.noRetry = true;
        throw err;
      }
      currentUrl = nextUrl;
      continue;
    }
    if (res.status < 200 || res.status >= 300) {
      const err = new Error('HTTP ' + res.status);
      if (res.status === 400 || res.status === 404 || res.status === 410) err.noRetry = true;
      if (res.status === 429 && res.headers && res.headers['retry-after'] !== undefined) {
        const retryMs = parseRetryAfter(res.headers['retry-after'], { minMs: 2000, maxMs: 60000 });
        if (retryMs !== null) err.retryAfterMs = retryMs;
      }
      throw err;
    }
    return res.buffer;
  }
}

// 带 retries 的抓取 → 解码后的页面文本; 取消时抛出含"已取消"的 Error
async function fetchPage(url, opts = {}) {
  const rawRetries = opts.retries === undefined ? 4 : Number(opts.retries);
  const retries = Number.isFinite(rawRetries) ? Math.max(1, Math.min(20, Math.floor(rawRetries))) : 4;
  const signal = opts.signal;
  const log = opts.log || (() => {});
  let lastErr = null;
  for (let i = 0; i < retries; i++) {
    if (signal && signal.aborted) {
      throw new Error('已取消');
    }
    try {
      const buf = await requestBuffer(url, {
        proxy: opts.proxy || '',
        timeoutMs: opts.timeoutMs || 40000,
        signal,
        referer: opts.referer,
      });
      return decodePage(buf);
    } catch (e) {
      if (signal && signal.aborted) {
        throw new Error('已取消');
      }
      if (e && (e.isConfigError || e.noRetry)) {
        throw e;
      }
      lastErr = e;
      if (i >= retries - 1) { break; }
      // 优先遵循服务端 429 Retry-After；否则指数退避 + 抖动：1s、2s、4s… 避免固定节奏撞限速
      const waitMs = Number.isFinite(e.retryAfterMs) && e.retryAfterMs > 0
        ? e.retryAfterMs
        : Math.min(10000, 1000 * Math.pow(2, i)) + Math.floor(Math.random() * 400);
      log('抓取失败(第' + (i + 1) + '次) ' + url + ': ' + e.message + '，' + (waitMs / 1000).toFixed(1) + 's 后重试');
      await sleep(waitMs, signal);
    }
  }
  throw new Error('抓取失败 ' + url + ': ' + (lastErr ? lastErr.message : '未知错误'));
}

module.exports = { fetchPage, UA };
