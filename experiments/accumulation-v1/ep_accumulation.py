"""EP shadow research: post-drawdown base and flow. No orders, no database writes."""
import csv, io, json, math, statistics as st, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

STEP=900000
SYMBOLS=('BTCUSDT','ETHUSDT','ZECUSDT','QNTUSDT','AAVEUSDT','UNIUSDT')
MONTHS=('10','11')
def mean(x): return sum(x)/len(x)
def pct(a,b): return (a/b-1)*100
def cmf(rows):
    v=sum(x[5] for x in rows)
    if not v: return None
    return sum(x[5]*(2*x[4]-x[2]-x[3])/(x[2]-x[3]) if x[2]>x[3] else 0 for x in rows)/v
def atr(rows):
    return mean([max(b[2]-b[3],abs(b[2]-a[4]),abs(b[3]-a[4])) for a,b in zip(rows, rows[1:])])
def inspect(rows):
    """Only last 40 closed M15 bars. Input: (openMs, open, high, low, close, baseVolume)."""
    if len(rows)<40: return None
    a=rows[-40:]
    if any(not all(math.isfinite(x) for x in r) or r[3]<=0 or r[2]<max(r[1],r[4]) or r[3]>min(r[1],r[4]) or r[5]<0 for r in a): return None
    if any(y[0]-x[0]!=STEP for x,y in zip(a,a[1:])): return None
    old,box=a[:-6],a[-6:]
    floor=min(x[3] for x in box); ceiling=max(x[2] for x in box)
    peak=max(x[2] for x in old[-26:])
    drawdown=pct(floor,peak)
    width=pct(ceiling,floor)
    base=drawdown<=-4 and width<=2.5 and min(x[3] for x in box[3:])>=min(x[3] for x in box[:3])
    cur,prev=cmf(a[-20:]),cmf(a[-25:-5])
    obv_delta=sum((1 if y[4]>x[4] else -1 if y[4]<x[4] else 0)*y[5] for x,y in zip(box,box[1:]))
    vol_old=mean([x[5] for x in a[-18:-6]])
    vratio=mean([x[5] for x in box])/vol_old if vol_old else None
    old_atr=atr(a[-19:-6]); ratio=atr(a[-7:])/old_atr if old_atr else None
    flow=cur is not None and prev is not None and cur-prev>=.05 and obv_delta>0
    filtered=base and flow and vratio is not None and vratio<=.85 and ratio is not None and ratio<=.85
    return dict(watch=base,filtered=filtered,drawdown=drawdown,width=width,cmf=cur,cmf_prev=prev,obv_delta=obv_delta,volume_ratio=vratio,atr_ratio=ratio,support=floor,resistance=ceiling)
def confirm(rows, i, watch):
    """Within eight subsequent closed bars. First close above original box + volume + CMF; invalidate below support."""
    for j in range(i+1,min(i+9,len(rows))):
        r=rows[j]
        if r[0]-rows[j-1][0]!=STEP or r[3]<watch['support']: return None
        v=mean([x[5] for x in rows[j-20:j]])
        c=cmf(rows[j-19:j+1])
        if r[4]>watch['resistance'] and v>0 and r[5]>=1.2*v and c is not None and c>0: return j
    return None
def evaluate(rows,i,n):
    future=rows[i+1:i+1+n]
    if len(future)!=n or any(y[0]-x[0]!=STEP for x,y in zip(rows[i:i+1+n],future)): return None
    entry=future[0][1]
    if entry<=0:return None
    order='none'
    for x in future:
        up=x[2]>=entry*1.03; dn=x[3]<=entry*.97
        if up or dn:
            order='ambiguous' if up and dn else 'target' if up else 'stop';break
    return dict(mfe=pct(max(x[2] for x in future),entry),mae=max(0,-pct(min(x[3] for x in future),entry)),net=pct(future[-1][4],entry)-.2,first=order)
def parse(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        lines=io.TextIOWrapper(z.open(z.namelist()[0]))
        out=[]
        for row in csv.reader(lines):
            try:
                t=int(row[0]); t=t//1000 if t>10**14 else t
                out.append((t,*map(float,row[1:6])))
            except (ValueError,IndexError):
                if row and row[0] not in ('open_time','Open time'): raise
        return out
def load(task):
    symbol,year,month=task
    url=f'https://data.binance.vision/data/spot/monthly/klines/{symbol}/15m/{symbol}-15m-{year}-{month}.zip'
    with urllib.request.urlopen(url,timeout=25) as r: rows=parse(r.read())
    expected=(31 if month=='10' else 30)*96
    start=int(datetime(int(year),int(month),1,tzinfo=timezone.utc).timestamp()*1000)
    if len(rows)!=expected or rows[0][0]!=start or any(y[0]-x[0]!=STEP for x,y in zip(rows,rows[1:])): raise ValueError(f'coverage {task}: {len(rows)} vs {expected}')
    return task,rows
def summarize(records):
    if not records:return {'n':0}
    return dict(n=len(records),mae=round(st.median(x['mae'] for x in records),4),mfe=round(st.median(x['mfe'] for x in records),4),net=round(mean([x['net'] for x in records]),4),target=sum(x['first']=='target' for x in records),stop=sum(x['first']=='stop' for x in records),ambiguous=sum(x['first']=='ambiguous' for x in records),no_barrier=sum(x['first']=='none' for x in records),mfe5=sum(x['mfe']>=5 for x in records))
def run():
    tasks=[(s,y,m) for s in SYMBOLS for y in ('2025','2026') for m in MONTHS]
    collected={}
    with ThreadPoolExecutor(max_workers=8) as pool:
        for task,data in pool.map(load,tasks): collected[task]=data
    print('coverage',sum(map(len,collected.values())),len(collected),'files',flush=True)
    for year in ('2025','2026'):
        all_results={}
        for symbol in SYMBOLS:
            rows=sum([collected[(symbol,year,m)] for m in MONTHS],[])
            events={k:[] for k in ('base','flow','confirmed_base','confirmed_flow')}
            last=-1000
            for i in range(39,len(rows)-104):
                w=inspect(rows[i-39:i+1])
                if not w or not w['watch'] or i-last<104:continue
                last=i
                # shared disjoint price-base episodes; preserve baseline even if filter is absent.
                events['base'].append(i)
                if w['filtered']:events['flow'].append(i)
                j=confirm(rows,i,w)
                if j is not None:
                    events['confirmed_base'].append(j)
                    if w['filtered']:events['confirmed_flow'].append(j)
            for k,indices in events.items():
                for n in (16,96):
                    values=[evaluate(rows,i,n) for i in indices]
                    values=[v for v in values if v is not None]
                    all_results.setdefault((k,n),[]).extend(values)
                    if symbol=='ZECUSDT':print(year,symbol,k,n,summarize(values))
        for (k,n),values in all_results.items():print(year,'ALL',k,n,summarize(values))
if __name__=='__main__':run()
