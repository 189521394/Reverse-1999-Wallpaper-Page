// 复制用户群组
async function copyDiss(copyButton, text) {
    try {
        await copyText(text);
        showButtonFeedback(copyButton, SHARE_CHECK_SVG, SHARE_FEEDBACK_MS, true);
    } catch (err) {
        console.log(err);
        showButtonFeedback(copyButton, "✘");
    }
}
