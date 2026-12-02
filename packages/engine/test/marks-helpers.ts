import type { HeatmapColumns, MarksRequest, MarksUpdate, ScatterRows } from '@lumen-ticks/engine';

/** Runs a store's generator to its end and returns what it returns. */
export function drain<T>(run: Generator<undefined, T, undefined>): T {
	let step = run.next();
	while (step.done !== true) {
		step = run.next();
	}
	return step.value;
}

/** A small deterministic generator of numbers in `[0, 1)`. */
export function random(seed: number): () => number {
	let state = seed >>> 0 || 1;
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 2 ** 32;
	};
}

/**
 * The rows `[lo, hi)` of the first `count` of `time` whose times lie in `[from, to]`, found by
 * bisection; null unless `time` is in order (no NaN), where a filter must look at every row.
 */
export function sortedRange(time: ArrayLike<number>, count: number, from: number, to: number): [number, number] | null {
	if (count > 0 && time[0] !== time[0]) {
		return null;
	}
	for (let i = 1; i < count; i++) {
		if (!(time[i]! >= time[i - 1]!)) {
			return null;
		}
	}
	// The first row at or after `from`, and the first after `to`.
	let lo = 0;
	let hi = count;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (time[mid]! < from) lo = mid + 1;
		else hi = mid;
	}
	const first = lo;
	hi = count;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (time[mid]! <= to) lo = mid + 1;
		else hi = mid;
	}
	return [first, lo];
}

/** The points of `data` with times in `[from, to]`, as a datafeed returns them: a copy, sizes kept or null. */
export function scatterBetween(data: ScatterRows, from: number, to: number): ScatterRows {
	const range = sortedRange(data.time, data.count, from, to);
	if (range !== null) {
		const [lo, hi] = range;
		return {
			kind: 'scatter',
			count: hi - lo,
			time: data.time.slice(lo, hi),
			price: data.price.slice(lo, hi),
			value: data.value === null ? null : data.value!.slice(lo, hi),
			size: data.size == null ? null : data.size.slice(lo, hi),
		};
	}
	const keep: number[] = [];
	for (let i = 0; i < data.count; i++) {
		if (data.time[i]! >= from && data.time[i]! <= to) {
			keep.push(i);
		}
	}
	return {
		kind: 'scatter',
		count: keep.length,
		time: Float64Array.from(keep, i => data.time[i]!),
		price: Float64Array.from(keep, i => data.price[i]!),
		value: data.value === null ? null : Float32Array.from(keep, i => data.value![i]!),
		size: data.size == null ? null : Float32Array.from(keep, i => data.size![i]!),
	};
}

/**
 * A map keyed by the cell of a point on a grid (whole numbers of time and price steps): what
 * `${a}:${b}` strings key, without making a string for every point. Rows of one time step are
 * looked up once while points come in time order.
 */
export class CellMap<V> {
	private readonly _rows = new Map<number, Map<number, V>>();
	private _size = 0;
	private _lastKey = Number.NaN;
	private _lastRow: Map<number, V> | undefined;

	public get size(): number {
		return this._size;
	}

	public get(a: number, b: number): V | undefined {
		return this._row(a, false)?.get(b);
	}

	public has(a: number, b: number): boolean {
		return this._row(a, false)?.has(b) ?? false;
	}

	public set(a: number, b: number, value: V): void {
		const row = this._row(a, true)!;
		if (!row.has(b)) {
			this._size++;
		}
		row.set(b, value);
	}

	public delete(a: number, b: number): boolean {
		const removed = this._row(a, false)?.delete(b) ?? false;
		if (removed) {
			this._size--;
		}
		return removed;
	}

	private _row(a: number, make: boolean): Map<number, V> | undefined {
		// `Object.is` would tell 0 from -0, which `${a}` and a Map key do not.
		if (a === this._lastKey && this._lastRow !== undefined) {
			return this._lastRow;
		}
		let row = this._rows.get(a);
		if (row === undefined && make) {
			row = new Map();
			this._rows.set(a, row);
		}
		if (row !== undefined) {
			this._lastKey = a;
			this._lastRow = row;
		}
		return row;
	}
}

/** Scatter rows from parallel arrays. */
export function rows(time: number[], price: number[], value?: number[]): ScatterRows {
	return {
		kind: 'scatter',
		count: time.length,
		time: Float64Array.from(time),
		price: Float64Array.from(price),
		value: value === undefined ? null : Float32Array.from(value),
	};
}

/** `count` trades a second apart from `t0`: a price that wanders around 100, and sizes 1 to 100. */
export function trades(count: number, seed = 7, t0 = 0, spread = 0.5): ScatterRows {
	const next = random(seed);
	const time = new Float64Array(count);
	const price = new Float64Array(count);
	const value = new Float32Array(count);
	let mid = 100;
	for (let i = 0; i < count; i++) {
		mid += (next() - 0.5) * 0.02;
		time[i] = t0 + i * 1000;
		price[i] = mid + (next() - 0.5) * spread;
		value[i] = 1 + Math.floor(next() * 100);
	}
	return { kind: 'scatter', count, time, price, value };
}

/** `count` columns a minute apart on a grid of `rowCount` cells from price 90 in steps of 0.5: cell `r` of column `c` holds `value(c, r)`. */
export function heat(
	count: number,
	rowCount: number,
	value: (column: number, row: number) => number = (c, r) => c * 10 + r,
	t0 = 0,
	first = 0,
): HeatmapColumns {
	const time = new Float64Array(count);
	const values = new Float32Array(count * rowCount);
	for (let c = 0; c < count; c++) {
		time[c] = t0 + (first + c) * 60_000;
		for (let r = 0; r < rowCount; r++) {
			values[c * rowCount + r] = value(first + c, r);
		}
	}
	return { kind: 'heatmap', count, rows: rowCount, priceStart: 90, priceStep: 0.5, time, values };
}

export function request(from: number, to: number, step: number, more: Partial<MarksRequest> = {}): MarksRequest {
	return {
		from,
		to,
		step,
		priceStep: 0,
		limit: Infinity,
		generation: -1,
		heldLevel: -1,
		heldStart: 0,
		heldEnd: 0,
		...more,
	};
}

export function blankUpdate(): MarksUpdate {
	return {
		series: 0,
		generation: 0,
		level: 0,
		start: 0,
		count: 0,
		first: 0,
		total: 0,
		timeStep: 0,
		priceStep: 0,
		priceStart: 0,
		rows: 1,
		valueMin: Number.NaN,
		valueMax: Number.NaN,
		time: new Float64Array(0),
		price: new Float64Array(0),
		values: new Float32Array(0),
		counts: new Float32Array(0),
		sizes: new Float32Array(0),
		bounds: new Float64Array(0),
		offsets: new Int32Array(0),
		lengths: new Int32Array(0),
	};
}
