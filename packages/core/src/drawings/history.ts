import { type Drawing, sameOptions } from './drawing.js';
import type { DrawingOptions, DrawingPoint } from './types.js';

/** Steps kept to undo; older ones are forgotten. */
export const HISTORY_LIMIT = 100;

/** Everything about a drawing that can change, at one moment. */
export interface DrawingSnapshot {
	readonly points: readonly DrawingPoint[];
	/** Options are replaced as a whole on every change, so the object of the moment is kept. */
	readonly options: DrawingOptions;
	readonly zIndex: number;
	/** Its place among drawings of the same z-index, which it gets back when it is put back. */
	readonly seq: number;
}

/** What a step did to one drawing; null where the drawing was not on the chart. */
export interface DrawingEdit {
	readonly drawing: Drawing;
	readonly before: DrawingSnapshot | null;
	readonly after: DrawingSnapshot | null;
}

/**
 * The changes of the drawings that can be undone and redone. What belongs together is recorded
 * between `begin` and `end`: the state of each drawing touched is noted before its first change, and
 * compared with its state at the end, so a drag or a batch is one step whatever happened on the
 * way, and one that ends where it started is none.
 */
export class DrawingHistory {
	private readonly _undo: DrawingEdit[][] = [];
	private readonly _redo: DrawingEdit[][] = [];
	/** The drawings touched by the step being recorded, as they were before it. */
	private readonly _open = new Map<Drawing, DrawingSnapshot | null>();
	private _depth = 0;
	private _paused = 0;
	private readonly _now: (drawing: Drawing) => DrawingSnapshot | null;

	/** `now` gives the state of a drawing, null for one that is not on the chart. */
	public constructor(now: (drawing: Drawing) => DrawingSnapshot | null) {
		this._now = now;
	}

	/** Whether there is a step to undo, the one being recorded included. */
	public get canUndo(): boolean {
		return this._undo.length > 0 || this._edits().length > 0;
	}

	public get canRedo(): boolean {
		return this._redo.length > 0 && this._edits().length === 0;
	}

	/** Whether a step is being recorded, undone or redone, or changes are made that are not recorded. */
	public get busy(): boolean {
		return this._depth > 0 || this._paused > 0;
	}

	public begin(): void {
		this._depth++;
	}

	/** Ends what `begin` began; the outermost one makes the step, if anything changed. */
	public end(): void {
		if (--this._depth > 0) {
			return;
		}
		const edits = this._edits();
		this._open.clear();
		if (edits.length === 0) {
			return;
		}
		this._redo.length = 0;
		this._undo.push(edits);
		if (this._undo.length > HISTORY_LIMIT) {
			this._undo.shift();
		}
	}

	/** `drawing` is about to change, from `before` or as it is now. */
	public touch(drawing: Drawing, before?: DrawingSnapshot | null): void {
		if (this._paused === 0 && !this._open.has(drawing)) {
			this._open.set(drawing, before === undefined ? this._now(drawing) : before);
		}
	}

	/** Nothing is recorded until `resume`. */
	public pause(): void {
		this._paused++;
	}

	public resume(): void {
		this._paused--;
	}

	/** The step to undo, which is the next to redo from here on; null for none. */
	public takeUndo(): readonly DrawingEdit[] | null {
		return move(this._undo, this._redo);
	}

	public takeRedo(): readonly DrawingEdit[] | null {
		return move(this._redo, this._undo);
	}

	public clear(): void {
		this._undo.length = 0;
		this._redo.length = 0;
		this._open.clear();
	}

	/** What the step being recorded has changed so far. */
	private _edits(): DrawingEdit[] {
		const edits: DrawingEdit[] = [];
		for (const [drawing, before] of this._open) {
			const after = this._now(drawing);
			if (!sameSnapshot(before, after)) {
				edits.push({ drawing, before, after });
			}
		}
		return edits;
	}
}

function move(from: DrawingEdit[][], to: DrawingEdit[][]): readonly DrawingEdit[] | null {
	const step = from.pop();
	if (step === undefined) {
		return null;
	}
	to.push(step);
	return step;
}

function sameSnapshot(a: DrawingSnapshot | null, b: DrawingSnapshot | null): boolean {
	if (a === null || b === null) {
		return a === b;
	}
	return a.zIndex === b.zIndex && samePoints(a.points, b.points) && sameOptions(a.options, b.options);
}

function samePoints(a: readonly DrawingPoint[], b: readonly DrawingPoint[]): boolean {
	return a.every((point, k) => point.time === b[k]!.time && point.price === b[k]!.price);
}

/**
 * `now` with what changed between `from` and `to` as it is in `to`. The rest stays: what changed
 * meanwhile without being recorded is not undone with a step that has nothing to do with it.
 */
export function withChange(now: DrawingSnapshot, from: DrawingSnapshot, to: DrawingSnapshot): DrawingSnapshot {
	const options = { ...now.options } as unknown as Record<string, unknown>;
	for (const key of Object.keys(to.options) as (keyof DrawingOptions)[]) {
		if (to.options[key] !== from.options[key]) {
			options[key] = to.options[key];
		}
	}
	return {
		points: samePoints(from.points, to.points) ? now.points : to.points,
		options: options as unknown as DrawingOptions,
		zIndex: from.zIndex === to.zIndex ? now.zIndex : to.zIndex,
		seq: now.seq,
	};
}
