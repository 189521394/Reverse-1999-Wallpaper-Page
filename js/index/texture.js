// ==================== 胶片质感开关 ====================
// 亮/暗两套颗粒拆分为独立图层（#texture-light / #texture-dark），
// 各自固定 filter 与 mix-blend-mode，由 texture.css 通过 opacity 做 250ms 交叉淡入淡出：
//   - 彻底消除单元素切换滤镜/混合模式时的突变闪烁
//   - 切换“跟随系统”但实际明暗未变时，CSS 计算样式不变，零闪烁
//   - 开关“胶片质感”时，当前生效图层自动 250ms 平滑淡入/淡出
// ======================================================

function switchTexture() {
    const enabled = document.getElementById("useTexture").checked;
    if (enabled) {
        document.documentElement.removeAttribute("data-texture");
    } else {
        document.documentElement.setAttribute("data-texture", "off");
    }
}
