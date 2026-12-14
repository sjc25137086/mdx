'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createResources, scriptVersion, RESOURCE_SLUG, MAX_SCRIPT_SIZE } = require('./resources.cjs');

async function main(dataDir, sourceDir) {
  if (!dataDir || !sourceDir) throw new Error('用法：node import-resources.cjs <数据目录> <原资源区目录>');
  const { resources: entries } = JSON.parse(await fs.readFile(path.join(sourceDir, 'manifest.json'), 'utf8'));
  const store = createResources(dataDir);
  let imports = 0;
  try {
    await store.initialize();
    for (const [index, entry] of entries.entries()) {
      const slug = entry.id;
      if (!RESOURCE_SLUG.test(slug)) throw new Error(`无效的资源标识：${slug}`);
      const version = entry.version;
      if (!/^[0-9.]{1,48}$/.test(version)) throw new Error(`无效的版本：${slug}`);
      const knownVersions = new Set(store.versions(slug));
      if (knownVersions.has(version) || store.get(slug)?.visible) continue;
      const current = await fs.readFile(path.join(sourceDir, 'downloads', version, `${slug}.user.js`));
      if (scriptVersion(current) !== version ||
          createHash('sha256').update(current).digest('hex') !== entry.sha256) throw new Error(`资源文件或摘要不符：${slug}`);
      const releases = [];
      for (const item of [...(entry.history || [])].reverse()) {
        if (item.version === version || !/^[0-9.]{1,48}$/.test(item.version)) continue;
        const bytes = await fs.readFile(path.join(sourceDir, 'downloads', item.version, `${slug}.user.js`))
          .catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
        if (bytes && bytes.length <= MAX_SCRIPT_SIZE && scriptVersion(bytes) === item.version) releases.push({ bytes, note: item.note });
      }
      releases.push({ bytes: current, note: entry.history?.find(item => item.version === version)?.note || '迁入现有资源区版本。', visible: true });
      for (const release of releases) {
        if (knownVersions.has(scriptVersion(release.bytes))) continue;
        const imported = await store.upload({ slug, title: entry.title, description: entry.description,
          filename: entry.source, position: index * 10, visible: false, ...release });
        if (!imported) throw new Error(`版本顺序无效：${slug}`);
      }
      imports++;
    }
    console.log(`已迁入 ${imports} 个脚本资源`);
  } finally {
    store.close();
  }
}
main(...process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
