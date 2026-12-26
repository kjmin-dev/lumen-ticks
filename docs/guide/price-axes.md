# Price axes

```ts
const chart = createChart(element, {
	// The default scale (`default`), used by series that do not specify `priceScaleId`.
	priceScale: { mode: 'logarithmic' },
	// Additional named scales. Without `visible: true`, a scale acts as an overlay with no axis.
	priceScales: {
		compare: { visible: true, position: 'left', mode: 'percentage' },
		volume: { scaleMargins: { top: 0.8, bottom: 0 } },
	},
});
const candles = chart.addSeries('candlestick', { minMove: 0.25 }); // price tick size
const other = chart.addSeries('line', { priceScaleId: 'compare' });
chart.addSeries('histogram', { priceScaleId: 'volume', color: '#26a69a80' });
candles.addIndicator('rsi', { priceScaleId: 'oscillator' }); // separate overlay scale

other.applyOptions({ priceScaleId: 'default' }); // move a series to another scale at any time
chart.priceScale('compare').applyOptions({ invertScale: true });
const y = candles.priceToCoordinate(101.25); // CSS pixels from the top of the plot, or null
```

## Scale modes and interaction

Every price scale supports four modes:

- `normal`: linear price spacing (default).
- `logarithmic`: equal percentage ratios take equal vertical space; prices `<= 0` are omitted.
- `percentage`: shows each series' percentage change relative to its first visible bar, making different price levels easy to compare.
- `indexed`: same comparison indexed to `100` at the first visible bar.

Scales autoscale to all visible series assigned to them within `scaleMargins`, and can be flipped vertically with `invertScale: true`.

Dragging, scrolling, or pinching over a price axis scales it manually and disables `autoScale` (wheel and pinch keep the price under the pointer anchored). Double-click the axis to re-enable `autoScale`. When `autoScale` is off, dragging the pane vertically shifts the price scale; scrolling or pinching over the pane still zooms time.

## Axis layout, ticks, and labels

Visible axes stack outward from the pane on their configured side: the default scale sits closest to the plot, followed by other scales in the order listed under `priceScales`.

- **Crosshair and last values:** The crosshair displays its price on every visible axis in the active pane. Each series labels its latest value on its own axis (overlays label on the default axis).
- **Tick size and precision:** `minMove` sets the tick size used to round labels and choose decimal places (`precision` overrides the decimal count). An axis places grid ticks on multiples of its first series' `minMove`. When no `minMove` is set, labels show as many decimals as the tick step requires.
- **Collision avoidance:** Axis labels never overlap. Latest-value labels shift symmetrically around their midpoint when they would collide, while price lines stay at their exact prices. If an axis runs out of vertical room, later-drawn series drop their labels first. The crosshair label always draws on top at the pointer's exact position.

## Programmatic control and lifecycle

Call `chart.priceScale(id)` (defaults to `'default'`) or `series.priceScale()` to get a handle with the scale's options, axis width, visible range (`getVisibleRange()`, `setVisibleRange()`—which disables autoscale), and coordinate conversions. Indicators accept `priceScaleId` either for all outputs at once or per output under `outputs`. See `PriceScaleOptions`, `SeriesOptionsCommon`, and the [price axes design doc](../design/stage-4-price-axes.md) for full details.

Non-default scales only occupy layout space while at least one item is attached to them (a series, indicator output, heatmap, scatter, primitive, or drawing—visible or hidden). A scale declared in `priceScales` retains its options and manual range even when empty, hiding its axis or pane until something attaches to it again. Ad-hoc scales are discarded once empty.

```ts
chart.removeSeries(other); // `compare` keeps its options while taking no layout space
chart.removePriceScale('compare'); // removes `compare` from options as well
```

Because `applyOptions` merges objects, `removePriceScale(id)` is the only way to delete a scale from options. Any items still assigned to that ID remain on it as an overlay. Existing handles from `chart.priceScale(id)` stay valid: they read as an empty overlay while absent, and calling `applyOptions` or `setVisibleRange` on them re-registers the scale.

## Crosshair snapping

- `magnet` mode snaps the horizontal crosshair line to the nearest OHLC value (for candles/bars) or value (for lines/histograms) among visible series in the hovered pane.
- `nearest` mode snaps to close values only.

Ties go to the first-drawn series. Drawing tools snap points the same way across series on the drawing's price scale.

To put a price scale in its own stacked pane below the main chart, see [Independent indicator panes](indicators.md#independent-indicator-panes).
