'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createApp } = require('../../apps/guides-server/server.cjs');

async function main() {
  // 独立临时目录和演示密码，完整验证改密，不接触生产凭据、文章或玩家数据。
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdx-guides-password-'));
  const origin = 'http://127.0.0.1', bootstrap = require('node:crypto').randomUUID();
  const first = require('node:crypto').randomUUID().slice(0, 5), second = require('node:crypto').randomUUID();
  const file = path.join(dir, 'auth.json');
  let server, base;
  async function start() {
    server = createApp({ dataDir: dir, origin, password: bootstrap });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}/guides/api/`;
  }
  async function stop() { await new Promise(resolve => server.close(resolve)); }
  async function request(endpoint, method = 'GET', data, session, headers = {}) {
    const response = await fetch(base + endpoint, {
      method, headers: { Origin: origin, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...(session ? { Cookie: session.cookie, 'X-CSRF-Token': session.csrf } : {}), ...headers },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const result = await response.json();
    return { status: response.status, data: result, cookie: response.headers.get('set-cookie')?.split(';')[0], csrf: result.csrf, response };
  }
  const login = password => request('session', 'POST', { password });
  const change = (session, newPassword, currentPassword = bootstrap, extra = {}) => request('password', 'POST', { currentPassword, newPassword, confirmPassword: newPassword, ...extra }, session);
  await start();
  try {
    assert.equal((await change(null, first)).status, 401);
    const a = await login(bootstrap), b = await login(bootstrap);
    assert.equal(a.status, 200); assert.equal(b.status, 200);
    const values = { currentPassword: bootstrap, newPassword: first, confirmPassword: first };
    assert.equal((await request('password', 'POST', values, a, { 'X-CSRF-Token': 'bad' })).status, 403);
    assert.equal((await request('password', 'POST', values, a, { Origin: 'https://elsewhere.example' })).status, 403);
    assert.equal((await change(a, '   ')).status, 400);
    assert.equal((await change(a, ' '.repeat(16))).status, 400);
    assert.equal((await change(a, 'x'.repeat(201))).status, 400);
    assert.equal((await change(a, first, bootstrap, { confirmPassword: second })).status, 400);
    assert.equal((await change(a, bootstrap)).status, 400);
    assert.equal((await change(a, first, require('node:crypto').randomUUID())).status, 400);
    assert.equal((await request('session', 'GET', undefined, a)).status, 200);

    // 故障注入：磁盘替换失败时旧密码和所有既有会话必须仍然可用。
    await fs.rename(file, file + '.original'); await fs.mkdir(file);
    const failure = await change(a, first);
    assert.equal(failure.status, 500); assert.equal(failure.data.error, '服务暂时不可用，请稍后重试');
    assert.equal((await request('session', 'GET', undefined, a)).status, 200);
    assert.equal((await login(bootstrap)).status, 200);
    await fs.rmdir(file); await fs.rename(file + '.original', file);

    // 两个标签页同时修改，队列内复核会话，只有一次能成功；旧会话不能覆写新密码。
    const changes = await Promise.all([change(a, first), change(b, second)]);
    assert.deepEqual(changes.map(x => x.status).sort(), [200, 401]);
    const activePassword = changes[0].status === 200 ? first : second;
    const winner = changes.find(x => x.status === 200);
    assert.match(winner.response.headers.get('set-cookie'), /Max-Age=0/);
    assert.deepEqual(winner.data, { ok: true });
    assert.equal((await request('session', 'GET', undefined, a)).status, 401);
    assert.equal((await request('session', 'GET', undefined, b)).status, 401);
    assert.equal((await login(bootstrap)).status, 401);
    const fresh = await login(activePassword); assert.equal(fresh.status, 200);
    const storedText = await fs.readFile(file, 'utf8'), stored = JSON.parse(storedText);
    assert.equal(storedText.includes(activePassword), false); assert.equal(storedText.includes(bootstrap), false);
    assert.match(stored.hash, /^[a-f0-9]{128}$/); assert.match(stored.salt, /^[a-f0-9]{32}$/);
    if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
    assert.deepEqual((await fs.readdir(dir)).filter(name => name.endsWith('.tmp')), []);
    assert.equal((await fetch(base.replace('/api/', '/') + 'auth.json')).status, 404);

    // 保持旧的环境引导密码重启，必须仍由持久化新密码认证，不能退回环境密码。
    await stop(); await start();
    assert.equal((await login(bootstrap)).status, 401);
    assert.equal((await login(activePassword)).status, 200);
    assert.equal((await request('session', 'GET', undefined, fresh)).status, 401);

    // 损坏的凭据文件不能被当成首次安装，避免意外恢复已经失效的旧密码。
    await stop(); await fs.writeFile(file, '{broken', 'utf8'); await start();
    assert.equal((await login(bootstrap)).status, 500);
    assert.equal(await fs.readFile(file, 'utf8'), '{broken');
    console.log('PASS: 攻略改密鉴权/CSRF、密码校验、写入失败、并发改密、全会话撤销、加盐哈希、重启持久化与损坏文件拒绝认证');
  } finally { await stop(); await fs.rm(dir, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
