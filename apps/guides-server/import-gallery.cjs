'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createGallery, MAX_IMAGE_SIZE } = require('./gallery.cjs');

async function main(dataDir, sourceDir) {
  if (!dataDir || !sourceDir) throw new Error('用法：node import-gallery.cjs <数据目录> <原海报目录>');
  const gallery = createGallery(dataDir);
  try {
    await gallery.initialize();
    const posters = [['original', '普版'], ['festive', '喜庆版'], ['invasion', '诡异入侵版']];
    for (const [index, [name, title]] of posters.entries()) {
      const id = `5ea0ba40-b18c-4fb2-a9aa-09b174d2070${index}`;
      if (gallery.get(id)) continue;
      const bytes = await fs.readFile(path.join(sourceDir, `poster-${name}.png`));
      const preview = await fs.readFile(path.join(sourceDir, `poster-${name}-preview.jpg`));
      if (bytes.length > MAX_IMAGE_SIZE || preview.length > MAX_IMAGE_SIZE ||
          bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
          preview.subarray(0, 3).toString('hex') !== 'ffd8ff') throw new Error(`无效的海报文件：${name}`);
      await gallery.add({ id, title: `魔道轩海报 · ${title}`, mime: 'image/png', bytes, preview, position: index * 10 });
    }
    console.log('图库初始海报已导入');
  } finally {
    gallery.close();
  }
}
main(...process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
