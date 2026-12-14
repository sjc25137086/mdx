'use strict';
window.Guides = {
  categories: ['新手入门', '骰子', '五子棋', '拳皇同人格斗', '灵宠', '种地', '其他'],
  labels: { draft: '草稿', published: '已发布' },
  el(tag, text, cls) { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; },
  async api(path, options = {}) {
    const response = await fetch(`/guides/api/${path}`, { ...options, headers: { ...(options.body && typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error || '请求失败'), { status: response.status });
    return data;
  },
  date(value) { return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }); },
  listState(value = {}) {
    // 浏览器保存的偏好也按外部输入处理，旧值或损坏值不能导致列表失效。
    const v = value && typeof value === 'object' ? value : {};
    return {
      query: typeof v.query === 'string' ? v.query.slice(0, 200) : '',
      category: Guides.categories.includes(v.category) ? v.category : '',
      status: ['', 'published', 'draft', 'changed'].includes(v.status) ? v.status : '',
      sort: ['updated', 'created', 'title'].includes(v.sort) ? v.sort : 'updated',
      pageSize: [10, 20, 50].includes(Number(v.pageSize)) ? Number(v.pageSize) : 10,
      page: Number.isFinite(Number(v.page)) ? Math.max(1, Math.floor(Number(v.page)) || 1) : 1
    };
  },
  articlePage(items, options = {}) {
    const query = String(options.query || '').trim().toLowerCase();
    const pageSize = [10, 20, 50].includes(Number(options.pageSize)) ? Number(options.pageSize) : 10;
    // live 存在表示旧版仍公开，不能因保存了新草稿就从“已发布”列表漏掉这篇文章。
    const filtered = items.filter(a => {
      const visible = !!a.live, changed = visible && a.status === 'draft';
      if (options.category && a.draft.category !== options.category) return false;
      if (options.status === 'published' && !visible) return false;
      if (options.status === 'draft' && visible) return false;
      if (options.status === 'changed' && !changed) return false;
      const words = [a.id, a.draft.title, a.draft.summary, ...a.draft.tags, a.live?.title, a.live?.summary, ...(a.live?.tags || [])];
      return !query || words.join(' ').toLowerCase().includes(query);
    });
    filtered.sort((a, b) => {
      if (options.sort === 'title') return a.draft.title.localeCompare(b.draft.title, 'zh-CN') || a.id.localeCompare(b.id);
      const key = options.sort === 'created' ? 'createdAt' : 'updatedAt';
      return (Date.parse(b[key]) || 0) - (Date.parse(a[key]) || 0) || a.id.localeCompare(b.id);
    });
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    // 删除或收窄筛选后自动回到有效页，避免停在已经不存在的最后一页。
    const page = Math.max(1, Math.min(pageCount, Math.floor(Number(options.page)) || 1));
    return { total: filtered.length, pageCount, pageSize, page, items: filtered.slice((page - 1) * pageSize, page * pageSize) };
  },
  safeUrl(value) {
    if (/^\/guides\/media\/[a-f0-9-]+\.(png|jpg|gif|webp|mp4|webm)$/.test(value)) return value;
    try { const u = new URL(value); if (['http:', 'https:'].includes(u.protocol) && !u.username && !u.password) return u.href; } catch {}
    return '';
  },
  renderRich(ops, target) {
    const { el, safeUrl } = Guides;
    let line = document.createDocumentFragment(), list = null, listType = '';
    function flush(attrs = {}) {
      const tag = attrs.list ? 'li' : attrs.header ? `h${Math.min(3, attrs.header) + 1}` : attrs.blockquote ? 'blockquote' : 'p';
      const node = el(tag); node.append(line); line = document.createDocumentFragment();
      if (attrs.list) {
        if (!list || listType !== attrs.list) { list = el(attrs.list === 'ordered' ? 'ol' : 'ul'); target.append(list); listType = attrs.list; }
        list.append(node);
      } else { target.append(node); list = null; listType = ''; }
    }
    for (const op of ops) {
      const attrs = op.attributes || {};
      if (typeof op.insert === 'string') {
        const parts = op.insert.split('\n');
        parts.forEach((part, i) => {
          if (part) {
            let node = document.createTextNode(part);
            for (const [key, tag] of [['bold', 'strong'], ['italic', 'em'], ['underline', 'u'], ['strike', 's']]) if (attrs[key]) { const wrapper = el(tag); wrapper.append(node); node = wrapper; }
            if (attrs.link && safeUrl(attrs.link)) { const link = el('a'); link.href = safeUrl(attrs.link); link.target = '_blank'; link.rel = 'noopener noreferrer'; link.append(node); node = link; }
            line.append(node);
          }
          if (i < parts.length - 1) flush(attrs);
        });
      } else {
        const src = safeUrl(op.insert.image || op.insert.video); if (!src) continue;
        const media = el(op.insert.video ? 'video' : 'img'); media.src = src;
        if (op.insert.video) { media.controls = true; media.preload = 'metadata'; media.playsInline = true; } else { media.alt = ''; media.loading = 'lazy'; }
        line.append(media);
      }
    }
    if (line.childNodes.length) flush();
  },
  render(article, target) {
    const { el, safeUrl, date } = Guides; target.replaceChildren();
    target.append(el('p', article.category, 'eyebrow'), el('h1', article.title), el('p', article.summary, 'lead'));
    if (article.publishedAt) target.append(el('p', `发布于 ${date(article.publishedAt)} · 更新于 ${date(article.updatedAt)}`, 'muted'));
    target.append(el('p', article.tags.join(' / '), 'tags'));
    if (article.cover && safeUrl(article.cover)) { const img = el('img'); img.src = safeUrl(article.cover); img.alt = article.title; img.className = 'cover'; target.append(img); }
    const body = el('div', undefined, 'prose');
    // 正文只通过文本节点和允许的媒体元素渲染；不解释文章内 HTML，避免后台粘贴内容变成脚本。
    for (const b of article.blocks) {
      if (b.type === 'richtext') { Guides.renderRich(b.ops, body); continue; }
      if (['paragraph', 'heading', 'quote'].includes(b.type)) { body.append(el({ paragraph: 'p', heading: 'h2', quote: 'blockquote' }[b.type], b.text)); continue; }
      const src = safeUrl(b.url); if (!src) continue;
      if (b.type === 'link') { const a = el('a', b.text || src, 'link-card'); a.href = src; a.target = '_blank'; a.rel = 'noopener noreferrer'; body.append(a); continue; }
      const figure = el('figure'); const media = el(b.type === 'video' ? 'video' : 'img'); media.src = src;
      if (b.type === 'video') { media.controls = true; media.preload = 'metadata'; media.playsInline = true; } else { media.alt = b.text; media.loading = 'lazy'; }
      figure.append(media); if (b.text) figure.append(el('figcaption', b.text)); body.append(figure);
    }
    target.append(body);
  }
};
