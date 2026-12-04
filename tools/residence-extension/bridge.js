document.addEventListener('mo:residence-open', async event => {
    let request;
    try {
        request = JSON.parse(event.detail);
    } catch {
        return;
    }
    if (typeof request?.requestId !== 'string') return;
    let message;
    try {
        const reply = await chrome.runtime.sendMessage({ type: 'mo-residence-open', fields: request.fields });
        message = reply.message;
    } catch {
        message = 'Không kết nối được tiện ích. Tải lại trang Mơ Home và thử lại.';
    }
    document.dispatchEvent(new CustomEvent('mo:residence-result', {
        detail: JSON.stringify({ requestId: request.requestId, message }),
    }));
});
