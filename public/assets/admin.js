(() => {
    const shell = document.querySelector(".admin-shell");
    if (!shell || !document.querySelector("[data-admin-rooms]")) return;
    const one = (s, r = document) => r.querySelector(s),
        all = (s, r = document) => [...r.querySelectorAll(s)];
    const esc = (value) =>
        String(value ?? "").replace(
            /[&<>"']/g,
            (char) =>
                ({
                    "&": "&amp;",
                    "<": "&lt;",
                    ">": "&gt;",
                    '"': "&quot;",
                    "'": "&#039;",
                })[char],
        );
    const icon = (name) =>
        `<svg class="admin-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><use href="#admin-icon-${name}"></use></svg>`;
    const cash = (value) => new Intl.NumberFormat("vi-VN").format(Number(value || 0)) + "đ";
    async function request(url, options = {}) {
        const form = options.body instanceof FormData;
        const response = await fetch(url, {
            ...options,
            headers: {
                ...(!form ? { "Content-Type": "application/json" } : {}),
                ...(options.headers || {}),
            },
        });
        let data = {};
        try {
            data = await response.json();
        } catch {
            throw new Error("Máy chủ trả về dữ liệu không hợp lệ. Vui lòng kiểm tra lỗi PHP hoặc liên hệ người quản trị.");
        }
        if (!response.ok) {
            const error = new Error(response.status === 401
                ? "Phiên đăng nhập đã hết hạn hoặc không còn hợp lệ. Vui lòng đăng nhập lại."
                : data.error || "Không thể kết nối máy chủ.");
            error.status = response.status;
            throw error;
        }
        return data;
    }
    const mutation = (method, body) => ({
        method,
        headers: { "X-CSRF-Token": LANG_HOME.csrf },
        body: body instanceof FormData ? body : JSON.stringify(body),
    });
    let rooms = [],
        editing = null,
        tags = [],
        dirty = false,
        savingRoom = false,
        manualSlug = false;
    const roomPanel = one("[data-admin-rooms]"),
        bookingPanel = one("#admin-bookings"),
        editor = one("[data-room-editor]"),
        form = one("[data-room-form]"),
        packageList = one("[data-package-list]"),
        imageList = one("[data-image-list]");

    function selectTab(name) {
        if (!LANG_HOME.permissions.includes(name)) {
            name = LANG_HOME.permissions.includes("bookings") ? "bookings" : "rooms";
        }
        all("[data-admin-tab]").forEach((button) => {
            const selected = button.dataset.adminTab === name;
            button.classList.toggle("selected", selected);
            selected
                ? button.setAttribute("aria-current", "page")
                : button.removeAttribute("aria-current");
        });
        all("[data-admin-panel]").forEach(
            (panel) => (panel.hidden = panel.dataset.adminPanel !== name),
        );
        history.replaceState(null, "", "#" + name);
        one("[data-admin-crumb]").textContent =
            name === "rooms" ? "Quản lý phòng" : "Đặt phòng";
        if (name === "rooms") loadRooms();
        else loadBookings();
    }
    all("[data-admin-tab]").forEach(
        (button) => (button.onclick = () => selectTab(button.dataset.adminTab)),
    );

    let bookings = [];
    document.addEventListener("mo:booking-stay-saved", () => loadBookings());
    const bookingFilters = { query: "", status: "all", room: "all", from: "", to: "", showFinished: false };
    const statusNames = {
        PENDING: "Chờ thanh toán",
        CONFIRMED: "Đã xác nhận",
        CHECKED_IN: "Đang lưu trú",
        CHECKED_OUT: "Đã kết thúc",
        CANCELLED: "Đã hủy",
        EXPIRED: "Hết hạn giữ chỗ",
    };
    const paymentNames = {
        UNPAID: "Chưa thanh toán", PENDING: "Chờ thanh toán", PAID: "Đã thanh toán",
        FAILED: "Thanh toán lỗi", REFUNDED: "Đã hoàn tiền",
    };
    function bookingDate(value, withSeconds = false) {
        if (!value) return "—";
        const date = new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
        return Number.isNaN(date.getTime())
            ? "—"
            : new Intl.DateTimeFormat("vi-VN", {
                  timeZone: "Asia/Ho_Chi_Minh",
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  second: withSeconds ? "2-digit" : undefined,
              }).format(date);
    }
    async function loadBookings() {
        if (!LANG_HOME.permissions.includes("bookings")) return;
        if (!bookingPanel) return;
        bookingPanel.setAttribute("aria-busy", "true");
        try {
            if (!LANG_HOME.abilities.includes("bookings.view")) {
                bookingPanel.innerHTML = '<p class="notice">Bạn chưa được cấp quyền xem danh sách đặt phòng.</p>';
                return;
            }
            const data = await request("/api/admin/bookings");
            if (!Array.isArray(data.bookings)) {
                throw new Error("Không nhận được danh sách đặt phòng từ máy chủ.");
            }
            bookings = data.bookings;
            const roomNames = [...new Set(bookings.map((item) => item.room_name))];
            one('#booking-range-popup:popover-open', bookingPanel)?.hidePopover();
            bookingPanel.innerHTML = `
              <section class="admin-booking-panel" aria-labelledby="booking-list-title">
                  <div class="admin-table-heading"><div><h2 id="booking-list-title">Danh sách đặt phòng <span class="admin-count">${bookings.length}</span></h2></div><span>${bookings.length} đơn</span></div>
                  <div class="admin-filters">
                      <label class="admin-search relative">
                          <span class="sr-only">Tìm đặt phòng</span>
                          <svg class="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-[#79543e]" aria-hidden="true"
                              viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                              <circle cx="10.5" cy="10.5" r="6.5" />
                              <path d="m16 16 4 4" />
                          </svg>
                          <input type="search" data-booking-search placeholder="Tìm đặt phòng theo tên, SĐT, mã đơn, tên phòng…"
                              value="${esc(bookingFilters.query)}">
                      </label>
                      <div class="booking-filter-fields">
                          <label>Phòng<select data-booking-room><option value="all">Tất cả phòng</option>${roomNames.map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join("")}</select></label>
                          <label>Trạng thái<select data-booking-status><option value="all">Tất cả trạng thái</option><option value="PAID">${paymentNames.PAID}</option>${Object.entries(statusNames)
                              .map(([value, label]) => `<option value="${value}">${label}</option>`)
                              .join("")}</select></label>
                          <div class="booking-date-filter">
                              <span class="col-span-full text-xs text-[#736b61]">Ngày lưu trú</span>
                              <button type="button" data-range-open class="group booking-date-filter-button"
                                  popovertarget="booking-range-popup" aria-controls="booking-range-popup" aria-haspopup="dialog" aria-expanded="false">
                                  ${icon('calendar')}<span data-range-label>Chọn khoảng ngày</span>
                                  <svg class="ml-auto size-4 shrink-0 text-[#79543e] group-aria-expanded:rotate-180" aria-hidden="true"
                                      viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                                      <path d="m6 9 6 6 6-6" />
                                  </svg>
                              </button>
                              <button type="button" data-booking-refresh class="inline-flex size-11 shrink-0 items-center justify-center text-[#70432c] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#79543e] disabled:cursor-wait disabled:opacity-50" aria-label="Làm mới danh sách đặt phòng" title="Làm mới danh sách đặt phòng">${icon("refresh")}</button>
                          </div>
                      </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-x-4 border-t border-stone-100 px-4 py-1 lg:px-6">
                      <label class="inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" data-show-finished ${bookingFilters.showFinished ? 'checked' : ''}> Hiện cả đơn đã xong</label>
                      <button type="button" data-range-clear class="min-h-11 rounded-md px-2 text-sm font-medium text-[#70432c] hover:bg-[#f5efe7] focus-visible:outline-2 focus-visible:outline-[#79543e]" hidden>Bỏ lọc ngày</button>
                      <span data-filter-count class="ml-auto py-2 text-sm tabular-nums text-stone-600" aria-live="polite"></span>
                  </div>
                  <div id="booking-range-popup" class="booking-range-popup" popover="auto" role="dialog" aria-labelledby="booking-range-title">
                      <h3 id="booking-range-title" class="text-lg font-semibold sm:text-xl">Chọn khoảng thời gian</h3>
                      <p data-range-selection class="sr-only" aria-live="polite"></p>
                      <div data-range-months class="my-3 grid gap-3 sm:grid-cols-2"></div>
                      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          <button type="button" data-range-today class="booking-range-today">Hôm nay</button>
                          <div class="ml-auto flex gap-2">
                              <button type="button" data-range-cancel class="booking-range-cancel">Bỏ qua</button>
                              <button type="button" data-range-apply class="booking-range-apply">Áp dụng</button>
                          </div>
                      </div>
                  </div>
                  <div data-booking-results></div>
                  <div data-range-scroll-space aria-hidden="true" hidden></div>
              </section>`;
            one("[data-booking-room]").value = bookingFilters.room;
            if (!one("[data-booking-room]").value)
                bookingFilters.room = one("[data-booking-room]").value = "all";
            one("[data-booking-status]").value = bookingFilters.status;
            for (const [selector, key, event] of [
                ["[data-booking-search]", "query", "input"],
                ["[data-booking-room]", "room", "change"],
                ["[data-booking-status]", "status", "change"],
            ]) {
                one(selector).addEventListener(event, (e) => {
                    bookingFilters[key] = e.target.value;
                    bookingPagination.reset();
                    renderBookings();
                });
            }
            setupBookingRange();
            one('[data-show-finished]').addEventListener('change', event => {
                bookingFilters.showFinished = event.target.checked;
                bookingPagination.reset();
                renderBookings();
            });
            renderBookings();
            bookingPanel.onclick = bookingAction;
        } catch (error) {
            const authError = error.status === 401;
            const guidance = authError || error.status === 403 ? "" : " Hãy kiểm tra kết nối và chọn Làm mới.";
            const action = authError
                ? '<a class="timeline-button" href="/auth/login">Đăng nhập lại</a>'
                : `<button type="button" data-booking-refresh class="timeline-button gap-2">${icon("refresh")} Làm mới danh sách</button>`;
            bookingPanel.innerHTML = `<div class="notice error" role="alert">${esc(error.message)}${guidance}</div>${action}`;
        } finally {
            bookingPanel.setAttribute("aria-busy", "false");
            one("[data-booking-refresh]", bookingPanel)?.addEventListener("click", async (event) => {
                const button = event.currentTarget;
                if (button.disabled) return;
                button.disabled = true;
                button.setAttribute("aria-busy", "true");
                await loadBookings();
                one("[data-booking-refresh]", bookingPanel)?.focus({ preventScroll: true });
            });
        }
    }
    const bookingPagination = MoPagination.create("bookings", renderBookings);
    const roomPagination = MoPagination.create("rooms", renderRooms, 9);
    const filteredBookings = () => bookings.filter(item => MoBookingFilters.matches(item, bookingFilters));

    function renderBookings() {
        const filtered = filteredBookings();
        one('[data-filter-count]').textContent = `${filtered.length} / ${bookings.length} đơn`;
        const view = bookingPagination.slice(filtered);
        one("[data-booking-results]").innerHTML = filtered.length
            ? `<div class="admin-table-scroll" tabindex="0" role="region" aria-label="Danh sách đặt phòng"><table class="admin-booking-table booking-work-table"><thead><tr><th scope="col">Ảnh phòng</th><th scope="col">Mã / Khách hàng</th><th scope="col">Phòng / Thời gian</th><th scope="col">Thanh toán</th><th scope="col">Trạng thái</th>${canShowBookingActions() ? '<th scope="col">Thao tác</th>' : ''}</tr></thead><tbody>${view.items
                  .map(
                      (booking) => renderBookingRow(booking),
                  )
                  .join("")}</tbody></table></div>${bookingPagination.render(view, "đơn")}`
            : '<div class="empty-state" role="status">Chưa có đặt phòng phù hợp. Thử đổi bộ lọc hoặc làm mới danh sách.</div>';
    }
    async function exportBookings(type) {
        if (bookingPanel.getAttribute('aria-busy') === 'true' || !one('[data-booking-results]', bookingPanel)) {
            LangUI.toast({ title: 'Danh sách đặt phòng chưa sẵn sàng' });
            return;
        }

        const residence = type === 'residence';
        const selected = filteredBookings().filter(booking => !residence || window.MoResidence?.eligibleForExport(booking));
        if (!selected.length) {
            LangUI.toast({ title: residence ? 'Không có đơn đủ điều kiện khai báo lưu trú' : 'Không có đơn trong bộ lọc hiện tại' });
            return;
        }

        if (!residence) {
            const rows = selected.map(booking => [
                booking.booking_code, booking.guest_name, booking.guest_phone, booking.room_name,
                bookingDate(booking.check_in), bookingDate(booking.check_out), Number(booking.total_price),
                paymentNames[booking.payment_status] || 'Chưa thanh toán', statusNames[booking.status] || booking.status,
            ]);
            window.MoBookingExcel.download('Danh-sach-dat-phong', 'Đặt phòng', [
                'Mã đơn', 'Khách hàng', 'Số điện thoại', 'Phòng', 'Nhận phòng', 'Trả phòng',
                'Tổng tiền (đ)', 'Thanh toán', 'Trạng thái',
            ], rows, [19, 28, 18, 22, 23, 23, 19, 23, 23]);
            return;
        }

        const rows = [];
        for (const booking of selected) {
            const card = await window.MoResidence.readCard(
                (side, signal) => fetchIdentityImage(booking.id, side, signal), AbortSignal.timeout(12000),
            );
            rows.push([
                booking.booking_code, card?.number, card?.name || booking.guest_name, card?.birth, card?.sex,
                booking.guest_phone, booking.room_name, bookingDate(booking.check_in).match(/\d{2}\/\d{2}\/\d{4}/)?.[0],
                bookingDate(booking.check_out).match(/\d{2}\/\d{2}\/\d{4}/)?.[0], 'Du lịch', card?.address,
                card ? 'Đối chiếu thông tin từ QR' : 'Bổ sung thông tin CCCD',
            ]);
        }
        window.MoBookingExcel.download('Khai-bao-luu-tru', 'Khai báo lưu trú', [
            'Mã đơn', 'Số CCCD', 'Họ và tên', 'Ngày sinh', 'Giới tính', 'Số điện thoại', 'Số phòng',
            'Ngày đến', 'Ngày dự kiến rời', 'Lý do lưu trú', 'Địa chỉ trên CCCD', 'Ghi chú đối chiếu',
        ], rows, [19, 19, 28, 16, 14, 18, 22, 16, 21, 19, 45, 30]);
    }

    const exportMenu = one('[data-booking-exports]');
    if (exportMenu) {
        const summary = one('summary', exportMenu);
        const label = one('[data-booking-export-label]', exportMenu);
        const buttons = all('[data-booking-export]', exportMenu);
        document.addEventListener('click', event => {
            if (!exportMenu.contains(event.target)) exportMenu.open = false;
        });
        exportMenu.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || !exportMenu.open) return;
            exportMenu.open = false;
            summary.focus();
        });
        buttons.forEach(button => {
            button.addEventListener('click', async () => {
                exportMenu.open = false;
                summary.focus();
                buttons.forEach(item => { item.disabled = true; });
                label.textContent = 'Đang xuất…';
                try {
                    await exportBookings(button.dataset.bookingExport);
                } catch {
                    LangUI.toast({ type: 'error', title: 'Chưa xuất được Excel', message: 'Vui lòng thử lại.' });
                } finally {
                    label.textContent = 'Thao tác';
                    buttons.forEach(item => { item.disabled = false; });
                }
            });
        });
    }

    function setupBookingRange() {
        const popup = one('#booking-range-popup');
        const open = one('[data-range-open]');
        const clear = one('[data-range-clear]');
        const scrollSpace = one('[data-range-scroll-space]', bookingPanel);
        const today = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Ho_Chi_Minh'}).format(new Date());
        const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
        let first = '', last = '', months = [];
        const shiftMonth = (date, offset = 0) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));
        const startMonths = () => {
            const start = shiftMonth(new Date(`${first || today}T12:00:00Z`));
            const end = last ? shiftMonth(new Date(`${last}T12:00:00Z`)) : start;
            months = [start, end > start ? end : shiftMonth(start, 1)];
        };
        const key = date => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
        const pretty = value => value ? value.split('-').reverse().join('/') : 'Chưa chọn';
        function updateLabel() {
            one('[data-range-label]').textContent = bookingFilters.from
                ? `${pretty(bookingFilters.from)} – ${pretty(bookingFilters.to)}` : 'Chọn khoảng ngày';
            clear.hidden = !bookingFilters.from;
        }
        function draw() {
            one('[data-range-selection]').textContent = `Từ ${pretty(first)} · Đến ${pretty(last || first)}`;
            one('[data-range-apply]').disabled = !first;
            one('[data-range-months]').innerHTML = months.map((date, index) => {
                const year = date.getUTCFullYear(), m = date.getUTCMonth();
                const count = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
                const blank = (date.getUTCDay() + 6) % 7;
                const monthLabel = `Tháng ${m + 1} ${year}`;
                const arrow = (direction, label, path) => `
                    <button type="button" class="booking-range-arrow" data-range-month="${index}" data-range-step="${direction}"
                        aria-label="${label} · ${monthLabel}">
                        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                            <path d="${path}" stroke-linecap="round" stroke-linejoin="round" />
                        </svg>
                    </button>`;
                let days = '<span></span>'.repeat(blank);
                for (let d = 1; d <= count; d++) {
                    const value = key(new Date(Date.UTC(year, m, d)));
                    const selected = value === first || value === last;
                    const inside = first && last && value > first && value < last;
                    days += `<button type="button" class="booking-range-day" data-range-day="${value}" data-range-inside="${inside}"
                        aria-label="${pretty(value)}" aria-pressed="${selected}" ${value === today ? 'aria-current="date"' : ''}>${d}</button>`;
                }
                return `<section class="min-w-0 ${index ? 'hidden sm:block' : ''}">
                    <div class="flex items-center justify-between gap-2 border-b border-[#ede4d9] pb-1">
                        ${arrow(-1, 'Tháng trước', 'm15 6-6 6 6 6')}
                        <h4 class="text-center text-sm font-semibold">${monthLabel}</h4>
                        ${arrow(1, 'Tháng sau', 'm9 6 6 6-6 6')}
                    </div>
                    <div class="grid grid-cols-7 text-center text-xs text-[#736b61]" aria-hidden="true">
                        ${weekdays.map(day => `<span class="py-2">${day}</span>`).join('')}
                    </div>
                    <div class="grid grid-cols-7 gap-px">${days}</div>
                </section>`;
            }).join('');
        }
        function positionPopup() {
            const { bottom, right } = open.getBoundingClientRect();
            const width = document.documentElement.clientWidth;
            const popupWidth = Math.min(696, width - 24);
            popup.style.width = `${popupWidth}px`;
            popup.style.left = `${Math.max(12, Math.min(right - popupWidth, width - popupWidth - 12))}px`;
            popup.style.top = `${window.scrollY + bottom + 8}px`;
        }
        const resizePopup = new ResizeObserver(() => {
            const bottom = popup.getBoundingClientRect().bottom;
            const end = scrollSpace.getBoundingClientRect().top;
            scrollSpace.style.height = `${Math.max(0, Math.ceil(bottom + 12 - end))}px`;
        });
        let positioning;
        const closePopup = () => {
            popup.hidePopover();
            open.focus({ preventScroll: true });
        };
        popup.addEventListener('beforetoggle', event => {
            open.setAttribute('aria-expanded', String(event.newState === 'open'));
            if (event.newState === 'closed') {
                positioning?.abort();
                resizePopup.disconnect();
                scrollSpace.hidden = true;
                return;
            }
            first = bookingFilters.from;
            last = bookingFilters.to;
            startMonths();
            draw();
            positionPopup();
            scrollSpace.hidden = false;
            scrollSpace.style.height = '0px';
            resizePopup.observe(popup);
            positioning = new AbortController();
            const options = { passive: true, signal: positioning.signal };
            window.addEventListener('resize', positionPopup, options);
            window.visualViewport?.addEventListener('resize', positionPopup, options);
        });
        popup.addEventListener('click', event => {
            const arrow = event.target.closest('[data-range-month]');
            if (arrow) {
                const index = Number(arrow.dataset.rangeMonth);
                const step = Number(arrow.dataset.rangeStep);
                months[index] = shiftMonth(months[index], step);
                if (months[0] >= months[1]) {
                    months[1 - index] = shiftMonth(months[index], index === 0 ? 1 : -1);
                }
                draw();
                one(`[data-range-month="${index}"][data-range-step="${step}"]`, popup)?.focus();
                return;
            }
            const day = event.target.closest('[data-range-day]');
            if (!day) return;
            const value = day.dataset.rangeDay;
            if (!first || last) { first = value; last = ''; }
            else { last = value < first ? first : value; first = value < first ? value : first; }
            draw();
            popup.querySelector(`[data-range-day="${value}"]`)?.focus();
        });
        one('[data-range-today]').addEventListener('click', () => {
            first = last = today;
            startMonths();
            draw();
        });
        one('[data-range-cancel]').addEventListener('click', closePopup);
        one('[data-range-apply]').addEventListener('click', () => {
            bookingFilters.from = first;
            bookingFilters.to = last || first;
            updateLabel();
            bookingPagination.reset();
            renderBookings();
            closePopup();
        });
        clear.addEventListener('click', () => {
            bookingFilters.from = bookingFilters.to = '';
            updateLabel();
            bookingPagination.reset();
            renderBookings();
            open.focus();
        });
        updateLabel();
    }
    function canShowBookingActions() {
        const abilities = LANG_HOME.abilities;
        return LANG_HOME.isSuperAdmin === true || ['bookings.create', 'bookings.update', 'availability.checkout'].some(permission => abilities.includes(permission));
    }

    function bookingSuccessLink(booking) {
        if (!LANG_HOME.abilities.some(permission => permission === 'bookings.create' || permission === 'bookings.update')) return '';
        if (!["CONFIRMED", "CHECKED_IN", "CHECKED_OUT"].includes(booking.status)
            || !/^(?:MO|LANG)-[A-F0-9]{10}$/.test(booking.booking_code || "")
            || !/^[a-f0-9]{64}$/.test(booking.access_token || "")) return "";
        return `${location.origin}${window.moBranchUrl(`/booking-success/${booking.booking_code}#${booking.access_token}`)}`;
    }
    function renderBookingRow(booking) {
        const successLink = bookingSuccessLink(booking);
        const source = { PHONE: "Điện thoại", ZALO: "Zalo", WEBSITE: "Website" }[booking.booking_source] || "Website";
        const payment = paymentNames[booking.payment_status] || "Chưa thanh toán";
        const method = { cash: "Tiền mặt", bank_transfer: "Chuyển khoản", payos: "payOS" }[booking.payment_method] || "";
        const canCollect = LANG_HOME.abilities.includes("bookings.payment")
            && !Number(booking.is_test)
            && booking.payment_status !== "REFUNDED"
            && (booking.payment_status !== "PAID" || booking.status === "CANCELLED")
            && (["PENDING", "EXPIRED", "CONFIRMED", "CHECKED_IN", "CANCELLED"].includes(booking.status)
                || (["PHONE", "ZALO"].includes(booking.booking_source) && booking.status === "CHECKED_OUT"));
        const action = (status, label, symbol, danger = false) => `
            <button type="button" ${danger ? 'class="booking-cancel"' : ""} data-booking-action="${status}" data-id="${esc(booking.id)}" aria-label="${label} đơn ${esc(booking.booking_code)}">${icon(symbol)} ${label}</button>`;
        let actions = "";
        if (LANG_HOME.abilities.includes('bookings.update')) {
            if (["PENDING", "EXPIRED"].includes(booking.status)) actions = action("CANCELLED", "Hủy đơn", "x", true);
            if (booking.status === "CONFIRMED") actions = action("CHECKED_IN", "Nhận sớm", "key") + action("CANCELLED", "Hủy", "x", true);
        }
        if (booking.status === "CHECKED_IN" && LANG_HOME.abilities.includes("availability.checkout")) {
            actions = `<a class="timeline-button" href="/admin/availability#booking-${encodeURIComponent(booking.id)}">Trả phòng & phụ thu</a>`;
        }
        if (LANG_HOME.abilities.includes("bookings.create") && ["CONFIRMED", "CHECKED_IN"].includes(booking.status)
            && !Number(booking.is_test) && !booking.continued_to_booking_id) {
            actions += `<button type="button" class="timeline-button" data-booking-continuation="${esc(booking.id)}">Ở tiếp / thêm gói</button>`;
        }
        if (LANG_HOME.abilities.includes("bookings.create") && booking.continued_from_booking_id
            && booking.status === "PENDING" && booking.payment_method === "payos") {
            actions += `<button type="button" data-booking-continuation="${esc(booking.continued_from_booking_id)}"
                data-continuation-payment-code="${esc(booking.booking_code)}"
                class="min-h-11 rounded-lg border border-amber-200 px-3 py-2 text-sm font-semibold text-amber-950 enabled:hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800">Lấy link QR</button>`;
        }
        if (LANG_HOME.manualDateOverride === true && ["PENDING", "CONFIRMED", "CHECKED_IN"].includes(booking.status)
            && !booking.continued_from_booking_id && !booking.continued_to_booking_id) {
            actions += `<button type="button" class="timeline-button" data-booking-stay="${esc(booking.id)}">Đổi phòng / sửa lịch</button>`;
        }
        if (LANG_HOME.isSuperAdmin === true && ["CHECKED_IN", "CHECKED_OUT"].includes(booking.status)
            && !booking.continued_to_booking_id) {
            actions += action("CANCELLED", "Hủy đơn", "x", true);
        }
        if (successLink) {
            actions += `<button type="button" data-copy-booking-link="${esc(booking.id)}" class="timeline-button gap-2" title="Sao chép link xác nhận đặt phòng" aria-label="Sao chép link xác nhận đơn ${esc(booking.booking_code)}">${icon("copy")} Sao chép link</button>`;
        }
        const identity = Number(booking.identity_image_count) > 0
            ? (LANG_HOME.abilities.includes('bookings.identity')
                ? `<button type="button" data-view-identity="${esc(booking.id)}" class="min-h-10 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800">Xem CCCD</button>`
                : '<span class="text-xs text-stone-500">Đã lưu CCCD</span>')
            : '<span class="text-xs text-stone-500">Chưa có CCCD</span>';

        const residenceButton = window.MoResidence?.eligible(booking)
            ? `<button type="button" data-prepare-residence="${esc(booking.id)}" class="min-h-10 rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs font-medium text-amber-950 enabled:hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800 disabled:opacity-50">Chuẩn bị khai báo</button>`
            : '';
        return `<tr data-booking-tone="${MoBookingFilters.tone(booking)}">
            <td class="booking-photo-cell"><img class="booking-room-photo" src="${esc(booking.room_image || '/images/white-illustration.jpg')}" alt="Phòng ${esc(booking.room_name)}" width="104" height="78" loading="lazy"></td>
            <td class="booking-guest-cell"><div class="booking-cell">
                <strong class="booking-code">${esc(booking.booking_code)}</strong>
                ${booking.continued_from_booking_id ? `<span data-continuation-label class="text-xs font-medium text-amber-900">${esc(booking.guest_note || 'Gói ở tiếp')}</span>` : ''}
                ${Number(booking.is_test) ? '<span class="booking-source">ĐƠN THỬ · Không có giao dịch thật</span>' : ""}
                <span class="booking-meta booking-guest">${icon("user")} ${esc(booking.guest_name)}</span>
                <div class="booking-contact-row">
                    <a class="booking-meta booking-phone" href="tel:${esc(booking.guest_phone)}">${icon("phone")} ${esc(booking.guest_phone)}</a>
                    <span class="booking-source">${icon(booking.booking_source === "PHONE" ? "phone" : "message-circle")} ${source}</span>
                </div>
                ${residenceButton}
                ${identity}
                ${booking.guest_note && !booking.continued_from_booking_id ? `<details class="booking-note"><summary>Ghi chú khách</summary><p>${esc(booking.guest_note)}</p></details>` : ""}
            </div></td>
            <td class="booking-stay-cell"><div class="booking-cell">
                <div class="booking-room-row">
                    <strong class="booking-meta booking-room">${icon("bed")} ${esc(booking.room_name)}</strong>
                    ${booking.package_name_snapshot ? `<span class="booking-meta">${icon("clock")} ${esc(booking.package_name_snapshot)}</span>` : ""}
                </div>
                <div class="booking-stay"><span class="booking-stay-label">Nhận</span><time>${bookingDate(booking.check_in)}</time></div>
                <div class="booking-stay"><span class="booking-stay-label">Trả</span><time>${bookingDate(booking.check_out)}</time></div>
                ${booking.actual_checkout_at ? `<div class="mt-1 flex flex-wrap gap-2 text-xs text-stone-600"><span>Trả thực tế</span><time>${bookingDate(booking.actual_checkout_at, true)}</time></div>` : ''}
                ${booking.cleaning_until ? `<div class="mt-1 flex flex-wrap gap-2 text-xs text-stone-600"><span>Dọn đến</span><time>${bookingDate(booking.cleaning_until, true)}</time></div>` : ''}
            </div></td>
            <td class="booking-payment-cell"><div class="booking-cell">
                <strong class="booking-amount">${cash(booking.total_price)}</strong>
                <span class="booking-payment-status" data-payment="${esc(booking.payment_status)}">${icon(booking.payment_status === "PAID" ? "check" : "clock")} ${payment}</span>
                ${method ? `<span class="booking-meta">${icon("wallet")} ${method}</span>` : ""}
                ${canCollect ? `<button type="button" class="button outline small booking-collect" data-booking-payment="${esc(booking.id)}">${icon("wallet")} Xác nhận nhận tiền</button>` : ""}
                ${booking.failure_reason ? `<span class="admin-reconcile">${esc(booking.failure_reason)}</span>` : ""}
            </div></td>
            <td class="booking-status-cell"><div class="booking-cell"><span class="admin-booking-status booking-status-label" data-status="${esc(booking.status)}"><span class="booking-status-dot" aria-hidden="true"></span>${esc(booking.isOverdue ? "Quá giờ · Chưa trả phòng" : statusNames[booking.status] || booking.status)}</span>${MoBookingFilters.needsAttention(booking) ? '<strong class="text-sm text-red-800">Cần đối soát thanh toán</strong>' : ''}<span class="booking-meta">${icon(booking.statusSource === "MANUAL" ? "user" : "clock")}${booking.statusSource === "MANUAL" ? "Admin cập nhật" : "Tự động theo giờ"}</span></div></td>
            ${canShowBookingActions() ? `<td class="booking-actions-cell"><div class="admin-actions">${actions || '<span class="booking-ended">—</span>'}</div></td>` : ''}
        </tr>`;
    }
    async function fetchIdentityImage(id, side, signal) {
        const url = `/api/admin/bookings/${encodeURIComponent(id)}/identity/${side}`;
        const options = { cache: 'no-store', redirect: 'error', signal };
        for (const delay of [0, 400, 900]) {
            if (delay) await new Promise(resolve => setTimeout(resolve, delay));
            signal.throwIfAborted();
            try {
                const response = await fetch(url, options);
                if (![502, 503, 504].includes(response.status)) return response;
                await response.body?.cancel();
                const error = new Error('Temporary identity service failure');
                error.retryable = true;
                throw error;
            } catch (error) {
                if (signal.aborted || delay === 900 || (!(error instanceof TypeError) && !error.retryable)) {
                    throw error;
                }
            }
        }
    }

    function exportRotatedIdentityImage(image, turns, type, quality = 0.95) {
        const canvas = document.createElement('canvas');
        const { naturalWidth: width, naturalHeight: height } = image;
        const sideways = turns % 2 === 1;
        canvas.width = sideways ? height : width;
        canvas.height = sideways ? width : height;
        const context = canvas.getContext('2d');
        context.translate(canvas.width / 2, canvas.height / 2);
        context.rotate(turns * Math.PI / 2);
        context.drawImage(image, -width / 2, -height / 2);
        return new Promise(resolve => canvas.toBlob(resolve, type, quality));
    }

    function openIdentityViewer(trigger) {
        const id = trigger.dataset.viewIdentity;
        const code = (bookings.find(booking => booking.id === id)?.booking_code || id).replace(/[^a-z0-9_-]/gi, '-');
        const previous = one('[data-identity-viewer]');
        if (previous?.open) previous.close();
        else previous?.remove();

        const viewer = document.createElement('dialog');
        const buttonClass = 'min-h-11 rounded-lg border px-3 py-2 text-sm font-medium enabled:cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800 disabled:cursor-wait disabled:opacity-50';
        const secondaryButtonClass = `${buttonClass} border-stone-300 enabled:hover:bg-stone-100`;
        const downloadButton = LANG_HOME.abilities.includes('bookings.identity.download')
            ? `<button type="button" data-identity-download class="${buttonClass} border-amber-800 bg-amber-800 text-white enabled:hover:bg-amber-900">Tải ảnh</button>`
            : '';
        viewer.dataset.identityViewer = '';
        viewer.className = 'm-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl overflow-auto rounded-2xl border border-stone-200 bg-white p-5 text-stone-800 shadow-xl backdrop:bg-black/40';
        viewer.innerHTML = `<div class="flex items-center justify-between gap-4">
            <h2 class="text-lg font-semibold" id="identity-viewer-title">CCCD của người thuê</h2>
            <button type="button" data-identity-close class="${secondaryButtonClass}">Đóng</button>
        </div>
        <div class="mt-4 grid gap-4 sm:grid-cols-2">
            ${[['front', 'Mặt trước'], ['back', 'Mặt sau']].map(([side, label]) => `
                <section data-identity-side="${side}" class="min-w-0" aria-labelledby="identity-title-${side}">
                    <h3 id="identity-title-${side}" class="mb-2 font-medium">${label}</h3>
                    <div data-identity-content hidden>
                        <div class="relative mx-auto aspect-square w-full max-w-[60dvh] overflow-hidden rounded-lg border border-stone-200 bg-stone-50">
                            <img class="absolute inset-0 size-full object-contain" alt="CCCD ${label.toLowerCase()}">
                        </div>
                        <div class="mt-3 flex flex-wrap gap-2">
                            <button type="button" data-identity-rotate="-1" class="${secondaryButtonClass}">Xoay trái</button>
                            <button type="button" data-identity-rotate="1" class="${secondaryButtonClass}">Xoay phải</button>
                            ${downloadButton}
                        </div>
                    </div>
                    <p data-identity-status role="status" class="mt-2 text-sm">Đang tải ảnh…</p>
                    <button type="button" data-identity-retry class="${secondaryButtonClass} mt-2" aria-label="Tải lại ảnh CCCD ${label.toLowerCase()}" hidden>Tải lại ảnh</button>
                    <form data-identity-replacement class="mt-3 rounded-lg border border-stone-200 p-3" hidden>
                        <label class="block text-sm font-medium" for="identity-replacement-${side}">Chọn ảnh CCCD ${label.toLowerCase()} thay thế</label>
                        <input id="identity-replacement-${side}" name="identity_image" type="file" accept="image/jpeg,image/png,image/webp" required
                            class="mt-2 block w-full min-w-0 text-sm file:mr-2 file:rounded-lg file:border-0 file:bg-stone-100 file:px-3 file:py-2 enabled:file:cursor-pointer enabled:hover:file:bg-stone-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-800">
                        <p class="mt-2 text-sm text-stone-700">JPG, PNG hoặc WebP, tối đa 3 MiB.</p>
                        <div data-identity-replacement-preview hidden>
                            <div class="relative mx-auto mt-3 aspect-square w-full max-w-[42dvh] overflow-hidden rounded-lg border border-stone-200 bg-stone-50">
                                <img class="absolute inset-0 size-full object-contain" alt="Xem trước CCCD ${label.toLowerCase()} thay thế">
                            </div>
                            <div class="mt-2 flex flex-wrap gap-2" role="group" aria-label="Xoay ảnh CCCD ${label.toLowerCase()} thay thế">
                                <button type="button" data-identity-replacement-rotate="-1" class="${secondaryButtonClass}">Xoay trái</button>
                                <button type="button" data-identity-replacement-rotate="1" class="${secondaryButtonClass}">Xoay phải</button>
                            </div>
                        </div>
                        <button type="submit" class="${secondaryButtonClass} mt-2" disabled>Lưu ảnh thay thế</button>
                    </form>
                </section>`).join('')}
        </div>`;
        viewer.setAttribute('aria-labelledby', 'identity-viewer-title');

        const controller = new AbortController();
        const objectUrls = new Set();
        document.body.append(viewer);
        one('[data-identity-close]', viewer).onclick = () => viewer.close();
        viewer.addEventListener('close', () => {
            controller.abort();
            objectUrls.forEach(url => URL.revokeObjectURL(url));
            viewer.remove();
            if (trigger.isConnected) trigger.focus();
        }, { once: true });
        viewer.showModal();

        const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
        const errors = {
            401: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
            403: 'Tài khoản chưa được cấp quyền xem ảnh CCCD.',
            404: 'Đơn này chưa có ảnh CCCD cho mặt này.',
            409: 'Không đọc được ảnh CCCD đã lưu. Liên hệ quản trị hệ thống để kiểm tra ảnh và khóa mã hóa.',
        };
        const rotations = ['', 'rotate-90', 'rotate-180', '-rotate-90'];
        let imageQueue = Promise.resolve();
        all('[data-identity-side]', viewer).forEach(section => {
            const { identitySide: side } = section.dataset;
            const status = one('[data-identity-status]', section);
            const image = one('[data-identity-content] img', section);
            const download = one('[data-identity-download]', section);
            const retry = one('[data-identity-retry]', section);
            const replacement = one('[data-identity-replacement]', section);
            const input = one('[type="file"]', replacement);
            const submit = one('[type="submit"]', replacement);
            const preview = one('[data-identity-replacement-preview]', replacement);
            const previewImage = one('img', preview);
            const previewButtons = all('[data-identity-replacement-rotate]', preview);
            const maxImageBytes = 3 * 1024 * 1024;
            let previewUrl;
            let previewTurns = 0;
            const showError = message => {
                status.textContent = message;
                status.classList.add('text-red-800');
                status.hidden = false;
            };

            async function showImage(blob) {
                if (!viewer.open) return;

                const originalUrl = URL.createObjectURL(blob);
                objectUrls.add(originalUrl);
                image.src = originalUrl;
                try {
                    await image.decode();
                } catch {
                    URL.revokeObjectURL(originalUrl);
                    objectUrls.delete(originalUrl);
                    image.removeAttribute('src');
                    throw new Error('Trình duyệt không đọc được ảnh CCCD.');
                }
                if (!viewer.open) return;

                let turns = 0;
                let rotatedUrl;
                all('[data-identity-rotate]', section).forEach(button => {
                    button.onclick = () => {
                        if (turns) image.classList.remove(rotations[turns]);
                        turns = (turns + Number(button.dataset.identityRotate) + 4) % 4;
                        if (turns) image.classList.add(rotations[turns]);
                    };
                });
                if (download) download.onclick = async () => {
                    download.disabled = true;
                    status.hidden = true;
                    try {
                        let file = blob;
                        let url = originalUrl;
                        if (turns) {
                            file = await exportRotatedIdentityImage(image, turns, blob.type);
                            if (!viewer.open) return;
                            if (!file) throw new Error('Image export failed');
                            if (rotatedUrl) {
                                URL.revokeObjectURL(rotatedUrl);
                                objectUrls.delete(rotatedUrl);
                            }
                            rotatedUrl = URL.createObjectURL(file);
                            objectUrls.add(rotatedUrl);
                            url = rotatedUrl;
                        }
                        const link = document.createElement('a');
                        link.href = url;
                        link.download = `CCCD-${code}-${side === 'front' ? 'mat-truoc' : 'mat-sau'}.${extensions[file.type]}`;
                        viewer.append(link);
                        link.click();
                        link.remove();
                    } catch {
                        showError('Không tải được ảnh. Vui lòng thử lại.');
                    } finally {
                        download.disabled = false;
                    }
                };
                one('[data-identity-content]', section).hidden = false;
                status.hidden = true;
            }

            async function loadImage() {
                if (!viewer.open || controller.signal.aborted) return;
                status.classList.remove('text-red-800');
                status.textContent = 'Đang tải ảnh…';
                status.hidden = false;
                try {
                    const response = await fetchIdentityImage(id, side, controller.signal);
                    if (!response.ok) {
                        if (response.status === 409) {
                            const problem = await response.json().catch(() => null);
                            if (!viewer.open) return;
                            replacement.hidden = problem?.code !== 'identity_unreadable';
                            showError(problem?.error || errors[409]);
                            return;
                        }
                        throw new Error(errors[response.status] || `Máy chủ không tải được ảnh CCCD (HTTP ${response.status}).`);
                    }
                    const blob = await response.blob();
                    if (!Object.hasOwn(extensions, blob.type) || !blob.size) {
                        throw new Error('Máy chủ trả về dữ liệu ảnh CCCD không hợp lệ.');
                    }
                    await showImage(blob);
                } catch (error) {
                    if (!viewer.open || controller.signal.aborted) return;
                    const temporary = error instanceof TypeError || error.retryable === true;
                    showError(temporary ? 'Máy chủ tạm thời chưa tải được ảnh CCCD. Vui lòng thử lại.' : error.message);
                    retry.hidden = !temporary;
                }
            }
            function queueImage() {
                retry.hidden = true;
                replacement.hidden = true;
                imageQueue = imageQueue.then(loadImage);
            }
            function clearPreview() {
                if (previewUrl) {
                    URL.revokeObjectURL(previewUrl);
                    objectUrls.delete(previewUrl);
                }
                previewUrl = undefined;
                previewTurns = 0;
                previewImage.removeAttribute('src');
                previewImage.classList.remove(...rotations.slice(1));
                preview.hidden = true;
                submit.disabled = true;
            }

            input.onchange = async () => {
                clearPreview();
                const file = input.files[0];
                if (!file) return;
                if (file.size > maxImageBytes || (file.type && !Object.hasOwn(extensions, file.type))) {
                    showError('Chọn ảnh JPG, PNG hoặc WebP tối đa 3 MiB.');
                    return;
                }
                const url = URL.createObjectURL(file);
                previewUrl = url;
                objectUrls.add(url);
                previewImage.src = url;
                try {
                    await previewImage.decode();
                    if (!viewer.open || previewUrl !== url) return;
                    const { naturalWidth: width, naturalHeight: height } = previewImage;
                    if (Math.min(width, height) < 120 || Math.max(width, height) < 200
                        || Math.max(width, height) > 8000 || width * height > 24000000) {
                        throw new Error('Ảnh cần tối thiểu 200 × 120 px, tối đa 24 megapixel và 8000 px mỗi cạnh.');
                    }
                    status.hidden = true;
                    preview.hidden = false;
                    submit.disabled = false;
                } catch (error) {
                    if (viewer.open && previewUrl === url) {
                        clearPreview();
                        showError(error instanceof DOMException ? 'Không đọc được tệp ảnh đã chọn.' : error.message);
                    }
                }
            };
            previewButtons.forEach(button => {
                button.onclick = () => {
                    if (previewTurns) previewImage.classList.remove(rotations[previewTurns]);
                    previewTurns = (previewTurns + Number(button.dataset.identityReplacementRotate) + 4) % 4;
                    if (previewTurns) previewImage.classList.add(rotations[previewTurns]);
                };
            });
            replacement.onsubmit = async event => {
                event.preventDefault();
                if (submit.disabled) return;
                const payload = new FormData(replacement);
                let file = input.files[0];
                submit.disabled = true;
                input.disabled = true;
                previewButtons.forEach(button => { button.disabled = true; });
                status.classList.remove('text-red-800');
                status.textContent = 'Đang lưu ảnh thay thế…';
                status.hidden = false;
                try {
                    if (previewTurns) {
                        const type = file.type || 'image/jpeg';
                        let rotated = await exportRotatedIdentityImage(previewImage, previewTurns, type);
                        if (rotated?.size > maxImageBytes) {
                            const compressedType = rotated.type === 'image/png' ? 'image/webp' : type;
                            rotated = await exportRotatedIdentityImage(previewImage, previewTurns, compressedType, 0.8);
                        }
                        if (!viewer.open) return;
                        if (!rotated?.size || rotated.size > maxImageBytes || !Object.hasOwn(extensions, rotated.type)) {
                            showError('Chưa tạo được ảnh xoay trong giới hạn 3 MiB. Vui lòng chọn tệp nhỏ hơn.');
                            return;
                        }
                        file = rotated;
                        payload.set('identity_image', file, `cccd-${side}.${extensions[file.type]}`);
                    }
                    const response = await fetch(`/api/admin/bookings/${encodeURIComponent(id)}/identity/${side}`, {
                        method: 'POST', body: payload, cache: 'no-store', redirect: 'error',
                        headers: { 'X-CSRF-Token': LANG_HOME.csrf }, signal: controller.signal,
                    });
                    if (!viewer.open) return;
                    if (response.status === 409) {
                        replacement.reset();
                        clearPreview();
                        queueImage();
                        return;
                    }
                    const result = await response.json().catch(() => null);
                    if (!response.ok || result?.ok !== true || !Object.hasOwn(extensions, result.mimeType)) {
                        throw new Error(result?.error || 'Chưa xác nhận được ảnh CCCD đã lưu. Vui lòng thử lại.');
                    }
                    if (!viewer.open) return;
                    replacement.reset();
                    clearPreview();
                    replacement.hidden = true;
                    try {
                        await showImage(file.slice(0, file.size, result.mimeType));
                    } catch {
                        queueImage();
                    }
                } catch (error) {
                    if (viewer.open && !controller.signal.aborted) {
                        showError(error instanceof TypeError ? 'Chưa kết nối được máy chủ để lưu ảnh.' : error.message);
                    }
                } finally {
                    submit.disabled = preview.hidden;
                    input.disabled = false;
                    previewButtons.forEach(button => { button.disabled = false; });
                }
            };
            retry.onclick = queueImage;
            queueImage();
        });
    }


    async function bookingAction(event) {
        const copyLinkButton = event.target.closest("[data-copy-booking-link]");
        if (copyLinkButton) {
            const booking = bookings.find((item) => item.id === copyLinkButton.dataset.copyBookingLink);
            const link = booking && bookingSuccessLink(booking);
            if (!link) return;
            copyLinkButton.disabled = true;
            try {
                await navigator.clipboard.writeText(link);
                LangUI.toast({ type: "success", title: "Đã sao chép link", message: "Bạn có thể dán vào Zalo để gửi riêng cho khách của đơn này." });
            } catch {
                const input = document.createElement("textarea");
                input.value = link;
                input.className = "fixed -left-full top-0";
                input.setAttribute("readonly", "");
                document.body.append(input);
                try {
                    input.select();
                    if (!document.execCommand("copy")) throw new Error("Clipboard unavailable");
                    LangUI.toast({ type: "success", title: "Đã sao chép link", message: "Bạn có thể dán vào Zalo để gửi riêng cho khách của đơn này." });
                } catch {
                    LangUI.toast({ type: "error", title: "Chưa sao chép được", message: "Trình duyệt đang chặn sao chép. Vui lòng cho phép quyền bộ nhớ tạm rồi thử lại." });
                } finally {
                    input.remove();
                    copyLinkButton.focus();
                }
            } finally {
                copyLinkButton.disabled = false;
            }
            return;
        }
        const stayButton = event.target.closest("[data-booking-stay]");
        if (stayButton && LANG_HOME.manualDateOverride === true) {
            const booking = bookings.find((item) => item.id === stayButton.dataset.bookingStay);
            if (booking) document.dispatchEvent(new CustomEvent("mo:edit-booking-stay", { detail: { booking, trigger: stayButton } }));
            return;
        }

        const residenceButton = event.target.closest('[data-prepare-residence]');
        if (residenceButton) {
            const id = residenceButton.dataset.prepareResidence;
            residenceButton.disabled = true;
            try {
                const data = await request('/api/admin/bookings', { cache: 'no-store' });
                const booking = data.bookings?.find(item => item.id === id);
                if (!window.MoResidence?.eligible(booking)) {
                    throw new Error('Đơn đã đổi trạng thái hoặc thiếu quyền xem CCCD. Tải lại danh sách để kiểm tra.');
                }
                window.MoResidence.open(booking, residenceButton,
                    (side, signal) => fetchIdentityImage(id, side, signal), bookingDate);
            } catch (error) {
                LangUI.toast({ type: 'error', title: 'Chưa chuẩn bị được hồ sơ', message: error.message });
            } finally {
                residenceButton.disabled = false;
            }
            return;
        }
        const identityButton = event.target.closest('[data-view-identity]');
        if (identityButton) {
            openIdentityViewer(identityButton);
            return;
        }
        const paymentButton = event.target.closest("[data-booking-payment]");
        if (paymentButton) {
            const booking = bookings.find((item) => item.id === paymentButton.dataset.bookingPayment);
            if (!booking) return;
            const method = booking.payment_method === "cash" ? "Tiền mặt" : "Chuyển khoản";
            const confirmed = await LangUI["confirm"]({
                title: "Xác nhận đã nhận đủ tiền?",
                message: `${booking.booking_code} · ${cash(booking.total_price)} · ${method}. Chỉ xác nhận sau khi đã nhận đủ tiền của khách.`,
                confirmLabel: "Đã nhận đủ tiền",
            });
            if (!confirmed) return;
            paymentButton.disabled = true;
            try {
                const result = await request(`/api/admin/bookings/${encodeURIComponent(booking.id)}/payment`, mutation("POST", {
                    paymentMethod: booking.payment_method || "bank_transfer",
                    received: true,
                }));
                LangUI.toast({ type: "success", title: "Đã ghi nhận thanh toán", message: result.status === "CHECKED_OUT"
                    ? `${booking.booking_code} · Đã lưu thanh toán cho đơn đã kết thúc.`
                    : result.accessReady
                    ? `${booking.booking_code} · Đã giữ lịch và có mã cổng.`
                    : `${booking.booking_code} · Đã lưu thanh toán; mã cổng/email đang chờ xử lý. Có thể thử lại ở Mã mở cửa.` });
                await loadBookings();
            } catch (error) {
                LangUI.toast({ type: "error", title: "Chưa ghi nhận thanh toán", message: error.message });
                paymentButton.disabled = false;
            }
            return;
        }
        const button = event.target.closest("[data-booking-action]");
        if (!button || button.disabled) return;
        const booking = bookings.find((item) => item.id === button.dataset.id);
        if (!booking) return;
        const confirmation = {
            CHECKED_IN: ["Xác nhận nhận phòng sớm?", "Xác nhận nhận sớm"],
            CHECKED_OUT: ["Xác nhận kết thúc sớm?", "Xác nhận kết thúc"],
            CANCELLED: ["Xác nhận hủy đơn?", "Xác nhận hủy đơn"],
        }[button.dataset.bookingAction];
        if (!confirmation) return;
        button.disabled = true;
        const confirmed = await LangUI["confirm"]({
                title: confirmation[0],
                message: `${booking.booking_code} · ${booking.guest_name} · ${booking.room_name}. ` + (button.dataset.bookingAction === "CHECKED_IN"
                    ? "Giờ nhận phòng sẽ đổi thành thời điểm hiện tại, giờ trả và giá gói giữ nguyên. Hệ thống kiểm tra trùng lịch trước khi xác nhận."
                    : button.dataset.bookingAction === "CHECKED_OUT"
                        ? "Đơn sẽ kết thúc ngay và ngừng giữ phần thời gian còn lại. Thanh toán được giữ riêng."
                        : "Đơn sẽ bị hủy, ngừng giữ lịch và tiền của đơn được loại khỏi doanh thu. Lịch sử thanh toán vẫn được lưu; thao tác này không tự hoàn tiền cho khách."),
                confirmLabel: confirmation[1],
                cancelLabel: "Quay lại",
                tone: button.dataset.bookingAction === "CANCELLED" ? "danger" : "info",
            });
        if (!confirmed) {
            button.disabled = false;
            return;
        }
        try {
            await request(
                "/api/admin/bookings",
                mutation("PATCH", {
                    id: button.dataset.id,
                    status: button.dataset.bookingAction,
                }),
            );
            LangUI.toast({
                type: "success",
                title: "Đã cập nhật đơn",
                message: "Trạng thái mới đã được lưu.",
            });
            loadBookings();
        } catch (error) {
            button.disabled = false;
            LangUI.toast({
                type: "error",
                title: "Không thể cập nhật",
                message: error.message,
            });
        }
    }

    async function loadRooms() {
        if (!LANG_HOME.permissions.includes("rooms")) return;
        roomPanel.innerHTML = '<div class="skeleton" style="height:260px"></div>';
        try {
            ({ rooms } = await request("/api/admin/rooms"));
            renderRooms();
        } catch (error) {
            roomPanel.innerHTML = `<p class="notice error">${esc(error.message)}</p>`;
        }
    }
    function renderRooms() {
        const query = one("[data-room-search]").value.trim().toLocaleLowerCase("vi");
        const status = one("[data-room-status]").value;
        const filtered = rooms.filter(
            (room) =>
                (status === "all" || room.status === status) &&
                (room.name + " " + room.slug).toLocaleLowerCase("vi").includes(query),
        );
        one("[data-room-count]").textContent = filtered.length + " / " + rooms.length + " phòng";
        const view = roomPagination.slice(filtered);
        one("[data-room-pagination]").innerHTML = roomPagination.render(view, "phòng");
        roomPanel.innerHTML = filtered.length
            ? view.items
                  .map(
                      (room) =>
                          `<article class="admin-room-card"><div class="admin-room-cover"><img src="${esc(room.image)}" alt=""><span class="badge status-${room.status.toLowerCase()}">${room.status === "COMING_SOON" ? "Sắp ra mắt" : room.status === "HIDDEN" ? "Đang ẩn" : "Đang hoạt động"}</span></div><div class="admin-room-content"><div>
                              <div class="admin-room-heading">
                                  <h3>${esc(room.name)}</h3>
                                  <span class="admin-room-path">/rooms/${esc(room.slug)}</span>
                              </div>
                              <p class="admin-room-description">${esc(room.subtitle)}</p>
                          </div><div class="chip-row">${room.tags.map((tag) => `<span class="chip">${esc(tag)}</span>`).join("")}</div><ul class="admin-package-list mt-auto" aria-label="Gói lưu trú">${room.packages.map((pkg) => {
                              const base = Number(pkg.basePrice ?? pkg.price);
                              const percent = Number(pkg.effectiveDiscountPercent || 0);
                              const sale = percent > 0 && base > Number(pkg.price);
                              return `<li class="admin-package-row">
                                  <div class="admin-package-label">
                                      <span class="admin-package-name">${esc(pkg.name)}</span>
                                      ${sale ? `<span class="admin-package-discount">Giảm ${esc(percent)}%</span>` : ''}
                                  </div>
                                  <div class="admin-package-price">
                                      ${sale ? `<del><span class="sr-only">Giá gốc </span>${cash(base)}</del>` : ''}
                                      <strong><span class="sr-only">Giá hiện tại </span>${cash(pkg.price)}</strong>
                                  </div>
                              </li>`;
                          }).join("") || '<li class="admin-package-row text-sm text-[#736b61]">Chưa có gói giá</li>'}</ul><div class="admin-card-actions"><button class="button outline small" type="button" data-room-visibility="${esc(room.id)}" aria-label="${room.status === "HIDDEN" ? "Hiển thị" : "Ẩn"} phòng ${esc(room.name)}" title="${room.status === "HIDDEN" ? "Hiển thị với khách" : "Ẩn khỏi website"}">${icon(room.status === "HIDDEN" ? "eye" : "eye-off")} ${room.status === "HIDDEN" ? "Hiển thị" : "Ẩn phòng"}</button><a class="button outline small" href="/admin/rooms/${encodeURIComponent(room.id)}/preview" target="_blank" rel="noopener">${icon("external-link")} Xem trước</a><button class="button outline small" data-edit-room="${esc(room.id)}">${icon("pencil")} Sửa</button><button class="icon-button danger-text" data-delete-room="${esc(room.id)}" aria-label="Xóa phòng">${icon("trash")}<span class="admin-delete-label">Xóa</span></button></div></div></article>`,
                  )
                  .join("")
            : '<div class="empty-state"><h3>Không có phòng phù hợp</h3><p>Thử đổi bộ lọc hoặc thêm không gian mới.</p></div>';
    }

    let editorReturnFocus = null;
    function setEditorInert(value) {
        all(".admin-sidebar, .admin-topbar, .admin-shell").forEach(
            (element) => (element.inert = value),
        );
    }
    function updateRoomUrl() {
        const slug =
            MoRoomSlug.normalize(form.elements.slug.value) ||
            MoRoomSlug.normalize(form.elements.name.value);
        const duplicate = MoRoomSlug.conflict(slug, rooms, editing?.id);
        const message = duplicate ? "Đường dẫn này đã được phòng khác sử dụng." : "";
        form.elements.slug.setCustomValidity(message);
        const error = one("[data-slug-error]");
        error.textContent = message;
        error.hidden = !message;
        form.elements.slug.setAttribute("aria-invalid", String(duplicate));
        one("[data-room-url]").textContent = slug
            ? location.origin + window.moBranchUrl("/rooms/" + slug)
            : "Đường dẫn sẽ được tạo từ tên phòng.";
        one("[data-slug-warning]").hidden = !editing || slug === editing.slug;
    }
    form.elements.slug.addEventListener("blur", () => {
        form.elements.slug.value = MoRoomSlug.normalize(form.elements.slug.value);
        updateRoomUrl();
    });
    one("[data-room-search]").addEventListener("input", () => {
        roomPagination.reset();
        renderRooms();
    });
    one("[data-room-status]").addEventListener("change", () => {
        roomPagination.reset();
        renderRooms();
    });
    one("[data-refresh-bookings]").onclick = loadBookings;
    setInterval(() => {
        const active = document.activeElement;
        if (document.hidden || bookingPanel.closest('[data-admin-panel]').hidden
            || document.querySelector("dialog[open], .ui-dialog-root.is-open, #booking-range-popup:popover-open")
            || bookingPanel.contains(active) || bookingPanel.getAttribute("aria-busy") === "true") return;
        loadBookings();
    }, 30000);
    window.addEventListener("mo:booking-created", (event) => {
        const bookingCode = event.detail?.bookingCode;
        bookingFilters.query = bookingCode || "";
        bookingFilters.status = "all";
        bookingFilters.room = "all";
        if (bookingCode) {
            bookingFilters.from = "";
            bookingFilters.to = "";
            bookingFilters.showFinished = true;
        }
        bookingPagination.reset();
        loadBookings();
    });
    document.addEventListener("keydown", (event) => {
        if (editor.hidden) return;
        if (event.key === "Escape" && !one("[data-dialog-root]")?.hasChildNodes()) closeEditor();
        if (one("[data-dialog-root]")?.hasChildNodes()) return;
        if (event.key !== "Tab") return;
        const focusable = all(
            "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]",
            editor,
        ).filter((element) => element.getClientRects().length && element.tabIndex >= 0);
        const first = focusable[0],
            last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    });
    window.addEventListener("hashchange", () =>
        selectTab(location.hash === "#rooms" ? "rooms" : "bookings"),
    );
    function setDirty(value = true) {
        dirty = value;
        one("[data-dirty-indicator]").hidden = !dirty;
    }
    let packageTimeSequence = 0;
    const packageTimeEvents = new Map();
    function initPackageTimes(row) {
        const events = new AbortController();
        packageTimeEvents.set(row, events);
        for (const key of ["checkInTime", "checkOutTime"]) {
            const input = one(`[data-package-field="${key}"]`, row);
            const label = key === "checkInTime" ? "Nhận phòng" : "Trả phòng";
            const id = `package-time-${++packageTimeSequence}`;
            const field = document.createElement("div");
            field.className = "field manual-time-field";
            field.dataset.fixedField = "";
            field.innerHTML = `<span>${label} · 24 giờ</span>
                <div class="manual-time-picker">
                    <button type="button" data-time-trigger="hour" aria-label="${label}: chọn giờ" aria-haspopup="dialog" aria-controls="${id}" aria-expanded="false"><span data-time-hour-label>Chọn giờ</span><span class="manual-time-chevron" aria-hidden="true"></span></button>
                    <span aria-hidden="true">:</span>
                    <button type="button" data-time-trigger="minute" aria-label="${label}: chọn phút" aria-haspopup="dialog" aria-controls="${id}" aria-expanded="false"><span data-time-minute-label>Phút</span><span class="manual-time-chevron" aria-hidden="true"></span></button>
                </div>
                <div id="${id}" class="manual-time-popover" popover="auto" role="dialog" aria-label="${label}: chọn giờ 24 giờ">
                    <section class="manual-time-column"><h4 id="${id}-hours">Chọn giờ</h4><div class="manual-hour-options" role="listbox" aria-labelledby="${id}-hours" data-time-hours></div></section>
                    <section class="manual-time-column manual-minute-column"><h4 id="${id}-minutes">Chọn phút</h4><div class="manual-minute-options" role="listbox" aria-labelledby="${id}-minutes" data-time-minutes></div><label class="manual-exact-minute">Phút chính xác<input type="number" min="0" max="59" step="1" inputmode="numeric" data-time-exact></label></section>
                </div>`;
            input.closest("label").replaceWith(field);
            input.type = "hidden";
            field.prepend(input);
            const picker = MoTimePicker.create(field, {
                root: one(".manual-time-picker", field),
                panel: one(".manual-time-popover", field),
                fields: { time: input, arrivalHour: { value: "" }, arrivalMinute: { value: "" } },
                signal: events.signal,
            });
            if (input.value) picker.set(input.value);
        }
    }
    function addPackage(pkg = {}) {
        pkg = { ...pkg, price: pkg.basePrice ?? pkg.price };
        const row = one("[data-package-template]").content.firstElementChild.cloneNode(true);
        for (const input of all("[data-package-field]", row)) {
            const key = input.dataset.packageField;
            if (input.type === "checkbox") input.checked = pkg[key] ?? true;
            else
                input.value =
                    pkg[key] ?? (key === "sortOrder" ? (packageList.children.length + 1) * 10 : "");
        }
        packageList.append(row);
        initPackageTimes(row);
        togglePackageMode(row);
        updateDiscountPreviews();
    }
    function updateDiscountPreviews() {
        const shared = Number(form.elements.discountPercent.value || 0);
        for (const row of all(".package-row", packageList)) {
            const base = Number(one('[data-package-field="price"]', row).value);
            const own = one('[data-package-field="discountPercent"]', row).value;
            const percent = own === "" ? shared : Number(own);
            const preview = one("[data-package-discount-preview]", row);
            preview.textContent = Number.isFinite(base) && Number.isInteger(percent) && percent >= 0 && percent <= 99
                ? `Trong ngày nhận phòng được ưu đãi: ${cash(percent === 0 ? base : Math.round(base * (100 - percent) / 100000) * 1000)}` : "";
        }
    }
    form.addEventListener("input", updateDiscountPreviews);
    function togglePackageMode(row) {
        const fixed = one('[data-package-field="mode"]', row).value === "FIXED_TIME";
        row.classList.toggle("package-fixed-time", fixed);
        all("[data-fixed-field]", row).forEach((field) => (field.hidden = !fixed));
        one("[data-duration-field]", row).hidden = fixed;
    }
    function renderTags() {
        one("[data-tag-count]").textContent = `${tags.length} / 30`;
        one("[data-tag-status]").textContent = "";
        one("[data-tag-chips]").innerHTML = tags.length
            ? tags.map((tag, index) => `
                <li class="room-amenity-row">
                    <span class="room-amenity-row-icon">${icon("check")}</span>
                    <span class="room-amenity-name">${esc(tag)}</span>
                    <button type="button" class="icon-button danger-text" data-remove-tag="${index}" aria-label="Xóa tiện nghi ${esc(tag)}" title="Xóa tiện nghi">${icon("trash")}</button>
                </li>
            `).join("")
            : '<li class="room-amenities-empty">Chưa có tiện nghi. Nhập tên ở trên để thêm vào danh sách.</li>';
    }
    const imageDraft = MoRoomImageDraft.create();
    function renderImages() {
        const images = imageDraft.items;
        one("[data-image-count]").textContent = `(${images.length} ảnh)`;
        one("[data-image-pending]").textContent = imageDraft.pendingCount + " ảnh chờ tải";
        one("[data-image-cover-count]").textContent = images.length
            ? "1 ảnh bìa"
            : "Chưa có ảnh bìa";
        imageList.innerHTML = images.length
            ? images
                  .map(
                      (
                          image,
                          index,
                      ) => `<article class="room-image-card" data-image-card="${esc(image.key)}">
            <div class="room-image-card-top">
                <span class="room-image-grip" draggable="true" data-image-drag="${esc(image.key)}" title="Kéo để sắp xếp" aria-hidden="true">${icon("grip-vertical")}</span>
                <div class="room-image-preview"><img src="${esc(image.path)}" alt="${esc(image.caption || "Ảnh phòng " + (index + 1))}" draggable="false">${image.isCover ? `<span class="room-image-cover">${icon("crown")} Ảnh bìa</span>` : ""}</div>
                <div class="room-image-fields">
                    <label>Tên ảnh<input value="${esc(image.caption)}" data-image-caption maxlength="255" placeholder="Chú thích ảnh"></label>
                    <span class="room-image-save-state" data-state="${image.file ? "pending" : "uploaded"}">
                        ${icon(image.file ? "clock" : "check")}
                        ${image.file ? "Sẽ tải sau khi lưu" : "Đã tải lên"}
                    </span>
                    <div class="room-image-card-actions">
                        <button type="button" data-cover-image="${esc(image.key)}" ${image.isCover ? "disabled" : ""}>${icon("crown")} ${image.isCover ? "Đang là ảnh bìa" : "Đặt làm ảnh bìa"}</button>
                        <button type="button" class="size-10 shrink-0" data-edit-image="${esc(image.key)}" aria-label="Chỉnh sửa ảnh" title="Chỉnh sửa ảnh">${icon("pencil")}</button>
                        <button type="button" class="room-image-delete size-10 shrink-0" data-delete-image="${esc(image.key)}" aria-label="Xóa ảnh" title="Xóa ảnh">${icon("trash")}</button>
                    </div>
                </div>
            </div>
            <div class="room-image-reorder"><span>Vị trí ${index + 1} / ${images.length}</span><div>
                <button type="button" data-move-image="${esc(image.key)}" data-direction="-1" ${index === 0 ? "disabled" : ""} aria-label="Di chuyển ảnh ${index + 1} lên trước" title="Di chuyển lên trước">${icon("arrow-left")}</button>
                <button type="button" data-move-image="${esc(image.key)}" data-direction="1" ${index === images.length - 1 ? "disabled" : ""} aria-label="Di chuyển ảnh ${index + 1} ra sau" title="Di chuyển ra sau">${icon("arrow-right")}</button>
            </div></div>
        </article>`,
                  )
                  .join("")
            : '<div class="room-images-empty">Chưa có ảnh. Chọn ảnh hoặc thả tệp vào vùng bên trên để bắt đầu.</div>';
    }
    function openEditor(room = null) {
        editorReturnFocus = document.activeElement;
        editing = room;
        manualSlug = Boolean(room);
        tags = [...(room?.tags || [])];
        imageDraft.reset(room?.images || []);
        one("[data-image-status]").textContent = "";
        form.reset();
        packageTimeEvents.forEach((events) => events.abort());
        packageTimeEvents.clear();
        packageList.innerHTML = "";
        form.elements.id.value = room?.id || "";
        for (const key of [
            "name",
            "slug",
            "subtitle",
            "tag",
            "description",
            "maxGuests",
            "bedrooms",
            "bathrooms",
            "sortOrder",
            "discountPercent",
            "discountStart",
            "discountEnd",
        ])
            if (form.elements[key])
                form.elements[key].value = room?.[key] ?? form.elements[key].defaultValue;
        form.elements.visibility.value = room?.status === "HIDDEN" ? "HIDDEN" : "ACTIVE";
        form.elements.highlights.value = (room?.highlights || []).join("\n");
        form.elements.comingSoon.checked = room?.status === "COMING_SOON";
        (room?.packages || []).forEach(addPackage);
        if (!room)
            addPackage({
                name: "Khung giờ sáng",
                mode: "FIXED_TIME",
                checkInTime: "08:00",
                checkOutTime: "11:00",
                price: 0,
                enabled: true,
                sortOrder: 10,
            });
        one("[data-editor-title]").textContent = room ? "Sửa " + room.name : "Thêm phòng";
        renderTags();
        renderImages();
        updateRoomUrl();
        setDirty(false);
        editor.hidden = false;
        window.MoAdminPermissions?.refresh();
        setEditorInert(true);
        document.body.classList.add("dialog-open");
        requestAnimationFrame(() => {
            if (room && !LANG_HOME.abilities.includes("rooms.edit")) {
                one("[data-image-input]")?.focus();
            } else {
                form.elements.name.focus();
            }
        });
    }
    async function closeEditor() {
        if (savingRoom) return;
        if (
            dirty &&
            !(await LangUI["confirm"]({
                title: "Bỏ thay đổi chưa lưu?",
                message: "Những nội dung vừa nhập sẽ không được lưu.",
                confirmLabel: "Bỏ thay đổi",
                tone: "danger",
            }))
        )
            return;
        editor.hidden = true;
        setEditorInert(false);
        document.body.classList.remove("dialog-open");
        editing = null;
        imageDraft.reset();
        setDirty(false);
        editorReturnFocus?.focus();
    }
    function serialize() {
        const data = Object.fromEntries(new FormData(form));
        data.status = form.elements.comingSoon.checked
            ? "COMING_SOON"
            : form.elements.visibility.value;
        for (const key of ["maxGuests", "bedrooms", "bathrooms", "sortOrder", "discountPercent"])
            data[key] = Number(data[key]);
        data.tags = tags;
        data.highlights = form.elements.highlights.value
            .split(/\r?\n/)
            .map((text) => text.trim())
            .filter(Boolean);
        data.packages = all(".package-row", packageList).map((row) => {
            const value = {};
            for (const input of all("[data-package-field]", row)) {
                const key = input.dataset.packageField;
                value[key] = input.type === "checkbox" ? input.checked : input.value;
            }
            for (const key of ["durationMinutes", "price", "sortOrder", "discountPercent"])
                value[key] = value[key] === "" ? null : Number(value[key]);
            return value;
        });
        delete data.id;
        delete data.visibility;
        delete data.comingSoon;
        return data;
    }
    async function saveRoom(event) {
        event.preventDefault();
        if (savingRoom) return;
        form.elements.slug.value =
            MoRoomSlug.normalize(form.elements.slug.value) ||
            MoRoomSlug.normalize(form.elements.name.value);
        updateRoomUrl();
        if (!form.reportValidity()) return;
        const payload = serialize();
        if (editing && !LANG_HOME.abilities.includes("rooms.visibility")) {
            payload.status = editing.status;
        }
        if (
            editing?.status === "ACTIVE" &&
            payload.status === "HIDDEN" &&
            !(await LangUI["confirm"]({
                title: "Ẩn phòng đang hoạt động?",
                message: "Phòng sẽ biến mất khỏi website và không nhận thêm booking mới.",
                confirmLabel: "Ẩn phòng",
                tone: "danger",
            }))
        )
            return;
        const button = one("[data-save-room]");
        savingRoom = true;
        const controls = all("input, select, textarea, button", editor).map((element) => [
            element,
            element.disabled,
        ]);
        controls.forEach(([element]) => (element.disabled = true));
        button.disabled = true;
        button.textContent = "Đang lưu…";
        try {
            let result;
            if (editing && !LANG_HOME.abilities.includes("rooms.edit"))
                result = { room: editing };
            else if (editing)
                result = await request(
                    "/api/admin/rooms/" + encodeURIComponent(editing.id),
                    mutation("PATCH", payload),
                );
            else result = await request("/api/admin/rooms", mutation("POST", payload));
            editing = result.room;
            if (LANG_HOME.abilities.includes("rooms.images")) {
                await imageDraft.save(editing.id, (method, url, body) =>
                    request(url, mutation(method, body)),
                );
            }
            setDirty(false);
            LangUI.toast({
                type: "success",
                title: "Đã lưu phòng",
                message: "Thông tin và hình ảnh đã được cập nhật.",
            });
            await loadRooms();
            editing = rooms.find((room) => room.id === editing.id) || editing;
            renderImages();
            editor.hidden = true;
            setEditorInert(false);
            document.body.classList.remove("dialog-open");
            one("[data-add-room]").focus();
        } catch (error) {
            LangUI.toast({
                type: "error",
                title: "Chưa thể lưu phòng",
                message: error.message,
                persistent: true,
            });
        } finally {
            savingRoom = false;
            controls.forEach(([element, disabled]) => (element.disabled = disabled));
            renderImages();
            button.disabled = false;
            button.innerHTML = icon("device-floppy") + " Lưu phòng";
        }
    }

    let visibilityBusy = false;
    async function toggleRoomVisibility(button) {
        if (visibilityBusy) return;
        const room = rooms.find((item) => item.id === button.dataset.roomVisibility);
        if (!room) return;
        visibilityBusy = true;
        const hidden = room.status !== "HIDDEN";
        try {
            if (
                hidden &&
                !(await LangUI["confirm"]({
                    title: "Ẩn phòng " + room.name + "?",
                    message:
                        "Phòng sẽ được ẩn khỏi website và không nhận đặt phòng mới. Các đơn đã đặt vẫn được giữ nguyên.",
                    confirmLabel: "Ẩn phòng",
                    cancelLabel: "Giữ hiển thị",
                    tone: "danger",
                }))
            )
                return;
            button.disabled = true;
            button.textContent = "Đang cập nhật…";
            const { room: updated } = await request(
                "/api/admin/rooms/" + encodeURIComponent(room.id) + "/visibility",
                mutation("PATCH", { status: hidden ? "HIDDEN" : "ACTIVE" }),
            );
            rooms = rooms.map((item) => (item.id === updated.id ? updated : item));
            renderRooms();
            const nextButton = all("[data-room-visibility]", roomPanel).find(
                (item) => item.dataset.roomVisibility === updated.id,
            );
            (nextButton || one("[data-room-search]")).focus();
            LangUI.toast({
                type: "success",
                title: hidden ? "Đã ẩn phòng" : "Đã hiển thị phòng",
                message: hidden
                    ? "Khách không còn thấy phòng này trên website."
                    : "Phòng đã xuất hiện trên website và có thể nhận đặt phòng.",
            });
        } catch (error) {
            renderRooms();
            LangUI.toast({
                type: "error",
                title: "Chưa thể đổi trạng thái phòng",
                message: error.message,
            });
        } finally {
            visibilityBusy = false;
        }
    }
    one("[data-add-room]").onclick = () => openEditor();
    roomPanel.onclick = async (event) => {
        const visibility = event.target.closest("[data-room-visibility]");
        if (visibility) {
            await toggleRoomVisibility(visibility);
            return;
        }
        const edit = event.target.closest("[data-edit-room]"),
            remove = event.target.closest("[data-delete-room]");
        if (edit) openEditor(rooms.find((room) => room.id === edit.dataset.editRoom));
        if (remove) {
            const room = rooms.find((item) => item.id === remove.dataset.deleteRoom);
            if (
                !(await LangUI["confirm"]({
                    title: "Xóa " + room.name + "?",
                    message: "Phòng chỉ có thể xóa khi chưa từng có đơn đặt.",
                    confirmLabel: "Xóa phòng",
                    tone: "danger",
                }))
            )
                return;
            try {
                await request(
                    "/api/admin/rooms/" + encodeURIComponent(room.id),
                    mutation("DELETE", {}),
                );
                LangUI.toast({
                    type: "success",
                    title: "Đã xóa phòng",
                    message: "Không gian đã được gỡ khỏi hệ thống.",
                });
                loadRooms();
            } catch (error) {
                LangUI.toast({
                    type: "error",
                    title: "Không thể xóa",
                    message: error.message,
                    persistent: true,
                });
            }
        }
    };
    all("[data-close-editor]").forEach((button) => (button.onclick = closeEditor));
    form.onsubmit = saveRoom;
    form.oninput = (event) => {
        setDirty();
        if (event.target === form.elements.slug) {
            manualSlug = Boolean(event.target.value);
            updateRoomUrl();
        }
        if (event.target === form.elements.name) {
            if (!manualSlug && !editing)
                form.elements.slug.value = MoRoomSlug.normalize(event.target.value);
            updateRoomUrl();
        }
        const row = event.target.closest(".package-row");
        if (row && event.target.dataset.packageField === "mode") togglePackageMode(row);
    };
    function addAmenity() {
        if (savingRoom) return;
        const input = one("[data-tag-input]");
        const tag = input.value.trim();
        let message = "";
        if (!tag) message = "Nhập tên tiện nghi trước khi thêm.";
        else if (Array.from(tag).length > 40) message = "Tên tiện nghi tối đa 40 ký tự.";
        else if (tags.length >= 30) message = "Mỗi phòng có tối đa 30 tiện nghi.";
        else if (tags.some((item) => item.toLowerCase() === tag.toLowerCase())) {
            message = "Tiện nghi này đã có trong danh sách.";
        }
        if (message) {
            one("[data-tag-status]").textContent = message;
            input.focus();
            return;
        }
        tags.push(tag);
        renderTags();
        setDirty();
        input.value = "";
        one("[data-tag-status]").textContent = `Đã thêm ${tag}. Chọn Lưu phòng để áp dụng.`;
        input.focus();
    }
    one("[data-add-tag]").onclick = addAmenity;
    one("[data-tag-input]").onkeydown = (event) => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        addAmenity();
    };
    one("[data-tag-chips]").onclick = async (event) => {
        if (savingRoom) return;
        const button = event.target.closest("[data-remove-tag]");
        if (
            button &&
            (await LangUI["confirm"]({
                title: "Xóa tiện nghi này?",
                message:
                    "Tiện nghi " +
                    tags[Number(button.dataset.removeTag)] +
                    " sẽ được gỡ khỏi phòng sau khi lưu.",
                confirmLabel: "Xóa tiện nghi",
                tone: "danger",
            }))
        ) {
            tags.splice(Number(button.dataset.removeTag), 1);
            renderTags();
            setDirty();
            one("[data-tag-input]").focus();
        }
    };
    one("[data-add-package]").onclick = () => {
        addPackage({
            mode: "FIXED_TIME",
            checkInTime: "08:00",
            checkOutTime: "11:00",
            price: 0,
            enabled: true,
        });
        setDirty();
    };
    packageList.onclick = async (event) => {
        const button = event.target.closest("[data-remove-package]");
        if (
            button &&
            (await LangUI["confirm"]({
                title: "Xóa gói giá?",
                message: "Gói đã có booking sẽ được tắt thay vì xóa lịch sử.",
                confirmLabel: "Xóa gói",
                tone: "danger",
            }))
        ) {
            const row = button.closest(".package-row");
            packageTimeEvents.get(row)?.abort();
            packageTimeEvents.delete(row);
            row.remove();
            setDirty();
        }
    };
    function queueImages(files) {
        if (savingRoom || !files.length) return;
        try {
            imageDraft.add([...files]);
            renderImages();
            setDirty();
            one("[data-image-status]").textContent =
                imageDraft.pendingCount + " ảnh đang chờ tải. Chọn Lưu phòng để áp dụng.";
        } catch (error) {
            LangUI.toast({ type: "error", title: "Chưa thể thêm ảnh", message: error.message });
        }
    }
    one("[data-image-input]").onchange = (event) => {
        queueImages(event.target.files);
        event.target.value = "";
    };
    const uploadZone = one(".upload-zone", form);
    uploadZone.addEventListener("dragover", (event) => {
        event.preventDefault();
        uploadZone.classList.add("is-dragging");
    });
    uploadZone.addEventListener("dragleave", (event) => {
        if (!uploadZone.contains(event.relatedTarget)) uploadZone.classList.remove("is-dragging");
    });
    uploadZone.addEventListener("drop", (event) => {
        event.preventDefault();
        uploadZone.classList.remove("is-dragging");
        queueImages(event.dataTransfer.files);
    });
    function focusImage(key) {
        all("[data-image-card]", imageList)
            .find((card) => card.dataset.imageCard === key)
            ?.querySelector("[data-image-caption]")
            .focus();
    }
    imageList.onclick = async (event) => {
        if (savingRoom) return;
        const button = event.target.closest("button");
        if (!button || button.disabled) return;
        const card = button.closest("[data-image-card]");
        if (!card) return;
        const key = card.dataset.imageCard;
        if (button.hasAttribute("data-edit-image")) {
            focusImage(key);
            return;
        }
        if (button.hasAttribute("data-delete-image")) {
            const confirmed = await LangUI["confirm"]({
                title: "Xóa ảnh này?",
                message:
                    "Ảnh sẽ được xóa khi bạn bấm Lưu phòng. Bạn có thể Hủy biểu mẫu để giữ nguyên ảnh trên server.",
                confirmLabel: "Xóa ảnh",
                tone: "danger",
            });
            if (!confirmed || savingRoom) return;
            imageDraft.remove(key);
        } else if (button.hasAttribute("data-cover-image")) {
            imageDraft.move(key, 0);
        } else if (button.hasAttribute("data-move-image")) {
            imageDraft.move(
                key,
                imageDraft.items.findIndex((image) => image.key === key) +
                    Number(button.dataset.direction),
            );
        } else return;
        renderImages();
        setDirty();
        one("[data-image-status]").textContent = imageDraft.removedCount
            ? imageDraft.removedCount + " ảnh chờ xóa khi lưu phòng."
            : "Đã thay đổi thứ tự ảnh. Chọn Lưu phòng để áp dụng.";
        focusImage(
            imageDraft.items.some((image) => image.key === key) ? key : imageDraft.items[0]?.key,
        );
    };
    imageList.oninput = (event) => {
        if (!event.target.hasAttribute("data-image-caption") || savingRoom) return;
        imageDraft.update(event.target.closest("[data-image-card]").dataset.imageCard, {
            caption: event.target.value,
        });
        setDirty();
    };
    let draggedImage = null;
    imageList.addEventListener("dragstart", (event) => {
        const handle = event.target.closest("[data-image-drag]");
        if (!handle || savingRoom) {
            event.preventDefault();
            return;
        }
        draggedImage = handle.dataset.imageDrag;
        event.dataTransfer.setData("text/plain", draggedImage);
        event.dataTransfer.effectAllowed = "move";
        const preview = handle.closest("[data-image-card]").querySelector(".room-image-preview");
        event.dataTransfer.setDragImage(
            preview,
            preview.offsetWidth / 2,
            preview.offsetHeight / 2,
        );
    });
    imageList.addEventListener("dragover", (event) => {
        if (draggedImage && event.target.closest("[data-image-card]")) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
        }
    });
    imageList.addEventListener("drop", (event) => {
        if (!draggedImage || savingRoom) return;
        event.preventDefault();
        const card = event.target.closest("[data-image-card]");
        if (!card) return;
        const key = draggedImage;
        imageDraft.move(
            key,
            imageDraft.items.findIndex((image) => image.key === card.dataset.imageCard),
        );
        draggedImage = null;
        renderImages();
        setDirty();
        one("[data-image-status]").textContent =
            "Đã đổi thứ tự ảnh. Ảnh đầu tiên là ảnh bìa; chọn Lưu phòng để áp dụng.";
        focusImage(key);
    });
    imageList.addEventListener("dragend", () => {
        draggedImage = null;
    });
    window.addEventListener("beforeunload", (event) => {
        if (dirty) {
            event.preventDefault();
            event.returnValue = "";
        }
    });
    selectTab(location.hash === "#rooms" ? "rooms" : "bookings");
})();
