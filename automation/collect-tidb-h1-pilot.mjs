const HOUR_MS = 3_600_000;
const BINANCE = ['HYPE', 'WLFI', 'TRUMP', 'USDC', 'RLUSD'];
const OKX = ['LIT', 'OKB', 'RE', 'XAUT', 'USDG'];
const observedAt = new Date();
const latestClosed = Math.floor(observedAt.getTime() / HOUR_MS) * HOUR_MS - HOUR_MS;

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function collect(asset, binance) {
  const symbol = asset + 'USDT';
  const url = binance
    ? `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1h&limit=100`
    : `https://www.okx.com/api/v5/market/candles?instId=${asset}-USDT&bar=1H&limit=100`;
  const payload = await fetchJson(url);
  const rows = binance ? payload : payload.code === '0' ? payload.data : null;
  if (!Array.isArray(rows)) throw new Error('Invalid market data response');
  const closed = rows
    .filter(row => Number(row[0]) <= latestClosed && (binance || row[8] === '1'))
    .sort((left, right) => Number(left[0]) - Number(right[0]));
  if (closed.length < 96 || Number(closed.at(-1)[0]) !== latestClosed) {
    throw new Error('Missing recent closed H1 candles');
  }

  const candles = closed.slice(-96).map(row => {
    const [time, open, high, low, close, volume] = row.slice(0, 6).map(Number);
    if (![time, open, high, low, close, volume].every(Number.isFinite) ||
        time % HOUR_MS || low <= 0 || low > Math.min(open, close) ||
        high < Math.max(open, close) || volume < 0) {
      throw new Error('Invalid H1 candle');
    }
    return { symbol, time, open, high, low, close, volume };
  });

  for (let index = 1; index < candles.length; index++) {
    if (candles[index].time - candles[index - 1].time !== HOUR_MS) {
      throw new Error('Gap in H1 candles');
    }
  }

  const recent = candles.slice(-3);
  return recent.map((candle, index) => {
    const end = candles.length - recent.length + index + 1;
    const history = candles.slice(0, end);
    const ema20 = history.slice(1).reduce(
      (ema, previous) => ema + (previous.close - ema) * (2 / 21),
      history[0].close,
    );
    const { time, ...prices } = candle;
    return { ...prices, candleTime: new Date(time).toISOString(), ema20 };
  });
}

const token = process.env.EP_SIGNAL_INGEST_TOKEN;
if (!token) throw new Error('EP_SIGNAL_INGEST_TOKEN is missing');
const sources = [...BINANCE.map(asset => [asset, true]), ...OKX.map(asset => [asset, false])];
const results = await Promise.allSettled(sources.map(([asset, binance]) => collect(asset, binance)));
const candles = [];
let failed = 0;

for (const [index, result] of results.entries()) {
  if (result.status === 'fulfilled') {
    candles.push(...result.value);
  } else {
    failed++;
    console.error(sources[index][0], result.reason.message);
  }
}

if (candles.length) {
  const receipt = await fetchJson('https://ep-whale-api.isaiasf59.workers.dev/ingest/h1', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'ep-lab-h1-v1', observedAt: observedAt.toISOString(), candles, signals: [] }),
  });
  if (!receipt.ok || receipt.storedCandles !== candles.length) {
    throw new Error('Unexpected TiDB acknowledgement');
  }
  console.log(`TiDB acknowledged ${candles.length} candles for ${sources.length - failed} assets`);
}
if (failed) process.exitCode = 1;
