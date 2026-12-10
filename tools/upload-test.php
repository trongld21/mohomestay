<?php

declare(strict_types=1);

require dirname(__DIR__).'/src/bootstrap.php';
require_once APP_ROOT.'/src/uploads.php';

$failures=[];
function upload_check(bool $condition,string $message):void{global $failures;if(!$condition)$failures[]=$message;}
function upload_throws(callable $callback,string $message):void{global $failures;try{$callback();$failures[]=$message;}catch(BookingException){}}

$tmp=tempnam(sys_get_temp_dir(),'lang-upload-');
file_put_contents($tmp,base64_decode('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EH//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EH//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EH//2Q=='));
$valid=validate_room_upload(['error'=>UPLOAD_ERR_OK,'size'=>filesize($tmp),'name'=>'room.jpg'],$tmp);
upload_check($valid['extension']==='jpg'&&$valid['mime']==='image/jpeg','JPEG that phai duoc chap nhan');
foreach ([
    UPLOAD_ERR_INI_SIZE => [413, 'upload_max_filesize'],
    UPLOAD_ERR_FORM_SIZE => [413, 'vượt giới hạn'],
    UPLOAD_ERR_PARTIAL => [422, 'chỉ nhận được một phần'],
    UPLOAD_ERR_NO_FILE => [422, 'chưa nhận được ảnh'],
    UPLOAD_ERR_NO_TMP_DIR => [500, 'thư mục tạm'],
    UPLOAD_ERR_CANT_WRITE => [500, 'không ghi được'],
    UPLOAD_ERR_EXTENSION => [500, 'tiện ích PHP'],
] as $uploadError => [$httpStatus, $message]) {
    try {
        store_room_upload(['error' => $uploadError, 'tmp_name' => ''], 'room_01');
        upload_check(false, 'A failed PHP upload must not reach storage');
    } catch (BookingException $error) {
        upload_check(
            $error->httpStatus === $httpStatus && str_contains($error->getMessage(), $message),
            'Incorrect response for PHP upload error ' . $uploadError
        );
    }
}
upload_throws(fn()=>validate_room_upload(['error'=>UPLOAD_ERR_OK,'size'=>9*1024*1024,'name'=>'large.jpg'],$tmp),'File qua 8 MiB phai bi tu choi');
$fake=tempnam(sys_get_temp_dir(),'lang-fake-');file_put_contents($fake,'<?php echo 1;');
upload_throws(fn()=>validate_room_upload(['error'=>UPLOAD_ERR_OK,'size'=>filesize($fake),'name'=>'fake.jpg'],$fake),'File gia anh phai bi tu choi');
$path=managed_upload_path('room_01','jpg');
upload_check((bool)preg_match('#^/uploads/rooms/room_01/[a-f0-9]{32}\.jpg$#',$path),'Ten upload phai ngau nhien va an toan');
upload_check(is_managed_room_upload($path,'room_01'),'Path upload hop le phai duoc quan ly');
upload_check(!is_managed_room_upload('/uploads/rooms/../deploy-hook.php','room_01'),'Path traversal phai bi tu choi');
upload_check(!is_managed_room_upload('/images/pink.jpg','room_01'),'Khong duoc xoa anh ngoai upload root');
upload_throws(fn()=>assert_room_image_limit(12),'Phong du 12 anh phai tu choi upload tiep');
$api=(string)file_get_contents(APP_ROOT.'/src/api.php');
foreach(['create_room_api','update_room_api','delete_room_api','upload_room_image_api','update_room_image_api','delete_room_image_api'] as $handler){
    upload_check((bool)preg_match('/function '.preg_quote($handler,'/').'\([^}]+require_admin\(\);require_csrf\(\);/s',$api),$handler.' phai bat buoc admin va CSRF');
}
upload_check(str_contains((string)file_get_contents(APP_ROOT.'/src/room-repository.php'),'room_deletion_allowed'),'Xoa phong phai dung chinh sach 409 khi da co booking');
@unlink($tmp);@unlink($fake);

if($failures){fwrite(STDERR,implode(PHP_EOL,$failures).PHP_EOL);exit(1);}echo "Upload security tests: OK\n";
