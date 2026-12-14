"""为已固定摘要的浏览器引擎恢复 rAF 帧调度；不升级引擎或修改游戏规则。"""
from pathlib import Path
import gzip
import hashlib
import json

ROOT = Path(__file__).resolve().parent.parent
GAME = ROOT / 'apps/kof-game/public/game'
ORIGINAL_SHA256 = '66b4165cfb44a6f876b9ccaed52c85632d011fc28b45c7920983fb5aafc8f0ad'
LABEL_OFFSET = 16449657
OLD_LABEL = b'WebGL 2'
NEW_LABEL = b'OpenGL2'


def patch_engine(data):
    # 上游 await() 只在名称以 OpenGL 开头时调用已有 SwapBuffers/rAF。
    # 浏览器后端名 WebGL 2 落入空的 Await()，主线程持续赶帧而不能及时显示。
    # 等长替换仅改变该后端的调度分类；校验整个输入，拒绝套用到其他编译版本。
    expected = bytearray(data)
    if expected[LABEL_OFFSET:LABEL_OFFSET + len(NEW_LABEL)] == NEW_LABEL:
        expected[LABEL_OFFSET:LABEL_OFFSET + len(OLD_LABEL)] = OLD_LABEL
    if hashlib.sha256(expected).hexdigest() != ORIGINAL_SHA256:
        raise ValueError('引擎摘要不匹配，禁止对未知 WASM 应用兼容补丁')
    if expected.count(OLD_LABEL) != 1:
        raise ValueError('渲染器标签不唯一')
    expected[LABEL_OFFSET:LABEL_OFFSET + len(OLD_LABEL)] = NEW_LABEL
    return bytes(expected)


def main():
    wasm = GAME / 'engine.wasm'
    patched = patch_engine(wasm.read_bytes())
    wasm.write_bytes(patched)
    # mtime 固定为零，确保原始和 gzip 两条启动路径以及重复构建完全一致。
    (GAME / 'engine.wasm.gz').write_bytes(gzip.compress(patched, compresslevel=9, mtime=0))
    manifest_path = GAME / 'engine-fs/manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    # 引擎独立版本避免重新下载未改动的场景/UI，并参与联机 Build ID 拒绝新旧混用。
    manifest['engineStamp'] = hashlib.sha256(patched).hexdigest()[:12]
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print(json.dumps({'sha256': hashlib.sha256(patched).hexdigest(), 'offset': LABEL_OFFSET, 'bytes': len(patched)}))


if __name__ == '__main__':
    main()
