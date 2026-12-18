#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
为新版本目录（及老版本官方补图）的图片自动生成 Filter.json 初始条目。

用法:
  python tools/index_new_version.py
  python tools/index_new_version.py --dry-run
  python tools/index_new_version.py --dir 4_2
  python tools/index_new_version.py --new-files .workflow_new_files.json

功能说明:
  - 支持读取 .indexignore 永久忽略历史不收录的旧图（支持 * / ? 通配符）
  - 支持 --new-files 精准读取工作流本次新同步的文件清单（不混入历史旧图）
  - 支持直接回车全选，或输入多选编号（空格/逗号分隔，如 `1 2 3` 或 `1,2,3`）
  - 对已有历史条目的版本（如老版本补图），自动推导默认内容类型与章节名（回车即复用）
  - 扫描 story_atcg/ 与 story_bg/ 根目录散落图并做提醒（仅提醒，不自动索引）
  - 过滤文件名含 zone 的局部裁切图，tone 统一留空 []，原子写入 Filter.json
"""

import argparse
import fnmatch
import json
import os
import re
import sys
from collections import Counter
from pathlib import Path

# 修复 Windows 中文系统 GBK 控制台无法打印特殊字符的问题
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

# ================= 配置区 =================
# 自动扫描时忽略的非版本目录名（如通用背景目录 bg）
IGNORE_DIRS = {"bg"}
# ==========================================

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
RESOURCE_DIR = ROOT_DIR / "resource"
FILTER_JSON_PATH = ROOT_DIR / "Filter.json"
TAG_DATA_PATH = ROOT_DIR / "lang" / "tagData.json"
INDEXIGNORE_PATH = ROOT_DIR / ".indexignore"

EXIT_CANCELLED = 2


def resolve_version(dir_name: str) -> str | None:
    if re.match(r"^\d+_\d+$", dir_name):
        return dir_name.replace("_", ".")
    if re.match(r"^\d+\.\d+$", dir_name):
        return dir_name
    if re.match(r"^[Ss]\d+$", dir_name):
        return "SP" + dir_name[1:]
    return None


def natural_sort_key(text: str) -> list:
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", text)]


def load_registered_versions() -> set[str]:
    if not TAG_DATA_PATH.exists():
        return set()
    try:
        tag_data = json.loads(TAG_DATA_PATH.read_text(encoding="utf-8"))
        return {
            v.get("zh", k)
            for k, v in tag_data.items()
            if v.get("category") == "versionCode"
        }
    except Exception:
        return set()


def load_indexignore() -> list[str]:
    """Load ignore patterns from .indexignore (relative to resource/singlebg/storybg/)."""
    patterns: list[str] = []
    if not INDEXIGNORE_PATH.is_file():
        return patterns
    for line in INDEXIGNORE_PATH.read_text(encoding="utf-8").splitlines():
        s = line.strip().replace("\\", "/").lstrip("/")
        if not s or s.startswith("#"):
            continue
        for pref in ("resource/singlebg/storybg/", "singlebg/storybg/", "storybg/"):
            if s.lower().startswith(pref):
                s = s[len(pref):]
                break
        patterns.append(s.lower())
    return patterns


def is_ignored_rel(rel_from_root: str, patterns: list[str]) -> bool:
    if not patterns:
        return False
    s = rel_from_root.replace("\\", "/").lower()
    pref = "resource/singlebg/storybg/"
    key = s[len(pref):] if s.startswith(pref) else s
    return any(fnmatch.fnmatch(key, pat) for pat in patterns)


def infer_existing_version_defaults(existing_data: list[dict]) -> dict[str, tuple[str, str]]:
    """For versions already present in Filter.json, infer the most common (content_type, chapter_name)."""
    by_ver: dict[str, Counter] = {}
    for item in existing_data:
        tags = item.get("tags") or []
        if len(tags) >= 3 and tags[1] in ("所有主线", "所有活动"):
            ver = tags[0]
            by_ver.setdefault(ver, Counter())[(tags[1], tags[2])] += 1
    return {ver: cnt.most_common(1)[0][0] for ver, cnt in by_ver.items() if cnt}


def scan_root_scattered(existing_files: set[str], ignore_patterns: list[str]) -> list[str]:
    """Scan PNGs directly under story_atcg/ or story_bg/ root (alert-only, never auto-indexed)."""
    base = RESOURCE_DIR / "singlebg" / "storybg"
    scattered: list[str] = []
    for parent in ("story_atcg", "story_bg"):
        parent_dir = base / parent
        if not parent_dir.is_dir():
            continue
        for img_file in sorted(parent_dir.glob("*.png")):
            if "zone" in img_file.stem.lower():
                continue
            rel = img_file.relative_to(ROOT_DIR).as_posix()
            if rel in existing_files or is_ignored_rel(rel, ignore_patterns):
                continue
            scattered.append(rel)
    return scattered


def scan_version_dir(dir_name: str, existing_files: set[str], ignore_patterns: list[str]) -> dict[str, list[str]]:
    result = {"atcg": [], "bg": []}
    base = RESOURCE_DIR / "singlebg" / "storybg"

    for parent, key in [("story_atcg", "atcg"), ("story_bg", "bg")]:
        target_dir = base / parent / dir_name
        if not target_dir.is_dir():
            continue

        for img_file in sorted(target_dir.glob("*.png")):
            if "zone" in img_file.stem.lower():
                continue
            rel_path = img_file.relative_to(ROOT_DIR).as_posix()
            if rel_path in existing_files or is_ignored_rel(rel_path, ignore_patterns):
                continue
            result[key].append(rel_path)

    return result


def discover_unindexed_dirs(
    existing_files: set[str],
    ignore_patterns: list[str],
    new_files_filter: set[str] | None = None,
) -> list[dict]:
    """
    自动扫描 story_atcg/ 和 story_bg/ 下包含未索引 PNG 的候选版本目录。
    若传入 new_files_filter（来自本次工作流新增清单），仅列出清单内的新增文件。
    """
    base = RESOURCE_DIR / "singlebg" / "storybg"
    dir_names: set[str] = set()
    for parent in ("story_atcg", "story_bg"):
        parent_dir = base / parent
        if not parent_dir.is_dir():
            continue
        for child in parent_dir.iterdir():
            if child.is_dir() and child.name not in IGNORE_DIRS:
                dir_names.add(child.name)

    candidates = []
    for d in sorted(dir_names, key=natural_sort_key):
        found = scan_version_dir(d, existing_files, ignore_patterns)
        if new_files_filter is not None:
            found["atcg"] = [p for p in found["atcg"] if p.lower() in new_files_filter]
            found["bg"] = [p for p in found["bg"] if p.lower() in new_files_filter]
        if found["atcg"] or found["bg"]:
            candidates.append({
                "dir_name": d,
                "version": resolve_version(d),
                "atcg": found["atcg"],
                "bg": found["bg"],
            })
    return candidates


def format_entry(file_path: str, tags: list, tone: list) -> str:
    tags_str = json.dumps(tags, ensure_ascii=False)
    tone_str = json.dumps(tone, ensure_ascii=False)
    return (
        f'  {{\n'
        f'    "file": "{file_path}",\n'
        f'    "tags": {tags_str},\n'
        f'    "tone": {tone_str}\n'
        f'  }}'
    )


def write_filter_json(data: list) -> None:
    tmp_path = FILTER_JSON_PATH.parent / f".{FILTER_JSON_PATH.name}.tmp.{os.getpid()}"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            f.write("[\n")
            for i, item in enumerate(data):
                entry = format_entry(item["file"], item["tags"], item.get("tone", []))
                comma = "," if i < len(data) - 1 else ""
                f.write(entry + comma + "\n")
            f.write("]\n")
        os.replace(tmp_path, FILTER_JSON_PATH)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def to_file_uri(rel_or_path: str | Path) -> str:
    p = (ROOT_DIR / rel_or_path) if isinstance(rel_or_path, str) else rel_or_path
    return p.resolve().as_uri()


def print_candidate_files(c: dict, max_preview: int = 12) -> None:
    """Print clickable file:/// links for unindexed files under a candidate version dir."""
    all_files = [("ATCG", p) for p in c["atcg"]] + [("BG", p) for p in c["bg"]]
    if len(all_files) <= max_preview:
        for kind, rel in all_files:
            print(f"       [{kind}] {to_file_uri(rel)}")
    else:
        for kind, rel in all_files[:8]:
            print(f"       [{kind}] {to_file_uri(rel)}")
        print(f"       ... 其余 {len(all_files) - 8} 张已省略，目录链接：")
        base = RESOURCE_DIR / "singlebg" / "storybg"
        if c["atcg"]:
            print(f"       [ATCG 目录] {to_file_uri(base / 'story_atcg' / c['dir_name'])}")
        if c["bg"]:
            print(f"       [BG   目录] {to_file_uri(base / 'story_bg' / c['dir_name'])}")


def choose_target_dirs(
    candidates: list[dict],
    registered_versions: set[str],
    cli_dirs: list[str] | None,
) -> list[dict]:
    """Select one or more candidate directories (Enter = all; space/comma multi-select)."""
    if cli_dirs:
        by_name = {c["dir_name"]: c for c in candidates}
        selected = []
        for d in cli_dirs:
            if d in by_name:
                selected.append(by_name[d])
            else:
                selected.append({"dir_name": d, "version": resolve_version(d), "atcg": [], "bg": [], "_manual": True})
        return selected

    if not candidates:
        print("  ✓ 所有版本目录的 PNG 均已索引，无需新增条目。")
        return []

    print(f"  自动发现 {len(candidates)} 个包含未索引图片的目录：")
    for idx, c in enumerate(candidates, 1):
        ver = c["version"]
        if ver is None:
            ver_desc = "未识别格式（需手动输入）"
        elif ver in registered_versions:
            ver_desc = f"versionCode={ver} [已注册]"
        else:
            ver_desc = f"versionCode={ver} [新版本-稍后需补入 tagData.json]"
        print(
            f"    {idx}) {c['dir_name']:<8} "
            f"(ATCG: {len(c['atcg']):>2} 张, BG: {len(c['bg']):>2} 张)  → {ver_desc}"
        )
        print_candidate_files(c)

    tip = "  请输入编号或目录名（直接回车=全选，多选用空格或逗号分隔如 `1 2`，输入 q 退出）: "
    raw = input(tip).strip()
    if raw.lower() == "q":
        print("  🛑 用户取消，退出。")
        sys.exit(EXIT_CANCELLED)
    if not raw or raw.lower() == "all":
        return list(candidates)

    tokens = [t for t in re.split(r"[\s,，]+", raw) if t]
    by_name = {c["dir_name"]: c for c in candidates}
    selected: list[dict] = []
    seen_names: set[str] = set()

    for tok in tokens:
        if tok.isdigit():
            idx = int(tok)
            if 1 <= idx <= len(candidates):
                c = candidates[idx - 1]
                if c["dir_name"] not in seen_names:
                    selected.append(c)
                    seen_names.add(c["dir_name"])
            else:
                print(f"  ✗ 无效编号: {tok}")
                sys.exit(1)
        elif tok in by_name:
            c = by_name[tok]
            if c["dir_name"] not in seen_names:
                selected.append(c)
                seen_names.add(c["dir_name"])
        else:
            if tok not in seen_names:
                selected.append({"dir_name": tok, "version": resolve_version(tok), "atcg": [], "bg": [], "_manual": True})
                seen_names.add(tok)

    return selected


def main() -> int:
    parser = argparse.ArgumentParser(description="为新版本目录图片自动生成 Filter.json 条目")
    parser.add_argument("dirs", nargs="*", help="可选：直接指定一个或多个版本目录名（如 4_2 1_7）")
    parser.add_argument("--dry-run", action="store_true", help="仅自动扫描并展示未索引目录，不修改 Filter.json")
    parser.add_argument("--dir", type=str, default=None, help="直接指定要索引的版本目录名（如 4_2 / s02）")
    parser.add_argument("--new-files", type=str, default=None, help="工作流传递的本次新增文件清单 JSON 路径")
    args = parser.parse_args()

    cli_dirs: list[str] = list(args.dirs)
    if args.dir and args.dir not in cli_dirs:
        cli_dirs.append(args.dir)

    print("=" * 60)
    print("  R9 Wallpaper - 新版本自动索引工具")
    print("=" * 60)

    print("\n[1/4] 读取现有 Filter.json 与 .indexignore ...")
    if not FILTER_JSON_PATH.exists():
        print(f"  ✗ 找不到 {FILTER_JSON_PATH}", file=sys.stderr)
        return 1

    existing_data = json.loads(FILTER_JSON_PATH.read_text(encoding="utf-8"))
    existing_files = {item["file"] for item in existing_data}
    registered_versions = load_registered_versions()
    ignore_patterns = load_indexignore()
    version_defaults = infer_existing_version_defaults(existing_data)
    print(f"  已加载 {len(existing_data)} 条索引记录 | .indexignore 规则 {len(ignore_patterns)} 条")

    # 检查是否传入工作流本次新增清单
    new_files_filter: set[str] | None = None
    if args.new_files:
        nf_path = Path(args.new_files)
        if nf_path.is_file():
            try:
                nf_list = json.loads(nf_path.read_text(encoding="utf-8"))
                if nf_list:
                    new_files_filter = {p.replace("\\", "/").lower() for p in nf_list}
                    print(f"  已加载本次工作流新增清单: {len(new_files_filter)} 个文件（仅聚焦本次新增）")
            except Exception:
                pass

    print("\n[2/4] 自动扫描未索引的版本目录 ...")
    candidates = discover_unindexed_dirs(existing_files, ignore_patterns, new_files_filter=new_files_filter)
    # 若工作流清单里全部都已索引，退回到常规扫描（已过滤 .indexignore）以防漏掉手动放入的新图
    if new_files_filter is not None and not candidates:
        candidates = discover_unindexed_dirs(existing_files, ignore_patterns, new_files_filter=None)

    # 根目录散落图提醒（仅提示，不自动索引）
    root_scattered = scan_root_scattered(existing_files, ignore_patterns)
    if root_scattered:
        print(f"  ℹ️ 提示：story_atcg/story_bg 根目录发现 {len(root_scattered)} 张未归入版本子目录的散落图（仅提醒，不自动索引）：")
        for p in root_scattered[:15]:
            print(f"     - {to_file_uri(p)}")
        if len(root_scattered) > 15:
            print(f"     ... 其余 {len(root_scattered) - 15} 张已省略")

    if args.dry_run:
        if not candidates:
            print("  ✓ 所有版本目录的 PNG 均已索引（已排除 .indexignore），无新增条目。")
        else:
            print(f"  [DRY-RUN] 发现 {len(candidates)} 个包含未索引图片的目录：")
            for c in candidates:
                ver = c["version"] or "未识别"
                print(f"    - {c['dir_name']} (versionCode={ver}): ATCG {len(c['atcg'])} 张, BG {len(c['bg'])} 张")
                print_candidate_files(c)
        return 0

    selected = choose_target_dirs(candidates, registered_versions, cli_dirs or None)
    if not selected:
        return 0

    # ── 3. 为每个选中目录收集标签并汇总预览 ──
    print(f"\n[3/4] 配置 {len(selected)} 个选中目录的标签信息 ...")
    plans: list[dict] = []

    for c in selected:
        dir_name = c["dir_name"]
        if c.get("_manual"):
            found = scan_version_dir(dir_name, existing_files, ignore_patterns)
            atcg_files, bg_files = found["atcg"], found["bg"]
        else:
            atcg_files, bg_files = c["atcg"], c["bg"]

        if not atcg_files and not bg_files:
            print(f"\n  ✓ {dir_name}/ 下没有待索引的新文件，跳过。")
            continue

        print(f"\n  ── 目录 [{dir_name}] (ATCG: {len(atcg_files)} 张, BG: {len(bg_files)} 张) ──")
        auto_version = resolve_version(dir_name)
        if auto_version:
            status_note = "已注册" if auto_version in registered_versions else "新版本，稍后记得补入 lang/tagData.json"
            print(f"  自动识别版本号: \"{auto_version}\" ({status_note})")
            version_tag = auto_version
        else:
            version_tag = input(f"  目录 \"{dir_name}\" 无法自动转换，请手动输入版本号标签: ").strip()
            if not version_tag:
                print("  ✗ 版本号不能为空，退出。")
                return 1

        default_pair = version_defaults.get(version_tag)
        if default_pair:
            def_type, def_chapter = default_pair
            print(f"  检测到该版本已有标签默认值: 类型=\"{def_type}\", 章节=\"{def_chapter}\"")
            choice = input(f"  内容类型 [1=所有主线 / 2=所有活动 / 直接回车沿用 \"{def_type}\"]: ").strip()
            type_map = {"1": "所有主线", "2": "所有活动"}
            content_type = type_map.get(choice, choice) if choice else def_type
            ch_in = input(f"  章节名称 [直接回车沿用 \"{def_chapter}\"]: ").strip()
            chapter_name = ch_in if ch_in else def_chapter
        else:
            print("  内容类型:  1) 所有主线   2) 所有活动")
            choice = input("  请选择 (1/2，或直接输入自定义文本): ").strip()
            type_map = {"1": "所有主线", "2": "所有活动"}
            content_type = type_map.get(choice, choice)
            if not content_type:
                print("  ✗ 内容类型不能为空，退出。")
                return 1
            chapter_name = input("  请输入章节名称: ").strip()
            if not chapter_name:
                print("  ✗ 章节名称不能为空，退出。")
                return 1

        plans.append({
            "dir_name": dir_name,
            "version_tag": version_tag,
            "content_type": content_type,
            "chapter_name": chapter_name,
            "atcg": atcg_files,
            "bg": bg_files,
        })

    if not plans:
        print("  ✓ 无待写入的新条目。")
        return 0

    total_new = sum(len(p["atcg"]) + len(p["bg"]) for p in plans)
    print(f"\n  ═══ 汇总预览（共 {len(plans)} 个目录，合计 {total_new} 条新记录）═══")
    for p in plans:
        print(f"    • [{p['dir_name']}] 版本=\"{p['version_tag']}\" | 类型=\"{p['content_type']}\" | 章节=\"{p['chapter_name']}\"")
        if p["atcg"]:
            print(f"        AT CG ({len(p['atcg'])}张) → [\"{p['version_tag']}\", \"{p['content_type']}\", \"{p['chapter_name']}\"]")
        if p["bg"]:
            print(f"        BG    ({len(p['bg'])}张) → [\"{p['version_tag']}\", \"{p['content_type']}\", \"{p['chapter_name']}\", \"背景图像\"]")

    confirm = input("\n  确认全部写入 Filter.json? [Y/n]: ").strip().lower()
    if confirm and confirm not in ("y", "yes"):
        print("  🛑 已取消，未修改任何文件。")
        return EXIT_CANCELLED

    # ── 4. 生成条目并原子写入 ──
    print("\n[4/4] 生成条目并写入 Filter.json ...")
    new_entries = []
    for p in plans:
        for f in p["atcg"]:
            new_entries.append({
                "file": f,
                "tags": [p["version_tag"], p["content_type"], p["chapter_name"]],
                "tone": [],
            })
        for f in p["bg"]:
            new_entries.append({
                "file": f,
                "tags": [p["version_tag"], p["content_type"], p["chapter_name"], "背景图像"],
                "tone": [],
            })

    all_data = existing_data + new_entries
    write_filter_json(all_data)

    print("  ✓ 完成！")
    print(f"    原有: {len(existing_data)} 条")
    print(f"    新增: {len(new_entries)} 条")
    print(f"    当前: {len(all_data)} 条")
    print("\n  提示: 使用 git diff 检查变更，如有问题可 git checkout -- Filter.json 回滚。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
