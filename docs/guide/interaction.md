# Pointer, wheel and touch

```ts
// A chart inside a page that scrolls: the page keeps the plain wheel and vertical swipes.
const chart = createChart(element, {
	interaction: { wheel: 'modifier', verticalSwipe: 'page' },
});

chart.applyOptions({ interaction: { drag: false } }); // changes one and keeps the others
```

By default the chart takes every gesture over it. The `interaction` option gives some back to the
page:

| Option          | Default | What it does                                                                            |
| --------------- | ------- | --------------------------------------------------------------------------------------- |
| `drag`          | `true`  | Dragging the pane scrolls time, and moves the price scales that do not autoscale        |
| `kinetic`       | `true`  | A flick keeps scrolling with decaying speed                                             |
| `pinch`         | `true`  | Two fingers zoom time and move it with them                                             |
| `wheel`         | `zoom`  | `zoom`, `modifier` (zooms with Ctrl or ⌘ held, else the page scrolls) or `page`         |
| `verticalSwipe` | `chart` | Who gets a vertical swipe that starts on the pane: the `chart` or the `page`            |
| `priceAxis`     | `true`  | Dragging, the wheel, a pinch and a double click on a price axis scale it                |
| `longPress`     | `400`   | Milliseconds a finger rests before it moves the crosshair instead of the bars; 0: never |

A trackpad pinch counts as a wheel with the Ctrl key, so it zooms with `modifier` too. A flick does
not go on where the system asks for reduced motion (`prefers-reduced-motion`), whatever `kinetic`
says.

## The crosshair on a touch screen

A finger that rests on the pane for `longPress` milliseconds picks the crosshair up and moves it
until it is lifted. The crosshair then stays where it is, for its values to be read, until the next
tap. `crosshairMove` and `readout` tell of it like of a mouse ([events](events.md)).

## What stays

The [keyboard navigator](accessibility.md) and the [drawing tools](drawings.md) are not affected by
these options, nor are the methods of the time and price scales: a chart with every gesture off can
still be moved by the page. The options are not part of [saved state](save-restore.md), as they
belong to the page a chart is on rather than to what it shows.
