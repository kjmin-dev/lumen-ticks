---
'@lumen-ticks/core': minor
---

More of what a price chart needs, each with a guide:

- **Three series types**: `bar` (open, high, low and close as a stem with ticks), `area` and `baseline`. A histogram takes the colors of another series' bars with `directionOf`, as for a volume.
- **Price formats**: `priceFormat: 'grouped'` or `'compact'` on a series, and `localization.priceFormatter` for one of your own. The price axis makes room for labels by their measured width.
- **Markers and price lines**: `series.setMarkers(...)`, `series.markerAt(x, y)` and `series.createPriceLine(...)`.
- **Gestures**: `interaction` says which pointer, wheel and touch gestures the chart takes and which it leaves to the page. A finger that rests on the pane moves the crosshair, and two fingers move the chart as well as zoom it.
- **`readout`**: an event with the values under the crosshair, or of the last bar in view, whenever they change, for a legend.
- **`chart.takeScreenshot()`**: the chart on one canvas.

Charts look and behave as before without these options, except for the touch gestures: set `interaction.longPress` to 0 to have a resting finger do nothing. A primitive attached to a series now follows the series to another price scale.
