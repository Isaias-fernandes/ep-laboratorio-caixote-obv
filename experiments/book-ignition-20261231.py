# Exploratory, read-only. Run with Python 3, pandas and numpy. Downloads verified public archives into memory only.
# ±1% notional imbalance and persistence are proxies, NOT OFI or observed absorption.
# Small paired dates, no calibration on 2026, no production writes/orders. Episode lead is to target crossing, not origin.
import io,zipfile,urllib.request,concurrent.futures,pandas as pd,numpy as np
SYMS=['BTCUSDT','ZECUSDT']; YEARS=[2025,2026]; BASE='https://data.binance.vision/data/futures/um/'
def read(url):
 for i in range(1):
  try:
   z=zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(url,timeout=8).read())); return pd.read_csv(z.open(z.namelist()[0]))
  except Exception as e: err=str(e)
 raise RuntimeError(err+' '+url)
def day(job):
 sym,y,d=job; date=f'{y}-11-{d:02d}'
 try:
  a=read(f'{BASE}daily/bookDepth/{sym}/{sym}-bookDepth-{date}.zip')
  a=a.loc[a.percentage.abs().eq(1),['timestamp','percentage','notional']]
  p=a.pivot(index='timestamp',columns='percentage',values='notional').dropna(); p.index=pd.to_datetime(p.index,utc=True)
  im=(p[-1]-p[1])/(p[-1]+p[1]); b=im.resample('5min').agg(['mean','count','last']); b['pos']=im.gt(.05).resample('5min').mean(); b['neg']=im.lt(-.05).resample('5min').mean()
  return sym,y,b,len(im),None
 except Exception as e:return sym,y,None,0,str(e)
def candles(sym,y):
 a=read(f'{BASE}monthly/klines/{sym}/5m/{sym}-5m-{y}-11.zip'); 
 a.index=pd.to_datetime(a.open_time,unit='ms',utc=True)
 return a
def calc(a,b):
 a=a.join(b.rename(columns={'count':'book_count'})); a['flow']=2*a.taker_buy_quote_volume/a.quote_volume-1
 a['rv']=a.quote_volume/a.quote_volume.shift().rolling(24).median()
 a['atr']=(a.high-a.low).rolling(12).mean()/a.close
 a['price_change']=a.close/a.close.shift(3)-1
 a['h']=a.high.shift().rolling(12).max();a['l']=a.low.shift().rolling(12).min()
 a['signed']=np.where((a.close>a.h)&(a.rv>1.2),1,np.where((a.close<a.l)&(a.rv>1.2),-1,0))
 a['aggr']=np.where((a.signed*a.flow>.08),a.signed,0)
 a['book']=np.where((a['mean']>.10)&(a.pos>.65)&(a['book_count']>=4),1,np.where((a['mean']<-.10)&(a.neg>.65)&(a['book_count']>=4),-1,0))
 a['bookfilter']=np.where(a.aggr==a.book,a.aggr,0)
 # prebreak alerts: price still inside 1h channel, pressure sign and persistence for 2 bars, volume and direction flow, low volatility relative to earlier 12h
 a['ignition']=np.where((a.book==a.book.shift())&(a.book*a.flow>.08)&(a.rv>=1.0)&(a.close<=a.h)&(a.close>=a.l)&(a.atr<a.atr.shift().rolling(144).median()),a.book,0)
 return a
def run(a,field):
 h,l,o,c=[a[k].to_numpy(float) for k in ['high','low','open','close']];sig=a[field].to_numpy(); n=len(a); rows=[];alerts=[];last=-100
 for i in range(144,n-289):
  s=sig[i]
  if not s or i-last<12 or a['book_count'].iloc[i]<4:continue
  last=i; e=o[i+1];alerts.append((i+1,s))
  for w in [12,48,288]:
   f=((h[i+1:i+1+w]/e-1) if s>0 else (1-l[i+1:i+1+w]/e))*100
   ad=((1-l[i+1:i+1+w]/e) if s>0 else (h[i+1:i+1+w]/e-1))*100
   net=s*(c[i+w]/e-1)*100-.2
   rows.append((w,s,ad.max(),f.max(),net,*[float(f.max()>=t) for t in [3,5,10]]))
 # fixed 4h origin events, first bar in non-overlapping windows where future reaches threshold, lead to hit from earliest alert within 60m pre-origin through crossing
 events=[]
 for t in [3,5,10]:
  for s in [1,-1]:
   i=144
   while i<n-289:
    e=o[i]; f=((h[i:i+48]/e-1) if s>0 else (1-l[i:i+48]/e))*100
    hit=np.where(f>=t)[0]
    if len(hit):
     j=i+int(hit[0]); matches=[k for k,d in alerts if i-12<=k<=j and d==s]
     events.append((t,s,bool(matches),5*(j-min(matches)) if matches else np.nan));i=j+1
    else:i+=1
 return rows,events
jobs=[(s,y,d) for s in SYMS for y in YEARS for d in range(1,4)]
D={}
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as e:
 for s,y,b,n,err in e.map(day,jobs):
  if err:print('MISSING',s,y,err,flush=True)
  else:D.setdefault((s,y),[]).append((b,n))
print('DOWNLOAD',[(k,len(v),sum(n for _,n in v)) for k,v in D.items()],flush=True)
allrows={};allev={}
for (s,y),v in D.items():
 b=pd.concat([b for b,_ in v]).sort_index();a=calc(candles(s,y).iloc[:3*288],b);print('COVER',s,y,len(a),sum(a['book_count']>=4),flush=True)
 for f in ['signed','aggr','bookfilter','ignition']:
  r,e=run(a,f);allrows.setdefault((y,f),[]).extend(r);allev.setdefault((y,f),[]).extend(e)
for (y,f),r in allrows.items():
 q=pd.DataFrame(r,columns=['w','s','mae','mfe','net','t3','t5','t10'])
 if q.empty:continue
 print('PERF',y,f,q.groupby('w').agg(n=('net','size'),mae=('mae','median'),mfe=('mfe','median'),net=('net','mean'),t3=('t3','mean'),t5=('t5','mean'),t10=('t10','mean')).round(3).to_string(),flush=True)
 q=pd.DataFrame(allev[y,f],columns=['target','s','coverage','lead'])
 print('EVENTS',y,f,q.groupby('target').agg(n=('coverage','size'),covered=('coverage','sum'),median_lead_min=('lead','median')).to_string(),flush=True)
