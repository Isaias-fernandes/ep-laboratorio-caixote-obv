# Exploratory event-risk audit, read-only. Python 3.9+ stdlib.
# Data fetched from public Binance spot API in memory; no historical rows saved.
# Official dates: https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm
# Matched controls: same New York time and weekday, +/- 7 days.
# Not a directional trade strategy and not a claim of causality.
import urllib.request,json,datetime as dt,concurrent.futures,statistics
from zoneinfo import ZoneInfo
D={2025:['01-29','03-19','05-07','06-18','07-30','09-17','10-29','12-10'],2026:['01-28','03-18','04-29','06-17','07-29','09-16','10-28','12-09']}
ASSETS=['BTCUSDT','ETHUSDT','ZECUSDT','AAVEUSDT','UNIUSDT','NEARUSDT']
NY=ZoneInfo('America/New_York')
def fetch(task):
    y,d,s,offset=task
    t=dt.datetime.fromisoformat(f'{y}-{d}T14:00:00').replace(tzinfo=NY)+dt.timedelta(days=offset)
    st=int(t.timestamp()*1000)
    url=f'https://api.binance.com/api/v3/klines?symbol={s}&interval=5m&startTime={st}&endTime={st+4*3600000-1}&limit=48'
    try:
        with urllib.request.urlopen(url,timeout=15) as r:a=json.load(r)
        if len(a)!=48 or any(int(x[0])!=st+i*300000 for i,x in enumerate(a)):raise ValueError('coverage')
        a=[[float(x[i]) for i in [1,2,3,4,7]] for x in a];o=a[0][0];out={}
        for n in [12,48]:
            b=a[:n];hi=max(x[1] for x in b);lo=min(x[2] for x in b)
            out[n]={'range':100*(hi-lo)/o,'absret':100*abs(b[-1][3]/o-1),'ret':100*(b[-1][3]/o-1),'vol':sum(x[4] for x in b),'exc':100*max(hi/o-1,1-lo/o)}
        return task,out
    except Exception as e:return task,str(e)
def main():
    tasks=[(y,d,s,k) for y,ds in D.items() for d in ds for s in ASSETS for k in (-7,0,7)]
    # Keep concurrency modest, report rather than retry rate-limited or incomplete windows.
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:res=dict(ex.map(fetch,tasks))
    errors=[(x,v) for x,v in res.items() if isinstance(v,str)]
    print(json.dumps({'requested':len(tasks),'errors':errors}))
    for y in D:
        for n in [12,48]:
            usable=[(d,s) for d in D[y] for s in ASSETS if all(isinstance(res[y,d,s,k],dict) for k in(-7,0,7))]
            for asset in ['ALL','BTCUSDT','ZECUSDT']:
                pairs=[(d,s) for d,s in usable if asset=='ALL' or s==asset]
                if not pairs:continue
                out=[res[y,d,s,0][n] for d,s in pairs]
                ctl=[{f:(res[y,d,s,-7][n][f]+res[y,d,s,7][n][f])/2 for f in out[0]} for d,s in pairs]
                med=lambda a:round(statistics.median(a),4)
                print(json.dumps({'year':y,'minutes':n*5,'asset':asset,'n':len(pairs),
                    'median_range_event':med([x['range'] for x in out]),'median_range_control':med([x['range'] for x in ctl]),
                    'median_abs_return_event':med([x['absret'] for x in out]),'median_abs_return_control':med([x['absret'] for x in ctl]),
                    'volume_ratio_median':med([x['vol']/c['vol'] for x,c in zip(out,ctl) if c['vol']>0]),
                    'larger_range':sum(x['range']>c['range'] for x,c in zip(out,ctl)),
                    'event_3pct_excursion':sum(x['exc']>=3 for x in out),'control_mean_excursion_3pct':sum(x['exc']>=3 for x in ctl),
                    'positive_close':sum(x['ret']>0 for x in out)}))
if __name__=='__main__':main()
