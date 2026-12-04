(() => {
    const portal = 'https://tbltkbtt.bocongan.gov.vn/temporary-residence-declaration-management-vn/temporary-residence-declaration-vn';
    const eligibleForExport = booking => booking?.payment_status === 'PAID'
        && ['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'].includes(booking.status)
        && !Number(booking.is_test) && Number(booking.identity_image_count) > 0;
    const eligible = booking => eligibleForExport(booking) && LANG_HOME.abilities.includes('bookings.identity.download');

    function parseCard(raw) {
        const [number, ...fields] = raw.split('|').map(value => value.trim());
        if (!/^\d{12}$/.test(number)) return null;
        if (/^\d{9}$|^$/.test(fields[0])) fields.shift();
        const [name, date, sex, address] = fields;
        const dob = date?.replace(/[/-]/g, '').match(/^(\d{2})(\d{2})(\d{4})$/);
        if (!name || !dob || !['Nam', 'Nữ'].includes(sex)) return null;
        const [, day, month, year] = dob;
        const birth = new Date(`${year}-${month}-${day}T00:00:00Z`);
        if (Number.isNaN(+birth) || birth.toISOString().slice(0, 10) !== `${year}-${month}-${day}`) return null;
        return { number, name, birth: `${day}/${month}/${year}`, sex, address };
    }

    async function readCard(fetchImage, signal, showImage) {
        let card = null;
        for (const side of ['front', 'back']) {
            if (signal.aborted) break;
            let image;
            try {
                const response = await fetchImage(side, signal);
                if (!response.ok) continue;
                const blob = await response.blob();
                showImage?.(blob, side);
                if (card) continue;
                image = await createImageBitmap(blob);
                const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(image.width * scale));
                canvas.height = Math.max(1, Math.round(image.height * scale));
                const context = canvas.getContext('2d', { willReadFrequently: true });
                context.drawImage(image, 0, 0, canvas.width, canvas.height);
                const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
                const code = jsQR(pixels.data, pixels.width, pixels.height);
                card = code && parseCard(code.data);
                if (card && !showImage) return card;
            } catch {
                // A failed or unreadable side must not prevent checking the other side.
            } finally {
                image?.close();
            }
        }
        return card;
    }

    function open(booking, trigger, fetchImage, bookingDate) {
        if (!eligible(booking)) return;
        const fields = [
            ['number', 'Số CCCD', '', true],
            ['name', 'Họ và tên', '', true],
            ['birth', 'Ngày sinh (DD/MM/YYYY)', '', true],
            ['sex', 'Giới tính', '', true],
            ['phone', 'Số điện thoại', booking.guest_phone],
            ['room', 'Số phòng', booking.room_name],
            ['arrival', 'Ngày đến (DD/MM/YYYY)', bookingDate(booking.check_in).match(/\d{2}\/\d{2}\/\d{4}/)?.[0], true],
            ['departure', 'Ngày dự kiến rời (DD/MM/YYYY)', bookingDate(booking.check_out).match(/\d{2}\/\d{2}\/\d{4}/)?.[0], true],
        ];
        const dialog = document.createElement('dialog');
        dialog.className = 'm-auto box-border max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl overflow-auto rounded-2xl bg-white p-5 text-stone-800 shadow-xl backdrop:bg-black/40';
        dialog.setAttribute('aria-labelledby', 'mo-residence-title');
        const inputClass = 'box-border min-h-11 w-full rounded-lg border border-stone-300 px-3 py-2 focus-visible:outline-2 focus-visible:outline-amber-800';
        dialog.innerHTML = `
            <div class="flex items-center justify-between gap-4">
                <h2 id="mo-residence-title" class="text-lg font-semibold">Chuẩn bị khai báo lưu trú</h2>
                <button type="button" data-close class="timeline-button">Đóng</button>
            </div>
            <p data-booking class="mt-2 text-sm text-stone-700"></p>
            <form class="mt-4 grid gap-3 sm:grid-cols-2">
                ${fields.map(([name, label, , required]) => `
                    <label class="grid gap-1 text-sm font-medium">${label}
                        ${name === 'sex'
                        ? `<select class="${inputClass}" name="sex" required><option value="">Chọn</option><option>Nam</option><option>Nữ</option></select>`
                        : `<input class="${inputClass}" name="${name}" ${required ? 'required' : ''} ${name === 'number' ? 'inputmode="numeric" pattern="[0-9]{12}"' : ''}>`}
                    </label>
                `).join('')}
                <details data-photos class="sm:col-span-2" hidden>
                    <summary class="cursor-pointer text-sm font-medium text-amber-900 focus-visible:outline-2 focus-visible:outline-amber-800">Đối chiếu ảnh CCCD</summary>
                    <div class="mt-2 grid gap-2 sm:grid-cols-2"></div>
                </details>
                <p data-address class="text-sm text-stone-700 sm:col-span-2" hidden></p>
                <p class="text-sm text-stone-700 sm:col-span-2">Lý do lưu trú là Du lịch. Đối chiếu thông tin trước khi mở biểu mẫu.</p>
                <p data-status role="status" class="text-sm text-stone-700 sm:col-span-2"></p>
                <div class="flex flex-wrap gap-3 sm:col-span-2">
                    <button type="submit" class="button primary" disabled>Mở và điền biểu mẫu</button>
                    <a href="${portal}" target="_blank" rel="noopener noreferrer" class="timeline-button">Mở cổng để nhập tay</a>
                </div>
            </form>`;
        const form = dialog.querySelector('form');
        const submit = form.querySelector('[type=submit]');
        const status = dialog.querySelector('[data-status]');
        const photos = dialog.querySelector('[data-photos]');
        const controller = new AbortController();
        const imageUrls = [];
        for (const [key, , value] of fields) form.elements[key].value = value || '';
        dialog.querySelector('[data-booking]').textContent = `Đơn ${booking.booking_code} · Đã thanh toán`;
        dialog.querySelector('[data-close]').onclick = () => dialog.close();
        dialog.addEventListener('close', () => {
            controller.abort();
            imageUrls.forEach(url => URL.revokeObjectURL(url));
            dialog.remove();
            if (trigger.isConnected) trigger.focus();
        }, { once: true });
        document.body.append(dialog);
        dialog.showModal();

        form.onsubmit = event => {
            event.preventDefault();
            const requestId = crypto.randomUUID();
            const onResult = event => {
                const result = JSON.parse(event.detail);
                if (result.requestId !== requestId) return;
                clearTimeout(timeout);
                submit.disabled = false;
                status.textContent = result.message;
                document.removeEventListener('mo:residence-result', onResult);
            };
            const timeout = setTimeout(() => {
                submit.disabled = false;
                status.textContent = 'Chưa kết nối được tiện ích Mơ Home trên Chrome. Bạn có thể mở cổng để nhập tay.';
                document.removeEventListener('mo:residence-result', onResult);
            }, 22000);
            controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
            document.addEventListener('mo:residence-result', onResult, { signal: controller.signal });
            submit.disabled = true;
            status.textContent = 'Đang mở biểu mẫu trên cổng Bộ Công an…';
            document.dispatchEvent(new CustomEvent('mo:residence-open', {
                detail: JSON.stringify({ requestId, fields: Object.fromEntries(new FormData(form)) }),
            }));
        };

        status.textContent = 'Đang đọc mã QR trên ảnh CCCD…';
        const scanSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
        readCard(fetchImage, scanSignal, (blob, side) => {
            if (!dialog.open) return;
            const url = URL.createObjectURL(blob);
            imageUrls.push(url);
            const image = document.createElement('img');
            image.src = url;
            image.alt = side === 'front' ? 'Mặt trước CCCD' : 'Mặt sau CCCD';
            image.className = 'max-h-[60dvh] w-full rounded-lg object-contain';
            photos.querySelector('div').append(image);
            photos.hidden = false;
        }).then(card => {
            if (!dialog.open) return;
            submit.disabled = false;
            if (card) {
                for (const key of ['number', 'name', 'birth', 'sex']) {
                    if (!form.elements[key].value) form.elements[key].value = card[key];
                }
                if (card.address) {
                    const address = dialog.querySelector('[data-address]');
                    address.textContent = `Địa chỉ trên thẻ để đối chiếu — ${card.address}`;
                    address.hidden = false;
                }
                status.textContent = 'Đã đọc mã QR. Vui lòng so lại với ảnh CCCD.';
            } else if (photos.hidden) {
                status.textContent = 'Chưa tải được ảnh CCCD. Thử mở lại hoặc nhập thông tin đã đối chiếu.';
            } else {
                status.textContent = 'Chưa đọc được mã QR. Đối chiếu ảnh và nhập các ô CCCD còn trống.';
            }
        });
    }

    window.MoResidence = { eligible, eligibleForExport, open, readCard };
})();
