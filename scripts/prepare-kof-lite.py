"""生成经典像素人物候选包；不覆盖现用资源，不触碰玩家数据。"""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import argparse
import hashlib
import json
import re
import urllib.parse
import urllib.request

PROJECT = Path(__file__).resolve().parent.parent
HUMBERTO = ('humbertodias/kof', 'e58e9c863405aff24d4edf604187cd49cedcf018')
ROSTER = [
    ('kyo_classic', '草薙京', 'GDxU/mugen-kyo', 'fa8c7a8aae9e7aeb63584a83538ee750d3062bb6', '', 'kyo.def'),
    ('iori_classic', '八神庵', *HUMBERTO, 'Resource/chars/Iori_small/', 'Iori_small.def'),
    ('benimaru_classic', '二阶堂红丸', *HUMBERTO, 'Resource/chars/benimaru_small/', 'benimarux.def'),
    ('chizuru_classic', '神乐千鹤', *HUMBERTO, 'Resource/chars/Chizuru_small/', 'Chizuru_small.def'),
    ('terry_classic', '特瑞', 'ixnaydk/MUGEN-terry', '10def1d1d5f5573c4cf12eb93646985567be0dbc', '', 'terry.def'),
    ('rock_classic', '洛克', 'ixnaydk/MUGEN-rock', '7e708bef71a7b9b577baa2926afdc6ddb0949279', '', 'rock.def'),
]
TEXT_EXTENSIONS = {'.def', '.cns', '.cmd', '.air', '.st', '.txt'}
HUD_NAMES = {'kyo_classic':'Kyo','iori_classic':'Iori','benimaru_classic':'Benimaru',
             'chizuru_classic':'Chizuru','terry_classic':'Terry','rock_classic':'Rock'}

def adapt_text(identifier, path, value):
    if path.lower().endswith('.def'):
        value = re.sub(r'(?im)^(\s*displayname\s*=)[^;\n]*',lambda m:m[1]+' "'+HUD_NAMES[identifier]+'" ',value)
    if identifier == 'kyo_classic' and path.lower() == 'cns/ai-3.cns':
        def human_ai_boundary(match):
            # 该作者的默认 trigger2=1 会强制接管真人；现代引擎以 AILevel 为唯一启用依据。
            block = re.sub(r'(?im)^trigger\w*\s*=.*\n?', '', match[0])
            return block+'\n; 魔道轩：仅电脑角色启用 AI，真人控制不能被原默认开关接管。\ntrigger1 = AILevel > 0\n\n'
        value = re.sub(r'(?ims)^\[state -3, AI_ON\].*?(?=^\[|\Z)',human_ai_boundary,value)
    if identifier == 'chizuru_classic' and path.lower().endswith('.cns'):
        # 旧 print 调试指令并非标准控制器；保留文本参数与触发器赋值副作用，映射到标准调试剪贴板。
        value = re.sub(r'(?im)^type\s*=\s*print\s*$',
            '; 魔道轩：兼容旧调试输出，不改变触发器中的变量赋值。\ntype = DisplayToClipboard',value)
    return value

def download(repo, commit, path):
    url = f'https://raw.githubusercontent.com/{repo}/{commit}/' + urllib.parse.quote(path)
    with urllib.request.urlopen(url, timeout=90) as response:
        return response.read()

def decode_text(data):
    try:
        return data.decode('utf-8-sig')
    except UnicodeDecodeError:
        return data.decode('cp932', errors='replace')

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=PROJECT/'dist/kof-roster-next')
    output = parser.parse_args().output.resolve()
    if output.exists() and any(output.iterdir()):
        raise ValueError(f'候选目录不是空目录，拒绝覆盖：{output}')
    output.mkdir(parents=True, exist_ok=True)
    trees = {}
    for _, _, repo, commit, _, _ in ROSTER:
        if (repo, commit) not in trees:
            with urllib.request.urlopen(f'https://api.github.com/repos/{repo}/git/trees/{commit}?recursive=1', timeout=60) as response:
                trees[repo, commit] = json.load(response)['tree']
    records, characters = [], []
    def write_file(path, data, repo, commit, source):
        target = output/path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        records.append({'path':path, 'bytes':len(data), 'sha256':hashlib.sha256(data).hexdigest(),
                        'repository':repo, 'commit':commit, 'sourcePath':source})
    for identifier, name, repo, commit, prefix, definition in ROSTER:
        # 历史备份、电子表格、截图不属于可玩人物；原始图像与声音保持字节不变。
        files = [x['path'] for x in trees[repo, commit] if x['type'] == 'blob' and x['path'].startswith(prefix)
                 and 'backup' not in x['path'].lower().split('/')
                 and (Path(x['path']).suffix.lower() in TEXT_EXTENSIONS | {'.sff','.snd','.act'}
                      or Path(x['path']).name.upper().startswith('LICENSE'))]
        with ThreadPoolExecutor(max_workers=6) as pool:
            raw = dict(zip(files, pool.map(lambda path: download(repo, commit, path), files)))
        local = {path[len(prefix):]:data for path, data in raw.items()}
        if 'common1_small.cns' in decode_text(local[definition]):
            # 经典人物引用原包 data 中的公共动作；局部补齐，避免影响其他人物和整个引擎。
            local['common1_small.cns'] = download(*HUMBERTO, 'Resource/data/common1_small.cns')
        case_names = {path.lower():path for path in local}
        normalized = {}
        for path, data in local.items():
            if Path(path).suffix.lower() in TEXT_EXTENSIONS:
                value = decode_text(data).replace('\r\n','\n')
                if path.lower().endswith('.def'):
                    # Windows 原包混用大小写，Linux/VFS 中恢复为真实文件名。
                    def fix_reference(match):
                        reference = match[2].strip().strip('"').replace('\\','/')
                        return match[1] + case_names.get(reference.lower(), match[2]) + match[3]
                    value = re.sub(r'(?m)^(\s*\w+\s*=\s*)([^;\n]*)(.*)$', fix_reference, value)
                if Path(path).suffix.lower() == '.cns':
                    # 原小体积整合包的部分人物体力为 10000，经典单人对战统一使用常规 1000。
                    value = re.sub(r'(?ims)(^\[data\]\s*\n)(.*?)(?=^\[|\Z)',
                        lambda m: m[1]+re.sub(r'(?im)^(\s*life\s*=\s*)\d+',r'\g<1>1000',m[2]), value)
                data = adapt_text(identifier, path, value).encode('utf-8')
            normalized[path] = data
        normalized[identifier+'.def'] = normalized[definition]
        for path, data in normalized.items():
            source = prefix+path if path in raw or prefix+path in raw else prefix+definition
            if path == 'common1_small.cns': source = 'Resource/data/common1_small.cns'
            write_file(f'chars/{identifier}/{path}',data,repo,commit,source)
        count = sum(map(len, normalized.values()))
        characters.append({'id':identifier,'source':'chars','displayName':name,'author':'MUGEN community',
            'description':'经典像素轻量角色','sizeMB':round(count/1048576,1),'bundled':False,
            'cdnBase':f'/api/cdn/chars/{identifier}/','files':sorted(normalized)})
        print(f'{name}: {count/1000000:.2f} MB',flush=True)
    for name in ['svc_chapel.def','svc_chapel.sff','OST_XI02.ogg']:
        source = ('Resource/sound/' if name.endswith('.ogg') else 'Resource/stages/')+name
        data = download(*HUMBERTO,source)
        if name.endswith('.def'):
            data = decode_text(data).replace('sound/OST_XI02.ogg','stages/OST_XI02.ogg').encode('utf-8')
        write_file('stages/'+name,data,*HUMBERTO,source)
    stage_bytes = sum(x['bytes'] for x in records if x['path'].startswith('stages/'))
    manifest = {'version':11,'sources':[{'id':'chars','label':'拳皇经典像素'}],'characters':characters,
        'stages':[{'id':'svc_chapel','displayName':'教堂擂台','author':'MUGEN community','description':'',
                   'sizeMB':round(stage_bytes/1048576,1),'bundled':False,'cdnBase':'/api/cdn/stages/',
                   'files':['svc_chapel.def','svc_chapel.sff','OST_XI02.ogg']}]}
    provenance = {'version':11,'kind':'classic-light','sources':[{'repository':repo,'commit':commit} for repo,commit in trees],
        'adaptations':['UTF-8 text','case-correct file references','local common1_small.cns','standard 1000 life',
                      'AILevel-gated Kyo AI','standard Chizuru debug controller','readable HUD names'],
        'files':records}
    (output/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    (output/'SOURCE.json').write_text(json.dumps(provenance,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(f'候选包完成：{output}，{sum(x["bytes"] for x in records)/1000000:.2f} MB；尚未替换或发布。')

if __name__ == '__main__':
    main()
