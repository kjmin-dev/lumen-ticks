import type { TimeIndex } from '../model/time-index.js';
import { type DrawTarget, HIT_BODY, HIT_NONE, type PanePrimitive, type PrimitiveBounds } from '../primitives.js';
import type { HitResult, PaneViewState, PrimitiveEntry, PrimitiveLayers } from '../render/primitive-host.js';
import { Drawing, type DrawingOwner, type DrawingStyle } from './drawing.js';
import { type DrawingEdit, DrawingHistory, type DrawingSnapshot, withChange } from './history.js';
import {
	type DrawingApi,
	type DrawingEvent,
	type DrawingInput,
	type DrawingOptions,
	type DrawingPoint,
	type DrawingState,
	type DrawingStateEvent,
	type DrawingType,
	type DrawingsApi,
	POINT_COUNTS,
	drawingOptions,
	takeOptions,
} from './types.js';

/** Hit tolerance around lines and handles, in CSS pixels, for a mouse and for touch or a pen. */
export const MOUSE_TOLERANCE = 4;
export const TOUCH_TOLERANCE = 12;
/** Movement that turns a press into a drag, in CSS pixels; for touch, which is less precise, more. */
const MOUSE_SLOP = 3;
const TOUCH_SLOP = 8;

/** What the drawings need from the chart. */
export interface DrawingsHost {
	readonly layers: PrimitiveLayers;
	readonly times: TimeIndex;
	/** The view of a price scale, made with the scale if the chart has none of that id. */
	view(priceScaleId: string): PaneViewState;
	viewAt(y: number): PaneViewState;
	/** Left edge of the pane in the chart element, CSS pixels. */
	paneLeft(): number;
	/** The overlay must be drawn again. */
	invalidateOverlay(): void;
	/**
	 * The price a point placed at bar `index` and pane row `y` takes: with the crosshair in magnet
	 * mode, the open, high, low or close of the bar nearest to `y`; otherwise the price at `y`.
	 */
	snapPrice(index: number, y: number, view: PaneViewState): number;
	/** The bar nearest to `index` whose time is held (see `TimeIndex.nearestHeld`). */
	barAt(index: number): number;
	/** Reports an error thrown by an event handler without unwinding the chart. */
	report(error: unknown): void;
}

/** What the pointer is doing to drawings. */
const IDLE = 0;
/** A tool is started and waits for its first point. */
const ARMED = 1;
/** Some points of a new drawing are placed; the next follows the pointer. */
const PLACING = 2;
/** A drawing is pressed and may be dragged. */
const PRESSED = 3;
/** A drawing is being dragged. */
const DRAGGING = 4;

type Handler = (value: DrawingApi | DrawingApi[] | null) => void;

/** How far a copy is from its original, in CSS pixels each way: enough to tell the two apart. */
const COPY_OFFSET = 20;

/** The drawings copied last with the keyboard, for every chart of the page. */
let copied: DrawingState[] = [];
/** How often they were pasted. */
let pastes = 0;

/** A drawing that is moved, and where its points were before. */
class Grip {
	public readonly times: Float64Array;
	public readonly prices: Float64Array;
	public readonly logical: Float64Array;
	/** Where the move puts the points: time and price of each. */
	public readonly targets: Float64Array;

	public constructor(public readonly drawing: Drawing) {
		this.times = drawing.times.slice();
		this.prices = drawing.prices.slice();
		this.logical = drawing.logical.slice();
		this.targets = new Float64Array(2 * drawing.count);
	}

	/** The points before the move. */
	public points(): DrawingPoint[] {
		return Array.from(this.times, (time, k) => ({ time, price: this.prices[k]! }));
	}

	/** Puts the points where the move aims. */
	public land(): void {
		for (let k = 0; k < this.drawing.count; k++) {
			this.drawing.setPoint(k, this.targets[2 * k]!, this.targets[2 * k + 1]!);
		}
		this.drawing.pointsChanged();
	}

	/** Puts the points back to where they were. */
	public putBack(): void {
		for (let k = 0; k < this.drawing.count; k++) {
			this.drawing.setPoint(k, this.times[k]!, this.prices[k]!);
		}
		this.drawing.pointsChanged();
	}
}

/**
 * The drawings of a chart: the API, the events, and the pointer and keyboard interaction that
 * creates and edits them. Each drawing is a pane primitive in the drawings layer; the one being
 * created or dragged leaves that layer for the overlay, so editing it redraws nothing else.
 */
export class Drawings implements DrawingsApi, DrawingOwner {
	public readonly style: DrawingStyle;
	/** Cursor the chart should show, or '' for its own. */
	public cursor = '';
	private readonly _host: DrawingsHost;
	private readonly _byId = new Map<string, Drawing>();
	private readonly _handlers = new Map<string, Set<Handler>>();
	private readonly _hit: HitResult = { entry: null, hit: HIT_NONE };
	private readonly _history = new DrawingHistory(drawing => this._snapshot(drawing));

	private _state = IDLE;
	private _tool: DrawingType | null = null;
	private _toolOptions: Partial<DrawingOptions> | undefined;
	/** The drawing being created or dragged; it is drawn on the overlay meanwhile. */
	private _editing: Drawing | null = null;
	/** Points of the new drawing placed so far. */
	private _placed = 0;
	/** The selected drawings, in the order they were selected. */
	private _selection: readonly Drawing[] = [];
	/** Entry under the pointer and what part of it, for the highlight. */
	private _hovered: PrimitiveEntry | null = null;
	private _hoveredHit = HIT_NONE;
	private _tolerance = MOUSE_TOLERANCE;
	private _slop = MOUSE_SLOP;
	/** Press of the gesture in progress, pane CSS pixels, and whether it moved past the slop. */
	private _pressX = 0;
	private _pressY = 0;
	/** The logical position and the price pressed, which a dragged drawing keeps under the pointer. */
	private _pressLogical = 0;
	private _pressPrice = 0;
	/** Where the pointer holds the drawing being edited, and the version of the view it was placed with. */
	private _heldX = 0;
	private _heldY = 0;
	private _heldView = -1;
	private _pressing = false;
	private _moved = false;
	/** The drawing pressed, and the handle being dragged (`1 + k`, see `Drawing.moveHandle`) or its body (0). */
	private _pressedDrawing: Drawing | null = null;
	private _dragHit = HIT_BODY;
	/**
	 * The drawings a drag moves: the one pressed and, by its body, the others selected with it. Where
	 * they were before, to move from and to put them back on Escape.
	 */
	private _grips: readonly Grip[] = [];
	/** The drawings the last press and the one before it landed on, for a double click. */
	private _lastPressed: Drawing | null = null;
	private _pressedBefore: Drawing | null = null;
	/** What the press makes the selection if it turns out a click and not a drag, or null. */
	private _clicked: readonly Drawing[] | null = null;
	private _zMin = 0;
	private _zMax = 0;
	/** Taken by `Drawing.update` for a drawing on the overlay, whose bounds nothing reads. */
	private readonly _bounds: PrimitiveBounds = { left: 0, top: 0, right: 0, bottom: 0 };
	/** Index, time and price of the point under the pointer (see `_pointAt`). */
	private readonly _point = new Float64Array(3);

	public constructor(host: DrawingsHost, style: DrawingStyle) {
		this._host = host;
		this.style = style;
	}

	/** Whether presses should wait for the frame to tell whether they hit a drawing. */
	public get active(): boolean {
		return this._tool !== null || this._host.layers.size > 0;
	}

	public get count(): number {
		return this._byId.size;
	}

	public get editing(): Drawing | null {
		return this._editing;
	}

	// DrawingsApi

	public add(input: DrawingInput): DrawingApi {
		const state = Drawing.stateOf(input);
		if (this._byId.has(state.id)) {
			throw new Error(`lumen-ticks: a drawing with id "${state.id}" exists already`);
		}
		const view = this._viewOf(state.priceScaleId);
		const drawing = new Drawing(this, state);
		// Around the event too: what its handlers do to the drawings is part of the step.
		this._history.begin();
		this._history.touch(drawing);
		this._attach(drawing, view);
		this._emit('created', drawing);
		this._history.end();
		return drawing;
	}

	public get(id: string): DrawingApi | null {
		return this._byId.get(id) ?? null;
	}

	public list(): DrawingApi[] {
		const layer = this._host.layers.normal;
		layer.sort();
		const list: DrawingApi[] = [];
		for (const entry of layer.entries) {
			if (
				entry.owner === this &&
				(entry.primitive as Drawing).alive &&
				this._byId.has((entry.primitive as Drawing).id)
			) {
				list.push(entry.primitive as Drawing);
			}
		}
		return list;
	}

	public remove(drawing: DrawingApi | string): void {
		const target = typeof drawing === 'string' ? this._byId.get(drawing) : (drawing as Drawing);
		if (target === undefined || !target.alive || this._byId.get(target.id) !== target) {
			return;
		}
		if (this._pressedDrawing === target) {
			// Removed while pressed or dragged (by an event handler): the gesture ends with it. It is put
			// back first, so that an undo brings it back to where it was and not to the middle of the way.
			this._endDrag(false);
		} else if (this._pressedDrawing !== null) {
			// One that is dragged along leaves the others to go on.
			const grip = this._grips.find(other => other.drawing === target);
			if (grip !== undefined) {
				this._grips = this._grips.filter(other => other !== grip);
				grip.putBack();
			}
		}
		this._history.begin();
		this._history.touch(target);
		this._byId.delete(target.id);
		target.alive = false;
		this._host.layers.detach(target);
		if (this._hovered?.primitive === target) {
			this._setHovered(null, HIT_NONE);
		}
		if (this._selection.includes(target)) {
			this._select(this._selection.filter(other => other !== target));
		}
		this._host.invalidateOverlay();
		this._emit('removed', target);
		this._history.end();
	}

	public clear(): void {
		this.cancelTool();
		this._history.begin();
		if (this._selection.length > 1) {
			// At once, not one after the other with an event for each.
			this._select([]);
		}
		// From the top down: the layer finds its last entry at once, so a thousand drawings go in a
		// thousand steps, not half a million.
		const drawings = this.list();
		for (let i = drawings.length - 1; i >= 0; i--) {
			this.remove(drawings[i]!);
		}
		for (const drawing of this._byId.values()) {
			this.remove(drawing);
		}
		this._history.end();
	}

	public duplicate(drawing: DrawingApi | string): DrawingApi {
		const id = typeof drawing === 'string' ? drawing : drawing.id;
		const original = this._byId.get(id);
		if (original === undefined || (typeof drawing !== 'string' && drawing !== original)) {
			throw new Error(`lumen-ticks: there is no drawing with id "${id}" to duplicate`);
		}
		return this._copy([original.toJSON()])[0]!;
	}

	public undo(): boolean {
		return this._dropGesture() || this._apply(true);
	}

	public redo(): boolean {
		return this._dropGesture() || this._apply(false);
	}

	public canUndo(): boolean {
		return this._state === DRAGGING || this._state === PLACING || this._history.canUndo;
	}

	public canRedo(): boolean {
		return this._history.canRedo;
	}

	public batch(changes: () => void, options: { undoable?: boolean } = {}): void {
		const history = this._history;
		const recorded = options.undoable !== false;
		if (recorded) {
			history.begin();
		} else {
			history.pause();
		}
		try {
			changes();
		} finally {
			if (recorded) {
				history.end();
			} else {
				history.resume();
			}
		}
	}

	/**
	 * Makes the drawings those of checked states (see `Drawing.stateOf`), for a restore, matching
	 * them by id. A drawing whose state says what it is already is left alone: no event, and its
	 * positions and geometry stay. One that differs in points, options or z-index takes them in place,
	 * with one `changed`. A drawing no state names is removed (`removed`), as is one whose state has
	 * another type or price scale, which a drawing cannot change; the states without a drawing are
	 * added (`created`). The drawings end up in the order of the states, bottom to top. A tool or a
	 * drag in progress ends first; a selected drawing that stays, stays selected. The history starts
	 * over: its steps are about drawings that may be others now.
	 */
	public restore(states: readonly ConstructorParameters<typeof Drawing>[1][]): void {
		this.cancelTool();
		this._endDrag(false);
		this._history.pause();
		this._restore(states);
		this._history.resume();
		this._history.clear();
	}

	private _restore(states: readonly ConstructorParameters<typeof Drawing>[1][]): void {
		const byId = this._byId;
		if (byId.size > 0) {
			const kept = new Set<Drawing>();
			for (const state of states) {
				const existing = byId.get(state.id);
				if (
					existing !== undefined &&
					existing.type === state.type &&
					existing.priceScaleId === state.priceScaleId &&
					existing.pane === state.pane
				) {
					kept.add(existing);
				}
			}
			if (kept.size < byId.size) {
				// From the top down, as in `clear`.
				const drawings = this.list();
				for (let i = drawings.length - 1; i >= 0; i--) {
					if (!kept.has(drawings[i] as Drawing)) {
						this.remove(drawings[i]!);
					}
				}
				for (const drawing of byId.values()) {
					if (!kept.has(drawing)) {
						this.remove(drawing);
					}
				}
			}
		}
		const layers = this._host.layers;
		// Equal z-indexes are drawn in attach order: it follows the order of the states.
		let last = -1;
		for (const state of states) {
			let drawing = byId.get(state.id);
			let entry: PrimitiveEntry | undefined;
			if (drawing === undefined) {
				drawing = new Drawing(this, state);
				entry = this._attach(drawing, this._viewOf(state.priceScaleId));
				this._emit('created', drawing);
			} else {
				if (drawing.restore(state)) {
					this._noteZ(drawing.zIndex);
					this._host.invalidateOverlay();
					this._emit('changed', drawing);
				}
				entry = layers.entryOf(drawing);
			}
			if (entry !== undefined) {
				if (entry.seq < last) {
					layers.resequence(entry);
				}
				last = entry.seq;
			}
		}
	}

	public startTool(type: DrawingType, options?: Partial<DrawingOptions>): void {
		if (!Object.hasOwn(POINT_COUNTS, type)) {
			throw new Error(`lumen-ticks: unknown drawing type "${String(type)}"`);
		}
		// Checked here rather than at the press that makes the drawing.
		const checked = takeOptions(options ?? {}, drawingOptions(type));
		this.cancelTool();
		this._endDrag(false);
		this._tool = type;
		this._toolOptions = checked;
		this._state = ARMED;
		this.cursor = 'crosshair';
		this._host.times.active = true;
		this._host.invalidateOverlay();
	}

	public cancelTool(): void {
		if (this._tool === null) {
			return;
		}
		if (this._state === PLACING) {
			this._endEdit(false);
		}
		this._tool = null;
		this._toolOptions = undefined;
		this._state = IDLE;
		this.cursor = '';
		this._host.invalidateOverlay();
	}

	public activeTool(): DrawingType | null {
		return this._tool;
	}

	public select(drawing: DrawingApi | string | readonly (DrawingApi | string)[] | null): void {
		const wanted = drawing === null ? [] : Array.isArray(drawing) ? drawing : [drawing];
		const targets = new Set<Drawing>();
		for (const one of wanted as readonly (DrawingApi | string)[]) {
			const target = this._byId.get(typeof one === 'string' ? one : one.id);
			// A drawing that was removed, or is another chart's, selects nothing, as an unknown id does.
			if (target !== undefined && (typeof one === 'string' || one === target)) {
				targets.add(target);
			}
		}
		this._select([...targets]);
	}

	public selected(): DrawingApi | null {
		return this.selectedDrawing;
	}

	public selection(): DrawingApi[] {
		return [...this._selection];
	}

	public hovered(): DrawingApi | null {
		const primitive = this._hovered?.primitive;
		return primitive instanceof Drawing ? primitive : null;
	}

	public hitTest(x: number, y: number): DrawingApi | null {
		if (!this._hitTest(x - this._host.paneLeft(), y, this._tolerance)) {
			return null;
		}
		const primitive = this._hit.entry!.primitive;
		return primitive instanceof Drawing ? primitive : null;
	}

	public toJSON(): DrawingState[] {
		return this.list().map(drawing => drawing.toJSON());
	}

	public subscribe(event: DrawingEvent, handler: (drawing: DrawingApi) => void): () => void;
	public subscribe(event: DrawingStateEvent, handler: (drawing: DrawingApi | null) => void): () => void;
	public subscribe(event: 'selection', handler: (drawings: DrawingApi[]) => void): () => void;
	public subscribe(
		event: DrawingEvent | DrawingStateEvent | 'selection',
		handler: ((drawing: DrawingApi) => void) | ((drawings: DrawingApi[]) => void),
	): () => void {
		let set = this._handlers.get(event);
		if (set === undefined) {
			set = new Set();
			this._handlers.set(event, set);
		}
		const stored = handler as Handler;
		set.add(stored);
		return () => {
			set.delete(stored);
		};
	}

	// DrawingOwner

	public changing(drawing: Drawing): void {
		if (drawing.alive) {
			this._history.begin();
			this._history.touch(drawing);
		}
	}

	public changed(drawing: Drawing): void {
		if (drawing.alive) {
			this._host.invalidateOverlay();
			this._emit('changed', drawing);
			this._history.end();
		}
	}

	public reorder(drawing: Drawing): void {
		if (!drawing.alive) {
			return;
		}
		const entry = this._host.layers.entryOf(drawing);
		if (entry !== undefined) {
			entry.requestUpdate();
		}
		this._noteZ(drawing.zIndex);
		this._emit('changed', drawing);
		this._history.end();
	}

	public paneLeft(): number {
		return this._host.paneLeft();
	}

	public outermost(top: boolean): Drawing | null {
		const layer = this._host.layers.normal;
		layer.sort();
		const entries = layer.entries;
		for (let i = 0; i < entries.length; i++) {
			const entry = entries[top ? entries.length - 1 - i : i]!;
			// Not the application's primitives, nor a drawing that is still being placed.
			if (entry.owner === this && this._byId.has((entry.primitive as Drawing).id)) {
				return entry.primitive as Drawing;
			}
		}
		return null;
	}

	public zRange(): { min: number; max: number } {
		return { min: this._zMin, max: this._zMax };
	}

	// Pointer and keyboard, called by the chart

	/**
	 * A press at `(x, y)`, pane CSS pixels, in the read phase of a frame. Returns true when drawings
	 * take it (a tool places a point, a drawing is pressed); otherwise the chart pans. With `shift`,
	 * the drawing joins the selection or leaves it.
	 */
	public press(x: number, y: number, pointerType: string, shift: boolean): boolean {
		const touch = pointerType !== 'mouse';
		this._tolerance = touch ? TOUCH_TOLERANCE : MOUSE_TOLERANCE;
		this._slop = touch ? TOUCH_SLOP : MOUSE_SLOP;
		this._pressX = x;
		this._pressY = y;
		this._pressing = true;
		this._moved = false;
		this._pressedBefore = this._lastPressed;
		this._lastPressed = null;
		if (this._state === ARMED) {
			return this._startNew(x, y);
		}
		if (this._state === PLACING) {
			this._placePoint(x, y);
			return true;
		}
		if (!this._hitTest(x, y, this._tolerance)) {
			// With shift a near miss does not cost the drawings selected so far.
			if (!shift) {
				this._select([]);
			}
			return false;
		}
		const entry = this._hit.entry!;
		const drawing = entry.primitive instanceof Drawing && entry.owner === this ? entry.primitive : null;
		if (drawing === null) {
			// Primitives of the application are hovered and highlighted, not edited.
			if (!shift) {
				this._select([]);
			}
			return false;
		}
		this._lastPressed = drawing;
		const selection = this._selection;
		const among = selection.includes(drawing);
		const next = !shift ? [drawing] : among ? selection.filter(other => other !== drawing) : [...selection, drawing];
		this._clicked = null;
		if (among && !drawing.options().locked) {
			// It may become a drag of everything selected: what a click does waits for the release.
			this._clicked = next;
		} else {
			this._select(next);
		}
		if (!drawing.alive || drawing.options().locked) {
			return false;
		}
		this._state = PRESSED;
		this._dragHit = this._hit.hit;
		this._editing = null;
		this._pressLogical = entry.view.xToLogical(x);
		this._pressPrice = entry.view.yToPrice(y);
		this._grips = [new Grip(drawing)];
		if (this._dragHit === HIT_BODY) {
			const others = this._selection.filter(other => other !== drawing && !other.options().locked);
			this._grips = [...this._grips, ...others.map(other => new Grip(other))];
		}
		this._pressedDrawing = drawing;
		return true;
	}

	/** The pressed pointer moved to `(x, y)`. */
	public drag(x: number, y: number): void {
		if (this._pressing && !this._moved) {
			const dx = x - this._pressX;
			const dy = y - this._pressY;
			this._moved = dx * dx + dy * dy > this._slop * this._slop;
		}
		if (this._state === PLACING) {
			this._follow(x, y);
			return;
		}
		if (this._state === PRESSED && this._moved) {
			this._state = DRAGGING;
			this._beginEdit(this._pressedDrawing!);
			this._showDragged(false);
		}
		if (this._state === DRAGGING) {
			this._dragTo(x, y);
		}
	}

	/** The pressed pointer was released at `(x, y)`. */
	public release(x: number, y: number): void {
		const moved = this._moved;
		this._pressing = false;
		if (this._state === PLACING) {
			// A press dragged to the next point places it on release; a click waits for the next click.
			if (moved && this._placed < this._editing!.count) {
				this._placePoint(x, y);
			}
			return;
		}
		if (this._state === DRAGGING) {
			this._dragTo(x, y);
			this._endDrag(true);
		} else if (this._state === PRESSED) {
			const clicked = this._clicked;
			this._endDrag(false);
			if (clicked !== null) {
				this._select(clicked);
			}
		}
	}

	/** The gesture was cancelled (pointercancel, Escape): a drag is undone, a new drawing dropped. */
	public cancelGesture(): void {
		this._pressing = false;
		if (this._state === DRAGGING || this._state === PRESSED) {
			this._endDrag(false);
		} else if (this._state === PLACING) {
			this.cancelTool();
		}
	}

	/** The last two presses were a double click: on a drawing, if both landed on it and neither dragged it. */
	public doubleClick(): void {
		const drawing = this._lastPressed;
		if (drawing !== null && drawing === this._pressedBefore && drawing.alive && !this._moved) {
			this._emit('doubleClicked', drawing);
		}
	}

	/**
	 * The pointer hovers `(x, y)` (pane CSS pixels), or left the pane. Called in the write phase of a
	 * frame after the geometry is current: the highlight follows the drawing under the pointer.
	 */
	public hover(x: number, y: number, inside: boolean): void {
		if (this._state === PLACING) {
			if (inside && !this._pressing) {
				this._follow(x, y);
			}
			return;
		}
		if (this._state === DRAGGING || this._state === PRESSED || this._state === ARMED) {
			return;
		}
		if (inside && this._hitTest(x, y, this._tolerance)) {
			this._setHovered(this._hit.entry, this._hit.hit);
		} else {
			this._setHovered(null, HIT_NONE);
		}
	}

	/**
	 * Called in every frame once the geometry is current. When the view moved under a resting pointer
	 * (the chart follows new bars, or the price range changed), the drawing being dragged or placed
	 * goes to where the pointer is now, in the frame that moved the view.
	 */
	public keepUnderPointer(): void {
		const drawing = this._editing;
		if (drawing === null) {
			return;
		}
		if (this._editedView(drawing) === this._heldView) {
			return;
		}
		const view = this._viewOf(drawing.priceScaleId);
		if (this._state === DRAGGING) {
			this._dragTo(this._heldX, this._heldY);
			for (const grip of this._grips) {
				grip.drawing.update(this._viewOf(grip.drawing.priceScaleId), this._bounds);
			}
			return;
		} else if (this._state === PLACING) {
			this._follow(this._heldX, this._heldY);
		} else {
			return;
		}
		// The overlay is drawn right after this.
		drawing.update(view, this._bounds);
	}

	/** Keys while the chart has the focus. Returns true when the key was used. */
	public key(key: string): boolean {
		if (key === 'Escape') {
			if (this._state === DRAGGING || this._state === PRESSED) {
				this._endDrag(false);
				return true;
			}
			if (this._tool !== null) {
				this.cancelTool();
				return true;
			}
			if (this._selection.length > 0) {
				this._select([]);
				return true;
			}
			return false;
		}
		if ((key === 'Delete' || key === 'Backspace') && this._selection.length > 0 && this._state === IDLE) {
			this._removeSelected();
			return true;
		}
		return false;
	}

	/** Keys pressed with Ctrl or Cmd: a letter, whatever the keyboard writes. Returns true when it was used. */
	public shortcut(letter: string, shift: boolean): boolean {
		if (letter === 'z') {
			return shift ? this.redo() : this.undo();
		}
		if (shift) {
			return false;
		}
		if (letter === 'c' && this._selection.length > 0) {
			// Bottom to top, whatever the order they were selected in, so the copies lie as they do.
			copied = this.list()
				.filter(drawing => this._selection.includes(drawing as Drawing))
				.map(drawing => drawing.toJSON());
			pastes = 0;
			return true;
		}
		return letter === 'y' ? this.redo() : letter === 'v' && this._paste();
	}

	/**
	 * Draws on the overlay: the drawings being edited, then the highlight of the hovered and the
	 * selected ones.
	 */
	public drawOverlay(target: DrawTarget): void {
		const editing = this._editing;
		if (this._state === DRAGGING) {
			for (const grip of this._grips) {
				this._drawEdited(target, grip.drawing);
			}
		} else if (editing !== null) {
			this._drawEdited(target, editing);
		}
		const hovered = this._hovered;
		if (hovered !== null && !this._edited(hovered.primitive)) {
			const clipped = hovered.view.clip(target);
			const selected = this._selection.includes(hovered.primitive as Drawing);
			hovered.primitive.drawHighlight?.(target, hovered.view, true, selected);
			if (clipped) target.context.restore();
		}
		for (const selected of this._selection) {
			if (selected === hovered?.primitive || !selected.alive || this._edited(selected)) {
				continue;
			}
			const view = this._viewOf(selected.priceScaleId);
			const clipped = view.clip(target);
			selected.drawHighlight(target, view, false, true);
			if (clipped) target.context.restore();
		}
	}

	private _drawEdited(target: DrawTarget, drawing: Drawing): void {
		if (!drawing.alive) {
			return;
		}
		const view = this._viewOf(drawing.priceScaleId);
		const clipped = view.clip(target);
		drawing.draw(target, view);
		drawing.drawHighlight(target, view, false, true);
		if (clipped) target.context.restore();
	}

	/** Whether a primitive is drawn on the overlay as a whole. */
	private _edited(primitive: PanePrimitive): boolean {
		return (
			primitive === this._editing || (this._state === DRAGGING && this._grips.some(grip => grip.drawing === primitive))
		);
	}

	/**
	 * Boxes of the device pixels `drawOverlay` colors while no drawing is edited: the handles of the
	 * hovered and the selected drawing (see `Drawing.highlightBoxes`), in the pane's coordinates, four
	 * numbers each from the start of `out`, which holds two drawings' handles. Returns how many
	 * numbers it wrote, or -1 when what it draws cannot be bounded: a drawing is being edited, a
	 * primitive of the application is highlighted, or more than one drawing is selected.
	 */
	public highlightBoxes(ratio: number, out: Float64Array): number {
		const hovered = this._hovered?.primitive ?? null;
		if (
			this._editing !== null ||
			this._selection.length > 1 ||
			(hovered !== null && !(hovered instanceof Drawing) && hovered.drawHighlight)
		) {
			return -1;
		}
		let at = hovered instanceof Drawing ? hovered.highlightBoxes(ratio, out, 0) : 0;
		const selected = this.selectedDrawing;
		if (selected !== null && selected !== hovered && selected.alive) {
			at = selected.highlightBoxes(ratio, out, at);
		}
		return at;
	}

	/** The primitive under the pointer, highlighted on the overlay; null for none. */
	public get hoveredPrimitive(): PanePrimitive | null {
		return this._hovered?.primitive ?? null;
	}

	/** The drawing selected last; null for none. */
	public get selectedDrawing(): Drawing | null {
		return this._selection.at(-1) ?? null;
	}

	/** Whether anything is drawn on the overlay. */
	public get overlayInUse(): boolean {
		return this._editing !== null || this._hovered !== null || this._selection.length > 0;
	}

	public destroy(): void {
		this._handlers.clear();
		this._history.clear();
		this._byId.clear();
		this._editing = null;
		this._selection = [];
		this._hovered = null;
		this._lastPressed = null;
		this._pressedBefore = null;
	}

	// Internals

	private _emit(event: string, value: Drawing | DrawingApi[] | null): void {
		const set = this._handlers.get(event);
		if (set === undefined) {
			return;
		}
		for (const handler of set) {
			try {
				handler(value);
			} catch (error) {
				this._host.report(error);
			}
		}
	}

	/** What history keeps of a drawing; null while it is not on the chart. */
	private _snapshot(drawing: Drawing): DrawingSnapshot | null {
		return this._byId.get(drawing.id) !== drawing
			? null
			: {
					points: drawing.points(),
					options: drawing.options(),
					zIndex: drawing.zIndex,
					seq: this._host.layers.entryOf(drawing)!.seq,
				};
	}

	/**
	 * Adds copies of drawings on top of the others, `steps` times the offset beside the originals and
	 * all moved alike.
	 */
	private _copy(originals: readonly DrawingState[], steps = 1): Drawing[] {
		const copies = originals.map((original, i) => {
			const copy = new Drawing(this, Drawing.stateOf({ ...original, id: '', zIndex: this._zMax + 1 + i }));
			for (let k = 0; k < copy.count; k++) {
				copy.logical[k] = this._host.times.lookup(copy.times[k]!);
			}
			return copy;
		});
		const first = copies[0]!;
		const view = this._viewOf(first.priceScaleId);
		// Towards the side with more room, so the copy of a drawing at an edge is not out of view.
		const x = view.logicalToX(first.logical[0]!);
		const y = view.priceToY(first.prices[0]!);
		const offset = steps * COPY_OFFSET;
		const bars = Math.max(steps, Math.round(offset / view.barSpacing));
		// Before a frame has shown the scale there are no pixels to go by: the copies lie on the originals.
		this._move(
			copies.map(copy => new Grip(copy)),
			x > view.width / 2 ? -bars : bars,
			y > view.height / 2 ? -offset : offset,
		);
		this._history.begin();
		for (const copy of copies) {
			this._history.touch(copy);
			this._attach(copy, this._viewOf(copy.priceScaleId));
			this._emit('created', copy);
		}
		this._history.end();
		return copies;
	}

	/** Adds the drawings copied last, each time further from where they were, so none hides another. */
	private _paste(): boolean {
		if (copied.length === 0 || this._tool !== null || this._state !== IDLE) {
			return false;
		}
		pastes++;
		this._select(this._copy(copied, pastes));
		return true;
	}

	/** Drops the drag in progress or the drawing being placed. Returns whether there was one. */
	private _dropGesture(): boolean {
		if (this._state !== DRAGGING && this._state !== PLACING) {
			return false;
		}
		this.cancelGesture();
		return true;
	}

	/** Undoes the last step or redoes the next one. */
	private _apply(undo: boolean): boolean {
		const history = this._history;
		if (history.busy) {
			// From a batch or the handler of an event: the last step is not finished.
			return false;
		}
		const step = undo ? history.takeUndo() : history.takeRedo();
		if (step === null) {
			return false;
		}
		// What handlers do now answers to the step and is not a change of its own.
		history.pause();
		for (let i = 0; i < step.length; i++) {
			const edit = step[undo ? step.length - 1 - i : i]!;
			this._applyEdit(edit.drawing, undo ? edit.after : edit.before, undo ? edit.before : edit.after);
		}
		history.resume();
		return true;
	}

	/** Takes a drawing from one side of an edit to the other, as far as it still is as the edit left it. */
	private _applyEdit(drawing: DrawingEdit['drawing'], from: DrawingSnapshot | null, to: DrawingSnapshot | null): void {
		const now = this._snapshot(drawing);
		if (to === null) {
			this.remove(drawing);
		} else if (now === null) {
			if (from === null && !this._byId.has(drawing.id)) {
				// The same object, so what the application holds is on the chart again.
				drawing.alive = true;
				drawing.restore(to);
				const entry = this._attach(drawing, this._viewOf(drawing.priceScaleId));
				entry.seq = to.seq;
				this._host.layers.normal.reorder();
				this._emit('created', drawing);
			}
		} else if (from !== null && drawing.restore(withChange(now, from, to))) {
			this._noteZ(drawing.zIndex);
			this._host.invalidateOverlay();
			this._emit('changed', drawing);
		}
	}

	private _viewOf(priceScaleId: string): PaneViewState {
		return this._host.view(priceScaleId);
	}

	private _attach(drawing: Drawing, view: PaneViewState): PrimitiveEntry {
		this._byId.set(drawing.id, drawing);
		this._noteZ(drawing.zIndex);
		this._host.times.active = true;
		return this._host.layers.attach(drawing, view, this);
	}

	private _noteZ(zIndex: number): void {
		if (this._byId.size <= 1) {
			this._zMin = zIndex;
			this._zMax = zIndex;
		} else {
			this._zMin = Math.min(this._zMin, zIndex);
			this._zMax = Math.max(this._zMax, zIndex);
		}
	}

	private _hitTest(x: number, y: number, tolerance: number): boolean {
		const layers = this._host.layers;
		const hit = this._hit;
		hit.entry = null;
		hit.hit = HIT_NONE;
		return layers.top.hitTest(x, y, tolerance, hit) || layers.normal.hitTest(x, y, tolerance, hit);
	}

	private _setHovered(entry: PrimitiveEntry | null, hit: number): void {
		if (entry === this._hovered && hit === this._hoveredHit) {
			return;
		}
		const before = this._hovered;
		this._hovered = entry;
		this._hoveredHit = hit;
		if (entry === null) {
			this.cursor = this._tool !== null ? 'crosshair' : '';
		} else if (hit > HIT_BODY) {
			this.cursor = entry.primitive instanceof Drawing ? entry.primitive.handleCursor(hit - 1) : 'move';
		} else {
			this.cursor = 'pointer';
		}
		this._host.invalidateOverlay();
		if (entry !== before) {
			const drawing = entry !== null && entry.primitive instanceof Drawing ? entry.primitive : null;
			const previous = before !== null && before.primitive instanceof Drawing ? before.primitive : null;
			if (drawing !== previous) {
				this._emit('hovered', drawing);
			}
		}
	}

	/** Selects these drawings and no others, those of them that are on the chart. */
	private _select(drawings: readonly Drawing[]): void {
		const before = this._selection;
		const next = drawings.filter(drawing => this._byId.get(drawing.id) === drawing);
		if (next.length === before.length && next.every((drawing, i) => drawing === before[i])) {
			return;
		}
		const selected = this.selectedDrawing;
		this._selection = next;
		this._host.invalidateOverlay();
		if (this.selectedDrawing !== selected) {
			this._emit('selected', this.selectedDrawing);
		}
		// A handler may have selected something else meanwhile.
		if (this._selection === next) {
			this._emit('selection', [...next]);
		}
	}

	/** Removes the selected drawings that are not locked, which stay selected. */
	private _removeSelected(): void {
		const removed = this._selection.filter(drawing => !drawing.options().locked);
		this._history.begin();
		if (removed.length > 1) {
			// At once, not one after the other with an event for each.
			this._select(this._selection.filter(drawing => !removed.includes(drawing)));
		}
		for (const drawing of removed) {
			this.remove(drawing);
		}
		this._history.end();
	}

	/**
	 * Index and price of a point placed at `(x, y)`: the bar under it, and its price or a magnet's. Of
	 * the many bars under a pixel of a chart zoomed far out, it is one whose time is held.
	 */
	private _pointAt(x: number, y: number, view: PaneViewState, snap: boolean, out: Float64Array, at: number): boolean {
		const index = this._host.barAt(Math.round(view.xToLogical(x)));
		const time = view.logicalToTime(index);
		const price = snap ? this._host.snapPrice(index, y, view) : view.yToPrice(y);
		if (time !== time || price !== price) {
			return false;
		}
		out[at] = index;
		out[at + 1] = time;
		out[at + 2] = price;
		return true;
	}

	/** First point of a new drawing of the tool. */
	private _startNew(x: number, y: number): boolean {
		const type = this._tool!;
		const view = this._host.viewAt(y);
		const point = this._point;
		if (!this._pointAt(x, y, view, true, point, 0)) {
			// No bars there to place a point on: the press pans instead.
			return false;
		}
		const count = POINT_COUNTS[type];
		const points = [];
		for (let k = 0; k < count; k++) {
			points.push({ time: point[1]!, price: point[2]! });
		}
		this._host.times.seed(point[1]!, point[0]!);
		const state = Drawing.stateOf({
			type,
			points,
			priceScaleId: view.scaleId,
			options: this._toolOptions,
			zIndex: this._zMax + 1,
		});
		const drawing = new Drawing(this, state);
		this._hold(x, y, drawing);
		this._placed = 1;
		this._state = PLACING;
		this._beginEdit(drawing, view);
		if (count === 1) {
			this._finishNew();
		}
		return true;
	}

	/** Places the next point of the new drawing at `(x, y)`. */
	private _placePoint(x: number, y: number): void {
		const drawing = this._editing!;
		this._follow(x, y);
		this._placed++;
		if (this._placed >= drawing.count) {
			this._finishNew();
			return;
		}
		// The points not placed yet start where the last one went, and follow the pointer from there.
		const k = this._placed - 1;
		for (let j = this._placed; j < drawing.count; j++) {
			drawing.setPoint(j, drawing.times[k]!, drawing.prices[k]!);
		}
		drawing.pointsChanged();
	}

	/** Moves the points of the new drawing not placed yet to `(x, y)`. */
	private _follow(x: number, y: number): void {
		const drawing = this._editing;
		if (drawing === null) {
			return;
		}
		const view = this._viewOf(drawing.priceScaleId);
		this._hold(x, y, drawing);
		const point = this._point;
		if (!this._pointAt(x, y, view, true, point, 0)) {
			return;
		}
		this._host.times.seed(point[1]!, point[0]!);
		for (let k = this._placed; k < drawing.count; k++) {
			drawing.setPoint(k, point[1]!, point[2]!);
		}
		drawing.pointsChanged();
		this._host.invalidateOverlay();
	}

	private _finishNew(): void {
		const drawing = this._editing!;
		this._history.begin();
		this._history.touch(drawing);
		this._endEdit(true);
		this._tool = null;
		this._toolOptions = undefined;
		this._state = IDLE;
		this.cursor = '';
		this._select([drawing]);
		this._emit('created', drawing);
		this._history.end();
	}

	/** Takes a drawing out of the drawings layer onto the overlay while it is edited. */
	private _beginEdit(drawing: Drawing, view?: PaneViewState): void {
		this._editing = drawing;
		const layers = this._host.layers;
		let entry = layers.entryOf(drawing);
		if (entry === undefined) {
			// A new drawing: attached hidden, so it gets its geometry with the others but is drawn here.
			entry = layers.attach(drawing, view ?? this._viewOf(drawing.priceScaleId), this);
			this._host.times.active = true;
		}
		layers.setHidden(entry, true);
		this._host.invalidateOverlay();
	}

	/** Puts the edited drawing back into its layer (`keep`), or drops a new one. */
	private _endEdit(keep: boolean): void {
		const drawing = this._editing;
		this._editing = null;
		if (drawing === null) {
			return;
		}
		const layers = this._host.layers;
		const entry = layers.entryOf(drawing);
		const isNew = !this._byId.has(drawing.id);
		if (keep && entry !== undefined) {
			if (isNew) {
				this._byId.set(drawing.id, drawing);
				this._noteZ(drawing.zIndex);
			}
			layers.setHidden(entry, false);
		} else if (isNew) {
			drawing.alive = false;
			layers.detach(drawing);
		} else if (entry !== undefined) {
			layers.setHidden(entry, false);
		}
		this._host.invalidateOverlay();
	}

	/** Notes where the pointer holds the edited drawing (see `keepUnderPointer`). */
	private _hold(x: number, y: number, drawing: Drawing): void {
		this._heldX = x;
		this._heldY = y;
		this._heldView = this._editedView(drawing);
	}

	/** A number that changes with every view the edited drawing, and those dragged along, are in. */
	private _editedView(drawing: Drawing): number {
		if (this._state !== DRAGGING) {
			return this._viewOf(drawing.priceScaleId).version;
		}
		// Versions only grow, so a sum of them does not come back to what it was.
		return this._grips.reduce((sum, grip) => sum + this._viewOf(grip.drawing.priceScaleId).version, 0);
	}

	/** Shows the drawings dragged along in their layer, or takes them out of it for the overlay. */
	private _showDragged(shown: boolean): void {
		const layers = this._host.layers;
		for (const grip of this._grips) {
			const entry = layers.entryOf(grip.drawing);
			if (entry !== undefined && grip.drawing !== this._pressedDrawing) {
				layers.setHidden(entry, !shown);
			}
		}
	}

	/** Moves the dragged drawings, or the dragged point of one, for the pointer at `(x, y)`. */
	private _dragTo(x: number, y: number): void {
		const drawing = this._editing;
		if (drawing === null) {
			return;
		}
		const view = this._viewOf(drawing.priceScaleId);
		this._hold(x, y, drawing);
		if (this._dragHit > HIT_BODY) {
			const point = this._point;
			if (!this._pointAt(x, y, view, true, point, 0)) {
				return;
			}
			this._host.times.seed(point[1]!, point[0]!);
			drawing.moveHandle(this._dragHit - 1, point[1]!, point[2]!);
			drawing.pointsChanged();
		} else {
			// The whole drawing moves by whole bars, and by the pointer's distance on the price axis, from
			// what was pressed rather than from where that was: the view may have moved since.
			const shift = Math.round(view.xToLogical(x) - this._pressLogical);
			const dy = y - view.priceToY(this._pressPrice);
			this._move(this._grips, shift, dy);
		}
		this._host.invalidateOverlay();
	}

	/**
	 * Moves drawings from where they were by `shift` bars and `dy` pixels of their price axes. When
	 * a point has no time or price there nothing moves: all points do or none does, or the drawings
	 * would change their shape or their places among each other.
	 */
	private _move(grips: readonly Grip[], shift: number, dy: number): void {
		if (grips.every(grip => this._aim(grip, shift, dy))) {
			for (const grip of grips) {
				grip.land();
			}
		}
	}

	/** Finds the points of one drawing for `_move`. Returns false when one has no time or price. */
	private _aim(grip: Grip, shift: number, dy: number): boolean {
		const { drawing, targets } = grip;
		const view = this._viewOf(drawing.priceScaleId);
		const times = this._host.times;
		for (let k = 0; k < drawing.count; k++) {
			const position = grip.logical[k]! + shift;
			const start = grip.times[k]!;
			let time = shift === 0 ? start : times.timeAt(position, null);
			if (time === time) {
				times.seed(time, position);
			} else {
				// The chart holds only the bars around the view, and this point is on none of them. Zoomed
				// far out it goes to a bar whose time is held; otherwise the usual spacing tells about
				// when that is, and the engine where that is.
				const bar = this._host.barAt(position);
				time = view.logicalToTime(bar);
				if (time !== time) {
					time = times.shifted(start, shift);
				}
				times.estimate(time, bar);
			}
			let price = view.yToPrice(view.priceToY(grip.prices[k]!) + dy);
			if (price !== price && drawing.type === 'verticalLine') {
				// Drawn without its price, which its scale cannot show.
				price = grip.prices[k]!;
			}
			if (time !== time || price !== price) {
				return false;
			}
			targets[2 * k] = time;
			targets[2 * k + 1] = price;
		}
		return true;
	}

	/** Ends a press or drag: the moved drawings go back to their layer (`commit`), or to where they were. */
	private _endDrag(commit: boolean): void {
		const state = this._state;
		if (state !== DRAGGING && state !== PRESSED) {
			return;
		}
		const grips = this._grips;
		this._state = IDLE;
		this._clicked = null;
		if (state === DRAGGING) {
			this._showDragged(true);
		}
		this._grips = [];
		this._pressedDrawing = null;
		if (state === PRESSED) {
			return;
		}
		if (!commit) {
			for (const grip of grips) {
				grip.putBack();
			}
			this._endEdit(true);
			return;
		}
		this._history.begin();
		for (const grip of grips) {
			this._history.touch(grip.drawing, { ...this._snapshot(grip.drawing)!, points: grip.points() });
		}
		this._endEdit(true);
		for (const { drawing } of grips) {
			// Not one that the handler for another has removed.
			if (drawing.alive) {
				this._emit('changed', drawing);
			}
		}
		this._history.end();
	}
}
