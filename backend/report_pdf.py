"""A4 report with embedded fonts, original vector graphics and local GIS data."""
import io
import json
import math
from threading import Lock

import arabic_reshaper
from bidi.algorithm import get_display
import numpy as np
from PIL import Image, ImageDraw
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from scipy.ndimage import gaussian_filter

from .reporting import ASSETS, ROOT_DIR
from .baac_labels import ATM_LABELS

for family, suffix in (("Road",""),("RoadBold","-Bold")):
    pdfmetrics.registerFont(TTFont(family, str(ASSETS / ("DejaVuSans"+suffix+".ttf"))))

INK, MUTED, BLUE, TEAL, RED, PALE = "#112849","#49607C","#235AE4","#007B75","#D62F53","#EDF3FB"
W,H = A4
pdf_lock=Lock()


def heatmap(r):
    """National map covers the mainland and Corsica. Local selections fit the points."""
    if not r.points:
        return None,0,False
    national = not (r.params.get("dep_code") or r.params.get("com_code"))
    pts = [(x,y) for y,x in r.points if not national or (-5.5<x<10 and 41<y<51.4)]
    if not pts:
        pts = [(x,y) for y,x in r.points]
        national=False
    w,h=1300,680
    xs,ys=zip(*pts)
    lo,hi,bottom,top=(-5.5,10,41,51.4) if national else (min(xs),max(xs),min(ys),max(ys))
    cos=math.cos(math.radians((top+bottom)/2))
    scale=min((w-88)/max(.02,(hi-lo)*cos),(h-70)/max(.02,top-bottom))
    def pixel(x,y):
        return round(w/2+(x-(lo+hi)/2)*cos*scale),round(h/2-(y-(top+bottom)/2)*scale)
    img=Image.new('RGB',(w,h),'#10223D')
    draw=ImageDraw.Draw(img)
    geo=json.loads((ROOT_DIR/'data/ref/departements.geojson').read_text('utf-8'))
    for feature in geo['features']:
        geom=feature.get('geometry')
        if not geom: continue
        rings=geom['coordinates'] if geom['type']=='MultiPolygon' else [geom['coordinates']]
        for part in rings:
            shape=[pixel(x,y) for x,y,*_ in part[0]]
            draw.polygon(shape,fill='#1D3A5F',outline='#50709B',width=2)
    counts=np.zeros((h,w))
    for x,y in pts:
        i,j=pixel(x,y)
        counts[j,i]+=1
    field=gaussian_filter(counts,6 if national else 10)
    norm=(np.log1p(field*220)/np.log1p(field.max()*220))**1.35
    palette=np.array([[22,72,188],[12,196,253],[48,239,170],[255,217,68],[255,88,61],[255,42,81]])
    rgb=np.stack([np.interp(norm,np.linspace(0,1,len(palette)),col) for col in palette.T],axis=2)
    alpha=np.minimum(1,norm*3.1)[:,:,None]
    return Image.fromarray((rgb*alpha+np.asarray(img)*(1-alpha)).astype('uint8')),len(pts),national


def pdf_report(r):
    # ReportLab shares the dynamic font registry across documents.
    with pdf_lock:
        return _render(r)


def _render(r):
    out=io.BytesIO()
    c=Canvas(out,pagesize=A4,pageCompression=1)
    t=r.t
    rtl=r.lang=="ar"
    c.setTitle(t("Road safety report")+" · BAAC 2024")
    c.setAuthor("Road Safety France")
    def number(n):
        return f"{n:,}".replace(",", " " if r.lang=="fr" else ",")
    def text(x,y,value,size=10,color=INK,bold=False,width=515,center=False):
        value=str(value)
        if rtl and any('\u0600'<=v<='\u06ff' for v in value):
            value=get_display(arabic_reshaper.reshape(value),base_dir="R")
        family="RoadBold" if bold else "Road"
        size=min(size,width/max(.01,pdfmetrics.stringWidth(value,family,1)))
        c.setFillColor(color)
        c.setFont(family,size)
        draw=c.drawCentredString if center else (c.drawRightString if rtl else c.drawString)
        draw(W-x if rtl else x, H-y, value)
    def box(x,y,w,h,color=PALE,rad=7):
        c.setFillColor(color)
        c.roundRect(W-x-w if rtl else x,H-y-h,w,h,rad,fill=1,stroke=0)
    def start(i,title):
        box(0,0,W,123,INK,0)
        box(40,28,5,14,"#47DBCD",2)
        text(52,39,"ROAD SAFETY   /   FRANCE     •     BAAC 2024",9,"#99DCDC",True)
        text(501,39,f"0{i}   /   03",10,"#FFFFFF",True)
        text(40,78,t(title),25,"#FFFFFF",True)
        text(40,103,r.scope,10,"#CDDFFF")
        box(40,793,515,1,"#CAD7E6",0)
        text(40,814,"ONISR   /   BAAC 2024",8,MUTED,True,170)
        text(322,814,t("Generated")+"   "+r.stamp,8,MUTED,False,231)
    def title(y,key):
        box(40,y-11,4,14,BLUE,2)
        text(52,y,t(key),13,INK,True,495)
    def bars(y,rows):
        peak=max(1,max(n for _,n,_ in rows))
        for j,(label,n,color) in enumerate(rows):
            pos=y+j*26
            text(40,pos,label,10,INK,False,189)
            box(235,pos-8,220,8)
            if n:box(235,pos-8,max(2,220*n/peak),8,color,3)
            text(466,pos,number(n),10,INK,True,48)
            text(517,pos,f"{n/r.n:.1%}".replace(".","," if r.lang=="fr" else "."),9,MUTED,False,39)
    def columns(y,series,labels):
        peak=max(b['n'] for b in series)
        step=515/len(series)
        for i,b in enumerate(series):
            x=40+i*step
            h=95*b['n']/peak
            if h:box(x+2,y-h,step-5,h,TEAL if b["n"]==peak else BLUE,2)
            text(x+step/2,y-h-6,number(b["n"]),8,INK,True,step-2,True)
            text(x+step/2,y+15,labels[i],8,MUTED,False,step-2,True)
        box(40,y,515,1,"#BDD0E5",0)
    def table(y,headers,rows,widths,row_height):
        box(40,y,515,25,INK,4)
        for i,row in enumerate([headers]+rows):
            pos=y+(25+(i-1)*row_height if i else 0)
            if i and i%2:box(40,pos,515,row_height,PALE,1)
            x=49
            for value,width in zip(row,widths):
                text(x,pos+(16 if not i else row_height*.65),value,9.2 if i else 8.5,
                     INK if i else "#FFFFFF",not i,width-11)
                x+=width
    start(1,"Road safety report")
    for i,(label,key,color) in enumerate([("Accidents","n",BLUE),("Fatalities","deaths",RED),
                                            ("In hospital","serious",TEAL),("Users","users",INK)]):
        x=40+i*131
        box(x,146,122,74)
        text(x+11,168,t(label),9,MUTED,True,101)
        text(x+11,201,number(r.totals[key]),20,color,True,101)
    title(254,"Volume and severity")
    bars(281,[(t("At least one death"),r.totals[2],RED),
              (t("Hospital admission without a death"),r.totals[3],TEAL),
              (t("Minor injuries only"),r.totals[4],BLUE)])
    title(372,"Monthly accidents")
    columns(500,r.months,[m if rtl else (m[:4] if r.lang=='fr' else m[:3]) for m in r.month_names])
    title(553,"Accidents by hour")
    columns(680,r.hours,[f"{i:02}" for i in range(24)])
    box(40,717,515,55,INK)
    for x,key,buckets,names in [(54,"Most affected month",r.months,r.month_names),
                           (315,"Most frequent time slot",r.hours,[f"{i:02}:00 – {i+1:02}:00" for i in range(24)])]:
        idx=max(range(len(buckets)),key=lambda i:buckets[i]["n"])
        text(x,737,t(key),9,"#B2C8EA",False,220)
        text(x,758,names[idx]+"   ·   "+number(buckets[idx]["n"]),12,"#FFFFFF",True,222)
    c.showPage()
    start(2,"Geographical distribution")
    image,n,national=heatmap(r)
    title(153,"Metropolitan France" if national else "Accident density")
    if image is not None:
        c.drawImage(ImageReader(image),40,H-436,width=515,height=269)
    else:
        box(40,167,515,269)
        text(W/2,305,t("No valid coordinates"),14,MUTED,True,450,True)
    text(40,456,f'{t("On map")}   {number(n)}     •     {t("Geolocated")}   {number(len(r.points))}',9,INK,True,307)
    text(360,456,t("Low"),8,MUTED,False,38)
    for i,col in enumerate(["#1664D9","#0CC4FD","#30EFAA","#FFD944","#FF583D","#FF2A51"]):
        box(401+18*i,448,18,8,col,0)
    text(517,456,t("High"),8,MUTED,False,38)
    text(40,477,t("The map uses valid coordinates only. Tables include the entire selection."),9,MUTED)
    title(508,"Accident counts by department")
    table(522,["#",t("Department"),t("Accidents"),t("Fatal accidents"),t("Fatalities")],
          [[i+1,code+" · "+name,number(b["n"]),number(b[2]),number(b["deaths"])]
           for i,((code,name),b) in enumerate(r.ranking[:10])],[33,200,93,105,84],21)
    text(40,777,t("Counts are not adjusted for traffic or population."),9,MUTED)
    c.showPage()
    start(3,"People and models")
    title(155,"People by injury severity")
    table(173,[t("Severity"),t("Users"),"%"],
          [[t(key),number(r.totals[k]),f'{r.totals[k]/max(1,r.totals["users"]):.1%}'] for key,k in
           [("Killed","deaths"),("Hospitalized injured","serious"),("Slightly injured","slight"),("Uninjured","safe")]],
          [265,145,105],22)
    title(318,"Weather conditions")
    bars(344,[(t(ATM_LABELS.get(k,"Unknown")),n,BLUE) for k,n in r.weather.most_common(4)])
    title(459,"National model evaluation")
    text(40,482,t("National validation, October–December 2024. Filters do not apply."),9,MUTED)
    table(497,[t("Target"),t("Model"),"ROC-AUC","PR-AUC","Brier"],
          [[row[0],row[1],*row[3:6]] for row in r.scores() if row[2]==t("Yes")],
          [102,180,80,78,75],27)
    text(40,603,t("The first model estimates whether an accident occurs in a department in one hour."),10)
    text(40,627,t("The second estimates severity given that an accident has occurred."),10)
    box(40,657,515,105)
    text(54,685,t("Reading the figures"),12,BLUE,True)
    text(54,710,t("Accidents are classified by the most severe injury recorded."),10,INK,False,486)
    text(54,734,t("Compare these volumes with traffic counts before prioritising interventions."),10,INK,False,486)
    c.showPage()
    c.save()
    return out.getvalue()
