"""Fixed operations on JSON from Frame. No paths, code or network tools from the model."""
import base64
import csv
import datetime
import io
import json
import sys
import zipfile
from collections import defaultdict
from html import escape


def read_file(req):
    raw = base64.b64decode(req["data"], validate=True)
    if req["kind"] == "json":
        return json.loads(raw)
    if req["kind"] == "xlsx":
        from openpyxl import load_workbook
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            if sum(i.file_size for i in archive.infolist()) > 40000000:
                raise ValueError()
        ws = load_workbook(io.BytesIO(raw), read_only=True, data_only=True, keep_links=False).active
        if (ws.max_column or 0) > 150 or (ws.max_row or 0) > 50001:
            raise ValueError()
        rows = ws.values
    else:
        rows = csv.reader(io.StringIO(raw.decode("utf-8-sig")), delimiter="\t" if req["kind"] == "tsv" else ",")
    fields = [str(f or "").strip() for f in next(rows)]
    if not all(fields) or len(fields) != len(set(fields)) or len(fields) > 150:
        raise ValueError()
    result = []
    for row in rows:
        if not row:
            continue
        if len(row) != len(fields) or len(result) >= 50000:
            raise ValueError()
        result.append(dict(zip(fields, row)))
    return result


def analyze(req):
    plan = req["plan"]
    rows = req["data"][plan["source"]]
    groups = defaultdict(list)
    for row in rows:
        if any(str(row.get(k, "")) != v for k, v in plan["where"].items()):
            continue
        k = str(row.get(plan["group"], "")) if plan.get("group") else "Total"
        groups[k].append(row)
    output = []
    for key, items in groups.items():
        op = plan["operation"]
        if op == "count":
            value = len(items)
        elif op == "sample":
            return items[:15]
        else:
            vals = [float(i[plan["field"]]) for i in items if i.get(plan["field"]) not in (None, "")]
            if not vals:
                continue
            value = {"sum": sum, "average": lambda a: sum(a)/len(a), "min": min, "max": max}[op](vals)
        output.append([key, value])
    output.sort(key=lambda i: i[1], reverse=not plan.get("ascending"))
    return {"groups": len(output), "results": output[:75]}


def spreadsheet(req, buf):
    from openpyxl import Workbook
    from openpyxl.cell import WriteOnlyCell
    from openpyxl.styles import Font, PatternFill
    book = Workbook(write_only=True)
    for index, (name, rows) in enumerate(req["data"].items()):
        sheet = book.create_sheet(str(index+1)+" "+''.join(c for c in name if c not in "[]:*?/\\")[:26])
        sheet.freeze_panes = 'A2'
        fields = list(dict.fromkeys(k for row in rows for k in row))
        def cell(v, header=False):
            x = WriteOnlyCell(sheet, value=v)
            if isinstance(v, str):
                x.data_type = 's'
            if header:
                x.font = Font(bold=True, color="FFFFFF")
                x.fill = PatternFill("solid", fgColor="195947")
            return x
        sheet.append([cell(k, True) for k in fields])
        for row in rows:
            sheet.append([cell(row.get(k)) for k in fields])
    book.save(buf)


def pdf(req, buf):
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, PageBreak, LongTable
    from reportlab.lib.pagesizes import letter, landscape
    from reportlab.graphics.shapes import Drawing, Rect, String, Line, Circle
    profile = req["profile"]
    primary, accent = (colors.HexColor(profile[k]) for k in ("primary","secondary"))
    styles = getSampleStyleSheet()
    styles["Heading1"].textColor = styles["Heading2"].textColor = primary
    styles['BodyText'].fontSize = 8
    doc = SimpleDocTemplate(buf, pagesize=landscape(letter), leftMargin=42,rightMargin=42,topMargin=54,bottomMargin=48)
    def frame(c, d):
        c.setFillColor(primary)
        c.setFont("Helvetica-Bold", 10)
        c.drawString(48, 580, profile["organization"] or "Frame")
        c.drawRightString(744,580,req["updated"])
        c.setFont("Helvetica",8)
        c.drawString(48,26,profile["confidentialityNotice"][:110])
        c.drawRightString(744,26,str(d.page))
    blocks = []
    def text(s, style="BodyText"):
        return Paragraph(escape(str(s if s is not None else "")),styles[style])
    for page in req["pages"]:
        if blocks:
            blocks.append(PageBreak())
        blocks.append(text(req["name"]+" / "+page["title"],"Heading1"))
        blocks.append(text(req["filters"]))
        for line in page.get("narrative", "").splitlines():
            if line.strip():
                blocks.append(text(line))
                blocks.append(Spacer(1, 6))
        for w in page["widgets"]:
            blocks.append(text(w["title"],"Heading2"))
            if w["kind"] == "metric":
                blocks.append(text(w["metric"],"Heading1"))
            elif w["kind"] == "table":
                rows = req["data"][w["source"]]
                keys = w.get("columns") or list(dict.fromkeys(k for r in rows for k in r))
                for i in range(0,len(keys),7):
                    cols = keys[i:i+7]
                    cells = [[text(k) for k in cols]] + [[text(r.get(k)) for k in cols] for r in rows]
                    blocks.append(LongTable(cells,colWidths=[690/len(cols)]*len(cols),repeatRows=1,splitInRow=1,
                        style=[("BACKGROUND",(0,0),(-1,0),colors.HexColor("#dcece5")),
                        ("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.white, colors.HexColor("#f4f7f6")]),
                        ("VALIGN",(0,0),(-1,-1),"TOP")]))
                    blocks.append(Spacer(1,10))
            else:
                points = w["points"]
                for start in range(0,len(points),10):
                    part = points[start:start+10]
                    scale = max([abs(p["value"]) for p in part]+[1])
                    g = Drawing(690,150)
                    prev = None
                    for j,p in enumerate(part):
                        x = 32+j*69
                        h = 52*p["value"]/scale
                        if w["kind"] == "line":
                            if prev:
                                g.add(Line(*prev,x,78+h,strokeColor=accent,strokeWidth=2))
                            g.add(Circle(x,78+h,3,fillColor=primary))
                            prev = (x,78+h)
                        else:
                            g.add(Rect(x-15,min(78,78+h),30,abs(h),fillColor=accent,strokeWidth=0))
                        g.add(String(x,82+h,p["display"],textAnchor="middle",fontSize=8))
                        g.add(String(x,6,p["label"][:14],textAnchor="middle",fontSize=8))
                    blocks.append(g)
    doc.build(blocks,onFirstPage=frame,onLaterPages=frame)


def main(req):
    op = req["op"]
    if op == "read":
        return read_file(req)
    if op == "analyze":
        return analyze(req)
    buf = io.BytesIO()
    if op == "xlsx":
        spreadsheet(req, buf)
    elif op == "pdf":
        pdf(req,buf)
    else:
        rows = req["data"][req["source"]]
        fields = list(dict.fromkeys(k for row in rows for k in row))
        stream = io.StringIO()
        writer = csv.writer(stream)
        def safe(v):
            return "'"+v if isinstance(v,str) and v.lstrip().startswith(("=", "+", "-", "@")) else v
        writer.writerow([safe(k) for k in fields])
        writer.writerows([safe(row.get(k)) for k in fields] for row in rows)
        buf.write(stream.getvalue().encode("utf-8-sig"))
    return base64.b64encode(buf.getvalue()).decode()


if __name__ == "__main__":
    print(json.dumps(main(json.load(sys.stdin)),default=str,allow_nan=False))
