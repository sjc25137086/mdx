'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { farmEveningTime } = require('./public/farm-timing.js');
function timedSettings(settings, level) {
  return { ...settings, eveningTime: farmEveningTime(settings.crop, level) };
}
const { randomUUID, randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');

const OWNER_NAME = (process.env.GUIDES_OWNER_NAME || 'admin').trim().toLowerCase();
if (!/^[a-z0-9][a-z0-9_.-]{0,39}$/.test(OWNER_NAME)) throw new Error('GUIDES_OWNER_NAME 格式无效');
const MENUS = Object.freeze({ articles: '文章管理', gallery: '图片管理', resources: '脚本资源',
  sections: '栏目管理', farm: '农场托管', users: '用户管理', roles: '角色管理' });
const owner = Object.freeze({ id: 'owner', username: OWNER_NAME, displayName: '超级管理员',
  scopes: Object.freeze(Object.fromEntries(Object.keys(MENUS).map(menu => [menu, 'all']))) });
const toRole = row => ({ id: row.id, name: row.name, permissions: JSON.parse(row.permissions), revision: row.revision });
const toUser = row => ({ id: row.id, username: row.username, displayName: row.display_name,
  roleId: row.role_id, roleName: row.role_name, enabled: Boolean(row.enabled), revision: row.revision });
function beijingDateKey(at = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric',
    month: '2-digit', day: '2-digit' }).formatToParts(new Date(at));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function createAccounts(dataDir) {
  const keyPath = path.join(dataDir, 'farm-secret.key');
  let secretKey;
  let db;
  function initialize() {
    db = new DatabaseSync(path.join(dataDir, 'accounts.sqlite'));
    db.exec(`PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS roles (
        id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, permissions TEXT NOT NULL, revision INTEGER NOT NULL
      );
      INSERT OR IGNORE INTO roles VALUES ('farm-user', '农场用户', '{"farm":"own"}', 1);
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL, role_id TEXT NOT NULL REFERENCES roles(id),
        enabled INTEGER NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, revision INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS farm_accounts (
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, login_name TEXT NOT NULL, label TEXT NOT NULL, enabled INTEGER NOT NULL,
        settings TEXT NOT NULL, revision INTEGER NOT NULL, UNIQUE (owner_id, login_name)
      );
      CREATE TABLE IF NOT EXISTS farm_logs (
        id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES farm_accounts(id),
        at TEXT NOT NULL, message TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS farm_daily_stats (
        account_id TEXT NOT NULL REFERENCES farm_accounts(id), day TEXT NOT NULL,
        harvest_count INTEGER NOT NULL DEFAULT 0, harvest_income INTEGER NOT NULL DEFAULT 0,
        seed_expenses INTEGER NOT NULL DEFAULT 0, double_expenses INTEGER NOT NULL DEFAULT 0,
        estimated INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (account_id, day)
      );
      CREATE TABLE IF NOT EXISTS farm_proxies (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL,
        credentials_secret TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS content_owners (
        menu TEXT NOT NULL, resource_id TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id),
        PRIMARY KEY (menu, resource_id)
      );`);
    if (!db.prepare('PRAGMA table_info(farm_accounts)').all().some(column => column.name === 'password_secret')) {
      db.exec('ALTER TABLE farm_accounts ADD COLUMN password_secret TEXT');
    }
    if (!db.prepare('PRAGMA table_info(farm_accounts)').all().some(column => column.name === 'run_status')) {
      db.exec("ALTER TABLE farm_accounts ADD COLUMN run_status TEXT NOT NULL DEFAULT '等待运行'");
    }
    if (!db.prepare('PRAGMA table_info(farm_accounts)').all().some(column => column.name === 'land_level')) {
      db.exec('ALTER TABLE farm_accounts ADD COLUMN land_level INTEGER NOT NULL DEFAULT 1');
    }
    if (!db.prepare('PRAGMA table_info(farm_accounts)').all().some(column => column.name === 'proxy_id')) {
      db.exec('ALTER TABLE farm_accounts ADD COLUMN proxy_id TEXT');
    }
    const proxyColumns = db.prepare('PRAGMA table_info(farm_proxies)').all().map(column => column.name);
    if (!proxyColumns.includes('health_status')) db.exec("ALTER TABLE farm_proxies ADD COLUMN health_status TEXT NOT NULL DEFAULT '未检测'");
    if (!proxyColumns.includes('health_checked_at')) db.exec('ALTER TABLE farm_proxies ADD COLUMN health_checked_at TEXT');
    if (!proxyColumns.includes('health_latency_ms')) db.exec('ALTER TABLE farm_proxies ADD COLUMN health_latency_ms INTEGER');
    if (!proxyColumns.includes('health_message')) db.exec('ALTER TABLE farm_proxies ADD COLUMN health_message TEXT');
    db.exec("UPDATE farm_proxies SET health_status = '未检测' WHERE health_status = '检测中'");
    try { fs.writeFileSync(keyPath, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    secretKey = fs.readFileSync(keyPath);
    if (secretKey.length !== 32) throw new Error('农场密码密钥无效');
  }
  function encryptPassword(password) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', secretKey, nonce);
    const encrypted = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64');
  }
  function decryptSecret(encoded) {
    const bytes = Buffer.from(encoded, 'base64');
    const cipher = createDecipheriv('aes-256-gcm', secretKey, bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
  }
  const hasProxy = id => !id || Boolean(db.prepare('SELECT 1 FROM farm_proxies WHERE id = ?').get(id));
  function farmConnectionKey(id) {
    const row = db.prepare(`SELECT f.revision, f.password_secret, f.proxy_id, p.credentials_secret AS proxy_secret
      FROM farm_accounts f LEFT JOIN farm_proxies p ON p.id = f.proxy_id
      WHERE f.id = ?`).get(id);
    return row ? JSON.stringify([row.revision, row.password_secret, row.proxy_id || '', row.proxy_secret || '']) : null;
  }
  function listProxies() {
    return db.prepare(`SELECT p.id, p.label, p.host, p.port, p.health_status, p.health_checked_at,
      p.health_latency_ms, p.health_message, COUNT(f.id) AS account_count
      FROM farm_proxies p LEFT JOIN farm_accounts f ON f.proxy_id = p.id
      GROUP BY p.id ORDER BY p.label, p.host, p.port`).all()
      .map(row => ({ id: row.id, label: row.label, host: row.host, port: row.port, accountCount: row.account_count,
        status: row.health_status, checkedAt: row.health_checked_at, latencyMs: row.health_latency_ms,
        message: row.health_message }));
  }
  function proxyConnections() {
    return db.prepare('SELECT id, host, port, credentials_secret FROM farm_proxies ORDER BY label, host, port').all()
      .map(row => ({ id: row.id, host: row.host, port: row.port,
        ...JSON.parse(decryptSecret(row.credentials_secret)) }));
  }
  const markProxiesChecking = () => db.prepare("UPDATE farm_proxies SET health_status = '检测中'").run();
  const recordProxyHealth = (id, status, latencyMs, message) => db.prepare(`UPDATE farm_proxies
    SET health_status = ?, health_checked_at = ?, health_latency_ms = ?, health_message = ? WHERE id = ?`)
    .run(status, new Date().toISOString(), latencyMs, message.slice(0, 120), id);
  function upsertProxy({ id, label, host, port, username, password }) {
    if (!/^[a-zA-Z0-9_.:-]{1,120}$/.test(id) || typeof label !== 'string' || !label.trim() || label.length > 100 ||
        typeof host !== 'string' || !/^[a-zA-Z0-9.-]{1,253}$/.test(host) ||
        !Number.isInteger(port) || port < 1 || port > 65535 ||
        typeof username !== 'string' || !username || typeof password !== 'string' || !password) {
      throw new Error('代理节点格式无效');
    }
    db.prepare(`INSERT INTO farm_proxies (id, label, host, port, credentials_secret) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET label=excluded.label, host=excluded.host, port=excluded.port,
        credentials_secret=excluded.credentials_secret, health_status='未检测', health_checked_at=NULL,
        health_latency_ms=NULL, health_message=NULL`)
      .run(id, label, host, port, encryptPassword(JSON.stringify({ username, password })));
  }
  function runnableFarms(includeDisabled = false) {
    return db.prepare(`SELECT f.id, f.login_name, f.password_secret, f.settings, f.land_level, f.revision, f.proxy_id,
      p.host AS proxy_host, p.port AS proxy_port, p.credentials_secret AS proxy_secret
      FROM farm_accounts f LEFT JOIN farm_proxies p ON p.id = f.proxy_id
      WHERE (f.enabled = 1 OR ? = 1) AND f.password_secret IS NOT NULL`).all(Number(includeDisabled))
      .map(row => {
        return { id: row.id, loginName: row.login_name, revision: row.revision, passwordSecret: row.password_secret,
          password: decryptSecret(row.password_secret), proxyId: row.proxy_id, proxySecret: row.proxy_secret,
          proxy: row.proxy_id && row.proxy_secret ? { host: row.proxy_host, port: row.proxy_port,
            ...JSON.parse(decryptSecret(row.proxy_secret)) } : null,
          settings: timedSettings(JSON.parse(row.settings), row.land_level) };
      });
  }
  function recordFarmRun(id, status, message) {
    const result = db.prepare('UPDATE farm_accounts SET run_status = ? WHERE id = ? AND enabled = 1').run(status, id);
    if (result.changes && message) db.prepare('INSERT INTO farm_logs (account_id, at, message) VALUES (?, ?, ?)')
      .run(id, new Date().toISOString(), message.slice(0, 500));
  }
  function updateFarmLandLevel(id, level) {
    const value = Math.min(9, Math.max(1, Number(level) || 1));
    const row = db.prepare('SELECT settings FROM farm_accounts WHERE id = ? AND land_level <> ?').get(id, value);
    if (row) db.prepare('UPDATE farm_accounts SET land_level = ?, settings = ? WHERE id = ? AND settings = ?')
      .run(value, JSON.stringify(timedSettings(JSON.parse(row.settings), value)), id, row.settings);
  }
  const dailyView = row => row ? ({ day: row.day, harvestCount: row.harvest_count,
    harvestIncome: row.harvest_income, seedExpenses: row.seed_expenses, doubleExpenses: row.double_expenses,
    netProfit: row.harvest_income - row.seed_expenses - row.double_expenses, estimated: Boolean(row.estimated) }) : null;
  const todayStats = id => dailyView(db.prepare('SELECT * FROM farm_daily_stats WHERE account_id = ? AND day = ?')
    .get(id, beijingDateKey()));
  function recordFarmEconomy(id, values, at = Date.now()) {
    const count = Number(values.harvestCount || 0);
    const income = Number(values.harvestIncome || 0);
    const seeds = Number(values.seedExpenses || 0);
    const double = Number(values.doubleExpenses || 0);
    if (![count, income, seeds, double].every(Number.isSafeInteger) ||
        [count, income, seeds, double].some(value => value < 0)) throw new Error('农场收益数据无效');
    if (count + income + seeds + double === 0) return;
    db.prepare(`INSERT INTO farm_daily_stats
      (account_id, day, harvest_count, harvest_income, seed_expenses, double_expenses, estimated)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, day) DO UPDATE SET
        harvest_count = harvest_count + excluded.harvest_count,
        harvest_income = harvest_income + excluded.harvest_income,
        seed_expenses = seed_expenses + excluded.seed_expenses,
        double_expenses = double_expenses + excluded.double_expenses,
        estimated = MAX(estimated, excluded.estimated)`)
      .run(id, beijingDateKey(at), count, income, seeds, double, Number(Boolean(values.estimated)));
  }
  function transaction(write) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = write(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const listRoles = () => db.prepare('SELECT * FROM roles ORDER BY name').all().map(toRole);
  const getRole = id => db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
  function saveRole(id, name, permissions, revision) {
    const conflict = db.prepare('SELECT id FROM roles WHERE name = ?').get(name);
    if (conflict && conflict.id !== id) return null;
    if (id) {
      const result = db.prepare('UPDATE roles SET name = ?, permissions = ?, revision = revision + 1 WHERE id = ? AND revision = ?')
        .run(name, JSON.stringify(permissions), id, revision);
      return result.changes ? toRole(getRole(id)) : null;
    }
    const created = randomUUID();
    db.prepare('INSERT INTO roles VALUES (?, ?, ?, 1)').run(created, name, JSON.stringify(permissions));
    return toRole(getRole(created));
  }
  const userSelect = 'SELECT u.*, r.name AS role_name, r.permissions FROM users u JOIN roles r ON r.id = u.role_id';
  const getUser = id => db.prepare(userSelect + ' WHERE u.id = ?').get(id);
  const findUser = username => db.prepare(userSelect + ' WHERE u.username = ?').get(username);
  const listUsers = () => db.prepare(userSelect + ' ORDER BY u.username').all().map(toUser);
  function principal(id) {
    if (id === owner.id) return owner;
    const row = getUser(id);
    return row?.enabled ? { ...toUser(row), scopes: JSON.parse(row.permissions) } : null;
  }
  function saveUser(id, values, credential) {
    if (!id) {
      if (values.username === OWNER_NAME || findUser(values.username)) return null;
      const created = randomUUID();
      db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, 1)')
        .run(created, values.username, values.displayName, values.roleId, Number(values.enabled), credential.salt, credential.hash);
      return toUser(getUser(created));
    }
    const result = db.prepare(`UPDATE users SET display_name = ?, role_id = ?, enabled = ?,
      salt = COALESCE(?, salt), hash = COALESCE(?, hash), revision = revision + 1 WHERE id = ? AND revision = ?`)
      .run(values.displayName, values.roleId, Number(values.enabled), credential?.salt ?? null, credential?.hash ?? null, id, values.revision);
    return result.changes ? toUser(getUser(id)) : null;
  }
  const setPassword = (id, credential) => db.prepare('UPDATE users SET salt = ?, hash = ?, revision = revision + 1 WHERE id = ?')
    .run(credential.salt, credential.hash, id);

  const farmSelect = `SELECT f.*, COALESCE(u.display_name, ?) AS owner_name FROM farm_accounts f
    LEFT JOIN users u ON u.id = f.owner_id WHERE (f.owner_id = ? OR ? = 1)`;
  const canViewAll = user => Number(user.scopes.farm === 'all');
  const ownerOf = (menu, id) => db.prepare('SELECT owner_id FROM content_owners WHERE menu = ? AND resource_id = ?')
    .get(menu, id)?.owner_id || owner.id;
  function releasePhoto(id) {
    db.prepare("DELETE FROM content_owners WHERE menu = 'gallery' AND resource_id = ?").run(id);
  }
  function claim(menu, id, userId) {
    if (userId !== owner.id) db.prepare('INSERT INTO content_owners VALUES (?, ?, ?)').run(menu, id, userId);
  }
  const scopedFarm = (user, id) => db.prepare(farmSelect + ' AND f.id = ?')
    .get(owner.displayName, user.id, canViewAll(user), id);
  const farmView = row => ({ id: row.id, ownerId: row.owner_id, ownerName: row.owner_name, loginName: row.login_name,
    label: row.label, enabled: Boolean(row.enabled), settings: timedSettings(JSON.parse(row.settings), row.land_level), revision: row.revision,
    hasPassword: Boolean(row.password_secret), status: row.run_status, landLevel: Math.max(1, Number(row.land_level) || 1), proxyId: row.proxy_id || '',
    today: todayStats(row.id) });
  const listFarms = user => db.prepare(farmSelect + ' ORDER BY f.label, f.rowid')
    .all(owner.displayName, user.id, canViewAll(user)).map(farmView);
  function farmDetail(user, id) {
    const row = scopedFarm(user, id);
    if (!row) return null;
    const logs = db.prepare('SELECT at, message FROM farm_logs WHERE account_id = ? ORDER BY id DESC LIMIT 100').all(id);
    const daily = db.prepare('SELECT * FROM farm_daily_stats WHERE account_id = ? ORDER BY day DESC LIMIT 14')
      .all(id).map(dailyView);
    return { ...farmView(row), logs, daily };
  }
  function farmPassword(user, id) {
    if (user.id !== owner.id) return null;
    const row = db.prepare('SELECT password_secret FROM farm_accounts WHERE id = ?').get(id);
    if (!row?.password_secret) return null;
    return decryptSecret(row.password_secret);
  }
  function saveFarm(user, id, values) {
    return transaction(() => {
      const ref = id || randomUUID();
      if (id) {
        const existing = scopedFarm(user, id);
        if (!existing) return null;
        const result = db.prepare('UPDATE farm_accounts SET label = ?, enabled = ?, settings = ?, proxy_id = ?, password_secret = COALESCE(?, password_secret), revision = revision + 1 WHERE id = ? AND revision = ?')
          .run(values.label, Number(values.enabled), JSON.stringify(timedSettings(values.settings, existing.land_level)), values.proxyId || null, values.password ? encryptPassword(values.password) : null, id, values.revision);
        if (!result.changes) return null;
      } else {
        const result = db.prepare('INSERT OR IGNORE INTO farm_accounts (id, owner_id, login_name, label, enabled, settings, revision, password_secret, proxy_id) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
          .run(ref, user.id, values.loginName, values.label, Number(values.enabled), JSON.stringify(timedSettings(values.settings, 1)), encryptPassword(values.password), values.proxyId || null);
        if (!result.changes) return null;
      }
      db.prepare('INSERT INTO farm_logs (account_id, at, message) VALUES (?, ?, ?)')
        .run(ref, new Date().toISOString(), id ? '保存了农场配置' : '新增了农场账号');
      return farmDetail(user, ref);
    });
  }
  function setFarmEnabled(user, id, enabled, revision) {
    return transaction(() => {
      if (!scopedFarm(user, id)) return null;
      const status = enabled ? '等待运行' : '已暂停';
      const result = db.prepare(`UPDATE farm_accounts SET enabled = ?, run_status = ?, revision = revision + 1
        WHERE id = ? AND revision = ?`).run(Number(enabled), status, id, revision);
      if (!result.changes) return null;
      db.prepare('INSERT INTO farm_logs (account_id, at, message) VALUES (?, ?, ?)')
        .run(id, new Date().toISOString(), enabled ? '启用了农场托管' : '暂停了农场托管');
      return farmDetail(user, id);
    });
  }
  return { initialize, close: () => db?.close(), listRoles, getRole, saveRole, getUser, findUser, listUsers,
    saveUser, principal, setPassword, listFarms, farmDetail, farmPassword, saveFarm, setFarmEnabled, runnableFarms, recordFarmRun,
    recordFarmEconomy, updateFarmLandLevel,
    listProxies, hasProxy, upsertProxy, proxyConnections, markProxiesChecking, recordProxyHealth,
    farmConnectionKey, ownerOf, claim, releasePhoto };
}

module.exports = { createAccounts, OWNER_NAME, MENUS, beijingDateKey };
