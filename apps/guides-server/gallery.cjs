'use strict';
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

function createGallery(dataDir) {
  const directory = path.join(dataDir, 'gallery-files');
  let db;
  async function initialize() {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    db = new DatabaseSync(path.join(dataDir, 'gallery.sqlite'));
    db.exec(`PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS pending_removals (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS photos (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, mime TEXT NOT NULL,
        size INTEGER NOT NULL, position INTEGER NOT NULL, visible INTEGER NOT NULL,
        preview INTEGER NOT NULL, version INTEGER NOT NULL
      );`);
  }
  const get = id => db.prepare('SELECT * FROM photos WHERE id = ?').get(id);
  const file = (id, preview) => path.join(directory, preview ? `${id}.jpg` : id);
  function view(row) {
    const url = `/guides/gallery-media/${row.id}`;
    return { id: row.id, title: row.title, position: row.position, visible: Boolean(row.visible),
      version: row.version, url, preview: row.preview ? `${url}?preview=1` : url };
  }
  function list(admin) {
    return db.prepare('SELECT * FROM photos WHERE visible = 1 OR ? = 1 ORDER BY position, rowid')
      .all(Number(admin)).map(view);
  }
  async function add({ title, mime, bytes, preview, id = randomUUID(), position = 100 }) {
    if (db.prepare('SELECT 1 FROM pending_removals WHERE id = ?').get(id)) throw new Error('Image cleanup pending');
    const created = [];
    try {
      for (const [data, name] of [[bytes, file(id, false)], [preview, file(id, true)]]) {
        if (!data) continue;
        const handle = await fs.open(name, 'wx', 0o600);
        created.push(name);
        try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
      }
      db.prepare('INSERT INTO photos VALUES (?, ?, ?, ?, ?, 1, ?, 1)')
        .run(id, title, mime, bytes.length, position, Number(Boolean(preview)));
      return view(get(id));
    } catch (error) {
      await Promise.allSettled(created.map(name => fs.unlink(name)));
      throw error;
    }
  }
  function update(id, values) {
    const result = db.prepare('UPDATE photos SET title = ?, position = ?, visible = ?, version = version + 1 WHERE id = ? AND version = ?')
      .run(values.title, values.position, Number(values.visible), id, values.version);
    return result.changes ? view(get(id)) : null;
  }
  // Commit the deletion and cleanup request together. A restart can resume interrupted cleanup.
  async function cleanup(id, accounts) {
    try {
      accounts.releasePhoto(id);
      for (const preview of [true, false]) await fs.rm(file(id, preview), { force: true });
      db.prepare('DELETE FROM pending_removals WHERE id = ?').run(id);
      return true;
    } catch (error) {
      console.error('图库文件待清理', id, error.code);
      return false;
    }
  }
  async function resumeRemovals(accounts) {
    for (const { id } of db.prepare('SELECT id FROM pending_removals').all()) await cleanup(id, accounts);
  }
  async function remove(id, version, accounts) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = db.prepare('DELETE FROM photos WHERE id = ? AND version = ?').run(id, version);
      if (!result.changes) { db.exec('ROLLBACK'); return null; }
      db.prepare('INSERT INTO pending_removals VALUES (?)').run(id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { ok: true, cleanupPending: !await cleanup(id, accounts) };
  }
  async function serve(req, res, row, preview) {
    const name = file(row.id, preview);
    const stat = await fs.stat(name);
    res.writeHead(200, { 'Content-Type': preview ? 'image/jpeg' : row.mime,
      'Content-Length': stat.size, 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    const stream = createReadStream(name);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    return stream.pipe(res);
  }
  return { initialize, close: () => db?.close(), get, list, add, update, remove, resumeRemovals, serve };
}
module.exports = { createGallery, imageTypes, MAX_IMAGE_SIZE };
