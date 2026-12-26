# Markers and price lines

```ts
candles.setMarkers([
	{ time: entry.time, position: 'below', shape: 'arrowUp', color: '#26a69a', text: 'Buy' },
	{ time: exit.time, position: 'above', shape: 'arrowDown', color: '#ef5350', text: 'Sell', id: exit.id },
	{ time: fill.time, position: 'at', price: fill.price, shape: 'circle' },
]);

const stop = candles.createPriceLine({ price: 98.5, color: '#ef5350', title: 'Stop' });
stop.applyOptions({ price: 99 }); // moves it
stop.remove();
```

## Markers

A marker sits `above` or `below` a bar, or `at` a price of it, and has one of four shapes:
`arrowUp`, `arrowDown`, `circle` and `square`. `setMarkers` replaces the markers of the series, and
an empty array removes them. A marker that cannot be placed (no time, or no price for one `at` a
price) makes it throw, and the markers stay as they were.

- A marker whose time lies between two bars is on the one before; after the last bar, on the last.
  One before the first bar is not drawn.
- Several markers on one side of a bar are stacked, in the order given, up to eight.
- Zoomed out, a marker that would cover the one before it is left out, and so is a text that would
  run into another.
- They follow their bars: a tick that lifts the high of the last bar lifts the marker above it.

A frame looks at the markers in view only, so many thousands are fine.

To find the marker under the pointer, ask with the point of an event:

```ts
chart.subscribe('click', event => {
	const marker = event.point && candles.markerAt(event.point.x, event.point.y);
	if (marker) openTrade(marker.id);
});
```

## Price lines

A price line is a horizontal line at a price of a series, with a label on the price axis and an
optional `title` at the end of the line. It takes the color of the series unless it has its own.
With `autoscale: true` the scale keeps the price in view.

Markers and price lines belong to their series: they are hidden with it, follow it to another price
scale, and go when it is removed. They are not part of [saved state](save-restore.md), as they
usually come from the application's own data. For a line people can draw and drag, use the
`horizontalLine` of the [drawings](drawings.md).
