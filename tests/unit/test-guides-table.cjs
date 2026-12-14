'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../apps/guides-server/public/common.js'), 'utf8'), sandbox);
const { articlePage } = sandbox.window.Guides;
sandbox.Guides = sandbox.window.Guides;
const { listState } = sandbox.Guides;
const plain = v => JSON.parse(JSON.stringify(v));
const defaults = { query: '', category: '', status: '', sort: 'updated', pageSize: 10, page: 1 };
for (const invalid of [null, undefined, 'bad', 123, { category: '未知分类', status: 'unknown', sort: 'random', pageSize: 1000, page: Infinity }]) {
  assert.deepEqual(plain(listState(invalid)), defaults);
}
assert.deepEqual(plain(listState({ query: '拳皇', category: '拳皇同人格斗', status: 'changed', sort: 'title', pageSize: '20', page: '2' })), { query: '拳皇', category: '拳皇同人格斗', status: 'changed', sort: 'title', pageSize: 20, page: 2 });
assert.equal(listState({ page: -3 }).page, 1);
assert.equal(listState({ query: 'x'.repeat(300) }).query.length, 200);
const items = Array.from({ length: 25 }, (_, i) => ({
  id: `article-${String(i).padStart(2, '0')}`, status: i < 12 ? 'published' : 'draft',
  draft: { title: `操作攻略 ${String(i).padStart(2, '0')}`, summary: '入门说明', category: i % 2 ? '种地' : '拳皇同人格斗', tags: [i === 24 ? 'KOF' : '基础'] },
  live: i < 12 ? { title: `操作攻略 ${i}`, summary: '入门说明', tags: ['基础'] } : null,
  createdAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(), updatedAt: new Date(Date.UTC(2026, 1, 25 - i)).toISOString()
}));
// 已发布文章修改草稿后仍有公开快照，两个筛选应同时找到它。
items[0].status = 'draft'; items[0].draft.title = '全新标题'; items[0].live.title = '公开旧标题';
const before = JSON.stringify(items);
let page = articlePage(items);
assert.equal(page.total, 25); assert.equal(page.pageCount, 3); assert.equal(page.items.length, 10); assert.equal(page.items[0].id, items[0].id);
page = articlePage(items, { page: 3 }); assert.equal(page.items.length, 5); assert.equal(page.items[0].id, items[20].id);
page = articlePage(items, { page: 2, pageSize: '20' }); assert.equal(page.items.length, 5);
assert.equal(articlePage(items, { pageSize: 999 }).pageSize, 10);
assert.equal(articlePage(items, { status: 'published' }).total, 12);
assert.equal(articlePage(items, { status: 'draft' }).total, 13);
assert.equal(articlePage(items, { status: 'changed' }).total, 1);
assert.equal(articlePage(items, { query: '公开旧标题', status: 'published' }).items[0].id, items[0].id);
assert.equal(articlePage(items, { query: ' 全新标题 ' }).total, 1);
assert.equal(articlePage(items, { query: 'kof', category: '拳皇同人格斗' }).items[0].id, items[24].id);
assert.equal(articlePage(items, { query: 'article-24', category: '种地' }).total, 0);
assert.equal(articlePage(items, { category: '种地' }).total, 12);
assert.equal(articlePage(items, { sort: 'created' }).items[0].id, items[24].id);
const sorted = articlePage(items, { sort: 'title', pageSize: 50 }).items;
for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i - 1].draft.title.localeCompare(sorted[i].draft.title, 'zh-CN') <= 0);
// 页码在收窄条件和删除末页内容后必须有效，空结果也保留清楚的第 1 页。
assert.equal(articlePage(items, { page: 3, status: 'changed' }).page, 1);
assert.equal(articlePage(items.slice(0, 20), { page: 3 }).page, 2);
page = articlePage(items, { query: '不存在', page: 99 }); assert.equal(page.page, 1); assert.equal(page.pageCount, 1); assert.equal(page.total, 0);
assert.equal(JSON.stringify(items), before, '排序不能改变服务端列表和文章内容');
console.log('攻略管理表格：检索、分类、公开快照状态、排序、分页与页码边界通过');
