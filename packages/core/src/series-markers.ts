import type { FrameModel } from './model/frame-model.js';
import type { TimeScale } from './model/time-scale.js';
import type { DrawTarget, PanePrimitive, PaneView, PrimitiveBounds } from './primitives.js';
import type { ChartLayout } from './render/layout.js';
import type { Series } from './series.js';

export type SeriesMarkerShape = 'arrowUp' | 'arrowDown' | 'circle' | 'square';

/** A mark on a bar of a series, such as a trade or an event (see `SeriesApi.setMarkers`). */
export interface SeriesMarker {
	/** UTC milliseconds. The marker is on the bar at this time, or else on the last one before it. */
	time: number;
	/**
	 * `above` or `below` the bar on screen (what the series draws there: the high and low of a candle,
	 * the value of a line), or `at` a price.
	 */
	position: 'above' | 'below' | 'at';
	/** The price of a marker placed `at` one. */
	price?: number;
	shape: SeriesMarkerShape;
	/** Any CSS color; the color of axis labels by default. */
	color?: string;
	/** Written beside the shape, away from the bar. */
	text?: string;
	/** Factor of the usual size, 1 by default. */
	size?: number;
	/** Anything that tells the application which marker this is. */
	id?: string;
}

const SHAPES: readonly string[] = ['arrowUp', 'arrowDown', 'circle', 'square'];
const POSITIONS: readonly string[] = ['above', 'below', 'at'];
/** Smallest and largest side of a shape in CSS pixels; between them it is as wide as a bar. */
const MIN_SIZE = 8;
const MAX_SIZE = 14;
/** Space between a bar and its marker, and between two markers of a bar, in CSS pixels. */
const GAP = 3;
/** Markers stacked on one side of a bar at most; of a pixel column of merged bars, one. */
const MAX_STACK = 8;
/** Text widths kept before the cache starts over. */
const MAX_WIDTHS = 1024;

const ABOVE = 0;
const BELOW = 1;
const AT = 2;

/** Copies of the markers by time, or a throw for one that cannot be placed. */
export function checkMarkers(markers: readonly SeriesMarker[]): SeriesMarker[] {
	const checked = markers.map((marker, i) => {
		const bad = (what: string): never => {
			throw new Error(`lumen-ticks: marker ${i} needs ${what}`);
		};
		if (!Number.isFinite(marker.time)) bad('a time in UTC milliseconds');
		if (!POSITIONS.includes(marker.position)) bad(`a position: ${POSITIONS.join(', ')}`);
		if (!SHAPES.includes(marker.shape)) bad(`a shape: ${SHAPES.join(', ')}`);
		if (marker.position === 'at' && !Number.isFinite(marker.price)) bad('a price, as it is placed at one');
		if (marker.size !== undefined && !(marker.size > 0 && marker.size < Infinity)) bad('a size above 0');
		return { ...marker };
	});
	// Stable: markers of one bar are stacked in the order they were given.
	checked.sort((a, b) => a.time - b.time);
	return checked;
}

/** `next`, a larger array, with the values of `old`. */
function grow<T extends Int32Array | Float64Array>(old: T, next: T): T {
	next.set(old);
	return next;
}

/** First index in `[lo, hi)` whose time is above `time` (`after`), or not below it. */
function bound(time: (index: number) => number, lo: number, hi: number, target: number, after: boolean): number {
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		const value = time(mid);
		if (after ? value <= target : value < target) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	return lo;
}

/**
 * The markers of one series: a primitive on the drawings layer above the series.
 *
 * Only the markers in view are placed, found by time among the sorted ones, and each on a row of the
 * window the frame draws from, so any number of markers costs a frame what it shows and the data
 * engine is asked nothing. Zoomed out, a marker that would cover the one before it on its side is
 * left out.
 */
export class SeriesMarkers implements PanePrimitive {
	public readonly zOrder = 'normal';
	/** Over the drawings, which are at 0 and up as the application orders them. */
	public readonly zIndex = 1e9;
	private _markers: SeriesMarker[] = [];
	/** The markers placed by the last update, by index, with their center and side in CSS pixels. */
	private _shown = new Int32Array(32);
	private _x = new Float64Array(32);
	private _y = new Float64Array(32);
	private _size = new Float64Array(32);
	/** y of the text's middle, NaN for none. */
	private _textY = new Float64Array(32);
	private _count = 0;
	/** Items of the series the markers shown hang on, `[_itemFrom, _itemTo)`, and its generation then. */
	private _itemFrom = 0;
	private _itemTo = 0;
	private _generation = -1;
	private readonly _widths = new Map<string, number>();
	private _widthFont = '';
	private readonly _series: Series;
	private readonly _model: FrameModel;
	private readonly _scale: TimeScale;
	private readonly _layout: ChartLayout;
	private readonly _textColor: () => string;

	public constructor(
		series: Series,
		model: FrameModel,
		scale: TimeScale,
		layout: ChartLayout,
		textColor: () => string,
	) {
		this._series = series;
		this._model = model;
		this._scale = scale;
		this._layout = layout;
		this._textColor = textColor;
	}

	/** Takes markers that were checked (`checkMarkers`). */
	public set(markers: SeriesMarker[]): void {
		this._markers = markers;
		// Placed again by the next frame, as if the bars had moved.
		this._generation = -1;
	}

	public get list(): readonly SeriesMarker[] {
		return this._markers;
	}

	/**
	 * Whether the items the markers hang on changed since they were placed: a tick can move the high of
	 * the last bar without changing the view, which is all the chart updates primitives for.
	 */
	public get moved(): boolean {
		const view = this._series.view;
		return (
			view.generation !== this._generation ||
			(view.dirtyTo > view.dirtyFrom && view.dirtyFrom < this._itemTo && view.dirtyTo > this._itemFrom)
		);
	}

	public update(pane: PaneView, bounds: PrimitiveBounds): void {
		const series = this._series;
		const view = series.view;
		this._count = 0;
		this._itemFrom = Infinity;
		this._itemTo = -Infinity;
		this._generation = view.generation;
		const { drawn, geometry } = this._model;
		const markers = this._markers;
		bounds.left = 1;
		bounds.right = 0;
		if (drawn === null || view.count === 0 || markers.length === 0 || !series.seriesOptions.visible) {
			return;
		}
		const times = drawn.time;
		const rowFrom = geometry.from - drawn.start;
		const rowTo = geometry.to - drawn.start;
		const markerTime = (index: number): number => markers[index]!.time;
		const first = bound(markerTime, 0, markers.length, times[rowFrom]!, false);
		// A marker after the last bar of all is on that bar; one after the last bar in view is not in view.
		const atEnd = rowTo >= drawn.count && drawn.rowsTo(this._scale.end) >= this._scale.end;
		const last = atEnd
			? markers.length
			: rowTo < drawn.count
				? bound(markerTime, first, markers.length, times[rowTo]!, false)
				: bound(markerTime, first, markers.length, times[rowTo - 1]!, true);
		const ratio = pane.pixelRatio;
		const rows = 2 ** geometry.shift;
		const base = Math.min(MAX_SIZE, Math.max(MIN_SIZE, pane.barSpacing * rows));
		const textHeight = this._layout.fontSize();
		const stack = [0, 0];
		const stacked = [0, 0];
		const lastX = [-Infinity, -Infinity, -Infinity];
		// Right ends of the texts so far, and of those of earlier bars, which a text may not reach into.
		const textEnd = [-Infinity, -Infinity, -Infinity];
		const clear = [-Infinity, -Infinity, -Infinity];
		let row = rowFrom;
		let item = -1;
		for (let i = first; i < last; i++) {
			const marker = markers[i]!;
			row = bound(index => times[index]!, row, rowTo, marker.time, true) - 1;
			if (row < rowFrom) {
				row = rowFrom;
				continue;
			}
			const element = drawn.start + row;
			const k = view.merged
				? Math.floor(geometry.origin + Math.max(element * rows, this._scale.first) * geometry.spacing) - view.x[0]!
				: element - geometry.from;
			if (!(k >= 0 && k < view.count)) {
				continue;
			}
			if (k !== item) {
				item = k;
				stack[ABOVE] = 0;
				stack[BELOW] = 0;
				stacked[ABOVE] = 0;
				stacked[BELOW] = 0;
				clear[ABOVE] = textEnd[ABOVE]!;
				clear[BELOW] = textEnd[BELOW]!;
				clear[AT] = textEnd[AT]!;
			}
			const side = marker.position === 'above' ? ABOVE : marker.position === 'below' ? BELOW : AT;
			const size = base * (marker.size ?? 1);
			const x = (view.x[k]! + (view.merged ? 0.5 : 0)) / ratio;
			let y: number;
			if (side === AT) {
				y = series.deviceY(marker.price!) / ratio;
				if (x !== lastX[AT] && x - lastX[AT]! < 1) {
					continue;
				}
			} else {
				const other = x !== lastX[side];
				if ((other && x - lastX[side]! < size * 0.75) || stacked[side]! >= (view.merged ? 1 : MAX_STACK)) {
					continue;
				}
				const edge = (side === ABOVE ? view.yHigh[k]! : view.yLow[k]!) / ratio;
				const away = stack[side]! + GAP + size / 2;
				y = side === ABOVE ? edge - away : edge + away;
			}
			// NaN: a bar without a value, or a price the scale cannot show.
			if (y !== y) {
				continue;
			}
			lastX[side] = x;
			let textY = NaN;
			if (marker.text !== undefined && marker.text !== '') {
				const half = this._textWidth(marker.text) / 2;
				if (x - half > clear[side]!) {
					textY = side === BELOW ? y + size / 2 + textHeight * 0.6 : y - size / 2 - textHeight * 0.6;
					textEnd[side] = Math.max(textEnd[side]!, x + half + 2);
				}
			}
			if (side !== AT) {
				stack[side] = stack[side]! + GAP + size + (textY === textY ? textHeight * 1.2 : 0);
				stacked[side] = stacked[side]! + 1;
				this._itemFrom = Math.min(this._itemFrom, k);
				this._itemTo = Math.max(this._itemTo, k + 1);
			}
			this._place(i, x, y, size, textY);
		}
		if (this._count > 0) {
			bounds.left = 0;
			bounds.right = pane.width;
		}
	}

	public draw(target: DrawTarget): void {
		const { context: ctx, pixelRatio: ratio } = target;
		const plain = this._textColor();
		ctx.save();
		ctx.font = this._layout.font;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		for (let i = 0; i < this._count; i++) {
			const marker = this._markers[this._shown[i]!]!;
			const x = this._x[i]! * ratio;
			const y = this._y[i]! * ratio;
			const half = (this._size[i]! * ratio) / 2;
			ctx.fillStyle = marker.color ?? plain;
			ctx.beginPath();
			switch (marker.shape) {
				case 'circle':
					ctx.arc(x, y, half, 0, 2 * Math.PI);
					break;
				case 'square': {
					const side = Math.max(1, Math.round(half * 1.8));
					ctx.rect(Math.round(x - side / 2), Math.round(y - side / 2), side, side);
					break;
				}
				default: {
					// Head and shaft; `tip` points up or down.
					const tip = marker.shape === 'arrowUp' ? -half : half;
					const shaft = half * 0.4;
					ctx.moveTo(x, y + tip);
					ctx.lineTo(x + half, y);
					ctx.lineTo(x + shaft, y);
					ctx.lineTo(x + shaft, y - tip);
					ctx.lineTo(x - shaft, y - tip);
					ctx.lineTo(x - shaft, y);
					ctx.lineTo(x - half, y);
					ctx.closePath();
				}
			}
			ctx.fill();
			const textY = this._textY[i]!;
			if (textY === textY) {
				ctx.fillStyle = plain;
				ctx.fillText(marker.text!, x, textY * ratio);
			}
		}
		ctx.restore();
	}

	/** The topmost marker drawn at a point of the pane, or null. */
	public at(x: number, y: number): SeriesMarker | null {
		for (let i = this._count - 1; i >= 0; i--) {
			const reach = this._size[i]! / 2 + 2;
			if (Math.abs(x - this._x[i]!) <= reach && Math.abs(y - this._y[i]!) <= reach) {
				return this._markers[this._shown[i]!]!;
			}
		}
		return null;
	}

	private _place(index: number, x: number, y: number, size: number, textY: number): void {
		const at = this._count++;
		if (at === this._shown.length) {
			this._shown = grow(this._shown, new Int32Array(at * 2));
			this._x = grow(this._x, new Float64Array(at * 2));
			this._y = grow(this._y, new Float64Array(at * 2));
			this._size = grow(this._size, new Float64Array(at * 2));
			this._textY = grow(this._textY, new Float64Array(at * 2));
		}
		this._shown[at] = index;
		this._x[at] = x;
		this._y[at] = y;
		this._size[at] = size;
		this._textY[at] = textY;
	}

	private _textWidth(text: string): number {
		const font = this._layout.font;
		if (font !== this._widthFont || this._widths.size >= MAX_WIDTHS) {
			this._widthFont = font;
			this._widths.clear();
		}
		let width = this._widths.get(text);
		if (width === undefined) {
			width = this._layout.textWidth(text);
			this._widths.set(text, width);
		}
		return width;
	}
}
