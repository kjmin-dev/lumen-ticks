# Series types

```ts
const bars = chart.addSeries('bar', { id: 'price', openVisible: true });
bars.setData(ohlc); // time, open, high, low, close

const equity = chart.addSeries('area', { color: '#2962ff', topColor: '#2962ff66', bottomColor: '#2962ff00' });
equity.setData(points); // time, value

const profit = chart.addSeries('baseline', { baseValue: 10_000 });
profit.setData(points);

const volume = chart.addSeries('histogram', {
	priceScaleId: 'volume',
	color: 'rgba(38, 166, 154, 0.5)',
	negativeColor: 'rgba(239, 83, 80, 0.5)',
	directionOf: 'price', // ID of the OHLC series whose up/down direction colors the bars
});
```

| Type          | Input data             | Appearance                                                                |
| ------------- | ---------------------- | ------------------------------------------------------------------------- |
| `candlestick` | open, high, low, close | Solid or hollow candles with optional borders                             |
| `bar`         | open, high, low, close | High–low vertical stem with a left tick for open and right tick for close |
| `line`        | single value           | Straight or stepped line; solid, dashed, or dotted                        |
| `area`        | single value           | Line with a vertical gradient fill down to the bottom of the pane         |
| `baseline`    | single value           | Line and fill split above and below `baseValue` with distinct colors      |
| `histogram`   | single value           | Vertical bars extending from `base`                                       |

`area` and `baseline` accept all line styling options (`lineWidth`, `lineStyle`, `lineType`, and crosshair marker settings). See `BarOptions`, `AreaOptions`, `BaselineOptions`, and the [Options reference](/reference/options/) for defaults.

## Area fill gradients

The area fill fades from `topColor` at the top of the pane to `bottomColor` at the bottom. Because the gradient is anchored to the pane rather than the data range, new highs do not shift the color of existing bars.

## Baseline behavior

`baseValue` does not force the price scale to stay anchored to it—if the visible range moves entirely above or below `baseValue`, only that side is shown. On a logarithmic scale, any `baseValue <= 0` sits below all positive prices, so the entire series renders in the upper colors.

## Coloring volume by bar direction

Set `directionOf` on a histogram to the `id` of a candlestick or bar series on the same chart. Each histogram bar uses `color` when the referenced bar closes at or above its open, and `negativeColor` when it closes below; its last-value label matches the latest bar. If the referenced series is hidden or removed, the histogram falls back to coloring bars relative to `base`. When zoomed out into aggregated buckets, each bucket uses its overall open-to-close direction.
