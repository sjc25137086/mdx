"use strict";
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const publicDir = path.join(__dirname, '../../apps/dice-game/public');
const source = fs.readFileSync(path.join(publicDir, 'index.js'), 'utf8');
function boot({saved = null, search = '', pathname = '/dice/index.html', response, reject = false} = {}) {
  const stored = new Map(saved === null ? [] : [['dicePlayer', saved]]);
  const elements = new Map();
  const calls = [];
  const element = id => {
    if (!elements.has(id)) elements.set(id, {value:'', hidden:true, listeners:{}, focused:false, selected:false,
      addEventListener(event, handler) {this.listeners[event] = handler;}, focus() {this.focused = true;}, select() {this.selected = true;}});
    return elements.get(id);
  };
  const location = {pathname, search, href:''};
  vm.runInNewContext(source, {
    location, URLSearchParams,
    document:{getElementById:element, querySelectorAll:() => []},
    localStorage:{getItem:key => stored.get(key) ?? null, setItem:(key,value) => stored.set(key,value)},
    fetch:async (url, options) => {calls.push({url, options}); if (reject) throw new Error('offline'); return {json:async () => response};}
  });
  return {stored, element, location, calls};
}
(async () => {
  const old = JSON.stringify({nickname:'old', gamesPlayed:4});
  let page = boot({saved:old});
  assert.equal(page.location.href, 'rooms.html');
  page = boot({saved:old, search:'?changeNickname=1', response:{ok:true, player:{nickname:'new'}}});
  assert.equal(page.location.href, '');
  assert.equal(page.element('nickname-input').value, 'old');
  assert.equal(page.element('nickname-input').selected, true);
  assert.equal(page.stored.get('dicePlayer'), old);
  assert.equal(page.calls.length, 0);
  page.element('nickname-input').value = ' new ';
  await page.element('enter-btn').listeners.click();
  assert.equal(page.calls[0].url, '/dice/api/player');
  assert.equal(JSON.parse(page.calls[0].options.body).nickname, 'new');
  assert.equal(JSON.parse(page.stored.get('dicePlayer')).nickname, 'new');
  assert.equal(page.location.href, 'rooms.html');
  for (const options of [{reject:true}, {response:{ok:false,error:'unavailable'}}]) {
    page = boot({saved:old, search:'?changeNickname=1', ...options});
    page.element('nickname-input').value = 'new';
    await page.element('enter-btn').listeners.click();
    assert.equal(page.location.href, '');
    assert.equal(page.stored.get('dicePlayer'), old);
    assert.equal(page.element('enter-btn').disabled, false);
    assert.equal(page.element('error-tip').hidden, false);
  }
  for (const saved of [null, '{invalid']) {
    page = boot({saved, search:'?changeNickname=1'});
    assert.equal(page.location.href, '');
    await page.element('enter-btn').listeners.click();
    assert.equal(page.calls.length, 0);
  }
  page = boot({pathname:'/index.html', search:'?changeNickname=1', response:{ok:true,player:{nickname:'root'}}});
  page.element('nickname-input').value = 'root';
  await page.element('enter-btn').listeners.click();
  assert.equal(page.calls[0].url, '/api/player');
  assert.match(fs.readFileSync(path.join(publicDir,'rooms.html'),'utf8'), /href="index\.html\?changeNickname=1"/);
  assert.match(fs.readFileSync(path.join(publicDir,'index.html'),'utf8'), /index\.js\?v=20261129-nickname/);
  console.log('PASS: nickname editing, auto entry, successful submit, failure recovery, missing/corrupt storage, root/subpath routing, and link/cache integration');
})().catch(error => {console.error(error); process.exitCode = 1;});
