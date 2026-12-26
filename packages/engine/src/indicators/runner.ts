import { CHUNK_MASK, CHUNK_ROWS, CHUNK_SHIFT } from '../chunk.js';
import type { IndicatorDefinition } from './definition.js';

/**
 * Reads rows `[from, to)` of input `input` (global main-timeline indexes) into `out` from `offset`
 * on. Missing values are NaN.
 */
export type InputReader = (input: number, from: number, to: number, out: Float64Array, offset: number) => void;

/**
 * Longest carry a windowed runner keeps at every chunk boundary: 8 KB per input. A longer one, such
 * as a 52-week high of minute bars (98,280 rows), would take several times the memory of the bars; it
 * is kept at the last boundary only, where corrections are common, and read from the inputs again
 * at the others.
 */
const CARRY_ROWS = 1024;

/**
 * Runs one indicator's kernel along the main timeline: the committed position, the kernel state
 * and the carry (the last `lookback` input rows before the position), plus checkpoints of both at
 * every chunk boundary passed, so a computation can restart there.
 *
 * Slices never cross a chunk boundary (global index a multiple of 8,192). A windowed kernel starts
 * fresh at every boundary and rebuilds its state from the carry, so its values do not depend on
 * where the computation began. The engine and `computeIndicator` both run kernels through this
 * class, which makes their results the same bits.
 */
export class Runner {
	public readonly definition: IndicatorDefinition;
	public readonly params: Float64Array;
	public readonly inputs: number;
	public readonly outputs: number;
	public readonly lookback: number;
	public readonly windowed: boolean;
	/**
	 * Column-major work buffer: inputs, then outputs, `stride` rows each. Input rows `[0, lookback)`
	 * always hold the carry; a slice occupies rows `[lookback, lookback + n)`.
	 */
	public readonly buffer: Float64Array;
	/** The output columns of `buffer`, as one view (columns `stride` apart). */
	public readonly results: Float64Array;
	public readonly stride: number;
	/** Rows before this one are committed: `state` and the carry describe them. */
	public position = 0;
	/** First row of the data, where the kernel starts fresh with a carry of NaN. */
	public first = 0;
	public readonly state: Float64Array;
	private readonly _scratch: Float64Array;
	private readonly _read: InputReader;
	/**
	 * State followed by the carry, at each chunk boundary passed, by grid number. A windowed runner may
	 * lack some (see `CARRY_ROWS`), since it can start at any boundary from its inputs alone.
	 */
	private readonly _checkpoints = new Map<number, Float64Array>();

	public constructor(definition: IndicatorDefinition, params: Float64Array, read: InputReader) {
		this.definition = definition;
		this.params = params;
		this.inputs = definition.inputs.length;
		this.outputs = definition.outputs.length;
		this.lookback = definition.lookback(params);
		this.windowed = definition.windowed === true;
		this.stride = this.lookback + CHUNK_ROWS;
		this.buffer = new Float64Array((this.inputs + this.outputs) * this.stride);
		this.results = this.buffer.subarray(this.inputs * this.stride);
		const size = definition.stateSize(params);
		this.state = new Float64Array(size);
		this._scratch = new Float64Array(size);
		this._read = read;
	}

	/** Bytes held by the buffers and checkpoints. */
	public get byteLength(): number {
		let bytes = this.buffer.byteLength + 2 * this.state.byteLength;
		for (const checkpoint of this._checkpoints.values()) {
			bytes += checkpoint.byteLength;
		}
		return bytes;
	}

	/** Starts over at row `first`, the first row of the data. */
	public reset(first: number): void {
		this.first = first;
		this._checkpoints.clear();
		this._start();
	}

	/** Goes to the first row of the data, where nothing came before. */
	private _start(): void {
		this.position = this.first;
		this.state.fill(0);
		for (let i = 0; i < this.inputs; i++) {
			this.buffer.fill(NaN, i * this.stride, i * this.stride + this.lookback);
		}
	}

	/**
	 * Commits rows from the position up to `to` or the next chunk boundary, whichever comes first.
	 * Returns the number of rows; their outputs are in rows `[lookback, lookback + n)` of `results`.
	 */
	public step(to: number): number {
		const from = this.position;
		if (from >= to) {
			return 0;
		}
		const end = Math.min(to, ((from >> CHUNK_SHIFT) + 1) << CHUNK_SHIFT);
		const n = end - from;
		if ((from & CHUNK_MASK) === 0 && from !== this.first) {
			if (this.windowed) {
				this.state.fill(0);
			}
			this._save(from >> CHUNK_SHIFT);
		}
		const { buffer, lookback, stride } = this;
		for (let i = 0; i < this.inputs; i++) {
			this._read(i, from, end, buffer, i * stride + lookback);
		}
		this.definition.kernel(buffer, lookback, n, this.state, lookback, this.params);
		if (lookback > 0) {
			// The last `lookback` input rows become the carry of the next slice.
			for (let i = 0; i < this.inputs; i++) {
				const base = i * stride;
				buffer.copyWithin(base, base + n, base + n + lookback);
			}
		}
		this.position = end;
		return n;
	}

	/**
	 * Computes the row at the position without committing it, for a bar that is still changing. Its
	 * outputs are in row `lookback` of `results`.
	 */
	public provisional(): void {
		const row = this.position;
		const scratch = this._scratch;
		if (this.windowed && (row & CHUNK_MASK) === 0 && row !== this.first) {
			scratch.fill(0);
		} else {
			scratch.set(this.state);
		}
		const { buffer, lookback, stride } = this;
		for (let i = 0; i < this.inputs; i++) {
			this._read(i, row, row + 1, buffer, i * stride + lookback);
		}
		this.definition.kernel(buffer, lookback, 1, scratch, lookback, this.params);
	}

	/**
	 * Moves the position back to the start of the chunk holding `row`, with the state and carry the
	 * computation had there. Returns false when that is not known; `reset` is then the way back.
	 */
	public rewind(row: number): boolean {
		if (row >= this.position) {
			return true;
		}
		const grid = row >> CHUNK_SHIFT;
		const start = grid << CHUNK_SHIFT;
		if (start <= this.first) {
			// The checkpoints ahead stay: a correction compares with them where it may stop.
			this._start();
			return true;
		}
		const checkpoint = this._checkpoints.get(grid);
		if (checkpoint !== undefined) {
			this.restore(checkpoint, start);
			return true;
		}
		if (!this.windowed) {
			return false;
		}
		// The kernel starts fresh at the boundary, and the carry is rows of the inputs.
		const from = Math.max(this.first, start - this.lookback);
		const missing = this.lookback - (start - from);
		for (let i = 0; i < this.inputs; i++) {
			const base = i * this.stride;
			this.buffer.fill(NaN, base, base + missing);
			this._read(i, from, start, this.buffer, base + missing);
		}
		this.state.fill(0);
		this.position = start;
		return true;
	}

	/** First input row that `rewind(row)` and the computation after it read. */
	public rewindFrom(row: number): number {
		const grid = row >> CHUNK_SHIFT;
		const start = grid << CHUNK_SHIFT;
		return Math.max(this.first, this._checkpoints.has(grid) ? start : start - this.lookback);
	}

	/** A copy of the state followed by the carry, for `restore` at the position they belong to. */
	public snapshot(): Float64Array {
		const copy = new Float64Array(this.state.length + this.inputs * this.lookback);
		this._copyTo(copy);
		return copy;
	}

	public restore(snapshot: Float64Array, position: number): void {
		const size = this.state.length;
		this.state.set(snapshot.subarray(0, size));
		for (let i = 0; i < this.inputs; i++) {
			const at = size + i * this.lookback;
			this.buffer.set(snapshot.subarray(at, at + this.lookback), i * this.stride);
		}
		this.position = position;
	}

	/**
	 * Rows were removed at either end of the data, which now starts at `first`. Forgets what was kept
	 * at boundaries in front of it, and from the position on, where it would describe bars that are
	 * gone.
	 */
	public cut(first: number): void {
		this.first = first;
		for (const grid of this._checkpoints.keys()) {
			const start = grid << CHUNK_SHIFT;
			if (start <= first || start >= this.position) {
				this._checkpoints.delete(grid);
			}
		}
	}

	/**
	 * True when this runner, at a chunk boundary, computes from here on exactly (bit for bit) the rows
	 * the other computed, given that the inputs of both are the same from row `unchanged` on.
	 *
	 * A windowed runner starts every chunk with zero state, so that is so once its carry lies in
	 * unchanged rows. Any other has to hold the state and carry the other kept as its checkpoint at the
	 * boundary: a kernel whose state never comes back to what it was (a count of bars, a running sum)
	 * is computed to the end.
	 */
	public matches(other: Runner, unchanged: number): boolean {
		const row = this.position;
		if ((row & CHUNK_MASK) !== 0 || row === this.first || !(row >= unchanged)) {
			return false;
		}
		if (this.windowed) {
			return row - this.lookback >= unchanged;
		}
		const checkpoint = other._checkpoints.get(row >> CHUNK_SHIFT);
		const size = this.state.length;
		const lookback = this.lookback;
		if (checkpoint === undefined || checkpoint.length !== size + this.inputs * lookback) {
			return false;
		}
		for (let i = 0; i < size; i++) {
			if (!Object.is(this.state[i], checkpoint[i])) {
				return false;
			}
		}
		for (let input = 0; input < this.inputs; input++) {
			const base = input * this.stride;
			const at = size + input * lookback;
			for (let r = 0; r < lookback; r++) {
				if (!Object.is(this.buffer[base + r], checkpoint[at + r])) {
					return false;
				}
			}
		}
		return true;
	}

	/**
	 * Takes over the head of the data from a runner that recomputed rows `[other.first, to)` after
	 * history was prepended: its first row and its checkpoints below `to`. The state at the position
	 * stays, since rows from `to` on did not change.
	 */
	public adoptHead(other: Runner, to: number): void {
		this.first = other.first;
		const limit = to >> CHUNK_SHIFT;
		for (const grid of this._checkpoints.keys()) {
			if (grid < limit) {
				this._checkpoints.delete(grid);
			}
		}
		for (const [grid, checkpoint] of other._checkpoints) {
			if (grid < limit) {
				this._checkpoints.set(grid, checkpoint);
			}
		}
	}

	private _save(grid: number): void {
		const checkpoint = this._checkpoints.get(grid);
		if (checkpoint !== undefined) {
			this._copyTo(checkpoint);
			return;
		}
		if (this.windowed && this.lookback > CARRY_ROWS) {
			this._checkpoints.clear();
		}
		this._checkpoints.set(grid, this.snapshot());
	}

	private _copyTo(copy: Float64Array): void {
		const size = this.state.length;
		const lookback = this.lookback;
		copy.set(this.state);
		for (let i = 0; i < this.inputs; i++) {
			copy.set(this.buffer.subarray(i * this.stride, i * this.stride + lookback), size + i * lookback);
		}
	}
}

/**
 * Computes an indicator over plain arrays, one per input, all of the same length. `first` is the
 * global index of row 0, which places the chunk boundaries where the engine has them, so the
 * results are the same bits as the engine's for the same data. Returns one array per output.
 */
export function computeIndicator(
	definition: IndicatorDefinition,
	params: Float64Array,
	inputs: readonly ArrayLike<number>[],
	first = 0,
): Float64Array[] {
	const count = inputs[0]?.length ?? 0;
	const runner = new Runner(definition, params, (input, from, to, out, offset) => {
		const source = inputs[input]!;
		for (let r = from; r < to; r++) {
			out[offset + r - from] = source[r - first]!;
		}
	});
	runner.reset(first);
	const outputs: Float64Array[] = [];
	for (let o = 0; o < runner.outputs; o++) {
		outputs.push(new Float64Array(count));
	}
	const end = first + count;
	while (runner.position < end) {
		const from = runner.position;
		const n = runner.step(end);
		for (let o = 0; o < runner.outputs; o++) {
			const at = o * runner.stride + runner.lookback;
			outputs[o]!.set(runner.results.subarray(at, at + n), from - first);
		}
	}
	return outputs;
}
