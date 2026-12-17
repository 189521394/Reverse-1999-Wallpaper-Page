const setItemContainer = document.getElementById("setItem");

// 全局变量
let isAnimating = false;    // 动画锁
let animTimer = null;       // 动画收尾定时器（支持随时取消，避免状态串扰）
let cloneEl = null;         // 克隆元素
let originalActiveTab = null; // 当前真正处于激活态的原生节点

// 销毁已有克隆体，防止路由连续切换产生幽灵残留
function clearClone() {
    if (cloneEl) {
        cloneEl.remove();
        cloneEl = null;
    }
}

// 取消进行中的菜单动画计时与锁
function cancelMenuAnimation() {
    if (animTimer) {
        clearTimeout(animTimer);
        animTimer = null;
    }
    isAnimating = false;
    setItemContainer.classList.remove("menu-sliding");
}

// 统一激活设置页签（供点击与路由直达共用；instant=true 时无动画直达终态）
function activateSettingTab(targetTab, { instant = false } = {}) {
    if (!targetTab) return;

    // ================PC端逻辑================
    if (!isMobileLayout) {
        const activatedTab = setItemContainer.querySelector(".setItem.active");
        if (activatedTab) activatedTab.classList.remove("active");
        const waitingTab = setItemContainer.querySelector(".setItem.activeWait");
        if (waitingTab) waitingTab.classList.remove("activeWait");

        targetTab.classList.add("active");
        switchContent(targetTab.getAttribute("data-Content"));
        return;
    }

    // ================移动端直达终态（刷新/路由直达/返回键）================
    if (instant) {
        cancelMenuAnimation();
        clearClone();

        setItemContainer.querySelectorAll(".setItem").forEach(el => {
            el.classList.remove("activeWait", "active");
            el.classList.add("hidden-item");
        });

        originalActiveTab = targetTab;

        // 瞬间将大菜单置于顶部收起态，避免过渡动画闪烁
        setItemContainer.classList.add("force-no-transition");
        setItemContainer.classList.add("shifted");
        setItemContainer.offsetHeight;
        setItemContainer.classList.remove("force-no-transition");

        // 使用不受 CSS transform 影响的布局坐标（offset*）构造顶部激活栏克隆体
        const naturalTop = targetTab.offsetTop;
        const naturalLeft = targetTab.offsetLeft;
        const naturalWidth = targetTab.offsetWidth || Math.round(window.innerWidth * 0.8);
        const naturalHeight = targetTab.offsetHeight || 60;

        cloneEl = targetTab.cloneNode(true);
        cloneEl.removeAttribute("id");
        cloneEl.classList.remove("activeWait", "active", "hidden-item", "global-hide");
        cloneEl.classList.add("clone-item", "active-clone", "force-no-transition");

        cloneEl.style.top = `${naturalTop}px`;
        cloneEl.style.left = `${naturalLeft}px`;
        cloneEl.style.width = `${naturalWidth}px`;
        cloneEl.style.height = `${naturalHeight}px`;
        cloneEl.style.setProperty('--flip-y', `${-naturalTop}px`);

        const scaleX = window.innerWidth / naturalWidth;
        const bgEl = cloneEl.querySelector(".setItem-bg");
        if (bgEl) {
            bgEl.style.transform = `scaleX(${scaleX})`;
        }

        document.body.appendChild(cloneEl);
        cloneEl.offsetHeight;
        cloneEl.classList.remove("force-no-transition");

        switchContent(targetTab.getAttribute("data-Content"));
        return;
    }

    // ================移动端常规动画收起大菜单================
    closeMenuAnimation(targetTab);
}

// document监听，因为克隆体会直接 append 到 body 上
document.addEventListener("click", function(e) {
    // 拦截动画期间的所有相关点击
    if (isAnimating) return;

    // 获得点击的元素和克隆元素
    const clickTab = e.target.closest(".setItem");
    const clickClone = e.target.closest(".clone-item");

    // ================移动端大菜单空白处点击：若已有选中页，收起菜单回到当前页================
    if (isMobileLayout && !clickTab && !clickClone) {
        const clickedMenuBlank = e.target === setItemContainer || e.target.id === "r1999";
        if (clickedMenuBlank && originalActiveTab && !setItemContainer.classList.contains("shifted")) {
            closeMenuAnimation(originalActiveTab);
        }
        return;
    }

    // 既没点到菜单也没点到克隆体，直接返回
    if (!clickTab && !clickClone) return;

    // ================移动端首次点击提示================
    if (isMobileLayout && typeof returnMenu === 'function' && clickTab) {
        returnMenu();
    }
    // ================PC端逻辑================
    if (!isMobileLayout) {
        if (!clickTab) return;
        activateSettingTab(clickTab);
        return;
    }

    // ================展开全屏菜单================
    if (clickClone) {
        openMenuAnimation();
        return;
    }

    // ================关闭全屏菜单================
    if (clickTab && !clickTab.classList.contains("clone-item")) {
        closeMenuAnimation(clickTab);
    }
});


// ================关闭全屏菜单================
function closeMenuAnimation(targetTab) {
    cancelMenuAnimation();
    clearClone();
    isAnimating = true; // 上锁

    // 删除所有设置项的wait样式与静态落地页可能预置的active样式
    setItemContainer.querySelectorAll(".setItem").forEach(el => {
        el.classList.remove("activeWait", "active");
    });

    // 使用不受 CSS transform 影响的布局坐标，防止入场动画未结束时测量错位
    const naturalTop = targetTab.offsetTop;
    const naturalLeft = targetTab.offsetLeft;
    const naturalWidth = targetTab.offsetWidth || Math.round(window.innerWidth * 0.8);
    const naturalHeight = targetTab.offsetHeight || 60;
    originalActiveTab = targetTab;

    // 生成克隆体
    cloneEl = targetTab.cloneNode(true);
    cloneEl.removeAttribute("id"); // 移除克隆体的重复 ID(多语言系统)
    cloneEl.classList.remove("activeWait", "active", "hidden-item", "global-hide"); // 清理可能残留的状态类
    cloneEl.classList.add("clone-item");

    // 初始化克隆体坐标
    cloneEl.style.top = `${naturalTop}px`;
    cloneEl.style.left = `${naturalLeft}px`;
    cloneEl.style.width = `${naturalWidth}px`;
    cloneEl.style.height = `${naturalHeight}px`;

    document.body.appendChild(cloneEl);

    // 强制重排
    cloneEl.offsetHeight;

    // 隐藏原生的设置菜单选项
    setItemContainer.querySelectorAll(".setItem").forEach(item => {
        item.classList.add("hidden-item");
    });
    // 给予设置背景收起样式（使用 menu-sliding 与克隆体同步 250ms ease）
    setItemContainer.classList.add("menu-sliding", "shifted");

    // 克隆体位移动画
    cloneEl.classList.add("clone-animating");
    // 移动到顶部
    cloneEl.style.setProperty('--flip-y', `${-naturalTop}px`);

    // 宽度要占满屏幕
    const scaleX = window.innerWidth / naturalWidth;
    const bgEl = cloneEl.querySelector(".setItem-bg");
    if (bgEl) {
        bgEl.style.transform = `scaleX(${scaleX})`;
    }

    // 给与激活样式
    cloneEl.classList.add("active-clone");

    // 切换设置内容
    switchContent(targetTab.getAttribute("data-Content"));

    // 关闭动画锁
    animTimer = setTimeout(() => {
        setItemContainer.classList.remove("menu-sliding");
        isAnimating = false;
        animTimer = null;
    }, 260);
}

// ================展开全屏菜单================
function openMenuAnimation() {
    if (!cloneEl || !originalActiveTab) return;
    cancelMenuAnimation();
    // 开启动画锁
    isAnimating = true;

    // 在菜单降下来之前，如果窗口高度发生过变化（如手机地址栏收起/弹出），重新校准坐标
    // 因为此时 #setItem 处于 translateY(calc(-100% + 60px)) 状态，直接用 offsetTop 计算最准
    const currentTop = originalActiveTab.offsetTop;
    cloneEl.style.top = `${currentTop}px`;

    // 克隆体回到原来的位置
    cloneEl.style.setProperty('--flip-y', `0px`);
    const bgEl = cloneEl.querySelector(".setItem-bg");
    if (bgEl) {
        bgEl.style.transform = `scaleX(1)`;
    }

    // 展开菜单（使用 menu-sliding 与克隆体同步 250ms ease）
    setItemContainer.classList.add("menu-sliding");
    setItemContainer.classList.remove("shifted");

    // 除了要激活的菜单，其他的都是平滑出现
    setItemContainer.querySelectorAll(".setItem").forEach(item => {
        if (item !== originalActiveTab) {
            item.classList.remove("hidden-item");
        }
    });

    // 等待动画，让实体菜单准备好
    animTimer = setTimeout(() => {
        if (originalActiveTab) {
            // 临时关闭动画
            originalActiveTab.classList.add('force-no-transition');

            // 瞬间赋予应有的状态
            originalActiveTab.classList.remove("hidden-item");
            originalActiveTab.classList.add("activeWait");

            // 渲染
            originalActiveTab.offsetHeight;

            // 恢复正常动画能力
            originalActiveTab.classList.remove('force-no-transition');
        }

        // 销毁克隆体，显出完全一样的实体元素
        clearClone();

        setItemContainer.classList.remove("menu-sliding");
        // 关闭动画锁
        isAnimating = false;
        animTimer = null;
    }, 250);
}

// 切换设置内容
function switchContent(targetID) {
    if (!targetID) return;

    document.querySelectorAll(".setContent").forEach(item => {
        item.classList.remove("show");
    });

    const targetContent = document.getElementById(targetID);
    if (targetContent) {
        targetContent.classList.add("show");
    }

    // 设置面板打开时，地址栏同步当前页签路由（如 /mail/）
    // 注意：本文件先于 share.js 加载，页面初始化阶段（静态设置页预置了 .show）可能被立即调用，
    // 此时 syncUrlWithState 尚未定义，需做存在性防御；DOMContentLoaded 后的调用不受影响
    if (setBackground.classList.contains('show') && typeof syncUrlWithState === 'function') {
        syncUrlWithState();
    }
}

// 初始化：电脑端默认打开第一个设置页面
// 静态设置落地页（/about/ 等）已由 build.py 预置目标页签的 .active 类，
// 此时不要再强制切到"偏好"页签，否则会覆盖预置状态、造成闪烁
if (!isMobileLayout) {
    if (!setItemContainer.querySelector('.setItem.active')) {
        const prefTab = document.getElementById("preference");
        if (prefTab) prefTab.click();
    }
}