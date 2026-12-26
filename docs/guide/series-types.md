# Series types

```ts
const bars = chart.addSeries('bar', { id: 'price', openVisible: true });
bars.setData(ohlc); // as for candles: time, open, high, low, close

const equity = chart.addSeries('area', { color: '#2962ff', topColor: '#2962ff66', bottomColor: '#2962ff00' });
equity.setData(points); // as for a line: time, value

const profit = chart.addSeries('baseline', { baseValue: 10_000 });
profit.setData(points);

const volume = chart.addSeries('histogram', {
	priceScaleId: 'volume',
	color: 'rgba(38, 166, 154, 0.5)',
	negativeColor: 'rgba(239, 83, 80, 0.5)',
	directionOf: 'price', // the id of the series whose bars tell the color
});
```

| Type          | Data                      | Drawn as                                                                     |
| ------------- | ------------------------- | ---------------------------------------------------------------------------- |
| `candlestick` | open, high, low and close | Candles, with a border or hollow if you like                                 |
| `bar`         | open, high, low and close | A stem from high to low, a tick left at the open and one right at the close  |
| `line`        | a value                   | A line, straight or in steps, solid, dashed or dotted                        |
| `area`        | a value                   | A line with the area below it filled, down to the edge of its pane           |
| `baseline`    | a value                   | A line around `baseValue`, in other colors above it than below, with an area |
| `histogram`   | a value                   | Bars from `base`                                                             |

`area` and `baseline` take every option of a line (`lineWidth`, `lineStyle`, `lineType`, the marker
at the crosshair). The options and their defaults are listed under
`BarOptions`, `AreaOptions`, `BaselineOptions` and the others.

## Colors of an area

The fill fades from `topColor` at the top of the pane to `bottomColor` at its bottom. It is laid over
the pane, not over the values, so a new high does not recolor the rest of the area.

## The base of a baseline

`baseValue` is not kept in view: a price range away from it shows one side only. On a logarithmic
scale, a base of zero or less lies below every price, so all of the series counts as above it.

## A volume in the colors of the bars

`directionOf` names a candlestick or bar series on the chart. The histogram takes `color` where that
series closed at or above its open, and `negativeColor` where it closed below; its value label
follows the last bar. While that series is hidden, or is not on the chart, the histogram is colored
by the side of its `base` as without the option. Zoomed out, a bucket of bars has the direction of
its open and close.
