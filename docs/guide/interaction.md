# Pointer, wheel, and touch

```ts
// Embedded in a scrollable page: let plain wheel and vertical swipes scroll the page.
const chart = createChart(element, {
	interaction: { wheel: 'modifier', verticalSwipe: 'page' },
});

chart.applyOptions({ interaction: { drag: false } }); // updates one setting, keeps the rest
```

By default, the chart captures pointer, wheel, and touch gestures over its canvas. Use `interaction` to disable specific gestures or pass them back to the surrounding page:

| Option          | Default | Behavior                                                                                  |
| --------------- | ------- | ----------------------------------------------------------------------------------------- |
| `drag`          | `true`  | Dragging the pane pans time (and shifts manual price scales vertically)                   |
| `kinetic`       | `true`  | Fast flicks continue scrolling with momentum                                              |
| `pinch`         | `true`  | Two-finger pinch zooms and pans the time axis                                             |
| `wheel`         | `zoom`  | `zoom`, `modifier` (zoom only while holding Ctrl/⌘; otherwise scroll page), or `page`     |
| `verticalSwipe` | `chart` | Whether a vertical touch swipe on the pane controls the `chart` or scrolls the `page`     |
| `priceAxis`     | `true`  | Dragging, wheel, pinch, and double-click on a price axis scale or reset it                |
| `longPress`     | `400`   | Hold time in ms before touch activates crosshair mode (`0` disables touch crosshair mode) |

Trackpad pinches arrive as wheel events with the Ctrl modifier, so they still zoom when `wheel: 'modifier'` is set. Kinetic momentum is automatically disabled when the user has `prefers-reduced-motion` enabled.

## Crosshair on touch screens

Holding a finger on the chart for `longPress` milliseconds activates the crosshair and lets you drag it across bars. When you lift your finger, the crosshair stays pinned so you can read the values until the next tap. Both `crosshairMove` and `readout` fire the same way as with a mouse (see [Events](events.md)).

## What stays enabled

These options only affect direct pointer, wheel, and touch gestures. [Keyboard navigation](accessibility.md), [drawing tools](drawings.md), and programmatic time/price scale methods keep working even when all gestures are turned off. Because interaction settings belong to the host page layout rather than the chart's data view, they are not included in [saved state](save-restore.md).
