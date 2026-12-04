(() => {
    'use strict';

    const encoder = new TextEncoder();
    const spreadsheetType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const sheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
    const xmlHeader = '<?xml version="1.0" encoding="UTF-8"?>';
    const tableStyles = {
        title: 1,
        subtitle: 2,
        header: 3,
        text: [4, 5],
        number: [6, 7],
    };
    const bodyAlignment = '<alignment vertical="center" wrapText="1"/>';
    const styles = `<styleSheet xmlns="${sheetNamespace}">
        <fonts count="4">
            <font><sz val="11"/><color rgb="FF35291F"/><name val="Calibri"/></font>
            <font><b/><sz val="18"/><color rgb="FF4A3326"/><name val="Calibri"/></font>
            <font><sz val="11"/><color rgb="FF68564A"/><name val="Calibri"/></font>
            <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
        </fonts>
        <fills count="4">
            <fill><patternFill patternType="none"/></fill>
            <fill><patternFill patternType="gray125"/></fill>
            <fill><patternFill patternType="solid"><fgColor rgb="FF79543E"/><bgColor indexed="64"/></patternFill></fill>
            <fill><patternFill patternType="solid"><fgColor rgb="FFF8F3ED"/><bgColor indexed="64"/></patternFill></fill>
        </fills>
        <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
        <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
        <cellXfs count="8">
            <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
            <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
            <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
            <xf numFmtId="0" fontId="3" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
            <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">${bodyAlignment}</xf>
            <xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1">${bodyAlignment}</xf>
            <xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1">${bodyAlignment}</xf>
            <xf numFmtId="3" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyAlignment="1">${bodyAlignment}</xf>
        </cellXfs>
        <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>`;
    const escapeXml = value => String(value ?? '')
        .replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
        .replace(/_x[0-9a-f]{4}_/gi, match => '_x005F_' + match.slice(1))
        .replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);

    const crcTable = Array.from({ length: 256 }, (_, index) => {
        let value = index;
        for (let bit = 0; bit < 8; bit++) {
            value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
        }
        return value;
    });

    function storedZip(files) {
        const entries = [];
        const directory = [];
        let offset = 0;
        let directorySize = 0;

        for (const [filename, xml] of files) {
            const name = encoder.encode(filename);
            const data = encoder.encode(xmlHeader + xml);
            let crc = 0xffffffff;
            for (const byte of data) {
                crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
            }

            // ZIP method 0 stores each XML part without compression.
            const local = new DataView(new ArrayBuffer(30));
            local.setUint32(0, 0x04034b50, true);
            local.setUint16(4, 20, true);
            local.setUint16(12, 33, true);
            local.setUint32(14, crc ^ 0xffffffff, true);
            local.setUint32(18, data.length, true);
            local.setUint32(22, data.length, true);
            local.setUint16(26, name.length, true);

            const central = new DataView(new ArrayBuffer(46));
            central.setUint32(0, 0x02014b50, true);
            central.setUint16(4, 20, true);
            new Uint8Array(central.buffer, 6, 24).set(new Uint8Array(local.buffer, 4, 24));
            central.setUint32(42, offset, true);
            entries.push(local.buffer, name, data);
            directory.push(central.buffer, name);
            offset += local.byteLength + name.length + data.length;
            directorySize += central.byteLength + name.length;
        }

        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, files.length, true);
        end.setUint16(10, files.length, true);
        end.setUint32(12, directorySize, true);
        end.setUint32(16, offset, true);
        return new Blob([...entries, ...directory, end.buffer], { type: spreadsheetType });
    }

    function download(filename, sheetName, headers, rows, widths) {
        const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
        const displayDate = today.split('-').reverse().join('/');
        const title = sheetName === 'Đặt phòng' ? 'Danh sách đặt phòng' : sheetName;
        const subtitle = `Mơ Home · Ngày xuất ${displayDate} · ${rows.length} đơn`;
        const lastColumn = String.fromCharCode(64 + headers.length);
        const columns = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('');
        const textCell = (address, style, value) =>
            `<c r="${address}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
        const intro = `<row r="1" ht="30" customHeight="1">${textCell('A1', tableStyles.title, title)}</row>`
            + `<row r="2" ht="22" customHeight="1">${textCell('A2', tableStyles.subtitle, subtitle)}</row>`;
        const cells = [headers, ...rows].map((row, index) => {
            const number = index + 3;
            const content = row.map((value, column) => {
                const address = String.fromCharCode(65 + column) + number;
                if (index === 0) return textCell(address, tableStyles.header, value);
                const band = (index - 1) % 2;
                if (typeof value === 'number' && Number.isFinite(value)) {
                    return `<c r="${address}" s="${tableStyles.number[band]}"><v>${value}</v></c>`;
                }
                return textCell(address, tableStyles.text[band], value);
            }).join('');
            return index === 0
                ? `<row r="${number}" ht="26" customHeight="1">${content}</row>`
                : `<row r="${number}">${content}</row>`;
        }).join('');
        const blob = storedZip([
            ['[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
            ['_rels/.rels', `<Relationships xmlns="${packageRelationships}"><Relationship Id="r1" Type="${relationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
            ['xl/workbook.xml', `<workbook xmlns="${sheetNamespace}" xmlns:r="${relationships}"><sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="r1"/></sheets></workbook>`],
            ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${packageRelationships}"><Relationship Id="r1" Type="${relationships}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="${relationships}/styles" Target="styles.xml"/></Relationships>`],
            ['xl/styles.xml', styles],
            ['xl/worksheets/sheet1.xml', `<worksheet xmlns="${sheetNamespace}">
                <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
                <sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A4" sqref="A4"/></sheetView></sheetViews>
                <sheetFormatPr defaultRowHeight="18"/>
                <cols>${columns}</cols>
                <sheetData>${intro}${cells}</sheetData>
                <autoFilter ref="A3:${lastColumn}${rows.length + 3}"/>
                <mergeCells count="2"><mergeCell ref="A1:${lastColumn}1"/><mergeCell ref="A2:${lastColumn}2"/></mergeCells>
                <pageMargins left="0.25" right="0.25" top="0.35" bottom="0.35" header="0.15" footer="0.15"/>
                <pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
            </worksheet>`],
        ]);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.download = `${filename}-${today}.xlsx`;
        link.href = url;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    window.MoBookingExcel = { download };
})();
