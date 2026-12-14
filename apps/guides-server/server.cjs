'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { createGallery, imageTypes, MAX_IMAGE_SIZE } = require('./gallery.cjs');
const { createResources, scriptVersion, RESOURCE_SLUG, MAX_SCRIPT_SIZE, HOME_SECTIONS } = require('./resources.cjs');
const { createAccounts, OWNER_NAME, MENUS } = require('./accounts.cjs');
const { createFarmRunner } = require('./farm-runner.cjs');
const { createProxyHealth } = require('./proxy-health.cjs');
const scrypt = promisify(crypto.scrypt);

const CATEGORIES = ['新手入门', '骰子', '五子棋', '拳皇同人格斗', '灵宠', '种地', '其他'];
const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm' };
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const object = x => x && typeof x === 'object' && !Array.isArray(x);
function string(x, max, label, required = false) {
  if (typeof x !== 'string' || x.length > max || (required && !x.trim())) fail(400, `${label}格式错误或超过 ${max} 字`);
  return x.trim();
}
function url(x) {
  if (/^\/guides\/media\/[a-f0-9-]+\.(png|jpg|gif|webp|mp4|webm)$/.test(x)) return x;
  try { const u = new URL(x); if (['http:', 'https:'].includes(u.protocol) && !u.username && !u.password) return u.href; } catch {}
  fail(400, '链接必须为完整的 HTTP(S) 地址');
}
function content(input) {
  if (!object(input)) fail(400, '文章必须是对象');
  const title = string(input.title, 100, '标题', true);
  const summary = string(input.summary, 300, '摘要');
  if (!CATEGORIES.includes(input.category)) fail(400, '请选择分类');
  if (!Array.isArray(input.tags) || input.tags.length > 8) fail(400, '最多 8 个标签');
  const tags = [...new Set(input.tags.map(x => string(x, 20, '标签', true)))];
  const cover = input.cover ? url(string(input.cover, 2048, '封面')) : '';
  if (!Array.isArray(input.blocks) || input.blocks.length > 200) fail(400, '正文最多 200 个内容块');
  const blocks = input.blocks.map(b => {
    if (!object(b) || !['richtext', 'paragraph', 'heading', 'quote', 'image', 'video', 'link'].includes(b.type)) fail(400, '不支持的正文类型');
    if (b.type === 'richtext') return { type: 'richtext', ops: richText(b.ops) };
    if (['paragraph', 'heading', 'quote'].includes(b.type)) return { type: b.type, text: string(b.text, 10000, '正文') };
    return { type: b.type, url: url(string(b.url, 2048, '资源地址', true)), text: string(b.text, 300, '说明') };
  });
  return { title, summary, category: input.category, tags, cover, blocks };
}
function richText(ops) {
  if (!Array.isArray(ops) || ops.length > 10000 || !ops.length) fail(400, '富文本内容格式错误');
  let length = 0;
  // 只接受完整文档 Delta 的 insert 和明确允许的格式，不接收 HTML、脚本、retain 或 delete 指令。
  const result = ops.map(op => {
    if (!object(op) || Object.keys(op).some(k => !['insert', 'attributes'].includes(k))) fail(400, '富文本操作无效');
    let insert;
    if (typeof op.insert === 'string') { length += op.insert.length; insert = op.insert; }
    else if (object(op.insert) && Object.keys(op.insert).length === 1 && ['image', 'video'].includes(Object.keys(op.insert)[0])) { const key = Object.keys(op.insert)[0]; insert = { [key]: url(string(op.insert[key], 2048, '媒体地址', true)) }; }
    else fail(400, '富文本嵌入类型不支持');
    const attributes = {};
    if (op.attributes !== undefined && !object(op.attributes)) fail(400, '富文本格式无效');
    for (const [key, value] of Object.entries(op.attributes || {})) {
      if (['bold', 'italic', 'underline', 'strike', 'blockquote'].includes(key) && typeof value === 'boolean') attributes[key] = value;
      else if (key === 'header' && [1, 2, 3].includes(value)) attributes[key] = value;
      else if (key === 'list' && ['ordered', 'bullet'].includes(value)) attributes[key] = value;
      else if (key === 'link') attributes[key] = url(string(value, 2048, '链接', true));
      else fail(400, '富文本包含未支持的格式');
    }
    return { insert, ...(Object.keys(attributes).length ? { attributes } : {}) };
  });
  if (length > 200000 || typeof result.at(-1).insert !== 'string' || !result.at(-1).insert.endsWith('\n')) fail(400, '正文最多 20 万字，文档须以换行结束');
  return result;
}
function mediaUrls(c) { return [c.cover, ...c.blocks.flatMap(b => b.type === 'richtext' ? b.ops.filter(op => object(op.insert)).map(op => op.insert.image || op.insert.video) : [b.url])].filter(Boolean); }
function hasBody(c) { return c.blocks.some(b => b.type === 'richtext' ? b.ops.some(op => typeof op.insert === 'string' ? op.insert.trim() : true) : b.text || b.url); }
async function body(req, max = 1024 * 1024, raw = false) {
  if (Number(req.headers['content-length']) > max) fail(413, '内容超过大小限制');
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > max) fail(413, '内容超过大小限制'); chunks.push(chunk); }
  const buf = Buffer.concat(chunks);
  if (raw) return buf;
  if (!(req.headers['content-type'] || '').startsWith('application/json')) fail(415, '请使用 JSON');
  try { const v = JSON.parse(buf.toString('utf8')); if (!object(v)) fail(400, '请求必须是对象'); return v; } catch (e) { if (e.status) throw e; fail(400, 'JSON 格式错误'); }
}
function signature(buf, type) {
  if (type === 'image/png') return buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (type === 'image/jpeg') return buf[0] === 255 && buf[1] === 216 && buf[2] === 255;
  if (type === 'image/gif') return /^GIF8[79]a$/.test(buf.toString('ascii', 0, 6));
  if (type === 'image/webp') return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  if (type === 'video/mp4') return buf.toString('ascii', 4, 8) === 'ftyp';
  return type === 'video/webm' && buf.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'));
}
function createApp(options = {}) {
  const dataDir = options.dataDir || process.env.GUIDES_DATA_DIR || path.join(__dirname, 'data');
  const gallery = createGallery(dataDir);
  const resources = createResources(dataDir);
  const accounts = createAccounts(dataDir);
  const farmRunner = options.farmRunner || createFarmRunner(accounts);
  const proxyHealth = createProxyHealth(accounts, { probe: options.proxyProbe });
  const password = options.password || process.env.GUIDES_ADMIN_PASSWORD;
  const origin = options.origin || process.env.GUIDES_ORIGIN;
  if (!origin || new URL(origin).origin !== origin) throw new Error('请设置无尾斜杠的 GUIDES_ORIGIN');
  const privateOrigin = options.adminOrigin || process.env.GUIDES_ADMIN_ORIGIN;
  const adminOrigin = privateOrigin || origin;
  const publicAdminOrigin = options.publicAdminOrigin || process.env.GUIDES_ADMIN_PUBLIC_ORIGIN;
  const adminOrigins = new Map();
  for (const value of [adminOrigin, publicAdminOrigin].filter(Boolean)) {
    const parsed = new URL(value);
    if (parsed.origin !== value || !['http:', 'https:'].includes(parsed.protocol)) throw new Error('后台来源必须是无尾斜杠的 HTTP(S) 地址');
    adminOrigins.set(parsed.host, value);
  }
  const adminOriginFor = req => privateOrigin || publicAdminOrigin ? adminOrigins.get(req.headers.host) : adminOrigin;
  const credentialFile = path.join(dataDir, 'auth.json');
  let credential, cryptoJobs = 0;
  async function derive(value, salt) {
    // 限制同时运行的 KDF，避免恶意并发耗尽线程池；不让哈希计算阻塞其他访客请求。
    if (cryptoJobs >= 2) fail(429, '密码校验繁忙，请稍后再试');
    cryptoJobs++;
    try { return await scrypt(value, salt, 64); } finally { cryptoJobs--; }
  }
  async function makeCredential(value) {
    const salt = crypto.randomBytes(16).toString('hex');
    return { version: 1, salt, hash: (await derive(value, salt)).toString('hex') };
  }
  async function verifyPassword(value, expected = credential) {
    if (typeof value !== 'string' || value.length > 200) return false;
    return crypto.timingSafeEqual(await derive(value, expected.salt), Buffer.from(expected.hash, 'hex'));
  }
  async function persistCredential(next) {
    const temp = `${credentialFile}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, JSON.stringify(next), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await fs.rename(temp, credentialFile);
    } finally { await fs.unlink(temp).catch(e => { if (e.code !== 'ENOENT') throw e; }); }
  }
  const sessions = new Map(), attempts = new Map();
  let queue = Promise.resolve(), uploads = 0;
  const ready = (async () => {
    await Promise.all(['articles', 'media'].map(d => fs.mkdir(path.join(dataDir, d), { recursive: true })));
    // 环境密码只用于首次引导。已有凭据损坏时必须拒绝认证，不能悄悄退回旧密码。
    try {
      const saved = JSON.parse(await fs.readFile(credentialFile, 'utf8'));
      if (!object(saved) || saved.version !== 1 || !/^[a-f0-9]{32}$/.test(saved.salt) || !/^[a-f0-9]{128}$/.test(saved.hash)) throw new Error('攻略凭据文件格式错误');
      credential = saved;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      if (typeof password !== 'string' || password.length < 16) throw new Error('首次启动请设置至少 16 字符的 GUIDES_ADMIN_PASSWORD');
      credential = await makeCredential(password);
      await persistCredential(credential);
    }
    await Promise.all([gallery.initialize(), resources.initialize()]);
    accounts.initialize();
    await gallery.resumeRemovals(accounts);
    if (options.runFarmRunner ?? (require.main === module)) farmRunner.start();
  })();
  // 初始化错误由请求统一转成不可用；提前挂接拒绝处理，避免启动窗口触发未处理 Promise。
  ready.catch(() => {});
  // 文章与密码变更共用队列；提交时再次鉴权，防止改密后旧会话的排队写请求继续执行。
  const exclusive = fn => { const task = queue.then(fn); queue = task.catch(() => {}); return task; };
  function throttlePassword(req) {
    // 仅信任直连地址；线上经本机 Nginx 时共用限流，避免伪造转发头绕过。
    const now = Date.now(), ip = req.socket.remoteAddress;
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
    const attempt = attempts.get(ip) || { count: 0, until: now + 900000 };
    if (attempt.count >= 10) fail(429, '尝试过多，请 15 分钟后重试');
    attempt.count++; attempts.set(ip, attempt);
    return ip;
  }
  const articlePath = id => path.join(dataDir, 'articles', `${id}.json`);
  async function load(id) { if (!/^[a-f0-9-]{36}$/.test(id)) fail(404, '文章不存在'); try { return JSON.parse(await fs.readFile(articlePath(id), 'utf8')); } catch (e) { if (e.code === 'ENOENT') fail(404, '文章不存在'); throw e; } }
  async function all() { return Promise.all((await fs.readdir(path.join(dataDir, 'articles'))).filter(x => /^[a-f0-9-]{36}\.json$/.test(x)).map(x => load(x.slice(0, -5)))); }
  async function save(a) { const target = articlePath(a.id); const temp = `${target}.tmp`; await fs.writeFile(temp, JSON.stringify(a), { encoding: 'utf8', mode: 0o600 }); await fs.rename(temp, target); }
  function session(req) {
    const token = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('guides_session='))?.slice(15);
    const s = sessions.get(token);
    if (!s || s.expires <= Date.now() || s.origin !== adminOriginFor(req)) return null;
    const user = accounts.principal(s.userId);
    if (!user || user.revision !== s.revision) { sessions.delete(token); return null; }
    return { ...s, token, user };
  }
  function auth(req, write = false, menu) {
    const s = session(req);
    if (!s) fail(401, '请先登录管理后台');
    if (write && (req.headers.origin !== adminOriginFor(req) || req.headers['x-csrf-token'] !== s.csrf)) fail(403, '请求校验失败，请刷新页面');
    if (menu && !s.user.scopes[menu]) fail(403, '你没有这个菜单的权限');
    return s;
  }
  function canAccess(user, menu, id) {
    const scope = user?.scopes[menu];
    return scope === 'all' || (scope === 'own' && accounts.ownerOf(menu, id) === user.id);
  }
  function requireOwned(user, menu, id) { if (!canAccess(user, menu, id)) fail(404, '记录不存在'); }
  const canEdit = (user, menu, id) => user.id === 'owner' || accounts.ownerOf(menu, id) === user.id;
  function requireEdit(user, menu, id) {
    requireOwned(user, menu, id);
    if (!canEdit(user, menu, id)) fail(403, '此记录仅可查看');
  }
  function requireOwner(user) { if (user.id !== 'owner') fail(403, '仅超级管理员可修改用户和角色'); }
  function farmValues(input) {
    const settings = input.settings;
    if (!object(settings) || typeof input.enabled !== 'boolean' ||
        typeof settings.double !== 'boolean' || typeof settings.gesture !== 'boolean' ||
        !Number.isInteger(settings.harvestWait) || settings.harvestWait < 1 || settings.harvestWait > 300 ||
        !Number.isInteger(settings.doubleWait) || settings.doubleWait < 1 || settings.doubleWait > 60) fail(400, '农场设置无效');
    return { label: string(input.label, 100, '账号备注', true), enabled: input.enabled,
      password: input.password === undefined ? '' : input.password,
        proxyId: input.proxyId === undefined ? '' : string(input.proxyId, 120, '代理节点'),
      settings: { crop: string(settings.crop, 80, '默认作物'), eveningCrop: string(settings.eveningCrop, 80, '晚间作物'),
        double: settings.double, gesture: settings.gesture,
        harvestWait: settings.harvestWait, doubleWait: settings.doubleWait } };
  }
  const json = (res, status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
  async function mediaExists(c, user) {
    for (const src of mediaUrls(c)) {
      if (src.startsWith('/guides/media/')) { try {
        if (!canAccess(user, 'articles', path.basename(src))) fail(400, '无权使用该上传文件');
        await fs.access(path.join(dataDir, 'media', path.basename(src)));
      } catch { fail(400, '文章引用的上传文件不存在或不可用'); } }
    }
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: http:; media-src 'self' https: http:; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      await ready;
      const u = new URL(req.url, origin), p = u.pathname, method = req.method;
      const requestAdminOrigin = adminOriginFor(req);
      if (p === '/guides/api/connection-check' && method === 'GET') {
        const names = ['user-agent', 'accept', 'accept-language', 'accept-encoding', 'origin', 'referer',
          'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'sec-ch-ua', 'sec-ch-ua-mobile',
          'sec-ch-ua-platform', 'via', 'forwarded', 'x-forwarded-for'];
        const headers = Object.fromEntries(names.filter(name => req.headers[name])
          .map(name => [name, String(req.headers[name]).slice(0, 200)]));
        return json(res, 200, { observedIp: req.headers['x-real-ip'] || req.socket.remoteAddress,
          headers });
      }
      if (!requestAdminOrigin && /^\/guides\/(?:admin(?:\/|\.js|$)|api\/(?:admin|session|password|media)(?:\/|$))/.test(p)) fail(404, '页面不存在');
      const secure = requestAdminOrigin?.startsWith('https:');
      if ((p === '/gallery/' || p === '/resources/') && method === 'GET') {
        res.writeHead(302, { Location: new URL(p, origin).href });
        return res.end();
      }
      if (p === '/guides/api/session' && method === 'POST') {
        if (req.headers.origin !== requestAdminOrigin) fail(403, '来源校验失败');
        const now = Date.now(), ip = throttlePassword(req);
        const b = await body(req, 4096);
        const username = b.username === undefined ? OWNER_NAME : typeof b.username === 'string' ? b.username.trim().toLowerCase() : '';
        const member = username === OWNER_NAME ? null : accounts.findUser(username);
        const expected = username === OWNER_NAME ? credential : member || credential;
        // 改密可能在异步校验期间完成，旧密码校验结果不能再创建新会话。
        const correct = await verifyPassword(b.password, expected);
        const user = username === OWNER_NAME ? (expected === credential && accounts.principal('owner'))
          : (member && accounts.principal(member.id));
        if (!correct || !user || (member && user.revision !== member.revision)) fail(401, '账号或密码错误');
        for (const [k, v] of sessions) if (v.expires <= now) sessions.delete(k);
        if (sessions.size >= 100) fail(429, '登录会话过多');
        const token = crypto.randomBytes(32).toString('hex'), csrf = crypto.randomBytes(24).toString('hex');
        attempts.delete(ip);
        sessions.set(token, { csrf, expires: now + 8 * 3600000, userId: user.id, revision: user.revision, origin: requestAdminOrigin });
        res.setHeader('Set-Cookie', `guides_session=${token}; HttpOnly; SameSite=Strict; Path=/guides/; Max-Age=28800${secure ? '; Secure' : ''}`);
        return json(res, 200, { csrf, user });
      }
      if (p === '/guides/api/session' && method === 'GET') {
        const { csrf, user } = auth(req);
        return json(res, 200, { csrf, user });
      }
      if (p === '/guides/api/session' && method === 'DELETE') { sessions.delete(auth(req, true).token); res.setHeader('Set-Cookie', `guides_session=; HttpOnly; SameSite=Strict; Path=/guides/; Max-Age=0${secure ? '; Secure' : ''}`); return json(res, 200, { ok: true }); }
      if (p === '/guides/api/password' && method === 'POST') {
        auth(req, true);
        const b = await body(req, 4096);
        if (typeof b.currentPassword !== 'string' || b.currentPassword.length > 200 ||
            typeof b.newPassword !== 'string' || b.newPassword.length > 200 || !b.newPassword.trim()) fail(400, '新密码不能为空，也不能超过 200 个字符');
        if (b.newPassword !== b.confirmPassword) fail(400, '两次输入的新密码不一致');
        if (b.newPassword === b.currentPassword) fail(400, '新密码不能与当前密码相同');
        return await exclusive(async () => {
          const { user } = auth(req, true);
          const ip = throttlePassword(req);
          const previous = user.id === 'owner' ? credential : accounts.getUser(user.id);
          if (!await verifyPassword(b.currentPassword, previous)) fail(400, '当前密码不正确');
          const next = await makeCredential(b.newPassword);
          // 只有磁盘替换成功后才切换内存凭据和撤销会话；写入失败保留原密码及登录状态。
          auth(req, true);
          if (user.id === 'owner') { await persistCredential(next); credential = next; }
          else accounts.setPassword(user.id, next);
          for (const [token, active] of sessions) if (active.userId === user.id) sessions.delete(token);
          attempts.delete(ip);
          res.setHeader('Set-Cookie', `guides_session=; HttpOnly; SameSite=Strict; Path=/guides/; Max-Age=0${secure ? '; Secure' : ''}`);
          return json(res, 200, { ok: true });
        });
      }
      const farmPassword = p.match(/^\/guides\/api\/admin\/farm\/([a-f0-9-]{36})\/password$/);
      if (farmPassword && method === 'POST') {
        const { user } = auth(req, true, 'farm');
        requireOwner(user);
        const b = await body(req, 4096);
        if (typeof b.currentPassword !== 'string' || b.currentPassword.length > 200) fail(400, '请再次输入后台密码');
        const ip = throttlePassword(req);
        if (!await verifyPassword(b.currentPassword)) fail(401, '后台密码不正确');
        const passwordValue = accounts.farmPassword(user, farmPassword[1]);
        attempts.delete(ip);
        if (passwordValue === null) fail(404, '账号不存在或尚未设置密码');
        return json(res, 200, { password: passwordValue });
      }
      const access = p.match(/^\/guides\/api\/admin\/(users|roles)(?:\/([a-z0-9-]{1,48}))?$/);
      if (access) {
        const [, menu, id] = access;
        const { user } = auth(req, method !== 'GET', menu);
        if (method === 'GET' && !id) {
          const allData = user.scopes[menu] === 'all';
          if (menu === 'roles') {
            const items = accounts.listRoles().filter(role => allData || role.id === user.roleId);
            if (allData) items.unshift({ id: 'owner', name: '超级管理员', permissions: accounts.principal('owner').scopes, builtIn: true });
            return json(res, 200, { menus: MENUS, items });
          }
          const items = accounts.listUsers().filter(member => allData || member.id === user.id);
          if (allData) items.unshift({ ...accounts.principal('owner'), roleName: '超级管理员', enabled: true });
          return json(res, 200, { items, roles: user.id === 'owner' ? accounts.listRoles() : [] });
        }
        if (!((method === 'POST' && !id) || (method === 'PUT' && id))) fail(405, '不支持此操作');
        requireOwner(user);
        const b = await body(req, 8192);
        if (id && !Number.isSafeInteger(b.revision)) fail(400, '版本无效');
        if (menu === 'roles') {
          const name = string(b.name, 60, '角色名', true);
          if (name === '超级管理员') fail(400, '该角色名已保留');
          if (!object(b.permissions) || !Object.entries(b.permissions).every(([key, scope]) =>
            Object.hasOwn(MENUS, key) && (scope === 'all' || (scope === 'own' && key !== 'sections')))) fail(400, '角色权限无效');
          const saved = accounts.saveRole(id, name, b.permissions, b.revision);
          if (!saved) fail(409, '角色重名或已被其他人修改，请刷新后重试');
          return json(res, id ? 200 : 201, saved);
        }
        const displayName = string(b.displayName, 60, '显示名称', true);
        if (typeof b.roleId !== 'string' || !accounts.getRole(b.roleId) || typeof b.enabled !== 'boolean') fail(400, '用户角色或状态无效');
        const username = id ? undefined : string(b.username, 40, '账号', true).toLowerCase();
        if (!id && !/^[a-z0-9][a-z0-9_.-]{0,39}$/.test(username)) fail(400, '账号格式无效');
        const password = id && !b.password ? null : string(b.password, 200, '密码', true);
        const hashed = password === null ? null : await makeCredential(b.password);
        requireOwner(auth(req, true, 'users').user);
        const saved = accounts.saveUser(id, { username, displayName, roleId: b.roleId, enabled: b.enabled, revision: b.revision }, hashed);
        if (!saved) fail(409, '账号已存在或用户已被其他人修改，请刷新后重试');
        return json(res, id ? 200 : 201, saved);
      }
      if (p === '/guides/api/admin/lottery' && ['GET', 'POST'].includes(method)) {
        const authorize = () => {
          if (auth(req, method === 'POST').user.id !== 'owner') fail(403, '仅超级管理员可操作抽奖');
        };
        authorize();
        const file = path.join(dataDir, 'lottery.json');
        const lottery = require('./lottery.cjs');
        if (method === 'GET') return json(res, 200, await lottery(file));
        const data = await body(req, 6 * 1024 * 1024);
        return json(res, 200, await exclusive(() => { authorize(); return lottery(file, data); }));
      }
      if (p === '/guides/api/admin/farm/proxies' && method === 'GET') {
        auth(req, false, 'farm');
        return json(res, 200, { items: accounts.listProxies(), refreshing: proxyHealth.isRefreshing() });
      }
      if (p === '/guides/api/admin/farm/proxies/refresh' && method === 'POST') {
        const { user } = auth(req, true, 'farm');
        requireOwner(user);
        await body(req, 1024);
        const started = proxyHealth.refresh();
        return json(res, 202, { started, refreshing: true });
      }
      const farmCheck = p.match(/^\/guides\/api\/admin\/farm\/([a-f0-9-]{36})\/check$/);
      if (farmCheck) {
        if (method !== 'POST') fail(405, '不支持此操作');
        const { user } = auth(req, true, 'farm');
        const existing = accounts.farmDetail(user, farmCheck[1]);
        if (!existing) fail(404, '农场账号不存在');
        if (user.id !== 'owner' && existing.ownerId !== user.id) fail(403, '此账号仅可查看');
        if (!existing.enabled || !existing.hasPassword) fail(409, '请先启用账号并配置密码');
        await body(req, 1024);
        return json(res, 202, { queued: farmRunner.checkNow(farmCheck[1]) });
      }
      const farmState = p.match(/^\/guides\/api\/admin\/farm\/([a-f0-9-]{36})\/status$/);
      if (farmState) {
        if (method !== 'PUT') fail(405, '不支持此操作');
        const { user } = auth(req, true, 'farm');
        const existing = accounts.farmDetail(user, farmState[1]);
        if (!existing) fail(404, '农场账号不存在');
        if (user.id !== 'owner' && existing.ownerId !== user.id) fail(403, '此账号仅可查看');
        const b = await body(req, 1024);
        if (typeof b.enabled !== 'boolean' || !Number.isSafeInteger(b.revision)) fail(400, '启用状态或版本无效');
        const saved = accounts.setFarmEnabled(user, farmState[1], b.enabled, b.revision);
        if (!saved) fail(409, '账号配置已被修改，请刷新后重试');
        return json(res, 200, saved);
      }
      const farm = p.match(/^\/guides\/api\/admin\/farm(?:\/([a-f0-9-]{36}))?$/);
      if (farm) {
        const [, id] = farm;
        const { user } = auth(req, method !== 'GET', 'farm');
        if (method === 'GET' && !id) return json(res, 200, { items: accounts.listFarms(user) });
        if (id && !accounts.farmDetail(user, id)) fail(404, '农场账号不存在');
        if (method === 'GET') return json(res, 200, accounts.farmDetail(user, id));
        if (!((method === 'POST' && !id) || (method === 'PUT' && id))) fail(405, '不支持此操作');
        const b = await body(req, 4096);
        const values = farmValues(b);
        if (!accounts.hasProxy(values.proxyId)) fail(400, '所选代理节点不存在');
        if (id) values.revision = b.revision;
        else values.loginName = string(b.loginName, 100, '农场账号', true);
        if (typeof values.password !== 'string' || values.password.length > 256) fail(400, '农场密码格式错误或超过 256 字');
        if (!id && !values.password) fail(400, '请输入农场密码');
        if (id && !Number.isSafeInteger(values.revision)) fail(400, '版本无效');
        const actor = auth(req, true, 'farm').user;
        const existing = id ? accounts.farmDetail(actor, id) : null;
        if (id && !existing) fail(404, '农场账号不存在');
        if (existing && actor.id !== 'owner' && existing.ownerId !== actor.id) fail(403, '此账号仅可查看');
        if (existing && !existing.hasPassword && !values.password) fail(400, '请输入农场密码');
        const saved = accounts.saveFarm(actor, id, values);
        if (!saved) fail(409, '账号已存在或配置已被修改，请刷新后重试');
        return json(res, id ? 200 : 201, saved);
      }
      if (p === '/guides/api/media' && method === 'POST') {
        auth(req, true, 'articles'); const type = req.headers['content-type'];
        if (!TYPES[type]) fail(415, '仅支持 PNG、JPEG、GIF、WebP、MP4、WebM');
        if (uploads >= 2) fail(429, '正在处理其他上传，请稍后再试');
        uploads++;
        try {
          const buf = await body(req, type.startsWith('video/') ? 50 * 1024 * 1024 : 10 * 1024 * 1024, true);
          if (!signature(buf, type)) fail(400, '文件内容与声明类型不符');
          return await exclusive(async () => {
            const { user } = auth(req, true, 'articles');
            const name = `${crypto.randomUUID()}.${TYPES[type]}`;
            await fs.writeFile(path.join(dataDir, 'media', name), buf, { mode: 0o600, flag: 'wx' });
            accounts.claim('articles', name, user.id);
            return json(res, 201, { url: `/guides/media/${name}` });
          });
        } finally { uploads--; }
      }
      if (p === '/guides/api/gallery' && method === 'GET') {
        return json(res, 200, { items: gallery.list(false) });
      }
      if (p === '/guides/api/admin/gallery') {
        const { user } = auth(req, method !== 'GET', 'gallery');
        if (method === 'GET') return json(res, 200, { items: gallery.list(true).filter(row => canAccess(user, 'gallery', row.id))
          .map(row => ({ ...row, editable: canEdit(user, 'gallery', row.id) })) });
        if (method !== 'POST') fail(405, '不支持此操作');
        const title = string(u.searchParams.get('title'), 100, '图片标题', true);
        const mime = req.headers['content-type'];
        if (!imageTypes.has(mime)) fail(415, '仅支持 PNG、JPEG、GIF、WebP');
        if (uploads >= 2) fail(429, '正在处理其他上传，请稍后再试');
        uploads++;
        try {
          const bytes = await body(req, MAX_IMAGE_SIZE, true);
          if (!signature(bytes, mime)) fail(400, '文件内容与声明类型不符');
          return await exclusive(async () => {
            const { user: actor } = auth(req, true, 'gallery');
            const row = await gallery.add({ title, mime, bytes });
            accounts.claim('gallery', row.id, actor.id);
            return json(res, 201, row);
          });
        } finally { uploads--; }
      }
      const photo = p.match(/^\/guides\/api\/admin\/gallery\/([a-f0-9-]{36})$/);
      if (photo && method === 'DELETE') {
        const id = photo[1];
        requireEdit(auth(req, true, 'gallery').user, 'gallery', id);
        const { version } = await body(req, 4096);
        if (!Number.isSafeInteger(version) || version < 1) fail(400, '图片版本无效');
        return await exclusive(async () => {
          const current = gallery.get(id);
          if (!current) fail(404, '图片不存在');
          if (current.version !== version) fail(409, '图片已修改，请刷新后再删除');
          const pathPart = '/guides/gallery-media/' + id;
          const referenced = (await all()).some(article =>
            [article.draft, article.live].some(content => content && JSON.stringify(content).includes(pathPart)));
          requireEdit(auth(req, true, 'gallery').user, 'gallery', id);
          if (referenced) fail(409, '图片正被文章或草稿引用，请先移除引用并更新发布版本');
          const result = await gallery.remove(id, version, accounts);
          if (!result) fail(409, '图片已变化，请刷新后再删除');
          return json(res, 200, result);
        });
      }
      if (photo && method === 'PUT') {
        auth(req, true, 'gallery');
        const values = await body(req, 4096);
        values.title = string(values.title, 100, '图片标题', true);
        if (!Number.isInteger(values.position) || values.position < 0 || values.position > 99999 ||
            typeof values.visible !== 'boolean' || !Number.isSafeInteger(values.version)) fail(400, '图片排序或状态无效');
        const { user } = auth(req, true, 'gallery');
        requireEdit(user, 'gallery', photo[1]);
        if (!gallery.get(photo[1])) fail(404, '图片不存在');
        const updated = gallery.update(photo[1], values);
        if (!updated) fail(409, '图片已在其他页面修改，请刷新后再试');
        return json(res, 200, updated);
      }
      const galleryMedia = p.match(/^\/guides\/gallery-media\/([a-f0-9-]{36})$/);
      if (galleryMedia && (method === 'GET' || method === 'HEAD')) {
        const row = gallery.get(galleryMedia[1]);
        if (!row || (!row.visible && !canAccess(session(req)?.user, 'gallery', row.id))) fail(404, '图片不存在');
        return await gallery.serve(req, res, row, Boolean(row.preview && u.searchParams.get('preview') === '1'));
      }
      if (p === '/guides/api/resources' && method === 'GET') {
        return json(res, 200, { items: resources.list(false) });
      }
      if (p === '/guides/api/home-sections' && method === 'GET') {
        return json(res, 200, { visible: resources.homeSections().items.filter(item => item.visible).map(item => item.id) });
      }
      if (p === '/guides/api/admin/home-sections') {
        const { user } = auth(req, method !== 'GET', 'sections');
        if (method === 'GET') return json(res, 200, { ...resources.homeSections(), editable: user.id === 'owner' });
        if (method !== 'PUT') fail(405, '不支持此操作');
        if (user.id !== 'owner') fail(403, '全站栏目仅超级管理员可修改');
        const { revision, hidden } = await body(req, 4096);
        if (!Number.isSafeInteger(revision) || !Array.isArray(hidden) ||
            hidden.length > Object.keys(HOME_SECTIONS).length || new Set(hidden).size !== hidden.length ||
            !hidden.every(id => typeof id === 'string' && Object.hasOwn(HOME_SECTIONS, id))) fail(400, '栏目设置无效');
        auth(req, true, 'sections');
        const settings = resources.updateHomeSections(revision, hidden);
        if (!settings) fail(409, '栏目已在其他页面修改，请刷新后再试');
        return json(res, 200, settings);
      }
      if (p === '/guides/api/resources/manifest' && method === 'GET') {
        const entries = resources.list(false).map(({ slug, title, description, release }) => ({
          id: slug, title, description, source: release.filename, version: release.version,
          bytes: release.bytes, sha256: release.sha256, url: release.url,
        }));
        return json(res, 200, { resources: entries });
      }
      if (p === '/guides/api/admin/resources') {
        const { user } = auth(req, method !== 'GET', 'resources');
        if (method === 'GET') return json(res, 200, { items: resources.list(true).filter(row => canAccess(user, 'resources', row.slug))
          .map(row => ({ ...row, editable: canEdit(user, 'resources', row.slug) })) });
        if (method !== 'POST') fail(405, '不支持此操作');
        const slug = string(u.searchParams.get('slug'), 63, '脚本标识', true);
        if (!RESOURCE_SLUG.test(slug)) fail(400, '脚本标识仅支持小写字母、数字和连字符');
        const title = string(u.searchParams.get('title'), 100, '资源标题', true);
        const description = string(u.searchParams.get('description'), 500, '资源介绍', true);
        const filename = string(u.searchParams.get('filename'), 200, '文件名', true);
        const note = string(u.searchParams.get('note'), 1000, '版本更新记录', true);
        if (!/^[^/\\]+\.user\.js$/i.test(filename)) fail(400, '请选择 .user.js 文件');
        if (uploads >= 2) fail(429, '正在处理其他上传，请稍后再试');
        uploads++;
        try {
          const bytes = await body(req, MAX_SCRIPT_SIZE, true);
          if (!scriptVersion(bytes)) fail(400, '脚本必须是 UTF-8 并包含有效的 UserScript @version');
          return await exclusive(async () => {
            const { user: actor } = auth(req, true, 'resources');
            const existing = resources.get(slug);
            if (existing) requireEdit(actor, 'resources', slug);
            const result = await resources.upload({ slug, title, description, filename, note, bytes });
            if (!result) fail(409, '请先把脚本里的 @version 提高到当前版本以上');
            if (!existing) accounts.claim('resources', slug, actor.id);
            return json(res, 201, result);
          });
        } finally { uploads--; }
      }
      const resource = p.match(/^\/guides\/api\/admin\/resources\/([a-z0-9][a-z0-9-]{0,62})$/);
      if (resource && method === 'PUT') {
        auth(req, true, 'resources');
        const values = await body(req, 8192);
        values.title = string(values.title, 100, '资源标题', true);
        values.description = string(values.description, 500, '资源介绍', true);
        if (!Number.isInteger(values.position) || values.position < 0 || values.position > 99999 ||
            typeof values.visible !== 'boolean' || !Number.isSafeInteger(values.revision)) fail(400, '资源排序或状态无效');
        const { user } = auth(req, true, 'resources');
        requireEdit(user, 'resources', resource[1]);
        if (!resources.get(resource[1])) fail(404, '资源不存在');
        const updated = resources.update(resource[1], values);
        if (!updated) fail(409, '资源已在其他页面修改，请刷新后再试');
        return json(res, 200, updated);
      }
      const resourceFile = p.match(/^\/guides\/resource-files\/([a-z0-9][a-z0-9-]{0,62})\/([0-9.]{1,48})\.user\.js$/);
      if (resourceFile && (method === 'GET' || method === 'HEAD')) {
        if (await resources.serve(req, res, resourceFile[1], resourceFile[2], canAccess(session(req)?.user, 'resources', resourceFile[1]))) return;
        fail(404, '脚本不存在或已下架');
      }
      const isAdmin = p.startsWith('/guides/api/admin/articles');
      if (p === '/guides/api/articles' && method === 'GET') {
        const q = (u.searchParams.get('q') || '').toLowerCase(), category = u.searchParams.get('category');
        const items = (await all()).filter(a => a.live).map(a => ({ id: a.id, ...a.live })).filter(a => (!category || a.category === category) && [a.title, a.summary, ...a.tags].join(' ').toLowerCase().includes(q)).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
        const page = Math.max(1, Math.min(10000, Math.floor(Number(u.searchParams.get('page'))) || 1));
        return json(res, 200, { categories: CATEGORIES, total: items.length, page, items: items.slice((page - 1) * 12, page * 12).map(({ blocks, ...a }) => a) });
      }
      if (p === '/guides/api/admin/articles' && method === 'GET') {
        const { user } = auth(req, false, 'articles');
        const items = (await all()).filter(a => canAccess(user, 'articles', a.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map(a => ({ ...a, editable: canEdit(user, 'articles', a.id) }));
        return json(res, 200, { categories: CATEGORIES, items });
      }
      if (p === '/guides/api/admin/articles' && method === 'POST') {
        auth(req, true, 'articles'); const c = content(await body(req));
        return await exclusive(async () => {
          const { user } = auth(req, true, 'articles');
          await mediaExists(c, user);
          const now = new Date().toISOString();
          const a = { id: crypto.randomUUID(), version: 1, status: 'draft', draft: c, live: null, createdAt: now, updatedAt: now, history: [{ action: 'create', at: now }] };
          await save(a);
          accounts.claim('articles', a.id, user.id);
          return json(res, 201, a);
        });
      }
      const match = p.match(/^\/guides\/api\/(admin\/)?articles\/([a-f0-9-]+)(?:\/(publish|unpublish))?$/);
      if (match) {
        const [, admin, id, action] = match;
        if (!admin && method === 'GET' && !action) { const a = await load(id); if (!a.live) fail(404, '文章不存在或已下架'); return json(res, 200, { id, ...a.live }); }
        if (admin) {
          const { user } = auth(req, method !== 'GET', 'articles');
          requireOwned(user, 'articles', id);
          if (method === 'GET' && !action) return json(res, 200, { ...await load(id), editable: canEdit(user, 'articles', id) });
          const b = await body(req);
          return await exclusive(async () => {
            const { user: actor } = auth(req, true, 'articles');
            requireEdit(actor, 'articles', id);
            const a = await load(id);
            if (a.version !== b.version) fail(409, '文章已在其他页面修改，请重新打开后编辑');
            if (method === 'DELETE' && !action) { if (a.live) fail(409, '请先下架再删除'); await fs.unlink(articlePath(id)); return json(res, 200, { ok: true }); }
            if (method === 'PUT' && !action) {
              a.draft = content(b); await mediaExists(a.draft, actor); a.status = 'draft';
            } else if (method === 'POST' && action) {
              // live 与 draft 分离：保存修改不影响当前公开版本，点击发布才切换访客可见内容。
              if (action === 'publish') { if (a.status !== 'draft' || !a.draft.summary || !hasBody(a.draft)) fail(409, '请先保存包含摘要和正文的草稿'); await mediaExists(a.draft, actor); a.live = { ...a.draft, publishedAt: a.live?.publishedAt || new Date().toISOString(), updatedAt: new Date().toISOString() }; a.status = 'published'; }
              if (action === 'unpublish') { if (!a.live) fail(409, '文章尚未发布'); a.live = null; a.status = 'draft'; }
            } else fail(405, '不支持此操作');
            a.version++; a.updatedAt = new Date().toISOString(); a.history = [...a.history, { action: action || 'save', at: a.updatedAt }].slice(-100);
            await save(a); return json(res, 200, a);
          });
        }
      }
      const media = p.match(/^\/guides\/media\/([a-f0-9-]+\.(png|jpg|gif|webp|mp4|webm))$/);
      if (media && ['GET', 'HEAD'].includes(method)) {
        // 草稿素材不向访客公开；下架后立即撤销访问，避免浏览器长期缓存草稿媒体。
        if (!canAccess(session(req)?.user, 'articles', media[1])) { const visible = (await all()).some(a => a.live && mediaUrls(a.live).includes(p)); if (!visible) fail(404, '资源不存在'); }
        const file = path.join(dataDir, 'media', media[1]); let stat; try { stat = await fs.stat(file); } catch { fail(404, '资源不存在'); }
        const type = Object.keys(TYPES).find(k => TYPES[k] === media[2]);
        let start = 0, end = stat.size - 1, status = 200;
        if (req.headers.range) {
          const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
          if (!r || (!r[1] && !r[2])) fail(416, '无效范围');
          start = r[1] ? Number(r[1]) : Math.max(0, stat.size - Number(r[2])); end = r[1] && r[2] ? Math.min(Number(r[2]), end) : end;
          if (start > end || start >= stat.size) { res.setHeader('Content-Range', `bytes */${stat.size}`); fail(416, '无效范围'); }
          status = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        }
        res.writeHead(status, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' });
        if (method === 'HEAD') return res.end();
        const stream = createReadStream(file, { start, end }); stream.on('error', () => res.destroy()); res.on('close', () => stream.destroy()); return stream.pipe(res);
      }
      if (isAdmin) auth(req);
      const staticFiles = { '/guides/admin/lottery.js': 'lottery.js', '/guides/admin/exceljs.js': 'vendor/exceljs.min.js', '/guides/farm-timing.js': 'farm-timing.js', '/guides/': 'index.html', '/guides/admin/': 'admin.html', '/guides/common.js': 'common.js', '/guides/reader.js': 'reader.js', '/guides/admin.js': 'admin.js', '/guides/style.css': 'style.css', '/guides/admin.css': 'admin.css', '/guides/vendor/quill.js': 'vendor/quill.js', '/guides/vendor/quill.core.css': 'vendor/quill.core.css' };
      if (['/guides', '/guides/admin', '/blog', '/blog/'].includes(p)) { res.writeHead(302, { Location: p.includes('admin') ? '/guides/admin/' : '/guides/' }); return res.end(); }
      if (staticFiles[p] && ['GET', 'HEAD'].includes(method)) { const name = staticFiles[p]; const buf = await fs.readFile(path.join(__dirname, 'public', name)); res.writeHead(200, { 'Content-Type': name.endsWith('.js') ? 'text/javascript; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); return res.end(method === 'HEAD' ? undefined : buf); }
      fail(404, '页面不存在');
    } catch (e) { if (res.headersSent) return res.destroy(); if (!e.status) console.error('攻略服务错误：', e.message); json(res, e.status || 500, { error: e.status ? e.message : '服务暂时不可用，请稍后重试' }); }
  });
  server.requestTimeout = 120000;
  server.once('close', () => { farmRunner.stop(); void ready.finally(async () => {
    await proxyHealth.stop(); gallery.close(); resources.close(); accounts.close();
  }).catch(() => {}); });
  return server;
}
module.exports = { createApp };
if (require.main === module) { const server = createApp(); const port = Number(process.env.PORT || 8084); server.listen(port, '127.0.0.1', () => console.log(`攻略服务：http://127.0.0.1:${port}/guides/`)); }
