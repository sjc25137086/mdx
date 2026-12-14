'use strict';

const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

function card(resource) {
  const { slug, title, description, release, history } = resource;
  const article = element('article', undefined, 'resource');
  article.id = slug;
  const actions = element('div', undefined, 'actions');
  const install = element('a', '安装脚本', 'primary');
  install.href = release.url; install.target = '_blank'; install.rel = 'noopener';
  const download = element('a', '下载文件'); download.href = release.url; download.download = release.filename;
  actions.append(install, download);
  const updates = element('details');
  const versions = element('ul');
  for (const item of history) {
    const row = element('li');
    row.append(element('strong', item.version), ` ${item.note}`);
    versions.append(row);
  }
  updates.append(element('summary', '版本更新记录'), versions);
  const checksum = element('details');
  checksum.append(element('summary', '文件校验与原文件名'), element('p', release.filename),
    element('p', 'SHA-256'), element('code', release.sha256));
  article.append(element('h2', title), element('p', description),
    element('p', `版本 ${release.version} · ${(release.bytes / 1024).toFixed(1)} KB`, 'meta'), actions, updates, checksum);
  return article;
}

async function loadResources() {
  const status = document.getElementById('resource-status');
  try {
    const response = await fetch('data.json', { credentials: 'omit' });
    if (!response.ok) throw new Error('加载失败');
    const { items } = await response.json();
    document.getElementById('resource-list').append(...items.map(card));
    status.textContent = items.length ? '' : '暂时没有已上架的脚本。';
    status.hidden = Boolean(items.length);
    const slug = location.hash.slice(1);
    if (slug) document.getElementById(slug)?.scrollIntoView();
  } catch {
    status.textContent = '脚本资源暂时无法加载，请刷新重试。';
  }
}

void loadResources();
