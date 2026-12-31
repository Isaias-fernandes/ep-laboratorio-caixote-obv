# Radar Ignition V2. Run: python -B experiments/ignition-v2-20261231.py
# Python 3 + numpy; archives in RAM, no writes/trades. Calibration: maximize 2025 harmonic mean (4h precision reaching 3% vs directional UTC 4h-block event coverage), min 50 alerts. Freeze winner and best VPIN-only candidate before 2026. Ablation uses same winning thresholds with VPIN forced. No funding/slippage beyond fixed 0.20% round-trip. VPIN is approximate M1 proportional allocation, not actual trades/L2.
import time,urllib.error,urllib.request,io,zipfile,csv,concurrent.futures,numpy as np,json
SYMS=['ZECUSDT','BTCUSDT','ETHUSDT','AAVEUSDT','UNIUSDT','NEARUSDT']
DAY=86400000
def dl(item):
 y,s,m=item
 u=f'https://data.binance.vision/data/futures/um/monthly/klines/{s}/1m/{s}-1m-{y}-{m}.zip'
 for attempt in range(4):
  try:
   with urllib.request.urlopen(u,timeout=45) as r: data=r.read()
   break
  except urllib.error.HTTPError as e:
   if e.code!=429 or attempt==3:raise
   time.sleep(10*(attempt+1))
 z=zipfile.ZipFile(io.BytesIO(data))
 rows=np.array([[float(x[i]) for i in (0,1,2,3,4,7,10)] for x in csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))) if x[0].isdigit()])
 assert len(rows)==(44640 if m=='10' else 43200),(s,y,m,len(rows))
 assert np.all(np.diff(rows[:,0])==60000)
 return y,s,m,rows
def bucket_vpin(a):
 # Equal notional buckets: target prior UTC day volume/50, reset partial bucket each UTC day.
 # Allocate each M1 trade-volume split proportionally; no within-minute order assumed.
 out=np.full(len(a),np.nan); hist=[]; fill=0.; signed=0.; target=0.
 prevday=None; daytotal=0.
 for i,(t,o,h,l,c,q,buy) in enumerate(a):
  day=int(t)//DAY
  if day!=prevday:
   target=daytotal/50 if prevday is not None else 0.
   fill=signed=daytotal=0.;prevday=day
  daytotal+=q
  if target>0 and q>0:
   ratio=(2*buy-q)/q; left=q
   while left>1e-6:
    k=min(left,target-fill); fill+=k;signed+=k*ratio;left-=k
    if fill>=target-1e-6:
     hist.append(abs(signed)/target);fill=signed=0.
   if len(hist)>=20:out[i]=np.mean(hist[-10:])-np.mean(hist[-20:-10])
 return out
def roll(x,n,stat):
 out=np.full(len(x),np.nan);w=np.lib.stride_tricks.sliding_window_view(x,n);out[n-1:]=stat(w,axis=1);return out
def shift(x,n):
 return np.r_[np.full(n,np.nan),x[:-n]]
def feat(a):
 p=bucket_vpin(a)
 z=a.reshape(-1,5,7)
 bars=np.column_stack((z[:,0,0],z[:,0,1],z[:,:,2].max(1),z[:,:,3].min(1),z[:,-1,4],z[:,:,5].sum(1),z[:,:,6].sum(1)))
 t,o,h,l,c,q,buy=bars.T
 r=np.r_[0,np.diff(np.log(c))]
 std=shift(roll(r,60,np.std),1)
 zz=np.divide(r,std,out=np.zeros_like(r),where=std>0)
 comp=shift(roll(r,12,np.std),1)/shift(roll(r,72,np.std),13)
 vol=roll(q,3,np.mean)/shift(roll(q,24,np.mean),3)
 flow=roll(2*buy-q,3,np.sum)/roll(q,3,np.sum)
 vpin=p[4::5]
 baseline=np.where((c>shift(roll(h,20,np.max),1))&(q>=1.5*shift(roll(q,20,np.mean),1)),1,np.where((c<shift(roll(l,20,np.min),1))&(q>=1.5*shift(roll(q,20,np.mean),1)),-1,0))
 return bars,zz,comp,vol,flow,vpin,baseline
def alerts(f,params,maxh=288):
 bars,z,comp,vol,flow,vpin,baseline=f
 if params is None: raw=baseline
 else:
  threshold,cc,vv,ff,require_vpin=params
  raw=np.zeros(len(z));up=dn=0.
  for i,v in enumerate(z):
   up=max(0,up+v-.25);dn=max(0,dn-v-.25)
   d=1 if up>=threshold else -1 if dn>=threshold else 0
   if d:
    up=dn=0.
    if comp[i]<=cc and vol[i]>=vv and d*flow[i]>=ff and (not require_vpin or vpin[i]>0):raw[i]=d
 last=-99; out=[]
 for i,d in enumerate(raw):
  # Restrict to full 24h forward window and complete initial warmup.
  if i<576 or i+maxh>=len(raw):continue
  if d and i-last>=12:out.append((i+1,int(d)));last=i
 return out
def metrics(f,al):
 b=f[0]; scores=[]
 for j,d in al:
  e=b[j,1]
  row=[]
  for n in [12,48,288]:
   w=b[j:j+n];high=np.max(w[:,2]);low=np.min(w[:,3])
   mfe=100*d*((high if d==1 else low)/e-1)
   mae=-100*d*((low if d==1 else high)/e-1)
   net=100*d*(w[-1,4]/e-1)-.2
   row.append([mfe,mae,net])
  scores.append(row)
 # Event coverage: nonoverlapping UTC 4-hour blocks; directional first hit of 3/5/10% from block open.
 # Same direction entry inside event's block before first-hit bar (entry <= hit-bar open).
 # Full warmup / forward eligibility identical to alerts.
 events={k:[] for k in [3,5,10]}
 for j in range(576,len(b)-288-48+1,48):
  base=b[j,1];w=b[j:j+48]
  for d in (1,-1):
   path=100*d*((w[:,2] if d==1 else w[:,3])/base-1)
   for k in events:
    ix=np.flatnonzero(path>=k)
    if len(ix):
     hit=j+ix[0]
     cand=[entry for entry,side in al if side==d and j<=entry<=hit]
     # Earliest detected alert entry before threshold-crossing bar begins; conservative 5m resolution.
     lead=(hit-min(cand))*5 if cand else None
     events[k].append(lead)
 return scores,events
def summary(data):
 scores=np.asarray([r for sc,ev in data for r in sc]); ev={k:[a for sc,e in data for a in e[k]] for k in [3,5,10]}
 result={'alerts':len(scores),'metrics':{},'coverage':{}}
 if len(scores):
  for i,h in enumerate(['1h','4h','24h']):
   x=scores[:,i,:];result['metrics'][h]={'MFE':round(float(np.median(x[:,0])),4),'MAE':round(float(np.median(x[:,1])),4),'mean_net':round(float(x[:,2].mean()),4),'precision':{k:round(float(np.mean(x[:,0]>=k)),4) for k in [3,5,10]}}
 for k,v in ev.items():
  a=[x for x in v if x is not None]
  result['coverage'][k]={'events':len(v),'caught':len(a),'coverage':round(len(a)/len(v),4) if v else None,'lead_min':float(np.median(a)) if a else None}
 return result
def train_score(s):
 p=s['metrics'].get('4h',{}).get('precision',{}).get(3,0);r=s['coverage'][3]['coverage'] or 0
 return 2*p*r/(p+r) if p+r and s['alerts']>=50 else 0
if __name__=='__main__':
 options=[(k,c,v,f,vp) for k in [3.,5.] for c in [.85,1.] for v in [1.2,1.5] for f in [.1,.2] for vp in [False,True]]
 params=None
 for y in ['2025','2026']:
  with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
   data=list(pool.map(dl,[(y,s,m) for s in SYMS for m in ['10','11']]))
  features={s:feat(np.concatenate([r for yy,ss,m,r in data if ss==s])) for s in SYMS}
  print('DATA',y,'minutes',sum(len(r) for yy,s,m,r in data),flush=True)
  def evaluate(params):
   return summary([metrics(f,alerts(f,params)) for f in features.values()])
  base=evaluate(None)
  if y=='2025':
   ranked=sorted([(train_score(s),p,s) for p in options for s in [evaluate(p)]],key=lambda r:r[0],reverse=True)
   score,params,train=ranked[0];vp_params=next(p for score,p,s in ranked if p[-1]);print('CALIBRATION',json.dumps({'selected':params,'score':score,'alternatives':len(ranked),'runnerup':ranked[1][0],'vp_params':vp_params}),flush=True)
  print('RESULT',json.dumps({'year':y,'baseline':base,'radar':evaluate(params),'params':params,'vpin_same_thresholds':evaluate((*params[:-1],True)),'vpin_2025_calibrated':evaluate(vp_params)}),flush=True)
  print('ZEC',json.dumps({'year':y,'baseline':summary([metrics(features['ZECUSDT'],alerts(features['ZECUSDT'],None))]),'radar':summary([metrics(features['ZECUSDT'],alerts(features['ZECUSDT'],params))]),'vpin_same_thresholds':summary([metrics(features['ZECUSDT'],alerts(features['ZECUSDT'],(*params[:-1],True)))]),'vpin_2025_calibrated':summary([metrics(features['ZECUSDT'],alerts(features['ZECUSDT'],vp_params))])}),flush=True)

# Independent December 30 holdout; date 31 archive not yet published at execution.
if __name__=='__main__':
 import datetime,time
 chunks=[]
 for d in [27,28,29,30]:
  u=f'https://data.binance.vision/data/futures/um/daily/klines/ZECUSDT/1m/ZECUSDT-1m-2026-12-{d}.zip'
  for attempt in range(4):
   try:
    with urllib.request.urlopen(u,timeout=45) as r: raw=r.read()
    break
   except urllib.error.HTTPError as e:
    if e.code!=429 or attempt==3: raise
    time.sleep(10*(attempt+1))
  z=zipfile.ZipFile(io.BytesIO(raw));a=np.array([[float(x[i]) for i in (0,1,2,3,4,7,10)] for x in csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))) if x[0].isdigit()])
  assert len(a)==1440 and np.all(np.diff(a[:,0])==60000)
  chunks.append(a)
 f=feat(np.concatenate(chunks));b=f[0]
 cut=3*288
 print('DEC30 range',float(b[cut:,2].max()),float(b[cut:,3].min()),float(b[cut,1]),float(b[-1,4]))
 for label,p in [('baseline',None),('radar',(3.,1.,1.2,.1,False)),('vpin_same',(3.,1.,1.2,.1,True))]:
  al=[(i,d) for i,d in alerts(f,p,maxh=1) if i>=cut]
  print(label,'alerts',len(al))
  for i,d in al:
   e=b[i,1]
   vals=[]
   for n in [12,48,288]:
    if i+n>len(b):vals.append(None);continue
    w=b[i:i+n];vals.append([round(100*d*((w[:,2].max() if d==1 else w[:,3].min())/e-1),3),round(-100*d*((w[:,3].min() if d==1 else w[:,2].max())/e-1),3),round(100*d*(w[-1,4]/e-1)-.2,3)])
   print(datetime.datetime.fromtimestamp(b[i,0]/1000,datetime.timezone.utc).isoformat(),d,e,vals)
