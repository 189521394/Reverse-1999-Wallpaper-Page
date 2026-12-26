// 定义滑块跳转函数（使用 getBoundingClientRect 计算亚像素级精确位置，避免 offsetTop/offsetHeight 取整偏差）
function moveSliderTo(element) {
    const slider = document.getElementById("activeSlider");
    const tagList = document.getElementById("tagList");
    const elRect = element.getBoundingClientRect();
    const listRect = tagList.getBoundingClientRect();

    // 相对 #tagList 内边距框（含滚动偏移、扣除顶部边框）的精确 Y 坐标
    const exactTop = elRect.top - listRect.top - tagList.clientTop + tagList.scrollTop;

    // 设置滑块的 height 与位移
    slider.style.height = `${elRect.height}px`;
    slider.style.transform = `translateY(${exactTop}px)`;
}

// 构建移动端待选标签池顶部的复古分类头（PC 端由 CSS 隐藏）
function createTagPoolHeader(loadButtonID, sourceElement, visibleCount) {
    const header = document.createElement("div");
    header.className = "tag-pool-header";

    const mainKey = `searchWithTag.poolHeaderTitle.${loadButtonID}`;
    const subKey = `searchWithTag.poolHeader.${loadButtonID}`;
    const unitKey = "searchWithTag.poolHeader.countUnit";

    const readText = (key, fallback) => {
        if (typeof getTranslation === "function" && currentLangPack && key) {
            const val = getTranslation(key, currentLangPack);
            if (val !== null && val !== undefined) return val;
        }
        return fallback;
    };

    const sub = document.createElement("div");
    sub.className = "tag-pool-header-sub";
    sub.setAttribute("data-i18n", subKey);
    sub.textContent = readText(subKey, loadButtonID);

    const main = document.createElement("div");
    main.className = "tag-pool-header-main";

    const title = document.createElement("span");
    title.className = "tag-pool-header-title";
    if (mainKey) title.setAttribute("data-i18n", mainKey);
    title.textContent = readText(mainKey, sourceElement.textContent.trim());

    const count = document.createElement("span");
    count.className = "tag-pool-header-count";

    const countNum = document.createElement("span");
    countNum.textContent = String(visibleCount);

    const countUnit = document.createElement("span");
    countUnit.setAttribute("data-i18n", unitKey);
    countUnit.textContent = readText(unitKey, currentLanguage === "en" ? " items" : " 项");

    count.appendChild(countNum);
    count.appendChild(countUnit);

    main.appendChild(title);
    main.appendChild(count);

    header.appendChild(sub);
    header.appendChild(main);
    return header;
}

// ================= 定义获取标签函数 =================
function getTagList(loadButtonID) {
    let box = document.getElementById("tagPool");
    let element = document.getElementById(loadButtonID);

    element.addEventListener("click",function (){
        // =================滑块动画控制=================
        // 先移除其他的active
        document.querySelectorAll('.item').forEach(item => item.classList.remove('active'));

        // 给自己添加active
        element.classList.add('active');

        // 动画移动过去
        moveSliderTo(element);

        // =================实际逻辑控制=================
        // 实际逻辑延迟到下一个事件循环
        setTimeout(() => {
            // 先清空再追加，并重置滚动位置到顶部
            box.replaceChildren();
            box.scrollTop = 0;

            // 创建一个虚拟对象，防止多次触发重绘
            let cache = document.createDocumentFragment();

            // 直接从 I18n 引擎获取当前分类的 ID 数组，并过滤掉由设置开关控制的 background
            let targetObjectPool = (I18n.categoryMap[loadButtonID] || []).filter(tagId => tagId !== 'background');

            // 角色名称按当前语言显示文本排序（中文按拼音，英文按字母，数字自然排序）
            if (loadButtonID === 'character') {
                const sortLocale = currentLanguage === 'zh' ? 'zh' : 'en';
                targetObjectPool = [...targetObjectPool].sort((a, b) => {
                    const textA = I18n.Translate(a);
                    const textB = I18n.Translate(b);
                    return textA.localeCompare(textB, sortLocale, { numeric: true, sensitivity: 'base' });
                });
            }

            for (let i = 0; i < targetObjectPool.length; i++) {
                let div = document.createElement("div");
                let tagId = targetObjectPool[i]; // 已经是纯 ID 了

                // 调用引擎翻译显示
                div.textContent = I18n.Translate(tagId);
                div.className = "waiting";

                // 标记分类属性
                div.setAttribute("data-category", loadButtonID);
                // 设置一个属性存储id
                div.setAttribute("data-raw-tag", tagId);

                // 先放到虚拟对象里面
                cache.appendChild(div);
            }

            // 追加移动端复古分类头（放于 DOM 末尾并通过 CSS order: -1 置顶显示，避免影响首个标签选择器；PC 端隐藏）
            cache.appendChild(createTagPoolHeader(loadButtonID, element, targetObjectPool.length));

            // 把虚拟对象追加进去，仅触发一次重绘
            box.appendChild(cache)
        }, 1);
    });
}

// 绑定所有按钮
["character", "mainLine", "event", "anecdote", "versionCode", "year", "Tone", "special"].forEach(btn => {
    let el = document.getElementById(btn);
    if(el) getTagList(btn);
});

// 默认选项由 i18n.js 的 initData() 在 I18n 初始化完成后统一触发
// 此处不再重复调用，避免 I18n 未就绪时渲染原始 ID