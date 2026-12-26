# Indicators

```ts
const candles = chart.addSeries('candlestick');
candles.setData({ time, open, high, low, close, volume });

const fast = candles.addIndicator('ema', { params: { period: 12 } });
const bands = candles.addIndicator('bollinger', {
	params: { period: 20, multiplier: 2 },
	outputs: { middle: { color: '#ffa726', lineStyle: 'dashed' } },
});
const strength = candles.addIndicator('rsi');
// Chain an indicator onto another indicator's output.
const smoothed = strength.output().addIndicator('sma', { params: { period: 9 } });

fast.applyOptions({ params: { period: 21 } }); // recomputed in the background
bands.output('upper').applyOptions({ color: '#42a5f5' }); // style update only
strength.output().lastValue(); // for a legend; NaN until computed
smoothed.remove();
```

Indicators run inside the data engine. They compute in the background after initial loads, parameter changes, or prepends (recomputing only as far forward as the prepended history affects them), and update incrementally on every tick alongside the latest bar in one patch.

Indicator outputs behave like normal series on the main timeline: they get automatic levels of detail, render on the price pane as lines (except MACD's histogram), and participate in autoscale. While an indicator is recomputing, its previous values stay on screen; `await chart.whenIdle()` resolves once the updated values are painted.

By default, each indicator reads the expected columns from its source series (typically `close`, or `high`, `low`, `close` for ATR and Stochastic). Override inputs with `inputs: ['high']`, `inputs: [{ series: other, column: 'close' }]`, or `inputs: [someIndicator.output()]`. Supported bar columns are `time`, `open`, `high`, `low`, `close`, `volume`, and three bar averages: `hl2` (high + low), `hlc3` (typical price), and `ohlc4` (all four). On line or histogram series, any price column name reads the series value. You can also feed mark series into indicators—for example `inputs: [{ series: trades, column: 'count' }]`—see [Indicators over marks](heatmap-scatter.md#indicators-over-marks).

Missing bars and warm-up periods produce `NaN` gaps. Incremental tick updates are bit-identical to a full recomputation.

## Built-in indicators

| Name         | Default inputs                           | Parameters (defaults)                         | Outputs                       |
| ------------ | ---------------------------------------- | --------------------------------------------- | ----------------------------- |
| `sma`        | `close`                                  | `period` 20                                   | `value`                       |
| `ema`        | `close`                                  | `period` 20                                   | `value`                       |
| `wma`        | `close`                                  | `period` 20                                   | `value`                       |
| `rsi`        | `close`                                  | `period` 14                                   | `value`                       |
| `macd`       | `close`                                  | `fast` 12, `slow` 26, `signal` 9              | `macd`, `signal`, `histogram` |
| `bollinger`  | `close`                                  | `period` 20, `multiplier` 2                   | `upper`, `middle`, `lower`    |
| `atr`        | `high`, `low`, `close`                   | `period` 14                                   | `value`                       |
| `stochastic` | `high`, `low`, `close`                   | `kPeriod` 14, `kSmooth` 1, `dPeriod` 3        | `k`, `d`                      |
| `vwap`       | `high`, `low`, `close`, `volume`, `time` | `anchor` 86400000, `offset` 0                 | `value`                       |
| `highest`    | `high`                                   | `period` 20                                   | `value`                       |
| `lowest`     | `low`                                    | `period` 20                                   | `value`                       |
| `obv`        | `close`, `volume`                        |                                               | `value`                       |
| `cci`        | `hlc3`                                   | `period` 20                                   | `value`                       |
| `adx`        | `high`, `low`, `close`                   | `period` 14, `smoothing` 14                   | `adx`, `plusDi`, `minusDi`    |
| `supertrend` | `high`, `low`, `close`                   | `period` 10, `multiplier` 3                   | `up`, `down`                  |
| `sar`        | `high`, `low`, `close`                   | `start` 0.02, `increment` 0.02, `maximum` 0.2 | `value`                       |
| `keltner`    | `close`, `high`, `low`, `close`          | `period` 20, `multiplier` 2, `atrPeriod` 10   | `upper`, `middle`, `lower`    |
| `mfi`        | `hlc3`, `volume`                         | `period` 14                                   | `value`                       |
| `wpr`        | `high`, `low`, `close`                   | `period` 14                                   | `value`                       |
| `roc`        | `close`                                  | `period` 9                                    | `value`                       |

### Implementation notes

- **EMA, RSI, and ATR:** Exponential moving averages seed from the simple average of their first `period` values. RSI and ATR use Wilder smoothing (an EMA with weight `1 / period`).
- **VWAP:** Resets every `anchor` milliseconds of UTC time (default: 1 UTC day; `0` disables resets). `offset` (in ms) shifts the reset point—for example, `{ offset: 23 * 3_600_000 }` for a 23:00 UTC session open, or `{ anchor: 7 * 86_400_000, offset: 4 * 86_400_000 }` for weekly resets starting Monday (since epoch 0 was a Thursday). Because `offset` is a fixed UTC shift rather than a time-zone rule, update it when daylight saving time changes if you track a local session (e.g., 17:00 New York is 22:00 UTC in winter and 21:00 UTC in summer).
- **OBV (On-Balance Volume):** Adds volume on up closes and subtracts it on down closes, starting at `0` on the first loaded bar. Prepending older history shifts the absolute baseline while preserving the curve's shape.
- **CCI:** Measures how far typical price sits from its SMA, divided by `0.015` times the window's mean absolute deviation. Produces `NaN` when the window is flat.
- **ADX:** Smooths directional movement and true range over `period` bars, then smooths DX over `smoothing` bars using Wilder smoothing seeded from simple averages. Bars immediately following a gap are skipped because they have no prior bar to diff against.
- **Supertrend:** Plots a trailing stop `multiplier` ATRs (Wilder, over `period` bars) from the bar midpoint, flipping sides when a bar closes past it. `up` is populated during uptrends and `down` during downtrends so each trend keeps its own color; their last-value axis labels are omitted because one of the two is always stale. The first bar starts in a downtrend.
- **Parabolic SAR:** Starts in an uptrend if the second bar closes above the first, and stays outside the previous two bars. Because it plots as a continuous line across reversals, use `lineStyle: 'dotted'` for a traditional dotted appearance.
- **Keltner channels:** Plot `multiplier` ATRs (over `atrPeriod` bars) above and below an EMA of the first input. Pass `inputs: ['hlc3']` to center the channel on typical price.
- **MFI:** Ignores bars whose typical price equals the previous bar, and outputs `NaN` if every bar in the window is unchanged.
- **Williams %R (`wpr`):** Ranges from `-100` (at the window's lowest low) to `0` (at its highest high).
- **Rate of Change (`roc`):** Percentage difference between the current value and the value `period` bars earlier.

### Recomputation cost on historical edits

Live ticks cost roughly the same across all indicators. When you correct an older bar, the engine only recomputes forward until the output converges:

- **Windowed and exponential indicators:** Windowed indicators stop after one window; exponential and Wilder-smoothed indicators (`ema`, `rsi`, `macd`, `atr`, `adx`, `keltner`) converge within a few thousand bars—typically well under 1 ms.
- **Trend-following indicators (`supertrend`, `sar`):** Converge once the trend flips and the underlying averages settle. With an unusually large `multiplier` where the trend rarely flips, this can span the full history.
- **Unbounded cumulative indicators (`obv`, `vwap` with `anchor: 0`):** Every bar depends on all earlier bars, so correcting old history, deleting the oldest bars, or prepending data recomputes the entire series in the background (about 10–20 ms for 1 million bars).

## Custom histogram series

You can also add a standalone histogram series for data like volume:

`chart.addSeries('histogram', { color: '#26a69a', negativeColor: '#ef5350', base: 0 })`.

## Independent indicator panes

Give a named price scale a positive `paneWeight` to place its series in a separate pane below the main chart. The main pane defaults to weight `1`, and named panes appear in the order listed in `priceScales`. The example below gives half the height to price and a quarter each to RSI and volume:

```ts
chart.applyOptions({
	priceScales: {
		oscillator: { paneWeight: 0.5, visible: true },
		volume: { paneWeight: 0.5, visible: true },
	},
	crosshair: { mode: 'nearest' },
});
candles.addIndicator('rsi', { priceScaleId: 'oscillator' });
const volume = chart.addSeries('histogram', { priceScaleId: 'volume' });
```

Each pane autoscales independently while sharing the time axis, pan/zoom, and vertical crosshair line. Dragging a pane's price axis scales only that pane. You can resize a pane at runtime with `chart.priceScale('oscillator').applyOptions({ paneWeight: 0.75 })`, or set `paneWeight: 0` to move its series back to the main pane as an overlay. Pane weights and assignments are preserved by `saveState` and `restoreState`.
