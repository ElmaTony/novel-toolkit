'use strict';

// HTTP 代理地址解析、鉴权头、私网/回环校验与安全流式解压（零外部依赖，供 cool18 / Pixiv 共用）
const { URL } = require('url');
const zlib = require('zlib');

function configError(message) {
  const err = new Error(message);
  err.isConfigError = true;
  return err;
}

function formatHostPort(host, port) {
  const clean = String(host || '').replace(/^\[|\]$/g, '');
  const hostPart = clean.includes(':') ? '[' + clean + ']' : clean;
  return port !== undefined && port !== null && port !== '' ? hostPart + ':' + port : hostPart;
}

function parseProxy(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const normalized = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s) ? s : 'http://' + s;
  let u;
  try {
    u = new URL(normalized);
  } catch (e) {
    throw configError('无效的代理地址: ' + s);
  }
  if (u.protocol !== 'http:') throw configError('仅支持 HTTP 代理协议 (http://host:port): ' + s);
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '');
  if (!host) throw configError('无效的代理地址: ' + s);
  let port = 80;
  if (u.port !== '') {
    port = Number(u.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw configError('无效的代理端口: ' + s);
    }
  }
  let authHeader = '';
  if (u.username || u.password) {
    const user = decodeURIComponent(u.username || '');
    const pass = decodeURIComponent(u.password || '');
    authHeader = 'Basic ' + Buffer.from(user + ':' + pass, 'utf8').toString('base64');
  }
  return {
    protocol: u.protocol,
    host,
    port,
    authHeader,
  };
}

function connectHeaders(targetHostPort, proxyInfo) {
  const h = { Host: targetHostPort };
  if (proxyInfo && proxyInfo.authHeader) {
    h['Proxy-Authorization'] = proxyInfo.authHeader;
  }
  return h;
}

function isPrivateIpv4Parts(a, b, c, d) {
  for (const x of [a, b, c, d]) {
    if (!Number.isInteger(x) || x < 0 || x > 255) return false;
  }
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isEmbeddedPrivateIpv4(wHi, wLo) {
  return isPrivateIpv4Parts((wHi >> 8) & 0xff, wHi & 0xff, (wLo >> 8) & 0xff, wLo & 0xff);
}

function isPrivateIpv4(ip) {
  const m = String(ip || '').match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  return isPrivateIpv4Parts(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]));
}

function expandIpv6Words(ip) {
  let s = String(ip || '').toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  if (!s.includes(':')) return null;
  // 若末尾带嵌入式 IPv4（如 ::ffff:127.0.0.1），拆成两个 16 位词
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const m = tail.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return null;
    const nums = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (nums.some((n) => n < 0 || n > 255)) return null;
    const wHi = ((nums[0] << 8) | nums[1]).toString(16);
    const wLo = ((nums[2] << 8) | nums[3]).toString(16);
    s = s.slice(0, lastColon + 1) + wHi + ':' + wLo;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parseGroup = (part) => {
    if (!part) return [];
    const items = part.split(':');
    const out = [];
    for (const item of items) {
      if (!/^[0-9a-f]{1,4}$/.test(item)) return null;
      out.push(parseInt(item, 16));
    }
    return out;
  };
  const left = parseGroup(halves[0]);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseGroup(halves[1]);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function isPrivateOrLocalHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h === 'local' || h.endsWith('.local')) return true;
  if (isPrivateIpv4(h)) return true;
  const words = expandIpv6Words(h);
  if (words) {
    const allZero = words.every((w) => w === 0);
    if (allZero) return true; // ::
    const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isLoopback) return true; // ::1
    if ((words[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((words[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
    if ((words[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((words[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (words.slice(0, 6).every((w) => w === 0)) {
      return isEmbeddedPrivateIpv4(words[6], words[7]); // ::a.b.c.d (IPv4-compatible)
    }
    if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) {
      return isEmbeddedPrivateIpv4(words[6], words[7]); // ::ffff:a.b.c.d
    }
    if (words.slice(0, 4).every((w) => w === 0) && words[4] === 0xffff && words[5] === 0) {
      return isEmbeddedPrivateIpv4(words[6], words[7]); // ::ffff:0:a.b.c.d (SIIT)
    }
    if (words[0] === 0x0064 && words[1] === 0xff9b && words.slice(2, 6).every((w) => w === 0)) {
      return isEmbeddedPrivateIpv4(words[6], words[7]); // 64:ff9b::/96 (NAT64)
    }
    if (words[0] === 0x2002) {
      return isEmbeddedPrivateIpv4(words[1], words[2]); // 2002::/16 (6to4)
    }
  }
  return false;
}

function consumeResponseBuffer(res, maxBytes = 30 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let decoder = null;
    const rawEnc = String((res.headers && res.headers['content-encoding']) || '').trim().toLowerCase();
    const isCompressed = rawEnc === 'gzip' || rawEnc === 'x-gzip' || rawEnc === 'deflate' || rawEnc === 'br';
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      fn(val);
    };
    const failAndClose = (err) => {
      if (settled) return;
      settled = true;
      if (decoder && typeof decoder.destroy === 'function') {
        try { decoder.destroy(); } catch (_) { /* ignore */ }
      }
      if (res && typeof res.destroy === 'function') {
        try { res.destroy(); } catch (_) { /* ignore */ }
      }
      reject(err);
    };

    const DEFAULT_LIMIT = 30 * 1024 * 1024;
    const limitLabel = maxBytes === DEFAULT_LIMIT
      ? '30MB'
      : (maxBytes >= 1024 * 1024 && maxBytes % (1024 * 1024) === 0
        ? (maxBytes / (1024 * 1024)) + 'MB'
        : maxBytes + ' 字节');
    const sizeLimitError = () => new Error('响应超过 ' + limitLabel + '，疑似异常');

    if (!isCompressed) {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        if (settled) return;
        size += c.length;
        if (size > maxBytes) {
          return failAndClose(sizeLimitError());
        }
        chunks.push(c);
      });
      res.on('aborted', () => failAndClose(new Error('响应连接中断')));
      res.on('close', () => {
        if (!settled && res.complete === false) {
          failAndClose(new Error('响应连接中断'));
        }
      });
      res.on('end', () => {
        if (settled) return;
        if (res.complete === false) return failAndClose(new Error('响应未完整传输'));
        done(resolve, Buffer.concat(chunks));
      });
      res.on('error', (err) => failAndClose(err));
      return;
    }

    const outChunks = [];
    let rawSize = 0;
    let outSize = 0;
    let headBuf = Buffer.alloc(0);

    const attachDecoder = (dec) => {
      decoder = dec;
      decoder.on('data', (chunk) => {
        if (settled) return;
        outSize += chunk.length;
        if (outSize > maxBytes) {
          return failAndClose(sizeLimitError());
        }
        outChunks.push(chunk);
      });
      decoder.on('error', (err) => failAndClose(new Error('响应解压失败: ' + err.message)));
      decoder.on('end', () => {
        done(resolve, Buffer.concat(outChunks));
      });
    };

    const feedChunk = (chunk) => {
      if (settled) return;
      if (decoder) {
        decoder.write(chunk);
        return;
      }
      if (rawEnc === 'gzip' || rawEnc === 'x-gzip') {
        attachDecoder(zlib.createGunzip());
        decoder.write(chunk);
        return;
      }
      if (rawEnc === 'br') {
        attachDecoder(zlib.createBrotliDecompress());
        decoder.write(chunk);
        return;
      }
      // deflate: 首 2 字节符合 RFC 1950 zlib 头用 createInflate，否则按 raw deflate 解压
      headBuf = headBuf.length ? Buffer.concat([headBuf, chunk]) : chunk;
      if (headBuf.length < 2) return;
      const b0 = headBuf[0];
      const b1 = headBuf[1];
      const hasZlibHeader = (b0 & 0x0f) === 8 && (((b0 << 8) | b1) % 31 === 0);
      attachDecoder(hasZlibHeader ? zlib.createInflate() : zlib.createInflateRaw());
      const initial = headBuf;
      headBuf = Buffer.alloc(0);
      decoder.write(initial);
    };

    res.on('data', (c) => {
      if (settled) return;
      rawSize += c.length;
      if (rawSize > maxBytes) {
        return failAndClose(sizeLimitError());
      }
      feedChunk(c);
    });
    res.on('aborted', () => failAndClose(new Error('响应连接中断')));
    res.on('close', () => {
      if (!settled && res.complete === false) {
        failAndClose(new Error('响应连接中断'));
      }
    });
    res.on('end', () => {
      if (settled) return;
      if (res.complete === false) return failAndClose(new Error('响应未完整传输'));
      if (!decoder) {
        if (!headBuf.length) return done(resolve, Buffer.alloc(0));
        attachDecoder(zlib.createInflateRaw());
        decoder.write(headBuf);
        headBuf = Buffer.alloc(0);
      }
      decoder.end();
    });
    res.on('error', (err) => failAndClose(err));
  });
}

function parseRetryAfter(headerValue, { minMs = 0, maxMs = Infinity } = {}) {
  if (headerValue === undefined || headerValue === null) return null;
  const s = String(headerValue).trim();
  if (!s) return null;
  let ms = NaN;
  if (/^\d+$/.test(s)) {
    ms = Number(s) * 1000;
  } else {
    const targetMs = Date.parse(s);
    if (Number.isFinite(targetMs)) {
      ms = targetMs - Date.now();
    }
  }
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return Math.min(maxMs, Math.max(minMs, ms));
}

module.exports = { parseProxy, connectHeaders, formatHostPort, isPrivateOrLocalHost, consumeResponseBuffer, parseRetryAfter };
