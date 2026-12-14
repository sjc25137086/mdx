#!/usr/bin/python3
"""打包拳皇前端，或从受限 SSH 标准输入安装发布包。"""

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.request import urlopen
import fcntl

ROOT = Path(__file__).resolve().parent.parent
# The pack command does not require a deployment target.
def deployment_path(name):
    if sys.argv[1:] != ["install"]:
        return None
    value = Path(os.environ[name])
    if not value.is_absolute():
        raise ValueError(name)
    return value


RELEASES = deployment_path("KOF_RELEASES")
ACTIVE = deployment_path("KOF_ACTIVE")
RELAY = deployment_path("KOF_RELAY")
RELAY_FILES = ("relay.cjs", "package.json", "package-lock.json")
MAX_ARCHIVE = 256 * 1024 * 1024
MAX_UNPACKED = 1024 * 1024 * 1024


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def pack(destination):
    app = ROOT / "apps/kof-game"
    standalone = app / ".next/standalone"
    if not (standalone / "server.js").is_file():
        raise ValueError("请先运行拳皇生产构建")
    metadata = {
        name: digest(ROOT / "apps/arcade-server" / name) for name in RELAY_FILES
    }
    with tempfile.TemporaryDirectory() as temp:
        manifest = Path(temp) / "relay.json"
        manifest.write_text(json.dumps(metadata), encoding="utf-8")
        with tarfile.open(destination, "w:gz", compresslevel=1) as archive:
            archive.add(manifest, "relay.json")
            for base, prefix in (
                (standalone, "kof"),
                (app / "public", "kof/public"),
                (app / ".next/static", "kof/.next/static"),
            ):
                for path in sorted(base.rglob("*")):
                    rel = path.relative_to(base)
                    if base == standalone and (
                        rel.parts[0] == "public" or rel.parts[:2] == (".next", "cache")
                    ):
                        continue
                    if path.is_symlink():
                        raise ValueError(f"打包目录包含符号链接：{path}")
                    if path.is_file():
                        archive.add(path, f"{prefix}/{rel.as_posix()}", recursive=False)


def receive(stream, archive, expected):
    # 限制压缩体积及展开体积，并拒绝链接与特殊文件。
    with archive.open("wb") as output:
        remaining = MAX_ARCHIVE
        while chunk := stream.read(1024 * 1024):
            remaining -= len(chunk)
            if remaining < 0:
                raise ValueError("发布包超出大小限制")
            output.write(chunk)
    if digest(archive) != expected:
        raise ValueError("发布包摘要不匹配")


def unpack(archive, stage):
    total = 0
    with tarfile.open(archive, "r|gz") as bundle:
        for member in bundle:
            parts = member.name.split("/")
            if (
                not member.isreg()
                or any(part in ("", ".", "..") or part.startswith(".env") for part in parts)
                or (parts[0] != "kof" and parts != ["relay.json"])
            ):
                raise ValueError(f"发布包包含非法条目：{member.name!r}")
            total += member.size
            if total > MAX_UNPACKED:
                raise ValueError("展开后的发布包超出大小限制")
            target = stage.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.extractfile(member) as source, target.open("xb") as output:
                shutil.copyfileobj(source, output)
            target.chmod(0o644)


def switch(target, scratch):
    link = scratch / "active"
    link.symlink_to(target, target_is_directory=True)
    os.replace(link, ACTIVE)


def restart_and_check():
    subprocess.run(["/usr/bin/systemctl", "restart", "kof-game"], check=True, timeout=45)
    for _ in range(20):
        try:
            for path in ("/lobby", "/api/assets-manifest"):
                with urlopen(f"http://127.0.0.1:8083{path}", timeout=2) as response:
                    if response.status != 200:
                        raise ValueError(f"HTTP {response.status}")
            return
        except (OSError, ValueError):
            time.sleep(1)
    raise RuntimeError("拳皇前端健康检查失败")


def activate(stage, scratch, revision):
    previous = ACTIVE.resolve(strict=True)
    if not ACTIVE.is_symlink() or not previous.is_relative_to(RELEASES):
        raise ValueError("当前拳皇目录不是受管理的发布链接")
    manifest = json.loads((stage / "relay.json").read_text(encoding="utf-8"))
    if manifest != {name: digest(RELAY / name) for name in RELAY_FILES}:
        raise ValueError("线上中继与发布提交不一致")
    app = stage / "kof"
    for name in ("server.js", ".next/BUILD_ID"):
        if not (app / name).is_file():
            raise ValueError(f"发布包缺少 {name}")
    # 保留旧页面仍可能请求的内容哈希静态文件。
    static = app / ".next/static"
    for source in (previous / ".next/static").rglob("*"):
        if source.is_file() and not source.is_symlink():
            target = static / source.relative_to(previous / ".next/static")
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, target)
    cache = app / ".next/cache"
    cache.mkdir()
    shutil.chown(cache, user="www-data", group="www-data")
    release = RELEASES / f"{time.strftime('%Y%m%d-%H%M%S', time.gmtime())}-{revision[:12]}-{scratch.name[-8:]}"
    stage.chmod(0o755)
    stage.rename(release)
    # 切换后若新版本无法启动，恢复旧链接并验证旧版本。
    switch(release / "kof", scratch)
    try:
        restart_and_check()
    except Exception as publish_error:
        print(f"新版本健康检查失败，正在回滚：{publish_error}", file=sys.stderr)
        switch(previous, scratch)
        restart_and_check()
        raise RuntimeError(f"已回滚至 {previous}") from publish_error
    print(f"发布成功 revision={revision} release={release}", flush=True)


def install(stream):
    os.umask(0o022)
    header = stream.readline(160)
    match = re.fullmatch(rb"([0-9a-f]{40}) ([0-9a-f]{64})\n", header)
    if not match:
        raise ValueError("发布请求头无效")
    revision, expected = (part.decode("ascii") for part in match.groups())
    RELEASES.mkdir(mode=0o755, exist_ok=True)
    with (RELEASES / ".mdx-kof-release.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix=".incoming-", dir=RELEASES) as temp:
            scratch = Path(temp)
            archive = scratch / "release.tar.gz"
            receive(stream, archive, expected)
            stage = scratch / "release"
            stage.mkdir()
            unpack(archive, stage)
            activate(stage, scratch, revision)


if __name__ == "__main__":
    if sys.argv[1:] == ["install"]:
        install(sys.stdin.buffer)
    elif len(sys.argv) == 3 and sys.argv[1] == "pack":
        pack(Path(sys.argv[2]))
    else:
        sys.exit("用法：kof-release.py pack <archive> 或 kof-release.py install")
