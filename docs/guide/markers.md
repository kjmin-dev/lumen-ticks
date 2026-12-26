# Markers and price lines

```ts
candles.setMarkers([
	{ time: entry.time, position: 'below', shape: 'arrowUp', color: '#26a69a', text: 'Buy' },
	{ time: exit.time, position: 'above', shape: 'arrowDown', color: '#ef5350', text: 'Sell', id: exit.id },
	{ time: fill.time, position: 'at', price: fill.price, shape: 'circle' },
]);

const stop = candles.createPriceLine({ price: 98.5, color: '#ef5350', title: 'Stop' });
stop.applyOptions({ price: 99 }); // move the line
stop.remove();
```

## Markers

Markers sit `above` a bar, `below` a bar, or `at` an exact price, using one of four shapes: `arrowUp`, `arrowDown`, `circle`, or `square`. Calling `setMarkers` replaces all markers on that series; pass an empty array to clear them. Invalid markers (such as a missing `time`, or `position: 'at'` without a `price`) throw an error and leave existing markers unchanged.

- **Timestamp alignment:** A marker timestamp between two bars snaps to the earlier bar; a timestamp after the last bar snaps to the last bar. Markers before the first bar are not drawn.
- **Stacking:** Multiple markers on the same side of a bar stack vertically in array order (up to 8 per side).
- **Overlap culling:** When zoomed out, overlapping markers and colliding text labels are automatically skipped.
- **Live updates:** Markers track their bar—if a live tick raises the last bar's high, any marker above it moves up automatically.

Rendering only inspects markers in the visible time range, so holding thousands of markers is fast.

To detect clicks on a marker, pass the pointer coordinates from a `click` event to `markerAt`:

```ts
chart.subscribe('click', event => {
	const marker = event.point && candles.markerAt(event.point.x, event.point.y);
	if (marker) openTrade(marker.id);
});
```

## Price lines

A price line draws a horizontal line at a fixed price on a series, with a price-axis label and an optional `title` at the edge. It defaults to the series color unless overridden. Pass `autoscale: true` to include the line's price in the price scale's autoscale range.

Markers and price lines belong to their series: they hide when the series hides, move with it if its `priceScaleId` changes, and are removed when the series is removed. Because they usually represent app-driven data (trades, open orders, alerts), they are not included in [saved state](save-restore.md). For user-editable horizontal lines that persist with drawings, use `horizontalLine` in [Drawings](drawings.md).
