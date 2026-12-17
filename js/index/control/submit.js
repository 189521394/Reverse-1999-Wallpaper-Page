let pool = document.getElementById("submitPool");
// 加载锁定，因为清空之后滚动还会触发加载，所以增加一个锁定
// 只有在提交之后，清空之前，进行加载
let alreadySubmit = false;
// 保存筛选模式
// 可选值：'none' | 'text' | 'tag'
window.currentActiveSearchMode = 'none';

function submit() {
    // =================移动端一次性对话框（已默认开启自动跳转，暂隐藏弹窗不触发）=================
    // if (isMobileLayout) {
    //     browseToMain();
    // }
    // ========================================================================================
    // 获取用户选择的标签，存进select数组，提交筛选
    let select = [];
    for (let child of pool.children) {
        select.push(child.textContent);
    }
    DisplayImg(select);
    alreadySubmit = true;
    // 标记筛选模式
    window.currentActiveSearchMode = 'tag';
    // 同步地址栏路由（1 个标签 → /c/xxx/ 落地页，其余回退 /）
    syncUrlWithState();
}



// 提交后自动跳转(移动端)
const submitBtn = document.getElementById("submit");
const clickToWallpaper = document.getElementById("clickToWallpaper");
submitBtn.addEventListener("click", ()=> {
    if (isMobileLayout && clickToWallpaper.checked) {
        switchWallpaper();
    }
});