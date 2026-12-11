<?php

declare(strict_types=1);

require dirname(__DIR__) . '/src/booking.php';
require dirname(__DIR__) . '/src/accounts.php';

const LOGIN_LIFETIME = 3600;
session_save_path(sys_get_temp_dir());
session_start();

function db(): PDO
{
    static $pdo;
    if (!$pdo) {
        $pdo = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
        $pdo->exec('CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT, email TEXT UNIQUE, password_hash TEXT, is_active INTEGER, permissions TEXT, branch_id INTEGER NOT NULL DEFAULT 1, session_version INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP)');
    }
    return $pdo;
}

function config(string $key): string
{
    return $key === 'admin_email' ? 'root@example.test' : '';
}

function uuid(): string
{
    return bin2hex(random_bytes(16));
}

function require_admin(): void
{
    if (!is_admin()) throw new RuntimeException('Unauthenticated');
}

function is_admin(): bool
{
    return current_account() !== null;
}

function json_response(array $data, int $status): never
{
    throw new RuntimeException((string)$status);
}

function account_check(bool $condition, string $message): void
{
    if (!$condition) throw new RuntimeException($message);
}

$_SESSION = [];
account_check(!can_use('rooms'), 'Anonymous must be denied');
$_SESSION = ['admin_until' => time() + 3600];
account_check(can_use('accounts') && can_use('rooms') && can_use('door-codes'), 'Root must have all permissions');
account_check(can_use('people-counter') && can_use('people-counter.view'), 'Super Admin must retain camera access');
account_check(!array_key_exists('people-counter.view', account_permission_labels()), 'Camera access must not be assignable to staff');
save_account(['name' => 'Staff', 'email' => 'staff@example.test', 'password' => 'test-password-123', 'is_active' => 'on'], false);
$row = db()->query('SELECT * FROM accounts')->fetch();
account_check(password_verify('test-password-123', $row['password_hash']), 'Passwords must be hashed');
account_check((int)$row['branch_id'] === ACCOUNT_BOTH_BRANCHES, 'New staff default to both branches');
$id = $row['id'];
$_SESSION['account_id'] = $id;
$_SESSION['account_version'] = 1;
account_check(is_admin() && !can_use('rooms') && !can_use('accounts'), 'New staff must have no permissions');
account_check(account_home() === '/admin/no-access', 'Staff without grants must see no-access page');
try {
    save_account(['id' => $id, 'permissions' => ['rooms.view']], true);
    throw new LogicException('Staff escalated privileges');
} catch (RuntimeException $error) {
    account_check($error->getMessage() === '403', 'Staff cannot grant permissions');
}
unset($_SESSION['account_id'], $_SESSION['account_version']);
save_account(['id' => $id, 'permissions' => ['rooms.view']], true);
$_SESSION['account_id'] = $id;
$_SESSION['account_version'] = 1;
account_check(can_use('rooms') && !can_use('bookings') && !can_use('door-codes'), 'Grants must be isolated by feature');
account_check(account_home() === '/admin#rooms', 'Landing page must match granted feature');
db()->exec("UPDATE accounts SET permissions = '[]'");
account_check(!can_use('rooms'), 'Revocation must apply to existing sessions');
db()->exec('UPDATE accounts SET is_active = 0');
account_check(!is_admin(), 'Disabled account session must be rejected');
db()->exec('UPDATE accounts SET is_active = 1, session_version = 2');
account_check(!is_admin(), 'Old password session must be rejected');
unset($_SESSION['account_id'], $_SESSION['account_version']);
foreach (['root@example.test', 'staff@example.test'] as $email) {
    try {
        save_account(['name' => 'Duplicate', 'email' => $email, 'password' => 'test-password-123'], false);
        throw new LogicException('Duplicate email accepted');
    } catch (BookingException $error) {
        account_check($error->httpStatus === 422, 'Duplicate and reserved emails must be rejected');
    }
}
$_SESSION['admin_until'] = time() - 1;
account_check(!can_use('accounts'), 'Expired root session must be denied');
$_SESSION = ['admin_until' => time() + 3600];
require dirname(__DIR__) . '/src/account-view.php';
require dirname(__DIR__) . '/src/admin-layout.php';
function e(mixed $value): string
{
    return htmlspecialchars((string)$value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
function asset_url(string $path): string
{
    return $path;
}

function csrf_token(): string
{
    return 'test-csrf';
}
ob_start();
render_accounts(true, '');
$html = ob_get_clean();
account_check(str_contains($html, 'name="permissions[]"') && str_contains($html, 'name="csrf"'), 'Permission forms must render grants and CSRF tokens');
ob_start();
render_admin_navigation('/admin/accounts');
$html = ob_get_clean();
account_check(str_contains($html, 'href="/admin/permissions"'), 'Root must see account navigation');
$_SESSION['account_id'] = $id;
$_SESSION['account_version'] = 2;
db()->exec("UPDATE accounts SET permissions = '[\"rooms\"]'");
ob_start();
render_admin_navigation('/admin');
$html = ob_get_clean();
account_check(str_contains($html, 'data-admin-tab="rooms"') && !str_contains($html, 'data-admin-tab="bookings"') && !str_contains($html, 'href="/admin/permissions"'), 'Navigation must hide all ungranted features');
// Legacy grants expand without losing existing access.
account_check(can_use('rooms.edit') && can_use('rooms.delete'), 'Legacy room grant must preserve existing access');
unset($_SESSION['account_id'], $_SESSION['account_version']);
save_account(['id' => $id, 'permissions' => ['rooms.images']], true);
$_SESSION['account_id'] = $id;
$_SESSION['account_version'] = 2;
account_check(can_use('rooms') && can_use('rooms.images') && !can_use('rooms.edit') && !can_use('rooms.delete'), 'Image grant must add view without granting room mutations');
foreach ([
    ['/api/admin/rooms', 'GET', [], 'rooms.view'],
    ['/api/admin/rooms', 'POST', [], 'rooms.create'],
    ['/api/admin/rooms/r', 'PATCH', [], 'rooms.edit'],
    ['/api/admin/rooms/r', 'DELETE', [], 'rooms.delete'],
    ['/api/admin/rooms/r/images/i', 'DELETE', [], 'rooms.images'],
    ['/api/admin/rooms/r/visibility', 'PATCH', [], 'rooms.visibility'],
    ['/api/admin/bookings', 'GET', [], 'bookings.view'],
    ['/api/admin/bookings', 'POST', [], 'bookings.create'],
    ['/api/admin/bookings', 'PATCH', [], 'bookings.update'],
    ['/api/admin/bookings/b/payment', 'POST', [], 'bookings.payment'],
    ['/api/admin/bookings/b/stay', 'POST', [], 'accounts'],
    ['/api/admin/booking-rooms', 'GET', [], 'bookings.create'],
    ['/api/admin/door-codes/d', 'PATCH', ['status' => 'ACTIVE'], 'door-codes.toggle'],
    ['/api/admin/door-codes/d', 'PATCH', ['status' => 'ACTIVE', 'code' => '123456'], 'door-codes.edit'],
    ['/api/admin/door-codes/d', 'DELETE', [], 'door-codes.delete'],
    ['/api/admin/manual-access', 'POST', [], 'door-codes.create'],
    ['/api/admin/manual-access/a/retry', 'POST', [], 'door-codes.retry'],
    ['/api/admin/booking-access/b/retry', 'POST', [], 'door-codes.retry'],
    ['/api/admin/booking-access/b/regenerate', 'POST', [], 'door-codes.retry'],
    ['/api/admin/expenses', 'GET', [], 'expenses.view'],
    ['/api/admin/expenses', 'POST', [], 'expenses.create'],
    ['/api/admin/unknown', 'POST', [], 'accounts'],
] as [$path, $method, $body, $expected]) {
    account_check(admin_api_permission($path, $method, $body) === $expected, 'Wrong permission for ' . $method . ' ' . $path);
    if (!in_array($expected, ['rooms.images', 'rooms.view'], true)) {
        try {
            require_permission($expected);
            throw new LogicException('Image-only account performed ' . $expected);
        } catch (RuntimeException $error) {
            account_check($error->getMessage() === '403' || $expected === 'rooms.view', 'Unexpected authorization failure');
        }
    }
}
unset($_SESSION['account_id'], $_SESSION['account_version']);
save_account(['id' => $id, 'permissions' => ['rooms.view', 'bookings.view', 'door-codes.view', 'availability.view', 'sales.view', 'products.view', 'inventory.view', 'expenses.view']], true);
$_SESSION['account_id'] = $id;
$_SESSION['account_version'] = 2;
foreach (array_keys(account_permission_labels()) as $permission) {
    account_check(can_use($permission) === str_ends_with($permission, '.view'), 'View-only grants must deny mutation: ' . $permission);
}
unset($_SESSION['account_id'], $_SESSION['account_version']);
try {
    save_account(['id' => $id, 'permissions' => ['accounts']], true);
    throw new LogicException('Root management grant accepted');
} catch (BookingException $error) {
    account_check($error->httpStatus === 422, 'Root-only management must not be grantable');
}
unset($_SESSION['account_id'], $_SESSION['account_version']);
save_account(['id' => $id, 'permissions' => ['bookings.overview']], true);
$_SESSION['account_id'] = $id;
$_SESSION['account_version'] = 2;
account_check(can_use('bookings.overview') && can_use('bookings') && !can_use('bookings.view'), 'Overview-only grant must not expose booking list');
account_check(account_home() === '/admin/overview', 'Overview-only user must be able to open dashboard');
account_check(admin_api_permission('/api/admin/booking-overview', 'GET') === 'bookings.overview', 'Overview API must require its own permission');
try {
    require_permission(admin_api_permission('/api/admin/bookings', 'GET'));
    throw new LogicException('Overview-only user could read booking list');
} catch (RuntimeException $error) {
    account_check($error->getMessage() === '403', 'Booking list must deny overview-only user');
}
unset($_SESSION['account_id'], $_SESSION['account_version']);
save_account(['id' => $id, 'permissions' => ['bookings.view', 'bookings.identity']], true);
$_SESSION['account_id'] = $id;
$_SESSION['account_version'] = 2;
account_check(can_use('bookings.view') && !can_use('bookings.overview'), 'Booking list must not implicitly grant overview');
account_check(can_use('bookings.identity') && !can_use('bookings.identity.download'), 'Viewing identity images alone must not expose download controls');
account_check(!can_use('bookings.create') && !can_use('bookings.update') && !can_use('bookings.payment') && !can_share_booking_links(), 'Read-only booking access cannot create, update, collect or share');
account_check(in_array('bookings.identity', expanded_account_permissions(['bookings.identity.download']), true), 'Granting download also grants image viewing');
$now = strtotime('2026-10-23 12:00:00 UTC');
$row = ['status' => 'CONFIRMED', 'payment_status' => 'PAID', 'total_price' => 287000, 'is_test' => 0, 'check_in' => '2026-10-23 11:00:00', 'check_out' => '2026-10-23 13:00:00'];
$summary = booking_overview([$row, array_replace($row, ['is_test' => 1]), array_replace($row, ['status' => 'CANCELLED', 'total_price' => 100000])], $now);
account_check($summary === ['paid' => 287000, 'confirmed' => 0, 'staying' => 2, 'reconcile' => 1], 'Overview must retain lifecycle counts and exclude cancelled and test payments');
account_check(array_keys(booking_overview([])) === ['paid', 'confirmed', 'staying', 'reconcile'], 'Overview must return aggregates only');
account_check(admin_api_permission('/api/admin/room-operations/holds', 'GET') === 'availability.hold', 'Hold list must require hold permission, independently of calendar view permission');

account_check(admin_api_permission('/api/admin/sales', 'GET') === 'sales.view', 'History must require view permission');
account_check(admin_api_permission('/api/admin/sales', 'POST') === 'sales.create', 'Creating sale must require create permission');
account_check(admin_api_permission('/api/admin/products', 'PATCH') === 'products.edit', 'Editing product must require edit permission');
account_check(admin_api_permission('/api/admin/products', 'POST') === 'products.create', 'Creating product must require create permission');
account_check(admin_api_permission('/api/admin/inventory', 'GET') === 'inventory.view', 'Stock viewing needs inventory view grant');
account_check(admin_api_permission('/api/admin/inventory', 'POST') === 'inventory.receive', 'Receiving stock needs receive grant');
account_check(admin_api_permission('/api/admin/sales/a/cancel', 'POST') === 'sales.cancel', 'Cancellation requires separate permission');
account_check(admin_api_permission('/api/admin/sales/a/complete', 'POST') === 'sales.complete', 'Manual completion requires separate permission');
account_check(admin_api_permission('/api/admin/bookings/a/continuation', 'GET') === 'bookings.create', 'Continuation context requires booking creation permission');
account_check(!can_use('people-counter.view'), 'Booking-only staff must not gain camera reports');
unset($_SESSION['account_id'], $_SESSION['account_version']);
try {
    save_account(['id' => $id, 'permissions' => ['people-counter.view']], true);
    throw new LogicException('Camera permission must not be grantable to staff');
} catch (BookingException $error) {
    account_check($error->httpStatus === 422, 'Granting root-only camera access must return 422');
}
$legacy = db()->prepare('UPDATE accounts SET permissions = ? WHERE id = ?');
$legacy->execute([json_encode(['people-counter', 'people-counter.view', 'bookings.view']), $id]);
$_SESSION['account_id'] = $id;
$_SESSION['account_version'] = 2;
account_check(!can_use('people-counter') && !can_use('people-counter.view'), 'Legacy staff camera grants must no longer allow access');
account_check(can_use('bookings.view'), 'Restricting cameras must preserve unrelated staff permissions');
account_check(account_home() !== '/admin/people-counter', 'Staff landing page must not expose cameras');
foreach (['/api/admin/people-counter', '/api/admin/people-counter/preview'] as $path) {
    try {
        require_permission(admin_api_permission($path, 'GET'));
        throw new LogicException('Legacy staff account reached protected camera API');
    } catch (RuntimeException $error) {
        account_check($error->getMessage() === '403', 'Camera APIs must reject staff with 403');
    }
}
try {
    require_permission('people-counter.view');
    throw new LogicException('Legacy staff account reached protected camera page');
} catch (RuntimeException $error) {
    account_check($error->getMessage() === '403', 'Camera page must reject staff with 403');
}
unset($_SESSION['account_id'], $_SESSION['account_version']);
account_check(can_use('people-counter.view'), 'Super Admin must remain allowed after staff denial');

account_check(can_use('payroll'), 'Super Admin must access payroll.');
account_check(!array_key_exists('payroll', account_permissions()) && !array_key_exists('payroll.view', account_permission_labels()), 'Payroll must not be assignable to staff.');
foreach (['payroll', 'payroll.view'] as $permission) {
    try {
        save_account(['id' => $id, 'permissions' => [$permission]], true);
        throw new LogicException('Payroll access was granted to staff.');
    } catch (BookingException $error) {
        account_check($error->httpStatus === 422, 'Granting payroll permission must be rejected.');
    }
}
$legacy->execute([json_encode(['payroll', 'payroll.view', 'payroll.create', 'bookings.view']), $id]);
$_SESSION['account_id'] = $id;
$_SESSION['account_version'] = 2;
foreach (['payroll', 'payroll.view', 'payroll.create'] as $permission) {
    account_check(!can_use($permission), 'Staff must be denied payroll even with stored permissions.');
}
foreach (['GET', 'POST', 'PATCH', 'DELETE'] as $method) {
    try {
        require_permission(admin_api_permission('/api/admin/payroll', $method));
        throw new LogicException('Staff accessed payroll API.');
    } catch (RuntimeException $error) {
        account_check($error->getMessage() === '403', 'All payroll API methods must reject staff.');
    }
}
ob_start();
render_admin_navigation('/admin/overview');
$staffNavigation = ob_get_clean();
account_check(!str_contains($staffNavigation, 'href="/admin/personnel"') && !str_contains($staffNavigation, 'href="/admin/payroll"'), 'Staff navigation must hide the module.');
account_check(can_use('bookings.view'), 'Staff booking permissions must remain unchanged.');
unset($_SESSION['account_id'], $_SESSION['account_version']);
ob_start();
render_admin_navigation('/admin/payroll');
$rootNavigation = ob_get_clean();
account_check(str_contains($rootNavigation, 'href="/admin/personnel"') && str_contains($rootNavigation, 'href="/admin/payroll"'), 'Super Admin navigation must show the module.');

$previousBranch = getenv('MO_BRANCH');
try {
    foreach ([0, 4, 'all', '', true, [1, 2]] as $invalidBranch) {
        try {
            validate_account_branch($invalidBranch);
            throw new LogicException('Invalid branch accepted');
        } catch (BookingException $error) {
            account_check($error->httpStatus === 422, 'Invalid assignment must return 422');
        }
    }
    save_account(['name' => 'Staff 2', 'email' => 'staff2@example.test', 'password' => 'test-password-123', 'is_active' => 'on', 'branch_id' => '2'], false);
    $staffTwo = db()->query("SELECT * FROM accounts WHERE email='staff2@example.test'")->fetch();
    save_account(['id' => $staffTwo['id'], 'permissions' => ['rooms.view']], true);
    account_check((int)db()->query("SELECT branch_id FROM accounts WHERE email='staff2@example.test'")->fetchColumn() === 2, 'Permission save must preserve branch assignment');
    $_SESSION['account_id'] = $staffTwo['id'];
    $_SESSION['account_version'] = 1;
    putenv('MO_BRANCH=1');
    account_check(!account_branch_allowed() && !can_use('rooms.view'), 'Branch 2 staff must be denied branch 1');
    account_check(account_admin_url(account_home()) === '/chi-nhanh/2/admin#rooms', 'Wrong-branch login must land in assigned branch with granted feature');
    putenv('MO_BRANCH=2');
    account_check(account_branch_allowed() && can_use('rooms.view') && !can_use('accounts'), 'Staff must retain only granted operations in assigned branch');
    ob_start();
    render_admin_navigation('/admin');
    $navigation = ob_get_clean();
    account_check(!str_contains($navigation, 'href="/admin"') && preg_match_all('/\bdata-branch-switch(?=\s|=|>)/', $navigation) === 1, 'Staff selector must only offer assigned branch');
    unset($_SESSION['account_id'], $_SESSION['account_version']);
    account_check(account_branch_allowed(null, 1) && account_branch_allowed(null, 2), 'Super Admin must access both branches');
    save_account(['id' => $staffTwo['id'], 'name' => 'Staff 2', 'email' => 'staff2@example.test', 'is_active' => 'on', 'branch_id' => 1], false);
    $_SESSION['account_id'] = $staffTwo['id'];
    $_SESSION['account_version'] = 1;
    account_check(current_account() === null, 'Changing branch must invalidate existing sessions');
    $_SESSION['account_version'] = 2;
    account_check(!account_branch_allowed() && !can_use('rooms.view'), 'Reassigned staff must lose old branch');
    account_check(account_admin_url(account_home()) === '/chi-nhanh/1/admin#rooms', 'Branch 1 landing must stay explicit when current page is branch 2');
    putenv('MO_BRANCH=1');
    account_check(account_branch_allowed() && can_use('rooms.view'), 'Reassigned staff must gain only the assigned branch');
    unset($_SESSION['account_id'], $_SESSION['account_version']);
    save_account(['id' => $staffTwo['id'], 'name' => 'Staff 2', 'email' => 'staff2@example.test', 'is_active' => 'on', 'branch_id' => '3'], false);
    account_check(account_login('staff2@example.test', 'test-password-123'), 'A staff account assigned both branches can sign in');
    account_check(account_branch_allowed(null, 1) && account_branch_allowed(null, 2) && !account_branch_allowed(null, 3), 'Both permits only actual branches');
    putenv('MO_BRANCH=2');
    account_check(account_admin_url(account_home()) === '/chi-nhanh/2/admin#rooms', 'Staff assigned both branches can land on the requested branch');
    account_check(can_use('rooms.view') && !can_use('rooms.edit') && !can_use('accounts'), 'Both branches retain the same functional permissions');
    ob_start();
    render_admin_navigation('/admin');
    $navigation = ob_get_clean();
    account_check(preg_match_all('/\bdata-branch-switch(?=\s|=|>)/', $navigation) === 2, 'Staff assigned both branches see both switcher options');
    account_check(!str_contains($navigation, 'href="/admin/branches"'), 'Branch management remains restricted to Super Admin');
} finally {
    putenv($previousBranch === false ? 'MO_BRANCH' : 'MO_BRANCH=' . $previousBranch);
}

session_destroy();
echo "Account authorization, branch assignment, scope and session invalidation tests: OK\n";
