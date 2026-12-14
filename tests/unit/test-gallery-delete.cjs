'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { createApp } = require('../../apps/guides-server/server.cjs');
const { createGallery } = require('../../apps/guides-server/gallery.cjs');

async function test() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-delete-'));
  const gallery = createGallery(dataDir);
  await gallery.initialize();
  const photo = await gallery.add({ title: '测试图片', mime: 'image/png', bytes: Buffer.from('image'), preview: Buffer.from('preview') });
  gallery.close();
  const password = randomUUID(), origin = 'http://localhost';
  const server = createApp({ dataDir, origin, password });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  async function call(route, method, body, session) {
    const res = await fetch(base + '/guides/api/' + route, {
      method, headers: { Origin: origin, 'Content-Type': 'application/json',
        ...(session && { Cookie: session.cookie, 'X-CSRF-Token': session.csrf }) },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (route === 'session') data.cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, data };
  }
  try {
    const { data: admin } = await call('session', 'POST', { password });
    const { data: role } = await call('admin/roles', 'POST', { name: '图库只读', permissions: { gallery: 'all' } }, admin);
    const user = { username: 'reader', password: randomUUID() };
    await call('admin/users', 'POST', { ...user, displayName: '读者', roleId: role.id, enabled: true }, admin);
    const { data: reader } = await call('session', 'POST', user);
    const target = 'admin/gallery/' + photo.id;
    const remove = (session, version = 1) => call(target, 'DELETE', { version }, session);
    assert.equal((await remove()).status, 401);
    assert.equal((await remove(reader)).status, 403);
    assert.equal((await remove({ ...admin, csrf: randomUUID() })).status, 403);
    assert.equal((await call(target, 'PUT', { ...photo, title: '新标题' }, admin)).status, 200);
    assert.equal((await remove(admin)).status, 409);
    const draft = { title: '引用图片', category: '其他', summary: '图库', tags: [], cover: origin + photo.preview,
      blocks: [{ type: 'paragraph', text: '内容' }] };
    const { data: article } = await call('admin/articles', 'POST', draft, admin);
    const route = 'admin/articles/' + article.id;
    assert.equal((await remove(admin, 2)).status, 409);
    assert.equal((await call(route + '/publish', 'POST', { version: 1 }, admin)).status, 200);
    assert.equal((await call(route, 'PUT', { ...draft, cover: '', version: 2 }, admin)).status, 200);
    assert.equal((await remove(admin, 2)).status, 409);
    assert.equal((await call(route + '/publish', 'POST', { version: 3 }, admin)).status, 200);
    for (const url of [photo.url, photo.preview]) assert.equal((await fetch(base + url)).status, 200);
    const results = await Promise.all([remove(admin, 2), remove(admin, 2)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 404]);
    assert.equal(results.find(r => r.status === 200).data.cleanupPending, false);
    for (const url of [photo.url, photo.preview]) assert.equal((await fetch(base + url)).status, 404);
    assert.deepEqual(await fs.readdir(path.join(dataDir, 'gallery-files')), []);
    assert.deepEqual((await call('admin/gallery', 'GET', undefined, admin)).data.items, []);
    console.log('图库删除权限、版本、引用、并发、原图及预览清理通过');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
