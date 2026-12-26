# Drawings

```ts
const drawings = chart.drawings();

// Let the user draw: clicks (or press, drag and release) place the points.
drawings.startTool('trendLine', { color: '#f5b83d', lineWidth: 2 });

// Or add them in code. Points are times (UTC ms) and prices.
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

// Plain JSON, with a version; `add` takes it back, in this chart or another.
const saved = JSON.stringify(drawings.toJSON());
for (const state of JSON.parse(saved)) {
	otherChart.drawings().add(state);
}
```

A drawing is on a price scale, the default one unless `add` names another (`priceScaleId`), and
stays at its prices in any mode: straight on screen between its points on a logarithmic scale, and
mapped with the scale's base on a percentage or indexed one, as the crosshair reads prices there.

Tools: `trendLine`, `ray`, `extendedLine`, `horizontalLine`, `verticalLine`, `rectangle`,
`parallelChannel` (three points: the third sets the width), `fibRetracement` (`levels` option),
`text` and `priceRange` (change, percentage and bars). Every drawing takes `color`, `lineWidth`,
`lineStyle`, `fillColor`, `text`, `textColor`, `fontSize`, `visible`, `locked` and `autoscale`, and
has a `zIndex`. `add`, `applyOptions` and `startTool` throw for a value of the wrong kind (a `lineWidth`
that is not a finite number, an unknown `lineStyle`) and change nothing, so what is on a chart can
always be saved and [restored](save-restore.md). Options a drawing does not have are ignored.

With the pointer: hovering a drawing shows its handles, pressing selects it, dragging moves it by
whole bars, and dragging a handle moves that point. What is dragged stays under the pointer while new
bars scroll the chart or its price range changes. A rectangle and a price range have eight
handles: the four corners and the middle of each edge (where the side is at least 20 pixels long).
A corner moves in time and price and the middle of an edge along one of them, and what is opposite
stays where it is. They are still two points, in `points()` and in the saved state: the handles are
derived from them, and a box dragged past its opposite side turns inside out. The other tools have
one handle per point; the third point of a parallel channel is the handle of its second line. A
locked drawing can be selected but not moved;
pressing it pans. Escape cancels a drawing being created or dragged, or clears the selection;
Delete and Backspace remove the selected drawing (the chart takes keys once clicked). With the
crosshair in `magnet` mode, points snap to the nearest open, high, low or close of their bar among
the series on the drawing's scale (closes only in `nearest` mode). Touch reaches
lines from further away than a mouse. Events: `created` (also for `add`), `changed` (API changes,
and once at the end of a drag), `removed`, `selected`, `selection`,
`hovered` and `doubleClicked`.

## Selecting several

A click with Shift held adds a drawing to those selected, or takes it out. Dragging the body of one of
them moves them all by the same bars and pixels, Delete removes them, Ctrl+C copies them, and each is
one step to undo. Dragging a handle moves that point alone. Locked drawings among them stay where they
are. A click without Shift selects one drawing again.

```ts
drawings.select([zone, 'line-1']); // instead of what was selected
drawings.selection(); // all of them, in the order they were selected
drawings.subscribe('selection', list => showToolbar(list));
```

`selected()` and the `selected` event are about one drawing as before: of several, the one selected
last.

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

// Several changes in one step, and changes that are not the user's to undo.
drawings.batch(() => {
	zone.applyOptions({ color: '#ef5350' });
	zone.bringToFront();
});
drawings.batch(() => saved.forEach(state => drawings.add(state)), { undoable: false });
```

Adding, removing, clearing, moving, styling and ordering drawings can be undone, whether done with
the pointer, the keyboard or the API: `undo()` and `redo()`, or Ctrl+Z (Cmd+Z) and Shift+Ctrl+Z or
Ctrl+Y while the chart has the focus. A drag is one step from press to release, and so are `clear`
and a `batch`. What handlers of `created`, `changed` and `removed` do to drawings belongs to the
step of the event. During a drag or while a drawing is being placed, `undo` drops that instead.

- An undo sends the events of the changes it makes (`removed` for a drawing whose adding is undone). A
  drawing that comes back is the same object, in its old place among the others.
  What handlers do to drawings during an undo or redo is not recorded, so a handler of `created` that
  adds a second drawing adds another on a redo.
- Changes in a `batch` with `undoable: false` stay when an earlier step is undone. Use it for drawings
  loaded one by one and for those that follow the market, or they fill the history.
- The last 100 steps are kept, without the selection. They are no part of a saved state, and restoring
  drawings with `chart.restoreState` starts over.

## Editing text in place

The library has no text editor, but tells when to open one and where. `doubleClicked` comes for a double
click on a drawing, locked or not, but not for the clicks that place a new one. `drawing.textBox()` is where
its text is, in CSS pixels from the top left corner of the chart, or where it would be if it has none:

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
	container.append(input); // the chart's container, with `position: relative`
	input.focus();
	input.onblur = () => {
		if (input.value !== text) drawing.applyOptions({ text: input.value });
		input.remove();
	};
});
```

- The box is as of the last frame, without padding around the text, and lines are 1.25 times the
  `fontSize` high. `align` is the side that stays when the text gets longer: the right one for a
  horizontal line.
- It is null while the drawing is out of view, and for rectangles, channels and Fibonacci retracements,
  which do not show a text.
- When the chart is panned or zoomed the text moves: read the box again, or close the input.

## Copies

`drawings.duplicate(drawing)` adds a copy, with an id of its own and everything else as in the
original, on top of the others and about 20 pixels beside it (whole bars across), towards the middle
of the pane. Ctrl+C (Cmd+C) copies the selected drawings and Ctrl+V pastes them, further away each time, also
into another chart of the page. They do not touch the clipboard of the system, and without a selected
drawing or something to paste the browser gets the key.

## Drawings and autoscale

By default the price scale fits the series and a drawing above or below them is out of view. With
`autoscale: true` the autoscale of its price scale keeps the drawing in view while the time span of
its points overlaps the pane:

```ts
drawings.add({ type: 'horizontalLine', points: [{ time: t1, price: 250 }], options: { autoscale: true } });
zone.applyOptions({ autoscale: true });
```

- It gives the prices of its points, with every Fibonacci level and both lines of a channel. A
  horizontal line counts at any time, a vertical line has no price, and a ray or an extended line
  counts where its two points are, not where it runs to.
- The range is the series' range and the drawings' together, and the scale's `scaleMargins` go
  around both. A scale with `autoScale` off keeps its range, and a scale without a visible series
  takes nothing from drawings.
- A drawing being dragged keeps what it gave before, so the scale does not move under the pointer;
  the scale fits again when it is released.
- It costs the frames that compute price ranges (a pan, a zoom, new data) one pass over the
  drawings that opted in, which looks at the time span first: about 2 µs for 1,000 of them (see
  [docs/benchmarks/stage-4-follow-ups.md](../benchmarks/stage-4-follow-ups.md)). Hovering computes
  no range.

## Points and layers

Points are stored as times, not bar indexes, so a drawing stays where it was through prepends,
bars removed and a new resolution: a time between two bars sits between them, a time past the last
bar sits in the future at the spacing of the last bars (and stays there while bars arrive at that
spacing). The chart holds only the bars around the view, so a point far from it is looked up in
the data engine; such a drawing appears a frame later. Dragging a drawing moves all of its points,
those far from the view by the same number of bars at the usual spacing of the bars. On a chart
zoomed out so far that many bars share a pixel, a point goes to a bar under that pixel whose time the
chart holds (the first of a bucket, as in the [events](events.md)), so it is on the same bar after a
zoom or a restore.

Drawings have a canvas of their own between the series and the crosshair. Hovering redraws only the
crosshair's layer, and a drawing being dragged moves to that layer, so the others are not redrawn
while it moves. Hit testing first filters by the time span of each drawing and then scans; with
1,000 drawings a hover takes about 0.3 ms of JavaScript (see
[docs/benchmarks/stage-4-drawings.md](../benchmarks/stage-4-drawings.md)). Mobile browsers cap the
memory of all canvases on a page, so near a budget (`setCanvasBudget(pixels)`, 48M device pixels by
default) a chart draws its drawings into the series layer instead of a layer of its own.
