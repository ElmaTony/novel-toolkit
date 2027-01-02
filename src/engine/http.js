'use strict';

// 公共 HTTP/HTTPS + CONNECT 代理传输层（零外部依赖，供 cool18 / Pixiv 共用）
const defaultHttps = require('https');
const defaultHttp = require('http');
const net = require('net');
const { URL } = require('url');
const { parseProxy, connectHeaders, formatHostPort, consumeResponseBuffer } = require('./proxy');

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

function requestHttpBuffer(urlStr, opts = {}) {
  const {
    proxy = '',
    headers = {},
    timeoutMs = 30000,
    signal = null,
    maxBytes,
    acceptRedirects = false,
    consumeBodyOnError = false,
    httpModule = defaultHttp,
    httpsModule = defaultHttps,
  } = opts;

  return new Promise((resolve, reject) => {
    let settled = false;
    let activeTarget = null;
    let activeRes = null;
    let tunnelSocket = null;
    let totalTimer = null;
    let onAbort = null;
    const destroyActiveRes = () => {
      if (activeRes && !activeRes.destroyed && typeof activeRes.destroy === 'function') {
        try { activeRes.destroy(); } catch (_) { /* ignore */ }
      }
      activeRes = null;
    };
    const destroyTunnelSocket = () => {
      if (tunnelSocket && !tunnelSocket.destroyed && typeof tunnelSocket.destroy === 'function') {
        try { tunnelSocket.destroy(); } catch (_) { /* ignore */ }
      }
      tunnelSocket = null;
    };
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      if (totalTimer) { clearTimeout(totalTimer); totalTimer = null; }
      if (signal && onAbort && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      onAbort = null;
      if (fn === reject) {
        destroyActiveRes();
        destroyTunnelSocket();
        if ((signal && signal.aborted) || (val && (val.name === 'AbortError' || val.code === 'ABORT_ERR'))) {
          val = new Error('已取消');
        }
      } else {
        activeRes = null;
      }
      fn(val);
    };

    if (signal && signal.aborted) {
      return done(reject, new Error('已取消'));
    }
    if (signal && typeof signal.addEventListener === 'function') {
      onAbort = () => {
        const err = new Error('已取消');
        if (activeTarget && typeof activeTarget.destroy === 'function') {
          try { activeTarget.destroy(err); } catch (_) { /* ignore */ }
        }
        done(reject, err);
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }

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
    const hasHostHeader = Object.keys(headers || {}).some((k) => k.toLowerCase() === 'host');
    const finalHeaders = (u.port && !hasHostHeader)
      ? Object.assign({}, headers, { Host: u.host })
      : headers;
    const base = {
      hostname: cleanHost,
      port: targetPort,
      path: u.pathname + u.search,
      method: 'GET',
      headers: finalHeaders,
      timeout: timeoutMs,
      signal: signal || undefined,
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
      activeRes = res;
      if (proxyInfo && !isHttps && res.statusCode === 407) {
        res.resume();
        const err = new Error('代理认证失败: HTTP 407');
        err.isConfigError = true;
        return done(reject, err);
      }
      if (acceptRedirects && REDIRECT_CODES.has(res.statusCode) && res.headers && res.headers.location) {
        res.resume();
        return done(resolve, {
          status: res.statusCode,
          headers: res.headers,
          location: res.headers.location,
          buffer: Buffer.alloc(0),
        });
      }
      if (!consumeBodyOnError && (res.statusCode < 200 || res.statusCode >= 300)) {
        res.resume();
        return done(resolve, {
          status: res.statusCode,
          headers: res.headers,
          buffer: Buffer.alloc(0),
        });
      }
      consumeResponseBuffer(res, maxBytes).then(
        (buffer) => done(resolve, { status: res.statusCode, headers: res.headers, buffer }),
        (err) => done(reject, err)
      );
    };

    if (proxyInfo) {
      const targetHostPort = formatHostPort(cleanHost, targetPort);
      if (!isHttps) {
        const reqHeaders = {};
        for (const [k, v] of Object.entries(headers || {})) {
          if (k.toLowerCase() !== 'host') reqHeaders[k] = v;
        }
        reqHeaders.Host = u.host;
        if (proxyInfo.authHeader) reqHeaders['Proxy-Authorization'] = proxyInfo.authHeader;
        const req = httpModule.request({
          host: proxyInfo.host,
          port: proxyInfo.port,
          method: 'GET',
          path: u.origin + u.pathname + u.search,
          headers: reqHeaders,
          timeout: timeoutMs,
          signal: signal || undefined,
        }, onRes);
        bind(req);
        req.end();
        return;
      }
      let tunnelConnected = false;
      const tunnel = httpModule.request({
        host: proxyInfo.host,
        port: proxyInfo.port,
        method: 'CONNECT',
        path: targetHostPort,
        headers: connectHeaders(targetHostPort, proxyInfo),
        timeout: timeoutMs,
        signal: signal || undefined,
      });
      activeTarget = tunnel;
      tunnel.on('connect', (res, socket, head) => {
        tunnelConnected = true;
        if (socket && typeof socket.on === 'function') {
          socket.on('error', () => {});
        }
        if (settled) {
          socket.destroy();
          return;
        }
        tunnelSocket = socket;
        if (typeof tunnel.setTimeout === 'function') tunnel.setTimeout(0);
        if (res.statusCode !== 200) {
          socket.destroy();
          const err = new Error('代理 CONNECT 失败: HTTP ' + res.statusCode);
          if (res.statusCode === 407) err.isConfigError = true;
          return done(reject, err);
        }
        if (signal && signal.aborted) {
          socket.destroy();
          return done(reject, new Error('已取消'));
        }
        if (head && head.length) socket.unshift(head);
        const req = httpsModule.request(Object.assign(base, { socket, agent: false }), onRes);
        bind(req);
        req.end();
      });
      tunnel.on('response', (res) => {
        if (tunnelConnected || settled) return;
        if (res && typeof res.resume === 'function') res.resume();
        const status = res && res.statusCode ? res.statusCode : 0;
        const err = new Error('代理 CONNECT 失败: HTTP ' + (status || '异常响应'));
        if (status === 407) err.isConfigError = true;
        done(reject, err);
      });
      tunnel.on('close', () => {
        if (!tunnelConnected && !settled) {
          done(reject, new Error('代理连接已关闭'));
        }
      });
      tunnel.on('timeout', () => tunnel.destroy(new Error('代理连接超时')));
      tunnel.on('error', (err) => done(reject, err));
      tunnel.end();
    } else {
      const transport = isHttps ? httpsModule : httpModule;
      const req = transport.request(Object.assign(base, { port: targetPort }), onRes);
      bind(req);
      req.end();
    }
  });
}

module.exports = { requestHttpBuffer, REDIRECT_CODES };
