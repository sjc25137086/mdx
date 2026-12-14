"""当前资源准备入口：生成轻量经典人物候选包，不覆盖现用资源。"""
from pathlib import Path
import runpy

if __name__ == '__main__':
    runpy.run_path(str(Path(__file__).with_name('prepare-kof-lite.py')), run_name='__main__')
