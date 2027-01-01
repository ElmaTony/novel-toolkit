'use strict';

// 端点集中封装：字段只在这里映射一次，pixiv 改版只改本文件
// 注意：社区 API 文档已失修，以下字段以实测接口结构为准

const path = require('path');
const { BASE } = require('./fetcher');

class Api {
  constructor(fetcher, opts = {}) {
    this.f = fetcher;
    this.rawCacheDir = opts.rawCacheDir || '';
    this.log = opts.log || (() => {});
  }

  _cache(file, body) {
    if (!this.rawCacheDir) return;
    try {
      const fs = require('fs');
      fs.mkdirSync(this.rawCacheDir, { recursive: true });
      fs.writeFileSync(path.join(this.rawCacheDir, file), JSON.stringify({ savedAt: new Date().toISOString(), body }, null, 2));
    } catch (e) {
      this.log(`原始缓存写入失败: ${e.message}`);
    }
  }

  async novel(id) {
    const body = await this.f.getJson(`${BASE}/ajax/novel/${id}`);
    this._cache(`novel-${id}.json`, body);
    const nav = (body.seriesNavData && body.seriesNavData.seriesId)
      ? body.seriesNavData
      : (body.seriesNav && body.seriesNav.seriesId ? body.seriesNav : null);
    return {
      id: String(body.id || id),
      title: String(body.title || `无题${id}`),
      userId: String(body.userId || ''),
      userName: String(body.userName || ''),
      content: String(body.content || ''),
      tags: ((body.tags && body.tags.tags) || []).map((t) => t && t.tag).filter(Boolean),
      createDate: String(body.createDate || ''),
      uploadDate: String(body.uploadDate || ''),
      wordCount: Number(body.wordCount || 0),
      xRestrict: Number(body.xRestrict || 0),
      seriesNav: nav ? {
        seriesId: String(nav.seriesId),
        seriesTitle: String(nav.title || nav.seriesTitle || ''),
        order: Number(nav.order || 0),
      } : null,
      raw: body,
    };
  }

  // 系列元数据（不含章节列表；实测 2026-10：pageData 字段已从该端点移除）
  async seriesMeta(id) {
    const body = await this.f.getJson(`${BASE}/ajax/novel/series/${id}`);
    this._cache(`series-${id}.json`, body);
    return {
      id: String(body.id || id),
      title: String(body.title || `系列${id}`),
      userId: String(body.userId || ''),
      userName: String(body.userName || ''),
      publishedContentCount: Number(body.publishedContentCount || body.displaySeriesContentCount || body.total || 0),
      isConcluded: !!body.isConcluded,
      latestNovelId: body.latestNovelId ? String(body.latestNovelId) : '',
      lastPublishedTimestamp: Number(body.lastPublishedContentTimestamp || body.updatedTimestamp || 0),
    };
  }

  // 章节列表一页（倒序：最新在前）。lastOrder=0 从最新开始；
  // 实测语义：返回 contentOrder < lastOrder 的下一批（lastOrder 为 0/缺省时返回最新的 limit 个）
  async seriesContentPage(id, lastOrder, limit = 30) {
    const lo = Number(lastOrder) || 0;
    const url = `${BASE}/ajax/novel/series_content/${id}?limit=${limit}` + (lo ? `&last_order=${lo}` : '');
    const body = await this.f.getJson(url);
    this._cache(`series_content-${id}-${lo}.json`, body);
    const arr = (body.page && body.page.seriesContents) || [];
    return arr
      .map((x) => {
        const entry = { id: String(x.id), order: Number(x.series && x.series.contentOrder) || 0 };
        if (typeof x.title === 'string' && x.title) entry.title = x.title;
        if (x.series && x.title == null && x.textLength == null) {
          if (x.series.viewableType === 1 || x.series.viewableType === 2) {
            entry.restricted = x.series.viewableType === 2 ? 'mypixiv' : 'private';
          } else if (x.series.viewableType === 3) {
            entry.maybeR18Hidden = true;
          }
        }
        return entry;
      })
      .filter((c) => /^\d+$/.test(c.id));
  }

  // 翻完整本系列 → 正序（第 1 话在前）。终止：短页 / 空页 / 拿满元数据章数 / 页数保险
  async seriesAll(id, onPage) {
    const meta = await this.seriesMeta(id);
    const collected = [];
    const seenIds = new Set();
    let lastOrder = 0;
    let pages = 0;
    const maxPages = meta.publishedContentCount ? Math.max(20, Math.ceil(meta.publishedContentCount / 30) + 10) : 200;
    for (;;) {
      const page = await this.seriesContentPage(id, lastOrder, 30);
      pages++;
      for (const c of page) seenIds.add(c.id);
      collected.push(...page);
      if (onPage) onPage(seenIds.size, meta.publishedContentCount);
      if (!page.length || pages >= maxPages) break;
      const positiveOrders = page.filter((c) => c.order > 0).map((c) => c.order);
      if (!positiveOrders.length) break;
      const minOrder = Math.min(...positiveOrders);
      if (lastOrder && minOrder >= lastOrder) break;
      if (minOrder <= 1) break;
      if (page.length < 30 && (!meta.publishedContentCount || seenIds.size >= meta.publishedContentCount)) break;
      lastOrder = minOrder;
    }
    collected.sort((a, b) => a.order - b.order);
    // 去重（万一跨页重叠）
    const seen = new Set();
    const chapters = collected.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
    if (chapters.length > meta.publishedContentCount) meta.publishedContentCount = chapters.length;
    return { meta, chapters };
  }

  async userBrief(id) {
    try {
      const b = await this.f.getJson(`${BASE}/ajax/user/${id}`);
      return { id: String(b.userId || id), name: String(b.name || '') };
    } catch (e) {
      if (e.kind === 'auth' || e.kind === 'rate') throw e;
      return { id: String(id), name: '' };
    }
  }

  // 作者全部作品：优先用 profile/all（含 novelSeries 与全部 novels 字典），
  // 仅在 profile/all 不可用或未返回任何小说 ID 时降级请求 novels/all
  async userWorks(id) {
    let novelIds = [];
    let seriesIds = [];
    const harvest = (v, out) => {
      if (Array.isArray(v)) {
        for (const x of v) {
          const s = String(typeof x === 'object' && x ? (x.id || '') : x || '');
          if (/^\d+$/.test(s)) out.push(s);
        }
      } else if (v && typeof v === 'object') {
        for (const k of Object.keys(v)) {
          if (/^\d+$/.test(k)) out.push(k);
        }
      }
    };
    let needFallback = false;
    let profileOk = false;
    let hasNovelFields = false;
    try {
      const p = await this.f.getJson(`${BASE}/ajax/user/${id}/profile/all`);
      profileOk = true;
      hasNovelFields = !!(p && (Object.prototype.hasOwnProperty.call(p, 'novels') || Object.prototype.hasOwnProperty.call(p, 'novelIds') || Object.prototype.hasOwnProperty.call(p, 'novelSeries')));
      harvest(p.novelSeries, seriesIds);
      harvest(p.novelIds, novelIds);
      harvest(p.novels, novelIds);
      if (!novelIds.length) needFallback = true;
    } catch (e) {
      if (e.kind === 'auth' || e.kind === 'rate') throw e;
      needFallback = true;
      this.log(`profile/all 不可用(${e.message})，降级 novels/all`);
    }
    if (needFallback) {
      try {
        const b = await this.f.getJson(`${BASE}/ajax/user/${id}/novels/all`);
        const ids = Array.isArray(b) ? b : (b && b.ids !== undefined ? b.ids : b);
        harvest(ids, novelIds);
      } catch (e) {
        if (e.kind === 'auth' || e.kind === 'rate') throw e;
        // profile/all 已正常返回且包含小说字段（仅为空）时，忽略已下线的 novels/all 404，避免误报列表不完整
        if (!(profileOk && hasNovelFields && e.kind === 'notfound')) {
          this.log(`novels/all 不可用(${e.message})，作品列表可能不完整`);
        }
      }
    }
    seriesIds = Array.from(new Set(seriesIds));
    novelIds = Array.from(new Set(novelIds));
    return { novelIds, seriesIds };
  }
}

module.exports = { Api };
