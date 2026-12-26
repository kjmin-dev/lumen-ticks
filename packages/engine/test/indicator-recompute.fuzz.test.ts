import { resolve as resolvePath } from 'node:path';
import {
	BUILTIN_INDICATORS,
	CHUNK_ROWS,
	type Command,
	EngineCore,
	type EngineEvent,
	type FetchRequest,
	type IndicatorDefinition,
	type IndicatorInputRef,
	type SeriesKind,
	SOURCE_COLUMNS,
	computeIndicator,
	levelCount,
	levelShift,
	resolveParams,
	unpackPatches,
} from '@lumen-ticks/engine';
import { describe, expect, it } from 'vitest';
import KERNELS from './fixtures/kernels';
import { random, run } from './helpers';
import { fuzzSeeds, seedTimeout } from './scope';

// Several series, indicators over them and over each other, and every operation that lets a
// recomputation stop early or keep values: ticks, corrections near and far, bars removed at either
// end and in the middle, history prepended to any series, background work cut off anywhere. Whatever
// the engine kept has to be, bit for bit, what a computation over the data from scratch gives.

const MIN = 60_000;
const START = 1_000_000 * MIN;
const DEFINITIONS: readonly IndicatorDefinition[] = [...BUILTIN_INDICATORS, ...KERNELS];
const same = (a: number, b: number): boolean => Object.is(a, b) || (a !== a && b !== b);

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

interface Series {
	readonly id: number;
	readonly kind: SeriesKind;
	readonly fetchable: boolean;
	/** Bars, each with its time first. */
	rows: number[][];
}

interface Added {
	readonly id: number;
	readonly definition: IndicatorDefinition;
	params: Float64Array;
	readonly inputs: IndicatorInputRef[];
	readonly outputs: number[];
}

/** What the engine should show of a series: its columns on the main timeline. */
interface Shown {
	readonly kind: SeriesKind;
	readonly columns: ArrayLike<number>[];
}

/** Rows or buckets of a level a client holds, kept current with patches alone. */
interface Held {
	readonly start: number;
	readonly columns: number[][];
}

interface Scope {
	/** Histories of several chunks, instead of a few hundred bars. */
	readonly large: boolean;
	/** Series with a datafeed under a memory limit that changes. */
	readonly limited: boolean;
	readonly steps: number;
}

function pack(rows: number[][], kind: SeriesKind): Float64Array {
	const columns = kind === 'line' ? 2 : 6;
	const data = new Float64Array(rows.length * columns);
	rows.forEach((row, i) => {
		for (let c = 0; c < columns; c++) {
			data[c * rows.length + i] = row[c]!;
		}
	});
	return data;
}

/** Columns of a series on the main timeline: bars that share a main bar are merged. */
function aligned(series: Series, main: Series): number[][] {
	const columns = series.kind === 'line' ? 1 : 5;
	const count = main.rows.length;
	const out = Array.from({ length: columns }, () => Array.from({ length: count }, () => NaN));
	let k = 0;
	for (const row of series.rows) {
		if (row[0]! < main.rows[0]![0]!) {
			continue;
		}
		while (k + 1 < count && main.rows[k + 1]![0]! <= row[0]!) {
			k++;
		}
		for (let c = 0; c < columns; c++) {
			const value = row[c + 1]!;
			const before = out[c]![k]!;
			if (value !== value) {
				continue;
			}
			// First open, highest high, lowest low, last close (or value), summed volume.
			if (before !== before || columns === 1 || c === 3) {
				out[c]![k] = value;
			} else if (c === 1) {
				out[c]![k] = Math.max(before, value);
			} else if (c === 2) {
				out[c]![k] = Math.min(before, value);
			} else if (c === 4) {
				out[c]![k] = before + value;
			}
		}
	}
	return out;
}

/** The means of the prices of bars that input columns 6, 7 and 8 stand for: hl2, hlc3 and ohlc4. */
function meanPrices({ columns }: Shown, column: number): number[] {
	const [open, high, low, close] = columns as [number[], number[], number[], number[]];
	return high.map((value, i) => {
		const range = value + low[i]!;
		return column === 6 ? range / 2 : column === 7 ? (range + close[i]!) / 3 : (open[i]! + range + close[i]!) / 4;
	});
}

/** A bucket over rows `[from, to)`: first, highest, lowest and last value, and for bars the largest volume. */
function bucket(shown: Shown, from: number, to: number): number[] {
	const sources = shown.kind === 'line' ? [0, 0, 0, 0] : [0, 1, 2, 3, 4];
	return sources.map((column, c) => {
		const members: number[] = [];
		for (let i = from; i < to; i++) {
			const value = shown.columns[column]![i]!;
			if (value === value) {
				members.push(value);
			}
		}
		if (members.length === 0) {
			return NaN;
		}
		if (c === 0 || c === 3) {
			return members[c === 0 ? 0 : members.length - 1]!;
		}
		return c === 2 ? Math.min(...members) : Math.max(...members);
	});
}

async function runOne(seed: number, scope: Scope): Promise<string | null> {
	const r = random(seed);
	const int = (n: number): number => Math.floor(r() * n);
	const core = new EngineCore();
	const loaded = new Promise<void>(resolve => {
		core.onwake = resolve;
	});
	run(core, { type: 'plugin', url: resolvePath('packages/engine/test/fixtures/kernels.ts') });
	await loaded;
	expect(core.takeNotice()?.plugins?.[0]?.indicators?.length).toBe(KERNELS.length);

	const series: Series[] = [];
	const added: Added[] = [];
	const log: string[] = [];
	let nextId = 1;
	let first = 0;
	/** What a client holds since the last check, by series and level; null once it would ask again. */
	let held: Map<string, Held> | null = null;
	let epoch = 0;
	const mainSeries = (): Series | null => series.find(entry => entry.rows.length > 0) ?? null;

	/** Follows an event as a client does. */
	const follow = (event: EngineEvent): void => {
		if (event.stale || event.epoch !== epoch) {
			epoch = event.epoch;
			held = null;
		}
		if (held === null) {
			return;
		}
		for (const patch of unpackPatches(event.packedPatches).concat(event.patches ?? [])) {
			const block = held.get(`${patch.series}/${patch.level}`);
			if (block === undefined) {
				continue;
			}
			block.columns.forEach((column, c) => {
				// Rows in front of the block are ones prepended since.
				for (let i = Math.max(0, block.start - patch.start); i < patch.count; i++) {
					column[patch.start + i - block.start] = patch.data[c * patch.count + i]!;
				}
			});
		}
	};
	/** Runs a command and answers what it asks a datafeed for, up to the window it may wait for. */
	const execute = (body: DistributiveOmit<Command, 'seq'>): EngineEvent => {
		let window: EngineEvent | null = null;
		const event = run(core, body);
		const queue: EngineEvent[] = [event];
		for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
			follow(next);
			if (next.window !== undefined) {
				window = next;
			}
			queue.push(...answers(next.fetch));
		}
		return window ?? event;
	};
	const answers = (requests: FetchRequest[] = []): EngineEvent[] =>
		requests.map(request => {
			const source = series.find(entry => entry.id === request.series)!;
			const rows = source.rows.filter(row => row[0]! >= request.from && row[0]! <= request.to);
			return run(core, { type: 'rows', request: request.id, count: rows.length, data: pack(rows, source.kind) });
		});
	const background = (slices: number): void => {
		for (let i = 0; i < slices; i++) {
			const more = core.backgroundStep();
			const notice = core.takeNotice();
			const queue = notice === null ? [] : [notice];
			for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
				follow(next);
				queue.push(...answers(next.fetch));
			}
			if (!more && notice === null && !core.busy) {
				return;
			}
		}
	};

	const bar = (kind: SeriesKind, time: number): number[] => {
		const values = kind === 'line' ? 1 : 5;
		if (r() < 0.04) {
			return [time, ...Array.from({ length: values }, () => NaN)];
		}
		const open = (r() - 0.5) * 100;
		const high = open + r() * 5;
		const low = open - r() * 5;
		return kind === 'line' ? [time, open] : [time, open, high, low, (high + low) / 2, int(4) * int(20)];
	};
	const bars = (kind: SeriesKind, count: number, from: number): number[][] => {
		let time = from;
		return Array.from({ length: count }, () => {
			const row = bar(kind, time);
			// Now and then a gap, and a time no other series has.
			time += r() < 0.8 ? MIN : MIN * (1 + int(5)) + (r() < 0.3 ? 7 : 0);
			return row;
		});
	};
	const addSeries = (): void => {
		const entry: Series = {
			id: nextId++,
			kind: r() < 0.5 ? 'line' : 'ohlcv',
			fetchable: scope.limited && r() < 0.8,
			rows: [],
		};
		execute({ type: 'add', series: entry.id, kind: entry.kind, fetchable: entry.fetchable });
		series.push(entry);
	};
	const params = (definition: IndicatorDefinition, most: number): Float64Array => {
		const values: Record<string, number> = {};
		for (const param of definition.params) {
			if (param.integer === true) {
				values[param.name] = 1 + int(most);
			}
		}
		return resolveParams(definition.params, values);
	};
	const send = ({ id, definition, params: values, inputs, outputs }: Added): void => {
		execute({ type: 'indicator', id, name: definition.name, params: Array.from(values), inputs, outputs });
	};
	const addIndicator = (): void => {
		const definition = DEFINITIONS[int(DEFINITIONS.length)]!;
		const source = series[int(series.length)]!;
		const chain = added.length > 0 && r() < 0.5 ? added[int(added.length)]! : null;
		const inputs = definition.inputs.map(name => {
			const column = SOURCE_COLUMNS[name]!;
			if (chain !== null && column !== 0) {
				return { series: chain.outputs[int(chain.outputs.length)]!, column: 0 };
			}
			if (source.kind === 'line') {
				return { series: source.id, column: Math.min(column, 1) };
			}
			// Now and then a mean of the prices instead of one of them.
			return { series: source.id, column: column > 0 && column < 5 && r() < 0.2 ? 6 + int(3) : column };
		});
		const id = nextId++;
		const outputs = definition.outputs.map(() => nextId++);
		// Some windows longer than what is kept of every chunk.
		const entry = { id, definition, params: params(definition, r() < 0.15 ? 3000 : 20), inputs, outputs };
		added.push(entry);
		log.push(`${definition.name}(${entry.params.join()}) of ${chain?.definition.name ?? source.id}`);
		send(entry);
	};

	const shown = (main: Series): Map<number, Shown> => {
		const map = new Map<number, Shown>();
		for (const entry of series) {
			map.set(entry.id, { kind: entry.kind, columns: aligned(entry, main) });
		}
		const missing = Array.from({ length: main.rows.length }, () => NaN);
		const times = main.rows.map(row => row[0]!);
		for (const { definition, params: values, inputs, outputs } of added) {
			const columns = inputs.map(input => {
				const source = map.get(input.series);
				if (source === undefined) {
					return missing;
				}
				const derived = added.some(entry => entry.outputs.includes(input.series));
				if (derived || input.column === 0) {
					return derived ? source.columns[0]! : times;
				}
				return input.column > 5 ? meanPrices(source, input.column) : (source.columns[input.column - 1] ?? missing);
			});
			computeIndicator(definition, values, columns, first).forEach((column, o) => {
				map.set(outputs[o]!, { kind: 'line', columns: [column] });
			});
		}
		return map;
	};
	const check = (): string | null => {
		const main = mainSeries();
		if (main === null) {
			return null;
		}
		const count = main.rows.length;
		const extent = execute({ type: 'window', level: 1, start: 0, count: 0, capacity: 0 });
		first = extent.first;
		if (extent.end - first !== count) {
			return `${extent.end - first} bars instead of ${count}`;
		}
		const expected = shown(main);
		const next = new Map<string, Held>();
		for (let level = 0; level <= levelCount(count); level++) {
			const shift = levelShift(level);
			const start = first >> shift;
			const items = ((extent.end - 1) >> shift) + 1 - start;
			const { window } = execute({ type: 'window', level, start, count: items, capacity: items });
			if (window?.count !== items) {
				return `level ${level}: ${window?.count} items instead of ${items}`;
			}
			for (const [id, entry] of expected) {
				const { data } = window.series.find(blockOf => blockOf.series === id)!;
				const patched = held?.get(`${id}/${level}`);
				const columns = Array.from({ length: data.length / items }, (_, c) =>
					Array.from(data.subarray(c * items, (c + 1) * items)),
				);
				next.set(`${id}/${level}`, { start, columns });
				for (let i = 0; i < items; i++) {
					const from = Math.max((start + i) << shift, first) - first;
					const to = Math.min((start + i + 1) << shift, extent.end) - first;
					const want = level === 0 ? entry.columns.map(column => column[i]!) : bucket(entry, from, to);
					const at = patched === undefined ? -1 : start + i - patched.start;
					for (let c = 0; c < want.length; c++) {
						const name = added.find(({ outputs }) => outputs.includes(id))?.definition.name ?? 'series';
						const where = `${name} ${id} column ${c}, level ${level} item ${start + i} of [${first}, ${extent.end})`;
						if (!same(columns[c]![i]!, want[c]!)) {
							return `${where}: ${columns[c]![i]} instead of ${want[c]}`;
						}
						// A new bar has no value until a patch brings one.
						const kept = at < 0 ? want[c]! : (patched!.columns[c]![at] ?? NaN);
						if (!same(kept, want[c]!)) {
							return `${where}, held by patches: ${kept} instead of ${want[c]}`;
						}
					}
				}
			}
		}
		held = next;
		return core.memory.waiting === 0 ? null : 'operations still wait';
	};

	addSeries();
	addSeries();
	for (let step = 0; step < scope.steps; step++) {
		const op = r();
		const target = series.length === 0 ? null : series[int(series.length)]!;
		if (target === null || (op < 0.03 && series.length < 4)) {
			addSeries();
		} else if (op < 0.04) {
			log.push(`remove ${target.id}`);
			series.splice(series.indexOf(target), 1);
			execute({ type: 'remove', series: target.id });
		} else if (op < 0.12 || target.rows.length === 0) {
			const count = scope.large ? (r() < 0.7 ? CHUNK_ROWS * 2 : 0) + int(CHUNK_ROWS * 4) : int(600);
			target.rows = bars(target.kind, count, START + int(500) * MIN);
			log.push(`set ${target.id} ${count}`);
			execute({ type: 'set', series: target.id, count, data: pack(target.rows, target.kind) });
		} else if (op < 0.24) {
			const count = 1 + int(scope.large && r() < 0.4 ? CHUNK_ROWS * 1.5 : 300);
			const rows = bars(target.kind, count, 0);
			const shift = target.rows[0]![0]! - rows[count - 1]![0]! - MIN * (1 + int(3));
			for (const row of rows) {
				row[0]! += shift;
			}
			target.rows = [...rows, ...target.rows];
			log.push(`prepend ${target.id} ${count}`);
			execute({ type: 'prepend', series: target.id, count, data: pack(rows, target.kind) });
		} else if (op < 0.36) {
			const count = target.rows.length;
			const end = r();
			const from = end < 0.45 ? 0 : int(count);
			const to = end > 0.55 ? count - 1 : Math.min(count - 1, from + int(r() < 0.7 ? 20 : count));
			const range = { from: target.rows[from]![0]!, to: target.rows[to]![0]! };
			log.push(`delete ${target.id} [${from}, ${to}] of ${count}`);
			target.rows = target.rows.filter(row => row[0]! < range.from || row[0]! > range.to);
			execute({ type: 'delete', series: target.id, ...range });
		} else if (op < 0.65) {
			// A batch of new bars, updates of the last one, and corrections: recent ones, or anywhere.
			const count = 1 + int(r() < 0.5 ? 1 : 6);
			const data = new Float64Array(count * 7).fill(NaN);
			for (let k = 0; k < count; k++) {
				const { id, kind, rows } = r() < 0.7 ? target : series[int(series.length)]!;
				const last = rows.length - 1;
				const pick = r();
				let time = START + int(900) * MIN;
				if (last >= 0) {
					const at = pick < 0.6 ? last : pick < 0.8 ? Math.max(0, last - int(40)) : int(rows.length);
					time = rows[at]![0]! + (pick < 0.3 ? MIN * (1 + int(3)) : 0);
				}
				const row = bar(kind, time);
				const at = last < 0 || time > rows[last]![0]! ? last + 1 : rows.findIndex(entry => entry[0] === time);
				rows[at] = row;
				data[k * 7] = id;
				data.set(row, k * 7 + 1);
				log.push(`tick ${id} ${at} of ${rows.length}`);
			}
			execute({ type: 'ticks', count, data });
		} else if (op < 0.72) {
			if (added.length < 6) {
				addIndicator();
			}
		} else if (op < 0.76) {
			const entry = added[int(added.length)];
			if (entry !== undefined && r() < 0.6) {
				entry.params = params(entry.definition, 30);
				log.push(`${entry.definition.name} now ${entry.params.join()}`);
				send(entry);
			} else if (entry !== undefined) {
				added.splice(added.indexOf(entry), 1);
				log.push(`remove ${entry.definition.name}`);
				execute({ type: 'removeIndicator', id: entry.id });
			}
		} else if (op < 0.8) {
			if (scope.limited) {
				run(core, { type: 'limit', bytes: r() < 0.3 ? Infinity : core.byteLength * (0.3 + r() * 0.7) });
			}
		} else {
			// Some of the background work, sometimes all of it.
			background(r() < 0.6 ? 1 + int(4) : 100_000);
		}
		if (step % 12 === 11 || step === scope.steps - 1) {
			background(100_000);
			const problem = check();
			if (problem !== null) {
				return `seed ${seed} step ${step}: ${problem}\n  after ${log.slice(-15).join('; ')}`;
			}
		}
	}
	return null;
}

const span = (count: number): number[] => Array.from({ length: count }, (_, i) => i + 1);

describe('indicators recomputed only as far as a change reaches', () => {
	const cases: [string, Scope, number[]][] = [
		['a few hundred bars', { large: false, limited: false, steps: 120 }, fuzzSeeds(span(12), 400)],
		['several chunks', { large: true, limited: false, steps: 48 }, fuzzSeeds(span(5), 80)],
		['several chunks under a memory limit', { large: true, limited: true, steps: 48 }, fuzzSeeds(span(5), 80)],
	];
	for (const [name, scope, seeds] of cases) {
		it(
			`equal a computation from scratch, bit for bit: ${name}`,
			async () => {
				for (const seed of seeds) {
					// oxlint-disable-next-line no-await-in-loop
					expect(await runOne(seed, scope)).toBeNull();
				}
			},
			seedTimeout(seeds, 10_000),
		);
	}
});
