# Primitives and custom renderers

Built-in drawings are implemented as pane primitives. You can use the same API to draw custom shapes, zones, or overlays directly on the chart's canvas layers.

```ts
import {
	type DrawTarget,
	HIT_BODY,
	HIT_NONE,
	type PanePrimitive,
	type PaneView,
	type PrimitiveBounds,
	type SeriesItems,
} from '@lumen-ticks/core';

class SessionBox implements PanePrimitive {
	readonly zOrder = 'bottom'; // 'bottom' (behind series), 'normal' (default, with drawings), or 'top'
	private left = 0;
	private right = 0;

	constructor(
		private from: number,
		private to: number,
	) {}

	// Runs only when the view changes or you call `host.requestUpdate()`, not on every frame.
	update(view: PaneView, bounds: PrimitiveBounds) {
		this.left = view.logicalToX(view.timeToLogical(this.from));
		this.right = view.logicalToX(view.timeToLogical(this.to));
		bounds.left = this.left;
		bounds.right = this.right;
	}

	draw({ context, pixelRatio, height }: DrawTarget) {
		context.fillStyle = 'rgba(41, 98, 255, 0.06)';
		context.fillRect(this.left * pixelRatio, 0, (this.right - this.left) * pixelRatio, height * pixelRatio);
	}

	hitTest(x: number, y: number, tolerance: number) {
		return x >= this.left - tolerance && x <= this.right + tolerance ? HIT_BODY : HIT_NONE;
	}
}

chart.attachPrimitive(new SessionBox(open, close)); // or series.attachPrimitive(...)

// Replace the built-in drawing code for any series or indicator output.
rsi.output().setRenderer({
	draw({ context }: DrawTarget, items: SeriesItems) {
		for (let i = 0; i < items.count; i++) {
			context.fillRect(items.x[i] - 1, items.yClose[i] - 1, 2, 2);
		}
	},
});
```

A primitive converts times and prices to coordinates through `PaneView` (`logicalToX`, `timeToLogical`, `priceToY`, etc.), chooses its `zOrder` layer, and can optionally implement `hitTest` and `drawHighlight` for hover feedback. Because `update` and `draw` run on the render path, avoid allocating objects inside them.

## Participating in autoscale

Primitives do not affect price-scale autoscale unless they implement an `autoscale` method. When present, the chart calls it on every range-computing frame to collect prices that should stay visible:

```ts
import type { AutoscaleRange, PaneView } from '@lumen-ticks/core';

class Band implements PanePrimitive {
	// ... `draw` and `update` as above.

	// `range.from` and `range.to` are the logical bar positions at the left and right edges.
	autoscale(range: AutoscaleRange, view: PaneView): boolean {
		if (view.timeToLogical(this.to) < range.from || view.timeToLogical(this.from) > range.to) {
			return false; // out of view
		}
		range.low = this.low;
		range.high = this.high;
		return true;
	}
}
```

- **Timing:** `autoscale` runs before `update` on frames that recompute price ranges (pan, zoom, new data, or option changes), never on pointer moves. Because the price range is not finalized yet, only time conversions on `view` are valid inside `autoscale`. Avoid allocations, and call `host.requestUpdate()` if your bounds change independently of the viewport.
- **Target scale:** Primitives attached via `chart.attachPrimitive` join the default price scale; those attached via `series.attachPrimitive` join that series' scale. Return raw prices—the chart automatically maps them for logarithmic, percentage, or indexed scales (dropping non-positive prices in log mode).
- **Precedence:** The scale fits the combined min/max of visible series and responding primitives, then applies `scaleMargins`. Manual scales (`autoScale: false` or `setVisibleRange`) and scales with no visible series ignore primitive autoscale.
- **Overhead:** Only primitives that define `autoscale` are called; charts without them pay a single array length check. Built-in drawings use this same mechanism when `autoscale: true` is set (see [Drawings](drawings.md)).

## Effect on partial tick redraws

Normally, live ticks only repaint the changed pixel columns on the series layer (`redraw: 'auto'`). Because the chart cannot know which pixels a `bottom` primitive or a custom series renderer touches, using either causes ticks to repaint the full series layer (the same happens when drawings share the series layer near the canvas memory budget).
