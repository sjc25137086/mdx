'use strict';
(() => {
  const root = $('lottery-body');
  const endpoint = 'admin/lottery';
  let state;
  const button = (text, click, cls) => {
    const node = el('button', text, cls);
    node.type = 'button';
    node.onclick = click;
    return node;
  };
  const check = () => {
    const node = el('input');
    node.type = 'checkbox';
    return node;
  };
  async function workbook() {
    if (!window.ExcelJS) await new Promise((resolve, reject) => {
      const script = el('script');
      script.src = '/guides/admin/exceljs.js';
      script.onload = resolve;
      script.onerror = () => reject(new Error('Excel 组件加载失败，请重试'));
      document.head.append(script);
    });
    return new ExcelJS.Workbook();
  }
  async function importRows(file, people) {
    if (file.size > 5242880) throw new Error('文件不能超过 5 MB');
    let rows = [];
    if (/\.xlsx$/i.test(file.name)) {
      const book = await workbook();
      await book.xlsx.load(await file.arrayBuffer());
      book.worksheets[0].eachRow(row => {
        if (row.actualCellCount > 2) throw new Error('请只保留两列');
        rows.push([row.getCell(1).text, row.getCell(2).text]);
      });
    } else {
      rows = (await file.text()).split(/\r?\n/).map(line => line.split(/[,，\t]/));
    }
    rows = rows.map(row => row.map(s => s.trim().replace(/^"(.*)"$/, '$1'))).filter(row => row.some(Boolean));
    if (people ? /^(姓名|名字|昵称|姓名或编号)$/.test(rows[0]?.[0]) : /^(礼物|奖品|礼物名称|奖品名称)$/.test(rows[0]?.[0])) rows.shift();
    if (!rows.length || rows.some(row => row.length > 2 || row.some(s => /[,，\t\r\n]/.test(s)))) throw new Error('请按示例填写文件，每行最多两列');
    return rows.map(row => row.join(',')).join('\n');
  }

  function editor(key, restore) {
    const people = key === 'members';
    const panel = el('div', undefined, 'panel management-panel draw-edit');
    const input = el('textarea'), file = el('input'), error = el('p', '', 'muted');
    input.rows = 8;
    input.placeholder = people ? '小李,一组\n小王,一组\n小李,二组' : '保温杯,3\n蓝牙耳机,2';
    input.value = state[key].filter(row => people || row[1]).map(row => row.join(',')).join('\n');
    file.type = 'file';
    file.accept = '.xlsx,.csv,.txt';
    file.onchange = async () => {
      if (!file.files.length) return;
      save.disabled = true;
      try {
        const text = await importRows(file.files[0], people);
        input.value = [input.value.trim(), text].filter(Boolean).join('\n');
        error.textContent = '已追加到末尾，请核对并保存。';
      } catch (e) { error.textContent = '导入失败，' + e.message; }
      finally { save.disabled = false; file.value = ''; }
    };
    const close = () => { panel.remove(); for (const item of root.children) item.hidden = false; };
    const save = button('保存清单', () => run(async () => {
      try {
        const rows = input.value.split(/\r?\n/).filter(s => s.trim()).map((s, i) => {
          const [name, value, ...rest] = s.split(/[,，\t]/).map(v => v.trim());
          if (!name || rest.length || (!people && value && !/^[1-9]\d*$/.test(value))) throw new Error('请检查第 ' + (i + 1) + ' 行的格式');
          return [name, people ? value || '默认组' : Number(value || 1)];
        });
        if (!rows.length && !confirm('确定清空这份清单？历史记录会保留。')) return;
        state = await write(endpoint, 'POST', { action: key, rows, revision: state.revision });
        renderDraw(restore());
        message('清单已保存');
      } catch (e) { error.textContent = e.message; if (e.status === 401) throw e; }
    }), 'primary');
    panel.append(el('h2', people ? '编辑参与名单' : '编辑剩余库存'),
      el('p', people ? '每行填写「姓名,分组」，省略分组时归入默认组。同名不同人请加编号。' : '每行填写「礼物,剩余数量」，数量默认 1。同名礼物合并计数，已抽完的礼物不列出。'),
      el('p', '支持直接输入、粘贴或追加导入 Excel（.xlsx 首张表）、CSV、TXT。保存时以文本框为准，最多 10000 行。', 'muted'),
      file, input, error, save, button('取消', close));
    for (const item of root.children) item.hidden = true;
    root.append(panel);
    input.focus();
  }

  function history() {
    const panel = el('div', undefined, 'panel management-panel');
    panel.append(el('h2', '中奖记录'));
    if (!state.rounds.length) panel.append(el('p', '抽奖后，中奖人、所属分组和礼物会显示在这里。', 'muted'));
    state.rounds.slice().reverse().forEach((round, i) => {
      const item = el('details');
      item.append(el('summary', '第 ' + (state.rounds.length - i) + ' 轮 · ' + round.participants + ' 人参与 · ' + round.winners.length + ' 人中奖　' + date(round.time)));
      const show = () => {
        if (!item.open || item.children.length > 1) return;
        const list = el('div', undefined, 'draw-list');
        for (const [name, groups, gift] of round.winners) {
          const row = el('div', undefined, 'draw-row');
          row.append(el('strong', name), el('span', groups, 'muted'), el('b', gift));
          list.append(row);
        }
        item.append(list);
      };
      item.ontoggle = show;
      item.open = !i;
      show();
      panel.append(item);
    });
    return panel;
  }

  function renderDraw(previous = {}) {
    $('lottery-export').disabled = !state.rounds.length;
    const columns = el('div', undefined, 'draw-columns');
    const choices = [], prizes = [], groups = new Map();
    const summary = el('strong'), hint = el('span'), start = button('开始抽奖', draw, 'primary');
    function card(title, key, empty) {
      const box = el('div', undefined, 'panel management-panel'), head = el('div', undefined, 'section-head');
      head.append(el('h2', title), button('导入 / 编辑', () => editor(key, () => ({
        members: new Set(selected().map(i => i.index)),
        gifts: new Map(picked().map(i => [i.name, i.num.value])),
        edited: key
      }))));
      box.append(head);
      columns.append(box);
      if (!state[key].length) box.append(el('p', empty, 'muted'));
      const list = el('div', undefined, 'draw-list');
      box.append(list);
      return list;
    }
    const people = card('参与名单', 'members', '导入名单或输入姓名和分组，再勾选整组或个人。');
    state.members.forEach(([name, group], index) => {
      if (!groups.has(group)) {
        const block = el('details'), head = el('summary'), toggle = check(), count = el('span', '', 'muted');
        toggle.setAttribute('aria-label', '全选' + group);
        head.append(toggle, document.createTextNode(group + ' '), count);
        block.append(head);
        people.append(block);
        const items = [];
        toggle.onchange = () => { for (const item of items) item.box.checked = toggle.checked; update(); };
        groups.set(group, { block, toggle, count, items });
      }
      const groupData = groups.get(group), label = el('label'), box = check();
      box.checked = previous.edited === 'gifts' && previous.members.has(index);
      const item = { name, index, box };
      choices.push(item);
      groupData.items.push(item);
      box.onchange = update;
      label.append(box, document.createTextNode(name));
      groupData.block.append(label);
    });
    const gifts = card('本轮礼物', 'gifts', '添加礼物和库存，再设置本轮每种礼物抽几份。');
    state.gifts.forEach(([name, left], index) => {
      const row = el('div', undefined, 'draw-row'), label = el('label'), box = check(), num = el('input');
      num.type = 'number'; num.min = 1; num.max = left; num.value = left ? 1 : 0;
      num.setAttribute('aria-label', name + '本轮数量');
      box.disabled = num.disabled = !left;
      if (previous.edited === 'members' && previous.gifts.has(name)) {
        box.checked = true;
        num.value = previous.gifts.get(name);
      }
      box.onchange = update;
      num.oninput = () => { box.checked = true; update(); };
      label.append(box, document.createTextNode(name));
      row.append(label, el('small', '剩余 ' + left, 'muted'), num);
      gifts.append(row);
      prizes.push({ box, num, index, name });
    });
    const selected = () => choices.filter(i => i.box.checked);
    const picked = () => prizes.filter(i => i.box.checked);
    function update() {
      for (const { items, toggle, count } of groups.values()) {
        const n = items.filter(i => i.box.checked).length;
        toggle.checked = n === items.length;
        toggle.indeterminate = n > 0 && !toggle.checked;
        count.textContent = n + ' / ' + items.length;
      }
      const n = new Set(selected().map(i => i.name)).size;
      const total = picked().reduce((sum, i) => sum + Number(i.num.value), 0);
      const invalid = picked().some(i => !i.num.value || !i.num.validity.valid);
      summary.textContent = '第 ' + (state.rounds.length + 1) + ' 轮　' + n + ' 人参与 · ' + total + ' 份礼物';
      hint.textContent = invalid ? '请填写库存范围内的正整数' : total > n ? '礼物份数超过参与人数' : '跨组同名合并，每人每轮最多中一次，可跨轮中奖';
      start.disabled = invalid || !total || total > n;
    }
    function draw() {
      if (!confirm(summary.textContent + '\n' + picked().map(i => i.name + ' × ' + i.num.value).join('，') + '\n确认抽取并扣减库存？')) return;
      run(async () => {
        state = await write(endpoint, 'POST', { action: 'draw', revision: state.revision,
          members: selected().map(i => i.index), gifts: picked().map(i => ({ index: i.index, count: Number(i.num.value) })) });
        renderDraw();
        message('第 ' + state.rounds.length + ' 轮已完成，中奖记录已保存');
        root.lastElementChild.scrollIntoView({ block: 'nearest' });
      });
    }
    const bar = el('div', undefined, 'draw-bar');
    bar.append(summary, hint, start);
    root.replaceChildren(columns, bar, history());
    update();
  }

  $('lottery-export').onclick = () => run(async () => {
    const book = await workbook();
    const sheet = book.addWorksheet('抽奖结果', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = ['轮次', '抽奖时间（北京时间）', '参与人数', '中奖人', '参与分组', '礼物', '数量'].map((header, i) => ({ header, width: [10, 28, 14, 24, 32, 28, 10][i] }));
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2854AB' } };
    sheet.autoFilter = 'A1:G1';
    state.rounds.forEach((r, i) => {
      for (const winner of r.winners) sheet.addRow([i + 1, date(r.time), r.participants, ...winner, 1]);
    });
    const link = el('a');
    link.href = URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()]));
    link.download = '魔道轩抽奖结果-' + state.rounds.length + '轮.xlsx';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  });
  window.refreshLottery = async () => {
    root.replaceChildren();
    $('lottery-export').disabled = true;
    state = await api(endpoint);
    renderDraw();
  };
})();
