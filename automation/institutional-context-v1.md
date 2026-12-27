# EP Institutional Context V1 (experimental)

Three independent observers: **regime H1/H4**, **entry quality**, **relative strength against BTC**. No orders, official motor changes, model A/B changes, network calls, or storage dependencies. Integrator may write the resulting observational records only to TiDB. These are provisional heuristics, not probabilities, achieved returns, or live execution signals.

## Integration

```js
import { collectInstitutionalContext } from './institutional-context-v1.mjs';

const reading=collectInstitutionalContext({
  symbol:'ETHUSDT',
  raw: {'5m': assetM5, '15m': assetM15, '1h': assetH1, '4h': assetH4},
  sources: {'5m':'BINANCE_DATA','15m':'BINANCE_DATA','1h':'BINANCE_DATA','4h':'BINANCE_DATA'},
  btcRaw: {'1h': btcH1, '4h': btcH4},
  btcSources: {'1h':'BINANCE_DATA','4h':'BINANCE_DATA'},
  observedAt: new Date().toISOString(), // actual current observation/decision time, not candle timestamp
  baselineByTf: {'5m':'BUY','15m':'SELL'}, // optional same-candle baseline, not inferred
  intervals: ['5m','15m','1h','4h']
});
// reading.records → existing /ingest/h1 signal batch, TiDB (no Supabase)
// reading.regime, reading.entryQuality, reading.relativeStrength also available directly
```

Each candle: `{t:epoch ms open timestamp,o,h,l,c,v}`, sorted, contiguous, aligned to UTC timeframe. Only bars closed by observedAt are used. Last closed candle must equal the expected most recent closed candle; gaps, malformed candles, nonmonotonic timestamps, unknown source/insufficient history yield explicit abstention. Missing H4 remains missing; no H1 aggregation fallback. Supply 60+ H1/H4 (regime), 49 H1 and 7 H4 (relative strength), 36+ for entry per interval. H4 cached candles may be reused while still the latest fully closed bar, with real acquisition timestamp and source preserved by integration. Do not re-label cache collection time or backfill missed early observations. The relative comparison only accepts known same-venue spot feeds (`BINANCE`, `BINANCE_DATA`, `BINANCE_SPOT`, `OKX`, `OKX_SPOT`); a generic shared cache lacks venue provenance and abstains.

## Observers and provisional thresholds

- **EP_REGIME_V1**: EMA20 vs EMA50 separation measured in ATR14 units, threshold ±0.35 ATR, positive/negative EMA20 slope (6 bars) and close on same side of EMA20. Both H1 and H4 must align for UP/DOWN. Both range → RANGE, discordance → TRANSITION, any missing → UNKNOWN. Stress if ATR% ≥1.8× past 30 ATR% median AND ≥1.5%, or last close shock ≥3× previous ATR. Stress/unknown/transition abstain. The collector also applies BTC market-context abstention for BTC stress/unknown/transition; preserves raw asset regime for ablation. RANGE is study-only; no forced countertrend trade.
- **EP_ENTRY_QUALITY_V1**: causal 20-bar resistance/support levels excluding current bar, previous breakout search within 3 completed bars, wick/failure detection, 1.8 ATR extension or 2.5 ATR latest shock late-entry veto. Early pressure needs within 0.65 ATR before breakout, compression (recent/older range ≤0.9), volume≥1.2× prior 20 and signed positive OBV3/10 candle proxy. Breakout confirmed requires directional candle, OBV3/10 and volume; continuation requires preserved level and directional candle/OBV. Both direction candidates conflict → abstain. **OBV/volume are candle proxies, not live CVD or order book.** Lag budgets (M1/M5/M15/M30/H1/H4): 60/180/300/300/600/900 seconds respectively. Raw candidate, optional baseline PASS/VETO/UNAVAILABLE, and regime-gated candidate all remain separate so later evaluation can compare without modifying the baseline.
- **EP_RELATIVE_STRENGTH_V1**: relative price ratio `(assetEnd/assetStart)/(btcEnd/btcStart)-1`, same venue and exact synchronized timestamp; H1 six-hour ±0.4% and H1 24-hour ±1% excess, corroborated by H4 24-hour ±1%. Outputs STRONG/WEAK/NEUTRAL/REFERENCE/UNKNOWN. This is a relative-strength observation, not a paired transaction or forecast. BTC itself is reference only.

## Storage contract

Produced rows match existing signal ingestion shape, with `status: OBSERVATION | ABSTAIN`, `score:0`, distinct experiment patterns, `data.actualObservedAt` and `data.candleTime`. An event key deduplicates the pattern/symbol/interval/candle; each actual observedAt creates a separate immutable receipt ID. Missing candle uses observation timestamp in mandatory outer candle_time but null explicit inner candleTime. Repeated observations of one candle are not independent signals/episodes. If a baseline is supplied, align it by candle time; never attach a later baseline retroactively. Result fields are **observations only** until separate prospective outcome tracking uses the real first full candle opening after observation, excludes gaps, accounts for fees/funding/slippage and avoids counting overlapping signals as independent trades. No live edge is claimed.

Run: `node --test automation/institutional-context-v1.test.mjs`.
