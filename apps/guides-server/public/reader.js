'use strict';
const { el, api, render, date } = Guides;
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
let page = Math.max(1, Number(params.get('page')) || 1), category = params.get('category') || '', loading = false;
$('q').value = params.get('q') || '';
async function list() {
  if (loading) return; loading = true; $('message').textContent = '正在加载…';
  try {
    const query = new URLSearchParams({ page, q: $('q').value, category });
    const data = await api(`articles?${query}`);
    history.replaceState(null, '', `/guides/?${query}`);
    $('categories').replaceChildren();
    for (const name of ['', ...data.categories]) { const b = el('button', name || '全部', name === category ? 'active' : ''); b.type = 'button'; b.setAttribute('aria-pressed', String(name === category)); b.onclick = () => { category = name; page = 1; list(); }; $('categories').append(b); }
    // 分类重绘会重置横滑位置；只调整分类栏自身，不能把读者正在看的页面滚走。
    const tabs = $('categories'), selected = tabs.querySelector('[aria-pressed="true"]');
    if (selected && tabs.scrollWidth > tabs.clientWidth) {
      const rect = selected.getBoundingClientRect(), container = tabs.getBoundingClientRect();
      tabs.scrollLeft += rect.left - container.left - (tabs.clientWidth - rect.width) / 2;
    }
    $('cards').replaceChildren(); $('count').textContent = `共 ${data.total} 篇攻略`;
    for (const a of data.items) {
      const card = el('a', undefined, 'card'); card.href = `/guides/?id=${a.id}`;
      if (a.cover) { const img = el('img'); img.src = Guides.safeUrl(a.cover); img.alt = ''; img.loading = 'lazy'; card.append(img); }
      const text = el('div', undefined, 'card-content'); text.append(el('p', a.category, 'eyebrow'), el('h2', a.title), el('p', a.summary), el('p', a.tags.join(' / '), 'tags'), el('small', date(a.publishedAt), 'muted')); card.append(text); $('cards').append(card);
    }
    if (!data.items.length) $('cards').append(el('div', data.total ? '这一页没有内容，请返回上一页。' : '暂时没有相关攻略。换个关键词，或稍后再来看看。', 'empty'));
    $('page').textContent = `${page} / ${Math.max(1, Math.ceil(data.total / 12))}`; $('prev').disabled = page <= 1; $('next').disabled = page * 12 >= data.total; $('message').textContent = '';
  } catch (e) { $('message').textContent = `${e.message}，可重新搜索重试。`; } finally { loading = false; }
}
$('search').onsubmit = e => { e.preventDefault(); page = 1; list(); };
$('prev').onclick = () => { page--; list(); }; $('next').onclick = () => { page++; list(); };
if (params.has('id')) {
  $('listing').hidden = true; $('detail').hidden = false;
  api(`articles/${encodeURIComponent(params.get('id'))}`).then(a => { render(a, $('article')); document.title = `${a.title} · 魔道轩攻略`; }).catch(e => { $('message').textContent = e.message; });
} else list();
