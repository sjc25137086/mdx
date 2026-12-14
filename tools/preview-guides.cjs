'use strict';
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../apps/guides-server/server.cjs');
// 预览只写系统临时目录，密码为本地演示用途；生产必须通过环境配置独立长密码。
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdx-guides-preview-'));
const port = 18884;
const password = require('node:crypto').randomUUID();
const { OWNER_NAME } = require('../apps/guides-server/accounts.cjs');
const server = createApp({ dataDir, origin: `http://127.0.0.1:${port}`, password });
server.listen(port, '127.0.0.1', () => console.log(`攻略预览 http://127.0.0.1:${port}/guides/\n后台 http://127.0.0.1:${port}/guides/admin/\n演示账号 ${OWNER_NAME}，本次临时密码 ${password}\n文章存于系统临时目录，生产数据未连接。`));
