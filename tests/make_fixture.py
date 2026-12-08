"""Builds tests/fixture.xlsx with the standard library only.

Sheet1 holds numbers, a shared string, an inline string, a formula with
XML-escaped text, a shared formula (unsupported on purpose) and a boolean.
Run: py -3.14 tests/make_fixture.py
"""
import pathlib
import zipfile

HERE = pathlib.Path(__file__).parent

CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>"""

WORKBOOK = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></sheets></workbook>"""

SHARED = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2"><si><t>Total &amp; more</t></si><si><r><t>Rich </t></r><r><t>text</t></r></si></sst>"""

SHEET = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1"><v>10</v></c><c r="B1" t="s"><v>0</v></c></row>
<row r="2"><c r="A2"><v>20.5</v></c><c r="B2" t="s"><v>1</v></c></row>
<row r="3"><c r="A3"><f>SUM(A1:A2)</f><v>30.5</v></c><c r="B3" t="inlineStr"><is><t>inline</t></is></c></row>
<row r="4"><c r="A4"><f>IF(A1&gt;5,"big","small")</f><v>big</v></c><c r="B4" t="b"><v>1</v></c><c r="C4" s="3"/></row>
<row r="7"><c r="A7" t="e"><v>#DIV/0!</v></c><c r="B7" t="b"><v>0</v></c></row>
<row r="5"><c r="A5"><f t="shared" ref="A5:A6" si="0">A1*2</f><v>20</v></c><c r="A6"><f t="shared" si="0"/><v>41</v></c></row>
</sheetData></worksheet>"""

ORDER_WB = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Summary" sheetId="2" r:id="rId1"/><sheet name="Data" sheetId="1" r:id="rId2"/></sheets></workbook>"""
ORDER_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="x" Target="worksheets/sheet1.xml"/><Relationship Id="rId1" Type="x" Target="/xl/worksheets/sheet2.xml"/></Relationships>"""
SHARED_TRICKY = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>a</t></si><si/><si><r><t>c</t></r><rPh sb="0" eb="1"><t>ignored</t></rPh></si></sst>"""

def sheet(body):
    return '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + body + '</sheetData></worksheet>'

def make_order(path):
    """First sheet in workbook.xml is sheet2.xml, so A1 must read 99 (not sheet1's 1)."""
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", CONTENT_TYPES)
        z.writestr("xl/workbook.xml", ORDER_WB)
        z.writestr("xl/_rels/workbook.xml.rels", ORDER_RELS)
        z.writestr("xl/sharedStrings.xml", SHARED_TRICKY)
        z.writestr("xl/worksheets/sheet1.xml", sheet('<row r="1"><c r="A1"><v>1</v></c></row>'))
        z.writestr("xl/worksheets/sheet2.xml", sheet('<row r="1"><c r="A1"><v>99</v></c><c r="B1" t="s"><v>2</v></c><c r="C1" t="s"><v>1</v></c></row>'))

def main():
    make_order(HERE / "fixture_order.xlsx")
    out = HERE / "fixture.xlsx"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", CONTENT_TYPES)
        z.writestr("xl/workbook.xml", WORKBOOK)
        z.writestr("xl/sharedStrings.xml", SHARED)
        z.writestr("xl/worksheets/sheet1.xml", SHEET)
    print("wrote", out, out.stat().st_size, "bytes")

if __name__ == "__main__":
    main()
