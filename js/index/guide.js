const guidePage = document.getElementById('guide');

const optionZH = document.getElementById('optionZH');
const optionEN = document.getElementById('optionEN');

const choiceZHApper = document.getElementById('choiceZH');
const choiceENApper = document.getElementById("choiceEN");

const confirmBtn = document.getElementById("guideCONFIRM");

// 屏幕锁定唯一编码
const lockID = "guide_" + (++lockCounter);

// 显示引导页面
function openGuide() {
    guidePage.classList.add("show");

    requestScrollLock(lockID);
}

// 常见搜索引擎与社交卡片爬虫 UA 判定（保护静态中/英文落地页 SEO，爬虫严格按 URL 路径渲染）
const BOT_UA_RE = /bot|crawler|spider|slurp|mediapartners|facebookexternalhit|whatsapp|telegrambot|discordbot|twitterbot|linkedinbot|embedly|quora link preview|pinterest|applebot|duckduckbot|yandex|baiduspider|sogou|bytespider|petalbot/i;

function isSearchBot() {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    return BOT_UA_RE.test(ua);
}

// 识别浏览器语言：中文系（zh / zh-CN / zh-TW / zh-HK 等）→ "zh"，其余一律 → "en"
function detectBrowserLanguage() {
    const browserLang = (typeof navigator !== 'undefined' && navigator.language) ? navigator.language : '';
    return browserLang.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

// 统一语言决策函数（供 guide.js 初始化与 i18n.js 同步初值共用，避免竞态）：
// 1. 爬虫：严格按 URL 路径（/en → en，其余 → zh），不读写 localStorage
// 2. 老用户（localStorage 有合法偏好）：无条件以本地偏好为准（跨语言分享链接自动切回熟悉语言，且绝不覆盖偏好）
// 3. 纯新用户（localStorage 为空）：按浏览器语言自动识别（zh* → zh，其余 → en）
function resolveTargetLanguage() {
    if (isSearchBot()) {
        return /^\/en(\/|$)/.test(window.location.pathname) ? 'en' : 'zh';
    }
    const localLang = localStorage.getItem("preferredLanguage");
    if (localLang === 'zh' || localLang === 'en') {
        return localLang;
    }
    return detectBrowserLanguage();
}

// 初始化页面：根据爬虫/本地偏好/浏览器语言自动决定语言（不再首次自动弹引导页，用户可随时在设置中手动切换）
async function initLanguage() {
    const bot = isSearchBot();
    const localLang = bot ? null : localStorage.getItem("preferredLanguage");
    const targetLang = resolveTargetLanguage();

    // 纯新真实用户首次访问：将自动识别结果写入 localStorage，后续均以存储偏好为准
    if (!bot && localLang !== 'zh' && localLang !== 'en') {
        localStorage.setItem("preferredLanguage", targetLang);
    }

    // 1. 同步语言选择框（设置 → 切换语言弹窗）的 UI 状态
    if (targetLang === "en") {
        optionEN.checked = true;
        choiceENApper.classList.add("checked");
        choiceZHApper.classList.remove("checked");
    } else {
        optionZH.checked = true;
        choiceZHApper.classList.add("checked");
        choiceENApper.classList.remove("checked");
    }

    // 2. 核心：执行语言切换、地址栏同步并拉取语言包渲染
    // 页面初始化阶段用 replaceState，避免历史记录里多出一条相同页面
    await switchLanguage(targetLang, true);
}

// 选择语言和保存设置
function ZHChecked() {
    choiceZHApper.classList.add("checked");
    choiceENApper.classList.remove("checked");

    localStorage.setItem("preferredLanguage", "zh");
    switchLanguage("zh");
}
function ENChecked() {
    choiceENApper.classList.add("checked");
    choiceZHApper.classList.remove("checked");

    localStorage.setItem("preferredLanguage", "en");
    switchLanguage("en");
}

// 监听用户操作
optionZH.addEventListener('change', ZHChecked);
optionEN.addEventListener('change', ENChecked);

// 确定按钮
confirmBtn.addEventListener('click', () => {
    // 如果用户没有点按选项，获取当前选项并存入
    const isZH = optionZH.checked
    let preferLang
    if (isZH) {
        preferLang = "zh";
    } else {
        preferLang = "en";
    }
    localStorage.setItem("preferredLanguage", preferLang);

    // 隐藏语言选择页
    guidePage.classList.remove("show");

    // 释放屏幕锁定
    releaseScrollLock(lockID);
});

// 初始化
document.addEventListener('DOMContentLoaded', initLanguage);