'use strict';
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const RESOURCE_SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const RELEASE_VERSION = /^[0-9]+(?:\.[0-9]+){0,7}$/;
const MAX_SCRIPT_SIZE = 10 * 1024 * 1024;
const HOME_SECTIONS = Object.freeze({
  games: '游戏大厅',
  guides: '攻略',
  resources: '资源区',
  gallery: '图库',
});

function scriptVersion(bytes) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return null; }
  const metadata = text.match(/^\s*\/\/\s*==UserScript==[^\S\n]*\r?\n([\s\S]*?)^\/\/\s*==\/UserScript==/m)?.[1];
  const version = metadata?.match(/^\/\/\s*@version\s+([0-9.]+)[^\S\n]*$/m)?.[1];
  return version && version.length <= 48 && RELEASE_VERSION.test(version) ? version : null;
}

function newerVersion(candidate, previous) {
  const next = candidate.split('.').map(BigInt);
  const old = previous.split('.').map(BigInt);
  for (let index = 0; index < Math.max(next.length, old.length); index++) {
    const difference = (next[index] ?? 0n) - (old[index] ?? 0n);
    if (difference !== 0n) return difference > 0n;
  }
  return false;
}

function createResources(dataDir) {
  const directory = path.join(dataDir, 'resource-files');
  let db;
  async function initialize() {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    db = new DatabaseSync(path.join(dataDir, 'resources.sqlite'));
    db.exec(`PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS resources (
        slug TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
        position INTEGER NOT NULL, visible INTEGER NOT NULL, revision INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS releases (
        slug TEXT NOT NULL REFERENCES resources(slug), version TEXT NOT NULL,
        filename TEXT NOT NULL, note TEXT NOT NULL, bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL, PRIMARY KEY (slug, version)
      );
      CREATE TABLE IF NOT EXISTS home_section_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, hidden TEXT NOT NULL
      );
      INSERT OR IGNORE INTO home_section_settings VALUES (1, 1, '[]');`);
  }
  const get = slug => db.prepare('SELECT * FROM resources WHERE slug = ?').get(slug);
  const file = (slug, version) => path.join(directory, slug, `${version}.user.js`);
  function manifest(row) {
    const releases = db.prepare('SELECT * FROM releases WHERE slug = ? ORDER BY rowid DESC').all(row.slug)
      .map(({ slug, ...record }) => ({ ...record, url: `/guides/resource-files/${slug}/${record.version}.user.js` }));
    return { ...row, visible: Boolean(row.visible), release: releases[0], history: releases };
  }
  function list(admin) {
    return db.prepare('SELECT * FROM resources WHERE visible = 1 OR ? = 1 ORDER BY position, rowid')
      .all(Number(admin)).map(manifest);
  }
  function transaction(write) {
    db.exec('BEGIN IMMEDIATE');
    try { write(); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  async function upload({ slug, title, description, filename, note, bytes, position = 100, visible = false }) {
    const version = scriptVersion(bytes);
    if (!RESOURCE_SLUG.test(slug) || !version || bytes.length > MAX_SCRIPT_SIZE) throw new Error('脚本标识、版本或大小无效');
    const previous = db.prepare('SELECT version FROM releases WHERE slug = ? ORDER BY rowid DESC LIMIT 1').get(slug);
    if (previous && !newerVersion(version, previous.version)) return null;
    await fs.mkdir(path.join(directory, slug), { recursive: true, mode: 0o700 });
    const name = file(slug, version);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const handle = await fs.open(name, 'wx', 0o600);
    try {
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      transaction(() => {
        db.prepare(`INSERT INTO resources VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT(slug) DO UPDATE SET
          revision = revision + 1, visible = CASE WHEN excluded.visible = 1 THEN 1 ELSE resources.visible END`)
          .run(slug, title, description, position, Number(visible));
        db.prepare('INSERT INTO releases VALUES (?, ?, ?, ?, ?, ?)')
          .run(slug, version, filename, note, bytes.length, sha256);
      });
    } catch (error) {
      await fs.unlink(name).catch(() => {});
      throw error;
    }
    return manifest(get(slug));
  }
  function update(slug, values) {
    const result = db.prepare('UPDATE resources SET title = ?, description = ?, position = ?, visible = ?, revision = revision + 1 WHERE slug = ? AND revision = ?')
      .run(values.title, values.description, values.position, Number(values.visible), slug, values.revision);
    return result.changes ? manifest(get(slug)) : null;
  }
  async function serve(req, res, slug, version, admin) {
    const row = get(slug);
    if (!row || (!row.visible && !admin)) return false;
    const release = db.prepare('SELECT bytes FROM releases WHERE slug = ? AND version = ?').get(slug, version);
    if (!release) return false;
    const name = file(slug, version);
    const stream = await fs.open(name, 'r');
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': release.bytes, 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') { await stream.close(); res.end(); return true; }
    const reader = stream.createReadStream();
    reader.on('error', () => res.destroy());
    res.on('close', () => reader.destroy());
    reader.pipe(res);
    return true;
  }
  function homeSections() {
    const { revision, hidden } = db.prepare('SELECT revision, hidden FROM home_section_settings WHERE id = 1').get();
    const excluded = new Set(JSON.parse(hidden));
    return { revision, items: Object.entries(HOME_SECTIONS)
      .map(([id, title]) => ({ id, title, visible: !excluded.has(id) })) };
  }
  function updateHomeSections(revision, hidden) {
    const changes = db.prepare('UPDATE home_section_settings SET hidden = ?, revision = revision + 1 WHERE id = 1 AND revision = ?')
      .run(JSON.stringify(hidden), revision).changes;
    return changes ? homeSections() : null;
  }
  return { initialize, close: () => db?.close(), get, list, upload, update, serve, homeSections, updateHomeSections,
    versions: slug => db.prepare('SELECT version FROM releases WHERE slug = ?').all(slug).map(row => row.version) };
}

module.exports = { createResources, scriptVersion, RESOURCE_SLUG, MAX_SCRIPT_SIZE, HOME_SECTIONS };
