UPDATE branches
SET address = '34 Đường số 3, KDC Metro, P.Tân An, Cần Thơ',
    map_url = 'https://maps.app.goo.gl/KezHJVz5iK1mAW8D8',
    version = version + 1
WHERE id = 2
    AND (
        BINARY address <> '34 Đường số 3, KDC Metro, P.Tân An, Cần Thơ'
        OR BINARY map_url <> 'https://maps.app.goo.gl/KezHJVz5iK1mAW8D8'
    );
