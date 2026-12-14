// 引擎的离线输入使用编译时键位，不能仅靠 config.ini 改键；同屏模式在浏览器入口转换。
const LOCAL_KEYS: Readonly<Record<string, string>> = {
  KeyW: 'ArrowUp', KeyS: 'ArrowDown', KeyA: 'ArrowLeft', KeyD: 'ArrowRight',
  KeyR: 'KeyA', KeyT: 'KeyS', KeyY: 'KeyD',
  KeyF: 'KeyZ', KeyG: 'KeyX', KeyH: 'KeyC', Space: 'Enter',
  ArrowUp: 'KeyI', ArrowDown: 'KeyK', ArrowLeft: 'KeyJ', ArrowRight: 'KeyL',
  KeyU: 'KeyR', KeyI: 'KeyT', KeyO: 'KeyY',
  KeyJ: 'KeyF', KeyK: 'KeyG', KeyL: 'KeyH',
  Numpad4: 'KeyR', Numpad5: 'KeyT', Numpad6: 'KeyY',
  Numpad1: 'KeyF', Numpad2: 'KeyG', Numpad3: 'KeyH',
  Enter: 'ShiftRight', NumpadEnter: 'ShiftRight', ShiftRight: 'ShiftRight',
};

export function isLocalVersus(params: Pick<URLSearchParams, 'get'>): boolean {
  // 兼容旧的双人链接，同时排除练习、电脑、闯关和联机，避免改变这些模式的既有操作。
  return !params.get('net') && !!params.get('p1') && !!params.get('p2') &&
    (params.get('qmode') || 'quickvs') === 'quickvs' &&
    (params.get('training') || '0') === '0' &&
    (params.get('p1ai') || '0') === '0' && (params.get('p2ai') || '0') === '0';
}

export function installLocalVersusKeys(win: Window = window, doc: Document = document): () => void {
  const physical = new Set<string>();
  const held = new Map<string, number>();
  const fire = (type: 'keydown' | 'keyup', code: string) => {
    const key = code.startsWith('Key') ? code.slice(3).toLowerCase() : code === 'ShiftRight' ? 'Shift' : code;
    // 引擎监听 document；发到 window 不会向下传播。合成事件不再转换，触控层也可继续发送原生键位。
    doc.dispatchEvent(new KeyboardEvent(type, {code, key, bubbles: true, cancelable: true, composed: true}));
  };
  const releaseAll = () => {
    physical.clear();
    for (const code of held.keys()) fire('keyup', code);
    held.clear();
  };
  const onKey = (event: KeyboardEvent) => {
    if (!event.isTrusted) return;
    const code = event.code;
    const mapped = LOCAL_KEYS[code];
    // 阻止原键继续落入另一人的旧键位，也屏蔽原生字母快捷键；Escape、功能键仍交给引擎。
    if (!mapped && !code.startsWith('Key') && !code.startsWith('Numpad')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!mapped) return;
    if (event.type === 'keydown') {
      if (event.repeat || physical.has(code)) return;
      physical.add(code);
      const count = held.get(mapped) || 0;
      held.set(mapped, count + 1);
      if (!count) fire('keydown', mapped);
    } else if (physical.delete(code)) {
      // 字母区和数字区可以同时按住同一招式；松开其中一个不能误释放仍按着的另一个。
      const count = (held.get(mapped) || 1) - 1;
      if (count) held.set(mapped, count);
      else { held.delete(mapped); fire('keyup', mapped); }
    }
  };
  const onVisibility = () => { if (doc.hidden) releaseAll(); };
  win.addEventListener('keydown', onKey, true);
  win.addEventListener('keyup', onKey, true);
  win.addEventListener('blur', releaseAll);
  doc.addEventListener('visibilitychange', onVisibility);
  return () => {
    // 切页、失焦或退出时成对释放，避免返回后人物持续移动；先释放再拆监听。
    releaseAll();
    win.removeEventListener('keydown', onKey, true);
    win.removeEventListener('keyup', onKey, true);
    win.removeEventListener('blur', releaseAll);
    doc.removeEventListener('visibilitychange', onVisibility);
  };
}
