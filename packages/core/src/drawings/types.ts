import { DEFAULT_PRICE_SCALE_ID, type LineStyle } from '../options.js';
import { type Fail, type Plain, type Where, conform } from '../shared/conform.js';

/** The built-in drawing tools. */
export type DrawingType =
	| 'trendLine'
	| 'ray'
	| 'extendedLine'
	| 'horizontalLine'
	| 'verticalLine'
	| 'rectangle'
	| 'parallelChannel'
	| 'fibRetracement'
	| 'text'
	| 'priceRange';

export const DRAWING_TYPES: readonly DrawingType[] = [
	'trendLine',
	'ray',
	'extendedLine',
	'horizontalLine',
	'verticalLine',
	'rectangle',
	'parallelChannel',
	'fibRetracement',
	'text',
	'priceRange',
];

/** Number of points of each tool. */
export const POINT_COUNTS: Readonly<Record<DrawingType, number>> = {
	trendLine: 2,
	ray: 2,
	extendedLine: 2,
	horizontalLine: 1,
	verticalLine: 1,
	rectangle: 2,
	parallelChannel: 3,
	fibRetracement: 2,
	text: 1,
	priceRange: 2,
};

/**
 * One point of a drawing: a time (UTC milliseconds) and a price. Times need not be times of bars: a
 * time between two bars sits between them, and a time past the last bar sits in the future at the
 * spacing of the last bars, so a drawing keeps its place through prepends, deletions and changes of
 * resolution.
 */
export interface DrawingPoint {
	time: number;
	price: number;
}

/** Style and flags of a drawing. Every tool takes all of them and ignores what it has no use for. */
export interface DrawingOptions {
	/** Color of lines and borders. */
	color: string;
	/** Width of lines in CSS pixels. */
	lineWidth: number;
	lineStyle: LineStyle;
	/** Fill of rectangles, channels, Fibonacci levels, price ranges and text backgrounds; '' for none. */
	fillColor: string;
	/** Text of a text drawing, or a label on a line; '' for none. Lines are separated by `\n`. */
	text: string;
	textColor: string;
	/** Font size in CSS pixels; the family is the chart's `layout.fontFamily`. */
	fontSize: number;
	/** Levels of a Fibonacci retracement: 0 at the second point, 1 at the first. */
	levels: number[];
	visible: boolean;
	/** A locked drawing can be selected but not moved, edited or deleted with the keyboard. */
	locked: boolean;
	/**
	 * Whether the autoscale of its price scale keeps the drawing in view while its points' time span
	 * overlaps the pane (a horizontal line: always): the prices of its points, with every Fibonacci
	 * level and both lines of a channel. Default false: drawings leave the scale to the series.
	 */
	autoscale: boolean;
}

/** Version of `DrawingState`. A state of another version is refused by `DrawingsApi.add`. */
export const DRAWING_STATE_VERSION = 1;

/**
 * Plain-JSON state of a drawing: what `toJSON` returns and `DrawingsApi.add` takes back. Stable
 * across versions of the library while `version` is the same.
 */
export interface DrawingState {
	version: typeof DRAWING_STATE_VERSION;
	id: string;
	type: DrawingType;
	points: DrawingPoint[];
	options: DrawingOptions;
	/** Order among drawings: higher is drawn on top; equal ones in the order they were added. */
	zIndex: number;
	/** Pane it is drawn on; 0, the price pane. */
	pane: number;
	/**
	 * Id of the price scale its prices are on: `default`, or the id of another scale (see
	 * `ChartOptions.priceScales`). On a percentage or indexed scale prices map with the scale's base,
	 * as the crosshair reads them.
	 */
	priceScaleId: string;
}

/** What `DrawingsApi.add` takes: a state, with everything but the type and points optional. */
export interface DrawingInput {
	type: DrawingType;
	points: readonly DrawingPoint[];
	options?: Partial<DrawingOptions>;
	/** One that is not taken; a new one is made without it, or for an empty one. */
	id?: string;
	zIndex?: number;
	/** 0, the only pane there is. */
	pane?: number;
	/** The default scale without it, or for an empty one. */
	priceScaleId?: string;
	version?: number;
}

export { DEFAULT_PRICE_SCALE_ID };

const BLUE = '#2962ff';

export const DEFAULT_FIB_LEVELS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

const BASE_OPTIONS: DrawingOptions = {
	color: BLUE,
	lineWidth: 2,
	lineStyle: 'solid',
	fillColor: '',
	text: '',
	textColor: BLUE,
	fontSize: 12,
	levels: DEFAULT_FIB_LEVELS as number[],
	visible: true,
	locked: false,
	autoscale: false,
};

const FILLS: Partial<Record<DrawingType, Partial<DrawingOptions>>> = {
	rectangle: { fillColor: 'rgba(41, 98, 255, 0.15)' },
	parallelChannel: { fillColor: 'rgba(41, 98, 255, 0.1)' },
	fibRetracement: { lineWidth: 1, fillColor: 'rgba(41, 98, 255, 0.06)' },
	priceRange: { lineWidth: 1, fillColor: 'rgba(41, 98, 255, 0.15)' },
	text: { text: 'Text', fontSize: 14 },
};

/** Where the text of a drawing is, in CSS pixels from the chart element's top left corner. */
export interface DrawingTextBox {
	left: number;
	top: number;
	/** Of the longest line; 0 without text. */
	width: number;
	/** Of all lines, each 1.25 times the `fontSize`; of one line without text. */
	height: number;
	/** The side that stays when the text gets longer. */
	align: 'left' | 'right';
}

/** A drawing on the chart. */
export interface DrawingApi {
	readonly id: string;
	readonly type: DrawingType;
	/** Order among drawings: higher is drawn on top. */
	readonly zIndex: number;
	/** A copy of the points. */
	points(): DrawingPoint[];
	/** Replaces the points; as many as the tool has (see `POINT_COUNTS`). */
	setPoints(points: readonly DrawingPoint[]): void;
	options(): Readonly<DrawingOptions>;
	/**
	 * Merges options; values left out or undefined keep theirs. A value of the wrong kind throws, and
	 * nothing changes.
	 */
	applyOptions(options: Partial<DrawingOptions>): void;
	setZIndex(zIndex: number): void;
	/** Puts it above every other drawing. */
	bringToFront(): void;
	/** Puts it below every other drawing. */
	sendToBack(): void;
	/**
	 * Where its text is, or would be if it had one, as of the last frame: to put an input over it. Null
	 * while it is out of view, and for the tools that do not show a text.
	 */
	textBox(): DrawingTextBox | null;
	/** Plain-JSON state, which `DrawingsApi.add` takes back. */
	toJSON(): DrawingState;
	remove(): void;
}

/** Events of `DrawingsApi.subscribe` with a drawing. */
export type DrawingEvent = 'created' | 'changed' | 'removed' | 'doubleClicked';
/** Events of `DrawingsApi.subscribe` with a drawing or null. */
export type DrawingStateEvent = 'selected' | 'hovered';

/**
 * The drawings of a chart, and the tools that create them with the pointer.
 *
 * With a tool started, clicks (or presses, drags and releases) place its points; the drawing is
 * created when the last one is placed, selected, and the tool ends. Without one, hovering a drawing
 * highlights it, pressing selects it, and dragging moves it, or one of its points by its handle.
 * Escape cancels a drawing being created or dragged and otherwise clears the selection; Delete and
 * Backspace remove the selected drawing unless it is locked. Ctrl or Cmd with Z undoes and with
 * Shift and Z (or Ctrl with Y) redoes; with C and V it copies and pastes drawings. The chart takes keys once it has the
 * focus, which a click on it gives. With the crosshair in magnet mode, points placed or dragged by
 * a handle snap to the open, high, low or close of their bar.
 */
export interface DrawingsApi {
	/**
	 * Adds a drawing, also from the state another chart's `toJSON` returned. Throws for one that is
	 * malformed: every drawing on a chart can be saved and restored.
	 */
	add(drawing: DrawingInput): DrawingApi;
	get(id: string): DrawingApi | null;
	/** Every drawing, bottom to top. */
	list(): DrawingApi[];
	remove(drawing: DrawingApi | string): void;
	clear(): void;
	/**
	 * Adds a copy of a drawing with an id of its own, on top of the others and 20 pixels beside the
	 * original, so the two can be told apart. Throws for a drawing the chart does not have.
	 */
	duplicate(drawing: DrawingApi | string): DrawingApi;
	/**
	 * Takes back the last step: a drawing added, removed or changed, by the user or through the API.
	 * What the pointer does from press to release is one step, and so is a `batch`, and what handlers
	 * of drawing events do belongs to the step of the event. A drag in progress or a drawing being
	 * placed is dropped instead. A removed drawing comes back as the object it was. Returns false when
	 * there was nothing to take back, and in a batch or a handler of a drawing event. The last 100
	 * steps are kept; `ChartApi.restoreState` starts over.
	 */
	undo(): boolean;
	/** Does the step undone last again, until another change is made. Returns as `undo`. */
	redo(): boolean;
	/** Whether `undo` has a step to take back; current in handlers of drawing events. */
	canUndo(): boolean;
	canRedo(): boolean;
	/**
	 * Makes the changes `changes` makes to the drawings one step to undo. With `undoable: false` they
	 * are none, for what the user did not do: drawings loaded from a server, a line that follows the
	 * price.
	 */
	batch(changes: () => void, options?: { undoable?: boolean }): void;
	/** Starts creating a drawing with the pointer; `options` style it. Cancels a tool already started. */
	startTool(type: DrawingType, options?: Partial<DrawingOptions>): void;
	/** Stops the tool, dropping a drawing whose points are not all placed. */
	cancelTool(): void;
	activeTool(): DrawingType | null;
	/** Selects a drawing, or several, instead of those selected; null for none. */
	select(drawing: DrawingApi | string | readonly (DrawingApi | string)[] | null): void;
	/** The selected drawing; of several, the one selected last. */
	selected(): DrawingApi | null;
	/** Every selected drawing, in the order they were selected. */
	selection(): DrawingApi[];
	hovered(): DrawingApi | null;
	/** The topmost drawing at `(x, y)`, CSS pixels from the chart element's top left corner. */
	hitTest(x: number, y: number): DrawingApi | null;
	/** The state of every drawing, bottom to top. */
	toJSON(): DrawingState[];
	/**
	 * Calls `handler` on an event; returns a function that stops it. `created` comes for drawings
	 * added through `add` too; `changed` for changes through the API, and once at the end of a drag.
	 * `doubleClicked` is a double click on a drawing, locked or not, with any tool put away.
	 * `selected` tells what `selected()` returns from now on, `selection` what `selection()` does: also
	 * when a drawing joins or leaves those selected.
	 */
	subscribe(event: DrawingEvent, handler: (drawing: DrawingApi) => void): () => void;
	subscribe(event: DrawingStateEvent, handler: (drawing: DrawingApi | null) => void): () => void;
	subscribe(event: 'selection', handler: (drawings: DrawingApi[]) => void): () => void;
}

/** The options a new drawing of `type` has when it is given none. */
export function drawingOptions(type: DrawingType): DrawingOptions {
	return { ...BASE_OPTIONS, ...FILLS[type] };
}

const OPTIONS_TEMPLATE = BASE_OPTIONS as unknown as Plain;

/**
 * Takes the options `given` sets over into `options`. A value of the wrong kind throws with `fail`,
 * which gets `where` and the key: a drawing that took it could be saved but not restored. Keys no
 * drawing has are ignored, as in a state.
 */
export function takeOptions(
	given: unknown,
	options: DrawingOptions,
	where: Where = () => 'options',
	fail: Fail = failDrawing,
): DrawingOptions {
	conform(given, OPTIONS_TEMPLATE, where, fail, '', options as unknown as Plain);
	return options;
}

/** Throws for a drawing the application gave that is not one. */
export function failDrawing(path: string, reason: string): never {
	throw new Error(`lumen-ticks: invalid drawing: ${path} ${reason}`);
}
