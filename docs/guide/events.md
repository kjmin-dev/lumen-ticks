# Events and coordinates

```ts
// Build a live legend showing the hovered bar, or the last visible bar when idle.
chart.subscribe('readout', event => {
	const bar = event.values.get('btc'); // { open, high, low, close } for series id 'btc'
	legend.textContent = bar && 'close' in bar ? `${formatTime(event.time)} ${bar.close}` : '';
});

chart.subscribe('click', event => {
	if (event.time !== null) console.log('clicked the bar at', event.time);
});

chart.timeScale().subscribe('visibleTimeRangeChange', range => {
	if (range !== null) url.searchParams.set('view', `${range.from}-${range.to}`);
});
```

## Crosshair and click events

Both `crosshairMove` and `click` deliver a `ChartPointerEvent`:

- `source`: What moved the crosshair—`'pointer'`, `'keyboard'` (via the [keyboard navigator](accessibility.md)), or `'api'` (`setCrosshairPosition` / `clearCrosshairPosition`). Clicks always have `source: 'pointer'`.
- `point`: CSS pixel coordinates from the pane's top-left corner, or `null` when the crosshair hides.
- `logical`: Bar index at `point.x` (including positions past the data range), or `null` when the chart has no bars.
- `time`: Timestamp of that bar in UTC milliseconds, or `null` outside the loaded bars.
- `values`: A `Map` keyed by series ID—`{ open, high, low, close }` for candles/bars, `{ value }` for lines/areas/baselines/histograms. Indicator outputs appear as `<indicatorId>.<outputName>` (e.g. `indicator-1.value`, or `bands.upper` for a Bollinger Bands indicator with `id: 'bands'`). Series with no value at that bar are omitted. Heatmap and scatter series are read via `valueAt()` and `pointAt()` (see below).

`crosshairMove` fires at most once per animation frame (after rendering) and only when the crosshair actually moves, changes bars, appears, or hides. If the pointer moves 100 times between frames, you get one event for its final position. `click` fires on a primary click or tap with minimal movement; drags, drawing placements, and drawing selections do not trigger `click`.

Event objects are only built when at least one listener is attached—charts with no listeners allocate nothing.

`time` and `values` reflect the data actually rendered in that frame. When zoomed out into aggregated LOD buckets (16+ bars per device pixel), they report the hovered bucket's first timestamp and OHLC summary (or last value for lines). Bars outside the main thread's cached window report `logical` with `time: null` and empty `values`.

## Building a legend with `readout`

`crosshairMove` only fires when the crosshair moves—not when live ticks update the hovered bar, and not when the pointer leaves the chart. Use `readout` for legends instead: it gives you the bar under the crosshair when active, or the last visible bar otherwise.

`readout` fires once on the next frame after subscribing, and then at most once per frame whenever the displayed values change. It includes `crosshair` (`boolean`) alongside `logical`, `time`, and `values`.

## Positioning the crosshair via API

```ts
chart.setCrosshairPosition(time, price); // price on the default scale, or null for no horizontal line
chart.setCrosshairPosition(time, price, 'volume'); // position horizontal line on another price scale
chart.clearCrosshairPosition();
```

The vertical crosshair snaps to the bar at or immediately before `time` (clamping to the last bar for future timestamps, and hiding the crosshair for timestamps before the first bar). It stays anchored to that bar and price as the chart pans or zooms until the user moves the pointer over the chart. Resulting `crosshairMove` events have `source: 'api'`.

## Visible range events

Subscribe to `visibleLogicalRangeChange` or `visibleTimeRangeChange` on `chart.timeScale()`. Both fire at most once per frame whenever the viewport moves (pan, zoom, resize, `fitContent()`, or live bars while auto-scrolling) and pass `null` if the chart has no bars.

```ts
const timeScale = chart.timeScale();
timeScale.getVisibleRange(); // { from, to } in UTC ms at the left and right edges of the pane
timeScale.setVisibleRange({ from: Date.UTC(2024, 0, 1), to: Date.UTC(2024, 1, 1) });
```

`getVisibleRange()` returns the timestamps at the pane's left and right edges (interpolating between bars or projecting past the ends), so `setVisibleRange(getVisibleRange())` restores the exact same view. `setVisibleRange()` applies immediately when the target bars are in the main-thread window, or as soon as the data engine locates them. `getVisibleRange()` returns `null` when the chart has fewer than two bars or the edge bars have not arrived yet.

## Coordinate conversions and mark hit testing

```ts
timeScale.timeToCoordinate(time); // x pixel for a timestamp
timeScale.coordinateToTime(x);
timeScale.logicalToCoordinate(logical); // x pixel for a logical index (bar i centers on i)
timeScale.coordinateToLogical(x);
series.priceToCoordinate(price); // y pixel for a price on this series' scale
series.coordinateToPrice(y);
```

All coordinates are in CSS pixels relative to the pane's top-left corner and reflect the most recent rendered frame (meaning they are always up to date inside event handlers, and update on the next frame after programmatic pans/zooms). Conversions return `null` when there are no bars or the value cannot be mapped. If `timeToCoordinate(time)` queries a timestamp outside the cached window, it returns `null` while fetching the answer from the engine (available a frame or two later).

Reading a heatmap value at the crosshair:

```ts
chart.subscribe('crosshairMove', event => {
	if (event.point === null) return;
	const time = chart.timeScale().coordinateToTime(event.point.x);
	const price = book.coordinateToPrice(event.point.y);
	tooltip.textContent = time === null || price === null ? '' : String(book.valueAt(time, price) ?? '');
});
```

Reading a scatter point at the crosshair:

```ts
chart.subscribe('crosshairMove', event => {
	const hit = event.point === null ? null : trades.pointAt(event.point.x, event.point.y);
	tooltip.textContent =
		hit === null ? '' : `${hit.price} ${hit.value ?? ''}${hit.count > 1 ? ` (${hit.count} trades)` : ''}`;
});
```

`pointAt(x, y)` returns the topmost scatter point covering the device pixel at `(x, y)` (matching the rendered shape and size across all backends), or `null` if none is hit or the series is hidden. The result contains `time`, `price`, `value` (`null` if unset), `size`, `count` (points aggregated in a coarse LOD cell, or `1` for an individual point), and `density` (number of points overlapping that pixel). It binary-searches only the marks near that pixel's column, making it fast enough to call on every pointer move.

### Keeping custom readouts fast

Because a legend updates on every frame as the pointer moves, expensive DOM updates can easily cost more than rendering the chart itself:

- **Fix its dimensions:** If a legend wraps onto a second line and pushes the chart down, the chart resizes and redraws repeatedly as you move the mouse. Give the readout a fixed width/height or position it with `position: absolute` over the chart.
- **Update text nodes, not `innerHTML`:** Keep the DOM nodes mounted and update `textNode.data` (or `textContent`) only when text changes.
- **Isolate layout with CSS:** Apply `contain: strict` alongside fixed dimensions so updating the readout never triggers layout outside it.

## Synced charts

```ts
const charts = [prices, volume];
for (const chart of charts) {
	const others = charts.filter(other => other !== chart);
	chart.subscribe('crosshairMove', event => {
		if (event.source === 'api') return; // ignore echoes from setCrosshairPosition below
		for (const other of others) {
			if (event.time === null) other.clearCrosshairPosition();
			else other.setCrosshairPosition(event.time, null);
		}
	});
	chart.timeScale().subscribe('visibleTimeRangeChange', range => {
		if (range !== null) for (const other of others) other.timeScale().setVisibleRange(range);
	});
}
```

Synced charts render together inside the same animation frame, so they never drift out of sync visually. Setting a range that a chart already displays (within a millionth of a bar or a microsecond) is a no-op and emits no event, preventing feedback loops. If all charts share identical bar timestamps, you can sync `visibleLogicalRangeChange` and `setVisibleLogicalRange` instead.

## Loading older history on scroll

```ts
let first = 0; // logical index of the oldest bar (0 after setData, decreases on prepend)
let oldest = bars.time[0];
let loading = false;
chart.timeScale().subscribe('visibleLogicalRangeChange', async range => {
	if (range === null || loading || range.from > first + 50) return;
	loading = true;
	const older = await fetchBars({ before: oldest, count: 1000 }); // columns, oldest first
	if (older.time.length > 0) {
		series.prepend(older);
		first -= older.time.length;
		oldest = older.time[0];
	}
	loading = false;
});
```

`prepend()` preserves the logical index of every existing bar, so the viewport does not jump when older history arrives. If you also want the chart to evict old bars under a memory cap and refetch them automatically, attach a [datafeed](datafeed.md) instead.
