import { resolve as resolvePath } from 'node:path';
import {
	CHUNK_ROWS,
	EngineCore,
	type EngineEvent,
	type IndicatorDefinition,
	computeIndicator,
	highest,
	sma,
	unpackPatches,
} from '@lumen-ticks/engine';
import { beforeEach, describe, expect, it } from 'vitest';
import PLUGIN, { counts } from './fixtures/plugin';
import { line, ohlcv, run, ticks } from './helpers';

const MIN = 60_000;
const COUNT = 12 * CHUNK_ROWS;
const MAIN = 1;
const VOLUME = 2;

/** Outputs of the plugin's indicators: a window, a sum since the first bar, an average that forgets. */
const OUTPUTS = { 'test-momentum': 11, 'test-range': 21, 'test-decay': 31 } as const;

function drain(core: EngineCore): void {
	while (core.backgroundStep()) {
		// Levels and indicators, as a host computes them between commands.
	}
	core.takeNotice();
}

/** Twelve chunks of bars with the plugin's indicators over them, everything computed. */
async function loaded(): Promise<EngineCore> {
	const core = new EngineCore();
	const plugin = new Promise<void>(resolve => {
		core.onwake = resolve;
	});
	run(core, { type: 'plugin', url: resolvePath('packages/engine/test/fixtures/plugin.ts') });
	await plugin;
	run(core, { type: 'add', series: MAIN, kind: 'ohlcv' });
	run(core, { type: 'set', series: MAIN, count: COUNT, data: ohlcv(COUNT) });
	add(core, MAIN, { close: 4, high: 2, low: 3 });
	drain(core);
	return core;
}

function add(core: EngineCore, series: number, columns: Record<string, number>): void {
	for (const { name, inputs, params } of PLUGIN) {
		const output = OUTPUTS[name as keyof typeof OUTPUTS];
		run(core, {
			type: 'indicator',
			id: output - 1,
			name,
			params: params.map(param => param.default),
			inputs: inputs.map(input => ({ series, column: columns[input]! })),
			outputs: [output],
		});
	}
}

function reset(): void {
	counts.momentum = 0;
	counts.range = 0;
	counts.decay = 0;
}

/** Compares every value of the plugin's indicators with a computation from scratch over `inputs`. */
function check(core: EngineCore, first: number, inputs: Record<string, number[]>): void {
	const count = inputs.close!.length;
	const { window } = run(core, { type: 'window', level: 0, start: first, count, capacity: count });
	expect(window!.count).toBe(count);
	for (const definition of PLUGIN as IndicatorDefinition[]) {
		const params = new Float64Array(definition.params.map(param => param.default));
		const columns = definition.inputs.map(input => inputs[input]!);
		const want = computeIndicator(definition, params, columns, first)[0]!;
		const got = window!.series.find(entry => entry.series === OUTPUTS[definition.name as keyof typeof OUTPUTS])!.data;
		const row = want.findIndex((value, i) => !Object.is(value, got[i]));
		expect(`${definition.name}: row ${row}`).toBe(`${definition.name}: row -1`);
	}
}

/** Columns of rows `[from, to)` of the bars `ohlcv` makes. */
function model(from: number, to: number): Record<string, number[]> {
	const data = ohlcv(COUNT);
	const column = (c: number): number[] => Array.from(data.subarray(c * COUNT + from, c * COUNT + to));
	return { high: column(2), low: column(3), close: column(4) };
}

describe('rows recomputed', () => {
	let core: EngineCore;

	beforeEach(async () => {
		core = await loaded();
		reset();
	});

	it('after a correction: up to where the computation is back in the state it had', () => {
		const at = 3 * CHUNK_ROWS + 100;
		const inputs = model(0, COUNT);
		inputs.high![at] = 9000;
		inputs.low![at] = 10;
		inputs.close![at] = 5000;
		const event = run(core, ticks([MAIN, at * MIN, 100, 9000, 10, 5000, 1]));
		// The chunk of the bar: at its end the window lies behind the bar, and the average has forgotten it.
		expect(counts.momentum).toBe(CHUNK_ROWS);
		expect(counts.decay).toBe(CHUNK_ROWS);
		// The running sum never is: it tried for four chunks, and is computed in the background.
		expect(counts.range).toBe(4 * CHUNK_ROWS);
		expect(event.computing).toBe(1);
		// The values corrected in place travel with the tick, and only those from the bar on.
		const patch = unpackPatches(event.packedPatches)
			.concat(event.patches ?? [])
			.find(entry => entry.series === OUTPUTS['test-momentum'] && entry.level === 0)!;
		expect([patch.start, patch.start + patch.count]).toEqual([at, 4 * CHUNK_ROWS]);
		drain(core);
		expect(counts.momentum + counts.decay).toBe(2 * CHUNK_ROWS);
		expect(counts.range).toBe(4 * CHUNK_ROWS + COUNT);
		check(core, 0, inputs);
	});

	it('after a correction of one of the first bars: the first chunk', () => {
		const inputs = model(0, COUNT);
		inputs.high![3] = 9000;
		inputs.low![3] = 10;
		inputs.close![3] = 5000;
		run(core, ticks([MAIN, 3 * MIN, 100, 9000, 10, 5000, 1]));
		expect(counts.momentum).toBe(CHUNK_ROWS);
		expect(counts.decay).toBe(CHUNK_ROWS);
		// What is known at the other boundaries is still there for the next one.
		inputs.close![5 * CHUNK_ROWS] = 5000;
		reset();
		run(
			core,
			ticks([MAIN, 5 * CHUNK_ROWS * MIN, 100, inputs.high![5 * CHUNK_ROWS]!, inputs.low![5 * CHUNK_ROWS]!, 5000, 1]),
		);
		expect(counts.decay).toBe(CHUNK_ROWS);
		drain(core);
		check(core, 0, inputs);
	});

	it('after a correction that did not settle: what is on screen stays whole until then', () => {
		const at = 2 * CHUNK_ROWS;
		const range = (): number[] => {
			const { window } = run(core, { type: 'window', level: 0, start: 0, count: COUNT, capacity: COUNT });
			return Array.from(window!.series.find(entry => entry.series === OUTPUTS['test-range'])!.data);
		};
		const before = range();
		run(core, ticks([MAIN, at * MIN, 100, 900, 10, 500, 1]));
		const during = range();
		expect(during.findIndex((value, i) => value !== before[i])).toBe(-1);
		drain(core);
		expect(range().findIndex((value, i) => value !== before[i])).toBe(at);
	});

	it('after a correction of the bar before the last with a tick: the last chunk', () => {
		const inputs = model(0, COUNT);
		const update = (i: number, close: number): number[] => {
			inputs.high![i] = close + 5;
			inputs.low![i] = close - 5;
			inputs.close![i] = close;
			return [MAIN, i * MIN, close, close + 5, close - 5, close, 1];
		};
		run(core, ticks(update(COUNT - 2, 700), update(COUNT - 1, 800)));
		for (const rows of Object.values(counts)) {
			expect(rows).toBe(CHUNK_ROWS);
		}
		expect(core.busy).toBe(false);
		check(core, 0, inputs);
	});

	it('after bars are removed at the head: as far as they reach', () => {
		run(core, { type: 'delete', series: MAIN, from: 0, to: 99 * MIN });
		drain(core);
		// From the new first bar to the first boundary.
		expect(counts.momentum).toBe(CHUNK_ROWS - 100);
		expect(counts.decay).toBe(CHUNK_ROWS - 100);
		expect(counts.range).toBe(COUNT - 100);
		check(core, 100, model(100, COUNT));
	});

	it('after bars are removed at the tail: the state behind the last bar', () => {
		const inputs = model(0, COUNT - 3);
		const event = run(core, { type: 'delete', series: MAIN, from: (COUNT - 3) * MIN, to: Infinity });
		expect(core.busy).toBe(false);
		for (const rows of Object.values(counts)) {
			expect(rows).toBe(CHUNK_ROWS - 3);
		}
		// The bar that is the last one now goes with the answer, for the label of the last value.
		const last = unpackPatches(event.packedPatches).concat(event.patches ?? []);
		expect(last.map(patch => [patch.series, patch.level, patch.start, patch.count])).toEqual(
			Object.values(OUTPUTS).map(series => [series, 0, COUNT - 4, 1]),
		);
		expect(last[0]!.data[0]).toBe(10);
		check(core, 0, inputs);
		// The next bar goes on from there.
		run(core, ticks([MAIN, (COUNT - 3) * MIN, 1, 60, 40, 50, 1]));
		inputs.high!.push(60);
		inputs.low!.push(40);
		inputs.close!.push(50);
		check(core, 0, inputs);
	});

	it('after history is prepended to another series: as far as it reaches', () => {
		const values = Array.from({ length: COUNT }, (_, i) => (i * 7919) % 1000);
		const times = values.map((_, i) => i * MIN);
		const part = (from: number, to: number): Float64Array => line(times.slice(from, to), values.slice(from, to));
		const older = 500;
		run(core, { type: 'add', series: VOLUME, kind: 'line' });
		run(core, { type: 'set', series: VOLUME, count: COUNT - older, data: part(older, COUNT) });
		add(core, VOLUME, { close: 1, high: 1, low: 1 });
		drain(core);
		reset();
		run(core, { type: 'prepend', series: VOLUME, count: older, data: part(0, older) });
		drain(core);
		expect(counts.momentum).toBe(CHUNK_ROWS);
		expect(counts.decay).toBe(CHUNK_ROWS);
		check(core, 0, { high: values, low: values, close: values });
	});
});

/** Bytes an indicator over the highs of twelve chunks holds with window `value`. */
function held(definition: IndicatorDefinition, value: number): number {
	const core = new EngineCore();
	run(core, { type: 'add', series: MAIN, kind: 'ohlcv' });
	run(core, { type: 'set', series: MAIN, count: COUNT, data: ohlcv(COUNT) });
	drain(core);
	const before = core.byteLength;
	const outputs = [11];
	const inputs = [{ series: MAIN, column: 2 }];
	run(core, { type: 'indicator', id: 10, name: definition.name, params: [value], inputs, outputs });
	drain(core);
	return core.byteLength - before;
}

describe('memory of a long window', () => {
	it('does not grow with a copy of the window per chunk', () => {
		const period = 3 * CHUNK_ROWS;
		for (const definition of [highest, sma]) {
			// The work buffer of two columns and one copy of the window: not eleven of them.
			expect(held(definition, period) - held(definition, 20)).toBeLessThan(3.1 * period * 8);
		}
	});

	it('corrects bars near the end in place, and others from the rows in front of them', () => {
		const period = 2 * CHUNK_ROWS;
		const core = new EngineCore();
		const data = ohlcv(COUNT);
		run(core, { type: 'add', series: MAIN, kind: 'ohlcv' });
		run(core, { type: 'set', series: MAIN, count: COUNT, data: data.slice() });
		const inputs = [{ series: MAIN, column: 2 }];
		run(core, { type: 'indicator', id: 10, name: 'highest', params: [period], inputs, outputs: [11] });
		drain(core);
		const high = Array.from(data.subarray(2 * COUNT, 3 * COUNT));
		for (const at of [COUNT - 5, 5 * CHUNK_ROWS + 7]) {
			high[at] = 1e6 - at;
			const event: EngineEvent = run(core, ticks([MAIN, at * MIN, 1, high[at]!, 1, 1, 1]));
			expect(event.computing).toBeUndefined();
			const { window } = run(core, { type: 'window', level: 0, start: 0, count: COUNT, capacity: COUNT });
			const got = window!.series.find(entry => entry.series === 11)!.data;
			const want = computeIndicator(highest, new Float64Array([period]), [high])[0]!;
			expect(want.findIndex((value, i) => !Object.is(value, got[i]))).toBe(-1);
		}
	});

	it('corrects a bar of the last chunk although the rows in front of it were let go', () => {
		const core = new EngineCore();
		const count = COUNT + 2;
		const values = Array.from({ length: count }, (_, i) => Math.sin(i / 100));
		const times = values.map((_, i) => i * MIN);
		run(core, { type: 'add', series: MAIN, kind: 'line', fetchable: true });
		run(core, { type: 'set', series: MAIN, count, data: line(times, values) });
		// One window shorter and one longer than what is kept of every chunk.
		for (const [id, period] of [
			[10, 200],
			[20, 5000],
		] as const) {
			const inputs = [{ series: MAIN, column: 1 }];
			run(core, { type: 'indicator', id, name: 'sma', params: [period], inputs, outputs: [id + 1] });
		}
		drain(core);
		run(core, { type: 'limit', bytes: 1 });
		drain(core);
		expect(core.memory.evictable).toBe(0);
		const event = run(core, ticks([MAIN, times[count - 2]!, 3]));
		expect(event.fetch).toBeUndefined();
		expect(event.computing).toBeUndefined();
		expect(event.waiting).toBeUndefined();
	});
});
