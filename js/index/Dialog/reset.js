async function reset() {
    const result = await showDialog(
        getTranslation("settings.dev.resetDialog", currentLangPack),
        false
    );

    if (result) {
        // 清空本地存储并回到干净的根域名，避免停留在 /debug/ 等设置路由下重新初始化异常
        localStorage.clear();
        window.location.replace(window.location.origin + '/');
    }
}