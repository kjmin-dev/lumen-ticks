import { INVALIDATE_CURSOR, INVALIDATE_LIGHT, type Invalidation } from '../model/invalidation.js';
import type { TimeScale } from '../model/time-scale.js';
import type { InteractionOptions } from '../options.js';

/**
 * Takes presses that land on something it edits (a drawing) instead of panning. Positions are CSS
 * pixels in the pane. Its calls come from `Interaction.resolve`, in the read phase of a frame.
 */
export interface PointerDelegate {
	/** Whether a press should wait for the next frame to learn whether it pans or is taken. */
	readonly active: boolean;
	/** A press, with the shift key held or not; returns true to take the gesture, false to let it pan. */
	press(x: number, y: number, pointerType: string, shift: boolean): boolean;
	/** The pointer of a taken gesture moved. */
	drag(x: number, y: number): void;
	/** The pointer of a taken gesture was released. */
	release(x: number, y: number): void;
	/** A taken gesture was cancelled by the browser. */
	cancelGesture(): void;
	/** The last two presses were a double click, taken or not. */
	doubleClick(): void;
}

export interface InteractionHost {
	/** The time scale that panning and zooming act on. */
	readonly scale: TimeScale;
	/** Which gestures the chart takes. */
	interaction(): Readonly<InteractionOptions>;
	/** Left edge of the pane in the chart element, in CSS pixels. */
	paneLeft(): number;
	/** Size of the pane in CSS pixels. */
	paneWidth(): number;
	paneHeight(): number;
	invalidate(level: Invalidation): void;
	/** Position of the crosshair in CSS pixels relative to the pane, or hidden. */
	setCrosshair(x: number, y: number, visible: boolean): void;
	/** Whether anyone listens for clicks; without listeners they are not looked for. */
	clicksWanted(): boolean;
	/** A click or tap in the pane that no drawing took, in CSS pixels relative to the pane. */
	click(x: number, y: number): void;
	/** The price axis drawn on `target` (the element under the pointer), or null. */
	priceAxisAt(target: EventTarget | null): AxisTarget | null;
	/** Moves the price scales that do not autoscale with a drag of `dy` CSS pixels. */
	scrollPrices(dy: number, y: number): void;
	/** What takes presses before they pan, if anything. */
	pointerDelegate(): PointerDelegate | null;
}

/** A price axis the pointer can act on. */
export interface AxisTarget {
	/** Scales the axis for a drag of `dy` CSS pixels, down showing more. */
	dragBy(dy: number): void;
	/**
	 * Scales the axis around the price at `y` (CSS pixels from the top of the chart element), which
	 * stays at `y`; a factor above 1 shows more.
	 */
	zoomAt(y: number, factor: number): void;
	/** Turns autoscale back on. */
	resetScale(): void;
}

/** Slowest release speed that starts kinetic scrolling, in CSS pixels per millisecond. */
const KINETIC_MIN_SPEED = 0.2;
/** Speed at which kinetic scrolling stops. */
const KINETIC_STOP_SPEED = 0.02;
/** Fraction of the speed kept after each millisecond. */
const KINETIC_DAMPING = 0.997;
/** Movement older than this does not count toward the release speed, in milliseconds. */
const KINETIC_WINDOW = 100;
const WHEEL_ZOOM_RATE = 0.002;
const PINCH_ZOOM_RATE = 0.01;
/**
 * The most one wheel event with the control key zooms, as a power of e: about a notch of a wheel. A
 * trackpad pinch sends many small steps; a real wheel with the key held sends one of a hundred.
 */
const PINCH_ZOOM_MOST = 0.25;
const LINE_HEIGHT = 16;
/**
 * Farthest a press may move, in CSS pixels, and still be a click when released: as far as a press
 * on a drawing may move and still select it rather than drag it.
 */
const CLICK_SLOP_MOUSE = 3;
const CLICK_SLOP_TOUCH = 8;

/** Kinds of pending input, see `Interaction._ops`. */
const OP_PAN = 0;
const OP_WHEEL_ZOOM = 1;
const OP_PINCH_ZOOM = 2;
const OP_PRICE_PAN = 3;
/** Scales the price axis of the op (see `Interaction._opAxes`) around a client y. */
const OP_AXIS_ZOOM = 4;
const OP_STRIDE = 3;

/** Kinds of gesture input waiting for the frame, see `Interaction._gestures`. */
const GESTURE_PRESS = 0;
const GESTURE_MOVE = 1;
const GESTURE_RELEASE = 2;
const GESTURE_CANCEL = 3;
const GESTURE_DOUBLE = 4;
const GESTURE_STRIDE = 4;
/** Flags of a gesture input: a finger or a pen rather than a mouse, and the shift key held. */
const FLAG_TOUCH = 1;
const FLAG_SHIFT = 2;

/**
 * Pointer and wheel input: dragging pans, the wheel and two-finger pinch zoom around the pointer,
 * a touch release keeps scrolling with decaying speed, and a hovering mouse moves the crosshair. A
 * finger that rests on the pane takes the crosshair along instead, which stays until the next tap.
 * Over a price axis, dragging, the wheel and a pinch (a trackpad's, or two fingers that start on
 * the axis) scale that axis instead, and a double click on it resets it; dragging the pane up or
 * down moves the price scales that do not autoscale. The axis under the pointer is the element the
 * event targets, which needs no layout read.
 *
 * Events carry positions in the viewport, and turning one into a position in the chart needs the
 * chart's place in the viewport, a layout read that can force a synchronous layout. The handlers
 * therefore only store what the event says; `resolve` reads the element's rectangle once and
 * applies everything stored, in the read phase of the next frame. The rectangle is never kept: it
 * changes whenever the page scrolls, without any resize.
 */
export class Interaction {
	private readonly _element: HTMLElement;
	private readonly _host: InteractionHost;
	private readonly _pointers = new Map<number, { x: number; y: number }>();
	private _pinchDistance = 0;
	/** Client x of the point between the fingers of a pinch, as of its last move. */
	private _pinchMiddle = 0;
	private _velocity = 0;
	private _lastStep = 0;
	private _sampleTime = 0;
	private _sampleX = 0;
	private _previousTime = 0;
	private _previousX = 0;
	/**
	 * Input that waits for the element's rectangle, in arrival order: triples of a kind, the client
	 * x of the anchor and a zoom factor; for a pan that follows a waiting zoom, the distance.
	 */
	private _ops = new Float64Array(8 * OP_STRIDE);
	private _opCount = 0;
	/** The axis of each waiting `OP_AXIS_ZOOM`, by its place in `_ops`. */
	private readonly _opAxes: (AxisTarget | null)[] = [];
	/** Latest hover position in the viewport, when one waits to be applied. */
	private _hoverPending = false;
	private _hoverX = 0;
	private _hoverY = 0;
	/** The price axis being dragged, from the press of the first pointer. */
	private _axis: AxisTarget | null = null;
	/** The price axis a two-finger pinch scales: the one the first finger pressed, if any. */
	private _pinchAxis: AxisTarget | null = null;
	/**
	 * Presses, moves and releases of the pointer pressed first, while a delegate is active: whether
	 * the delegate takes a gesture depends on where the press is in the pane, a layout read that
	 * waits for the frame. Until then they queue, in arrival order, as quadruples of a kind, the
	 * client position and flags (`FLAG_TOUCH`, `FLAG_SHIFT`); consecutive moves merge.
	 */
	private _gestures = new Float64Array(8 * GESTURE_STRIDE);
	private _gestureCount = 0;
	/** Pointer whose gesture queues, or -1; where its queued input starts, or -1 once answered. */
	private _gesturePointer = -1;
	private _gestureStart = -1;
	/** Whether the delegate took the gesture of `_gesturePointer` (known once its press is answered). */
	private _gestureTaken = false;
	/** Client position of the last queued input of a gesture answered not taken, which pans from there. */
	private _gestureX = 0;
	private _gestureY = 0;
	private _pressClientY = 0;
	/** Whether the last press said which buttons were down, as those of a browser do. */
	private _pressButtons = false;
	private _delegatePressY = 0;
	/** The pointer whose press may still be a click, or -1; where it was pressed, and how far it may move. */
	private _clickPointer = -1;
	private _clickX = 0;
	private _clickY = 0;
	private _clickSlop = 0;
	/** Whether that press went to the delegate, which may take it. */
	private _clickDelegated = false;
	/** Whether the delegate took the last press it was asked about. */
	private _pressTaken = false;
	/** A click released and waiting for the element's rectangle, at its client position. */
	private _clickPending = false;
	private _clickPendingDelegated = false;
	private _clickPendingX = 0;
	private _clickPendingY = 0;
	/** Waits for a finger to have rested long enough to move the crosshair; null for none. */
	private _longPress: ReturnType<typeof setTimeout> | null = null;
	/** The finger that moves the crosshair, or -1. */
	private _tracker = -1;
	/** A finger left the crosshair where it is: the next tap hides it. */
	private _crosshairLeft = false;

	public constructor(element: HTMLElement, host: InteractionHost) {
		this._element = element;
		this._host = host;
		element.style.userSelect = 'none';
		element.style.cursor = 'crosshair';
		element.addEventListener('pointerdown', this._onDown);
		element.addEventListener('pointermove', this._onMove);
		element.addEventListener('pointerup', this._onUp);
		element.addEventListener('pointercancel', this._onUp);
		element.addEventListener('pointerleave', this._onLeave);
		element.addEventListener('wheel', this._onWheel, { passive: false });
		element.addEventListener('dblclick', this._onDoubleClick);
		element.addEventListener('contextmenu', this._onContextMenu);
	}

	/** Follows the options that tell the browser which gestures are left to it. */
	public apply(): void {
		const { drag, pinch, verticalSwipe } = this._host.interaction();
		const element = this._element;
		const left: string[] = [];
		if (!drag) left.push('pan-x');
		if (verticalSwipe === 'page') left.push('pan-y');
		if (!pinch) left.push('pinch-zoom');
		element.style.touchAction = left.length === 0 ? 'none' : left.join(' ');
		// The browser asks before each swipe only while it may take one. A finger that moves the
		// crosshair keeps it from scrolling the page.
		element.removeEventListener('touchmove', this._onTouchMove);
		if (left.length > 0) {
			element.addEventListener('touchmove', this._onTouchMove, { passive: false });
		}
	}

	public destroy(): void {
		const element = this._element;
		element.removeEventListener('pointerdown', this._onDown);
		element.removeEventListener('pointermove', this._onMove);
		element.removeEventListener('pointerup', this._onUp);
		element.removeEventListener('pointercancel', this._onUp);
		element.removeEventListener('pointerleave', this._onLeave);
		element.removeEventListener('wheel', this._onWheel);
		element.removeEventListener('dblclick', this._onDoubleClick);
		element.removeEventListener('contextmenu', this._onContextMenu);
		element.removeEventListener('touchmove', this._onTouchMove);
		this._endLongPress();
		this._tracker = -1;
		this._pointers.clear();
		this._axis = null;
		this._pinchAxis = null;
		this._velocity = 0;
		this._opCount = 0;
		this._opAxes.length = 0;
		this._hoverPending = false;
		this._gestureCount = 0;
		this._gesturePointer = -1;
		this._clickPointer = -1;
		this._clickPending = false;
	}

	/**
	 * Applies the input stored since the last call, reading the element's rectangle at most once.
	 * Runs in the read phase of a frame, and before anything that depends on the view being current.
	 */
	public resolve(): void {
		if (this._opCount === 0 && !this._hoverPending && this._gestureCount === 0 && !this._clickPending) {
			return;
		}
		const host = this._host;
		const rect = this._element.getBoundingClientRect();
		const ops = this._ops;
		const end = this._opCount * OP_STRIDE;
		this._opCount = 0;
		for (let i = 0; i < end; i += OP_STRIDE) {
			const kind = ops[i]!;
			const value = ops[i + 2]!;
			if (kind === OP_PAN) {
				host.scale.scrollBy(value);
			} else if (kind === OP_PRICE_PAN) {
				host.scrollPrices(value, ops[i + 1]! - rect.top);
			} else if (kind === OP_AXIS_ZOOM) {
				this._opAxes[i / OP_STRIDE]?.zoomAt(ops[i + 1]! - rect.top, value);
			} else {
				const x = ops[i + 1]! - rect.left;
				host.scale.zoomAt(kind === OP_WHEEL_ZOOM ? Math.min(host.paneWidth(), Math.max(0, x)) : x, value);
			}
		}
		this._opAxes.length = 0;
		if (this._gestureCount > 0) {
			this._resolveGestures(rect.left + host.paneLeft(), rect.top);
		}
		if (this._hoverPending) {
			this._hoverPending = false;
			const x = this._hoverX - rect.left - host.paneLeft();
			const y = this._hoverY - rect.top;
			const inside = x >= 0 && y >= 0 && x < host.paneWidth() && y < host.paneHeight();
			host.setCrosshair(x, y, inside);
		}
		if (this._clickPending) {
			this._clickPending = false;
			// The press it ended went to the delegate, which answered above at the latest.
			if (!this._clickPendingDelegated || !this._pressTaken) {
				const x = this._clickPendingX - rect.left - host.paneLeft();
				const y = this._clickPendingY - rect.top;
				if (x >= 0 && y >= 0 && x < host.paneWidth() && y < host.paneHeight()) {
					host.click(x, y);
				}
			}
		}
	}

	/**
	 * Hands the queued gesture input to the delegate in order: a press it takes sends it the moves
	 * and the release that follow; any other press pans by the moves that follow instead.
	 */
	private _resolveGestures(left: number, top: number): void {
		const host = this._host;
		const delegate = host.pointerDelegate();
		const gestures = this._gestures;
		const end = this._gestureCount * GESTURE_STRIDE;
		this._gestureCount = 0;
		let taken = this._gestureTaken;
		let lastX = this._gestureX;
		let lastY = this._gestureY;
		for (let i = 0; i < end; i += GESTURE_STRIDE) {
			const kind = gestures[i]!;
			if (kind === GESTURE_DOUBLE) {
				delegate?.doubleClick();
				continue;
			}
			const clientX = gestures[i + 1]!;
			const clientY = gestures[i + 2]!;
			const x = clientX - left;
			const y = clientY - top;
			if (kind === GESTURE_PRESS) {
				this._delegatePressY = clientY;
				const flags = gestures[i + 3]!;
				taken =
					delegate !== null &&
					delegate.press(x, y, (flags & FLAG_TOUCH) === 0 ? 'mouse' : 'touch', (flags & FLAG_SHIFT) !== 0);
				this._pressTaken = taken;
			} else if (taken && delegate !== null) {
				if (kind === GESTURE_MOVE) {
					delegate.drag(x, y);
				} else if (kind === GESTURE_RELEASE) {
					delegate.release(x, y);
				} else {
					delegate.cancelGesture();
				}
			} else {
				if (!host.interaction().drag) {
					lastX = clientX;
					lastY = clientY;
				}
				if (clientX !== lastX) {
					host.scale.scrollBy(clientX - lastX);
					host.invalidate(INVALIDATE_LIGHT);
				}
				if (clientY !== lastY) {
					host.scrollPrices(clientY - lastY, this._delegatePressY - top);
				}
			}
			lastX = clientX;
			lastY = clientY;
			if (kind === GESTURE_RELEASE || kind === GESTURE_CANCEL) {
				taken = false;
			}
		}
		this._gestureTaken = taken;
		this._gestureX = lastX;
		this._gestureY = lastY;
		if (this._gesturePointer >= 0) {
			// The gesture goes on: a taken one keeps queueing, any other pans as it moves from now on.
			this._gestureStart = -1;
			if (!taken) {
				this._gesturePointer = -1;
			}
		}
	}

	private _pushGesture(kind: number, event: PointerEvent | MouseEvent): void {
		let gestures = this._gestures;
		let at = this._gestureCount * GESTURE_STRIDE;
		if (kind === GESTURE_MOVE && at > 0 && gestures[at - GESTURE_STRIDE] === GESTURE_MOVE) {
			// Only where the pointer went matters, not the way there.
			at -= GESTURE_STRIDE;
			this._gestureCount--;
		}
		if (at === gestures.length) {
			gestures = new Float64Array(gestures.length * 2);
			gestures.set(this._gestures);
			this._gestures = gestures;
		}
		gestures[at] = kind;
		gestures[at + 1] = event.clientX;
		gestures[at + 2] = event.clientY;
		gestures[at + 3] =
			('pointerType' in event && event.pointerType !== 'mouse' ? FLAG_TOUCH : 0) | (event.shiftKey ? FLAG_SHIFT : 0);
		this._gestureCount++;
		this._host.invalidate(INVALIDATE_CURSOR);
	}

	/** Advances kinetic scrolling to `now`. Returns true while it is still moving. */
	public step(now: number): boolean {
		if (this._velocity === 0) {
			return false;
		}
		const elapsed = Math.min(64, now - this._lastStep);
		this._lastStep = now;
		if (elapsed > 0) {
			this._host.scale.scrollBy(this._velocity * elapsed);
			this._velocity *= KINETIC_DAMPING ** elapsed;
		}
		if (Math.abs(this._velocity) < KINETIC_STOP_SPEED) {
			this._velocity = 0;
			return false;
		}
		return true;
	}

	private readonly _onDown = (event: PointerEvent): void => {
		if (event.pointerType === 'mouse' && event.button !== 0) {
			return;
		}
		const target = this._host.priceAxisAt(event.target);
		if (target !== null && this._pointers.size === 0 && !this._host.interaction().priceAxis) {
			return;
		}
		this._velocity = 0;
		this._endLongPress();
		this._pressButtons = event.buttons !== 0;
		// A second pointer makes a pinch or a pan of the first, not a click.
		this._clickPointer = -1;
		if (this._pointers.size === 0) this._pressClientY = event.clientY;
		if (this._gesturePointer >= 0) {
			if (this._gestureStart < 0) {
				// The gesture in progress is taken: one pointer edits, others wait until it is released.
				return;
			}
			// A second finger before the press was answered: a pinch, which is never a drawing's. The
			// first finger's queued input goes, and it pans by what it moved.
			const first = this._pointers.get(this._gesturePointer);
			const at = this._gestureStart * GESTURE_STRIDE;
			const pressX = this._gestures[at + 1]!;
			const pressY = this._gestures[at + 2]!;
			this._gestureCount = this._gestureStart;
			this._gesturePointer = -1;
			this._gestureStart = -1;
			const { drag } = this._host.interaction();
			if (drag && first !== undefined && first.x !== pressX) {
				this._pan(first.x - pressX);
				this._host.invalidate(INVALIDATE_LIGHT);
			}
			if (drag && first !== undefined && first.y !== pressY) {
				this._push(OP_PRICE_PAN, pressY, first.y - pressY);
				this._host.invalidate(INVALIDATE_CURSOR);
			}
		} else if (this._pointers.size === 0 && target === null) {
			// Not on a price axis, which the pointer scales whatever drawings there are.
			const delegate = this._host.pointerDelegate();
			if (delegate !== null && delegate.active) {
				this._gesturePointer = event.pointerId;
				this._gestureStart = this._gestureCount;
				this._pushGesture(GESTURE_PRESS, event);
			}
		}
		this._pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (this._pointers.size === 1) {
			this._axis = target;
			this._pinchAxis = null;
		} else {
			// The crosshair stays where the first finger had it.
			this._tracker = -1;
			// A pinch: on the axis the first finger pressed, it scales that axis.
			if (this._pointers.size === 2) {
				this._pinchAxis = this._axis;
			}
			this._axis = null;
		}
		if (this._pointers.size === 1 && this._axis === null) {
			this._clickPointer = event.pointerId;
			this._clickX = event.clientX;
			this._clickY = event.clientY;
			this._clickSlop = event.pointerType === 'mouse' ? CLICK_SLOP_MOUSE : CLICK_SLOP_TOUCH;
			this._clickDelegated = this._gesturePointer === event.pointerId;
			const { longPress } = this._host.interaction();
			if (event.pointerType === 'touch' && longPress > 0) {
				this._longPress = setTimeout(this._onLongPress, longPress);
			}
		}
		this._element.setPointerCapture?.(event.pointerId);
		this._pinchDistance = this._distance();
		this._pinchMiddle = this._middle();
		this._sampleTime = event.timeStamp;
		this._sampleX = event.clientX;
		this._previousTime = event.timeStamp;
		this._previousX = event.clientX;
	};

	private readonly _onMove = (event: PointerEvent): void => {
		const host = this._host;
		if (event.buttons === 0 && this._pressButtons && this._pointers.has(event.pointerId)) {
			// Released where the page was not told: a context menu opened by the press or a dialog takes
			// the `pointerup`. The gesture ends as one the browser cancels, or it would follow the
			// pointer with no button down.
			this._onUp(event);
		}
		const pointer = this._pointers.get(event.pointerId);
		if (pointer === undefined) {
			if (event.pointerType !== 'touch') {
				this._hover(event);
			}
			return;
		}
		const dx = event.clientX - pointer.x;
		const dy = event.clientY - pointer.y;
		pointer.x = event.clientX;
		pointer.y = event.clientY;
		if (event.pointerId === this._clickPointer) {
			const fromX = event.clientX - this._clickX;
			const fromY = event.clientY - this._clickY;
			if (fromX * fromX + fromY * fromY > this._clickSlop * this._clickSlop) {
				// A drag.
				this._clickPointer = -1;
				this._endLongPress();
			}
		}
		if (event.pointerId === this._tracker) {
			this._hover(event);
			return;
		}
		const options = host.interaction();
		if (event.pointerId === this._gesturePointer) {
			this._pushGesture(GESTURE_MOVE, event);
			if (event.pointerType !== 'touch') {
				this._hover(event);
			}
			return;
		}
		if (this._pointers.size >= 2) {
			const distance = this._distance();
			if (this._pinchDistance > 0 && distance > 0) {
				const axis = this._pinchAxis;
				const middle = this._middle();
				if (axis !== null) {
					// Fingers moving apart show less of the axis, around the price between them.
					this._pushAxisZoom(axis, middle, this._pinchDistance / distance);
				} else if (options.pinch) {
					// The bars between the fingers stay between them, also when both move the same way.
					if (options.drag && middle !== this._pinchMiddle) {
						this._pan(middle - this._pinchMiddle);
					}
					this._push(OP_PINCH_ZOOM, middle, distance / this._pinchDistance);
					host.invalidate(INVALIDATE_LIGHT);
				}
				this._pinchMiddle = middle;
			}
			this._pinchDistance = distance;
			return;
		}
		if (this._axis !== null) {
			this._axis.dragBy(dy);
			return;
		}
		if (dx !== 0 && options.drag) {
			this._pan(dx);
			host.invalidate(INVALIDATE_LIGHT);
		}
		if (dy !== 0 && options.drag) {
			this._push(OP_PRICE_PAN, this._pressClientY, dy);
			host.invalidate(INVALIDATE_CURSOR);
		}
		// Keep two samples at least a few milliseconds apart to measure the release speed from.
		if (event.timeStamp - this._sampleTime > KINETIC_WINDOW / 2) {
			this._previousTime = this._sampleTime;
			this._previousX = this._sampleX;
			this._sampleTime = event.timeStamp;
			this._sampleX = event.clientX;
		}
		if (event.pointerType !== 'touch') {
			this._hover(event);
		}
	};

	private readonly _onUp = (event: PointerEvent): void => {
		if (!this._pointers.delete(event.pointerId)) {
			return;
		}
		this._element.releasePointerCapture?.(event.pointerId);
		this._endLongPress();
		this._pinchDistance = this._distance();
		this._pinchMiddle = this._middle();
		if (event.pointerId === this._tracker) {
			this._tracker = -1;
			this._crosshairLeft = true;
			return;
		}
		if (event.pointerId === this._clickPointer) {
			this._clickPointer = -1;
			if (event.type === 'pointerup' && event.pointerType === 'touch' && this._crosshairLeft) {
				// A tap that puts the crosshair away is not a click on the bar under it.
				this._hideCrosshair();
			} else if (event.type === 'pointerup' && this._host.clicksWanted()) {
				// Where it is in the pane, and whether a drawing took it, is known in the next frame.
				this._clickPending = true;
				this._clickPendingDelegated = this._clickDelegated;
				this._clickPendingX = event.clientX;
				this._clickPendingY = event.clientY;
				this._host.invalidate(INVALIDATE_CURSOR);
			}
		}
		if (event.pointerId === this._gesturePointer) {
			this._pushGesture(event.type === 'pointerup' ? GESTURE_RELEASE : GESTURE_CANCEL, event);
			this._gesturePointer = -1;
			this._gestureStart = -1;
			return;
		}
		if (this._pointers.size === 1 && this._pinchAxis !== null) {
			// The finger left from a pinch of an axis goes on scaling it, as if it had pressed it.
			this._axis = this._pinchAxis;
		}
		const scaledAxis = this._axis !== null;
		if (this._pointers.size === 0) {
			this._axis = null;
			this._pinchAxis = null;
		}
		if (event.type !== 'pointerup' || event.pointerType !== 'touch' || this._pointers.size > 0 || scaledAxis) {
			return;
		}
		const elapsed = event.timeStamp - this._previousTime;
		if (elapsed <= 0 || elapsed > KINETIC_WINDOW * 2) {
			return;
		}
		const velocity = (event.clientX - this._previousX) / elapsed;
		if (!this._kinetic()) {
			return;
		}
		if (Math.abs(velocity) >= KINETIC_MIN_SPEED) {
			this._velocity = velocity;
			this._lastStep = event.timeStamp;
			this._host.invalidate(INVALIDATE_LIGHT);
		}
	};

	private readonly _onLeave = (event: PointerEvent): void => {
		// A finger leaves when it is lifted: the crosshair it moved stays.
		if (!this._pointers.has(event.pointerId) && !(event.pointerType === 'touch' && this._crosshairLeft)) {
			this._hideCrosshair();
		}
	};

	/** The finger pressed first has rested: from here on it moves the crosshair. */
	private readonly _onLongPress = (): void => {
		this._longPress = null;
		const pointer = this._clickPointer;
		const position = this._pointers.get(pointer);
		// Not when a drawing took the press, which it answers in the frame after it.
		if (position === undefined || this._pointers.size !== 1 || this._gesturePointer === pointer) {
			return;
		}
		this._clickPointer = -1;
		this._tracker = pointer;
		this._crosshairLeft = true;
		this._hoverAt(position.x, position.y);
	};

	/** The browser's own menu for a long press would take the finger away from the chart. */
	private readonly _onContextMenu = (event: Event): void => {
		if (this._tracker >= 0) {
			event.preventDefault();
		}
	};

	private readonly _onTouchMove = (event: TouchEvent): void => {
		if (this._tracker >= 0 && event.cancelable) {
			event.preventDefault();
		}
	};

	private readonly _onWheel = (event: WheelEvent): void => {
		const host = this._host;
		const { wheel, priceAxis } = host.interaction();
		const modifier = event.ctrlKey || event.metaKey;
		const sideways = !event.ctrlKey && Math.abs(event.deltaX) > Math.abs(event.deltaY);
		if (wheel === 'page' || (wheel === 'modifier' && !modifier && !sideways)) {
			return;
		}
		event.preventDefault();
		const unit = event.deltaMode === 1 ? LINE_HEIGHT : event.deltaMode === 2 ? host.paneHeight() : 1;
		const deltaX = event.deltaX * unit;
		const deltaY = event.deltaY * unit;
		this._velocity = 0;
		if (sideways) {
			this._pan(-deltaX);
		} else if (deltaY !== 0) {
			// Browsers report a trackpad pinch as a wheel event with the control key set and small deltas.
			const power = event.ctrlKey
				? Math.min(PINCH_ZOOM_MOST, Math.max(-PINCH_ZOOM_MOST, deltaY * PINCH_ZOOM_RATE))
				: deltaY * WHEEL_ZOOM_RATE;
			const axis = host.priceAxisAt(event.target);
			if (axis !== null) {
				// Over a price axis: that axis, around the price under the pointer. Up shows less.
				if (priceAxis) {
					this._pushAxisZoom(axis, event.clientY, Math.exp(power));
				}
				return;
			}
			this._push(OP_WHEEL_ZOOM, event.clientX, Math.exp(-power));
		}
		host.invalidate(INVALIDATE_LIGHT);
	};

	private readonly _onDoubleClick = (event: MouseEvent): void => {
		const axis = this._host.priceAxisAt(event.target);
		if (axis !== null) {
			if (this._host.interaction().priceAxis) {
				axis.resetScale();
			}
		} else if (this._host.pointerDelegate()?.active === true) {
			// After its presses, which may still wait for the frame.
			this._pushGesture(GESTURE_DOUBLE, event);
		}
	};

	private _hover(event: PointerEvent): void {
		if (event.pointerType !== 'touch') {
			this._crosshairLeft = false;
		}
		this._hoverAt(event.clientX, event.clientY);
	}

	private _hoverAt(x: number, y: number): void {
		this._hoverPending = true;
		this._hoverX = x;
		this._hoverY = y;
		this._host.invalidate(INVALIDATE_CURSOR);
	}

	private _hideCrosshair(): void {
		this._crosshairLeft = false;
		this._hoverPending = false;
		this._host.setCrosshair(0, 0, false);
		this._host.invalidate(INVALIDATE_CURSOR);
	}

	private _endLongPress(): void {
		if (this._longPress !== null) {
			clearTimeout(this._longPress);
			this._longPress = null;
		}
	}

	/** Whether a flick scrolls on: not where the system asks for less motion. */
	private _kinetic(): boolean {
		const { drag, kinetic } = this._host.interaction();
		const view = this._element.ownerDocument.defaultView;
		return drag && kinetic && view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches !== true;
	}

	/** Client position between the pointers held: along the price axis for a pinch of one, else across. */
	private _middle(): number {
		let sum = 0;
		for (const pointer of this._pointers.values()) {
			sum += this._pinchAxis === null ? pointer.x : pointer.y;
		}
		return sum / Math.max(1, this._pointers.size);
	}

	/** Pans at once, or after the zooms that wait: a pan and a zoom do not commute. */
	private _pan(dx: number): void {
		if (this._opCount === 0) {
			this._host.scale.scrollBy(dx);
		} else {
			this._push(OP_PAN, 0, dx);
		}
	}

	/** Scales `axis` around client y `anchor` in the next frame, which knows where the chart is. */
	private _pushAxisZoom(axis: AxisTarget, anchor: number, factor: number): void {
		this._opAxes[this._opCount] = axis;
		this._push(OP_AXIS_ZOOM, anchor, factor);
		this._host.invalidate(INVALIDATE_CURSOR);
	}

	private _push(kind: number, anchor: number, value: number): void {
		let ops = this._ops;
		let offset = this._opCount * OP_STRIDE;
		if (offset === ops.length) {
			ops = new Float64Array(ops.length * 2);
			ops.set(this._ops);
			this._ops = ops;
		}
		ops[offset++] = kind;
		ops[offset++] = anchor;
		ops[offset] = value;
		this._opCount++;
	}

	private _distance(): number {
		if (this._pointers.size < 2) {
			return 0;
		}
		let first: { x: number; y: number } | undefined;
		for (const pointer of this._pointers.values()) {
			if (first === undefined) {
				first = pointer;
			} else {
				return Math.hypot(pointer.x - first.x, pointer.y - first.y);
			}
		}
		return 0;
	}
}
