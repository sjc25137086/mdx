'use strict';
const { el, api, render, labels, date } = Guides;
const $ = id => document.getElementById(id);
let csrf = '', items = [], current = null, dirty = false, busy = false, listPage = 1;
let operator = null;
let revealFarmId = '';

const actionLabels = { create: '创建草稿', save: '保存修改', publish: '发布', unpublish: '下架' };
function message(text) { $('message').textContent = text; }
function saveState() {
  $('save-state').textContent = busy ? '正在处理，请稍候…' : dirty ? '有未保存的修改' : current ? `已保存 · ${date(current.updatedAt)}` : '尚未保存';
}
function markDirty() { dirty = true; saveState(); }
const listPreferenceKey = 'mdx-guides-admin-list';
function listOptions() { return { query: $('filter').value, category: $('filter-category').value, status: $('status').value, sort: $('sort').value, page: listPage, pageSize: $('page-size').value }; }
function rememberList() {
  // 只保存本标签页的筛选偏好，不保存文章、密码或会话；隐私模式禁用存储时仍可正常使用。
  try { sessionStorage.setItem(listPreferenceKey, JSON.stringify(listOptions())); } catch {}
}
window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
function discard() { return !dirty || confirm('有未保存的修改，确定离开当前文章吗？'); }
async function write(path, method, data) { return api(path, { method, headers: { 'X-CSRF-Token': csrf }, body: JSON.stringify(data) }); }
// 统一锁定写入入口，防止保存、发布、上传交叉执行；失败时保留编辑器中的未保存内容。
async function run(fn) {
  if (busy) return; busy = true; saveState(); $('workspace').setAttribute('aria-busy', 'true'); document.body.classList.add('busy'); for (const id of ['workspace', 'login', 'logout', 'new', 'change-password', 'password-form', 'gallery-upload', 'resource-upload']) $(id).inert = true;
  try { await fn(); } catch (e) {
    if ($('password-dialog').open) $('password-feedback').textContent = e.message;
    else if ($('media-dialog').open) $('media-feedback').textContent = e.message;
    else if ($('gallery-upload-dialog').open) $('gallery-upload-feedback').textContent = e.message;
    else if ($('resource-upload-dialog').open) $('resource-upload-feedback').textContent = e.message;
    else if ($('farm-detail').open) $('farm-detail-feedback').textContent = e.message;
    else message(e.message);
    if (e.status === 401) { $('password-dialog').close(); $('gallery-upload-dialog').close(); $('resource-upload-dialog').close(); $('farm-detail').close(); $('farm-logs').close(); $('login').hidden = false; $('workspace').hidden = true; $('logout').hidden = true; $('change-password').hidden = true; message(e.message); }
  }
  finally { busy = false; saveState(); $('workspace').setAttribute('aria-busy', 'false'); document.body.classList.remove('busy'); for (const id of ['workspace', 'login', 'logout', 'new', 'change-password', 'password-form', 'gallery-upload', 'resource-upload']) $(id).inert = false; }
}
function showList() {
  const result = Guides.articlePage(items, listOptions());
  listPage = result.page; rememberList(); $('articles').replaceChildren();
  for (const [index, a] of result.items.entries()) {
    const row = el('tr'); row.append(el('td', String((result.page - 1) * result.pageSize + index + 1), 'row-number'));
    const titleCell = el('td'); const title = el('button', a.draft.title, 'table-title'); title.type = 'button'; title.onclick = () => editFromList(a); title.title = a.draft.title;
    titleCell.append(title, el('small', `编号 ${a.id.slice(0, 8)}`, 'muted'));
    if (a.live && a.live.title !== a.draft.title) titleCell.append(el('small', `公开标题：${a.live.title}`, 'muted'));
    const stateCell = el('td'); stateCell.append(el('span', a.live ? '已发布' : '未发布', `status-badge ${a.live ? 'is-published' : 'is-draft'}`));
    if (a.live && a.status === 'draft') stateCell.append(el('small', '有未发布修改', 'pending-note'));
    const time = el('td', date(a.updatedAt), 'row-date');
    const actionsCell = el('td'), actions = el('div', undefined, 'row-actions');
    function button(label, callback, cls) { const b = el('button', label, cls); b.type = 'button'; b.setAttribute('aria-label', `${label}：${a.draft.title}`); b.onclick = callback; actions.append(b); }
    if (a.editable !== false) button('编辑', () => editFromList(a));
    button('预览', () => { render(a.draft, $('preview-article')); $('preview-dialog').showModal(); });
    if (a.live) { const link = el('a', '查看'); link.href = `/guides/?id=${a.id}`; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.setAttribute('aria-label', `查看：${a.draft.title}`); actions.append(link); }
    if (a.editable !== false) {
      if (a.status === 'draft') button(a.live ? '发布更新' : '发布', () => run(() => performArticleAction('publish', a, true)));
      if (a.live) button('下架', () => run(() => performArticleAction('unpublish', a, true)));
      else button('删除', () => run(() => performArticleAction('delete', a, true)), 'danger');
    }
    actionsCell.append(actions); row.append(titleCell, el('td', a.draft.category), stateCell, time, actionsCell); $('articles').append(row);
  }
  if (!result.items.length) { const row = el('tr'), cell = el('td', '没有符合条件的文章，请调整筛选或新建攻略。', 'table-empty'); cell.colSpan = 6; row.append(cell); $('articles').append(row); }
  $('list-count').textContent = `共 ${items.length} 篇，当前筛选 ${result.total} 篇`;
  $('list-page').textContent = `第 ${result.page} / ${result.pageCount} 页`;
  $('list-prev').disabled = result.page <= 1; $('list-next').disabled = result.page >= result.pageCount;
  $('stats').replaceChildren();
  for (const [label, count, status] of [['全部文章', items.length, ''], ['已发布', items.filter(a => a.live).length, 'published'], ['未发布', items.filter(a => !a.live).length, 'draft'], ['待发布修改', items.filter(a => a.live && a.status === 'draft').length, 'changed']]) {
    const box = el('button', undefined, 'stat'); box.type = 'button'; box.setAttribute('aria-label', `筛选${label}`);
    box.setAttribute('aria-pressed', String($('status').value === status));
    box.append(el('strong', String(count)), el('span', label));
    // 快捷入口只切换发布状态，保留关键词与分类，避免丢失正在定位文章的条件。
    box.onclick = () => { $('status').value = status; resetPage(); }; $('stats').append(box);
  }
}
function editFromList(a) {
  if (!discard()) return;
  run(async () => {
    const latest = await api(`admin/articles/${a.id}`);
    if (latest.editable === false) { render(latest.draft, $('preview-article')); $('preview-dialog').showModal(); }
    else openArticle(latest);
  });
}
function returnToList() {
  if (!discard()) return;
  current = null; dirty = false; $('editor-view').hidden = true; $('list-view').hidden = false; showList();
  $('list-view').scrollIntoView({ block: 'start' });
}
async function refresh() { const data = await api('admin/articles'); items = data.items; showList(); }
async function loggedIn(user) {
  if (operator?.id !== user.id) {
    current = null; dirty = false; items = [];
    $('editor').reset(); rich.setContents([]);
    dirty = false;
    $('editor-view').hidden = true; $('editor').hidden = true; $('list-view').hidden = false;
    for (const id of ['user-detail', 'role-detail', 'farm-detail', 'farm-log-entries', 'user-list', 'role-list', 'farm-list',
      'articles', 'gallery-items', 'resource-items', 'section-options']) $(id).replaceChildren();
    for (const id of ['user-detail', 'role-detail']) $(id).hidden = true;
  }
  if (user.id === 'owner') user.scopes.lottery = 'all';
  $('lottery-body').replaceChildren();
  operator = user;
  $('login').hidden = true; $('workspace').hidden = false; $('logout').hidden = false; $('change-password').hidden = false;
  const allowed = Object.keys(managementSections).filter(key => user.scopes[key]);
  const selected = allowed.find(key => $('nav-' + key).getAttribute('aria-current') === 'page') || allowed[0];
  for (const key of Object.keys(managementSections)) $('nav-' + key).hidden = !allowed.includes(key);
  for (const heading of document.querySelectorAll('.nav-group-label'))
    heading.hidden = !heading.dataset.group.split(' ').some(key => allowed.includes(key));
  if (selected) await showManagement(selected, false);
  else {
    for (const [page] of Object.values(managementSections)) $(page).hidden = true;
    message('当前账号尚未分配菜单权限');
  }
}

async function refreshGallery() {
  const { items: photos } = await api('admin/gallery');
  const list = $('gallery-items');
  list.replaceChildren();
  if (!photos.length) list.append(el('p', '还没有图片。', 'muted'));
  for (const photo of photos) {
    const form = el('form', undefined, 'gallery-item');
    const image = el('img'); image.src = photo.preview; image.alt = photo.title; image.loading = 'lazy';
    const thumbnail = el('a'); thumbnail.href = photo.url; thumbnail.target = '_blank'; thumbnail.rel = 'noopener'; thumbnail.append(image);
    const title = el('input'); title.value = photo.title; title.maxLength = 100; title.required = true;
    const order = el('input'); order.type = 'number'; order.min = 0; order.max = 99999; order.value = photo.position; order.required = true;
    const visible = el('input'); visible.type = 'checkbox'; visible.checked = photo.visible;
    const titleLabel = el('label'); titleLabel.append(el('span', '图片标题', 'gallery-field-name'), title);
    const orderLabel = el('label'); orderLabel.append(el('span', '排序（数字越小越靠前）', 'gallery-field-name'), order);
    const visibilityLabel = el('label', undefined, 'gallery-visibility'); visibilityLabel.append(visible, el('span', '展示'));
    const saveButton = el('button', '保存'); saveButton.setAttribute('aria-label', `保存：${photo.title}`);
    if (photo.editable === false) for (const control of [title, order, visible, saveButton]) control.disabled = true;
    const actions = el('div', undefined, 'gallery-actions');
    actions.append(saveButton);
    if (photo.editable !== false) {
      const remove = el('button', '删除', 'danger');
      remove.type = 'button';
      remove.setAttribute('aria-label', '删除图片：' + photo.title);
      remove.onclick = () => {
        if (!confirm('确定删除「' + photo.title + '」？原图和预览图将永久删除，已有图片链接将失效。')) return;
        run(async () => {
          const result = await write('admin/gallery/' + photo.id, 'DELETE', { version: photo.version });
          form.remove();
          if (!list.children.length) list.append(el('p', '还没有图片。', 'muted'));
          message(result.cleanupPending ? '图片已移除，文件清理将在服务重启时重试' : '图片已删除');
        });
      };
      actions.append(remove);
    }
    form.append(thumbnail, titleLabel, orderLabel, visibilityLabel, actions);
    form.onsubmit = event => { event.preventDefault(); run(async () => {
      await write(`admin/gallery/${photo.id}`, 'PUT', { title: title.value, position: order.valueAsNumber, visible: visible.checked, version: photo.version });
      await refreshGallery();
      message('图片设置已保存');
    }); };
    list.append(form);
  }
}
const managementSections = {
  articles: ['article-management', 'articles-heading', refresh],
  gallery: ['gallery-management', 'gallery-heading', refreshGallery],
  resources: ['resource-management', 'resources-heading', refreshResources],
  sections: ['section-management', 'sections-heading', refreshSections],
  lottery: ['lottery-management', 'lottery-heading', () => window.refreshLottery()],
  farm: ['farm-management', 'farm-heading', refreshFarms],
  users: ['user-management', 'users-heading', refreshUsers],
  roles: ['role-management', 'roles-heading', refreshRoles],
};
async function showManagement(section, focus = true) {
  if (!operator?.scopes[section]) return;
  for (const [key, [page]] of Object.entries(managementSections)) {
    $(page).hidden = key !== section;
    $(`nav-${key}`).setAttribute('aria-current', key === section ? 'page' : 'false');
  }
  const [, heading, refreshSection] = managementSections[section];
  if (focus) $(heading).focus();
  message('');
  await refreshSection();
}
for (const id of Object.keys(managementSections)) $('nav-' + id).onclick = () => {
  run(() => showManagement(id, false)).then(() => {
    if (!$(managementSections[id][0]).hidden) $(managementSections[id][1]).focus();
  });
};
$('open-gallery-upload').onclick = () => {
  $('gallery-upload-feedback').textContent = '';
  $('gallery-upload-dialog').showModal();
};
$('cancel-gallery-upload').onclick = () => $('gallery-upload-dialog').close();
$('gallery-upload').onsubmit = event => { event.preventDefault(); run(async () => {
  const input = $('gallery-file');
  const file = input.files[0];
  const title = $('gallery-title').value.trim();
  if (!file || !title) throw new Error('请填写标题并选择图片');
  if (file.size > 10 * 1024 * 1024) throw new Error('图片不能超过 10 MB');
  await api(`admin/gallery?title=${encodeURIComponent(title)}`, {
    method: 'POST', headers: { 'Content-Type': file.type, 'X-CSRF-Token': csrf }, body: file,
  });
  $('gallery-upload').reset();
  $('gallery-upload-dialog').close();
  await refreshGallery();
  message('图片已上传到图库');
}); };

function openResourceUpload(resource) {
  $('resource-upload').reset();
  $('resource-upload-feedback').textContent = '';
  $('resource-slug').value = resource?.slug || '';
  $('resource-slug').readOnly = Boolean(resource);
  $('resource-title').value = resource?.title || '';
  $('resource-description').value = resource?.description || '';
  $('resource-upload-dialog').showModal();
}
async function refreshResources() {
  const { items: resources } = await api('admin/resources');
  const list = $('resource-items');
  list.replaceChildren();
  if (!resources.length) list.append(el('p', '还没有脚本资源。', 'muted'));
  for (const resource of resources) {
    const details = el('details', undefined, 'resource-admin-entry');
    const heading = el('summary');
    heading.append(el('strong', resource.title), el('span', `版本 ${resource.release.version}`),
      el('span', resource.visible ? '已上架' : '已下架', resource.visible ? 'status-badge is-published' : 'status-badge is-draft'));
    const form = el('form');
    const title = el('input'); title.value = resource.title; title.maxLength = 100; title.required = true;
    const description = el('textarea'); description.value = resource.description; description.maxLength = 500; description.required = true;
    const order = el('input'); order.type = 'number'; order.min = 0; order.max = 99999; order.value = resource.position; order.required = true;
    const visible = el('input'); visible.type = 'checkbox'; visible.checked = resource.visible;
    const field = (label, input) => { const wrapper = el('label', label); wrapper.append(input); return wrapper; };
    const download = el('a', '下载当前版本'); download.href = resource.release.url; download.download = resource.release.filename;
    const upload = el('button', '上传新版本'); upload.type = 'button'; upload.onclick = () => openResourceUpload(resource);
    const actions = el('div', undefined, 'actions');
    if (resource.editable === false) {
      for (const control of [title, description, order, visible]) control.disabled = true;
    } else actions.append(el('button', '保存'), upload);
    actions.append(download);
    const history = el('ul');
    for (const release of resource.history) history.append(el('li', `${release.version} · ${release.note}`));
    form.append(field('标题', title), field('介绍', description), field('排序', order),
      field('在资源区展示', visible), actions);
    form.onsubmit = event => { event.preventDefault(); run(async () => {
      await write(`admin/resources/${resource.slug}`, 'PUT', { title: title.value, description: description.value,
        position: order.valueAsNumber, visible: visible.checked, revision: resource.revision });
      await refreshResources();
      message('脚本资源已保存');
    }); };
    details.append(heading, form, el('h3', '版本记录'), history); list.append(details);
  }
}
$('open-resource-upload').onclick = () => openResourceUpload();
$('cancel-resource-upload').onclick = () => $('resource-upload-dialog').close();
$('resource-upload').onsubmit = event => { event.preventDefault(); run(async () => {
  const file = $('resource-file').files[0];
  if (!file || !/\.user\.js$/i.test(file.name)) throw new Error('请选择 .user.js 文件');
  if (file.size > 10 * 1024 * 1024) throw new Error('脚本不能超过 10 MB');
  const query = new URLSearchParams({ slug: $('resource-slug').value.trim(), title: $('resource-title').value.trim(),
    description: $('resource-description').value.trim(), note: $('resource-note').value.trim(), filename: file.name });
  await api(`admin/resources?${query}`, { method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': csrf }, body: file });
  $('resource-upload-dialog').close();
  await refreshResources();
  message('脚本版本已上传');
}); };

let sectionRevision;
function renderSections(settings) {
  sectionRevision = settings.revision;
  const options = $('section-options');
  options.replaceChildren();
  for (const item of settings.items) {
    const control = el('input'); control.type = 'checkbox'; control.value = item.id; control.checked = item.visible; control.disabled = !settings.editable;
    const row = el('label', undefined, 'section-option');
    row.append(control, el('span', item.title));
    options.append(row);
  }
  $('save-sections').disabled = !settings.editable;
}
async function refreshSections() {
  $('save-sections').disabled = true;
  renderSections(await api('admin/home-sections'));
}
$('section-settings').onsubmit = event => { event.preventDefault(); run(async () => {
  const hidden = Array.from($('section-options').querySelectorAll('input:not(:checked)'), input => input.value);
  renderSections(await write('admin/home-sections', 'PUT', { revision: sectionRevision, hidden }));
  message('首页栏目展示设置已保存');
}); };

function accountInput(type, value, attributes = {}) {
  const input = el('input'); input.type = type;
  if (type === 'checkbox') input.checked = Boolean(value);
  else input.value = value ?? '';
  Object.assign(input, attributes);
  return input;
}
function accountLabel(text, input) {
  const label = el('label', text);
  if (input.type === 'checkbox') label.className = 'account-check';
  label.append(input);
  return label;
}
function accountSelect(options, value) {
  const select = el('select');
  for (const [key, label] of options) {
    const option = el('option', label); option.value = key; select.append(option);
  }
  select.value = value;
  return select;
}
function detailForm(id, title, submit) {
  const panel = $(id);
  const isDialog = panel.tagName === 'DIALOG';
  const form = el('form');
  const actions = el('div', undefined, 'actions');
  const save = el('button', '保存', 'primary');
  const close = el('button', isDialog && submit ? '取消' : '关闭'); close.type = 'button';
  close.onclick = () => { if (isDialog) panel.close(); else panel.hidden = true; };
  form.onsubmit = event => { event.preventDefault(); if (submit) run(submit); };
  if (submit) {
    actions.append(save);
  }
  actions.append(close);
  const heading = el('h2', title);
  if (isDialog) heading.id = id + '-heading';
  panel.replaceChildren(heading, form, actions);
  if (!isDialog) panel.hidden = false;
  if (submit) {
    form.append(actions);
  }
  if (!isDialog) panel.scrollIntoView({ block: 'nearest' });
  return { panel, form, actions };
}
function addFields(form, actions, ...fields) {
  if (actions.parentNode === form) actions.before(...fields);
  else form.append(...fields);
}
function accountRow(title, text, open) {
  const row = el('div', undefined, 'account-row');
  const name = el('button', title, 'table-title'); name.type = 'button'; name.onclick = open;
  row.append(name, el('span', text, 'muted'));
  return row;
}

let menuLabels = {}, availableRoles = [], farmAccounts = [], farmProxies = [];
let proxyPollTimer = 0, proxyWasRefreshing = false;
const ownerControls = () => operator?.id === 'owner';
async function refreshRoles() {
  const { items, menus } = await api('admin/roles');
  menuLabels = menus;
  $('new-role').hidden = !ownerControls();
  const list = $('role-list'); list.replaceChildren();
  for (const role of items) list.append(accountRow(role.name,
    Object.entries(role.permissions).map(([menu, scope]) => menus[menu] + '：' + (scope === 'all' ? '全部' : '仅自己')).join(' · ') || '暂无可见菜单',
    () => editRole(role)));
  if (!items.length) list.append(el('p', '没有可见角色。', 'muted'));
}
function editRole(role) {
  const editable = ownerControls() && !role?.builtIn;
  const name = accountInput('text', role?.name, { required: true, maxLength: 60, readOnly: !editable });
  const selects = {};
  const fields = Object.entries(menuLabels).map(([menu, title]) => {
    const options = [['', '不显示'], ['all', '全部数据']];
    if (menu !== 'sections') options.splice(1, 0, ['own', '仅自己的数据']);
    const select = accountSelect(options, role?.permissions[menu] || '');
    select.disabled = !editable;
    selects[menu] = select;
    return accountLabel(title, select);
  });
  const editor = detailForm('role-detail', role ? '角色权限' : '新增角色', editable ? async () => {
    const permissions = Object.fromEntries(Object.entries(selects).filter(([, select]) => select.value).map(([menu, select]) => [menu, select.value]));
    await write(role ? 'admin/roles/' + role.id : 'admin/roles', role ? 'PUT' : 'POST',
      { name: name.value, permissions, revision: role?.revision });
    $('role-detail').hidden = true;
    await refreshRoles();
    message('角色权限已保存');
  } : null);
  addFields(editor.form, editor.actions, accountLabel('角色名', name), ...fields);
}
$('new-role').onclick = () => editRole();

async function refreshUsers() {
  const { items, roles } = await api('admin/users');
  availableRoles = roles;
  $('new-user').hidden = !ownerControls();
  const list = $('user-list'); list.replaceChildren();
  for (const member of items) list.append(accountRow(member.displayName,
    member.username + ' · ' + member.roleName + ' · ' + (member.enabled ? '已启用' : '已停用'), () => editUser(member)));
  if (!items.length) list.append(el('p', '没有可见用户。', 'muted'));
}
function editUser(member) {
  const writable = ownerControls() && member?.id !== 'owner';
  const username = accountInput('text', member?.username, { required: true, readOnly: !!member, maxLength: 40 });
  const name = accountInput('text', member?.displayName, { required: true, readOnly: !writable, maxLength: 60 });
  const password = accountInput('password', '', { required: !member, maxLength: 200, autocomplete: 'new-password' });
  const role = accountSelect(availableRoles.map(item => [item.id, item.name]), member?.roleId || availableRoles[0]?.id);
  role.required = true;
  const enabled = accountInput('checkbox', member?.enabled ?? true);
  const editor = detailForm('user-detail', member ? '用户详情' : '新增用户', writable ? async () => {
    const values = { displayName: name.value, roleId: role.value, enabled: enabled.checked };
    if (member) values.revision = member.revision;
    else values.username = username.value;
    if (password.value) values.password = password.value;
    await write(member ? 'admin/users/' + member.id : 'admin/users', member ? 'PUT' : 'POST', values);
    password.value = ''; $('user-detail').hidden = true;
    await refreshUsers();
    message('用户设置已保存');
  } : null);
  addFields(editor.form, editor.actions, accountLabel('登录账号', username), accountLabel('显示名称', name));
  if (writable) addFields(editor.form, editor.actions, accountLabel('角色', role), accountLabel('启用账号', enabled),
    accountLabel(member ? '重置密码（留空保留原密码）' : '登录密码', password));
  else addFields(editor.form, editor.actions, el('p', member.roleName + ' · ' + (member.enabled ? '已启用' : '已停用')));
}
$('new-user').onclick = () => editUser();

function renderFarmList() {
  const list = $('farm-list'); list.replaceChildren();
  const query = $('farm-filter').value.trim().toLowerCase();
  const state = $('farm-status-filter').value;
  const matches = farmAccounts.filter(account => (!state || (state === 'enabled') === account.enabled) &&
    [account.loginName, account.label, account.ownerName].some(text => text.toLowerCase().includes(query)));
  for (const account of matches) {
    const row = el('tr');
    const actions = el('div', undefined, 'row-actions');
    const edit = el('button', canEditFarm(account) ? '编辑' : '查看配置', 'table-action');
    const logs = el('button', '日志', 'table-action');
    const check = canEditFarm(account) ? el('button', '立即检查', 'table-action action-check') : null;
    const toggle = canEditFarm(account) ? el('button', account.enabled ? '暂停' : '启用', 'table-action action-toggle') : null;
    for (const button of [edit, logs, check, toggle].filter(Boolean)) {
      button.type = 'button';
      button.setAttribute('aria-label', button.textContent + '：' + account.label);
    }
    edit.onclick = () => run(async () => editFarm(await api('admin/farm/' + account.id)));
    logs.onclick = () => run(async () => showFarmLogs(await api('admin/farm/' + account.id)));
    if (check) {
      check.disabled = !account.enabled || !account.hasPassword;
      check.onclick = () => run(async () => {
        await write('admin/farm/' + account.id + '/check', 'POST', {});
        message('已请求立即检查；若作物成熟，仍会按收获等待时间执行。');
        await refreshFarms();
      });
    }
    if (toggle) toggle.onclick = () => run(async () => {
      await write('admin/farm/' + account.id + '/status', 'PUT',
        { enabled: !account.enabled, revision: account.revision });
      await refreshFarms();
      message(account.enabled ? '农场托管已暂停' : '农场托管已启用');
    });
    actions.append(edit, logs);
    if (check) actions.append(check);
    if (toggle) actions.append(toggle);
    const cell = el('td'); cell.append(actions);
    const today = account.today;
    row.append(el('td', account.label), el('td', account.loginName), el('td', account.ownerName),
      el('td', farmStatus(account)),
      el('td', today ? `${today.harvestCount} 块 · ${today.harvestIncome} 经验` : '尚无记录'),
      el('td', today ? `${today.netProfit >= 0 ? '+' : ''}${today.netProfit} 经验${today.estimated ? '（部分估算）' : ''}` : '尚无记录'), cell);
    list.append(row);
  }
  if (!matches.length) {
    const row = el('tr'), cell = el('td', '没有符合条件的农场账号。', 'table-empty');
    cell.colSpan = 7; row.append(cell); list.append(row);
  }
  const summary = $('farm-summary'); summary.replaceChildren();
  const totals = [
    ['账号总数', farmAccounts.length, '个'],
    ['正在托管', farmAccounts.filter(account => account.enabled && account.hasPassword).length, '个'],
    ['今日收获', farmAccounts.reduce((sum, account) => sum + (account.today?.harvestCount || 0), 0), '块'],
    ['今日净利润', farmAccounts.reduce((sum, account) => sum + (account.today?.netProfit || 0), 0), '经验'],
  ];
  for (const [label, value, unit] of totals) {
    const box = el('div', undefined, 'farm-summary-card');
    box.append(el('span', label), el('div', undefined, 'farm-summary-value'));
    box.lastChild.append(el('strong', String(value)), el('small', unit));
    summary.append(box);
  }
}
async function refreshFarms() {
  const [farms, proxies] = await Promise.all([api('admin/farm'), api('admin/farm/proxies')]);
  farmAccounts = farms.items; applyProxyResult(proxies);
  renderFarmList();
}
function renderProxyList(refreshing) {
  $('refresh-proxies').hidden = !ownerControls();
  $('refresh-proxies').disabled = refreshing;
  $('proxy-refresh-note').textContent = refreshing ? '正在从服务器检测各节点到农场接口的连接…'
    : `共 ${farmProxies.length} 条节点；状态为最近一次手动检测结果。`;
  $('proxy-summary').textContent = refreshing ? '正在检测节点…'
    : `${farmProxies.length} 条节点 · ${farmProxies.filter(item => item.status === '可用').length} 条可用`;
  const list = $('proxy-list'); list.replaceChildren();
  for (const proxy of farmProxies) {
    const row = el('tr');
    const state = el('td');
    const text = proxy.status === '可用' && proxy.latencyMs != null
      ? `可用 · ${proxy.latencyMs} 毫秒` : proxy.status || '未检测';
    state.append(el('span', text, `status-badge ${proxy.status === '可用' ? 'proxy-good' : proxy.status === '不可用' ? 'proxy-bad' : ''}`));
    if (proxy.status === '不可用' && proxy.message) state.append(el('small', proxy.message, 'muted'));
    row.append(el('td', proxy.label), el('td', `${proxy.host}:${proxy.port}`),
      el('td', String(proxy.accountCount)), state, el('td', proxy.checkedAt ? date(proxy.checkedAt) : '尚未检测'));
    list.append(row);
  }
  if (!farmProxies.length) {
    const row = el('tr'), cell = el('td', '暂无代理节点。', 'table-empty');
    cell.colSpan = 5; row.append(cell); list.append(row);
  }
}
function applyProxyResult(result) {
  farmProxies = result.items;
  const refreshing = Boolean(result.refreshing);
  renderProxyList(refreshing);
  if (proxyPollTimer) clearTimeout(proxyPollTimer);
  if (refreshing) proxyPollTimer = setTimeout(() => {
    api('admin/farm/proxies').then(applyProxyResult).catch(error => {
      proxyPollTimer = 0; message(error.message); renderProxyList(false);
    });
  }, 2000);
  else {
    proxyPollTimer = 0;
    if (proxyWasRefreshing) message('代理节点状态已更新');
  }
  proxyWasRefreshing = refreshing;
}
$('refresh-proxies').onclick = () => run(async () => {
  await write('admin/farm/proxies/refresh', 'POST', {});
  applyProxyResult(await api('admin/farm/proxies'));
  message('代理节点检测已开始');
});
const canEditFarm = account => !account || ownerControls() || account.ownerId === operator.id;
const farmStatus = account => !account.enabled ? '已暂停' : !account.hasPassword ? '待配置密码' : account.status;
function showFarmLogs(account) {
  $('farm-logs-heading').textContent = account.label + ' · 账号日志';
  $('farm-log-status').textContent = farmStatus(account);
  const daily = $('farm-daily-entries');
  daily.replaceChildren();
  for (const entry of account.daily || []) {
    const row = el('tr');
    row.append(el('td', entry.day), el('td', `${entry.harvestCount} 块`),
      el('td', String(entry.harvestIncome)), el('td', String(entry.seedExpenses)),
      el('td', String(entry.doubleExpenses)),
      el('td', `${entry.netProfit >= 0 ? '+' : ''}${entry.netProfit}${entry.estimated ? '（部分估算）' : ''}`));
    daily.append(row);
  }
  if (!account.daily?.length) {
    const row = el('tr'), cell = el('td', '暂无每日统计。', 'table-empty');
    cell.colSpan = 6; row.append(cell); daily.append(row);
  }
  const logs = $('farm-log-entries');
  logs.replaceChildren();
  for (const entry of account.logs) logs.append(el('li', date(entry.at) + ' · ' + entry.message));
  if (!account.logs.length) logs.append(el('li', '暂无日志。'));
  $('farm-logs').showModal();
}
// 与目标站点当前作物目录同步；会员作物用第三列标记。
const farmCropOptions = [
  ['barley', '大麦'],
  ['oat', '燕麦'],
  ['rye', '黑麦'],
  ['sorghum', '高粱'],
  ['buckwheat', '荞麦'],
  ['corn', '玉米'],
  ['carrot', '胡萝卜'],
  ['cabbage', '卷心菜'],
  ['tomato', '番茄'],
  ['cucumber', '黄瓜'],
  ['pepper', '辣椒'],
  ['eggplant', '茄子'],
  ['pea', '豌豆'],
  ['celery', '芹菜'],
  ['potato', '土豆'],
  ['onion', '洋葱'],
  ['bean', '豆角'],
  ['pumpkin', '南瓜'],
  ['broccoli', '西兰花'],
  ['cauliflower', '花椰菜'],
  ['asparagus', '芦笋'],
  ['artichoke', '洋蓟'],
  ['strawberry', '草莓'],
  ['grape', '葡萄'],
  ['watermelon', '西瓜'],
  ['melon', '甜瓜'],
  ['apple', '苹果'],
  ['pear', '梨'],
  ['cherry', '樱桃'],
  ['peach', '桃子'],
  ['lemon', '柠檬'],
  ['orange', '橙子'],
  ['banana', '香蕉'],
  ['mango', '芒果'],
  ['pineapple', '菠萝'],
  ['coconut', '椰子'],
  ['pomegranate', '石榴'],
  ['dragon_fruit', '火龙果'],
  ['sunflower', '向日葵'],
  ['tulip', '郁金香'],
  ['daisy', '雏菊'],
  ['carnation', '康乃馨'],
  ['rose', '玫瑰'],
  ['lily', '百合'],
  ['lavender', '薰衣草'],
  ['jasmine', '茉莉'],
  ['peony', '牡丹'],
  ['orchid', '兰花'],
  ['lotus', '莲花'],
  ['sakura', '樱花'],
  ['golden_wheat', '金麦'],
  ['blue_rose', '蓝玫瑰'],
  ['ginseng', '人参'],
  ['saffron', '藏红花'],
  ['truffle', '松露'],
  ['star_fruit', '杨桃'],
  ['snow_pear', '雪梨'],
  ['ice_flower', '冰晶花'],
  ['moon_grass', '月光草'],
  ['phoenix_fruit', '凤凰果'],
  ['dragon_pearl', '龙珠果'],
  ['eternal_bloom', '永恒之花'],
  ['quinoa', '藜麦', true],
  ['acai', '巴西莓', true],
  ['vanilla', '香荚兰', true],
  ['matsutake', '松茸', true],
  ['black_truffle', '黑松露', true],
  ['ghost_orchid', '幽灵兰', true],
  ['kadupul', '昙花', true],
  ['rafflesia', '大王花', true],
  ['cordyceps', '冬虫夏草', true],
  ['tian_shan_snow', '天山雪莲', true],
  ['christmas_snowbell_carrot', '雪铃胡萝卜'],
  ['christmas_holly_star_blossom', '冬青星花'],
  ['christmas_golden_bell_pumpkin', '金铃南瓜'],
  ['christmas_dragon_lantern_lily', '龙灯铃兰'],
  ['christmas_dragon_song_fruit', '龙吟圣果'],
];
const farmRarityMultiplier = { normal: 1, fine: 1.15, rare: 1.35, legend: 1.6 };
function farmCropRate(id, landLevel = 1) {
  const crop = farmCropEconomy[id];
  if (!crop || !crop.growth) return '';
  const base = crop.fixed ?? Math.max(2, Math.round(Math.max(2, Math.round(10 * Math.pow(crop.growth / 60, .6))) * (farmRarityMultiplier[crop.rarity] || 1)));
  const seedCost = Math.max(1, Math.round(base * .48));
  const land = Math.min(9, Math.max(1, Number(landLevel) || 1));
  const harvestBonus = [0, .02, .04, .06, .09, .12, .16, .21, .27][land - 1];
  const minutes = farmGrowthMinutes(id, land);
  const harvest = base * (1 + harvestBonus);
  const normalNet = harvest - seedCost;
  const doubleNet = harvest * 2 - seedCost - 15;
  return `（地Lv${land}｜普通净 ${(normalNet / minutes).toFixed(2)}/分｜双倍净 ${(doubleNet / minutes).toFixed(2)}/分）`;
}
function farmCropScore(id, landLevel = 1) {
  const crop = farmCropEconomy[id];
  if (!crop || !crop.growth) return -Infinity;
  const land = Math.min(9, Math.max(1, Number(landLevel) || 1));
  const bonus = [0, .02, .04, .06, .09, .12, .16, .21, .27][land - 1];
  const base = crop.fixed ?? Math.max(2, Math.round(Math.max(2, Math.round(10 * Math.pow(crop.growth / 60, .6))) * (farmRarityMultiplier[crop.rarity] || 1)));
  const seed = Math.max(1, Math.round(base * .48));
  const minutes = farmGrowthMinutes(id, land);
  const harvest = base * (1 + bonus);
  return Math.max((harvest - seed) / minutes, (harvest * 2 - seed - 15) / minutes);
}
function farmCropSelect(saved, defaultLabel, landLevel, eveningTime = null) {
  const [hour, minute] = (eveningTime || '23:00').split(':').map(Number);
  const start = hour * 60 + minute;
  const matchesWindow = id => {
    const growth = Math.round(farmGrowthMinutes(id, landLevel) * 60000);
    return start * 60000 + growth >= (1440 + 360) * 60000 && growth <= 12 * 60 * 60000;
  };
  const choices = [['', defaultLabel], ...farmCropOptions
    .filter(([id]) => eveningTime === null || matchesWindow(id))
    .sort((a, b) => farmCropScore(b[0], landLevel) - farmCropScore(a[0], landLevel))
    .map(([id, name, premium]) => [id, name + (premium ? '（会员）' : '') + farmCropRate(id, landLevel)])];
  const known = farmCropOptions.find(([id, name]) => saved === id || saved === name);
  const selected = known?.[0] || saved || '';
  if (!choices.some(([id]) => id === selected)) {
    const reason = farmGrowthMinutes(selected, landLevel) > 720 ? '生长超过 12 小时' : '预计早于次日 06:00 成熟';
    choices.push([selected, known ? known[1] + '（' + reason + '）' : '自定义：' + selected]);
  }
  return accountSelect(choices, selected);
}
function editFarm(account) {
  const settings = account?.settings || {};
  const writable = canEditFarm(account);
  const login = accountInput('text', account?.loginName, { required: true, maxLength: 100, readOnly: !!account });
  const password = accountInput('password', '', { required: !account?.hasPassword, maxLength: 256, autocomplete: 'new-password', placeholder: account?.hasPassword ? '留空则保留原密码' : '请输入农场密码' });
  const name = accountInput('text', account?.label, { required: true, maxLength: 100 });
  const enabled = accountInput('checkbox', account?.enabled ?? true);
  const proxyChoices = [['', '无代理'], ...farmProxies.map(item =>
    [item.id, `${item.label} · ${item.host}:${item.port}（已用 ${item.accountCount} 个账号 · ${item.status}）`])];
  if (account?.proxyId && !farmProxies.some(item => item.id === account.proxyId))
    proxyChoices.push([account.proxyId, '原代理节点已不可用']);
  const proxy = accountSelect(proxyChoices, account?.proxyId || '');
  const crop = farmCropSelect(settings.crop, '按脚本默认（会员藜麦／非会员金麦）', account?.landLevel);
  const autoTime = () => farmEveningTime(crop.value, account?.landLevel);
  const eveningTime = accountInput('time', autoTime(), { readOnly: true });
  const timeField = accountLabel('晚间切换（按 23:50 前成熟自动计算）', eveningTime);
  const eveningChoices = value => farmCropSelect(value, '按脚本默认（会员幽灵兰／非会员蓝玫瑰）', account?.landLevel, eveningTime.value);
  const eveningCrop = eveningChoices(settings.eveningCrop);
  crop.addEventListener('change', () => {
    eveningTime.value = autoTime();
    const updated = eveningChoices(eveningCrop.value);
    const selected = updated.value;
    eveningCrop.replaceChildren(...updated.children);
    eveningCrop.value = selected;
  });
  const double = accountInput('checkbox', settings.double);
  const gesture = accountInput('checkbox', settings.gesture);
  const harvestWait = accountInput('number', settings.harvestWait ?? 180, { min: 1, max: 300, required: true });
  const doubleWait = accountInput('number', settings.doubleWait ?? 10, { min: 1, max: 60, required: true });
  if (!writable) for (const control of [password, name, enabled, proxy, crop, eveningCrop, eveningTime, double, gesture, harvestWait, doubleWait]) control.disabled = true;
  const editor = detailForm('farm-detail', account ? (writable ? '编辑农场账号' : '查看农场配置') : '新增农场账号', writable ? async () => {
    const values = { loginName: login.value, password: password.value, label: name.value, enabled: enabled.checked,
      proxyId: proxy.value, revision: account?.revision,
      settings: { crop: crop.value, eveningCrop: eveningCrop.value,
        double: double.checked, gesture: gesture.checked, harvestWait: harvestWait.valueAsNumber, doubleWait: doubleWait.valueAsNumber } };
    await write(account ? 'admin/farm/' + account.id : 'admin/farm', account ? 'PUT' : 'POST', values);
    $('farm-detail').close();
    await refreshFarms();
    message('农场配置已保存');
  } : null);
  addFields(editor.form, editor.actions, accountLabel('农场登录账号', login), accountLabel('农场密码', password), accountLabel('备注', name), accountLabel('当前土地等级', `Lv${account?.landLevel || 1}`), accountLabel('启用托管', enabled),
    accountLabel('运行代理', proxy),
    accountLabel('默认作物', crop), accountLabel('晚间作物', eveningCrop), timeField,
    accountLabel('收菜前双倍', double), accountLabel('手势确认模式', gesture),
    accountLabel('成熟后等待上限（秒）', harvestWait), accountLabel('双倍后等待上限（秒）', doubleWait));
  const feedback = el('p', '', 'message'); feedback.id = 'farm-detail-feedback'; feedback.setAttribute('role', 'status');
  addFields(editor.form, editor.actions, feedback);
  if (account && ownerControls() && account.hasPassword) {
    const reveal = el('button', '查看已保存密码', 'table-action'); reveal.type = 'button';
    reveal.onclick = () => {
      revealFarmId = account.id;
      $('farm-password-confirm').value = '';
      $('farm-password-value').value = '';
      $('farm-password-confirm-label').hidden = false;
      $('farm-password-value-label').hidden = true;
      $('reveal-farm-password').hidden = false;
      $('copy-farm-password').hidden = true;
      $('farm-password-feedback').textContent = '';
      $('farm-password-dialog').showModal();
      $('farm-password-confirm').focus();
    };
    editor.actions.prepend(reveal);
  }
  editor.panel.showModal();
}
$('new-farm').onclick = () => editFarm();
$('farm-filter').oninput = renderFarmList;
$('farm-status-filter').onchange = renderFarmList;
$('close-farm-password').onclick = () => $('farm-password-dialog').close();
$('farm-password-dialog').addEventListener('close', () => {
  revealFarmId = '';
  $('farm-password-confirm').value = '';
  $('farm-password-value').value = '';
  $('farm-password-confirm-label').hidden = false;
  $('farm-password-value-label').hidden = true;
  $('reveal-farm-password').hidden = false;
  $('copy-farm-password').hidden = true;
  $('farm-password-feedback').textContent = '';
});
$('reveal-farm-password').onclick = () => run(async () => {
  if (!revealFarmId || !$('farm-password-confirm').value) {
    $('farm-password-feedback').textContent = '请输入后台密码。';
    return;
  }
  const result = await write('admin/farm/' + revealFarmId + '/password', 'POST', { currentPassword: $('farm-password-confirm').value });
  $('farm-password-value').value = result.password;
  $('farm-password-confirm').value = '';
  $('farm-password-confirm-label').hidden = true;
  $('farm-password-value-label').hidden = false;
  $('reveal-farm-password').hidden = true;
  $('copy-farm-password').hidden = false;
  $('farm-password-feedback').textContent = '验证成功，可复制密码。';
});
$('copy-farm-password').onclick = async () => {
  const input = $('farm-password-value');
  input.select(); input.setSelectionRange(0, input.value.length);
  try {
    await navigator.clipboard.writeText(input.value);
    $('farm-password-feedback').textContent = '已复制到剪贴板。';
  } catch {
    $('farm-password-feedback').textContent = '自动复制失败，已选中文本，请按 Ctrl+C 复制。';
  }
};

$('login').onsubmit = e => { e.preventDefault(); run(async () => { const r = await api('session', { method: 'POST', body: JSON.stringify({ username: $('username').value, password: $('password').value }) }); csrf = r.csrf; $('password').value = ''; await loggedIn(r.user); if (Object.keys(r.user.scopes).length) message('登录成功'); }); };
$('logout').onclick = () => { if (discard()) run(async () => { await write('session', 'DELETE', {}); dirty = false; location.reload(); }); };
$('change-password').onclick = () => { $('password-feedback').textContent = ''; $('password-dialog').showModal(); };
$('cancel-password').onclick = () => $('password-dialog').close();
$('password-dialog').addEventListener('close', () => { $('password-form').reset(); $('password-feedback').textContent = ''; });
$('password-form').onsubmit = e => {
  e.preventDefault();
  if ($('new-password').value !== $('confirm-password').value) { $('password-feedback').textContent = '两次输入的新密码不一致'; return; }
  run(async () => {
    await write('password', 'POST', { currentPassword: $('current-password').value, newPassword: $('new-password').value, confirmPassword: $('confirm-password').value });
    // 不刷新整页，保留尚未保存的文章；改密后重新登录再继续编辑。
    csrf = ''; $('password-dialog').close(); $('password').value = '';
    $('workspace').hidden = true; $('login').hidden = false; $('logout').hidden = true; $('change-password').hidden = true;
    message(`密码已修改，请使用新密码登录。${dirty ? '未保存的文章仍保留在当前页面。' : ''}`);
    $('password').focus();
  });
};
function resetPage() { listPage = 1; showList(); }
$('filter').oninput = resetPage;
for (const id of ['filter-category', 'status', 'sort', 'page-size']) $(id).onchange = resetPage;
$('list-filters').onsubmit = e => { e.preventDefault(); resetPage(); };
$('reset-filters').onclick = () => { $('filter').value = ''; $('filter-category').value = ''; $('status').value = ''; $('sort').value = 'updated'; resetPage(); };
$('list-prev').onclick = () => { listPage--; showList(); };
$('list-next').onclick = () => { listPage++; showList(); };
$('back-to-list').onclick = returnToList;
$('refresh').onclick = () => run(refresh);
for (const category of Guides.categories) {
  for (const id of ['category', 'filter-category']) { const option = el('option', category); option.value = category; $(id).append(option); }
}
// 分类选项就绪后恢复偏好；损坏 JSON 或存储不可用时沿用默认值。
try {
  const state = Guides.listState(JSON.parse(sessionStorage.getItem(listPreferenceKey)));
  for (const [id, key] of [['filter', 'query'], ['filter-category', 'category'], ['status', 'status'], ['sort', 'sort'], ['page-size', 'pageSize']]) $(id).value = state[key];
  listPage = state.page;
} catch {}
// 使用 Quill 的结构化文档，不保存编辑器 HTML；视频改为本地可控的 video 元素，禁用 iframe 嵌入。
const BlockEmbed = Quill.import('blots/block/embed');
class LocalVideo extends BlockEmbed {
  static blotName = 'video'; static tagName = 'VIDEO';
  static create(value) { const node = super.create(); node.setAttribute('src', Guides.safeUrl(value)); node.setAttribute('controls', ''); node.setAttribute('preload', 'metadata'); node.setAttribute('playsinline', ''); return node; }
  static value(node) { return node.getAttribute('src'); }
}
Quill.register(LocalVideo, true);
const rich = new Quill('#rich-editor', { theme: null, placeholder: '从这里开始写攻略，支持文字排版、图片、视频和链接…', formats: ['bold', 'italic', 'underline', 'strike', 'header', 'blockquote', 'list', 'link', 'image', 'video'], modules: { toolbar: false, history: { userOnly: true } } });
rich.root.setAttribute('role', 'textbox'); rich.root.setAttribute('aria-label', '攻略正文'); rich.root.setAttribute('aria-multiline', 'true');
rich.on('text-change', (_delta, _old, source) => { if (source === 'user') markDirty(); });
function selection() { return rich.getSelection(true) || { index: Math.max(0, rich.getLength() - 1), length: 0 }; }
function toolbarState() {
  const range = rich.getSelection(); if (!range) return;
  const formats = rich.getFormat(range);
  for (const button of document.querySelectorAll('[data-format]')) button.setAttribute('aria-pressed', String(!!formats[button.dataset.format]));
  $('heading').value = String(formats.header || 0);
  for (const type of ['bullet', 'ordered']) $(type).setAttribute('aria-pressed', String(formats.list === type));
}
rich.on('selection-change', toolbarState); rich.on('text-change', toolbarState);

function format(name, value) { const range = selection(); rich.setSelection(range); rich.format(name, value, 'user'); }
for (const button of document.querySelectorAll('[data-format]')) button.onclick = () => { const key = button.dataset.format; format(key, !rich.getFormat(selection())[key]); };
$('heading').onchange = () => format('header', Number($('heading').value) || false);
for (const type of ['bullet', 'ordered']) $(type).onclick = () => format('list', rich.getFormat(selection()).list === type ? false : type);
$('clean').onclick = () => { const range = selection(); rich.removeFormat(range.index, range.length || rich.getLength(), 'user'); };
$('undo').onclick = () => rich.history.undo(); $('redo').onclick = () => rich.history.redo();
$('insert-link').onclick = () => {
  const range = selection(), href = prompt('请输入链接地址（HTTP 或 HTTPS），留空可移除链接'); if (href === null) return;
  if (!href.trim()) return rich.format('link', false, 'user');
  const safe = Guides.safeUrl(href.trim()); if (!safe) return message('链接必须是完整的 HTTP(S) 地址');
  if (range.length) rich.formatText(range.index, range.length, 'link', safe, 'user');
  else { rich.insertText(range.index, safe, { link: safe }, 'user'); rich.setSelection(range.index + safe.length, 0); }
};
let mediaType = 'image', mediaRange = null;
for (const type of ['image', 'video']) $(`insert-${type}`).onclick = () => { mediaType = type; mediaRange = selection(); $('media-feedback').textContent = ''; $('media-title').textContent = type === 'image' ? '插入图片' : '插入视频'; $('media-file').accept = type === 'image' ? 'image/png,image/jpeg,image/gif,image/webp' : 'video/mp4,video/webm'; $('media-file').value = ''; $('media-url').value = ''; $('media-dialog').showModal(); };
$('cancel-media').onclick = () => $('media-dialog').close();
$('media-form').onsubmit = e => { e.preventDefault(); run(async () => {
  const file = $('media-file').files[0]; if (file && !file.type.startsWith(`${mediaType}/`)) throw new Error('请选择正确的文件类型');
  const src = file ? await upload(file) : Guides.safeUrl($('media-url').value.trim()); if (!src) throw new Error('请选择文件或填写有效资源地址');
  rich.insertEmbed(mediaRange.index, mediaType, src, 'user'); rich.setSelection(mediaRange.index + 1, 0); markDirty(); $('media-dialog').close(); message('已插入正文，请保存或发布');
}); };
// 旧版分块文档在打开时无损转换主要文字、链接和媒体，保存后统一为富文本格式。
function toDelta(blocks) {
  if (blocks.length === 1 && blocks[0].type === 'richtext') return { ops: blocks[0].ops };
  const ops = [];
  for (const b of blocks) {
    if (b.type === 'richtext') { ops.push(...b.ops); continue; }
    if (['image', 'video'].includes(b.type)) { ops.push({ insert: { [b.type]: b.url } }, { insert: '\n' }); if (b.text) ops.push({ insert: b.text + '\n' }); }
    else if (b.type === 'link') ops.push({ insert: b.text || b.url, attributes: { link: b.url } }, { insert: '\n' });
    else ops.push({ insert: b.text || '' }, { insert: '\n', ...(b.type === 'heading' ? { attributes: { header: 2 } } : b.type === 'quote' ? { attributes: { blockquote: true } } : {}) });
  }
  return { ops: ops.length ? ops : [{ insert: '\n' }] };
}
function values() { return { title: $('title').value, summary: $('summary').value, category: $('category').value, tags: $('tags').value.split(/[,，]/).map(x => x.trim()).filter(Boolean), cover: $('cover').value, blocks: [{ type: 'richtext', ops: rich.getContents().ops }] }; }
function openArticle(a, scroll = true) {
  current = a ? structuredClone(a) : null; dirty = false;
  const c = a?.draft || { title: '', summary: '', category: '新手入门', tags: [], cover: '', blocks: [{ type: 'paragraph', text: '' }] };
  $('list-view').hidden = true; $('editor-view').hidden = false; $('editor').hidden = false; $('editor-heading').textContent = a ? '编辑攻略' : '新建攻略'; $('state').textContent = a ? labels[a.status] : '未保存';
  for (const name of ['title', 'summary', 'category', 'cover']) $(name).value = c[name]; $('tags').value = c.tags.join(', '); $('cover-file').value = '';
  rich.setContents(toDelta(c.blocks), 'silent'); rich.history.clear(); $('heading').value = '0'; saveState();
  $('publication-note').textContent = a?.live && a.status !== 'published' ? '旧版仍在前台展示，点击发布后才会更新。' : '';
  $('publish').hidden = false; $('unpublish').hidden = !a?.live; $('delete').hidden = !a || !!a.live;
  $('history').replaceChildren(); for (const event of [...(a?.history || [])].reverse()) $('history').append(el('li', `${date(event.at)} · ${actionLabels[event.action] || event.action}`)); showList();
  if (scroll) $('editor-view').scrollIntoView({ block: 'start' });
}
$('new').onclick = () => { if (discard()) { openArticle(null); } };
$('editor').addEventListener('input', markDirty);
async function save() { const c = values(); const result = current ? await write(`admin/articles/${current.id}`, 'PUT', { ...c, version: current.version }) : await write('admin/articles', 'POST', c); openArticle(result, false); await refresh(); message('草稿已保存'); }
$('editor').onsubmit = e => { e.preventDefault(); run(save); };
async function performArticleAction(action, article = current, fromList = false) {
  if (!fromList) {
    if (action === 'publish' && (!current || dirty)) await save();
    if (!current) throw new Error('请先保存草稿');
    if (dirty) throw new Error('请先保存修改');
    article = current;
  }
  const title = article.draft.title;
  if (!confirm({ publish: `确认发布《${title}》？内容将对所有访客公开。`, unpublish: `确认下架《${title}》？前台将无法阅读。`, delete: `确认永久删除《${title}》？` }[action])) return;
  // 保留列表所见版本号；其他设备修改后返回冲突，不能悄悄对新版执行下架或删除。
  const result = await write(`admin/articles/${article.id}${action === 'delete' ? '' : `/${action}`}`, action === 'delete' ? 'DELETE' : 'POST', { version: article.version });
  if (!fromList) {
    if (action === 'delete') { current = null; dirty = false; $('editor-view').hidden = true; $('list-view').hidden = false; }
    else openArticle(result, false);
  }
  await refresh(); message({ publish: '文章已发布', unpublish: '文章已下架', delete: '文章已删除' }[action]);
}
for (const action of ['publish', 'unpublish', 'delete']) $(action).onclick = () => run(() => performArticleAction(action));
async function upload(file) {
  if (!file) throw new Error('请选择文件');
  const max = file.type.startsWith('video/') ? 50 : 10;
  if (file.size > max * 1024 * 1024) throw new Error(`文件超过 ${max} MB`);
  message('正在上传，请稍候…');
  const result = await api('media', { method: 'POST', headers: { 'Content-Type': file.type, 'X-CSRF-Token': csrf }, body: file }); message('上传完成，请保存草稿'); return result.url;
}
$('cover-file').onchange = () => run(async () => { $('cover').value = await upload($('cover-file').files[0]); markDirty(); });
$('preview').onclick = () => { render(values(), $('preview-article')); $('preview-dialog').showModal(); };
$('close-preview').onclick = () => $('preview-dialog').close();
api('session').then(async r => { csrf = r.csrf; await loggedIn(r.user); }).catch(e => { $('login').hidden = false; $('workspace').hidden = true; if (e.status !== 401) message(e.message); });
