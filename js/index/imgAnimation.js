// 管理图片展开大图动画，图片加载进度条

// 如果在这里写了checked，每次修改都需要手动提交筛选才生效
const showTags = document.getElementById("showTags");

// 下载按钮
const downloadButton = document.getElementById("download");
// 大图分享按钮
const imgShareButton = document.getElementById("imgShare");
// 大图全屏按钮（左上角）
const imgFullscreenButton = document.getElementById("imgFullscreen");
// 设置项：强制铺满全屏（OFF=100%完整显示 contain，ON=强制铺满裁剪 cover）
const forceFillScreenSwitch = document.getElementById("forceFillScreen");

// 全屏按钮成对 SVG（样式 A：四角取景框，与下载/分享图标同规格）
const FULLSCREEN_ENTER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="butt" stroke-linejoin="miter" aria-hidden="true" data-icon="enter"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>';
const FULLSCREEN_EXIT_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="butt" stroke-linejoin="miter" aria-hidden="true" data-icon="exit"><path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/></svg>';

// 首次进入真全屏的确认提示记录键
const FULLSCREEN_TIP_HASH = "fullscreenTip_1";
// 急戳保险参数：2.5 秒滑动窗口内按下 5 次，左上角临时浮现退出按钮 3 秒
const FS_TAP_WINDOW_MS = 2500;
const FS_TAP_THRESHOLD = 5;
const FS_EXIT_BTN_MS = 3000;

// 图片专属的遮罩层
const overlay = document.getElementById('imgOverlay');

// 获取图片容器
const imgContainer = document.getElementById("select");

// 记录当前哪张图被放大了
let activeImg = null;

// 大图关闭动画时长（与 css/index/imgs.css 中 transform 250ms 保持一致）
const IMG_CLOSE_DURATION_MS = 250;

// 清除图片的退场层级状态与定时器（重新打开同一张图时调用）
function clearImageClosing(imgEl) {
    if (!imgEl) return;
    if (imgEl._closingTimer) {
        clearTimeout(imgEl._closingTimer);
        imgEl._closingTimer = null;
    }
    imgEl.classList.remove('closing');
}

// 标记图片进入退场状态：缩回动画期间维持高于遮罩、低于当前大图的中间层级
function markImageClosing(imgEl) {
    if (!imgEl) return;
    clearImageClosing(imgEl);
    imgEl.classList.remove('active', 'fill-screen');
    imgEl.classList.add('closing');
    imgEl._closingTimer = setTimeout(() => {
        imgEl.classList.remove('closing');
        imgEl._closingTimer = null;
    }, IMG_CLOSE_DURATION_MS);
}

// 真全屏（沉浸锁定态）状态与历史栈控制
let isTrueFullscreen = false;
let isEnteringFullscreen = false;
let hasFullscreenHistoryEntry = false;
let ignoreNextFsPopstate = false;
let hasEnteredNativeFullscreen = false;
let nativeFsEnteredAt = 0;
const NATIVE_FS_MIN_STABLE_MS = 350;
let fsTapTimestamps = [];
let fsExitBtnTimer = null;

// 是否开启「强制铺满全屏」（cover 裁剪模式；默认 OFF 为 contain 完整显示）
function isForceFillEnabled() {
    return !!(forceFillScreenSwitch && forceFillScreenSwitch.checked);
}

// 屏幕滚动锁定id
const wallpaperLockID = "wallpaper_lock_" + (++lockCounter);

// 异常标记，每次网页刷新只更新一次
let throwErr = true;

// ================================== 图片展示核心逻辑 ==================================
imgContainer.addEventListener('click', (e) => {
    // 检查点击的是不是图片
    const img = e.target.closest('.imgs');
    if (!img) return;

    // 如果当前点击的图已经是激活状态，则关闭（真全屏锁定态下屏蔽点击关闭）
    if (img.classList.contains('active')) {
        if (isTrueFullscreen) return;
        closeImage();
        return;
    }

    // 防止图片未加载完成时计算出错
    if (img.naturalWidth === 0) return;

    e.stopPropagation();

    // 如果有其他图开着，先关掉并切入退场层级
    if (activeImg) {
        markImageClosing(activeImg);
    }

    // 计算图像位置并打开
    calculateAnimation(img);
    openImage(img);
});

// 点击遮罩关闭（真全屏锁定态下屏蔽点击关闭）
if (overlay) {
    overlay.addEventListener('click', () => {
        if (isTrueFullscreen) return;
        closeImage();
    });
}
// ================================== 获取图片和进度 ==================================
function fetchImageWithProgress(url, imgElement) {
    if (imgElement.dataset.loadStatus === "finished") {
        return Promise.resolve();
    }

    if (imgElement.dataset.loadStatus === "loading" && imgElement._fetchPromise) {
        // 如果正在加载，就重新显示进度条，并返回同一个进行中的 Promise，
        // 避免再次打开覆盖 fetchResult 导致下载按钮误以为加载已完成
        if (imgElement.exclusiveTrack) {
            imgElement.exclusiveTrack.classList.remove('hide');
        }
        return imgElement._fetchPromise;
    }

    // 创建图片专属进度条（仅当尚未创建时克隆，防止失败重试时重复创建）
    if (!imgElement.exclusiveTrack) {
        // 获取模板
        const template = document.getElementById("progressTemplate");
        // 用于存储私有进度条的父元素
        const barFolder = document.getElementById("progressFolder");

        // 克隆模板
        const selfTrack = template.cloneNode(true);
        const selfBar = selfTrack.querySelector(".progressBar");
        // 移除id，使用class，防止报错
        selfTrack.removeAttribute("id");
        // 把进度条存入专属文件夹
        barFolder.appendChild(selfTrack);

        // 把进度条和图片绑定在一起
        imgElement.exclusiveTrack = selfTrack;
        imgElement.exclusiveBar = selfBar;
    } else if (imgElement.exclusiveBar) {
        // 重试时复位进度条位置
        imgElement.exclusiveBar.style.transform = '';
    }

    // 标记正在加载
    imgElement.dataset.loadStatus = "loading";

    // 显示进度条
    imgElement.exclusiveTrack.classList.remove('hide');

    // 保存本次请求的 Promise，供重复打开与下载逻辑复用
    const task = (async () => {
        // 网络请求
        try {
            // 发起请求
            const response = await fetch(url, { mode: 'cors' });

            if (!response.ok) {
                // 这个注释只是为了不让ide标黄
                // noinspection ExceptionCaughtLocallyJS
                throw new Error(`HTTPS 错误: ${response.status}`);
            }

            // 获取总大小
            const imgLength = response.headers.get('content-length');

            // 10是进制单位，代表十进制
            const total = parseInt(imgLength, 10);
            let loaded = 0;

            // 记录上一次打印的整数百分比
            let lastLoggedPercent = -1;

            // 下载进度监控
            const reader = response.body.getReader();
            const chunks = [];

            while (true) {
                const { done, value } = await reader.read();

                if (done) break;
                // 下载进度记录
                chunks.push(value);
                loaded += value.length;

                if (total) {
                    // 计算当前的整数百分比
                    const currentPercent = Math.floor((loaded / total) * 100);

                    // 只有当整数百分比发生变化时，才更新
                    if (currentPercent > lastLoggedPercent) {
                        lastLoggedPercent = currentPercent; // 更新记录

                        // 更新私有进度条（PC 端在底部、移动端在顶部，均为横向从左到右加载）
                        if (imgElement.exclusiveBar) {
                            imgElement.exclusiveBar.style.transform = `translateX(${-(100 - currentPercent)}vw)`;
                        }
                    }
                } else {
                    // 如果没拿到 Content-Length，就按接收次数限流打印
                    if (throwErr) {
                        throwErr = false;
                        showDialog("获取对象失败，回退至普通下载，进度条可能无法显示。", true);
                    }
                    if (chunks.length % 10 === 0) {
                        console.log(`获取文件大小失败，已下载: ${(loaded / 1024 / 1024).toFixed(2)} MB`);
                    }
                }
            }

            // 若加载期间已切换筛选导致图片脱离 DOM，销毁进度条并放弃创建无主 blob
            if (!imgElement.isConnected) {
                if (imgElement.exclusiveTrack) {
                    imgElement.exclusiveTrack.remove();
                    delete imgElement.exclusiveTrack;
                    delete imgElement.exclusiveBar;
                }
                delete imgElement.dataset.loadStatus;
                return;
            }

            // 把数据拼接为图像
            const blob = new Blob(chunks, { type: response.headers.get('content-type') || 'image/webp' });

            // 生成本地虚拟链接
            const objectURL = URL.createObjectURL(blob);

            // 显示出图像
            imgElement.src = objectURL;

            // blob存起来
            imgElement.dataset.blobURL = objectURL;

            // 标记已经加载
            imgElement.dataset.loadStatus = "finished";

            // 隐藏进度条
            if (imgElement.exclusiveTrack) {
                imgElement.exclusiveTrack.classList.add('hide');

                // 隐藏后销毁进度条
                setTimeout(() => {
                    if (imgElement.exclusiveTrack) {
                        imgElement.exclusiveTrack.remove();
                        delete imgElement.exclusiveTrack;
                        delete imgElement.exclusiveBar;
                    }
                }, 400);
            }
        } catch (error) {
            console.error('获取对象失败：', error);
            // 失败后复位加载状态并隐藏进度条，允许后续再次打开时重试
            delete imgElement.dataset.loadStatus;
            if (imgElement.exclusiveTrack) {
                imgElement.exclusiveTrack.classList.add('hide');
            }
            // 控制这个提示框只能显示一次
            if (throwErr) {
                throwErr = false;
                showDialog("获取对象失败，回退至普通下载，进度条可能无法显示。", true);
            }
            if (imgElement.isConnected) {
                imgElement.src = url;
            }
        } finally {
            delete imgElement._fetchPromise;
        }
    })();

    imgElement._fetchPromise = task;
    return task;
}
// ================================== 关闭图像 ==================================
function closeImage() {
    // 若当前处于真全屏锁定态，先静默退出并清理全屏状态
    if (isTrueFullscreen) {
        exitTrueFullscreen({ skipRestore: true });
    }

    // 隐藏全部进度条
    document
        .getElementById("progressFolder")
        .querySelectorAll(".progressTrack")
        .forEach((e) => {
            e.classList.add('hide');
        });

    // 清空记录的图像并切入退场层级
    if (activeImg) {
        markImageClosing(activeImg);
        activeImg = null;
    }

    // 取消滚动锁定
    releaseScrollLock(wallpaperLockID);

    // 释放 tab 锁，恢复底部 tab 显示
    releaseTabLock(wallpaperLockID);

    // 关闭遮罩
    overlay.classList.remove('show');

    // 隐藏下载按钮
    downloadButton.classList.add("hide");

    // 隐藏大图分享按钮
    imgShareButton.classList.add("hide");

    // 隐藏全屏按钮并复位图标
    if (imgFullscreenButton) {
        imgFullscreenButton.classList.add("hide");
        imgFullscreenButton.innerHTML = FULLSCREEN_ENTER_SVG;
        imgFullscreenButton.setAttribute("aria-label", "全屏");
    }

    // 隐藏复制成功等轻提示气泡，与下载/分享按钮同步淡出
    hideToast();

    // 更新回到顶部按钮状态
    updateToTopBtnVisibility();

    // 隐藏图片标签
    if (showTags.checked) {
        hideTag();
    }

    // 地址栏退出单图分享路由（activeImg 已清空，由 syncUrlWithState 决定下一路径）
    syncUrlWithState();
}
// ================================== 开启图像 ==================================
function openImage(imgInfo) {
    // 打开图片之前：隐藏移动端底部 tab（tab 锁，随大图关闭恢复显示）
    requestTabLock(wallpaperLockID);

    // 取出原图
    let rawPath = imgInfo.dataset.original;

    // 若该图仍处于退场动画期间，立即取消退场状态
    clearImageClosing(imgInfo);

    // 开启图像
    imgInfo.classList.add('active');

    // 加载原图，结果保存，下载逻辑要用
    imgInfo.fetchResult = fetchImageWithProgress(rawPath, imgInfo);

    // 记录显示图像
    activeImg = imgInfo;

    // 滚动锁定
    requestScrollLock(wallpaperLockID);

    // 打开遮罩
    overlay.classList.add('show');

    // 显示下载按钮
    downloadButton.classList.remove("hide");

    // 显示大图分享按钮
    imgShareButton.classList.remove("hide");

    // 显示左上角全屏按钮（确保为进入全屏图标）
    if (imgFullscreenButton) {
        imgFullscreenButton.innerHTML = FULLSCREEN_ENTER_SVG;
        imgFullscreenButton.setAttribute("aria-label", "全屏");
        imgFullscreenButton.classList.remove("hide");
    }

    // 更新回到顶部按钮状态
    updateToTopBtnVisibility();

    // 显示图片标签（常规预览与「图片全屏展示」默认铺满打开均保留标签）
    if (showTags.checked) {
        showTag(imgInfo)
    }

    // 地址栏同步为单图分享路由 /i/<pic_id>/
    syncUrlWithState();
}
// ================================== 真全屏（沉浸锁定态）控制 ==================================
function toggleImgFullscreen() {
    if (!activeImg) return;
    if (isTrueFullscreen) {
        exitTrueFullscreen();
    } else {
        enterTrueFullscreen();
    }
}

async function enterTrueFullscreen() {
    if (isTrueFullscreen || isEnteringFullscreen || !activeImg) return;
    isEnteringFullscreen = true;

    try {
        // 首次进入真全屏前弹出大型确认框（仅确认后写入记录）
        if (!localStorage.getItem(FULLSCREEN_TIP_HASH)) {
            const tipText = getTranslation("onceTips.fullscreen", currentLangPack)
                || "全屏将隐藏全部按钮，按 Esc 或系统返回退出。\n连续点击屏幕 5 次可呼出退出按钮。";
            const confirmed = await showDialog(tipText, false);
            if (!confirmed || !activeImg) return;
            localStorage.setItem(FULLSCREEN_TIP_HASH, "true");
        }

        isTrueFullscreen = true;
        fsTapTimestamps = [];
        document.documentElement.classList.add('true-fullscreen');

        // 切换全屏按钮为「退出全屏」图标并隐藏三枚按钮（进度条保留，加载完自动隐藏）
        if (imgFullscreenButton) {
            imgFullscreenButton.innerHTML = FULLSCREEN_EXIT_SVG;
            imgFullscreenButton.setAttribute("aria-label", "退出全屏");
            imgFullscreenButton.classList.add("hide");
        }
        downloadButton.classList.add("hide");
        imgShareButton.classList.add("hide");
        if (typeof hideToast === 'function') {
            hideToast();
        }

        // 真全屏隐藏图片标签
        if (showTags.checked) {
            hideTag();
        }

        // 压入同路径虚拟历史记录，接住手机系统返回键 / 边缘侧滑返回
        window.history.pushState(
            Object.assign({}, window.history.state, { fullscreen: true }),
            '',
            window.location.href
        );
        hasFullscreenHistoryEntry = true;

        // 优先调用浏览器原生 Fullscreen API（附带 navigationUI: "hide" 隐藏系统栏；iOS Safari 等不支持时静默回退视口铺满）
        hasEnteredNativeFullscreen = false;
        nativeFsEnteredAt = 0;
        const fsEl = document.documentElement;
        const reqFs = fsEl.requestFullscreen || fsEl.webkitRequestFullscreen;
        if (reqFs) {
            try {
                const p = fsEl.requestFullscreen
                    ? fsEl.requestFullscreen({ navigationUI: "hide" })
                    : reqFs.call(fsEl);
                if (p && typeof p.catch === 'function') p.catch(() => {});
            } catch (e) {
                try {
                    const p = reqFs.call(fsEl);
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } catch (_) {}
            }
        }

        // 原位丝滑切换至真全屏尺寸（按可视区 100% 完整显示或强制铺满）
        calculateAnimation(activeImg);
    } finally {
        isEnteringFullscreen = false;
    }
}

function exitTrueFullscreen(options = {}) {
    if (!isTrueFullscreen) return;
    const { fromPopstate = false, skipRestore = false } = options;

    isTrueFullscreen = false;
    hasEnteredNativeFullscreen = false;
    nativeFsEnteredAt = 0;
    fsTapTimestamps = [];
    document.documentElement.classList.remove('true-fullscreen');
    if (fsExitBtnTimer) {
        clearTimeout(fsExitBtnTimer);
        fsExitBtnTimer = null;
    }

    // 若浏览器处于原生全屏，一并退出
    const fsActive = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsActive) {
        const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
        if (exitFs) {
            try {
                const p = exitFs.call(document);
                if (p && typeof p.catch === 'function') p.catch(() => {});
            } catch (e) {}
        }
    }

    // 若非系统返回触发，清理之前压入的虚拟历史记录，避免污染后退栈
    if (hasFullscreenHistoryEntry) {
        hasFullscreenHistoryEntry = false;
        if (!fromPopstate) {
            ignoreNextFsPopstate = true;
            window.history.back();
        }
    }

    // 恢复左上角按钮为「进入全屏」图标
    if (imgFullscreenButton) {
        imgFullscreenButton.innerHTML = FULLSCREEN_ENTER_SVG;
        imgFullscreenButton.setAttribute("aria-label", "全屏");
    }

    // 退回上一层预览态（恢复三枚按钮、标签与对应预览缩放）
    if (!skipRestore && activeImg) {
        downloadButton.classList.remove("hide");
        imgShareButton.classList.remove("hide");
        if (imgFullscreenButton) {
            imgFullscreenButton.classList.remove("hide");
        }
        if (showTags.checked) {
            showTag(activeImg);
        }
        calculateAnimation(activeImg);
    }
}

// 监听原生全屏状态变化（如 PC 按 Esc 或安卓退出原生全屏）
function handleFullscreenChange() {
    const fsActive = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (fsActive) {
        hasEnteredNativeFullscreen = true;
        nativeFsEnteredAt = Date.now();
        if (activeImg) {
            calculateAnimation(activeImg);
        }
        return;
    }

    if (isTrueFullscreen) {
        // 仅当确实稳定进入过原生全屏（超过最小稳定时长）后再退出，才联动退出真全屏；
        // 防止部分 WebView 浏览器（如 Via）不支持整页全屏而瞬间回弹时把真全屏状态连带踢出
        const stayedMs = hasEnteredNativeFullscreen ? (Date.now() - nativeFsEnteredAt) : 0;
        hasEnteredNativeFullscreen = false;
        nativeFsEnteredAt = 0;
        if (stayedMs >= NATIVE_FS_MIN_STABLE_MS) {
            exitTrueFullscreen();
        } else if (activeImg) {
            calculateAnimation(activeImg);
        }
    } else if (activeImg) {
        calculateAnimation(activeImg);
    }
}
document.addEventListener('fullscreenchange', handleFullscreenChange);
document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

// 键盘 Esc 兜底退出（兼容未进入原生全屏时的真全屏态）
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isTrueFullscreen) {
        e.preventDefault();
        exitTrueFullscreen();
    }
});

// 视口尺寸变化（如屏幕旋转、全屏切换、移动端浏览器底栏伸缩）时重新计算缩放
function recalcActiveImage() {
    if (activeImg) {
        calculateAnimation(activeImg);
    }
}
window.addEventListener('resize', recalcActiveImage);
if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', recalcActiveImage);
}
if (overlay && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(recalcActiveImage).observe(overlay);
}

// 急戳保险：真全屏下 2.5 秒内任意位置按下 5 次（允许手指滑动），左上角临时浮现退出按钮 3 秒
document.addEventListener('pointerdown', (e) => {
    if (!isTrueFullscreen) return;
    if (imgFullscreenButton && imgFullscreenButton.contains(e.target)) return;

    const now = Date.now();
    fsTapTimestamps = fsTapTimestamps.filter((t) => now - t <= FS_TAP_WINDOW_MS);
    fsTapTimestamps.push(now);

    if (fsTapTimestamps.length >= FS_TAP_THRESHOLD) {
        fsTapTimestamps = [];
        if (imgFullscreenButton) {
            imgFullscreenButton.classList.remove('hide');
            if (fsExitBtnTimer) clearTimeout(fsExitBtnTimer);
            fsExitBtnTimer = setTimeout(() => {
                if (isTrueFullscreen && imgFullscreenButton) {
                    imgFullscreenButton.classList.add('hide');
                }
                fsExitBtnTimer = null;
            }, FS_EXIT_BTN_MS);
        }
    }
});

// ================================== 获取元素未变换时的视口几何位置 ==================================
function getUntransformedRect(el) {
    let left = 0;
    let top = 0;
    let cur = el;
    while (cur) {
        left += cur.offsetLeft - cur.scrollLeft + cur.clientLeft;
        top += cur.offsetTop - cur.scrollTop + cur.clientTop;
        cur = cur.offsetParent;
    }
    return {
        left: left - window.scrollX,
        top: top - window.scrollY,
        width: el.offsetWidth,
        height: el.offsetHeight
    };
}
// ================================== 图片动画计算 ==================================
function calculateAnimation(imgInfo) {
    // 防止在图片未加载完成时点击导致除以 0 (Infinity) 崩溃
    if (imgInfo.naturalWidth === 0) {
        // 拒绝放大未加载好的图片
        return;
    }

    // 缩放策略：默认 OFF 为 100% 完整显示（contain，横图按宽/竖图按高顶满不裁切）；
    // 开启「强制铺满全屏」后为 cover（允许裁切，预览与真全屏均生效）
    const coverMode = isForceFillEnabled();
    // 普通预览且开启「显示图片标签」（非强制铺满）时，为底部标签栏保留微幅让位
    const reserveTagSpace = !isTrueFullscreen && !coverMode && showTags.checked;
    const ratio = reserveTagSpace ? (isMobileLayout ? 0.87 : 0.92) : 1;
    imgInfo.classList.toggle('fill-screen', ratio === 1);

    // 获取图片未经过 transform 缩放位移时的视口几何信息（支持在 active 态实时重算）
    const rect = getUntransformedRect(imgInfo);
    if (rect.width === 0 || rect.height === 0) return;

    // 获取图片中心点坐标
    const imgCenterX = rect.left + rect.width / 2;
    const imgCenterY = rect.top + rect.height / 2;

    // 优先使用 fixed 遮罩层 #imgOverlay 的实时宽高：
    // PC 端不含右侧滚动条预留槽，移动端严格跟随浏览器自带底栏收起/展开的动态可视高度
    const viewportWidth = (overlay && overlay.clientWidth) || document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = (overlay && overlay.clientHeight) || document.documentElement.clientHeight || window.innerHeight;

    // 获取屏幕中心点坐标（顶满态严格居中；普通预览显示标签时略微上移）
    const offsetUp = reserveTagSpace ? viewportHeight * 0.03 : 0;
    const viewportCenterX = viewportWidth / 2;
    const viewportCenterY = (viewportHeight / 2) - offsetUp;

    // 计算需要移动的距离
    const moveX = viewportCenterX - imgCenterX;
    const moveY = viewportCenterY - imgCenterY;

    // 提取图片在容器中的真实显示大小（offsetWidth/offsetHeight 为原始未缩放排版尺寸）
    let realImgWidth, realImgHeight;
    const naturalRatio = imgInfo.naturalWidth / imgInfo.naturalHeight;
    const boxRatio = rect.width / rect.height;

    if (naturalRatio > boxRatio) {
        // 图片比盒子更扁，左右撑满，上下有留白
        realImgWidth = rect.width;
        realImgHeight = rect.width / naturalRatio;
    } else {
        // 图片比盒子更瘦，上下撑满，左右有留白
        realImgWidth = rect.height * naturalRatio;
        realImgHeight = rect.height;
    }

    // 统一根据图片真实显示大小进行缩放
    // 顶满/铺满态（ratio === 1）增加 2px（每边约 1px）亚像素兜底，
    // 消除移动端 2 列网格取整与 rotate(90deg) 光栅化造成的单侧 1px 浅色缝隙
    const bleedPx = ratio === 1 ? 2 : 0;
    const targetWidth = viewportWidth * ratio + bleedPx;
    const targetHeight = viewportHeight * ratio + bleedPx;

    let scaleX;
    let scaleY;
    let rotateDeg = 0;

    if (isMobileLayout && naturalRatio > 1) {
        // 移动端仅对横图（宽 > 高）旋转 90° 展示；竖图与方图保持正向不旋转
        rotateDeg = 90;
        scaleX = targetWidth / realImgHeight;
        scaleY = targetHeight / realImgWidth;
    } else {
        scaleX = targetWidth / realImgWidth;
        scaleY = targetHeight / realImgHeight;
    }

    // 强制铺满取最大值（cover，允许裁切）；默认取最小值（contain，横图按宽/竖图按高 100% 完整展示）
    const scale = coverMode ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);

    // 将计算结果赋值给 CSS 变量
    imgInfo.style.setProperty('--tx', `${moveX}px`);
    imgInfo.style.setProperty('--ty', `${moveY}px`);
    imgInfo.style.setProperty('--scale', scale);
    imgInfo.style.setProperty('--rotate', `${rotateDeg}deg`);
}