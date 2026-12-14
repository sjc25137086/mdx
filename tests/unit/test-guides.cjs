'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../../apps/guides-server/server.cjs');

async function main() {
  // 仅在系统临时目录生成测试文章；不访问现有玩家数据或线上服务。
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdx-guides-test-'));
  const origin = 'http://127.0.0.1'; const password = require('node:crypto').randomUUID();
  let server = createApp({ dataDir: dir, origin, password });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let base = `http://127.0.0.1:${server.address().port}/guides/api/`, cookie = '', csrf = '';
  async function request(endpoint, method = 'GET', data, admin = false, headers = {}) {
    const response = await fetch(base + endpoint, { method, headers: { ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(admin ? { Cookie: cookie, Origin: origin, 'X-CSRF-Token': csrf } : {}), ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: response.status, data: await response.json(), response };
  }
  try {
    assert.equal((await request('admin/articles')).status, 401);
    assert.equal((await request('session', 'POST', { password }, false)).status, 403);
    assert.equal((await request('session', 'POST', { password: 'bad' }, false, { Origin: origin })).status, 401);
    const login = await request('session', 'POST', { password }, false, { Origin: origin });
    assert.equal(login.status, 200); cookie = login.response.headers.get('set-cookie').split(';')[0]; csrf = login.data.csrf;
    assert.match(login.response.headers.get('set-cookie'), /HttpOnly/);
    assert.equal((await request('admin/articles', 'POST', null, true)).status, 400);
    const article = { title: '五子棋入门', summary: '认识基本规则', category: '五子棋', tags: ['入门'], cover: '', blocks: [{ type: 'paragraph', text: '<script>alert(1)</script>只是文字' }, { type: 'link', url: 'https://example.com/', text: '资料' }] };
    assert.equal((await request('admin/articles', 'POST', { ...article, blocks: [{ type: 'link', url: 'javascript:alert(1)', text: '' }] }, true)).status, 400);
    assert.equal((await request('admin/articles', 'POST', article, true, { 'X-CSRF-Token': 'bad' })).status, 403);
    let a = (await request('admin/articles', 'POST', article, true)).data;
    assert.equal(a.status, 'draft'); assert.equal((await request(`articles/${a.id}`)).status, 404);
    assert.equal((await request('articles')).data.total, 0);
    assert.equal((await request(`admin/articles/${a.id}/publish`, 'POST', { version: 0 }, true)).status, 409);
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64');
    async function upload(buf, type) { const r = await fetch(base + 'media', { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'X-CSRF-Token': csrf, 'Content-Type': type }, body: buf }); return { status: r.status, data: await r.json() }; }
    assert.equal((await upload(Buffer.from('not a png'), 'image/png')).status, 400);
    assert.equal((await upload(Buffer.from('<svg/>'), 'image/svg+xml')).status, 415);
    const media = await upload(image, 'image/png'); assert.equal(media.status, 201);
    const mediaUrl = base.replace('/guides/api/', '') + media.data.url;
    assert.equal((await fetch(mediaUrl)).status, 404);
    const video = await upload(Buffer.concat([Buffer.from('000000186674797069736f6d', 'hex'), Buffer.alloc(24)]), 'video/mp4'); assert.equal(video.status, 201);
    a = (await request(`admin/articles/${a.id}`, 'PUT', { ...article, version: a.version, cover: media.data.url, blocks: [...article.blocks, { type: 'video', url: video.data.url, text: '操作演示' }] }, true)).data;
    a = (await request(`admin/articles/${a.id}/publish`, 'POST', { version: a.version }, true)).data;
    assert.equal(a.status, 'published'); assert.equal((await request(`articles/${a.id}`)).data.title, article.title);
    assert.equal((await request('articles?q=入门&category=五子棋')).data.total, 1);
    assert.equal((await fetch(mediaUrl)).status, 200);
    const videoUrl = base.replace('/guides/api/', '') + video.data.url;
    const range = await fetch(videoUrl, { headers: { Range: 'bytes=4-7' } }); assert.equal(range.status, 206); assert.equal(await range.text(), 'ftyp');
    assert.equal((await fetch(videoUrl, { headers: { Range: 'bytes=99999-' } })).status, 416);
    assert.equal((await request(`admin/articles/${a.id}`, 'DELETE', { version: a.version }, true)).status, 409);
    const results = await Promise.all([1, 2].map(n => request(`admin/articles/${a.id}`, 'PUT', { ...article, title: `新版 ${n}`, version: a.version }, true)));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]); a = results.find(r => r.status === 200).data;
    assert.equal((await request(`articles/${a.id}`)).data.title, article.title, '未发布修改不覆盖旧版');
    a = (await request(`admin/articles/${a.id}/publish`, 'POST', { version: a.version }, true)).data;
    assert.equal((await request(`articles/${a.id}`)).data.title, a.draft.title);
    // 重启后文章和公开快照仍在；登录会话按设计失效，需重新登录。
    await new Promise(resolve => server.close(resolve));
    server = createApp({ dataDir: dir, origin, password }); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${server.address().port}/guides/api/`;
    assert.equal((await request(`articles/${a.id}`)).status, 200); assert.equal((await request('admin/articles', 'GET', undefined, true)).status, 401);
    const nextLogin = await request('session', 'POST', { password }, false, { Origin: origin }); cookie = nextLogin.response.headers.get('set-cookie').split(';')[0]; csrf = nextLogin.data.csrf;
    a = (await request(`admin/articles/${a.id}/unpublish`, 'POST', { version: a.version }, true)).data;
    assert.equal((await request(`articles/${a.id}`)).status, 404);
    assert.equal((await request(`admin/articles/${a.id}`, 'DELETE', { version: a.version }, true)).status, 200);
    assert.equal((await request('articles')).data.total, 0);
    const rich = { ...article, blocks: [{ type: 'richtext', ops: [{ insert: '重要技巧', attributes: { bold: true, link: 'https://example.com/' } }, { insert: '\n', attributes: { header: 2 } }, { insert: { image: media.data.url } }, { insert: '\n' }, { insert: { video: video.data.url } }, { insert: '\n' }, { insert: '先观察' }, { insert: '\n', attributes: { list: 'bullet' } }] }] };
    let richArticle = (await request('admin/articles', 'POST', rich, true)).data;
    assert.equal(richArticle.draft.blocks[0].type, 'richtext');
    richArticle = (await request(`admin/articles/${richArticle.id}/publish`, 'POST', { version: richArticle.version }, true)).data;
    assert.deepEqual((await request(`articles/${richArticle.id}`)).data.blocks, rich.blocks);
    assert.equal((await fetch(base.replace('/guides/api/', '') + media.data.url)).status, 200, '富文本引用的素材发布后可见');
    for (const bad of [{ insert: '<script>bad</script>', attributes: { onclick: 'bad' } }, { insert: { iframe: 'https://example.com/' } }, { insert: 'test', attributes: { link: 'javascript:alert(1)' } }, { retain: 10 }]) {
      assert.equal((await request('admin/articles', 'POST', { ...article, blocks: [{ type: 'richtext', ops: [bad, { insert: '\n' }] }] }, true)).status, 400);
    }
    await request(`admin/articles/${richArticle.id}/unpublish`, 'POST', { version: richArticle.version }, true);
    assert.equal((await fetch(base.replace('/guides/api/', '') + media.data.url)).status, 404, '富文本素材随下架撤销公开');
    // 分类必须贯穿前后台与发布过滤；只测标签出现会漏掉后端拒绝新分类的情况。
    const categoryList = (await request('articles')).data.categories;
    const sandbox = { window: {} };
    require('node:vm').runInNewContext(await fs.readFile(path.join(__dirname, '../../apps/guides-server/public/common.js'), 'utf8'), sandbox);
    assert.deepEqual(Array.from(sandbox.window.Guides.categories), categoryList);
    for (const category of ['灵宠', '种地']) {
      assert.ok(categoryList.includes(category));
      let guide = (await request('admin/articles', 'POST', { ...article, category, title: `${category}分类验证` }, true)).data;
      guide = (await request(`admin/articles/${guide.id}/publish`, 'POST', { version: guide.version }, true)).data;
      const filtered = (await request(`articles?category=${encodeURIComponent(category)}`)).data;
      assert.equal(filtered.total, 1); assert.equal(filtered.items[0].category, category);
      guide = (await request(`admin/articles/${guide.id}/unpublish`, 'POST', { version: guide.version }, true)).data;
      await request(`admin/articles/${guide.id}`, 'DELETE', { version: guide.version }, true);
      assert.equal((await request(`articles?category=${encodeURIComponent(category)}`)).data.total, 0);
    }
    await request('session', 'DELETE', {}, true); assert.equal((await request('admin/articles', 'GET', undefined, true)).status, 401);
    console.log('攻略回归通过：登录/CSRF、非法输入、草稿隔离、直接发布、媒体上传/范围播放、富文本格式/恶意嵌入、并发冲突、修改隔离、重启持久化、下架/删除/退出');
  } finally { await new Promise(resolve => server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
