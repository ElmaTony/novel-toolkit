'use strict';

// cool18 HTTP 层: node:https 直连 + 可选 CONNECT 代理隧道; 重试 + 解码
// cool18 在本机需走代理（默认 http://127.0.0.1:7897），代理直连均可配置

const https = require('https');
const http = require('http');
const net = require('net');
const { URL } = require('url');
const { decodePage } = require('./parse');
const { parseProxy, connectHeaders, formatHostPort, isPrivateOrLocalHost, consumeResponseBuffer } = require('../proxy');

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

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

// 返回原始 Buffer（解码交给 parse.decodePage，便于离线测试；自动跟随最多 5 次重定向）
function requestBuffer(urlStr, { proxy, timeoutMs, signal, referer }, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let activeTarget = null;
    let totalTimer = null;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      if (totalTimer) { clearTimeout(totalTimer); totalTimer = null; }
      fn(val);
    };
    let u;
    try {
      u = new URL(urlStr);
    } catch (e) {
      const err = new Error('无效的请求地址: ' + urlStr);
      err.noRetry = true;
      return done(reject, err);
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      const err = new Error('不支持的协议: ' + u.protocol);
      err.noRetry = true;
      return done(reject, err);
    }
    let proxyInfo;
    try {
      proxyInfo = parseProxy(proxy);
    } catch (e) {
      return done(reject, e);
    }
    if (timeoutMs > 0) {
      totalTimer = setTimeout(() => {
        const err = new Error('请求总耗时超时');
        if (activeTarget && typeof activeTarget.destroy === 'function') {
          try { activeTarget.destroy(err); } catch (_) { /* ignore */ }
        }
        done(reject, err);
      }, timeoutMs * 2);
      if (totalTimer.unref) totalTimer.unref();
    }
    const isHttps = u.protocol === 'https:';
    const defaultPort = isHttps ? 443 : 80;
    const targetPort = Number(u.port) || defaultPort;
    const cleanHost = u.hostname.replace(/^\[|\]$/g, '');
    const base = {
      hostname: cleanHost,
      path: u.pathname + u.search,
      method: 'GET',
      headers: headers(referer),
      timeout: timeoutMs,
      signal,
    };
    if (isHttps && net.isIP(cleanHost)) {
      base.servername = '';
    }
    const bind = (req) => {
      activeTarget = req;
      req.on('timeout', () => req.destroy(new Error('连接超时')));
      req.on('error', (err) => done(reject, err));
    };
    const onRes = (res) => {
      if (settled) {
        if (res && typeof res.destroy === 'function') res.destroy();
        return;
      }
      if (REDIRECT_CODES.has(res.statusCode) && res.headers && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) {
          return done(reject, new Error('重定向次数过多'));
        }
        let nextUrl;
        try { nextUrl = new URL(res.headers.location, urlStr).toString(); }
        catch (e) { return done(reject, new Error('无效的重定向地址')); }
        const nextHost = new URL(nextUrl).hostname;
        if (!isPrivateOrLocalHost(cleanHost) && isPrivateOrLocalHost(nextHost)) {
          const err = new Error('拒绝重定向到本机、内网或链路本地地址: ' + nextUrl);
          err.noRetry = true;
          return done(reject, err);
        }
        if (totalTimer) { clearTimeout(totalTimer); totalTimer = null; }
        requestBuffer(nextUrl, { proxy, timeoutMs, signal, referer }, redirectsLeft - 1).then(
          (buf) => done(resolve, buf),
          (err) => done(reject, err)
        );
        return;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        const err = new Error('HTTP ' + res.statusCode);
        if (res.statusCode === 400 || res.statusCode === 404 || res.statusCode === 410) err.noRetry = true;
        if (res.statusCode === 429 && res.headers && res.headers['retry-after'] !== undefined) {
          const secs = Number.parseInt(String(res.headers['retry-after']).trim(), 10);
          if (Number.isFinite(secs) && secs > 0) {
            err.retryAfterMs = Math.min(60000, Math.max(2000, secs * 1000));
          }
        }
        return done(reject, err);
      }
      consumeResponseBuffer(res).then(
        (buf) => done(resolve, buf),
        (err) => done(reject, err)
      );
    };

    if (proxyInfo) {
      const targetHostPort = formatHostPort(cleanHost, targetPort);
      if (!isHttps) {
        const reqHeaders = Object.assign({}, headers(referer), { Host: u.host });
        if (proxyInfo.authHeader) reqHeaders['Proxy-Authorization'] = proxyInfo.authHeader;
        const req = http.request({
          host: proxyInfo.host,
          port: proxyInfo.port,
          method: 'GET',
          path: u.origin + u.pathname + u.search,
          headers: reqHeaders,
          timeout: timeoutMs,
          signal,
        }, onRes);
        bind(req);
        req.end();
        return;
      }
      const tunnel = http.request({
        host: proxyInfo.host,
        port: proxyInfo.port,
        method: 'CONNECT',
        path: targetHostPort,
        headers: connectHeaders(targetHostPort, proxyInfo),
        timeout: timeoutMs,
        signal,
      });
      activeTarget = tunnel;
      tunnel.on('connect', (res, socket, head) => {
        if (settled) {
          socket.destroy();
          return;
        }
        if (typeof tunnel.setTimeout === 'function') tunnel.setTimeout(0);
        if (res.statusCode !== 200) {
          socket.destroy();
          return done(reject, new Error('代理 CONNECT 失败: HTTP ' + res.statusCode));
        }
        if (signal && signal.aborted) {
          socket.destroy();
          return done(reject, new Error('已取消'));
        }
        if (head && head.length) socket.unshift(head);
        const req = https.request(Object.assign(base, { socket, agent: false }), onRes);
        bind(req);
        req.end();
      });
      tunnel.on('timeout', () => tunnel.destroy(new Error('代理连接超时')));
      tunnel.on('error', (err) => done(reject, err));
      tunnel.end();
    } else {
      const transport = isHttps ? https : http;
      const req = transport.request(Object.assign(base, { port: targetPort }), onRes);
      bind(req);
      req.end();
    }
  });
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
