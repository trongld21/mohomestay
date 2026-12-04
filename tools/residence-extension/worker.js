const portalUrl = 'https://tbltkbtt.bocongan.gov.vn/temporary-residence-declaration-management-vn/temporary-residence-declaration-vn';
const fieldsToTransfer = ['number', 'name', 'birth', 'sex', 'phone', 'room', 'arrival', 'departure'];

function dateValue(text) {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
    if (!match) return NaN;
    const [, day, month, year] = match;
    const iso = `${year}-${month}-${day}`;
    const date = new Date(iso + 'T00:00:00Z');
    return Number.isNaN(+date) || date.toISOString().slice(0, 10) !== iso ? NaN : +date;
}

async function openDraft(fields, openerTabId) {
    const values = Object.fromEntries(fieldsToTransfer.map(key => [key,
        typeof fields?.[key] === 'string' ? fields[key].trim().slice(0, 160) : '',
    ]));
    if (!/^\d{12}$/.test(values.number) || !values.name || !['Nam', 'Nữ'].includes(values.sex)) {
        return { message: 'Kiểm tra lại số CCCD, họ tên và giới tính.' };
    }
    const birth = dateValue(values.birth);
    const arrival = dateValue(values.arrival);
    const departure = dateValue(values.departure);
    if (!(birth <= arrival && arrival <= departure)) {
        return { message: 'Kiểm tra ngày sinh, ngày đến và ngày dự kiến rời theo định dạng DD/MM/YYYY.' };
    }
    const tab = await chrome.tabs.create({ url: portalUrl, openerTabId });
    for (let attempt = 0; attempt < 45; attempt++) {
        let result;
        try {
            result = await chrome.tabs.sendMessage(tab.id, { type: 'mo-residence-fill', values }, { frameId: 0 });
        } catch {
            // The receiving script is available after the page loads.
        }
        if (result?.message) return result;
        await new Promise(resolve => setTimeout(resolve, 350));
    }
    return { message: 'Đã mở cổng. Nếu đang ở màn đăng nhập, hãy đăng nhập rồi mở lại bản nháp từ Mơ Home.' };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== 'mo-residence-open' || sender.frameId !== 0 || !sender.tab?.id || !sender.url) return;
    const source = new URL(sender.url);
    if (source.origin !== 'https://mohomestay.vn' || !/^\/(chi-nhanh\/2\/)?admin\/?$/.test(source.pathname)) return;
    openDraft(message.fields, sender.tab.id).then(respond, () => respond({ message: 'Không mở được bản nháp. Thử lại hoặc nhập tay trên cổng.' }));
    return true;
});
