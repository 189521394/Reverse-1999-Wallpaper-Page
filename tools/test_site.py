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

                # 点击分享按钮：先显示对勾 SVG 反馈，3 秒后应还原原分享 SVG 图标
                page.bring_to_front()
                page.locator("#imgShare").click()
                page.wait_for_function(
                    "() => !!document.querySelector('#imgShare svg[data-icon=\"check\"]')",
                    timeout=3000,
                )
                page.wait_for_function(
                    "() => document.querySelectorAll('#imgShare svg').length === 1 && !document.querySelector('#imgShare svg[data-icon=\"check\"]')",
                    timeout=6000,
                )
                page.close()
                assert not errors, f"存在控制台报错: {errors}"
                return "SVG 图标展示与 3s 反馈复原正常"

            record("4. 单图路由 + SVG 图标与分享复原", test_single_pic_and_share_svg)

            # 用例 4b：全屏按钮 + 首次确认框 + 锁定防误触 + 急戳保险 + 系统返回退出 + 默认铺满设置
            def test_fullscreen_flow():
                page, errors = new_tracked_page()
                page.goto(f"{base_url}/i/ATCG_4_2_at_10/", wait_until="domcontentloaded")
                page.wait_for_selector("#imgFullscreen:not(.hide)", timeout=10000)
                assert page.locator('#imgFullscreen svg[data-icon="enter"]').count() == 1, "左上角全屏按钮缺少进入 SVG"

                # 首次点击全屏：弹出确认对话框
                page.locator("#imgFullscreen").click()
                page.wait_for_selector("#noticeBox.show", timeout=3000)
                page.locator("#CONFIRM").click()
                page.wait_for_selector("#imgFullscreen.hide", timeout=3000)

                # 真全屏态：三枚按钮全部隐藏，点击图片不会退出
                assert page.locator("#download.hide").count() == 1, "真全屏未隐藏下载按钮"
                assert page.locator("#imgShare.hide").count() == 1, "真全屏未隐藏分享按钮"
                page.locator(".imgs.active").click(force=True)
                assert page.locator(".imgs.active").count() == 1, "真全屏下点击图片不应关闭大图"
                assert page.locator("#imgFullscreen.hide").count() == 1, "单次点击不应唤出退出按钮"

                # 急戳保险：2.5 秒内不同位置连续 5 次 pointerdown，左上角临时浮现退出按钮
                page.evaluate(
                    """() => {
                        const target = document.querySelector('.imgs.active') || document.body;
                        const pts = [[120, 120], [320, 260], [500, 180], [200, 420], [450, 350]];
                        for (const [x, y] of pts) {
                            target.dispatchEvent(new PointerEvent('pointerdown', {
                                bubbles: true, clientX: x, clientY: y
                            }));
                        }
                    }"""
                )
                page.wait_for_selector("#imgFullscreen:not(.hide)", timeout=3000)
                assert page.locator('#imgFullscreen svg[data-icon="exit"]').count() == 1, "急戳后未显示退出全屏 SVG"

                # 点击临时退出按钮：退回常规预览态（三按钮恢复，大图仍打开）
                page.locator("#imgFullscreen").click()
                page.wait_for_selector("#download:not(.hide)", timeout=3000)
                assert page.locator("#imgShare:not(.hide)").count() == 1, "退出真全屏后分享按钮未恢复"
                assert page.locator('#imgFullscreen svg[data-icon="enter"]').count() == 1, "退出真全屏后全屏图标未复原"
                assert page.locator(".imgs.active").count() == 1, "退出真全屏应停留在常规预览态"

                # 第二次进入全屏：不再弹确认框，并通过后退（系统返回）退回常规预览
                page.locator("#imgFullscreen").click()
                page.wait_for_selector("#imgFullscreen.hide", timeout=3000)
                assert page.locator("#noticeBox.show").count() == 0, "第二次进入全屏不应再弹确认框"
                page.go_back()
                page.wait_for_selector("#download:not(.hide)", timeout=3000)
                assert page.locator(".imgs.active").count() == 1, "系统返回退出真全屏后应停留在常规预览态"

                # 验证「强制铺满全屏」设置项：默认 contain 与开启 cover 缩放均正常且保留三枚按钮
                contain_scale = page.evaluate(
                    "() => parseFloat(document.querySelector('.imgs.active').style.getPropertyValue('--scale'))"
                )
                page.evaluate(
                    """() => {
                        const sw = document.getElementById('forceFillScreen');
                        sw.checked = true;
                        sw.dispatchEvent(new Event('change'));
                        closeImage();
                    }"""
                )
                page.wait_for_function("() => !document.querySelector('.imgs.active')", timeout=3000)
                page.locator("#select img.imgs").first.click()
                page.wait_for_selector(".imgs.active.fill-screen", timeout=5000)
                cover_scale = page.evaluate(
                    "() => parseFloat(document.querySelector('.imgs.active').style.getPropertyValue('--scale'))"
                )
                assert cover_scale >= contain_scale, f"强制铺满缩放应不小于完整显示: {cover_scale} < {contain_scale}"
                assert page.locator("#imgFullscreen:not(.hide)").count() == 1, "强制铺满预览应保留全屏按钮"
                assert page.locator("#download:not(.hide)").count() == 1, "强制铺满预览应保留下载按钮"
                assert page.locator("#imgShare:not(.hide)").count() == 1, "强制铺满预览应保留分享按钮"

                page.close()
                assert not errors, f"存在控制台报错: {errors}"
                return "首次确认、防误触、急戳5次保险、系统返回与强制铺满设置均正常"

            record("4b. 全屏交互与强制铺满设置", test_fullscreen_flow)

            # 用例 4c：快速从右往左切换图片时层级严格单调（active > closing > overlay > hover > base）
            def test_rapid_right_to_left_zindex():
                page, errors = new_tracked_page()
                page.goto(f"{base_url}/c/vertin/", wait_until="domcontentloaded")
                page.evaluate("async () => { if (window._coreReady) await window._coreReady; }")
                page.wait_for_function(
                    "() => { const imgs = document.querySelectorAll('#select img.imgs'); return imgs.length >= 3 && imgs[0].naturalWidth > 0 && imgs[1].naturalWidth > 0; }",
                    timeout=10000,
                )

                # 验证鼠标 hover 缩略图时的层级（应高于 base=20，低于 overlay=50）
                page.locator("#select img.imgs").nth(2).hover()
                hover_z = page.evaluate(
                    "() => parseInt(getComputedStyle(document.querySelectorAll('#select img.imgs')[2]).zIndex, 10)"
                )

                # 先打开右边图片（imgs[1]），关闭后立刻在退场动画期内打开左边图片（imgs[0]）
                state = page.evaluate(
                    """() => {
                        const imgs = document.querySelectorAll('#select img.imgs');
                        const leftImg = imgs[0];
                        const rightImg = imgs[1];
                        const overlay = document.getElementById('imgOverlay');

                        // 1. 打开右图
                        rightImg.click();
                        const rightActiveZ = parseInt(getComputedStyle(rightImg).zIndex, 10);

                        // 2. 立刻关闭右图并马上打开左图（模拟 250ms 内从右往左快速切换）
                        closeImage();
                        leftImg.click();

                        return {
                            rightActiveZ,
                            rightHasClosing: rightImg.classList.contains('closing'),
                            rightClosingZ: parseInt(getComputedStyle(rightImg).zIndex, 10),
                            leftHasActive: leftImg.classList.contains('active'),
                            leftActiveZ: parseInt(getComputedStyle(leftImg).zIndex, 10),
                            overlayZ: parseInt(getComputedStyle(overlay).zIndex, 10),
                        };
                    }"""
                )
                assert state["rightActiveZ"] == 100, f"右图打开时 z-index 异常: {state}"
                assert state["rightHasClosing"], f"右图退场时缺少 closing 类: {state}"
                assert state["leftHasActive"], f"左图未成功打开: {state}"
                assert state["leftActiveZ"] > state["rightClosingZ"] > state["overlayZ"] > hover_z, (
                    f"层级顺序异常，应满足 active > closing > overlay > hover: {state}, hover_z={hover_z}"
                )

                # 等待 320ms 退场动画结束，右图应清除 closing 并回落至 base 层级（20）
                page.wait_for_timeout(320)
                after_close = page.evaluate(
                    """() => {
                        const rightImg = document.querySelectorAll('#select img.imgs')[1];
                        return {
                            hasClosing: rightImg.classList.contains('closing'),
                            z: parseInt(getComputedStyle(rightImg).zIndex, 10),
                        };
                    }"""
                )
                assert not after_close["hasClosing"], f"退场结束后未清理 closing 类: {after_close}"
                assert after_close["z"] == 20, f"退场结束后 z-index 应回到 20: {after_close}"

                # 快速关闭并立刻重新打开同一张图，确保旧定时器已取消且 closing 已清除
                reopen = page.evaluate(
                    """() => {
                        const leftImg = document.querySelectorAll('#select img.imgs')[0];
                        closeImage();
                        leftImg.click();
                        return {
                            hasActive: leftImg.classList.contains('active'),
                            hasClosing: leftImg.classList.contains('closing'),
                            z: parseInt(getComputedStyle(leftImg).zIndex, 10),
                        };
                    }"""
                )
                assert reopen["hasActive"] and not reopen["hasClosing"] and reopen["z"] == 100, (
                    f"快速重开同一张图状态异常: {reopen}"
                )

                page.close()
                assert not errors, f"存在控制台报错: {errors}"
                return f"active({state['leftActiveZ']}) > closing({state['rightClosingZ']}) > overlay({state['overlayZ']}) > hover({hover_z}) > base({after_close['z']})"

            record("4c. 快速从右往左切换图片层级校验", test_rapid_right_to_left_zindex)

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

                # 验证新增的 /display/ 设置页路由与桌面端设备条件隐藏
                page2, errors2 = new_tracked_page()
                page2.goto(f"{base_url}/display/", wait_until="domcontentloaded")
                page2.wait_for_selector("#displayList.show", timeout=10000)
                assert page2.locator("#display.active").count() == 1, "/display/ 未激活显示与外观页签"
                assert page2.locator("#forceFillScreen").count() == 1, "/display/ 缺少强制铺满全屏开关"
                page2.close()
                errors.extend(errors2)

                assert not errors, f"存在控制台报错: {errors}"
                return "链接/文本可选性与 /display/ 设置页路由正常"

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
