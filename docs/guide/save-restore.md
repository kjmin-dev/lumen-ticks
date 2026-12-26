# Save and restore

```ts
// Export chart configuration as versioned JSON: options, series, indicators, drawings, and view (no raw bars).
localStorage.setItem('layout', JSON.stringify(chart.saveState()));

// Later, restore into a new chart and load bar data for each series.
const chart = createChart(container);
chart.restoreState(JSON.parse(localStorage.getItem('layout')!));
for (const series of chart.series()) {
	series.setData(await loadBars(series.id));
}
```

```json
{
	"version": 1,
	"options": { "theme": "dark", "priceScales": { "rsi": { "visible": true, "position": "left" } } },
	"series": [
		{
			"id": "AAPL",
			"type": "candlestick",
			"options": { "priceScaleId": "default", "upColor": "#26a69a" },
			"pane": 0,
			"order": 0
		}
	],
	"indicators": [
		{
			"id": "rsi-14",
			"name": "rsi",
			"source": { "series": "AAPL" },
			"params": { "period": 14 },
			"inputs": ["close"],
			"outputs": { "value": { "color": "#7e57c2", "priceScaleId": "rsi" } },
			"priceScaleId": "rsi",
			"order": 1
		}
	],
	"drawings": [
		{ "version": 1, "id": "d-1", "type": "horizontalLine", "points": [{ "time": 1767225600000, "price": 187.5 }] }
	],
	"view": {
		"timeRange": { "from": 1767139200000, "to": 1767312000000 },
		"priceRanges": { "rsi": { "from": 0, "to": 100 } }
	}
}
```

_(Truncated for clarity—saved state includes every option on each series, output, and drawing.)_

Series and indicators are matched by `id`. Pass explicit IDs when creating them (`chart.addSeries('candlestick', { id: 'AAPL' })`, `series.addIndicator('rsi', { id: 'rsi-14' })`), or rely on the auto-assigned IDs (`series-1`, `indicator-1`, ...). List active items with `chart.series()` and `chart.indicators()`.

## How `restoreState` reconciles changes

`restoreState` diffs the saved state against the live chart and applies the result in a single frame:

- **Options:** Replaces previously applied options. Only explicitly applied overrides are saved (not underlying theme defaults), so a saved theme remains a theme.
- **Series:** Existing series with the same `id` and `type` keep their loaded bars and update their options in place—restoring into a populated chart requires no refetching. Missing series are added empty, and extra series are removed.
- **Indicators:** Existing indicators matched by `id` keep their computed values and update their options if their definition, source, and upstream dependencies remain intact and in dependency order. Other indicators are removed, and missing ones are added and computed from the bars (appended after kept indicators in `chart.indicators()`).
- **Drawings:** Matched by `id`. Unchanged drawings are skipped without emitting events or redrawing. Drawings with updated points, options, or `zIndex` update in place with a single `changed` event; missing ones are added (`created`), and extra ones are removed (`removed`). Changing a drawing's `type` or `priceScaleId` under an existing ID replaces it (`removed` then `created`). Kept drawings retain their object reference and selection state. Avoid triggering auto-save handlers during a restore.
- **View:** Saved as UTC edge timestamps rather than bar indexes, so the view lands on the same dates even if more history is loaded or the timeframe changes. If no bars (or only one bar) are loaded yet, the view applies once at least two bars arrive unless another view call (`fitContent()`, etc.) overrides it first. Manual price-scale ranges are restored as well.

## What is excluded from saved state

Runtime and host-environment settings stay untouched on the target chart: container dimensions (`width`, `height`, `autoSize`), `worker`, `memoryLimit`, `interaction`, `localization` formatter functions, and any `datafeed`, custom renderers, or primitives attached to kept series. Newly added series start without datafeeds, custom renderers, or primitives—attach them after restoring.

Custom indicators serialize by name, so call `await chart.registerIndicators(url)` before `restoreState()`; restoring a state that references an unregistered indicator throws an error.

## Validation and partial save/restore

Because state often comes from `localStorage` or a network API, `restoreState` validates the entire payload before mutating anything. A mismatched `version` (exported as `CHART_STATE_VERSION`), wrong field type, duplicate ID, or dangling indicator reference throws an error pointing to the exact field (e.g. `series[0].options.visible must be a boolean`) and leaves the chart unchanged. Unknown fields are ignored. Any state produced by `saveState()` is guaranteed to validate cleanly (invalid runtime option values like `lineWidth: NaN` fall back to defaults during save).

Pass `parts` to save or restore only specific sections (`options`, `series`, `indicators`, `drawings`, `view`). Omitted sections are left untouched:

```ts
const drawings = chart.saveState({ parts: ['drawings'] });
otherChart.restoreState(drawings); // updates drawings only
chart.restoreState(layout, { parts: ['options', 'series', 'indicators', 'drawings'] }); // keeps current view
```

With 1,000 drawings and 5 indicators on 1M candles, `saveState()` takes ~0.07 ms and `restoreState()` into an empty chart takes ~3 ms including the rendered frame ([stage-4-save-restore.md](../benchmarks/stage-4-save-restore.md)). Restoring an identical state validates and changes nothing ([stage-4-follow-ups.md](../benchmarks/stage-4-follow-ups.md)).
