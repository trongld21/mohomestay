<?php

declare(strict_types=1);

require_once __DIR__ . '/branch-profiles.php';

// Branch selection belongs to the URL, never to a mutable session/cookie. Two
// open tabs can therefore work on different branches without moving a write.
function branch_id(): int
{
    if (PHP_SAPI === 'cli') {
        $value = getenv('MO_BRANCH');
        if ($value !== false && !in_array($value, ['1', '2'], true)) {
            throw new InvalidArgumentException('MO_BRANCH phải là 1 hoặc 2.');
        }
        return $value === '2' ? 2 : 1;
    }
    $path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    return preg_match('#^/chi-nhanh/2(?:/|$)#', $path) ? 2 : 1;
}

function branch_path(?string $path = null): string
{
    $path ??= parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    return preg_replace('#^/chi-nhanh/[12](?=/|$)#', '', $path) ?: '/';
}

function branch_url(string $url, ?int $branch = null): string
{
    $branch ??= branch_id();
    if (!str_starts_with($url, '/') || str_starts_with($url, '//')
        || preg_match('#^/(?:chi-nhanh/|assets/|images/|uploads/|__dev/)#', $url)) {
        return $url;
    }
    return ($branch === 2 ? '/chi-nhanh/2' : '') . $url;
}

function branch_label(?int $id = null): string
{
    return (string)branch_profile($id)['name'];
}

// The existing tables remain untouched as branch 1. Branch 2 has its own
// physical tables, foreign keys and migration ledger in the same hosting DB.
// Login accounts and branch profiles are shared. Derive the registry from the schema
// files so a newly introduced module cannot silently share its business tables.
function branch_identifiers(): array
{
    static $identifiers;
    if ($identifiers !== null) {
        return $identifiers;
    }
    $identifiers = [];
    foreach (glob(__DIR__ . '/../database/migrations/*.sql') ?: [] as $file) {
        $sql = (string)file_get_contents($file);
        preg_match_all('/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([a-z_][a-z0-9_]*)/i', $sql, $tables);
        preg_match_all('/\bCONSTRAINT\s+`?([a-z_][a-z0-9_]*)/i', $sql, $constraints);
        foreach (array_merge($tables[1], $constraints[1]) as $name) {
            if (!in_array($name, ['accounts', 'branches'], true)) {
                $identifiers[strtolower($name)] = 'b2_' . strtolower($name);
            }
        }
    }
    return $identifiers;
}

function branch_tables(): array
{
    $tables = [];
    foreach (glob(__DIR__ . '/../database/migrations/*.sql') ?: [] as $file) {
        preg_match_all('/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([a-z_][a-z0-9_]*)/i', (string)file_get_contents($file), $matches);
        foreach ($matches[1] as $name) {
            if (!in_array($name, ['accounts', 'branches'], true)) {
                $tables[$name] = 'b2_' . $name;
            }
        }
    }
    return $tables;
}

function branch_sql(string $sql, bool $migration = false): string
{
    $identifiers = branch_identifiers();
    // Tokenize quoted values, identifiers and comments separately. Never replace
    // a guest value, JSON payload, result alias or a parameter's bound value.
    $pattern = '~\x27(?:\\\\.|\x27\x27|[^\x27\\\\])*\x27|"(?:\\\\.|""|[^"\\\\])*"|`(?:``|[^`])*`|/\*[\s\S]*?\*/|--[^\r\n]*|\#[^\r\n]*|[a-zA-Z_][a-zA-Z0-9_]*|[^\s]~';
    $tableExpected = false;
    $constraintExpected = false;
    $metadataIdentifierExpected = false;
    return preg_replace_callback($pattern, static function (array $match) use ($identifiers, $migration, &$tableExpected, &$constraintExpected, &$metadataIdentifierExpected): string {
        $token = $match[0];
        if (str_starts_with($token, '/*') || str_starts_with($token, '--') || str_starts_with($token, '#')) {
            return $token;
        }
        if ($token[0] === "'" || $token[0] === '"') {
            if (!$migration) {
                $tableExpected = false;
                return $token;
            }
            // Migrations also contain information_schema comparisons and SQL in
            // PREPARE strings. These are trusted schema source, not user values.
            $value = substr($token, 1, -1);
            $isMetadataIdentifier = $metadataIdentifierExpected;
            $metadataIdentifierExpected = false;
            if ($isMetadataIdentifier && isset($identifiers[strtolower($value)])) {
                return $token[0] . $identifiers[strtolower($value)] . $token[0];
            }
            if (preg_match('/^\s*(?:ALTER|CREATE|DROP|SELECT|UPDATE|INSERT|DELETE|REPLACE|SET|TRUNCATE)\s/i', $value)) {
                return $token[0] . branch_sql($value, true) . $token[0];
            }
            return $token;
        }
        $name = strtolower(trim($token, '`'));
        if ($token !== '=') {
            $metadataIdentifierExpected = $migration && in_array(strtoupper($name), ['TABLE_NAME', 'CONSTRAINT_NAME', 'INDEX_NAME', 'REFERENCED_TABLE_NAME'], true);
        }
        $replacement = $token;
        if (isset($identifiers[$name]) && ($migration || $tableExpected)) {
            $replacement = $token[0] === '`' ? '`' . $identifiers[$name] . '`' : $identifiers[$name];
        } elseif ($migration && $constraintExpected && preg_match('/^[a-z_][a-z0-9_]*$/', $name) && !str_starts_with($name, 'b2_')) {
            // SHOW CREATE also names formerly anonymous foreign keys.
            $replacement = $token[0] === '`' ? '`b2_' . $name . '`' : 'b2_' . $name;
        }
        $constraintExpected = $migration && strtoupper($name) === 'CONSTRAINT';
        if (in_array(strtoupper($name), ['FROM', 'JOIN', 'UPDATE', 'INTO', 'TABLE', 'REFERENCES', 'LIKE'], true)) {
            $tableExpected = true;
        } elseif (!($tableExpected && in_array(strtoupper($name), ['IF', 'NOT', 'EXISTS'], true))) {
            $tableExpected = false;
        }
        return $replacement;
    }, $sql) ?? throw new RuntimeException('Cannot route branch SQL.');
}

final class BranchPDO extends PDO
{
    public function prepare(string $query, array $options = []): PDOStatement|false
    {
        return parent::prepare(branch_sql($query), $options);
    }

    public function query(string $query, ?int $fetchMode = null, mixed ...$fetchModeArgs): PDOStatement|false
    {
        return $fetchMode === null
            ? parent::query(branch_sql($query))
            : parent::query(branch_sql($query), $fetchMode, ...$fetchModeArgs);
    }

    public function exec(string $statement): int|false
    {
        return parent::exec(branch_sql($statement));
    }

    public function execMigration(string $statement): int|false
    {
        return parent::exec(branch_sql($statement, true));
    }
}

function branch_html(string $html): string
{
    foreach (headers_list() as $header) {
        if (stripos($header, 'Content-Type:') === 0 && stripos($header, 'text/html') === false) {
            return $html;
        }
    }
    if (branch_id() !== 2) {
        return $html;
    }
    return preg_replace_callback('~<(?:a|form)\b[^>]*>~i', static function (array $tag): string {
        if (str_contains($tag[0], 'data-branch-switch')) {
            return $tag[0];
        }
        return preg_replace_callback('~\b(href|action)=("|\x27)(/[^"\x27]*)\2~i',
            static fn(array $attribute): string => $attribute[1] . '=' . $attribute[2] . branch_url($attribute[3]) . $attribute[2], $tag[0]);
    }, $html) ?? $html;
}

function render_branch_selector(bool $admin = false): void
{
    $home = !$admin && branch_path() === '/';
    $destination = $admin ? '/admin' : ($home ? '/' : '/rooms');
    $selectorClass = $home
        ? 'flex flex-col gap-4 rounded-2xl border border-[#ded8d0] bg-[#f6f3ee] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5'
        : 'branch-selector';
    $branches = [1, 2];
    if ($admin) {
        $account = current_account();
        if ($account !== null && empty($account['root'])) {
            $branches = [(int)$account['branch_id']];
        }
    }
    ?>
    <nav class="<?= $selectorClass ?>" aria-label="Chọn chi nhánh">
        <?php if ($home): ?>
            <div class="flex items-center gap-2.5">
                <span class="grid size-12.5 shrink-0 place-items-center rounded-full bg-[#ebe3d7] text-[#79543e]">
                    <svg aria-hidden="true" class="size-5" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M21 10c0 6-9 12-9 12S3 16 3 10a9 9 0 1 1 18 0Z"/>
                        <circle cx="12" cy="10" r="3"/>
                    </svg>
                </span>
                <div>
                    <span class="block text-xl leading-7 font-medium text-[#3e2d22]">Chọn chi nhánh</span>
                    <span class="block text-sm leading-5 text-[#7d6654]">Tìm không gian dành cho bạn</span>
                </div>
            </div>
        <?php else: ?>
            <span class="w-full font-semibold sm:w-auto">Chi nhánh</span>
        <?php endif ?>
        <div class="<?= $home ? 'flex flex-wrap items-stretch gap-1 rounded-full bg-[#ebe5dc] p-1.25' : 'contents' ?>">
            <?php foreach ($branches as $branch): ?>
                <?php
                $active = branch_id() === $branch;
                $url = branch_url($destination, $branch);
                $linkClass = $home ? 'home-branch-link' : 'branch-link';
                ?>
                <?php if (!$admin && $branch === 2 && !$active): ?>
                    <button type="button" class="<?= $linkClass ?>"
                        data-branch-rooms="<?= e(branch_url('/api/rooms', $branch)) ?>"
                        data-branch-destination="<?= e($url) ?>"><?= e(branch_label($branch)) ?></button>
                <?php else: ?>
                    <a data-branch-switch href="<?= e($url) ?>" class="<?= $linkClass ?>"
                        <?= $active ? 'aria-current="true"' : '' ?>><?php if ($home && $active): ?>
                        <svg aria-hidden="true" class="size-4 shrink-0" viewBox="0 0 24 24" fill="none"
                            stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <path d="m5 12 4 4L19 6"/>
                        </svg>
                        <?php endif ?><?= e(branch_label($branch)) ?></a>
                <?php endif ?>
            <?php endforeach ?>
        </div>
    </nav>
    <?php
}

function render_branch_empty(): void
{
    ?>
    <section class="branch-empty mx-auto my-10 max-w-2xl rounded-2xl border border-[#e3d5c5] bg-[#fffaf2] p-6 text-[#49382c] sm:p-10">
        <p class="text-sm font-semibold text-[#79543e]">Mơ Home · <?= e(branch_label()) ?></p>
        <h1>Chưa có phòng để đặt</h1>
        <p class="mt-4 leading-7">Chi nhánh đang được chuẩn bị. Mơ sẽ cập nhật phòng và bảng giá tại đây khi sẵn sàng đón bạn.</p>
        <a data-branch-switch href="/rooms" class="mt-6 inline-flex min-h-11 items-center rounded-lg bg-[#79543e] px-5 py-3 font-medium text-white! hover:bg-[#65432e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#79543e]">Xem phòng chi nhánh 1</a>
    </section>
    <?php
}
