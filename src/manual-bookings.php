<?php

declare(strict_types=1);

require_once __DIR__ . '/branches.php';

require_once __DIR__ . '/promotions.php';
require_once __DIR__ . '/promotion-booking.php';

function quote_manual_booking(array $room, array $input, bool $allowAnyDate = false): array
{
    $source = (string)($input['bookingSource'] ?? 'PHONE');
    $paymentStatus = (string)($input['paymentStatus'] ?? 'UNPAID');
    $paymentMethod = (string)($input['paymentMethod'] ?? 'cash');
    $requestId = (string)($input['requestId'] ?? '');
    if (!in_array($source, ['PHONE', 'ZALO'], true)) {
        throw new BookingException('Chọn nguồn đặt phòng qua Điện thoại hoặc Zalo.', 422);
    }
    if (!in_array($paymentStatus, ['UNPAID', 'PAID'], true)
        || !in_array($paymentMethod, ['cash', 'bank_transfer'], true)) {
        throw new BookingException('Thông tin thanh toán không hợp lệ.', 422);
    }
    if (!preg_match('/^[a-f0-9]{32}$/', $requestId)) {
        throw new BookingException('Mã yêu cầu tạo đơn không hợp lệ. Vui lòng mở lại form.', 422);
    }
    $mode = (string)($input['timingMode'] ?? 'PACKAGE');
    if (!in_array($mode, ['PACKAGE', 'CUSTOM'], true)) {
        throw new BookingException('Chọn cách đặt theo gói hoặc thời gian tùy chọn.', 422);
    }
    $quote = $mode === 'CUSTOM'
        ? quote_manual_custom_booking($room, $input, null, $allowAnyDate)
        : quote_booking_for_room($room, $input, true, $allowAnyDate);
    if (array_key_exists('agreedPrice', $input)) {
        $price = filter_var($input['agreedPrice'], FILTER_VALIDATE_INT);
        if ((!is_int($input['agreedPrice']) && !is_string($input['agreedPrice']))
            || $price === false || $price < 0 || $price > 1000000000) {
            throw new BookingException('Giá chốt phải là số nguyên từ 0 đến 1.000.000.000đ.', 422);
        }
        $quote['total'] = (int)$price;
    }
    $guestCheckout = $input['guestCheckout'] ?? false;
    if (!is_bool($guestCheckout)) {
        throw new BookingException('Lựa chọn tạo mã cổng và QR không hợp lệ.', 422);
    }
    if ($guestCheckout && $paymentStatus !== 'PAID' && $quote['total'] < 1) {
        throw new BookingException('Đơn tạo QR phải có giá lớn hơn 0đ.', 422);
    }
    return $quote + compact('source', 'paymentStatus', 'paymentMethod', 'requestId', 'guestCheckout');
}

function quote_manual_custom_booking(array $room, array $input, ?DateTimeImmutable $now = null, bool $allowAnyDate = false): array
{
    assert_room_bookable($room);
    $zone = new DateTimeZone('Asia/Ho_Chi_Minh');
    $now ??= new DateTimeImmutable('now', $zone);
    $parse = static function (string $value) use ($zone): DateTimeImmutable {
        $date = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i', $value, $zone);
        if (!$date || $date->format('Y-m-d\TH:i') !== $value) {
            throw new BookingException('Ngày giờ nhận hoặc trả phòng không hợp lệ.', 422);
        }
        return $date;
    };
    $startNow = in_array($input['startNow'] ?? false, [true, '1', 'on'], true);
    $start = $startNow ? $now : $parse((string)($input['date'] ?? '') . 'T' . (string)($input['time'] ?? ''));
    if (!$allowAnyDate && !$startNow && $start < $now) {
        if ($start->format('Y-m-d H:i') !== $now->format('Y-m-d H:i')) {
            throw new BookingException('Giờ nhận phòng đã qua. Chọn Nhận phòng ngay hoặc một giờ khác.', 422);
        }
        $start = $now;
    }
    $end = $parse((string)($input['endDate'] ?? '') . 'T' . (string)($input['endTime'] ?? ''));
    if ($end <= $start) throw new BookingException('Giờ trả phòng phải sau giờ nhận phòng.', 422);
    if (!$allowAnyDate && $start > $now->modify('+366 days')) throw new BookingException('Chỉ nhận đặt phòng trong vòng 12 tháng.', 422);
    if (!array_key_exists('agreedPrice', $input)) {
        throw new BookingException('Nhập giá chốt với khách cho khung giờ tùy chọn.', 422);
    }
    return [
        'room' => $room,
        'start' => $start,
        'end' => $end,
        'stayPackage' => 'CUSTOM',
        'packageId' => null,
        'packageName' => 'Thời gian tùy chọn',
        'packageMode' => 'DURATION',
        'packageDuration' => (int)ceil(($end->getTimestamp() - $start->getTimestamp()) / 60),
        'packageCheckIn' => null,
        'packageCheckOut' => null,
        'packagePrice' => null,
        'total' => 0,
    ] + booking_guest_details($room, $input, true);
}

function create_manual_booking(PDO $pdo, array $input, bool $test = false, array $identity = []): array
{
    $requestId = (string)($input['requestId'] ?? '');
    if (!preg_match('/^[a-f0-9]{32}$/', $requestId)) {
        throw new BookingException('Mã yêu cầu tạo đơn không hợp lệ.', 422);
    }
    $pdo->beginTransaction();
    try {
        // All booking writers lock the room before checking overlaps.
        $lock = $pdo->prepare('SELECT id FROM rooms WHERE id=?' . room_operation_lock_suffix($pdo));
        $lock->execute([(string)($input['roomId'] ?? '')]);
        if (!$lock->fetchColumn()) {
            throw new BookingException('Không tìm thấy phòng.', 404);
        }
        $existing = $pdo->prepare('SELECT * FROM bookings WHERE manual_request_id=?');
        $existing->execute([$requestId]);
        if ($booking = $existing->fetch()) {
            $pdo->commit();
            return $booking;
        }
        $continuation = null;
        if (!empty($input['continuedFromBookingId'])) {
            if ($test) throw new BookingException('Đơn thử không được nối gói lưu trú thật.', 422);
            [$continuation, $input] = prepare_booking_continuation($pdo, $input);
        }
        $room = (new RoomRepository($pdo))->findById((string)$input['roomId']);
        // Trusted account state only; request fields must never grant the override.
        $allowAnyDate = !$test && (bool)(current_account()['root'] ?? false);
        $quote = quote_manual_booking($room, $input, $allowAnyDate || $continuation !== null);
        $quote = promotion_apply_quote(
            $pdo, $quote, array_key_exists('agreedPrice', $input) ? (int)$input['agreedPrice'] : null,
            $continuation !== null
        );
        if ($continuation !== null) {
            validate_booking_continuation($continuation, $quote);
            $expectedPrice = $input['expectedPrice'] ?? null;
            if ($expectedPrice !== null && ((!is_int($expectedPrice) && !is_string($expectedPrice))
                || (string)$expectedPrice !== (string)$quote['total'])) {
                throw new BookingException('Giá gói đã thay đổi. Đóng và mở lại biểu mẫu để xem giá mới.', 409);
            }
        }
        $start = mysql_datetime($quote['start']);
        $end = mysql_datetime($quote['end']);
        assert_room_inventory($pdo, $room['id'], $start, $end, $continuation['id'] ?? null);
        $blocked = $pdo->prepare('SELECT id FROM room_availability WHERE room_id=? AND available=0 AND `date` BETWEEN ? AND ? LIMIT 1');
        $blocked->execute([$room['id'], $quote['start']->format('Y-m-d'), $quote['end']->modify('-1 second')->format('Y-m-d')]);
        if ($blocked->fetch()) {
            throw new BookingException('Phòng tạm khóa trong khoảng thời gian này.', 409);
        }
        $values = [
            'id' => uuid(),
            'booking_code' => 'MO-' . strtoupper(bin2hex(random_bytes(5))),
            'room_id' => $room['id'],
            'check_in' => $start,
            'check_out' => $end,
            'stay_package' => $quote['stayPackage'] ?? $quote['packageId'],
            'package_id' => $quote['packageId'],
            'package_name_snapshot' => $quote['packageName'],
            'package_mode_snapshot' => $quote['packageMode'],
            'package_duration_snapshot' => $quote['packageDuration'],
            'package_check_in_snapshot' => $quote['packageCheckIn'],
            'package_check_out_snapshot' => $quote['packageCheckOut'],
            'package_price_snapshot' => $quote['packagePrice'],
            'access_token' => bin2hex(random_bytes(32)),
            'total_price' => $quote['total'],
            'number_of_guests' => $quote['guests'],
            'guest_name' => $quote['name'],
            'guest_email' => $quote['email'],
            'guest_phone' => $quote['phone'],
            'guest_note' => $quote['note'],
            'booking_source' => $quote['source'],
            'manual_request_id' => $quote['requestId'],
            'status' => 'CONFIRMED',
            'payment_status' => $quote['paymentStatus'],
            'payment_method' => $quote['paymentMethod'],
        ];
        if ($continuation !== null) {
            $values['continued_from_booking_id'] = $continuation['id'];
        }
        if (($quote['extraHours'] ?? 0) > 0) {
            $values['extra_hours'] = $quote['extraHours'];
            $values['extra_hours_amount'] = $quote['extraHoursAmount'];
        }
        if (!$test && $quote['guestCheckout'] && $quote['paymentStatus'] !== 'PAID') {
            if ($quote['total'] < 1) {
                throw new BookingException('Đơn tạo QR phải có giá lớn hơn 0đ.', 422);
            }
            if (!payment_enabled()) {
                throw new BookingException('Thanh toán trực tuyến chưa được cấu hình.', 422);
            }
            $values['status'] = 'PENDING';
            $values['payment_status'] = 'PENDING';
            $values['payment_method'] = 'payos';
            $values['order_code'] = (int)(floor(microtime(true) * 1000) * 1000 + random_int(0, 999));
            $holdDeadline = time() + 900;
            if ($continuation !== null) {
                $holdDeadline = min($holdDeadline, $quote['end']->getTimestamp());
                if ($holdDeadline <= time()) {
                    throw new BookingException('Gói ở tiếp đã qua giờ trả phòng, không thể tạo QR.', 409);
                }
            }
            $values['hold_expires_at'] = gmdate('Y-m-d H:i:s', $holdDeadline);
        }
        if ($test) {
            $values['is_test'] = 1;
            $values['status'] = 'PENDING';
            $values['payment_status'] = 'PENDING';
            $values['payment_method'] = 'mock';
            $values['order_code'] = (int)(floor(microtime(true) * 1000) * 1000 + random_int(0, 999));
            $values['hold_expires_at'] = gmdate('Y-m-d H:i:s', time() + 900);
        }
        $columns = implode(',', array_keys($values));
        $marks = implode(',', array_fill(0, count($values), '?'));
        $pdo->prepare('INSERT INTO bookings (' . $columns . ') VALUES (' . $marks . ')')->execute(array_values($values));
        if (isset($quote['package'])) {
            promotion_snapshot($pdo, $values['id'], $quote['package']);
        }
        if ($continuation !== null) {
            $original = booking_continuation_identity($pdo, $continuation);
            if (array_diff($original['missing'], array_keys($identity))) {
                throw new BookingException('Vui lòng tải đủ các mặt CCCD còn thiếu của đơn gốc.', 422);
            }
            if (array_diff(array_keys($identity), $original['missing'])) {
                throw new BookingException('Thông tin CCCD của đơn gốc đã thay đổi. Mở lại biểu mẫu để kiểm tra.', 409);
            }
            save_booking_identity($pdo, $original['id'], $identity, false);
            if ($values['status'] === 'CONFIRMED') link_confirmed_booking_continuation($pdo, $values);
        } elseif ($identity !== []) {
            save_booking_identity($pdo, $values['id'], $identity, false);
        }
        if (!$test && $quote['paymentStatus'] === 'PAID') {
            record_manual_payment($pdo, $values['id'], $quote['total'], $quote['paymentMethod']);
        }
        if (!$test && $values['status'] === 'CONFIRMED') queue_staff_notification($pdo, $values, 'BOOKED');
        $pdo->commit();
        return $values;
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        // A request repeated after a network error must never create a second order.
        if ($error instanceof PDOException && (string)$error->getCode() === '23000') {
            $existing = $pdo->prepare('SELECT * FROM bookings WHERE manual_request_id=?');
            $existing->execute([$requestId]);
            if ($booking = $existing->fetch()) {
                return $booking;
            }
        }
        throw $error;
    }
}

function record_manual_payment(PDO $pdo, string $bookingId, int $amount, string $method): void
{
    $pdo->prepare("INSERT INTO payments (id,booking_id,amount,payment_method,status,paid_at) VALUES (?,?,?,?,'PAID',UTC_TIMESTAMP())")
        ->execute([uuid(), $bookingId, $amount, $method]);
}

function confirm_manual_payment(PDO $pdo, string $bookingId, string $method): void
{
    if (!in_array($method, ['cash', 'bank_transfer'], true)) {
        throw new BookingException('Phương thức thanh toán không hợp lệ.', 422);
    }
    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare('SELECT * FROM bookings WHERE id=? FOR UPDATE');
        $stmt->execute([$bookingId]);
        $booking = $stmt->fetch();
        if (!$booking || !in_array($booking['booking_source'], ['PHONE', 'ZALO'], true)) {
            throw new BookingException('Không tìm thấy đơn thủ công.', 404);
        }
        if (!in_array($booking['status'], ['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'], true)) {
            throw new BookingException('Không thể thu tiền cho đơn đã hủy.', 409);
        }
        if ($booking['payment_status'] !== 'PAID') {
            if ($booking['payment_status'] !== 'UNPAID') {
                throw new BookingException('Trạng thái thanh toán cần được đối soát.', 409);
            }
            record_manual_payment($pdo, $bookingId, (int)$booking['total_price'], $method);
            $pdo->prepare("UPDATE bookings SET payment_status='PAID',payment_method=? WHERE id=?")->execute([$method, $bookingId]);
        }
        $pdo->commit();
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $error;
    }
}

// Reuse the public checkout and access provisioning; never issue a PIN before payment.
function prepare_manual_guest_checkout(PDO $pdo, array $booking, ?callable $createPayment = null): string
{
    if ($booking['payment_status'] === 'PAID') {
        sync_booking_access((string)$booking['id']);
        dispatch_confirmation_email((string)$booking['id']);
    } elseif ($booking['status'] === 'PENDING' && $booking['payment_method'] === 'payos') {
        if (strtotime($booking['hold_expires_at'] . ' UTC') <= time()) {
            throw new BookingException('Đơn đã hết thời gian giữ phòng. Kiểm tra đơn trước khi tạo lại.', 409);
        }
        $find = $pdo->prepare('SELECT checkout_url FROM payments WHERE booking_id=?');
        $find->execute([$booking['id']]);
        if (!$find->fetchColumn()) {
            $createPayment ??= 'create_payment';
            $payment = $createPayment([
                'bookingCode' => $booking['booking_code'],
                'orderCode' => $booking['order_code'],
                'holdExpiresAt' => $booking['hold_expires_at'],
                'totalPrice' => $booking['total_price'],
            ]);
            $update = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite'
                ? 'ON CONFLICT(booking_id) DO UPDATE SET qr_code=excluded.qr_code, checkout_url=excluded.checkout_url'
                : 'ON DUPLICATE KEY UPDATE qr_code=VALUES(qr_code), checkout_url=VALUES(checkout_url)';
            $pdo->prepare("INSERT INTO payments(id,booking_id,amount,payment_method,status,qr_code,checkout_url) VALUES(?,?,?,'payos','PENDING',?,?) " . $update)
                ->execute([uuid(), $booking['id'], $booking['total_price'], $payment['qrCode'], $payment['checkoutUrl']]);
        }
    }
    return branch_url('/payment?code=' . rawurlencode($booking['booking_code']) . '#' . $booking['access_token']);
}
