const formPath = '/temporary-residence-declaration-management-vn/temporary-residence-declaration-vn';
const pause = () => new Promise(resolve => setTimeout(resolve, 100));
const field = id => document.getElementById('form_item_' + id);
const inputByPlaceholder = text => [...document.querySelectorAll('input')].find(input => input.placeholder === text);

function showResult(message) {
    const banner = document.createElement('p');
    banner.setAttribute('role', 'status');
    banner.style.cssText = 'background:#fff8df;color:#403000;padding:12px;margin:8px;border:1px solid #ae861b;font:15px system-ui';
    banner.textContent = message;
    document.querySelector('main')?.prepend(banner);
    if (!banner.isConnected) document.body.prepend(banner);
    return { message };
}

function setInput(input, value) {
    if (!(input instanceof HTMLInputElement) || input.disabled || input.readOnly) return false;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.blur();
    return input.value === value;
}

async function setDate(input, value) {
    if (!input || input.value === value) return Boolean(input);
    if (input.disabled) return false;
    const [day, month, year] = value.split('/');
    if (!input.readOnly) {
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.blur();
        await pause();
        if (input.value === value) return true;
    }
    input.focus();
    input.click();
    await pause();
    for (let step = 0; step < 130; step++) {
        const picker = [...document.querySelectorAll('.ant-picker-dropdown')].find(node => node.getClientRects().length);
        const current = picker?.querySelector('td.ant-picker-cell-in-view[title]')?.title;
        if (!current || !/^\d{4}-\d{2}-\d{2}$/.test(current)) break;
        if (current.slice(0, 7) === `${year}-${month}`) {
            const cell = picker.querySelector(`td[title="${year}-${month}-${day}"]:not(.ant-picker-cell-disabled)`);
            cell?.querySelector('.ant-picker-cell-inner')?.click();
            break;
        }
        const direction = current > `${year}-${month}-${day}` ? 'prev' : 'next';
        const interval = current.startsWith(year + '-') ? '' : 'super-';
        const nav = picker.querySelector(`.ant-picker-header-${interval}${direction}-btn`);
        if (!nav || nav.disabled) break;
        nav.click();
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (current === picker.querySelector('td.ant-picker-cell-in-view[title]')?.title) break;
    }
    input.blur();
    await pause();
    return input.value === value;
}

async function selectOption(input, label) {
    const select = input?.closest('.ant-select');
    if (!select) return false;
    const selected = () => select.querySelector('.ant-select-selection-item')?.textContent.trim() === label;
    if (selected()) return true;
    select.querySelector('.ant-select-selector')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    await pause();
    const dropdown = document.getElementById(input.getAttribute('aria-controls') || '')?.closest('.ant-select-dropdown');
    const option = [...(dropdown || document).querySelectorAll('.ant-select-dropdown .ant-select-item-option, .ant-select-item-option')]
        .find(node => node.getClientRects().length && node.textContent.trim() === label
            && !node.classList.contains('ant-select-item-option-disabled'));
    option?.click();
    if (!option) input.blur();
    await pause();
    return selected();
}

async function fill(values) {
    const number = field('soGiayTo');
    const name = field('hoTen');
    if (!number || !name) return { ready: false };
    if (number.value || name.value) return showResult('Biểu mẫu đã có dữ liệu. Mở lại một biểu mẫu trống từ Mơ Home.');

    const missing = [];
    for (const [input, value, label] of [
        [number, values.number, 'Số giấy tờ'],
        [name, values.name, 'Họ và tên'],
        [field('soDienThoai') || inputByPlaceholder('Nhập số điện thoại'), values.phone, 'Số điện thoại'],
        [field('soPhong') || inputByPlaceholder('Nhập số phòng/số căn hộ'), values.room, 'Số phòng'],
    ]) {
        if (value && !setInput(input, value)) missing.push(label);
    }
    for (const [id, value, label] of [
        ['ngaySinh', values.birth, 'Ngày sinh'],
        ['ngayDenCslt', values.arrival, 'Ngày đến'],
        ['ngayDiDuKien', values.departure, 'Ngày dự kiến rời'],
    ]) {
        if (!await setDate(field(id), value)) missing.push(label);
    }
    if (!await selectOption(field('gioiTinh'), values.sex)) missing.push('Giới tính');
    if (!await selectOption(field('lyDoCuTru'), 'Du lịch')) missing.push('Lý do lưu trú');
    return showResult(missing.length
        ? `Bản nháp đã mở. Kiểm tra và điền các mục sau trước khi lưu — ${missing.join(', ')}.`
        : 'Đã điền bản nháp từ Mơ Home. Kiểm tra thông tin trước khi bấm Lưu thông tin.');
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.type !== 'mo-residence-fill' || location.pathname !== formPath) return;
    fill(message.values).then(respond, () => respond(showResult('Cổng đã thay đổi biểu mẫu. Kiểm tra và điền các mục còn trống.')));
    return true;
});
