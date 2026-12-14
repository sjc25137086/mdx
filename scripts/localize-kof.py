"""将接入用的主要格斗入口文案中文化；只替换明确的界面字符串，不改模式和协议标识。"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / 'apps/kof-game'
replacements = {
    'src/app/lobby/page.tsx': {'LOCAL PLAY':'单机 / 同屏', 'ONLINE PLAY':'联机对战', "label: 'ABOUT'":"label: '关于游戏'", 'OpenFighter · An Arcade Serial':'魔道轩 · 拳皇同人格斗', '<div className="lobby__brand-name">OpenFighter</div>':'<div className="lobby__brand-name">魔道轩格斗场</div>', 'One Engine · Two Warriors · No Ceiling':'拳皇角色 · 双人对战 · 打开即玩'},
    'src/app/play/page.tsx': {'ISSUE No. 05 — THE NETWORK':'魔道轩 · 双人联机', 'ONLINE PLAY':'拳皇同人格斗', 'PICK FIGHTERS ON THE SITE — NO ENGINE MENUS':'选择角色与场景，和好友来一场格斗', 'HOST GAME':'创建对战', 'JOIN GAME':'加入对战', '← BACK TO LOBBY':'返回格斗大厅', 'WAITING FOR YOUR FRIEND…':'等待好友加入…', 'CONNECTING TO THE HOST…':'正在连接房主…', 'Create a room in the NETPLAY panel and share the room code.':'点击创建房间，把房间号或邀请链接发给好友。', 'Enter the room code in the NETPLAY panel.':'输入好友的房间号，或使用邀请链接直接加入。'},
    'src/components/GroupSelect.tsx': {'ISSUE No. 02 — THE UNIVERSES':'选择游戏阵容', 'SELECT YOUR UNIVERSE':'选择拳皇阵容', 'CONTINUE ▶':'继续', '← BACK':'返回'},
    'src/components/CharacterSelect.tsx': {'ISSUE No. 03 — THE ROSTER':'拳皇同人阵容', '>SELECT YOUR<':'>选择你的<', '>FIGHTER<':'>格斗家<', 'DOWNLOAD & LOCK':'加载并锁定', "'LOCK IN'":"'锁定角色'", 'LOCKED ✓':'已锁定 ✓', 'LOCKED IN':'已锁定', 'SELECTING…':'选择中…', 'LOCKED — WAITING FOR OPPONENT':'已锁定，等待对手', 'YOUR PICK — CHOOSE YOUR FIGHTER':'选择你的格斗家', '← BACK':'返回'},
    'src/components/StageSelect.tsx': {'ISSUE No. 04 — THE BATTLEGROUND':'选择对战场景', 'SELECT STAGE':'选择场景', 'DOWNLOAD & FIGHT':'加载并开战', "'FIGHT!'":"'开始对战'", '← BACK':'返回'},
}
for name, mapping in replacements.items():
    target = ROOT / name
    text = target.read_text(encoding='utf-8')
    for source, replacement in mapping.items():
        text = text.replace(source, replacement)
    target.write_text(text, encoding='utf-8')
target = ROOT / 'src/app/layout.tsx'
text = target.read_text(encoding='utf-8').replace('<html lang="en">','<html lang="zh-CN">')
target.write_text(text,encoding='utf-8')
