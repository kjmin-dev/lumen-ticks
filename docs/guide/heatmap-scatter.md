# Heatmap and scatter series

```ts
const candles = chart.addSeries('candlestick'); // timeline anchor for heatmaps and scatters
candles.setData(bars);

// Trade prints: arbitrary timestamps and prices, multiple points per bar, colored by size.
const trades = chart.addSeries('scatter', { pointSize: 3, palette: 'turbo', barAlign: 'start' });
trades.setData({ time, price, value: size }); // columnar arrays or [{ time, price, value? }, ...]
trades.update({ time: Date.now(), price: 101.4, value: 250 }); // at or after the latest point
trades.append({ time: moreTimes, price: morePrices }); // batch append in one message

// Order book: one column of resting liquidity per snapshot on a regular price grid.
const book = chart.addSeries('heatmap', { palette: 'heat', valueScale: 'log' });
book.setData({
	priceStart: 95, // bottom edge of the lowest cell
	priceStep: 0.05, // height of each cell
	rows: 200, // cells per column
	time: snapshotTimes, // one per column, strictly ascending
	values, // column-major values (`rows` per column); NaN = empty cell
});
book.update({ time: snapshotTime, values: sizes }); // replaces last column at same time, or appends
book.valueAt(time, price); // value drawn at (time, price); see events.md for crosshair usage

// Per-point sizing, hit testing, and density coloring.
trades.setData({ time, price, value: side, size: notional }); // CSS px; NaN falls back to pointSize
trades.pointAt(x, y); // topmost point drawn at pane coordinates (x, y)
const flow = chart.addSeries('scatter', { colorBy: 'density', palette: 'inferno', valueScale: 'log' });

// Older history, corrections, and deletions.
trades.prepend(olderTrades); // at or before the first point's time
book.prepend(olderColumns); // before the first column, on the same price grid
trades.correct(revisedTrades, { from: reviseFrom, to: reviseTo }); // replaces points in [from, to]
book.correct({ time: snapshotTime, values: revisedSizes }); // replaces column(s) at matching times
trades.removeMarks({ from: badFrom, to: badTo }); // removes marks with times in [from, to]

chart.markSeries(); // [trades, book] — listed separately from chart.series()
chart.removeSeries(book);
```

Heatmaps and scatters are first-class series: each has an `id`, options, and a `priceScaleId`, persists with `saveState` / `restoreState` (configuration only, not raw data), and stores its data inside the worker engine. Unlike bar series, they are not limited to one value per bar:

- **Scatter:** Stores time-ordered points (multiple points can share a timestamp). Each point renders as a square or circle (`shape`) using its per-point `size` or the series `pointSize` in CSS pixels (rounded to 1–256 device pixels; circles under 3 device pixels render as squares). Points are colored by `value` via `palette` (or fallback `color`), or by overlap count when `colorBy: 'density'`. Scatters render above candles/lines and below drawings, with later points on top of earlier ones.
- **Heatmap:** Stores columns of `rows` price cells on a uniform grid. Each column spans from its timestamp to the next column's timestamp (the last column reuses the previous column's width, or one logical bar if there is only one column); the end time is exclusive for `valueAt()`. Heatmaps render behind candles and lines. `setData()` defines the price grid, and `update`, `append`, and `prepend` add columns onto it.

## Price-following heatmap grids

Over long histories, price drifts far away from its starting level. Instead of allocating empty rows across the full historical range, pass a per-column `priceStart` array so each column only stores the `rows` cells around the current price (4 bytes per cell). Each column's `priceStart` must align to a whole multiple of `priceStep` relative to the first column (otherwise a `RangeError` is thrown). Out-of-bounds rows render transparent, autoscale fits the active rows in view, and coarse LOD levels merge columns across their combined vertical span.

```ts
book.setData({ priceStart: lowerEdges, priceStep: 0.05, rows: 200, time, values }); // one edge per column
book.update({ time, values: sizes, priceStart: lowerEdge }); // single column with its own base price
```

## Time alignment, colors, and autoscale

- **Time alignment:** Marks align to the chart's bar timeline (either from a bar series or via `timeline`—see [A chart without bars](#a-chart-without-bars)). With `barAlign: 'center'` (default), a point at a bar's timestamp sits at the bar's center; with `barAlign: 'start'`, it aligns to the left edge so intraday trades spread cleanly across their candle's width. Heatmap columns always start at the left edge of their bar.
- **Palettes and value scaling:** `palette` accepts a built-in name (`viridis`, `inferno`, `turbo`, `greys`, `heat`, `blue-red`) or an array of color strings (`#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, or `transparent`; named CSS colors are not supported). By default, colors span the global min/max seen since the last `setData()` so colors stay stable while panning. Set `valueMin` / `valueMax` to clamp the range manually, `valueScale: 'log'` for logarithmic mapping, and `opacity` for overall transparency. Invalid options throw a `RangeError` without changing the series.
- **Density coloring (`colorBy: 'density'`):** Colors each device pixel by how many points overlap it (using each point's size and shape, and weighted by point count at coarse LOD levels so zooming keeps visual intensity consistent). The palette maps from `1` to the frame's maximum count unless fixed with `valueMin` / `valueMax`; empty pixels remain transparent, and `value` / `color` are ignored. Appending a point updates only its pixels unless it sets a new frame maximum without a fixed `valueMax`. Counts sum in 32-bit floats (exact up to 16,777,216 points per pixel).
- **Autoscale:** Scatters participate in price-scale autoscale by default; heatmaps do not (so deep order books do not squash candles). Override either with `autoscale`. If a mark series is the only series on its scale, it always autoscales regardless of the option. Logarithmic scales ignore non-positive prices; percentage and indexed scales baseline against the first visible bar series, or the first visible mark if no bar series is present.

## Level of detail for large datasets

The engine sends a window around the viewport to the active renderer, using the same LOD rules across all backends:

- **Scatter LOD:** When there are more points than horizontal pixels, the engine aggregates points sharing a time bucket and price bin into a single cell storing max value, max size, point count, and exact `[tMin, tMax, pMin, pMax]` bounds. Narrow cells draw as centered stamps; cells spanning a device pixel or more fill their exact point bounds (expanded by stamp size, with square or rounded corners) identically across Canvas 2D, WebGL2, and `pointAt()`.
- **Heatmap LOD:** When there are more columns than pixels, the engine merges groups of 4 columns using the maximum value per cell; excess rows merge during rendering, also by maximum, so liquidity peaks stay visible when zoomed out.
- **Incremental ticks:** Appending a scatter point draws just that point (unless it is wider than any previous point, which triggers a redraw); adding or replacing a heatmap column repaints from that column to the right edge.

Call `series.drawn()` to inspect the LOD level and mark count used in the last frame. See [stage-5-heatmap-scatter.md](../benchmarks/stage-5-heatmap-scatter.md) for M1 benchmarks at 2400 × 1200 px.

## Evicting marks under a memory limit

```ts
const chart = createChart(element, { memoryLimit: 64 * 1024 * 1024 });
const trades = chart.addSeries('scatter', {
	// Return marks in [from, to] (UTC ms, inclusive) in any format accepted by setData.
	datafeed: { getMarks: ({ from, to, signal }) => fetchTrades(symbol, from, to, { signal }) },
});
trades.setData(history);
trades.setData(otherSymbol, { datafeed: otherFeed }); // switch datafeed, or pass null to detach
```

When both `memoryLimit` and a mark `datafeed` are set, the engine evicts distant mark chunks once memory exceeds the cap (after evicting bar chunks first). Level-0 chunks are evicted first (65,536 scatter points, or 256 KB of heatmap columns), followed by intermediate LOD levels, while the coarsest top level always stays resident so wide views keep drawing.

When an evicted coarse chunk is needed again, it rebuilds immediately from resident finer chunks if available; otherwise the chart displays the finest resident LOD while fetching the underlying level-0 chunks via `getMarks`.

- **Validation:** Each evicted chunk keeps its boundary timestamps and a checksum (plus boundary point counts for scatters, or column timestamps/row counts for heatmaps). If `getMarks` returns extra points from neighboring chunks at the boundary timestamps, the engine slices out only the ones belonging to the requested chunk.
- **Editing evicted history:** Apply `correct()` or `removeMarks()` at your data source first. If an edit touches evicted chunks, it waits for them to load (queueing subsequent edits behind it) and accepts either the pre-edit or post-edit version. If the fetched data matches neither, it is rejected with a console warning and retried with backoff (1 s to 30 s). After three failed rounds, the waiting edit is dropped and emitted as a `refused` error (see [Errors](errors.md)), allowing queued edits to proceed.
- **Cancellation:** Requests that scroll out of view are aborted via `signal`. `await chart.whenIdle()` waits for in-flight fetches.

## A chart without bars

```ts
const book = chart.addSeries('heatmap', { timeline: true }); // one bar per column
const trades = chart.addSeries('scatter', { timeline: { interval: 60_000 } }); // shares the same timeline
```

If your chart has no OHLC or line series, pass `timeline` to let one or more mark series drive the time axis: one bar per heatmap column (or per `interval` ms containing columns), and one bar per `interval` ms containing scatter points (default: 1 minute). Multiple contributing mark series share one hidden timeline built from the sorted union of their buckets, staying in sync across appends, prepends, corrections, and removals. The hidden timeline is excluded from `chart.series()` and `saveState()`, and is cleaned up when the last contributing mark series is removed. If the chart also contains a regular bar series, whichever series receives data first owns the timeline.

## Indicators over marks

```ts
const count = candles.addIndicator('sma', {
	params: { period: 20 },
	inputs: [{ series: trades, column: 'count' }], // 20-bar average of trades per bar
});
candles.addIndicator('sma', { params: { period: 1 }, inputs: [{ series: trades, column: 'vwap' }] });
candles.addIndicator('ema', { inputs: [{ series: book, column: 'sum' }] }); // total resting size
```

Any indicator can read per-bar aggregates from a heatmap or scatter series (matching marks from each bar's timestamp up to the next bar's timestamp, and onward for the last bar):

- **Scatter columns:** `count`, `sum`, `max`, `min`, `mean` (of `value`), `open`, `high`, `low`, `close` (of `price`), and value-weighted `vwap`. Bars with no points report `0` for `count` and `sum` and `NaN` for all other columns.
- **Heatmap columns:** Based on the book's state at the bar (its latest column, or the last column before it): `sum` of cell values, value-weighted price `center`, and the `max` / `min` cell values across the bar's columns.

Appended marks and new bars update these indicators incrementally in the same patch; historical edits recompute them in the background (fetching evicted marks first if needed). Mark inputs serialize by series ID and column in `saveState()`, and removing a mark series automatically removes indicators that depend on it.

See `ScatterOptions`, `HeatmapOptions`, `MarkSeriesOptionsCommon`, and the [stage 5 design doc](../design/stage-5-heatmap-scatter.md) for full details.

## Choosing a renderer

```ts
const chart = createChart(container, { markRenderer: 'webgpu' });
const trades = chart.addSeries('scatter', { pointSize: 1.5 });
const depth = chart.addSeries('heatmap');
trades.setData(points);
depth.setData(grid);
await chart.whenIdle();
console.log(trades.renderer(), depth.renderer());
chart.applyOptions({ markRenderer: 'canvas2d' });
```

Each chart selects one `markRenderer` for all of its heatmap and scatter series (candles, axes, labels, and drawings always use Canvas 2D). The choice persists in `saveState()` / `restoreState()` and can be switched at runtime with `applyOptions()`.

| `markRenderer`     | Behavior                                                                                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `webgl2` (default) | Uses WebGL2 when available, falling back to Canvas 2D. Charts in the same document share one GL context and shaders; each series owns its textures and cached image. Context loss recovers automatically from the current engine window.   |
| `webgpu`           | Renders with WebGL2 while the WebGPU device and pipelines initialize (or Canvas 2D if WebGL2 is unavailable). Falls back to WebGL2 → Canvas 2D if WebGPU is unsupported, loses its device, hits resource limits, or cannot draw the style. |
| `canvas2d`         | Draws directly to a Canvas 2D pixel buffer, even when GPU APIs are available.                                                                                                                                                              |

### GPU optimization and backend limits

- **Palette-indexed heatmaps (WebGL2 & WebGPU):** When both `valueMin` and `valueMax` are set, heatmaps upload 1-byte palette indices instead of 4-byte floats—cutting GPU memory and uploads by 75% and eliminating per-pixel palette lookups. Changing `palette` then only re-uploads the color table, while changing `valueMin`, `valueMax`, or `valueScale` re-indexes visible cells. With automatic ranges, the heatmap renders from raw floats while the range is shifting, then switches to 1-byte indices once the range holds steady for 30 frames (building up to 262,144 cells per frame) and switches back immediately if a new extreme arrives. Output pixels are identical. See [WebGL2](../benchmarks/webgl2-heatmap.md) and [WebGPU](../benchmarks/webgpu-specialized-paths.md) benchmarks.
- **Why there is no automatic GPU switcher:** Legacy `'auto'` maps to `'webgl2'`. Desktop and mobile benchmarks found no workload where switching automatically based on mark count paid off—on mobile, WebGPU compute passes caused viewport redraws to drop frames that WebGL2 hit cleanly ([mark-renderer-auto.md](../benchmarks/mark-renderer-auto.md)).
- **Feature fallbacks:** WebGPU scatter kernels handle uniform-size square stamps up to 9 device pixels colored by value. Circular stamps, larger stamps, per-point sizes, and density mode fall back to WebGL2 (`renderer().reason === 'unsupported-style'`). WebGL2 density mode requires 32-bit float blending (`EXT_color_buffer_float` and `EXT_float_blend`) and falls back to Canvas 2D otherwise; logarithmic density mode (or a fixed `valueMin` without `valueMax`) reads back a 4-byte max density from the GPU on redrawn frames ([scatter-size-density.md](../benchmarks/scatter-size-density.md)). To retry WebGPU after device loss, switch `markRenderer` away from `'webgpu'` and back.
- **Diagnostics & lazy loading:** `series.renderer()` reports the requested preference, active backend, draw path, fallback reason, and estimated per-series GPU `bytes` / `peakBytes` (excluding the shared GL drawing buffer). GPU renderer code is lazy-loaded when the first mark series is added—pages without heatmaps or scatters never download it. While it loads, series draw with Canvas 2D (`reason: 'initializing'`) and `whenIdle()` waits for it; if loading fails (`reason: 'initialization-failed'`), adding another mark series or re-applying `markRenderer` retries. Note that `whenIdle()` can resolve while WebGPU device initialization is still finishing in the background.

Run the vanilla example with `?bars=1000&marks=1&markRenderer=webgpu` to test backends side by side, or see [explicit-mark-renderers.md](../benchmarks/explicit-mark-renderers.md) for cross-browser timings.
