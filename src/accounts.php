<?php

declare(strict_types=1);

require_once __DIR__ . '/branches.php';

const ACCOUNT_BOTH_BRANCHES = 3;

function account_allowed_branches(array $account): array
{
    $assignment = (int)($account['branch_id'] ?? 0);
    if (!empty($account['root']) || $assignment === ACCOUNT_BOTH_BRANCHES) {
        return [1, 2];
    }
    return in_array($assignment, [1, 2], true) ? [$assignment] : [];
}

function account_branch_label(int $assignment): string
{
    return $assignment === ACCOUNT_BOTH_BRANCHES ? 'Cả hai chi nhánh' : branch_label($assignment);
}

function account_branch_allowed(?array $account = null, ?int $branch = null): bool
{
    $account ??= current_account();
    return $account !== null && in_array($branch ?? branch_id(), account_allowed_branches($account), true);
}

function account_admin_url(string $url): string
{
    $account = current_account();
    if ($account !== null && empty($account['root']) && count(account_allowed_branches($account)) === 1) {
        // Keep branch 1 explicit so redirects from a branch-2 login page cannot
        // have the current URL's branch automatically prepended again.
        return '/chi-nhanh/' . (int)$account['branch_id'] . $url;
    }
    return branch_url($url);
}

function validate_account_branch(mixed $value): int
{
    if (!in_array($value, [1, 2, ACCOUNT_BOTH_BRANCHES, '1', '2', (string)ACCOUNT_BOTH_BRANCHES], true)) {
        throw new BookingException('Chọn chi nhánh 1, chi nhánh 2 hoặc cả hai chi nhánh.', 422);
    }
    return (int)$value;
}

function account_permissions(): array
{
    return [
        'bookings' => 'Đặt phòng',
        'availability' => 'Tìm phòng trống',
        'rooms' => 'Quản lý phòng',
        'door-codes' => 'Quản lý mã mở cửa',
        'sales' => 'Bán hàng',
        'products' => 'Quản lý sản phẩm',
        'inventory' => 'Nhập kho & tồn kho',
        'expenses' => 'Phiếu chi',
        'people-counter' => 'Lượt vào / ra',
    ];
}

function current_account(): ?array
{
    if (($_SESSION['admin_until'] ?? 0) < time()) {
        return null;
    }
    if (!isset($_SESSION['account_id'])) {
        return ['id' => 'admin', 'name' => 'Admin', 'email' => (string)config('admin_email'), 'root' => true];
    }
    $stmt = db(1)->prepare('SELECT id, name, email, is_active, permissions, session_version, branch_id FROM accounts WHERE id = ?');
    $stmt->execute([$_SESSION['account_id']]);
    $account = $stmt->fetch();
    if (!$account || !$account['is_active'] || (int)$account['session_version'] !== (int)($_SESSION['account_version'] ?? 0)
        || !account_allowed_branches($account)) {
        return null;
    }
    $account['root'] = false;
    return $account;
}

function can_use(string $permission): bool
{
    $account = current_account();
    return $account !== null && account_branch_allowed($account)
        && account_has_permission($account, $permission);
}

function booking_exports_residence_only(): bool
{
    return strcasecmp((string)(current_account()['email'] ?? ''), 'nhansu@mohomestay.vn') === 0;
}

function can_export_booking_residence(): bool
{
    return can_use('bookings.view') && (can_use('bookings.identity.download')
        || (booking_exports_residence_only() && can_use('bookings.identity')));
}

function account_has_permission(array $account, string $permission): bool
{
    if ($account['root']) {
        return true;
    }
    // Camera imagery, occupancy reports and payroll are reserved for the root account,
    // including accounts that still carry a permission from an older release.
    if ($permission === 'accounts' || $permission === 'people-counter' || str_starts_with($permission, 'people-counter.')
        || $permission === 'payroll' || str_starts_with($permission, 'payroll.')) {
        return false;
    }
    if ($permission === 'bookings' && in_array('bookings.overview', expanded_account_permissions(json_decode($account['permissions'], true) ?: []), true)) {
        return true;
    }
    if (array_key_exists($permission, account_permissions())) {
        $permission .= '.view';
    }
    return in_array($permission, expanded_account_permissions(json_decode($account['permissions'], true) ?: []), true);
}

function require_permission(string $permission): void
{
    require_admin();
    if (!can_use($permission)) {
        json_response(['error' => 'Tài khoản chưa được cấp quyền sử dụng chức năng này.'], 403);
    }
}

function can_share_booking_links(): bool
{
    return can_use('bookings.create') || can_use('bookings.update');
}

function account_login(string $email, string $password): bool
{
    $root = $email === strtolower((string)config('admin_email'));
    if ($root) {
        if (!password_verify($password, (string)config('admin_password_hash'))) {
            return false;
        }
        $account = null;
    } else {
        $stmt = db(1)->prepare('SELECT * FROM accounts WHERE email = ? AND is_active = 1');
        $stmt->execute([$email]);
        $account = $stmt->fetch();
        if (!$account || !account_allowed_branches($account)
            || !password_verify($password, $account['password_hash'])) {
            return false;
        }
    }
    session_regenerate_id(true);
    $_SESSION = ['admin_until' => time() + LOGIN_LIFETIME];
    if ($account) {
        $_SESSION['account_id'] = $account['id'];
        $_SESSION['account_version'] = (int)$account['session_version'];
    }
    return true;
}

function account_home(): string
{
    $account = current_account();
    // Resolve the assigned landing page even when logging in from another
    // branch. Actual permission checks still enforce the request's branch.
    $can = static fn(string $permission): bool => $account !== null && account_has_permission($account, $permission);
    if (!$can('bookings.view') && $can('bookings.overview')) {
        return '/admin/overview';
    }
    foreach (account_permissions() as $key => $label) {
        if ($can($key)) {
            if ($key === 'sales' && !$can('sales.create')) {
                return '/admin/sales/history';
            }
            return in_array($key, ['door-codes', 'availability', 'sales', 'products', 'inventory', 'expenses', 'people-counter'], true) ? '/admin/' . $key : '/admin#' . $key;
        }
    }
    if ($can('sales.create')) {
        return '/admin/sales';
    }
    if ($can('products.create') || $can('products.edit')) {
        return '/admin/products';
    }
    return $can('accounts') ? '/admin/accounts' : '/admin/no-access';
}

function save_account(array $data, bool $permissionsOnly): void
{
    require_permission('accounts');
    $id = (string)($data['id'] ?? '');
    $existing = null;
    if ($id !== '' || $permissionsOnly) {
        $stmt = db(1)->prepare('SELECT id, branch_id FROM accounts WHERE id = ?');
        $stmt->execute([$id]);
        $existing = $stmt->fetch();
        if (!$existing) {
            throw new BookingException('Không tìm thấy tài khoản.', 404);
        }
    }
    if ($permissionsOnly) {
        $permissions = $data['permissions'] ?? [];
        if (!is_array($permissions) || array_diff($permissions, array_keys(account_permission_labels()))) {
            throw new BookingException('Danh sách quyền không hợp lệ.', 422);
        }
        foreach ($permissions as $permission) {
            if ($permission === 'bookings.overview') {
                continue;
            }
            $permissions[] = explode('.', $permission)[0] . '.view';
        }
        $stmt = db(1)->prepare('UPDATE accounts SET permissions = ? WHERE id = ?');
        $stmt->execute([json_encode(array_values(array_unique($permissions))), $id]);
        return;
    }
    $name = trim((string)($data['name'] ?? ''));
    $email = strtolower(trim((string)($data['email'] ?? '')));
    $password = (string)($data['password'] ?? '');
    if ($name === '' || mb_strlen($name) > 100 || strlen($email) > 254 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        throw new BookingException('Nhập tên và email hợp lệ.', 422);
    }
    if ($email === strtolower((string)config('admin_email'))) {
        throw new BookingException('Email này dành riêng cho Admin.', 422);
    }
    if (($id === '' || $password !== '') && (strlen($password) < 12 || strlen($password) > 72)) {
        throw new BookingException('Mật khẩu cần từ 12 đến 72 byte.', 422);
    }
    $active = isset($data['is_active']) ? 1 : 0;
    $branch = validate_account_branch($data['branch_id'] ?? ($existing['branch_id'] ?? ACCOUNT_BOTH_BRANCHES));
    try {
        if ($id === '') {
            $stmt = db(1)->prepare('INSERT INTO accounts (id, name, email, password_hash, is_active, permissions, branch_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
            $stmt->execute([uuid(), $name, $email, password_hash($password, PASSWORD_DEFAULT), $active, '[]', $branch]);
        } else {
            $sql = 'UPDATE accounts SET name = ?, email = ?, is_active = ?, branch_id = ?, session_version = session_version + 1';
            $values = [$name, $email, $active, $branch];
            if ($password !== '') {
                $sql .= ', password_hash = ?';
                $values[] = password_hash($password, PASSWORD_DEFAULT);
            }
            $values[] = $id;
            $stmt = db(1)->prepare($sql . ' WHERE id = ?');
            $stmt->execute($values);
        }
    } catch (PDOException $error) {
        if ($error->getCode() === '23000') {
            throw new BookingException('Email đã được sử dụng.', 422);
        }
        throw $error;
    }
}

function account_permission_groups(): array
{
    return [
        'expenses' => [
            'expenses.view' => 'Xem phiếu chi và tổng tiền chi',
            'expenses.create' => 'Lập phiếu chi',
        ],
        'inventory' => [
            'inventory.view' => 'Xem tồn kho và lịch sử nhập/bán',
            'inventory.receive' => 'Nhập hàng vào kho',
        ],
        'sales' => [
            'sales.view' => 'Xem lịch sử bán hàng và doanh thu',
            'sales.create' => 'Tạo đơn bán hàng, tạo QR và kiểm tra thanh toán',
            'sales.price' => 'Điều chỉnh giá chốt đơn bán hàng',
            'sales.discount' => 'Giảm giá % và tặng sản phẩm (100%)',
            'sales.cancel' => 'Hủy đơn bán hàng chưa thanh toán và hoàn kho',
            'sales.complete' => 'Xác nhận hoàn thành đơn đã chuyển khoản trước',
        ],
        'products' => [
            'products.view' => 'Xem danh sách sản phẩm',
            'products.create' => 'Thêm sản phẩm',
            'products.edit' => 'Sửa sản phẩm, giá và bật/tắt bán',
        ],
        'bookings' => [
            'bookings.overview' => 'Xem tổng quan và thống kê',
            'bookings.view' => 'Xem danh sách đặt phòng',
            'bookings.identity' => 'Xem ảnh CCCD của khách',
            'bookings.identity.download' => 'Tải ảnh CCCD của khách',
            'bookings.create' => 'Tạo đơn đặt phòng',
            'bookings.update' => 'Nhận phòng, kết thúc sớm và hủy đơn',
            'bookings.payment' => 'Xác nhận thu tiền',
        ],
        'availability' => [
            'availability.view' => 'Xem ma trận và tìm phòng trống',
            'availability.lock' => 'Khóa khẩn cấp phòng khách ở quá giờ',
            'availability.hold' => 'Khóa phòng theo khoảng ngày giờ và mở lại',
            'availability.checkout' => 'Xác nhận trả phòng và tạo QR phụ thu',
        ],
        'rooms' => [
            'rooms.view' => 'Xem danh sách và xem trước phòng',
            'rooms.create' => 'Tạo phòng mới',
            'rooms.edit' => 'Sửa thông tin, tiện nghi và gói giá',
            'rooms.images' => 'Tải lên, sửa, sắp xếp và xóa ảnh phòng',
            'rooms.visibility' => 'Ẩn hoặc hiển thị phòng',
            'rooms.delete' => 'Xóa phòng',
        ],
        'door-codes' => [
            'door-codes.view' => 'Xem mã mở cửa và trạng thái đồng bộ',
            'door-codes.create' => 'Tạo mã TTLock và lưu mã có sẵn',
            'door-codes.edit' => 'Sửa mã có sẵn và thời hạn',
            'door-codes.toggle' => 'Bật hoặc tắt mã có sẵn',
            'door-codes.delete' => 'Xóa mã có sẵn',
            'door-codes.retry' => 'Đối soát và thử lại đồng bộ mã',
        ],
    ];
}

function account_permission_labels(): array
{
    return array_merge(...array_values(account_permission_groups()));
}

function expanded_account_permissions(array $permissions): array
{
    $expanded = [];
    foreach (account_permission_groups() as $group => $actions) {
        // Preserve the full access previously granted by a legacy feature key.
        if (in_array($group, $permissions, true)) {
            $expanded = array_merge($expanded, array_keys($actions));
        }
    }
    $expanded = array_merge($expanded, array_intersect($permissions, array_keys(account_permission_labels())));
    if (in_array('products.create', $expanded, true) || in_array('products.edit', $expanded, true)) {
        $expanded[] = 'products.view';
    }
    if (in_array('bookings.identity.download', $expanded, true)) {
        $expanded[] = 'bookings.identity';
    }
    return array_values(array_unique($expanded));
}

function admin_api_permission(string $path, string $method, array $body = []): string
{
    $feature = explode('/', substr($path, strlen('/api/admin/')))[0];
    return match ($feature) {
        'payroll' => 'payroll',
        'people-counter' => $method === 'GET' ? 'people-counter.view' : 'accounts',
        'expenses' => $method === 'GET' ? 'expenses.view' : 'expenses.create',
        'inventory' => $method === 'GET' ? 'inventory.view' : 'inventory.receive',
        'sales' => match (true) {
            str_ends_with($path, '/cancel') => 'sales.cancel',
            str_ends_with($path, '/complete') => 'sales.complete',
            $path === '/api/admin/sales/catalog' => 'sales.create',
            $method === 'GET' => 'sales.view',
            default => 'sales.create',
        },
        'products' => match ($method) {
            'GET' => 'products.view',
            'POST' => 'products.create',
            'PATCH' => 'products.edit',
            default => 'accounts',
        },
        'staff-email' => 'accounts',
        'room-operations' => match (true) {
            str_ends_with($path, '/cancel-surcharge') => 'accounts',
            str_ends_with($path, '/surcharges') => 'availability.checkout',
            $path === '/api/admin/room-operations/holds' && $method === 'GET' => 'availability.hold',
            $method === 'GET' => 'availability.view',
            str_ends_with($path, '/lock') => 'availability.lock',
            str_ends_with($path, '/hold'), str_ends_with($path, '/release') => 'availability.hold',
            str_ends_with($path, '/checkout'), str_ends_with($path, '/payment') => 'availability.checkout',
            default => 'accounts',
        },
        'booking-overview' => 'bookings.overview',
        'booking-rooms' => 'bookings.create',
        'promotions' => $method === 'GET' ? 'rooms.view' : 'rooms.edit',
        'bookings' => match (true) {
            str_ends_with($path, '/continuation') => 'bookings.create',
            in_array($method, ['GET', 'POST'], true) && preg_match('#^/api/admin/bookings/[a-f0-9]{32}/identity/(front|back)$#D', $path) === 1 => 'bookings.identity',
            default => match ($method) {
                'GET' => 'bookings.view',
                'POST' => str_ends_with($path, '/stay') ? 'accounts'
                    : (str_ends_with($path, '/payment') ? 'bookings.payment' : 'bookings.create'),
                'PATCH' => ($body['status'] ?? '') === 'CHECKED_OUT' ? 'availability.checkout' : 'bookings.update',
                default => 'accounts',
            },
        },
        'rooms' => match (true) {
            $method === 'GET' => 'rooms.view',
            (bool)preg_match('~/images(?:/[^/]+)?$~', $path) => 'rooms.images',
            str_ends_with($path, '/visibility') => 'rooms.visibility',
            $method === 'POST' => 'rooms.create',
            $method === 'PATCH' => 'rooms.edit',
            $method === 'DELETE' => 'rooms.delete',
            default => 'accounts',
        },
        'manual-access' => str_ends_with($path, '/retry') ? 'door-codes.retry' : 'door-codes.create',
        'booking-access' => 'door-codes.retry',
        'door-codes' => match ($method) {
            'GET' => 'door-codes.view',
            'POST' => 'door-codes.create',
            'DELETE' => 'door-codes.delete',
            'PATCH' => count($body) === 1 && isset($body['status']) ? 'door-codes.toggle' : 'door-codes.edit',
            default => 'accounts',
        },
        default => 'accounts',
    };
}
