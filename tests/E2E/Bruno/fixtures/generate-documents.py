# Copyright (c) MyAIAgent. All rights reserved.
# One-time fixture generation; outputs are committed for cross-platform Bruno runs.

from pathlib import Path
import struct
import zipfile

ROOT = Path(__file__).resolve().parent


def pdf(objects):
    body = bytearray(b'%PDF-1.4\n')
    offsets = [0]
    for index, item in enumerate(objects, 1):
        offsets.append(len(body))
        body.extend(f'{index} 0 obj\n'.encode())
        body.extend(item)
        body.extend(b'\nendobj\n')
    xref = len(body)
    body.extend(f'xref\n0 {len(offsets)}\n0000000000 65535 f \n'.encode())
    for offset in offsets[1:]:
        body.extend(f'{offset:010d} 00000 n \n'.encode())
    body.extend(f'trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode())
    return bytes(body)


def stream(dictionary, data):
    return dictionary + f' /Length {len(data)} >>\nstream\n'.encode() + data + b'\nendstream'


def native_pdf():
    content = b'BT /F1 32 Tf 50 700 Td (Bruno Native Aurora) Tj ET'
    objects = [
        b'<< /Type /Catalog /Pages 2 0 R >>',
        b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        stream(b'<<', content),
    ]
    (ROOT / 'native.pdf').write_bytes(pdf(objects))


def scanned_pdf(output, images):
    count = len(images)
    page_refs = ' '.join(f'{3 + i * 3} 0 R' for i in range(count)).encode()
    objects = [b'<< /Type /Catalog /Pages 2 0 R >>',
               b'<< /Type /Pages /Kids [' + page_refs + b'] /Count ' + str(count).encode() + b' >>']
    for index, image in enumerate(images):
        content = b'q 612 0 0 792 0 0 cm /Im1 Do Q'
        page = 3 + index * 3
        objects.append(b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 ' + str(page + 1).encode() + b' 0 R >> >> /Contents ' + str(page + 2).encode() + b' 0 R >>')
        jpeg = (ROOT / image).read_bytes()
        objects.append(stream(b'<< /Type /XObject /Subtype /Image /Width 1800 /Height 1200 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', jpeg))
        objects.append(stream(b'<<', content))
    (ROOT / output).write_bytes(pdf(objects))


def zip_package(name, entries):
    with zipfile.ZipFile(ROOT / name, 'w', zipfile.ZIP_DEFLATED) as package:
        for filename, data in entries.items():
            package.writestr(filename, data)


def office():
    root_rels = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="%s"/></Relationships>'''
    word = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Bruno Word Horizon</w:t></w:r></w:p><w:sectPr/></w:body></w:document>'''
    zip_package('native.docx', {
        '[Content_Types].xml': '''<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>''',
        '_rels/.rels': root_rels % 'word/document.xml',
        'word/document.xml': word,
    })
    zip_package('native.xlsx', {
        '[Content_Types].xml': '''<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>''',
        '_rels/.rels': root_rels % 'xl/workbook.xml',
        'xl/workbook.xml': '''<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>''',
        'xl/_rels/workbook.xml.rels': '''<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>''',
        'xl/worksheets/sheet1.xml': '''<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Bruno Excel Meadow</t></is></c></row></sheetData></worksheet>''',
    })
    zip_package('native.pptx', {
        '[Content_Types].xml': '''<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>''',
        '_rels/.rels': root_rels % 'ppt/presentation.xml',
        'ppt/presentation.xml': '''<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>''',
        'ppt/_rels/presentation.xml.rels': '''<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>''',
        'ppt/slides/slide1.xml': '''<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="TextBox 1"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Bruno Slide Galaxy</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>''',
    })
    (ROOT / 'native.html').write_text('<!doctype html><html><body><h1>Bruno Html Garden</h1></body></html>\n', encoding='utf-8')


def large_tiff():
    width, height = 1800, 1000
    pixels = bytes([255]) * (width * height * 3)
    offset = 8 + len(pixels)
    tags = [
        (256, 4, 1, width), (257, 4, 1, height), (258, 3, 3, offset + 2 + 13 * 12 + 4),
        (259, 3, 1, 1), (262, 3, 1, 2), (273, 4, 1, 8),
        (277, 3, 1, 3), (278, 4, 1, height), (279, 4, 1, len(pixels)),
        (282, 5, 1, offset + 2 + 13 * 12 + 10),
        (283, 5, 1, offset + 2 + 13 * 12 + 18),
        (296, 3, 1, 2), (284, 3, 1, 1),
    ]
    data = bytearray(b'II') + struct.pack('<HI', 42, offset) + pixels
    data.extend(struct.pack('<H', len(tags)))
    for tag in tags:
        data.extend(struct.pack('<HHII', *tag))
    data.extend(struct.pack('<I', 0))
    data.extend(struct.pack('<HHH', 8, 8, 8))
    data.extend(struct.pack('<II', 72, 1))
    data.extend(struct.pack('<II', 72, 1))
    (ROOT / 'over-4mib.tiff').write_bytes(data)


if __name__ == '__main__':
    native_pdf()
    scanned_pdf('scan-two-page.pdf', ['page-one.jpg', 'page-two.jpg'])
    scanned_pdf('scan-three-page.pdf', ['page-one.jpg', 'page-two.jpg', 'page-three.jpg'])
    office()
    large_tiff()
