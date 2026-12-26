# Drawings

```ts
const drawings = chart.drawings();

// Interactive placement: click (or press, drag, and release) to place points.
drawings.startTool('trendLine', { color: '#f5b83d', lineWidth: 2 });

// Programmatic creation using UTC ms timestamps and prices.
const zone = drawings.add({
	type: 'rectangle',
	points: [
		{ time: t1, price: 101.5 },
		{ time: t2, price: 99.2 },
	],
	options: { fillColor: 'rgba(38, 166, 154, 0.15)', locked: true },
});
zone.applyOptions({ color: '#26a69a' });
zone.bringToFront();

drawings.subscribe('changed', drawing => save(drawing.toJSON()));
drawings.subscribe('selected', drawing => showToolbar(drawing));

// Export as versioned JSON and recreate in the same chart or another.
const saved = JSON.stringify(drawings.toJSON());
for (const state of JSON.parse(saved)) {
	otherChart.drawings().add(state);
}
```

## Available tools and options

Each drawing attaches to a price scale (the default scale unless `priceScaleId` is set) and follows its coordinate mode: lines stay straight on screen in logarithmic mode and map through the scale's baseline in percentage and indexed modes.

Built-in tools: `trendLine`, `ray`, `extendedLine`, `horizontalLine`, `verticalLine`, `rectangle`, `parallelChannel` (three points—the third sets the channel width), `fibRetracement` (supports a `levels` option), `text`, and `priceRange` (displays price delta, percentage, and bar count).

Every drawing supports `color`, `lineWidth`, `lineStyle`, `fillColor`, `text`, `textColor`, `fontSize`, `visible`, `locked`, `autoscale`, and `zIndex`. Passing an invalid value (such as a non-finite `lineWidth` or unknown `lineStyle`) to `add`, `applyOptions`, or `startTool` throws an error and leaves the chart unchanged so drawings can always be safely saved and [restored](save-restore.md). Unknown options are ignored.

## Pointer, touch, and keyboard interaction

- **Hover & drag:** Hovering over a drawing reveals its handles. Clicking selects it; dragging its body shifts it by whole bars, and dragging a handle moves that anchor point. Dragged drawings stay pinned under the pointer even if live ticks scroll the chart or shift the price range.
- **Handles:** `rectangle` and `priceRange` expose 8 handles—4 corners (move both time and price) plus 4 edge midpoints (move one axis, shown when the side is at least 20 px long). They are still stored as two points in `points()` and JSON; dragging past the opposite edge flips the box. Other tools show one handle per point (the third point of `parallelChannel` controls the parallel line).
- **Locked drawings:** Can be selected but not moved; dragging them pans the chart instead.
- **Keyboard:** Press `Escape` to cancel placement, cancel a drag, or clear selection. Press `Delete` or `Backspace` to remove selected drawings (once the chart has been clicked).
- **Snapping & touch:** In `magnet` crosshair mode, drawing points snap to the nearest OHLC value on the drawing's price scale (`nearest` mode snaps to closes only). Touch input uses a wider hit-test tolerance than a mouse.
- **Events:** Subscribe to `created` (fires for both tools and `add()`), `changed` (fires on API edits and once when a drag finishes), `removed`, `selected`, `selection`, `hovered`, and `doubleClicked`.

## Multi-select

Hold `Shift` and click to add or remove drawings from the selection. Dragging the body of any selected drawing moves them all together by the same bars and pixels; `Delete` removes all of them; `Ctrl+C` / `Cmd+C` copies them; and each action counts as a single undo step. Dragging a handle still moves only that single point, and locked drawings stay put. Clicking without `Shift` returns to a single selection.

```ts
drawings.select([zone, 'line-1']); // replaces the current selection
drawings.selection(); // all selected drawings in selection order
drawings.subscribe('selection', list => showToolbar(list));
```

`selected()` and the `selected` event still return a single drawing—the most recently selected one when multiple are active.

## Undo and redo

```ts
undoButton.onclick = () => drawings.undo();
redoButton.onclick = () => drawings.redo();
for (const event of ['created', 'changed', 'removed'] as const) {
	drawings.subscribe(event, () => {
		undoButton.disabled = !drawings.canUndo();
		redoButton.disabled = !drawings.canRedo();
	});
}

// Group multiple edits into one undo step, or skip undo history for system updates.
drawings.batch(() => {
	zone.applyOptions({ color: '#ef5350' });
	zone.bringToFront();
});
drawings.batch(() => saved.forEach(state => drawings.add(state)), { undoable: false });
```

Creating, removing, clearing, moving, restyling, and reordering drawings are all undoable—whether triggered by pointer, keyboard, or API. Use `undo()` / `redo()` or `Ctrl+Z` (`Cmd+Z`) and `Shift+Ctrl+Z` / `Ctrl+Y` while the chart has focus.

- A complete drag, a `clear()`, or a `batch()` counts as one undo step. Edits made inside `created`, `changed`, or `removed` handlers are folded into that same step. Calling `undo()` during an active drag or placement cancels the in-progress action instead.
- Undoing or redoing emits the corresponding events (`removed`, `created`, `changed`), and a restored drawing keeps the same object instance and z-order. Side effects inside event handlers during undo/redo are not recorded as new history steps.
- Use `batch(fn, { undoable: false })` when loading saved drawings or updating programmatic drawings so they do not clutter the user's undo stack.
- Up to 100 steps are kept (excluding selection changes). Undo history is not saved in `saveState()`, and `restoreState()` resets the stack.

## Inline text editing

Lumen Ticks does not bundle a text editor, but it tells you when and where to mount one. `doubleClicked` fires when a user double-clicks an existing drawing (including locked ones, though not during initial placement). `drawing.textBox()` returns the label's bounding box in CSS pixels relative to the chart's top-left corner—or where the label would appear if `text` is currently empty:

```ts
drawings.subscribe('doubleClicked', drawing => {
	const box = drawing.textBox();
	if (box === null || drawing.options().locked) return;
	const { text, fontSize, textColor } = drawing.options();
	const input = document.createElement('textarea');
	input.value = text;
	Object.assign(input.style, {
		position: 'absolute',
		left: `${box.left}px`,
		top: `${box.top}px`,
		width: `${box.width + 80}px`,
		height: `${box.height}px`,
		font: `${fontSize}px/1.25 sans-serif`,
		color: textColor,
	});
	container.append(input); // chart container should have `position: relative`
	input.focus();
	input.onblur = () => {
		if (input.value !== text) drawing.applyOptions({ text: input.value });
		input.remove();
	};
});
```

- Coordinates reflect the most recent rendered frame without extra padding, using a line height of `1.25 * fontSize`. `box.align` indicates which edge stays fixed as text grows (for example, the right edge on a horizontal line).
- `textBox()` returns `null` when the drawing is off-screen, or for tools that do not display text (`rectangle`, `parallelChannel`, `fibRetracement`).
- Because panning or zooming moves the label, re-read `textBox()` or close the editor when the view changes.

## Duplicating and copy/paste

`drawings.duplicate(drawing)` creates a copy with a new ID, places it on top, and offsets it by ~20 pixels (snapped to whole bars) toward the center of the pane.

`Ctrl+C` (`Cmd+C`) copies selected drawings and `Ctrl+V` (`Cmd+V`) pastes them—offsetting each paste slightly further—even across different charts on the same page. Copy/paste uses an internal buffer rather than the system clipboard; if nothing is selected or copied, the browser handles the shortcut normally.

## Drawings and autoscale

By default, price scales only fit series data, so drawings above or below the candles can sit off-screen. Set `autoscale: true` on a drawing to include it in its price scale's autoscale range whenever its time span overlaps the viewport:

```ts
drawings.add({ type: 'horizontalLine', points: [{ time: t1, price: 250 }], options: { autoscale: true } });
zone.applyOptions({ autoscale: true });
```

- Drawings contribute all of their anchor prices, including every Fibonacci level and both lines of a parallel channel. Horizontal lines apply across all times, vertical lines have no price, and rays or extended lines contribute only their two anchor points.
- The combined range of visible series and opted-in drawings is padded by `scaleMargins`. Manual scales (`autoScale: false`) and scales with no visible series ignore drawing autoscale.
- While a drawing is being dragged, its previous autoscale contribution stays frozen so the price axis does not jump under your cursor; the scale refits on release.
- Opt-in autoscale checks only drawings with `autoscale: true` on range-computing frames (pan, zoom, or new data), adding ~2 µs for 1,000 drawings (see [stage-4-follow-ups.md](../benchmarks/stage-4-follow-ups.md)). Hovering triggers no range calculation.

## Coordinates, layers, and performance

Anchor points are stored as UTC timestamps rather than bar indexes, so drawings stay anchored across prepends, deletions, and resolution changes. Timestamps between bars sit proportionally between them; timestamps past the last bar project into future space using the latest bar interval. If a drawing's anchor sits outside the main thread's cached bar window, the engine looks up its position asynchronously and renders it on the next frame. When zoomed out into aggregated buckets, new points snap to the bucket's first bar so they stay on the same bar when you zoom back in or restore state.

Drawings render on their own canvas layer between the series and crosshair layers. Hovering only repaints the crosshair layer, and actively dragged drawings temporarily move to that layer so other drawings do not repaint while dragging. Hit testing filters by time span first, taking ~0.3 ms for 1,000 drawings (see [stage-4-drawings.md](../benchmarks/stage-4-drawings.md)). Near the page canvas memory budget (`setCanvasBudget(pixels)`, 48M device pixels by default), drawings automatically share the series canvas to stay within mobile browser limits.
