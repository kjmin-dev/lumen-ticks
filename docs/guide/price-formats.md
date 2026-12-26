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

A series names one of three formats in `priceFormat`:

| Format    | Example     |                                                                                         |
| --------- | ----------- | --------------------------------------------------------------------------------------- |
| `plain`   | `12345.60`  | The default                                                                             |
| `grouped` | `12,345.60` | Thousands separators, those of `localization.locale` if one is set                      |
| `compact` | `4.56M`     | Thousands (K), millions (M), billions (B) and trillions (T), or the units of the locale |

`minMove` and `precision` round the price and set its decimals as before; compact labels of an axis
have as many digits as it takes to tell neighbors apart. A price axis takes the format of the first
series on it, and value labels, the crosshair and the text for screen readers take that of their own
series.

## Your own formatter

`localization.priceFormatter` writes every price of the chart instead. It gets the price, rounded to
the tick size, and the id of the price scale, the tick size, the decimals and the format the chart
would have used. It is called for each new label, so keep it quick. The labels of a percentage or
indexed scale are not prices and are not handed to it.

An axis makes room for its longest label by its measured width, so units and symbols fit.

`priceFormat` is part of [saved state](save-restore.md). A function cannot be, so a restored chart
keeps the `priceFormatter` it has.
