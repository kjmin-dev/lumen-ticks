# Price formats

```ts
chart.addSeries('candlestick', { minMove: 0.5, priceFormat: 'grouped' }); // 12,345.50
chart.addSeries('histogram', { priceScaleId: 'volume', priceFormat: 'compact' }); // 4.56M

const chart = createChart(element, {
	localization: {
		locale: 'de-DE', // 12.345,50 with `grouped`
		priceFormatter: (price, { decimals }) => `${price.toFixed(decimals)} €`,
	},
});
```

Each series supports three built-in `priceFormat` values:

| Format    | Example     | Description                                                                        |
| --------- | ----------- | ---------------------------------------------------------------------------------- |
| `plain`   | `12345.60`  | Default ungrouped number                                                           |
| `grouped` | `12,345.60` | Adds thousands separators (respecting `localization.locale` if set)                |
| `compact` | `4.56M`     | Abbreviates to K, M, B, and T (or locale-specific compact units when a locale set) |

`minMove` and `precision` control rounding and decimal places as usual. In `compact` mode, axis labels automatically show enough digits to distinguish neighboring ticks. A price axis inherits the format of its first series, while last-value labels, crosshair labels, and screen-reader output each use their own series' format.

## Custom price formatter

Set `localization.priceFormatter` to format every price across the chart yourself. It receives the price (already rounded to the tick size) along with `{ priceScaleId, minMove, decimals, format }`. Because it runs for every new label, keep it fast. Percentage and indexed scales display relative changes rather than prices, so they do not call `priceFormatter`.

Each price axis automatically widens to fit its longest measured label, so currency symbols and units will not clip.

`priceFormat` is included in [saved state](save-restore.md). Functions cannot be serialized to JSON, so `restoreState` keeps whatever `priceFormatter` is already configured on the chart.
