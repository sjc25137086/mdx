'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createAccounts } = require('./accounts.cjs');

const [file, dataDir = process.env.GUIDES_DATA_DIR || path.join(__dirname, 'data')] = process.argv.slice(2);
if (!file) {
  console.error('用法：node import-webshare-proxies.cjs <Webshare 代理列表.txt> [数据目录]');
  process.exit(2);
}
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const proxies = lines.map((line, index) => {
  const parts = line.split(':');
  if (parts.length !== 4 || !/^[a-zA-Z0-9.-]+$/.test(parts[0]) || !/^\d{1,5}$/.test(parts[1]) || !parts[2] || !parts[3]) {
    throw new Error(`第 ${index + 1} 行代理格式无效`);
  }
  const [host, rawPort, username, password] = parts;
  const port = Number(rawPort);
  const id = `webshare-${crypto.createHash('sha256').update(`${host}:${port}`).digest('hex').slice(0, 24)}`;
  return { id, label: `Webshare ${String(index + 1).padStart(2, '0')}`, host, port, username, password };
});
if (new Set(proxies.map(proxy => proxy.id)).size !== proxies.length) throw new Error('代理列表有重复节点');
const accounts = createAccounts(dataDir);
try {
  accounts.initialize();
  for (const proxy of proxies) accounts.upsertProxy(proxy);
  console.log(`已导入 ${proxies.length} 个 Webshare 代理节点`);
} finally { accounts.close(); }
