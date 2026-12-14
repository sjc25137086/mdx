const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const zlib = require('node:zlib');
const root = path.resolve(__dirname, '../..');
const game = path.join(root, 'apps/kof-game/public/game');
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const wasm = fs.readFileSync(path.join(game, 'engine.wasm'));
const original = Buffer.from(wasm);
assert.equal(wasm.subarray(16449657, 16449664).toString(), 'OpenGL2');
original.write('WebGL 2', 16449657, 'ascii');
// 整体摘要证明补丁没有顺带改动指令、人物规则或其他二进制区段。
assert.equal(hash(original), '66b4165cfb44a6f876b9ccaed52c85632d011fc28b45c7920983fb5aafc8f0ad');
assert.deepEqual(zlib.gunzipSync(fs.readFileSync(path.join(game, 'engine.wasm.gz'))), wasm);
assert.equal(JSON.parse(fs.readFileSync(path.join(game, 'engine-fs/manifest.json'))).engineStamp, hash(wasm).slice(0,12));

const {stripTypeScriptTypes} = require('node:module');
const js = stripTypeScriptTypes(fs.readFileSync(path.join(root, 'apps/kof-game/src/lib/fight-fps.ts'), 'utf8'))
  .replace(/^export /gm, '') + '\nexports.installFightFpsMonitor = installFightFpsMonitor;';
let now = 1000;
class Canvas {
  constructor(id) {
    this.id = id;
    this.gl = {FRAMEBUFFER: 0x8d40, DRAW_FRAMEBUFFER: 0x8ca9, READ_FRAMEBUFFER: 0x8ca8,
      bindFramebuffer() {}, drawArrays() {}};
  }
  getContext() { return this.gl; }
}
const raf = () => {};
const sandbox = {exports: {}, window: {requestAnimationFrame: raf}, HTMLCanvasElement: Canvas,
  performance: {now: () => now}, setInterval: () => 0, console, navigator: {}};
vm.runInNewContext(js, sandbox);
sandbox.exports.installFightFpsMonitor();
assert.equal(sandbox.window.requestAnimationFrame, raf, '不能把 UI 的 rAF 当成引擎画面');
new Canvas('probe').getContext('webgl2').drawArrays(5,0,4);
assert.equal(sandbox.window.__fightPerf().frames, 0);
const gl = new Canvas('ikemen-canvas').getContext('webgl2');
gl.bindFramebuffer(gl.FRAMEBUFFER, {});
gl.drawArrays(5,0,4);
assert.equal(sandbox.window.__fightPerf().frames, 0, '离屏合成不应增加帧数');
gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
gl.bindFramebuffer(gl.READ_FRAMEBUFFER, {});
gl.drawArrays(5,0,4);
now += 20;
gl.drawArrays(5,0,4);
assert.equal(sandbox.window.__fightPerf().frames, 2);
assert.equal(sandbox.window.__fightPerf().p90Delta, 20);
now += 6000;
assert.equal(sandbox.window.__fightPerf().fps5, 0, '停止绘制后旧样本必须过期');

console.log('PASS KOF 帧调度二进制边界、gzip 一致性与真实画面帧率统计');
