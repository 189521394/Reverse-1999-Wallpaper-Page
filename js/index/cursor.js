document.addEventListener('DOMContentLoaded', () => {
    const cursor = document.getElementById('custom-cursor');
    const imgContainer = document.getElementById('select');
    const imgOverlay = document.getElementById('imgOverlay');
    const searchInput = document.getElementById('input');

    const SIZE_CLASSES = ['size-normal', 'size-input', 'size-touch', 'size-thumb', 'size-preview'];

    // 定义全局状态变量
    let lastX = 0;
    let lastY = 0;
    let isMouseDown = false;
    let isInsideWindow = false;
    // 记录交互方式（鼠标触屏切换）
    let lastInputType = 'mouse';
    // 移动端点击反馈收尾定时器（防止连点打断）
    let touchTimer = null;

    const setCursorSize = (sizeClass) => {
        cursor.classList.remove(...SIZE_CLASSES);
        if (sizeClass) {
            cursor.classList.add(sizeClass);
        }
    };

    const hideCursor = () => {
        setCursorSize(null);
        cursor.classList.remove('active');
    };

    // 根据当前鼠标坐标下的元素，计算应处的尺寸档位
    const resolveMouseSizeClass = (el) => {
        if (!el) return 'size-normal';

        // 大图预览上的功能按钮与底部标签栏：缩回普通小圆圈，避免大圆遮挡点击目标
        if (el.closest('#download, #imgShare, #returnTag')) {
            return 'size-normal';
        }

        // 查看大图状态：停在放大的图片或遮罩上时显示最大档
        const isPreviewOpen = imgOverlay && imgOverlay.classList.contains('show');
        if (isPreviewOpen && (el.closest('.imgs.active') || el.closest('#imgOverlay'))) {
            return 'size-preview';
        }

        // 缩略图 hover：中等大小
        if (el.closest('.imgs')) {
            return 'size-thumb';
        }

        // 搜索输入框：未聚焦悬停时略微变大；获得焦点后恢复普通大小；失焦无特殊效果
        if (el.closest('#input') && document.activeElement !== searchInput) {
            return 'size-input';
        }

        // 其余普通页面：小圆圈
        return 'size-normal';
    };

    // 更新用户的操作样式
    const updateCursorState = () => {
        // 如果当前是触摸操作或鼠标已离开窗口，隐藏鼠标跟随样式
        if (lastInputType !== 'mouse' || !isInsideWindow) {
            hideCursor();
            return;
        }

        // 如果还没拿到坐标，先别乱动
        if (lastX === 0 && lastY === 0) return;

        cursor.style.left = `${lastX}px`;
        cursor.style.top = `${lastY}px`;

        const elementUnderCursor = document.elementFromPoint(lastX, lastY);
        const targetSize = resolveMouseSizeClass(elementUnderCursor);

        setCursorSize(targetSize);
        cursor.classList.toggle('active', isMouseDown);
    };

    // =========================鼠标操作汇报=========================
    // 鼠标移动汇报
    window.addEventListener('pointermove', (e) => {
        lastInputType = e.pointerType;

        if (lastInputType === 'mouse') {
            isInsideWindow = true;
            lastX = e.clientX;
            lastY = e.clientY;
            updateCursorState();
        }
    });

    // 鼠标按下汇报
    window.addEventListener('pointerdown', (e) => {
        lastInputType = e.pointerType;
        if (lastInputType === 'mouse') {
            isInsideWindow = true;
            lastX = e.clientX;
            lastY = e.clientY;
            if (e.button === 0) {
                isMouseDown = true;
            }
            updateCursorState();
            return;
        }

        // =========================移动端全局触摸反馈=========================
        // 落指即闪：点击图片最大档(100%)，点击其他区域中等偏小档(60%)
        if (touchTimer) {
            clearTimeout(touchTimer);
            touchTimer = null;
        }
        cursor.classList.remove('active');
        cursor.style.left = `${e.clientX}px`;
        cursor.style.top = `${e.clientY}px`;

        const touchSize = e.target.closest('.imgs') ? 'size-preview' : 'size-touch';
        setCursorSize(touchSize);

        // 参考 transition 时间 + 10ms
        touchTimer = setTimeout(() => {
            setCursorSize(null);
            touchTimer = null;
        }, 260);
    }, { passive: true });

    // 鼠标松开汇报 (放在 window 上防止在外面松手监听不到)
    window.addEventListener('pointerup', (e) => {
        if (e.pointerType === 'mouse') {
            isMouseDown = false;
            updateCursorState();
        }
    });

    // 在捕获阶段挂 click 并于微任务刷新档位：
    // 即使内部处理器（如 imgAnimation.js 打开大图）调用了 stopPropagation()，
    // 也能保证在本次 click 同步逻辑执行完毕后、浏览器渲染前同帧衔接下一档大小
    window.addEventListener('click', () => {
        if (lastInputType === 'mouse' && isInsideWindow) {
            queueMicrotask(() => {
                if (lastInputType === 'mouse' && isInsideWindow) {
                    updateCursorState();
                }
            });
        }
    }, true);

    // 输入框焦点变化时即时同步光标档位（按下聚焦瞬间恢复正常大小）
    if (searchInput) {
        searchInput.addEventListener('focus', () => {
            if (lastInputType === 'mouse' && isInsideWindow) {
                updateCursorState();
            }
        });
        searchInput.addEventListener('blur', () => {
            if (lastInputType === 'mouse' && isInsideWindow) {
                updateCursorState();
            }
        });
    }

    // =========================拖拽汇报=========================
    // Drag 事件没有 pointerType，所以依靠上一次记录的 lastInputType
    window.addEventListener('drag', (e) => {
        if (lastInputType === 'mouse' && (e.clientX !== 0 || e.clientY !== 0)) {
            isInsideWindow = true;
            lastX = e.clientX;
            lastY = e.clientY;
            updateCursorState();
        }
    });
    // 拖拽结束汇报
    // 浏览器原生拖拽会吞掉 mouseup，但会触发 dragend
    window.addEventListener('dragend', () => {
        if (lastInputType === 'mouse') {
            isMouseDown = false;
            updateCursorState();
        }
    });

    // =========================鼠标和窗口交互汇报=========================
    // 鼠标离开浏览器窗口汇报
    document.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse') {
            isInsideWindow = false;
            isMouseDown = false;
            hideCursor();
        }
    });
    // 鼠标重新进入浏览器窗口汇报
    document.addEventListener('pointerenter', (e) => {
        lastInputType = e.pointerType;
        if (lastInputType === 'mouse') {
            isInsideWindow = true;
            lastX = e.clientX;
            lastY = e.clientY;
            isMouseDown = (e.buttons & 1) === 1;
            updateCursorState();
        }
    });

    // =========================滚动汇报=========================
    const handleScroll = () => {
        if (lastInputType === 'mouse' && isInsideWindow) {
            updateCursorState();
        }
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    if (imgContainer) {
        imgContainer.addEventListener('scroll', handleScroll, { passive: true });
    }
});