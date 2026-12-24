// 管理图片展开大图动画，图片加载进度条

// 如果在这里写了checked，每次修改都需要手动提交筛选才生效
const showTags = document.getElementById("showTags");

// 下载按钮
const downloadButton = document.getElementById("download");
// 大图分享按钮
const imgShareButton = document.getElementById("imgShare");

// 图片专属的遮罩层
const overlay = document.getElementById('imgOverlay');

// 获取图片容器
const imgContainer = document.getElementById("select");

// 记录当前哪张图被放大了
let activeImg = null;

// 屏幕滚动锁定id
const wallpaperLockID = "wallpaper_lock_" + (++lockCounter);

// 异常标记，每次网页刷新只更新一次
let throwErr = true;

// ================================== 图片展示核心逻辑 ==================================
imgContainer.addEventListener('click', (e) => {
    // 检查点击的是不是图片
    const img = e.target.closest('.imgs');
    if (!img) return;

    // 如果当前点击的图已经是激活状态，则关闭
    if (img.classList.contains('active')) {
        closeImage();
        return;
    }

    // 防止图片未加载完成时计算出错
    if (img.naturalWidth === 0) return;

    e.stopPropagation();

    // 如果有其他图开着，先关掉
    if (activeImg) {
        activeImg.classList.remove('active');
    }

    // 计算图像位置并打开
    calculateAnimation(img);
    openImage(img);
});

// 点击遮罩关闭
if (overlay) {
    overlay.addEventListener('click', closeImage);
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
    // 隐藏全部进度条
    document
        .getElementById("progressFolder")
        .querySelectorAll(".progressTrack")
        .forEach((e) => {
            e.classList.add('hide');
        });

    // 清空记录的图像
    if (activeImg) {
        activeImg.classList.remove('active');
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

    // 更新回到顶部按钮状态
    updateToTopBtnVisibility();

    // 显示图片标签
    if (showTags.checked) {
        showTag(imgInfo)
    }

    // 地址栏同步为单图分享路由 /i/<pic_id>/
    syncUrlWithState();
}
// ================================== 图片动画计算 ==================================
function calculateAnimation(imgInfo) {
    // 防止在图片未加载完成时点击导致除以 0 (Infinity) 崩溃
    if (imgInfo.naturalWidth === 0) {
        // 拒绝放大未加载好的图片
        return;
    }

    // 获取图片的详细信息
    const rect = imgInfo.getBoundingClientRect();

    // 获取图片中心点坐标
    const imgCenterX = rect.left + rect.width / 2;
    const imgCenterY = rect.top + rect.height / 2;

    // 获取屏幕中心点坐标
    // 设置高度偏移量，由用户选项决定
    let offsetUp = showTags.checked ? window.innerHeight * 0.03 : 0;
    const viewportCenterX = window.innerWidth / 2;
    const viewportCenterY = (window.innerHeight / 2) - offsetUp;

    // 计算需要移动的距离
    const moveX = viewportCenterX - imgCenterX;
    const moveY = viewportCenterY - imgCenterY;

    // 提取图片在容器中的真实显示大小
    // 不再区分移动端或 PC 端，统一使用此逻辑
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

    // 计算缩放比例
    // 参数，0.93，取自img的初始缩放值transform: scale(0.93)
    // 不能删除baseScale，它是基础比率，如果删了图片可能超出屏幕
    // 因为transform的原因，代码获取的真实尺寸其实是0.93倍，所以最后计算完要再让他缩放回来
    const baseScale = 0.93;

    // 详见css文件：imgs.css
    // 如果修改缩放值，也要修改这个，不然图片大小会显示异常
    //==================================================================

    // 统一根据图片真实显示大小进行缩放
    let scaleX;
    let scaleY;
    let rotateDeg = 0;
    if (isMobileLayout) {
        const mobileRatio = showTags.checked ? 0.87 : 0.90;
        // 移动端仅对横图（宽 > 高）旋转 90° 展示；竖图与方图保持正向不旋转
        if (naturalRatio > 1) {
            rotateDeg = 90;
            scaleX = (window.innerWidth * mobileRatio * baseScale) / realImgHeight;
            scaleY = (window.innerHeight * mobileRatio * baseScale) / realImgWidth;
        } else {
            scaleX = (window.innerWidth * mobileRatio * baseScale) / realImgWidth;
            scaleY = (window.innerHeight * mobileRatio * baseScale) / realImgHeight;
        }
    } else {
        // pc端正常展示
        const pcRatio = showTags.checked ? 0.92 : 0.98;
        scaleX = (window.innerWidth * pcRatio * baseScale) / realImgWidth;
        scaleY = (window.innerHeight * pcRatio * baseScale) / realImgHeight;
    }


    // 保持比例(取最小值)
    const scale = Math.min(scaleX, scaleY);

    // 将计算结果赋值给 CSS 变量
    imgInfo.style.setProperty('--tx', `${moveX}px`);
    imgInfo.style.setProperty('--ty', `${moveY}px`);
    imgInfo.style.setProperty('--scale', scale);
    imgInfo.style.setProperty('--rotate', `${rotateDeg}deg`);
}