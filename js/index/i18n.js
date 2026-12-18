// 开发环境兜底：生产环境由 build.py 注入的内联 <script> 提前定义 DATA_PATHS
if (typeof DATA_PATHS === 'undefined') {
    var DATA_PATHS = {
        filter: '/Filter.json',
        tagData: '/lang/tagData.json',
        lang: {},
        isCompiled: false,
        r2Domain: ''
    };
}

// 当前语言包
let currentLangPack = {};

function getInitialLanguage() {
    // 复用 guide.js 的统一语言决策（爬虫按路径、老用户按 localStorage、新用户按浏览器语言）
    if (typeof resolveTargetLanguage === 'function') {
        return resolveTargetLanguage();
    }
    // 兜底：若独立加载 i18n.js 未引入 guide.js，保持按路径与本地偏好判定
    if (/^\/en(\/|$)/.test(window.location.pathname)) {
        return 'en';
    }
    return localStorage.getItem("preferredLanguage") || "zh";
}

// 全局变量，查询当前语言
let currentLanguage = getInitialLanguage();

// 核心运行期数据库，纯 ID 化，常驻内存
let runtimeDatabase = [];

// ===========================================单图路由辅助===========================================
// 根据图片路径生成全局唯一的单图 ID（大写前缀 + 下划线 + 原文件名，不带扩展名）
// ATCG_ = 立绘(story_atcg) / BG_ = 背景(story_bg) / CG_ = 兜底
window.getPicIdFromFile = function (filePath) {
    const base = filePath.split('/').pop().replace(/\.png$/i, '');
    if (filePath.includes('/story_atcg/')) return 'ATCG_' + base;
    if (filePath.includes('/story_bg/')) return 'BG_' + base;
    return 'CG_' + base;
};

// 单图 ID → 图片数据条目 的 O(1) 反查表，initData() 完成后构建
window.picIdToFileMap = {};

// 判断当前是否在本地源码模式运行（生产打包产物 isCompiled=true，即使本地预览也走线上已编译逻辑）
const hostname = window.location.hostname;
const isLocal = !DATA_PATHS.isCompiled && (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.startsWith('10.') ||
    hostname.startsWith('172.') ||
    hostname.startsWith('192.168.')
);

// 动态更新 og:url 为当前完整 URL（含查询参数），确保社交分享卡片携带筛选状态
(function updateOgUrl() {
    const ogUrlEl = document.querySelector('meta[property="og:url"]');
    if (ogUrlEl) {
        ogUrlEl.setAttribute('content', window.location.href);
    }
})();

// ===========================================标签翻译===========================================
// 分类 → 路由前缀映射（只有这五个分类拥有落地页路由）
const CATEGORY_ROUTE_PREFIX = {
    character: '/c/',
    versionCode: '/v/',
    mainLine: '/s/',
    event: '/e/',
    anecdote: '/a/'
};

const I18n = {
    dictionary: {},
    zhToIdMap: {},
    categoryMap: {},   // 自动从 JSON 构建的分类表：{ "mainLine": ["id1", "id2"], ... }
    allTagsPool: [],   // 系统所有纯 ID 集合，给输入提示用
    idToRouteMap: {},  // 标签 ID → 路由路径（不含 /en 前缀），如 "vertin" -> "/c/vertin/"
    routeToIdMap: {},  // 路由路径 → 标签 ID 反查表，如 "/c/vertin/" -> "vertin"

    // 初始化引擎
    // promise里面保存的是tagData，是网站核心文件
    init() {
        // 立即保存 Promise，让其他模块可以 await，避免竞态
        this._initPromise = this._doInit();
        return this._initPromise;
    },

    async _doInit() {
        try {
            const response = await fetch(DATA_PATHS.tagData);
            this.dictionary = await response.json();

            // 遍历字典，一次性构建所有索引
            for (const [id, item] of Object.entries(this.dictionary)) {
                // 构建中文反查表
                this.zhToIdMap[item.zh] = id;

                // 自动收集分类数据，代替原来写死在代码里的 mainLinePool 等
                if (item.category) {
                    if (!this.categoryMap[item.category]) {
                        this.categoryMap[item.category] = [];
                    }
                    this.categoryMap[item.category].push(id);
                }

                // 加入全局 ID 池
                this.allTagsPool.push(id);

                // 构建标签路由双向查找表（year/Tone/special 不收录，不放入表）
                const prefix = CATEGORY_ROUTE_PREFIX[item.category];
                if (prefix && typeof item.slug === 'string') {
                    // 汇总标签（slug 为空）直接映射到分类根路径，如 "/s/"
                    const route = prefix + (item.slug ? item.slug + '/' : '');
                    this.idToRouteMap[id] = route;
                    this.routeToIdMap[route] = id;
                }
            }
        } catch (error) {
            console.error("字典加载失败:", error);
        }
    },

    // 翻译显示词
    Translate(id) {
        if (this.dictionary[id] && this.dictionary[id][currentLanguage]) {
            return this.dictionary[id][currentLanguage];
        }
        // 没查到原样返回
        return id;
    },

    // 查询显示词条的id
    parse(displayWord) {
        const query = displayWord.trim().toLowerCase();
        for (const [id, langs] of Object.entries(this.dictionary)) {
            if (langs.zh.toLowerCase() === query || langs.en.toLowerCase() === query) {
                return id;
            }
        }
        return displayWord;
    },

    // 数据清洗转换: convert(zhString) 代替 washZHtoID
    convert(zhString) {
        return this.zhToIdMap[zhString] || zhString;
    }
};
// ================= 数据装载引擎 =================
// 将加载字典和清洗数据的动作打包
async function initData() {
    // 先启动多语言引擎
    await I18n.init();

    // 拉取工作区数据
    const response = await fetch(DATA_PATHS.filter);
    const rawData = await response.json();

    // 核心分流：本地运行时清洗，线上直接读取
    if (isLocal) {
        runtimeDatabase = rawData.map(item => ({
            ...item,
            // 将 tags 数组映射为纯 ID 的 tags 数组
            tags: item.tags.map(zh => I18n.convert(zh)),
            tone: (item.tone || []).map(zh => I18n.convert(zh))
        }));
    } else {
        // 这里假设 Python 脚本打包时已经把纯 ID 生成到了 tags 字段
        runtimeDatabase = rawData;
    }

    // 构建单图 ID → 图片条目 的 O(1) 反查表，供 /i/<pic_id>/ 单图路由使用
    window.picIdToFileMap = {};
    runtimeDatabase.forEach(item => {
        window.picIdToFileMap[getPicIdFromFile(item.file)] = item;
    });

    // 系统准备完毕，触发默认主线章节筛选
    const mainLineBtn = document.getElementById("mainLine");
    if (mainLineBtn) mainLineBtn.click();
}

// 启动系统，同时将 Promise 挂到全局
// 其他模块可通过 window._coreReady 等待核心筛选功能（I18n + runtimeDatabase）就绪
window._coreReady = initData();



// 拉取 JSON 语言包并加载到内存
// ===========================================显示文本翻译===========================================
// 内存缓存字典，存入解析好的语言包：{ "zh": {...}, "en": {...} }
let langPackCache = {};
// 存储加载状态的 Promise 字典 (防止用户手速太快，连续点击同一个语言导致并发请求)
let langLoadPromises = {};

// 拉取 JSON 语言包
async function loadLanguagePack(lang) {
    // 1. 命中内存缓存：如果已经加载并解析过，直接秒回
    if (langPackCache[lang]) {
        currentLangPack = langPackCache[lang]; // 同步更新全局变量
        return langPackCache[lang];
    }

    // 2. 命中请求拦截：如果刚好正在拉取这个语言，且还没回来，就排队等待那个 Promise
    if (langLoadPromises[lang]) {
        return langLoadPromises[lang];
    }

    // 3. 真正发起请求，并把这个动作封装成 Promise 存起来
    langLoadPromises[lang] = (async () => {
        try {
            const response = await fetch(DATA_PATHS.lang[lang] || `/lang/${lang}.json`);
            if (!response.ok) {
                console.error(`多语言文件加载失败 (${lang})：`, response.status);
                return null;
            }

            const data = await response.json();

            // 存入内存缓存
            langPackCache[lang] = data;
            // 更新你原本代码里的全局变量
            currentLangPack = data;

            return data;
        } catch (error) {
            console.error(`多语言文件加载异常 (${lang})：`, error);
            return null;
        } finally {
            // 请求结束（不管成功还是失败），把 Promise 占位符清空，释放内存
            langLoadPromises[lang] = null;
        }
    })();

    return langLoadPromises[lang];
}

// 解析嵌套的 JSON 键值
// 将 "guide.title" 转换为 obj["guide"]["title"]
// 这个函数填入id和当前语言包可以直接获取显示文本
function getTranslation(key, data) {
    // 使用 reduce 沿着键名路径一层层剥开对象
    const result = key
        .split('.')
        .reduce(
            (obj, i) => (obj ? obj[i] : null), data
        );
    // 如果值是数组，说明是多行文本，用换行符连接后返回
    if (Array.isArray(result)) return result.join('\n');
    return result;
}

// 遍历DOM进行替换
function applyLanguage(translations) {
    if (!translations) return;

    // ==================替换标准文本==================
    // 选中所有带有 data-i18n 属性的元素
    const textElements = document.querySelectorAll('[data-i18n]');
    textElements.forEach(el => {
        const key = el.getAttribute('data-i18n');
        const text = getTranslation(key, translations);
        if (text !== null) {
            el.textContent = text;
        }
    });

    // ==================替换伪元素文本==================
    // 选中所有带有 data-i18n-before 属性的元素
    const beforeElements = document.querySelectorAll('[data-i18n-before]');
    beforeElements.forEach(el => {
        // 拿到key，把key翻译为文本
        const key = el.getAttribute('data-i18n-before');
        const text = getTranslation(key, translations);

        // 把翻译的文本写入到显示文本中
        // css负责显示
        if (text !== null) {
            // 将读取到的文本写入 data-before-text 属性
            el.setAttribute('data-before-text', text);
        }
    });

    // ==================替换移动端短文本 (data-short)==================
    // 短文本必须写data-short然后用css attr 伪元素替换
    // data-short是专供移动端的短文本，因为空间不足
    // 逻辑就是，普通(电脑)显示的时候，不使用伪元素
    // 移动端css里面使用伪元素同时，关闭(字体大小设0)普通文本显示
    // 从而实现，移动端独立显示，且独立显示由css自动控制，不需要js介入
    // 所以，控制伪元素的时候，css控制属性都要写在伪元素属性里面
    // data-i18n-short属性只是指定，短文本所在位置
    // data-short才是用来显示的文本，所以 attr(data-short)
    const shortElements = document.querySelectorAll('[data-i18n-short]');
    shortElements.forEach(el => {
        // 读取专属的短文本 Key
        const key = el.getAttribute('data-i18n-short');
        const text = getTranslation(key, translations);

        if (text !== null && text !== undefined) {
            // 将翻译好的短文本写入 data-short 属性（不覆盖 Key！）
            el.setAttribute('data-short', text);
        }
    });

    // ==================替换 Placeholder==================
    const placeholderElements = document.querySelectorAll('[data-i18n-placeholder]');
    placeholderElements.forEach(el => {
        const key = el.getAttribute('data-i18n-placeholder');
        const text = getTranslation(key, translations);
        if (text !== null) {
            // 直接修改 DOM 元素的 placeholder 属性
            el.placeholder = text;
        }
    });

    // ==================替换标签==================
    const tagElements = document.querySelectorAll('[data-raw-tag]');
    tagElements.forEach(el => {
        const rawID = el.getAttribute('data-raw-tag');
        // 直接调用 I18n 引擎，传入纯 ID 获取新语言下的文本
        el.textContent = I18n.Translate(rawID);
    });
}

// 切换语言，主函数
// replaceHistory：页面初始化时传 true，用 replaceState 避免产生重复的历史记录
// （否则从外部链接进入后按后退会原地停留一次）；用户主动切换语言时保持 pushState
async function switchLanguage(lang, replaceHistory = false) {
    // 修改 <html> 标签的 lang 属性
    document.documentElement.lang = lang;
    // 更新全局变量（直接以传入的 lang 为准，避免爬虫不写 localStorage 时被误重置）
    currentLanguage = lang;

    // 动态修改地址栏 URL（基于虚拟目录 /en/ 替代旧的 ?lang=en 参数）
    // 保留当前子路径（如 /c/vertin/ ↔ /en/c/vertin/），同时保留查询参数
    const currentPath = window.location.pathname.replace(/^\/en(?=\/|$)/, '') || '/';
    const historyFn = replaceHistory ? history.replaceState : history.pushState;
    if (lang === 'en') {
        historyFn.call(history, null, '', '/en' + currentPath + window.location.search);
    } else {
        historyFn.call(history, null, '', currentPath + window.location.search);
    }

    // 同步更新 canonical 链接，确保与当前语言路径一致
    const canonicalEl = document.querySelector('link[rel="canonical"]');
    if (canonicalEl) {
        canonicalEl.href = window.location.origin + (lang === 'en' ? '/en' + currentPath : currentPath);
    }
    // 同步更新 og:url 为当前完整 URL（含查询参数），确保社交分享卡片携带筛选状态
    const ogUrlEl = document.querySelector('meta[property="og:url"]');
    if (ogUrlEl) {
        ogUrlEl.setAttribute('content', window.location.href);
    }

    // 通知布局控制器更新宽度
    const tagList = document.getElementById("tagList");
    let activeItem = tagList.querySelector(".item.active");
    if (activeItem) {
        updateLayoutWidth(activeItem.id);
    }

    // 拉取数据并渲染
    const data = await loadLanguagePack(lang);
    applyLanguage(data);

    // 重新渲染输入提示框
    updateTips();

    // 语言包应用完成后同步浏览器标签页标题
    updateDocumentTitle();
}