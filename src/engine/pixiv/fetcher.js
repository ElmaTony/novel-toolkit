'use strict';

// HTTP 层：零依赖，复用公共 HTTP/CONNECT 代理传输层
// 直连为主（2026-10-11 实测本机直连 pixiv 可通），可配置代理兜底
// 全局起步间隔限速 ±30% 抖动；网络错误自动换通道重试；429/412 按 Retry-After 或 15s/60s/300s 退避

const https = require('https');
const http = require('http');
const { consumeResponseBuffer, parseRetryAfter } = require('../proxy');
const { requestHttpBuffer } = require('../http');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BASE = 'https://www.pixiv.net';

class PixivError extends Error {
  // kind: auth | notfound | rate | network | blocked | api | http
  constructor(kind, message, info = {}) {
    super(message);
    this.name = 'PixivError';
    this.kind = kind;
    this.status = info.status;
    this.url = info.url;
  }
}

// 可中断 sleep：signal 触发时立即 reject（限速退避 300s 期间点"取消"不再干等）
const { sleep } = require('../async');

// 接受裸 PHPSESSID 值（含引号包裹或尾随误粘分号）、键值对、或整段 Cookie 头，统一归一成可直接注入的 Cookie 头
function extractCookie(input) {
  let s = String(input || '').replace(/[\r\n\x00-\x1f]+/g, ' ').trim();
  s = s.replace(/^Cookie\s*:\s*/i, '').trim();
  if (!s) return '';
  const bareClean = s.replace(/;+$/, '').trim();
  if ((bareClean.startsWith('"') && bareClean.endsWith('"')) || (bareClean.startsWith("'") && bareClean.endsWith("'"))) {
    const inner = bareClean.slice(1, -1).trim();
    if (inner && !inner.includes('=') && /^[\w%\-+.~]+$/.test(inner)) return 'PHPSESSID=' + inner;
  }
  if (!bareClean.includes('=') && /^[\w%\-+.~]+$/.test(bareClean)) return 'PHPSESSID=' + bareClean;
  if (/(?:^|[;\s])PHPSESSID=(?:$|[\s;]|""|'')/i.test(s)) return '';
  const m = s.match(/(?:^|[;\s])PHPSESSID=(?:"([^"\s;]+)"|'([^'\s;]+)'|([^;\s]+))/i);
  if (m) return 'PHPSESSID=' + (m[1] || m[2] || m[3]);
  return s.includes('=') ? s : '';
}

// 状态码 + error 标志 + message 关键词三重判断（防 pixiv 改文案导致误判）
function classify(status, json) {
  if (status === 404) return 'notfound';
  if (status === 429 || status === 412) return 'rate';
  if (status === 401) return 'auth';
  if (json && json.error) {
    const msg = String(json.message || '');
    if (/登录|登入|ログイン|log\s?in|please\s/i.test(msg)) return 'auth';
    if (/削除|删除|deleted|not\s?exist|存在しない|見つかり/i.test(msg)) return 'notfound';
    return 'api';
  }
  if (status === 403) return json ? 'auth' : 'blocked'; // 403 非 JSON 多半是风控挑战页而非登录问题
  return 'http';
}

class Fetcher {
  constructor(opts = {}) {
    this.cookie = extractCookie(opts.cookie);
    this.proxy = String(opts.proxy || '').trim();
    const rawInterval = Number(opts.intervalMs);
    this.intervalMs = Number.isFinite(rawInterval) ? Math.max(200, rawInterval) : 1200;
    const rawRetries = opts.maxRetries === undefined ? 3 : Number(opts.maxRetries);
    this.maxRetries = Number.isFinite(rawRetries) ? Math.max(0, Math.floor(rawRetries)) : 3;
    const rawTimeout = Number(opts.timeoutMs);
    this.timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 30000;
    const rawConc = Number(opts.concurrency);
    this.maxConcurrent = Number.isFinite(rawConc) ? Math.max(1, Math.min(3, Math.floor(rawConc))) : 1;
    this.log = opts.log || (() => {});
    this.signal = null; // 当前任务的 AbortSignal（由 PixivCore 每次任务入口赋值）
    this._lastStart = 0;
    this._paceTail = Promise.resolve();
    this._useProxy = !!this.proxy;
    this._active = 0;
    this._queue = [];
  }

  _acquire() {
    if (this.signal && this.signal.aborted) {
      return Promise.reject(new Error('已取消'));
    }
    if (this._active < this.maxConcurrent) {
      this._active++;
      return Promise.resolve();
    }
    const signal = this.signal;
    return new Promise((resolve, reject) => {
      const entry = {
        grant: () => {
          if (signal && typeof signal.removeEventListener === 'function') {
            signal.removeEventListener('abort', onAbort);
          }
          resolve();
        },
      };
      const onAbort = () => {
        const idx = this._queue.indexOf(entry);
        if (idx >= 0) this._queue.splice(idx, 1);
        reject(new Error('已取消'));
      };
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this._queue.push(entry);
    });
  }

  _release() {
    const next = this._queue.shift();
    if (next) {
      if (typeof next === 'function') next();
      else next.grant();
    } else {
      this._active--;
    }
  }

  // 相邻请求起步间隔 ≥ intervalMs ± 30%
  async _pace() {
    const previous = this._paceTail;
    let release;
    this._paceTail = new Promise(resolve => { release = resolve; });
    await previous;
    try {
      const gap = this.intervalMs * (1 + (Math.random() * 0.6 - 0.3));
      const wait = this._lastStart + gap - Date.now();
      if (wait > 0) await sleep(wait, this.signal);
      if (this.signal && this.signal.aborted) throw new Error('已取消');
      this._lastStart = Date.now();
    } finally { release(); }
  }

  _flipChannel() { if (this.proxy) this._useProxy = !this._useProxy; }

  _headers() {
    const h = {
      'User-Agent': UA,
      'Accept': 'application/json',
      'Accept-Encoding': 'gzip, deflate, br',
      'Referer': BASE + '/',
      'Accept-Language': 'zh-CN,zh;q=0.9,ja;q=0.8',
    };
    if (this.cookie) h['Cookie'] = this.cookie;
    return h;
  }

  // 返回 json.body（pixiv ajax 约定 error:false + body）
  async getJson(url) {
    const startedWithProxy = this._useProxy;
    let succeeded = false;
    try {
      for (let attempt = 0; ; attempt++) {
        if (this.signal && this.signal.aborted) {
          throw new PixivError('network', '已取消', { url });
        }
        try {
          await this._acquire();
        } catch (e) {
          throw new PixivError('network', (e && e.message) || '已取消', { url });
        }
        let res = null;
        let netErr = null;
        try {
          await this._pace();
          res = await this._request(url);
        } catch (e) {
          netErr = e;
        } finally {
          this._release();
        }

        if (netErr || res.status >= 500 || res.status === 408) {
          if (this.signal && this.signal.aborted) {
            throw new PixivError('network', '已取消', { url });
          }
          if (netErr && (netErr.isConfigError || netErr.noRetry)) {
            const pErr = new PixivError('network', netErr.message, { url });
            if (netErr.isConfigError) pErr.isConfigError = true;
            if (netErr.noRetry) pErr.noRetry = true;
            throw pErr;
          }
          if (attempt >= this.maxRetries) {
            throw new PixivError('network', `网络失败: ${netErr ? netErr.message : 'HTTP ' + res.status}`, { url });
          }
          const waitMs = [3000, 8000, 20000][Math.min(attempt, 2)];
          this.log(`网络错误(${netErr ? netErr.message : 'HTTP ' + res.status})，${waitMs / 1000}s 后重试: ${url}`);
          // 仅连接/隧道错误才翻转通道；代理偶发抖动时首轮先保持代理重试一次，避免立即切到不通直连
          // 收到 HTTP 5xx 说明当前通道连通正常，同样不翻转
          if (netErr && this.proxy && !(this._useProxy && attempt === 0)) this._flipChannel();
          try { await sleep(waitMs, this.signal); }
          catch (_) {
            throw new PixivError('network', '已取消', { url });
          }
          continue;
        }
        if (res.status === 429 || res.status === 412) {
          if (attempt >= this.maxRetries) {
            throw new PixivError('rate', `触发限速(HTTP ${res.status})`, { status: res.status, url });
          }
          const retryMs = res.headers ? parseRetryAfter(res.headers['retry-after'], { minMs: 5000, maxMs: 300000 }) : null;
          const waitMs = retryMs !== null ? retryMs : [15000, 60000, 300000][Math.min(attempt, 2)];
          this.log(`限速(HTTP ${res.status})，等待 ${waitMs / 1000}s 后重试`);
          try { await sleep(waitMs, this.signal); }
          catch (_) { throw new PixivError('network', '已取消', { url }); }
          continue;
        }

        const json = res.json;
        if (res.status === 200 && json && json.error === false) {
          if (json.body == null) {
            throw new PixivError('api', '响应缺少 body（Pixiv 接口可能已改版）', { url });
          }
          succeeded = true;
          return json.body;
        }
        if (res.status === 200 && !json) {
          const rawText = String(res.text || '');
          if (/<(?:!doctype|html|head|body)\b/i.test(rawText)) {
            const isAuthHint = /login|log\s?in|sign\s?in|登录|登入|ログイン/i.test(rawText);
            throw new PixivError(
              isAuthHint ? 'api' : 'blocked',
              'Pixiv 返回了非 JSON 页面（可能触发风控挑战或需重新登录，HTTP 200）',
              { status: 200, url }
            );
          }
          throw new PixivError('api', 'Pixiv 返回了无法解析的非 JSON 响应（HTTP 200）', { status: 200, url });
        }
        if (res.status >= 300 && res.status < 400 && res.headers && res.headers.location) {
          if (/accounts\.pixiv\.net|\/login\b/i.test(String(res.headers.location))) {
            throw new PixivError('auth', '需要登录 Pixiv（Cookie 缺失或已失效）', { status: res.status, url });
          }
        }
        const kind = classify(res.status, json);
        throw new PixivError(kind, (json && json.message) ? String(json.message) : `HTTP ${res.status}`, { status: res.status, url });
      }
    } finally {
      // 若请求起初走代理、重试期间切直连最终未能成功，无论何种异常退出均恢复代理通道，防止后续章节锁死在不通直连
      if (!succeeded && this.proxy && startedWithProxy && !this._useProxy) {
        this._useProxy = true;
      }
    }
  }

  _request(urlStr) {
    return this._useProxy ? this._viaProxy(urlStr) : this._direct(urlStr);
  }

  _parseBufferResponse(status, headers, buffer) {
    const text = buffer.toString('utf8');
    const trimmed = text.replace(/^\uFEFF/, '').trim();
    let json = null;
    const ct = String((headers && headers['content-type']) || '');
    if (ct.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try { json = JSON.parse(trimmed); } catch (e) { json = null; }
    }
    return { status, headers, text, json };
  }

  async _direct(urlStr) {
    const res = await requestHttpBuffer(urlStr, {
      proxy: '',
      headers: this._headers(),
      timeoutMs: this.timeoutMs,
      signal: this.signal || undefined,
      acceptRedirects: false,
      consumeBodyOnError: true,
      httpModule: http,
      httpsModule: https,
    });
    return this._parseBufferResponse(res.status, res.headers, res.buffer);
  }

  // 经 HTTP 代理 CONNECT 隧道访问 443（代理为空时自动直连）
  async _viaProxy(urlStr) {
    const res = await requestHttpBuffer(urlStr, {
      proxy: this.proxy,
      headers: this._headers(),
      timeoutMs: this.timeoutMs,
      signal: this.signal || undefined,
      acceptRedirects: false,
      consumeBodyOnError: true,
      httpModule: http,
      httpsModule: https,
    });
    return this._parseBufferResponse(res.status, res.headers, res.buffer);
  }

  async _consume(res) {
    const buffer = await consumeResponseBuffer(res);
    return this._parseBufferResponse(res.statusCode, res.headers, buffer);
  }
}

module.exports = { Fetcher, PixivError, UA, BASE, extractCookie, classify };
