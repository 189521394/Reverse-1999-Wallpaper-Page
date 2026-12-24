# AGENTS.md

本文件为所有在此仓库中工作的 AI 编码助手（Antigravity、Codex、Cursor 等）提供通用项目规范、架构说明与关键约束。

## 核心规则

- **语言规范**：在本项目中，所有对话、解答以及生成的代码注释必须使用中文。
- **零构建纯静态**：无前端框架、无 npm 依赖，所有 HTML/CSS/原生 JS 由浏览器直接加载（非 ES Module，全部运行在全局作用域）。

## 项目概述

《重返未来：1999》官方 CG 静态壁纸浏览与下载站（线上地址：`https://r9wallpaper.org/`，部署于 Cloudflare Pages + Cloudflare R2）。

- 本仓库为 **HTML/CSS/JS 源码仓库**（[189521394/Reverse-1999-Wallpaper-Page](https://github.com/189521394/Reverse-1999-Wallpaper-Page)）
- `resource/` 是独立的资源中继仓库（Git LFS 管理图片），原始图源为 [myssal/Reverse-1999-CN-Asset](https://github.com/myssal/Reverse-1999-CN-Asset)
- 本地主要开发 IDE：JetBrains WebStorm

## 本地开发与测试

**必须**使用专用本地服务器 `tools/runServer.py`，**不要**使用 WebStorm 内置服务器或其他通用 HTTP 服务器（WebStorm 会将站点挂载到子路径 `/ProjectName/`，导致 `/resource/...` 绝对路径 404，且缺少 `/en/` 映射与 SPA 回退）：

```bash
python tools/runServer.py          # 默认 normal 模式，监听 8000 端口并打开浏览器
python tools/test_site.py --mode both  # Playwright 端到端回归测试（normal + build 双模式）
```

### `tools/runServer.py` 模式与路由

| 模式 (`DEBUG_MODE`) | 工作目录 | 用途 |
|---|---|---|
| `normal` | 项目根目录 | 日常开发，直接提供源码 |
| `build` | `dist/` | 生产模拟：先调用 `tools/build.py` 打包，再从 `dist/` 提供服务 |

`SimpleHTTPRequestHandler.translate_path` 重写实现四层映射：
1. `/i/<pic_id>/`：本地模拟 Worker 动态拦截，映射到对应语言首页，前端自动渲染并放大该图。
2. `/en/` 虚拟目录：剥离前缀映射到真实文件（`/en/` → `/index.html`，`/en/css/...` → `/css/...`）。
3. `/resource/` 资源映射：`normal` 模式定位项目根目录，`build` 模式从 `dist/` 向上一级定位。
4. SPA 回退：无扩展名且无实体文件的路径回退到 `index.html`，由前端 `handleUrlRouting` 还原状态。

## 生产构建（`tools/build.py`）

将源码打包到 `dist/`，四阶段流程：
1. **编译 `Filter.json`**：依据 `lang/tagData.json` 将中文标签与色调清洗为纯 ID（紧凑 JSON）；若存在未注册标签或色调则中断构建。
2. **合并 JS/CSS**：将 `index.html`、`propaganda.html`、`404.html` 中的 `/css/...` 与 `/js/...` 合并为 `bundle_*.css` / `bundle_*.js`，通过词法状态机剥离注释与多余空行。
3. **拷贝静态资源**：原样复制 `font/`、`lang/`、`favicon.png`、`_worker.js` 等（不拷贝 `sitemap.xml` 与 `resource/`）。
4. **生成 SEO 产物**：以 `dist/index.html` 为模板预渲染中英双语静态落地页，生成 Sitemap Index（`sitemap.xml` → `sitemap-zh.xml` + `sitemap-en.xml`，含图片节点），并向 `dist/_worker.js` 注入压缩后的单图字典（`PIC_DIRS` + `PIC_ID_TO_THUMB`）。

**关键构建约束**：
- bundle 引用**必须带前导 `/`**（如 `href="/bundle_index.css"`），否则 `/c/<slug>/` 等子目录落地页无法加载资源。
- `build.py` 会向 `dist/index.html` 注入 `<script>var DATA_PATHS={..., "isCompiled": true, "r2Domain": "https://img.r9wallpaper.org"}</script>`：
  - `i18n.js` 据 `DATA_PATHS.isCompiled` 自动关闭 `isLocal`（直接读取已编译 ID，不再清洗中文）。
  - `getURL.js` 读取 `DATA_PATHS.r2Domain`；`runServer.py` 的 `build` 模式在 `BUILD_IMAGE_SOURCE="local"` 时仅在内存中替换 HTML 中的 `r2Domain` 与图片前缀，不改写 bundle JS。

## SEO 结构化路由与前端不变量（重点约束）

由 `tools/build.py` 预渲染静态页 + 前端 `js/index/router.js` + `_worker.js` 共同支撑：

- **路由体系**（均提供 `/en/` 英文版）：
  - `/c/<slug>/`（角色）、`/v/<slug>/`（版本）
  - `/s/`、`/e/`、`/a/`（主线/活动/轶事汇总及子页），`/c/`、`/v/`（分类汇总索引）
  - `/preference/`、`/mail/`、`/about/`、`/debug/`（设置面板；`preference`/`debug` 为 `noindex`）
  - `/i/<pic_id>/`（单图分享，Worker 动态注入 OG、`noindex`）
- **slug 永久固化**：`lang/tagData.json` 中的 `slug` 为 URL 依据。**修改英文翻译不要改已有 slug**；新增词条后运行幂等脚本 `tools/add_slugs.py` 补全缺失 slug。
- **预渲染与首屏接管（Hydration）**：`build.py` 为每个标签生成 head 元信息（title/description/hreflang/og）、预填 `#submitPool`（严禁空白）、前 48 张带 `alt` 的 `<img>` 及 `window.__INITIAL_ROUTE__`。前端检测到 `__INITIAL_ROUTE__` 且预渲染 DOM 数量一致时不清空重绘，仅补齐状态供滚动续载；不一致时走常规重建。
- **地址栏同步**：所有筛选/设置/大图交互必须挂载 `syncUrlWithState()`（`router.js`）；路由解析统一走 `handleUrlRouting()`（含 `popstate`，处理期间用 `suppressUrlSync` 抑制中间态 push）。
- **背景图过滤统一按 `background` 标签**：禁止按 `/story_bg/` 路径判断（该路径下有 183 张未打标签的图片需要正常展示）；构建端 `is_background()` 与前端 `hydrateSummaryPage` 已统一口径。
- **图片 URL 前缀**：`isLocal=true` 时必须使用绝对路径 `/resource/...`（避免子路径 SPA 回退解析错层）；线上使用 `R2_DOMAIN + "/"`。

## 页面加载与初始化顺序

0. **主题初始化内联脚本**（`<head>` 内、**禁止 `defer`**）：首绘前写入 `data-theme` 防止深色用户白闪（FOUC）。约束：必须保持内联无 `defer`（否则赶不上首绘且会被 `build.py` 合并进 defer bundle）；语义对齐 `switchTheme()`；空存储默认值对齐 HTML checkbox；不访问 `body`；避免出现 `const isLocal` / `const R2_DOMAIN` 字样。
1. 浏览器解析 HTML 并预加载 `Filter.json`（`<link rel="preload">`）。
2. 所有 `<script defer>` 按 HTML 声明顺序依次执行。
3. `mobile-init.js` 最先执行设备检测。
4. `i18n.js` 顶层立即执行 `initData()`，加载 `tagData.json` 与 `Filter.json`，存入 `window._coreReady` Promise，就绪后自动点击 `mainLine` 展示默认结果。
5. `DOMContentLoaded` 阶段依次初始化：`guide.js`（语言引导）→ `settingsSystem.js`（从 `localStorage` 恢复偏好并调用 `refreshSet()`）→ `router.js`（等待 `_coreReady` 后解析路由与分享参数）。

## 整体架构

### 核心页面与边缘脚本

| 文件 | 用途 |
|---|---|
| `index.html` | 主壁纸浏览器（标签筛选、文本搜索、设置面板、移动端 Tab、色调筛选） |
| `propaganda.html` | 已废弃的宣传页，仅重定向至首页（`noindex`） |
| `404.html` | 极简自定义 404 页面（`noindex`） |
| `_worker.js` | Cloudflare Worker：无尾斜杠非静态路径 301 补斜杠、旧 `?lang=en` 301 到 `/en/`、`/en/` 静态资源剥离前缀、`/i/<pic_id>/` 动态 OG 注入、其余纯透传 |

### CSS 架构（`css/`）

按功能区域划分，**加载顺序敏感**（初始化样式先加载，功能样式按需覆盖）：
- `css/index/init/`：`theme.css`（三套 CSS 变量：默认暗色、`[data-theme='light']`、`prefers-color-scheme: light`）、`overlay.css`、`initialize.css`、`z-index.css`、`notice/`
- `css/index/filterFrame/`：标签筛选面板（`Filter.css`、`tagList.css`、`tagPool.css`、`submitPool.css`、`control.css`）
- `css/index/searchFrame/`：文本搜索 UI（`frame.css`、`input.css`、`searchButton.css`、`inputTips.css`、`previousAndNext.css`、`shortcutKey.css`）
- `css/index/set/`：设置覆盖层与子页（`setContent/`：`about.css`、`debug.css`、`mail.css`、`preference.css`、`tips.css`）
- `css/index/mobile/`、`css/index/download/`、`css/index/guide/`、`css/propaganda/`

### JavaScript 架构（`js/index/`）

- **数据层（`dataOperationsLayer/`）**：
  - `getURL.js`：按已选标签、`preciseScreening`（精确/模糊）、`tone` 与背景图开关筛选 `runtimeDatabase`
  - `getTag.js`：读取图片标签元数据（本地 `fastUpdate` 开启时可即时重拉 `Filter.json`）
  - `Download.js`：图片加载完成后通过 `<a>` 触发下载
- **展示层（`Display/`）**：`DisplayImg.js`（渲染 `#select`、懒加载 WebP 缩略图、点击看原图）、`showTag.js` / `hideTag.js`、`loadMore.js`（无限滚动，`BATCH_SIZE = 48`）
- **大图预览（`imgAnimation.js`）**：用 `--tx`、`--ty`、`--scale` CSS 变量驱动缩略图到屏幕中心动画；管理 `fetch` + `ReadableStream` 流式原图下载与进度条、遮罩/下载/`#imgShare`、图片标签、以及 `requestTabLock` 移动端 Tab 锁
- **标签交互（`itemListener/`）**：`tagList.js`、`chooseTag.js`、`addTagFromPic.js`、`removeTag.js`
- **文本筛选（`filterWithText/`）**：`executeFilter.js`（解析 `;`/`；` 分隔输入并经 I18n 转 ID 提交）、`InputAssistant.js`（自动补全）
- **控制逻辑（`control/`）**：`submit.js`（管理 `currentActiveSearchMode`: `'none' | 'text' | 'tag'`）、`clean.js`、`setting.js`
- **设置系统（`userSettings/`）**：`SETTINGS_CONFIG.js`（唯一声明式注册中心）、`settingsSystem.js`（同步 `localStorage`、互斥 `conflictWith`、依赖级联 `dependsOn`、执行回调）、`loadSetContent.js`（Tab 切换加载）
- **对话框（`Dialog/`）**：`notice.js`（`showDialog(showText, notice?, hash?) -> Promise<boolean>`，支持一次性 `hash` 与滚动锁）、`reset.js`、`shortcutKey.js`
- **国际化（`i18n.js`）**：
  - 纯 ID 体系：`lang/tagData.json` 映射 `ID -> {zh, en, category?, slug?}`，通过 `I18n.Translate(id)` 翻译
  - DOM 属性：`data-i18n`、`data-i18n-before`（写 `data-before-text`）、`data-i18n-short`（写 `data-short`）、`data-i18n-placeholder`、`data-raw-tag`
  - `/en/` 虚拟目录：`switchLanguage('en')` 使用 `history.pushState`；`getInitialLanguage()` 检测 `pathname.startsWith('/en')`
  - `isLocal` 由 hostname（`localhost`/`127.0.0.1`/私有网段）与 `DATA_PATHS.isCompiled` 共同决定，控制是否清洗中文及图片 URL 前缀
- **分享与路由**：
  - `share.js`：站内/大图分享、`showToast()`、`generateShareUrl()`，以及全站按钮临时反馈统一入口 `showButtonFeedback(btn, text, duration)`（基于 `innerHTML` 恢复锁，兼容 SVG 按钮防连点污染）
  - `router.js`：`getStatePath()`、`syncUrlWithState()`、`updateDocumentTitle()`、`handleUrlRouting()`、`hydrateTagPage()`、`hydrateSummaryPage()`
- **移动端（`mobile/`）**：`mobile-init.js`、`tabSwitch.js`（首次点筛选 Tab 自动触发主线）、`scrollHideTab.js`（滚动显隐 + `requestTabLock`/`releaseTabLock`）、`once-tips.js`
- **其他独立模块**：`switchTheme.js`、`guide.js`、`conciseMode.js`、`copyMode.js`、`switchWide.js`（`updateLayoutWidth()`）、`scrollListener.js`（竖滚转横滚）、`toggleScrollLock.js`（`requestScrollLock`/`releaseScrollLock` 成对调用）、`tabObserver.js`、`copyContact.js`、`returnTop.js`、`cursor.js`、`dock.js`（已废弃）

## 关键数据文件与扩展方式

| 文件 | 用途 |
|---|---|
| `Filter.json` | 主壁纸库 `[{file, tags[], tone[]}]`（本地为中文，线上编译为纯 ID，约 500KB） |
| `lang/tagData.json` | 标签字典 `{id: {zh, en, category?, slug?}}`（分类自动推导，约 43KB） |
| `lang/zh.json` / `lang/en.json` | UI 界面嵌套键翻译 |
| `schemas.json` | JSON Schema，校验 `Filter.json` 中已注册的中文标签枚举 |

### 添加新设置项
在 `js/index/userSettings/SETTINGS_CONFIG.js` 的 `SETTINGS_CONFIG` 数组中追加一项，并在 `index.html` 对应 `setContent` 区域添加配套 checkbox + slider HTML，`settingsSystem.js` 会自动接管持久化、互斥、依赖与回调：
```js
{
    logic: "元素ID",           // checkbox id
    animation: "滑块ID",       // 滑块动画元素 id
    callback: 某函数,          // 可选，变更回调
    conflictWith: ["其他ID"],  // 可选，互斥开关
    dependsOn: ["父级ID"]      // 可选，前置依赖开关
}
```
> 现有设置分类：通用、显示、语言和文本、移动端、主题控制、清空按钮控制、关于、开发者选项。

### 添加新标签分类
标签分类由 `lang/tagData.json` 的 `category` 字段自动推导：
1. 在 `lang/tagData.json` 中为对应词条设置新的 `category` 值。
2. 在 `index.html` 的 `#tagList` 中添加对应按钮（`id` 匹配 `category`，并加 `data-i18n`）。
3. 在 `css/index/filterFrame/tagList.css` 中补充按钮样式。

## 色调系统（Tone）

每张图片的 `tone` 数组由 `tools/update_tone.py`（OpenCV + scikit-learn KMeans，8 线程增量更新空条目）生成，与普通标签共用 `lang/tagData.json` ID 体系，通过 `showTone` 开关和 `#Tone` 分类筛选：
- 饱和度（高/低）、对比度（强/弱）、明暗调（高/中/低）
- 仅高饱和图片追加：色温（暖色/冷色/中性）、色彩关系（单调/相似/对比/互补）

## Python 工具与资源更新工作流

- **`tools/workflow.py`**：版本更新总控（`prepare` / `check` / `publish`，支持断点续跑与 `--dry-run`）。阶段一默认链路：`pull` → `unpack` → `compress` → `index` → `tone`。
- **`resource/unpack_r1999.py`**：本地手机 ADB + `localhash` 增量拉取与 UnityFS 无损解包同步（详见项目技能 `.agents/skills/reverse1999-unpack/SKILL.md`）。
- **`resource/sync_upstream.py`**：备用 GitHub 上游同步（`workflow.py` 中 `SYNC_SOURCE = "github"` 时启用）。
- **`resource/compress_bg.py`**：`ProcessPoolExecutor` 增量将 `singlebg/` PNG 压缩为最大 600×600（质量 80）的 WebP 缩略图。
- **`resource/upload.py`**：基于存在性与文件大小增量同步 `thumbnails/` 与 `singlebg/` 到 Cloudflare R2（需人工确认，依赖 `boto3`）。
- **`tools/index_new_version.py`**：交互式扫描指定版本目录（如 `3_8` → `3.8`）下未索引的 PNG（过滤 `_zone` 变体）并追加到 `Filter.json`。
- **`tools/update_tone.py`**：增量补全缺失 `tone` 字段（依赖 `opencv-python`、`numpy`、`scikit-learn`）。
- **`tools/add_slugs.py`**：幂等补全 `lang/tagData.json` 缺失的 `slug`（西里尔转写、重音剥离、分类内去重）。
- **`tools/test_site.py`**：Playwright 全链路回归测试（临时端口启动内置服务器，验证筛选、`/en/`、落地页后退栈、单图 SVG 分享复原、设置页、移动端视口与 Sitemap Index）。
