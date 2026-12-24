const shareBtn = document.getElementById('share');
const shareContent = document.getElementById("shareButton");
const shareWithAPI = document.getElementById("shareWithAPI");

shareBtn.addEventListener('click', async () => {
    // 获取当前网页的链接/图片链接
    const shareURL = generateShareUrl();

    // 使用 Web Share API
    if (shareWithAPI.checked) {
        // 支持 Web Share API
        if (navigator.share) {
            try {
                // 分享成功
                await navigator.share({
                    title: 'Reverse: 1999 Wallpapers',
                    text: '司辰向您分享了一部分见闻...',
                    url: shareURL
                });
                shareSuccess(shareContent);
            } catch (error) {
                // 用户点击了取消，或者分享失败
                shareWhatttttttHappen(shareContent);
            }
        } else {
            // 不支持 Web Share API
            try {
                await copyText(shareURL);
                shareSuccess(shareContent);
                showDialog("当前环境不支持原生分享，已为您复制链接到剪贴板！", true);
            } catch (err) {
                console.error('复制失败:', err);
                shareWhatttttttHappen(shareContent);
                showDialog("复制可能失败！请手动复制浏览器地址栏链接。", true);
            }
        }
        // 只复制到剪切板
    } else {
        try {
            await copyText(shareURL);
            shareSuccess(shareContent, getTranslation("settings.about.share.copied", currentLangPack));
        } catch (err) {
            console.error('复制失败:', err);
            shareWhatttttttHappen(shareContent);
            showDialog("复制可能失败！请手动复制浏览器地址栏链接。", true);
        }
    }
});

// 分享反馈统一时长：按钮复原与 toast 淡出同刻开始（过渡时长均为 250ms），视觉上同步收尾
const SHARE_FEEDBACK_MS = 3000;

// 大图分享完成后的极简几何对勾 SVG（与下载/分享图标同规格）
const SHARE_CHECK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="butt" stroke-linejoin="miter" aria-hidden="true" data-icon="check"><polyline points="4.5 12 9.5 17 19.5 7"/></svg>';

// 按钮反馈展示（含恢复锁）：
// 反馈展示期间再次触发时，保留最初缓存的原始文本——
// 否则当前显示的 ✔/? 等反馈字符会被当成"原始文本"写进缓存，复原后按钮永久变形
// 全站所有"点击后显示反馈、定时恢复"的按钮统一走此函数
function showButtonFeedback(targetBtn, feedbackContent, duration = SHARE_FEEDBACK_MS, isHtml = false) {
    // 恢复锁：仅第一次进入时缓存原始内容（如 SVG 图标 / 分享文字）
    if (!targetBtn.dataset.feedbackActive) {
        targetBtn.dataset.originalHtml = targetBtn.innerHTML;
        targetBtn.dataset.feedbackActive = 'true';
    }
    if (isHtml) {
        targetBtn.innerHTML = feedbackContent;
    } else {
        targetBtn.textContent = feedbackContent;
    }
    targetBtn.style.backgroundColor = '#ffffff';

    // 重置该按钮独立的复原计时器（从最后一次触发起算完整展示时长）
    if (targetBtn.dataset.feedbackTimer) {
        clearTimeout(parseInt(targetBtn.dataset.feedbackTimer, 10));
    }
    targetBtn.dataset.feedbackTimer = String(setTimeout(() => {
        if (targetBtn.dataset.originalHtml !== undefined) {
            targetBtn.innerHTML = targetBtn.dataset.originalHtml;
        }
        targetBtn.style.backgroundColor = '';
        delete targetBtn.dataset.feedbackActive;
        delete targetBtn.dataset.originalHtml;
        delete targetBtn.dataset.feedbackTimer;
    }, duration));
}

// 分享成功!
// targetBtn 为反馈所在按钮，custom 为自定义反馈内容（默认自绘对勾 SVG），isHtml 为 true 时以 HTML/SVG 写入
function shareSuccess(targetBtn, custom, isHtml = false) {
    if (custom !== undefined) {
        showButtonFeedback(targetBtn, custom, SHARE_FEEDBACK_MS, isHtml);
    } else {
        showButtonFeedback(targetBtn, SHARE_CHECK_SVG, SHARE_FEEDBACK_MS, true);
    }
}

// 分享失败...
// 这个注释只是为了让IDE不报错，因为t太多了...
// noinspection SpellCheckingInspection
function shareWhatttttttHappen(targetBtn) {
    showButtonFeedback(targetBtn, '?');
}

// ===================== 大图分享按钮 =====================
// 大图预览右上角的分享按钮：分享当前单图链接 /i/<pic_id>/（不附加任何筛选参数）
async function shareImg() {
    const imgShareBtn = document.getElementById('imgShare');
    if (!imgShareBtn) return;

    const shareURL = window.location.origin + getStatePath();

    // 支持系统分享：弹出原生分享面板（面板本身就是反馈，无需 toast）
    if (shareWithAPI.checked && navigator.share) {
        try {
            await navigator.share({
                title: 'Reverse: 1999 Wallpapers',
                text: '司辰向您分享了一部分见闻...',
                url: shareURL
            });
            shareSuccess(imgShareBtn, SHARE_CHECK_SVG, true);
        } catch (error) {
            // 用户取消系统分享，静默处理
        }
        return;
    }

    // 回退：复制到剪贴板 + toast 提示
    try {
        await copyText(shareURL);
        shareSuccess(imgShareBtn, SHARE_CHECK_SVG, true);
        if (activeImg) {
            showToast(getTranslation("settings.about.share.copiedToast", currentLangPack));
        }
    } catch (err) {
        console.error('复制失败:', err);
        shareWhatttttttHappen(imgShareBtn);
        if (activeImg) {
            showToast(getTranslation("settings.about.share.copyFailedToast", currentLangPack));
        }
    }
}

// ===================== 轻量提示气泡 =====================
// 样式（定位/外观）由 CSS 负责，这里只管理文本与显隐
let toastTimer = null;

function showToast(text) {
    const toast = document.getElementById('toast');
    if (!toast || !text) return;

    toast.textContent = text;
    toast.classList.remove('hide');

    // 重复触发时重置计时器，保证完整展示时长
    // 时长与按钮反馈统一（SHARE_FEEDBACK_MS），淡出与按钮复原同刻开始
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toast.classList.add('hide');
        toastTimer = null;
    }, SHARE_FEEDBACK_MS);
}

// 立即隐藏轻提示气泡并清理计时器（如关闭大图预览时与下载/分享按钮同步淡出）
function hideToast() {
    if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
    }
    const toast = document.getElementById('toast');
    if (toast) {
        toast.classList.add('hide');
    }
}

// 把中文替换为base64编码，方便分享
function encodeBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

// 将 Base64 还原为中文
function decodeBase64(base64) {
    try {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return new TextDecoder().decode(bytes);
    } catch (e) {
        // 如果别人乱改了参数导致解密失败，直接返回 null
        return null;
    }
}

// 生成带有参数的高级分享链接
function generateShareUrl() {
    // 是否需要高级分享链接
    const shareWithTag = document.getElementById("shareWithTag");

    // 当前筛选状态对应的规范路径（语言已通过虚拟目录 /en/ 编码在路径中）
    // 注意：不能直接用 location.pathname——设置面板打开时它可能是 /about/ 等设置页路径
    const baseUrl = window.location.origin + getStatePath();
    const params = new URLSearchParams();

    // 单图预览中：直接分享单图链接 /i/<pic_id>/，不附加任何筛选参数
    if (activeImg && activeImg.dataset && activeImg.dataset.original) {
        return baseUrl;
    }

    // 如果不需要高级分享（分享纯净状态链接）
    if (!shareWithTag.checked) {
        return baseUrl;
    }

    // 处理精确筛选参数
    const preciseCheck = document.getElementById("preciseScreening");
    const isPrecise = preciseCheck ? preciseCheck.checked : false;

    if (window.currentActiveSearchMode === 'text') {
        // 文本筛选：沿用 Base64 参数机制
        const rawText = document.getElementById("input").value.trim();
        if (rawText) {
            params.set('mode', 'text');
            params.set('q', encodeBase64(rawText));
            params.set('precise', isPrecise);
        }
    } else if (window.currentActiveSearchMode === 'tag') {
        const pool = document.getElementById("submitPool");
        const waiting = pool.querySelectorAll('.waiting');
        if (waiting.length === 1) {
            // 单标签：路径已承载标签（/c/vertin/），仅在开启精确筛选时附参数
            if (isPrecise) {
                params.set('precise', isPrecise);
            }
        } else if (waiting.length > 1) {
            // 多标签：沿用 Base64 参数机制
            let tags = [];
            for (let child of waiting) {
                tags.push(child.textContent);
            }
            params.set('mode', 'tag');
            params.set('q', encodeBase64(tags.join(','))); // 标签之间用逗号隔开
            params.set('precise', isPrecise);
        }
    }

    const queryStr = params.toString();
    return queryStr ? `${baseUrl}?${queryStr}` : baseUrl;
}
