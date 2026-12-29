"""Populate the styled workbook template in bounded batches, retaining its native chart."""
import io
import re
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile
from string import ascii_uppercase

from .reporting import ASSETS
from .baac_labels import (GRAV_LABELS, CATR_LABELS, LUM_LABELS, ATM_LABELS, CATV_LABELS,
                          CATU_LABELS, SEXE_LABELS, TRAJET_LABELS, SECU_LABELS)

SHEETS = ["Summary", "Calendar", "Departments", "Accidents", "Vehicles", "Users", "Models", "Dictionary"]
HEADERS = [
    "Period|Accidents|Serious|Fatal accidents|Fatalities|Severe share",
    "Code|Department|Accidents|Serious|Fatal accidents|Fatalities|Severe share",
    "Accident ID|Date|Hour|Code|Department|INSEE|City|Address|Latitude|Longitude|Severity|Fatalities|In hospital|Vehicles|Users|VMA|Lighting|Weather|Road|Geolocated",
    "Accident ID|Vehicle ID|Vehicle|BAAC code|Category|Motor",
    "Accident ID|User ID|Vehicle ID|Category|Severity|Safety|Age|Trip|Sex",
    "Target|Model|Selected|ROC-AUC|PR-AUC|Brier Score|Log Loss",
    "Field|Definition",
]
CONTROL = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f]')


def cell(address, style, value):
    tag = f'<x:c r="{address}" s="{style}"'
    if value is None:
        return tag + '/>'
    if isinstance(value, tuple):  # Only internal expressions can produce formula cells.
        formula, cached = value
        return f'{tag}><x:f>{escape(formula)}</x:f><x:v>{cached}</x:v></x:c>'
    if isinstance(value, (int, float)):
        return f'{tag}><x:v>{value}</x:v></x:c>'
    # User-controlled addresses and numerical codes are always literal strings.
    content = escape(CONTROL.sub("", str(value)))
    return f'{tag} t="inlineStr"><x:is><x:t>{content}</x:t></x:is></x:c>'


def details(r, sheet):
    def decode(labels, key):
        return r.t(labels.get(key, "Unspecified"))
    if sheet == 2:
        buckets = list(zip(r.month_names, r.months)) + [(f"{h:02}:00", b) for h,b in enumerate(r.hours)]
        for i, (period, c) in enumerate(buckets, 3):
            yield [period, c["n"], c[3], c[2], c["deaths"],
                   (f"IFERROR((C{i}+D{i})/B{i},0)", (c[2]+c[3])/max(1,c["n"]))]
    elif sheet == 3:
        for i, ((code,name), c) in enumerate(r.ranking, 3):
            yield [code, name, c["n"], c[3], c[2], c["deaths"],
                   (f"IFERROR((D{i}+E{i})/C{i},0)", (c[2]+c[3])/c["n"])]
    elif sheet == 4:
        for row in r.rows("""a.num_acc,a.date,a.hrmn,a.dep_code,d.dep_name,a.com_code,c.city_name,
              a.adr,a.lat,a.long,a.max_grav,a.fatal_count,a.serious_count,a.vehicle_count,a.user_count,
              a.vma,a.lum,a.atm,a.catr,a.coord_valid""", names=True, order="ORDER BY a.date,a.hrmn,a.num_acc"):
            yield [str(row[0]), *row[1:8], *(row[8:10] if row[19] else (None, None)),
                   decode(GRAV_LABELS,row[10]), *row[11:16], decode(LUM_LABELS,row[16]),
                   decode(ATM_LABELS,row[17]),decode(CATR_LABELS,row[18]),r.t("Yes" if row[19] else "No")]
    elif sheet == 5:
        for a,v,n,c,m in r.rows("a.num_acc,v.id_vehicule,v.num_veh,v.catv,v.motor",
                                 "JOIN vehicles v ON v.num_acc=a.num_acc"):
            yield [str(a),str(v),n,c,decode(CATV_LABELS,c),m]
    elif sheet == 6:
        for a,u,v,c,g,s,age,j,sex in r.rows("a.num_acc,u.id_usager,u.id_vehicule,u.catu,u.grav,u.secu1,u.age,u.trajet,u.sexe",
                                              "JOIN road_users u ON u.num_acc=a.num_acc"):
            yield [str(a),str(u),str(v),decode(CATU_LABELS,c),decode(GRAV_LABELS,g),
                   decode(SECU_LABELS,s),age,decode(TRAJET_LABELS,j),decode(SEXE_LABELS,sex)]
    elif sheet == 7:
        yield from r.scores()
    else:
        for label, description in [
            ("Accident ID","Accident identifier shared by accidents, vehicles and road users."),
            ("INSEE","Official municipality code. Leading zeros are significant."),
            ("VMA","Speed limit in km/h."),
            ("Severity","Accidents are classified by the most severe injury recorded."),
            ("Fatalities","People killed, counted individually."),
            ("Severe share","Accidents with at least one death or hospital admission, divided by all accidents."),
            ("Calendar","Accidents by month, then by hour of day."),
            ("Vehicles","One row per vehicle involved in the selection."),
            ("Users","One row per person involved in the selection."),
            ("Models","National validation, October–December 2024. Filters do not apply.")]:
            yield [r.t(label),r.t(description)]


def summary(xml, r):
    t = r.t
    data = dict(A1="  BAAC    /    2024     •     "+t("Road safety report"), A3="  "+r.scope,
                A4="  ONISR France    •    "+t("Generated")+"   "+r.stamp,
                A27="  "+t("Counts are not adjusted for traffic or population."),
                A28="  "+t("National validation, October–December 2024. Filters do not apply."))
    for col, title, formula, value in [
        ("A","Accidents", f"COUNTA('{t('Accidents')}'!A3:A{r.n+2})",r.n),
        ("C","Fatalities", f"SUM('{t('Accidents')}'!L3:L{r.n+2})",r.totals["deaths"]),
        ("E","Vehicles", f"SUM('{t('Accidents')}'!N3:N{r.n+2})",r.totals["vehicles"]),
        ("G","Users", f"SUM('{t('Accidents')}'!O3:O{r.n+2})",r.totals["users"])]:
        data[col+"6"]="  "+t(title)
        data[col+"7"]=(formula,value)
    def fill(match):
        addr, style = match.groups()
        return cell(addr, style, data[addr]) if addr in data else match[0]
    return re.sub(r'<x:c r="(\w+)" s="(\d+)" />',fill,xml)


def sheet_data(out, xml, r, sheet, pct):
    start, body = xml.split("<x:sheetData>")
    cells, end = body.split("</x:sheetData>")
    styles = re.findall(r'<x:c r="A[1-4]" s="(\d+)"',cells)
    start = start.replace('workbookViewId="0" />','workbookViewId="0"><x:pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></x:sheetView>')
    out.write((start+'<x:sheetData>').encode())
    def row(i, values, style, height):
        line = [f'<x:row r="{i}" ht="{height}" customHeight="1">']
        for a, v in zip(ascii_uppercase, values):
            line.append(cell(a+str(i), pct if isinstance(v,tuple) else style,v))
        line.append('</x:row>')
        out.write(''.join(line).encode())
    headers = HEADERS[sheet-2].split('|')
    name = r.t(SHEETS[sheet-1])
    caption = r.t("National validation, October–December 2024. Filters do not apply.") if sheet==7 else r.scope
    row(1, ["  "+name+"   /   "+caption], styles[0],30)
    row(2, list(map(r.t,headers)), styles[1],27)
    last = 2
    for last, values in enumerate(details(r,sheet),3):
        row(last, values, styles[2+(last-3)%2],21)
    suffix = "</x:sheetData>"
    if sheet != 8:
        suffix += f'<x:autoFilter ref="A2:{ascii_uppercase[len(headers)-1]}{last}"/>'
    if sheet in (2,3,4):
        col = {2:"B",3:"C",4:"L"}[sheet]
        color = "FFF14C63" if sheet==4 else "FF75AAFF"
        bar = (f'<x:conditionalFormatting sqref="{col}3:{col}{last}"><x:cfRule type="dataBar" priority="1">'
               f'<x:dataBar><x:cfvo type="num" val="0"/><x:cfvo type="max"/><x:color rgb="{color}"/>'
               '</x:dataBar></x:cfRule></x:conditionalFormatting>')
        end=end.replace('<x:pageMargins',bar+'<x:pageMargins')
    out.write((suffix+end).encode())


def excel_report(r):
    result = io.BytesIO()
    with ZipFile(ASSETS/"template.xlsx") as template, ZipFile(result,"w",ZIP_DEFLATED,compresslevel=3) as archive:
        styles = template.read("xl/styles.xml").decode()
        start, rest = styles.split("<x:cellXfs")
        block, end = rest.split("</x:cellXfs>")
        pct = block.count("<x:xf ")
        block = re.sub(r'count="\d+"',f'count="{pct+1}"',block,count=1)
        archive.writestr("xl/styles.xml",start+"<x:cellXfs"+block+'<x:xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></x:cellXfs>'+end)
        for path in template.namelist():
            if path=="xl/styles.xml":
                continue
            xml = template.read(path).decode()
            if path=="xl/workbook.xml":
                for key in SHEETS:
                    xml=xml.replace(f'name="{key}"',f'name="{r.t(key)}"')
            elif path.endswith("/chart1.xml"):
                xml=xml.replace("Monthly accidents",r.t("Monthly accidents")).replace("'Calendar'",f"'{r.t('Calendar')}'").replace(">Accidents<",">"+r.t("Accidents")+"<")
                for values in (r.month_names,[b["n"] for b in r.months]):
                    points=''.join(f'<c:pt idx="{i}"><c:v>{v}</c:v></c:pt>' for i,v in enumerate(values))
                    xml=xml.replace('<c:ptCount val="0" />','<c:ptCount val="12" />'+points,1)
            elif path.startswith("xl/worksheets/sheet"):
                if r.lang=="ar":
                    xml=xml.replace('<x:sheetView ', '<x:sheetView rightToLeft="1" ')
                sheet=int(path[-5])
                if sheet==1:
                    xml=summary(xml,r)
                else:
                    with archive.open(path,'w') as out:
                        sheet_data(out,xml,r,sheet,pct)
                    continue
            archive.writestr(path,xml)
    return result.getvalue()
