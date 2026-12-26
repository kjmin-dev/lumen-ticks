# Datafeed and memory limit

```ts
const chart = createChart(element, { memoryLimit: 64 * 1024 * 1024 });
const candles = chart.addSeries('candlestick', {
	datafeed: {
		// Return bars in [from, to] (UTC ms, inclusive): `countBack` bars, oldest first, in any
		// format setData accepts. `signal` aborts if the viewport moves away before completion.
		getBars: ({ from, to, signal }) => fetchBars(symbol, '1m', from, to, { signal }),
	},
});
candles.setData(history);
```

When you configure both `memoryLimit` and a `datafeed`, the engine evicts raw bar chunks far from the viewport whenever memory exceeds the cap, then fetches them back via `getBars` if the user scrolls back.

Level-of-detail pyramids always stay resident in memory, so zoomed-out views render immediately and the finest LOD acts as a placeholder while raw chunks load (usually appearing on the next frame). Each evicted 8,192-bar chunk retains its boundary timestamps and checksums:

- **Validation:** Refetched chunks whose bar count or timestamps do not match are rejected with a console warning. Price values are allowed to differ, so historical corrections applied at your backend appear automatically when refetched.
- **Deduplication & retries:** The same chunk is never requested twice concurrently. Requests that scroll out of view are aborted via `signal`, and failed requests retry with exponential backoff from 1 s up to 30 s.

## Historical edits and resolution switches

The datafeed contract supports corrections, deletions, and symbol/resolution switches:

```ts
// Correct any existing bar (including evicted ones; applied when refetched).
candles.update({ time: someOldTime, open, high, low, close });
// Delete bars removed at the source. Deleting at either end preserves other indexes;
// deleting in the middle shifts the shorter side.
candles.removeBars({ from: firstRemovedTime, to: lastRemovedTime });
// Switch resolution or symbol with a new datafeed; in-flight requests for the old feed abort.
candles.setData(fiveMinuteHistory, { datafeed: fiveMinuteFeed });
```

## Memory cap behavior and indicators

- `memoryLimit` applies only to series with a `datafeed` (series without one are never evicted). It acts as a soft target: the viewport window, the first and last chunks of each series, and LOD pyramids always remain in memory. When secondary series align to the main timeline, the main series retains its timestamp column. See section 8 of [docs/design.md](../design.md) for details.
- Indicator outputs are never evicted and count toward `memoryLimit`. If an indicator needs to recompute across evicted bars (after a prepend, parameter change, correction, or deletion), the engine fetches those bars back from the datafeed one window at a time.
- Correcting a bar recomputes dependent indicators forward until they converge—inline with the tick if within ~30,000 bars, or in the background otherwise. Deleting tail bars updates inline; other deletions on the main series recompute in the background. Previous indicator values stay on screen during background recomputation, except after a mid-history deletion that shifts bar indexes.
