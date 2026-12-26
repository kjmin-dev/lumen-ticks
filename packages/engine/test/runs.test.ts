import { CHUNK_ROWS, EngineCore } from '@lumen-ticks/engine';
import { describe, expect, it } from 'vitest';
import { type Runs, markDirty, mergeRuns } from '../src/runs';
import { line, random, run, ticks } from './helpers';

function sorted(rows: Iterable<number>): number[] {
	const list = Float64Array.from(rows);
	list.sort();
	return Array.from(list);
}

/** The rows a list of runs covers, each once, in order. */
function rowsOf({ runs }: Runs): number[] {
	const rows = new Set<number>();
	for (let r = 0; r < runs.length; r += 2) {
		for (let row = runs[r]!; row < runs[r + 1]!; row++) {
			rows.add(row);
		}
	}
	return sorted(rows);
}

/** Numbers read per row to mark `count` rows far apart, in no order, and join them. */
function reads(count: number): number {
	let read = 0;
	const runs = new Proxy<number[]>([], {
		get(target, key, receiver) {
			read++;
			return Reflect.get(target, key, receiver) as unknown;
		},
	});
	const state: Runs = { runs, run: 0 };
	for (let i = 0; i < count; i++) {
		markDirty(state, ((i * 7919) % count) * 10);
	}
	mergeRuns(state);
	return read / count;
}

describe('runs of changed rows', () => {
	it('cover exactly the rows marked, whatever their number and order', () => {
		for (const [seed, count, span] of [
			[1, 5, 20],
			[2, 40, 2000],
			[3, 500, 700],
			[4, 3000, 100_000],
		] as const) {
			const r = random(seed);
			const state: Runs = { runs: [], run: 0 };
			const marked = new Set<number>();
			for (let i = 0; i < count; i++) {
				const row = Math.floor(r() * span) - span / 2;
				marked.add(row);
				markDirty(state, row);
			}
			mergeRuns(state);
			expect(rowsOf(state)).toEqual(sorted(marked));
			// Joined and in order once there are many, so no patch repeats rows of another.
			const starts = state.runs.filter((_, k) => k % 2 === 0);
			const joined = starts.every((start, k) => k === 0 || start > state.runs[2 * k - 1]!);
			expect(joined || state.runs.length <= 64).toBe(true);
		}
	});

	it('take as much work per row however many places a batch touches', () => {
		expect(reads(20_000)).toBeLessThan(1.1 * reads(2000));
	});

	it('correct bars all over a history in one batch', () => {
		const count = 3 * CHUNK_ROWS;
		const values = Array.from({ length: count }, (_, i) => i % 100);
		const core = new EngineCore();
		run(core, { type: 'add', series: 1, kind: 'line' });
		run(core, { type: 'set', series: 1, count, data: line(Array.from(values.keys()), values) });
		run(core, { type: 'window', level: 0, start: 0, count, capacity: count });
		const rows: number[][] = [];
		for (let i = 0; i < 1000; i++) {
			const at = (i * 7919) % count;
			values[at] = 1000 + i;
			rows.push([1, at, 1000 + i]);
		}
		run(core, ticks(...rows));
		const raw = run(core, { type: 'window', level: 0, start: 0, count, capacity: count }).window!;
		expect(Array.from(raw.series[0]!.data)).toEqual(values);
		const buckets = run(core, { type: 'window', level: 1, start: 0, count: count / 16, capacity: count / 16 }).window!;
		for (let b = 0; b < count / 16; b++) {
			expect(buckets.series[0]!.data[count / 16 + b]).toBe(Math.max(...values.slice(16 * b, 16 * b + 16)));
		}
	});
});
