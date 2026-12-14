'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../../apps/guides-server/server.cjs');
const { createAccounts, beijingDateKey } = require('../../apps/guides-server/accounts.cjs');

async function test() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mdx-access-'));
  const origin = 'http://localhost';
  const generate = require('node:crypto').randomUUID;
  const password = generate(), memberPassword = generate(), proxyPassword = generate();
  let finishProxyProbe;
  const proxyStore = createAccounts(directory);
  const checkedFarms = [];
  const app = createApp({ dataDir: directory, origin, password,
    farmRunner: { checkNow(id) { checkedFarms.push(id); return true; }, stop() {} },
    proxyProbe: () => new Promise(resolve => { finishProxyProbe = resolve; }) });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.address().port}/guides/api/`;
  const request = async (route, method = 'GET', body, session, csrf = session?.csrf) => {
    const res = await fetch(base + route, { method, headers: { Origin: origin,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(session ? { Cookie: session.cookie, 'X-CSRF-Token': csrf } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };
  async function login(username, unlockedPassword) {
    const result = await request('session', 'POST', { username, password: unlockedPassword });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return { cookie: result.cookie, ...result.data };
  }
  try {
    const admin = await login(require('../../apps/guides-server/accounts.cjs').OWNER_NAME, password);
    assert.equal(admin.user.displayName, '超级管理员');
    assert.equal(Object.keys(admin.user.scopes).length, 7);
    const firstRole = await request('admin/roles', 'POST', { name: '普通运营',
      permissions: { farm: 'own', articles: 'own', roles: 'own', users: 'own' } }, admin);
    const secondRole = await request('admin/roles', 'POST', { name: '另一组', permissions: { farm: 'own' } }, admin);
    assert.equal(firstRole.status, 201); assert.equal(secondRole.status, 201);
    const addUser = (username, role) => request('admin/users', 'POST', {
      username, displayName: username, roleId: role.id, enabled: true, password: memberPassword,
    }, admin);
    const aliceRecord = await addUser('alice', firstRole.data);
    const bobRecord = await addUser('bob', secondRole.data);
    assert.equal(aliceRecord.status, 201); assert.equal(bobRecord.status, 201);
    assert(!Object.hasOwn(aliceRecord.data, 'hash'));
    const alice = await login('alice', memberPassword);
    const bob = await login('bob', memberPassword);
    assert.deepEqual(Object.keys(alice.user.scopes).sort(), ['articles', 'farm', 'roles', 'users']);
    assert.equal((await request('admin/gallery', 'GET', undefined, alice)).status, 403);
    assert.equal((await request('admin/users', 'GET', undefined, alice)).data.items.length, 1);
    assert.equal((await request('admin/roles', 'GET', undefined, alice)).data.items.length, 1);
    assert.equal((await request('admin/users', 'POST', {}, alice)).status, 403);
    assert.equal((await request('admin/roles', 'POST', {}, alice)).status, 403);

    const config = { loginName: 'farm-login', password: generate(), label: '个人农场', enabled: true, settings: {
      crop: '', eveningCrop: '', eveningTime: '20:00', double: false, gesture: false, harvestWait: 60, doubleWait: 10 } };
    assert.equal((await request('admin/farm', 'POST', config, alice, generate())).status, 403);
    const a = await request('admin/farm', 'POST', config, alice);
    const b = await request('admin/farm', 'POST', config, bob);
    assert.equal(a.status, 201); assert.equal(b.status, 201);
    assert.equal(a.data.settings.eveningTime, '21:50', 'ignore manual switch time');
    assert.equal(a.data.hasPassword, true);
    assert.equal(JSON.stringify(a.data).includes(config.password), false);
    const revealed = await request('admin/farm/' + a.data.id + '/password', 'POST', { currentPassword: password }, admin);
    assert.equal(revealed.status, 200);
    assert.equal(revealed.data.password, config.password);
    assert.equal((await request('admin/farm/' + a.data.id + '/password', 'POST', { currentPassword: generate() }, admin)).status, 401);
    assert.equal((await request('admin/farm/' + a.data.id + '/password', 'POST', { currentPassword: password }, alice)).status, 403);
    assert.equal(JSON.stringify((await request('admin/farm', 'GET', undefined, admin)).data).includes(config.password), false);
    assert.equal((await request('admin/farm', 'GET', undefined, alice)).data.items.length, 1);
    assert.equal((await request('admin/farm', 'GET', undefined, admin)).data.items.length, 2);
    assert.equal((await request('admin/farm/' + b.data.id, 'GET', undefined, alice)).status, 404);
    assert.equal((await request('admin/farm/' + b.data.id, 'PUT', { ...config, revision: b.data.revision }, alice)).status, 404);
    assert.equal((await request('admin/farm/' + a.data.id, 'GET', undefined, alice)).data.logs.length, 1);
    assert.equal(a.data.today, null);
    assert.equal(beijingDateKey('2026-12-09T15:59:59Z'), '2026-12-09');
    assert.equal(beijingDateKey('2026-12-09T16:00:00Z'), '2026-12-10');
    assert.equal((await request('admin/farm/' + b.data.id + '/check', 'POST', {}, alice)).status, 404);
    assert.equal((await request('admin/farm/' + a.data.id + '/check', 'POST', {}, alice, generate())).status, 403);
    assert.equal((await request('admin/farm/' + a.data.id + '/check', 'POST', {}, alice)).status, 202);
    assert.deepEqual(checkedFarms, [a.data.id]);
    proxyStore.initialize();
    proxyStore.updateFarmLandLevel(a.data.id, 6);
    assert.equal(proxyStore.runnableFarms().find(row => row.id === a.data.id).settings.eveningTime, '22:00');
    proxyStore.recordFarmEconomy(a.data.id, { harvestCount: 2, harvestIncome: 100, seedExpenses: 14 },
      '2026-12-09T16:10:00Z');
    proxyStore.recordFarmEconomy(a.data.id, { doubleExpenses: 30 }, '2026-12-09T16:20:00Z');
    proxyStore.recordFarmEconomy(a.data.id, { harvestCount: 1, harvestIncome: 35, seedExpenses: 7, estimated: true },
      '2026-12-09T16:30:00Z');
    const daily = (await request('admin/farm/' + a.data.id, 'GET', undefined, alice)).data.daily[0];
    assert.deepEqual(daily, { day: '2026-12-10', harvestCount: 3, harvestIncome: 135,
      seedExpenses: 21, doubleExpenses: 30, netProfit: 84, estimated: true });
    assert.equal((await request('admin/farm/' + b.data.id, 'GET', undefined, bob)).data.daily.length, 0);
    proxyStore.upsertProxy({ id: 'webshare-test', label: '测试节点', host: '192.0.2.10', port: 8080,
      username: 'proxy-user', password: proxyPassword });
    const directConnectionKey = proxyStore.farmConnectionKey(a.data.id);
    const proxyList = await request('admin/farm/proxies', 'GET', undefined, alice);
    assert.equal(proxyList.status, 200);
    assert.equal(proxyList.data.items[0].accountCount, 0);
    assert.equal(JSON.stringify(proxyList.data).includes(proxyPassword), false);
    assert.equal((await request('admin/farm/' + a.data.id, 'PUT',
      { ...config, proxyId: 'missing', revision: a.data.revision }, alice)).status, 400);
    const proxied = await request('admin/farm/' + a.data.id, 'PUT',
      { ...config, proxyId: 'webshare-test', revision: a.data.revision }, alice);
    assert.equal(proxied.status, 200);
    assert.equal(proxied.data.proxyId, 'webshare-test');
    assert.notEqual(proxyStore.farmConnectionKey(a.data.id), directConnectionKey);
    const runnable = proxyStore.runnableFarms().find(row => row.id === a.data.id);
    assert.equal(runnable.proxy.host, '192.0.2.10');
    assert.equal(runnable.proxy.username, 'proxy-user');
    assert.equal((await request('admin/farm/proxies', 'GET', undefined, alice)).data.items[0].accountCount, 1);
    assert.equal((await request('admin/farm/proxies/refresh', 'POST', {}, alice)).status, 403);
    const started = await request('admin/farm/proxies/refresh', 'POST', {}, admin);
    assert.equal(started.status, 202);
    assert.equal(started.data.started, true);
    const checking = await request('admin/farm/proxies', 'GET', undefined, admin);
    assert.equal(checking.data.refreshing, true);
    assert.equal(checking.data.items[0].status, '检测中');
    assert.equal((await request('admin/farm/proxies/refresh', 'POST', {}, admin)).data.started, false);
    finishProxyProbe(35);
    let checked;
    for (let attempt = 0; attempt < 20; attempt++) {
      checked = await request('admin/farm/proxies', 'GET', undefined, admin);
      if (!checked.data.refreshing) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(checked.data.items[0].status, '可用');
    assert.equal(checked.data.items[0].latencyMs, 35);
    assert.equal(JSON.stringify(checked.data).includes(proxyPassword), false);
    const direct = await request('admin/farm/' + a.data.id, 'PUT',
      { ...config, proxyId: '', revision: proxied.data.revision }, alice);
    assert.equal(direct.status, 200);
    assert.equal(direct.data.proxyId, '');
    const beforePause = proxyStore.farmConnectionKey(a.data.id);
    assert.notEqual(proxyStore.farmConnectionKey(a.data.id), directConnectionKey);
    assert.equal((await request('admin/farm/' + a.data.id + '/status', 'PUT',
      { enabled: false, revision: direct.data.revision }, alice, generate())).status, 403);
    assert.equal((await request('admin/farm/' + a.data.id + '/status', 'PUT',
      { enabled: false, revision: direct.data.revision }, bob)).status, 404);
    const paused = await request('admin/farm/' + a.data.id + '/status', 'PUT',
      { enabled: false, revision: direct.data.revision }, alice);
    assert.equal(paused.status, 200);
    assert.equal(paused.data.enabled, false);
    assert.equal(paused.data.status, '已暂停');
    // Paused accounts support explicit inspection but invalidate the old revision.
    assert.notEqual(proxyStore.farmConnectionKey(a.data.id), beforePause);
    assert.equal(proxyStore.runnableFarms(true).some(row => row.id === a.data.id), true);
    assert.equal(proxyStore.runnableFarms().some(row => row.id === a.data.id), false);
    assert.equal(paused.data.logs[0].message, '暂停了农场托管');
    assert.equal((await request('admin/farm/' + a.data.id + '/check', 'POST', {}, alice)).status, 409);
    assert.equal((await request('admin/farm/' + a.data.id + '/status', 'PUT',
      { enabled: true, revision: direct.data.revision }, alice)).status, 409);
    const resumed = await request('admin/farm/' + a.data.id + '/status', 'PUT',
      { enabled: true, revision: paused.data.revision }, alice);
    assert.equal(resumed.status, 200);
    assert.equal(resumed.data.enabled, true);
    assert.equal(resumed.data.status, '等待运行');
    assert.equal(proxyStore.runnableFarms().some(row => row.id === a.data.id), true);

    const draft = { title: '私有草稿', summary: '测试摘要', category: '五子棋', tags: [], cover: '',
      blocks: [{ type: 'paragraph', text: '正文' }] };
    const rootDraft = await request('admin/articles', 'POST', draft, admin);
    const ownDraft = await request('admin/articles', 'POST', draft, alice);
    assert.equal(rootDraft.status, 201); assert.equal(ownDraft.status, 201);
    assert.deepEqual((await request('admin/articles', 'GET', undefined, alice)).data.items.map(row => row.id), [ownDraft.data.id]);
    assert.equal((await request('admin/articles/' + rootDraft.data.id, 'GET', undefined, alice)).status, 404);

    assert.equal((await request('admin/roles/' + firstRole.data.id, 'PUT', { name: '只读跨账号',
      revision: firstRole.data.revision, permissions: { farm: 'all', articles: 'all' } }, admin)).status, 200);
    assert.equal((await request('admin/users', 'GET', undefined, alice)).status, 403);
    assert.equal((await request('admin/farm', 'GET', undefined, alice)).data.items.length, 2);
    assert.equal((await request('admin/farm/' + b.data.id, 'GET', undefined, alice)).status, 200);
    assert.equal((await request('admin/farm/' + b.data.id, 'PUT', { ...config, revision: b.data.revision }, alice)).status, 403);
    assert.equal((await request('admin/farm/' + b.data.id + '/status', 'PUT',
      { enabled: false, revision: b.data.revision }, alice)).status, 403);
    assert.equal((await request('admin/farm/' + b.data.id + '/check', 'POST', {}, alice)).status, 403);
    assert.equal((await request('admin/articles/' + rootDraft.data.id, 'GET', undefined, alice)).data.editable, false);
    assert.equal((await request('admin/articles/' + rootDraft.data.id, 'PUT', { ...draft, version: 1 }, alice)).status, 403);
    assert.equal((await request('admin/users/' + aliceRecord.data.id, 'PUT', {
      displayName: 'Alice', roleId: firstRole.data.id, enabled: false, revision: aliceRecord.data.revision,
    }, admin)).status, 200);
    assert.equal((await request('session', 'GET', undefined, alice)).status, 401);
    console.log('PASS: owner, menus, roles, own/all data, read-only cross-account, CSRF and disabled sessions');
  } finally {
    proxyStore.close();
    await new Promise(resolve => app.close(resolve));
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
