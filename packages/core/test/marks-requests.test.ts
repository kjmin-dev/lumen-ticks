import {
	type HeatmapColumns,
	type MarksChange,
	MarksEngine,
	type MarksOutcome,
	type MarksRequest,
	type MarksUpdate,
} from '@lumen-ticks/engine';
import { describe, expect, it } from 'vitest';
import { blankUpdate, drain, random } from '../../engine/test/marks-helpers';
import { fuzzSeeds, seedTimeout } from '../../engine/test/scope';
import { MarksWindow } from '../src/marks/window';

const ROWS = 3;
/** Device pixels across the view. */
const WIDTH = 100;

/**
 * A window and the engine that fills it, with messages that take their time both ways: a change or
 * a request is run, and an answer or a patch taken, when the test says so, each in its order.
 */
class Link {
	public readonly window = new MarksWindow();
	public readonly engine = new MarksEngine();
	private readonly _commands: ({ change: MarksChange } | { seq: number; request: MarksRequest })[] = [];
	private readonly _updates: MarksUpdate[] = [];
	private _seq = 0;
	private _now = 0;

	public constructor() {
		this.change({ op: 'add', kind: 'heatmap' });
	}

	public change(change: MarksChange): void {
		this._commands.push({ change });
		if (change.op === 'set') {
			this.window.invalidate();
		}
	}

	public plan(from: number, to: number): void {
		const request = this.window.plan(from, to, (to - from) / WIDTH, 0, Infinity, 1, ++this._now);
		if (request !== null) {
			this._commands.push({ seq: ++this._seq, request });
			this.window.sent(this._seq, this._now);
		}
	}

	/** The engine runs its next command. */
	public run(): boolean {
		const command = this._commands.shift();
		if (command === undefined) {
			return false;
		}
		const outcome: MarksOutcome = { rejected: 0 };
		if ('change' in command) {
			drain(this.engine.change(1, command.change, outcome));
		} else {
			this.engine.window(1, command.seq, command.request, outcome);
		}
		this._updates.push(...(outcome.marks ?? []));
		return true;
	}

	/** The window takes the next answer or patch. */
	public take(): boolean {
		const update = this._updates.shift();
		if (update === undefined) {
			return false;
		}
		this.window.apply(update);
		return true;
	}

	/** Everything on its way arrives, and the view asks until it has what it needs. */
	public settle(from: number, to: number): void {
		for (let i = 0; i < 5; i++) {
			this.plan(from, to);
			while (this.run() || this.take()) {
				// Until nothing is on its way.
			}
		}
	}
}

/** The rows held are the engine's: their times and cells. */
function expectRows({ window, engine }: Link): void {
	const update = blankUpdate();
	engine.store(1)!.read(window.level, window.start, window.start + window.count, update);
	expect([...window.time.subarray(0, window.count)]).toEqual([...update.time]);
	expect([...window.values.subarray(0, window.count * ROWS)]).toEqual([...update.values]);
}

describe('a window of marks whose messages take their time', () => {
	const seeds = fuzzSeeds([27, 101, 102, 103, 104, 105, 106, 107, 108, 109], 1000);
	it(
		'holds the rows of the engine once everything arrived, however views, changes and answers crossed',
		() => {
			for (const seed of seeds) {
				const next = random(seed);
				const link = new Link();
				let last = 0;
				const columns = (count: number, replace: boolean): HeatmapColumns => {
					const time = new Float64Array(count);
					for (let i = 0; i < count; i++) {
						last += replace && i === 0 ? 0 : 1;
						time[i] = last;
					}
					const values = Float32Array.from({ length: count * ROWS }, () => Math.floor(next() * 1000));
					return { kind: 'heatmap', count, rows: ROWS, priceStart: 0, priceStep: 1, time, values };
				};
				link.change({ op: 'set', data: columns(3000, false) });
				let from = last - 200;
				let to = last;
				for (let step = 0; step < 60; step++) {
					const x = next();
					if (x < 0.25) {
						link.run();
					} else if (x < 0.5) {
						link.take();
					} else if (x < 0.75) {
						link.change({ op: 'append', data: columns(1, next() < 0.6) });
					} else {
						const zoom = next();
						const span = zoom < 0.3 ? (to - from) / 4 : zoom < 0.6 ? Math.min(4000, (to - from) * 4) : to - from;
						to = zoom < 0.8 ? to : last - span * next() * 2;
						from = to - span;
						link.plan(from, to);
					}
				}
				link.settle(from, to);
				expectRows(link);
				link.settle(last - 100, last);
				expectRows(link);
				expect(link.window.time[link.window.count - 1], `seed ${seed}`).toBe(last);
			}
		},
		seedTimeout(seeds, 200),
	);

	it('holds the columns around a view that follows the last one, not all that came since', () => {
		const link = new Link();
		const columns = (first: number, count: number): HeatmapColumns => ({
			kind: 'heatmap',
			count,
			rows: ROWS,
			priceStart: 0,
			priceStep: 1,
			time: Float64Array.from({ length: count }, (_, i) => first + i),
			values: Float32Array.from({ length: count * ROWS }, (_, i) => (first * ROWS + i) % 1009),
		});
		link.change({ op: 'set', data: columns(0, 400) });
		link.settle(300, 400);
		const slack = 65_536 / ROWS;
		let most = 0;
		for (let last = 400; last < 60_000; last += 400) {
			link.change({ op: 'append', data: columns(last, 400) });
			link.settle(last + 300, last + 400);
			most = Math.max(most, link.window.count);
		}
		expectRows(link);
		expect(link.window.level).toBe(0);
		expect(most).toBeLessThan(slack * 1.1);
	});

	it('ends with the data set last, whatever was asked for and answered before', () => {
		for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
			const next = random(seed);
			const link = new Link();
			for (let k = 0; k < 4; k++) {
				link.change({
					op: 'set',
					data: {
						kind: 'heatmap',
						count: 600,
						rows: ROWS,
						priceStart: 0,
						priceStep: 1,
						time: Float64Array.from({ length: 600 }, (_, i) => i),
						values: new Float32Array(600 * ROWS).fill(k),
					},
				});
				link.plan(300, 400);
				for (let i = 0; i < 4; i++) {
					void (next() < 0.5 ? link.run() : link.take());
				}
				link.plan(100 * next(), 100 + 100 * next());
			}
			link.settle(50, 150);
			expectRows(link);
			expect(link.window.values[0], `seed ${seed}`).toBe(3);
		}
	});
});
