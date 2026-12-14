'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {stripTypeScriptTypes} = require('node:module');
const root = path.resolve(__dirname, '../..');
const source = stripTypeScriptTypes(fs.readFileSync(path.join(root, 'apps/kof-game/src/lib/local-versus-keys.ts'), 'utf8'))
  .replace(/^export /gm, '') + '\nexports.install=installLocalVersusKeys;exports.enabled=isLocalVersus;';
const events = [];
const surface = () => ({
  listeners: new Map(), hidden: false,
  addEventListener(name, fn) { if (!this.listeners.has(name)) this.listeners.set(name, new Set()); this.listeners.get(name).add(fn); },
  removeEventListener(name, fn) { this.listeners.get(name)?.delete(fn); },
  dispatchEvent(event) { events.push([event.type, event.code]); },
  emit(name, event) { for (const fn of this.listeners.get(name) || []) fn(event); },
});
const win = surface(), doc = surface();
const context = {exports: {}, KeyboardEvent: class { constructor(type, init) { Object.assign(this, init, {type, isTrusted: false}); } }};
vm.runInNewContext(source, context);
const {install, enabled} = context.exports;
const local = {p1: 'kyo', p2: 'iori'};
const params = overrides => new URLSearchParams({...local, ...overrides});
assert(enabled(params({local2p: '1'})));
assert(enabled(params({p2ai: '0'})), 'old two-human URLs remain usable');
for (const values of [{net: '1'}, {net: 'direct'}, {training: '1'}, {p2ai: '5'}, {p1ai: '8'}, {qmode: 'arcade'}, {p1: ''}]) {
  assert(!enabled(params(values)), `other mode must retain existing controls: ${JSON.stringify(values)}`);
}
const cleanup = install(win, doc);
function key(type, code, extra = {}) {
  let prevented = false, stopped = false;
  win.emit(type, {type, code, isTrusted: true, preventDefault() { prevented = true; }, stopImmediatePropagation() { stopped = true; }, ...extra});
  return {prevented, stopped};
}
const down = code => key('keydown', code), up = code => key('keyup', code);
for (const [physical, native] of Object.entries({KeyW:'ArrowUp',KeyS:'ArrowDown',KeyA:'ArrowLeft',KeyD:'ArrowRight',
  KeyR:'KeyA',KeyT:'KeyS',KeyY:'KeyD',KeyF:'KeyZ',KeyG:'KeyX',KeyH:'KeyC',Space:'Enter',
  ArrowUp:'KeyI',ArrowDown:'KeyK',ArrowLeft:'KeyJ',ArrowRight:'KeyL',
  KeyU:'KeyR',KeyI:'KeyT',KeyO:'KeyY',KeyJ:'KeyF',KeyK:'KeyG',KeyL:'KeyH',
  Numpad4:'KeyR',Numpad5:'KeyT',Numpad6:'KeyY',Numpad1:'KeyF',Numpad2:'KeyG',Numpad3:'KeyH',
  Enter:'ShiftRight',NumpadEnter:'ShiftRight',ShiftRight:'ShiftRight'})) {
  assert.deepEqual(down(physical), {prevented:true,stopped:true});
  up(physical);
  assert.deepEqual(events.splice(0), [['keydown',native],['keyup',native]]);
}
down('KeyD'); down('ArrowLeft'); down('KeyR'); down('KeyU');
assert.deepEqual(events.splice(0), [['keydown','ArrowRight'],['keydown','KeyJ'],['keydown','KeyA'],['keydown','KeyR']], 'both players can move and punch simultaneously');
win.emit('blur');
assert.equal(events.splice(0).filter(e=>e[0]==='keyup').length,4);
down('KeyU'); down('Numpad4'); key('keydown','KeyU',{repeat:true}); up('KeyU');
assert.deepEqual(events.splice(0),[['keydown','KeyR']], 'an alias release and key repeat cannot interrupt a held move');
up('Numpad4'); assert.deepEqual(events.splice(0),[['keyup','KeyR']]);
assert.deepEqual(key('keydown','KeyW',{isTrusted:false}),{prevented:false,stopped:false});
assert.equal(events.length,0,'synthetic native/touch input must not recurse');
assert.deepEqual(down('KeyZ'),{prevented:true,stopped:true});
assert.equal(events.length,0,'unused old native keys cannot control the wrong player');
assert.deepEqual(down('Escape'),{prevented:false,stopped:false});
down('KeyA'); doc.hidden=true; doc.emit('visibilitychange');
assert.deepEqual(events.splice(0),[['keydown','ArrowLeft'],['keyup','ArrowLeft']]);
down('KeyD'); cleanup(); cleanup();
assert.deepEqual(events.splice(0),[['keydown','ArrowRight'],['keyup','ArrowRight']]);
for (const target of [win,doc]) for (const listeners of target.listeners.values()) assert.equal(listeners.size,0);
console.log('拳皇同屏键位：双人分区、数字区别名、并发/重复、失焦释放与模式隔离通过');
