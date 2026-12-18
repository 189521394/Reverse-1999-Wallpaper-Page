"""
自动化端到端回归测试脚本（基于 Playwright + Chromium）

用法：
    python tools/test_site.py                  # 默认测试 build 模式（模拟线上 dist/，本地图片）
    python tools/test_site.py --mode normal    # 测试源码开发模式
    python tools/test_site.py --mode both      # 同时测试 normal 和 build 两种模式

特点：
- 自动在随机空闲端口启动内置 runServer，不与正在运行的 8000 端口冲突
- 仅用于本地测试，不会被 build.py 打包进 dist/
"""

import argparse
import os
import socket
import sys
import threading
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

# 修复 Windows 控制台中文/符号输出编码
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "tools"))
import runServer  # noqa: E402


def find_free_port() -> int:
    """申请一个本机临时空闲端口"""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class LocalTestServer:
    """后台线程启动 runServer，测试结束后自动关闭"""

    def __init__(self, mode: str):
        self.mode = mode
        self.port = find_free_port()
        self.httpd = None
        self.thread = None
        self._prev_cwd = os.getcwd()

    def __enter__(self):
        if self.mode == "build":
            if not (PROJECT_ROOT / "dist" / "index.html").is_file():
                raise RuntimeError("未找到 dist/index.html，请先运行 python tools/build.py")
            os.chdir(PROJECT_ROOT / "dist")
            runServer.CustomHandler.server_mode = "build"
            runServer.CustomHandler.build_image_source = "local"
            runServer.CustomHandler.worker_pic_map = runServer.load_worker_pic_map(PROJECT_ROOT / "dist")
        else:
            os.chdir(PROJECT_ROOT)
            runServer.CustomHandler.server_mode = "normal"
            runServer.CustomHandler.build_image_source = "local"
            runServer.CustomHandler.worker_pic_map = None

        # 静默单条访问日志与连接重置噪音，保持测试输出清爽
        class QuietHandler(runServer.CustomHandler):
            def log_message(self, format, *args):
                pass

            def handle(self):
                try:
                    super().handle()
                except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
                    pass

        self.httpd = runServer.ReusableThreadingTCPServer(("127.0.0.1", self.port), QuietHandler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        return f"http://127.0.0.1:{self.port}"

    def __exit__(self, exc_type, exc_val, exc_tb):
        if self.httpd:
            self.httpd.shutdown()
            self.httpd.server_close()
        os.chdir(self._prev_cwd)


def run_suite(mode: str) -> list[tuple[str, bool, str]]:
    """在指定模式下运行完整回归测试套件"""
    results: list[tuple[str, bool, str]] = []

    def record(name: str, fn):
        t0 = time.time()
        try:
            detail = fn() or ""
            elapsed = time.time() - t0
            results.append((name, True, f"{detail} ({elapsed:.2f}s)".strip()))
            print(f"  [PASS] {name}  {detail} ({elapsed:.2f}s)", flush=True)
        except Exception as e:
            elapsed = time.time() - t0
            results.append((name, False, f"{e} ({elapsed:.2f}s)"))
            print(f"  [FAIL] {name}  -> {e} ({elapsed:.2f}s)", flush=True)

    print(f"\n========== 运行测试套件: mode={mode} ==========", flush=True)
    with LocalTestServer(mode) as base_url:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)

            # 桌面端上下文（预设已选中文，跳过首次引导遮罩，并授予剪贴板权限测试分享）
            context = browser.new_context(
                viewport={"width": 1280, "height": 800},
                permissions=["clipboard-read", "clipboard-write"],
            )
            context.add_init_script("localStorage.setItem('preferredLanguage', 'zh');")

            def new_tracked_page(ctx=context):
                page = ctx.new_page()
                # 仅允许访问本地测试服务，拦截外部域名及线上统计代理脚本 /static/ui-config.js
                page.route(
                    "**/*",
                    lambda route: route.continue_()
                    if (
                        (route.request.url.startswith(base_url) or route.request.url.startswith("data:"))
                        and "/static/ui-config.js" not in route.request.url
                    )
                    else route.abort(),
                )
                errors = []
                page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
                page.on(
                    "response",
                    lambda resp: errors.append(f"HTTP {resp.status}: {resp.url}")
                    if resp.status >= 400
                    else None,
                )
                page.on(
                    "console",
                    lambda msg: errors.append(f"console.error: {msg.text}")
                    if msg.type == "error"
                    and "ERR_FAILED" not in msg.text
                    and "Failed to load resource" not in msg.text
                    else None,
                )
                return page, errors

            # 用例 1：首页加载、标签池就绪、点击标签可筛选出图、无控制台报错
            def test_home():
                page, errors = new_tracked_page()
                page.goto(f"{base_url}/", wait_until="domcontentloaded")
                page.evaluate("async () => { if (window._coreReady) await window._coreReady; }")
                page.wait_for_selector("#tagPool > *", timeout=10000)
                tag_count = page.locator("#tagPool > *").count()
                has_dead_code = page.evaluate("typeof loadToMemory !== 'undefined'")
                db_len = page.evaluate("runtimeDatabase.length")
                # 点选第一个标签并提交筛选，验证能够出图
                page.locator("#tagPool > *").first.click()
                page.locator("#submit").click()
                page.wait_for_selector("#select img.imgs", timeout=10000)
                img_count = page.locator("#select img.imgs").count()
                page.close()
                assert tag_count > 0, "首页标签池未填充"
                assert img_count > 0, "点击标签提交后未渲染图片"
                assert db_len > 1000, f"runtimeDatabase 数量异常: {db_len}"
                assert not has_dead_code, "loadToMemory 死代码仍然存在"
                assert not errors, f"存在报错: {errors}"
                return f"标签池 {tag_count} 项，筛选出 {img_count} 张，库 {db_len} 条"

            record("1. 首页加载与标签筛选", test_home)

            # 用例 2：英文路由 /en/（模拟英文浏览器语言环境）
            def test_en_home():
                en_ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="en-US")
                page, errors = new_tracked_page(en_ctx)
                page.goto(f"{base_url}/en/", wait_until="domcontentloaded")
                page.wait_for_selector("#tagPool > *", timeout=10000)
                lang = page.evaluate("currentLanguage")
                title = page.title()
                page.close()
                en_ctx.close()
                assert lang == "en", f"期望 currentLanguage=en，实际 {lang}"
                assert "Reverse: 1999" in title, f"英文标题异常: {title}"
                assert not errors, f"存在报错: {errors}"
                return f"lang={lang}"

            record("2. 英文虚拟目录 /en/ 路由", test_en_home)

            # 用例 3：单标签落地页 + 点大图 + 浏览器后退栈
            def test_tag_and_history():
                page, errors = new_tracked_page()
                page.goto(f"{base_url}/c/vertin/", wait_until="domcontentloaded")
                page.evaluate("async () => { if (window._coreReady) await window._coreReady; }")
                page.wait_for_selector("#select img.imgs", timeout=10000)
                page.wait_for_function(
                    "() => document.querySelectorAll('#submitPool .waiting').length === 1 && document.title.includes('维尔汀')",
                    timeout=8000,
                )

                # 点击第一张图进入 /i/<pic_id>/ 大图预览
                page.locator("#select img.imgs").first.click()
                page.wait_for_function("() => window.location.pathname.startsWith('/i/')", timeout=8000)
                pic_path = page.evaluate("window.location.pathname")

                # 浏览器后退应回到 /c/vertin/ 并关闭大图
                page.go_back()
                page.wait_for_function("() => window.location.pathname === '/c/vertin/'", timeout=8000)
                has_active = page.evaluate("Boolean(activeImg)")
                page.close()
                assert not has_active, "后退后大图预览未关闭"
                assert not errors, f"存在控制台报错: {errors}"
                return f"/c/vertin/ → {pic_path} → 后退复原"

            record("3. 单标签页 + 大图 + 后退栈", test_tag_and_history)

            # 用例 4：单图直达路由 + SVG 图标渲染 + 分享反馈 3 秒复原
            def test_single_pic_and_share_svg():
                page, errors = new_tracked_page()
                page.goto(f"{base_url}/i/ATCG_4_2_at_10/", wait_until="domcontentloaded")
                page.wait_for_selector("#imgShare:not(.hide)", timeout=10000)
                assert page.locator("#download svg").count() == 1, "下载按钮缺少 SVG 图标"
                assert page.locator("#imgShare svg").count() == 1, "分享按钮缺少 SVG 图标"

                # 点击分享按钮：先显示 ✔ 反馈，3 秒后应还原 SVG 图标
                page.bring_to_front()
                page.locator("#imgShare").click()
                page.wait_for_function(
                    "() => ['✔', '?'].includes(document.getElementById('imgShare').textContent.trim())",
                    timeout=3000,
                )
                feedback = page.locator("#imgShare").inner_text().strip()
                assert feedback == "✔", f"分享按钮反馈异常: {feedback}"
                page.wait_for_function(
                    "() => document.querySelectorAll('#imgShare svg').length === 1",
                    timeout=6000,
                )
                page.close()
                assert not errors, f"存在控制台报错: {errors}"
                return "SVG 图标展示与 3s 反馈复原正常"

            record("4. 单图路由 + SVG 图标与分享复原", test_single_pic_and_share_svg)

            # 用例 5：设置页 /about/ 路由 + 群组链接不可选中 / 文本可选中
            def test_about_and_selectability():
                page, errors = new_tracked_page()
                page.goto(f"{base_url}/about/", wait_until="domcontentloaded")
                page.wait_for_selector("#aboutList.show", timeout=10000)
                styles = page.evaluate(
                    """() => ({
                        qqLink: getComputedStyle(document.getElementById('qqLink')).userSelect,
                        tgLink: getComputedStyle(document.getElementById('tgLink')).userSelect,
                        qqText: getComputedStyle(document.getElementById('qqText')).userSelect,
                        tgText: getComputedStyle(document.getElementById('tgText')).userSelect,
                    })"""
                )
                page.close()
                assert styles["qqLink"] == "none", f"qqLink 应不可选中，实际 {styles['qqLink']}"
                assert styles["tgLink"] == "none", f"tgLink 应不可选中，实际 {styles['tgLink']}"
                assert styles["qqText"] == "text", f"qqText 应可选中，实际 {styles['qqText']}"
                assert styles["tgText"] == "text", f"tgText 应可选中，实际 {styles['tgText']}"
                assert not errors, f"存在控制台报错: {errors}"
                return "链接 user-select:none，号码/网址 user-select:text"

            record("5. 设置页路由与群组文本可选性", test_about_and_selectability)

            # 用例 6：移动端视口（390x844）加载与布局无报错
            def test_mobile():
                m_ctx = browser.new_context(
                    viewport={"width": 390, "height": 844},
                    has_touch=True,
                    is_mobile=True,
                )
                m_ctx.add_init_script("localStorage.setItem('preferredLanguage', 'zh');")
                page, errors = new_tracked_page(m_ctx)
                page.goto(f"{base_url}/c/vertin/", wait_until="domcontentloaded")
                page.wait_for_selector("#select img.imgs", timeout=10000)
                img_count = page.locator("#select img.imgs").count()
                page.close()
                m_ctx.close()
                assert img_count > 0, "移动端未渲染图片"
                assert not errors, f"移动端存在报错: {errors}"
                return f"390x844 渲染 {img_count} 张"

            record("6. 移动端视口基础渲染", test_mobile)

            # 用例 7（仅 build 模式）：Sitemap Index 与子分片可访问性校验
            if mode == "build":
                def test_sitemaps():
                    with urllib.request.urlopen(f"{base_url}/sitemap.xml") as r:
                        idx_xml = r.read().decode("utf-8")
                    assert "<sitemapindex" in idx_xml, "sitemap.xml 不是 sitemapindex 格式"
                    assert "sitemap-zh.xml" in idx_xml and "sitemap-en.xml" in idx_xml
                    for sub in ("sitemap-zh.xml", "sitemap-en.xml"):
                        with urllib.request.urlopen(f"{base_url}/{sub}") as r:
                            sub_xml = r.read().decode("utf-8")
                        assert r.status == 200 and "<urlset" in sub_xml, f"{sub} 格式异常"
                    return "sitemap.xml → sitemap-zh.xml + sitemap-en.xml 均有效"

                record("7. Sitemap Index 分片校验", test_sitemaps)

            context.close()
            browser.close()

    return results


def main():
    parser = argparse.ArgumentParser(description="R9Wallpaper 自动化端到端测试")
    parser.add_argument(
        "--mode",
        choices=("build", "normal", "both"),
        default="build",
        help="测试模式：build（默认，测试 dist/）、normal（源码）、both（两者全测）",
    )
    args = parser.parse_args()

    modes = ["normal", "build"] if args.mode == "both" else [args.mode]
    all_results = []
    for m in modes:
        all_results.extend(run_suite(m))

    passed = sum(1 for _, ok, _ in all_results if ok)
    failed = len(all_results) - passed
    print(f"\n========== 测试汇总: {passed} 通过, {failed} 失败 ==========")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
