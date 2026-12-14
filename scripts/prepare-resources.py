"""把用户确认的四份脚本按版本收录到静态资源区，不执行脚本、不连接游戏。"""
from pathlib import Path
import argparse
import sys
import hashlib
import json
import re

sys.stdout.reconfigure(encoding='utf-8')

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument('--source', type=Path, default=ROOT.parent / 'mdx-scripts')
args = parser.parse_args()
target = ROOT / 'apps/site/resources'
variants = [
    ('territory', '地盘独立版', '端午七福猫-地盘独立版.user.js', '只需要抢地盘助手', '区域报名、单格攻打、主人血量限制、黑名单、自动补体力及保护期休眠。'),
    ('farm', '农场独立版', '端午七福猫-农场独立版.user.js', '只需要农场助手', '自动收菜补种、双倍、晚间补种、收益统计、手势确认与异常退避。'),
    ('farm-territory', '农场＋地盘版', '端午七福猫-农场与地盘独立版.user.js', '同时使用农场和地盘', '保留两个完整模块与面板切换栏，不包含其他业务模块。'),
    ('integrated', '综合整合版', '端午七福猫-综合整合版-世界BOSS竞价-地盘血量攻打设置.user.js', '需要完整工具集合', '综合面板、魂珠、拍卖、世界 BOSS 竞价、日常、农场、地盘及其他已整合模块。'),
    ('friend-fight', '乐斗独立版', '端午七福猫-乐斗独立版.user.js', '只需要好友乐斗助手', '批量挑战好友，体力不足时回背包补药后继续，逐场标注早死早超生并保存战报。'),
]
resources = []
for key, title, filename, audience, description in variants:
    raw = (args.source / filename).read_bytes()
    source = raw.decode('utf-8')
    version = re.search(r'^// @version\s+(\S+)', source, re.M).group(1)
    assert re.fullmatch(r'[0-9.]+', version)
    relative = f'downloads/{version}/{key}.user.js'
    destination = target / relative
    # 版本路径已经公开后不能静默覆盖；内容变更应先在源项目提升版本号。
    if destination.exists() and destination.read_bytes() != raw:
        raise ValueError(f'同版本文件内容不同，拒绝覆盖：{relative}')
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(raw)
    resources.append(dict(id=key, title=title, source=filename, audience=audience, description=description, version=version, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest(), url='/resources/' + relative))

protection_fix = (
    '修复自身保护期结束并刷新后，页面暂时读不到地盘归属时仍持续暂停的问题。'
    '若页面仍显示保护状态，脚本会继续等待。'
)
release_history = {
    'friend-fight': [
        ('2026.12.09.2', '逐场记录回合数，在胜率汇总中显示平均每局回合数和早死早超生触发总次数。'),
        ('2026.12.09.1', '首次收录乐斗独立版，支持途中补药续战、胜率统计和早死早超生标注。'),
    ],
    'territory': [
        ('2026.12.08.2', '修复地盘模式开启时手动刷新后未恢复，以及恢复后首次自动报名检测可能漏跑的问题。'),
        ('2026.12.08.1', protection_fix),
        ('2026.12.02.1', '资源区首次收录地盘独立版，支持区域报名、自动攻打和主人最大血量筛选。'),
    ],
    'farm': [
        ('2026.12.02.1', '资源区首次收录农场独立版，支持自动收菜补种、双倍、晚间补种和收益统计。'),
    ],
    'farm-territory': [
        ('2026.12.08.2', '修复地盘模式开启时手动刷新后未恢复，以及恢复后首次自动报名检测可能漏跑的问题。'),
        ('2026.12.08.1', protection_fix),
        ('2026.12.02.1', '资源区首次收录农场与地盘双模块版，可切换两个模块的面板。'),
    ],
    'integrated': [
        ('2026.12.08.2', '修复地盘模式开启时手动刷新后未恢复，以及恢复后首次自动报名检测可能漏跑的问题。'),
        ('2026.12.08.1', protection_fix),
        ('2026.11.30.1', '资源区首次收录综合整合版，包含农场、地盘、账号、拍卖、世界 BOSS 竞价与日常等工具。'),
    ],
}
for resource in resources:
    resource['history'] = [
        {'version': version, 'note': note}
        for version, note in release_history.get(resource['id'], [])
    ]
(target / 'manifest.json').write_bytes((json.dumps({'resources': resources}, ensure_ascii=False, indent=2) + '\n').encode('utf-8'))
print(f'已收录 {len(resources)} 个版本；原脚本字节未改动。')
