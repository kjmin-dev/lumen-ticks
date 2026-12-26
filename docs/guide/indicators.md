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
// Chains: an indicator of another indicator's output.
const smoothed = strength.output().addIndicator('sma', { params: { period: 9 } });

fast.applyOptions({ params: { period: 21 } }); // recomputed in the background
bands.output('upper').applyOptions({ color: '#42a5f5' }); // style only
strength.output().lastValue(); // for a legend, NaN until computed
smoothed.remove();
```

Indicators run in the data engine: computed in the background after a load, a parameter change or
a prepend (after a prepend only as far as the new history changes them), and incrementally on every
tick, whose message carries the bar and the latest value of every indicator together. Their outputs are series on the main timeline, with levels of
detail like any other, drawn on the price pane as lines (MACD's histogram as a histogram) and
included in autoscale. While an indicator is being recomputed its old values stay on screen;
`chart.whenIdle()` resolves once the new ones are drawn.

An input reads a column of the source by default (`close`, or `high`, `low`, `close` for ATR and
Stochastic); pass `inputs: ['high']`, `inputs: [{ series: other, column: 'close' }]` or
`inputs: [someIndicator.output()]` to read something else. The columns are `time`, `open`, `high`,
`low`, `close`, `volume`, and three means of a bar's prices: `hl2` (high and low), `hlc3` (high, low
and close) and `ohlc4` (all four), so `inputs: ['hlc3']` averages typical prices. On a line or
histogram every price name reads its value. An input can also read trades or a book per bar,
`inputs: [{ series: trades, column: 'count' }]`: see
[indicators over marks](heatmap-scatter.md#indicators-over-marks).

Missing bars and the warm-up read as gaps (NaN). Values are deterministic: incremental updates give
the same bits as a full computation.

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

Exponential averages start from the simple average of their first `period` values, and RSI and ATR
smooth as Wilder did (an exponential average with weight 1 / `period`). `vwap` restarts at every
multiple of `anchor` milliseconds of UTC time, by default every UTC day, and never with 0. `offset`,
also in milliseconds, moves the restarts: `{ offset: 23 * 3_600_000 }` for a trading day that opens
at 23:00 UTC, or `{ anchor: 7 * 86_400_000, offset: 4 * 86_400_000 }` for weeks from Monday on (time 0
was a Thursday). It is a fixed offset and does not follow daylight saving time: a session that opens
at 17:00 in New York is at 22:00 UTC in winter and 21:00 in summer, so set it again when the clocks
change, or for the dates in view.

**On-balance volume** adds the volume of a bar that closes above the one before and takes away that of
one that closes below. It counts from the first bar loaded, which is 0, so prepending history moves
the whole line; its shape is what counts.

**CCI** is the distance of the typical price from its simple average, divided by 0.015 times the mean
absolute deviation of the window. It has no value where the window is flat.

**ADX** smooths the directional movements and the true range over `period` bars and their index over
`smoothing`, all as Wilder did, with each average starting from the simple one. A bar after a gap has
nothing to move from and is left out.

**Supertrend** is a stop `multiplier` average true ranges (Wilder's, over `period` bars) from the middle
of the bar. It only moves with the trend, and changes sides when a bar closes beyond it. `up` has a
value in a rising trend and `down` in a falling one, so each keeps its color; their last values are not
labeled on the axis, since one of them is always an old one. The first bar counts as falling.

**Parabolic SAR** starts with a rising trend when the second bar closes above the first, and never lies
inside the two bars before. Its line crosses the price at every turn; `lineStyle: 'dotted'` comes
closer to the usual row of dots.

**Keltner channels** lie `multiplier` average true ranges (as `atr`, over `atrPeriod` bars) around the
exponential average of their first input: `inputs: ['hlc3']` centers them on the typical price.

**MFI** counts a bar whose typical price equals the one before for neither side, and has no value where
a whole window is like that.

**Williams %R** (`wpr`) runs from -100 at the lowest low of the window to 0 at its highest high.

**Rate of change** is the difference to the value `period` bars back in percent of that value.

### What a correction costs

A tick costs about the same with every indicator. Correcting an older bar recomputes an indicator
from there on until its values no longer depend on that bar:

- With a window, that is at most the window later, and exponential and Wilder averages (`ema`,
  `rsi`, `macd`, `atr`, `adx`, `keltner`) forget a bar within a few thousand. This takes well under a
  millisecond for usual periods.
- `supertrend` and `sar` forget it once the trend has turned and their averages have, which is as soon
  on most data. With a `multiplier` so large that the trend hardly turns, it can take the whole
  history.
- `obv`, and `vwap` with `anchor: 0`, never forget a bar. Correcting one far back, removing the oldest
  or prepending history recomputes them over the whole history, in the background: 10 to 20 ms for a
  million bars.

## Histograms of your own data

A histogram series is also available for your own data, for example volume:
`chart.addSeries('histogram', { color: '#26a69a', negativeColor: '#ef5350', base: 0 })`.

## Independent indicator panes

Set a positive `paneWeight` on a named price scale to give its series a pane below the price chart.
The main pane has weight 1 by default. Named panes follow the order of the `priceScales` options.
This layout assigns half the height to price and a quarter each to RSI and volume.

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

Each pane fits its own price range. Pan, zoom and the vertical crosshair share the time axis.
Dragging a visible price axis scales that pane. Adjust its height at runtime with
`chart.priceScale('oscillator').applyOptions({ paneWeight: 0.75 })`. A weight of zero
returns the series to the main pane as an overlay. Saving and restoring the chart options
and series preserves the pane sizes and assignments.
