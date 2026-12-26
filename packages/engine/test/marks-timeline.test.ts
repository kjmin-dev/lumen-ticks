import { EngineCore, type ScatterRows } from '@lumen-ticks/engine';
import { describe, expect, it } from 'vitest';
import { heat, rows } from './marks-helpers';
import { run } from './helpers';

const MIN = 60_000;
const LINE = 1;
const MARKS = 2;

/** The times of the main timeline's bars. */
function timeline(core: EngineCore): number[] {
	const window = run(core, { type: 'window', level: 0, start: -(1 << 20), count: 1 << 21, capacity: 1 << 21 }).window!;
	return [...window.time.subarray(0, window.count)];
}

function minutes(...list: number[]): number[] {
	return list.map(m => m * MIN);
}

function points(times: number[]): ScatterRows {
	return rows(
		times,
		times.map(() => 100),
	);
}

describe('a timeline made from marks', () => {
	it('has a bar for each minute that holds points, following appends, prepends and removals', () => {
		const core = new EngineCore();
		run(core, { type: 'add', series: LINE, kind: 'line' });
		run(core, {
			type: 'marks',
			series: MARKS,
			change: { op: 'add', kind: 'scatter', timeline: { series: LINE, interval: MIN } },
		});
		run(core, {
			type: 'marks',
			series: MARKS,
			change: { op: 'set', data: points([10, 20, 2 * MIN + 5, 2 * MIN + 50, 5 * MIN, 9 * MIN + 1]) },
		});
		expect(timeline(core)).toEqual(minutes(0, 2, 5, 9));
		// Into the last bar, then into new minutes: ticks of the line.
		const event = run(core, {
			type: 'marks',
			series: MARKS,
			change: { op: 'append', data: points([9 * MIN + 30, 11 * MIN, 12 * MIN + 59_999]) },
		});
		expect(event.patches ?? event.packedPatches).toBeDefined();
		expect(timeline(core)).toEqual(minutes(0, 2, 5, 9, 11, 12));
		run(core, { type: 'marks', series: MARKS, change: { op: 'prepend', data: points([-3 * MIN + 7, -MIN, 0]) } });
		expect(timeline(core)).toEqual(minutes(-3, -1, 0, 2, 5, 9, 11, 12));
		// Minutes 2 and 5 lose every point; minute 9 keeps the one after the range.
		run(core, { type: 'marks', series: MARKS, change: { op: 'delete', from: MIN + 1, to: 9 * MIN + 10 } });
		expect(timeline(core)).toEqual(minutes(-3, -1, 0, 9, 11, 12));
		// Minute 0 keeps the points before the range.
		run(core, { type: 'marks', series: MARKS, change: { op: 'delete', from: 15, to: 9 * MIN + 40 } });
		expect(timeline(core)).toEqual(minutes(-3, -1, 0, 11, 12));
		run(core, { type: 'marks', series: MARKS, change: { op: 'set', data: points([4 * MIN]) } });
		expect(timeline(core)).toEqual(minutes(4));
	});

	it('has a bar for each heatmap column', () => {
		const core = new EngineCore();
		run(core, { type: 'add', series: LINE, kind: 'line' });
		run(core, {
			type: 'marks',
			series: MARKS,
			change: { op: 'add', kind: 'heatmap', timeline: { series: LINE, interval: 0 } },
		});
		run(core, { type: 'marks', series: MARKS, change: { op: 'set', data: heat(5, 3) } });
		expect(timeline(core)).toEqual(minutes(0, 1, 2, 3, 4));
		run(core, { type: 'marks', series: MARKS, change: { op: 'append', data: heat(2, 3, undefined, 0, 4) } });
		expect(timeline(core)).toEqual(minutes(0, 1, 2, 3, 4, 5));
		run(core, { type: 'marks', series: MARKS, change: { op: 'delete', from: MIN, to: 2 * MIN } });
		expect(timeline(core)).toEqual(minutes(0, 3, 4, 5));
	});

	it('keeps the bars of marks let go when a series joins, leaves or changes a shared timeline', () => {
		// A trade every six seconds, but none in every seventh minute: cells of the coarse levels hold
		// several minutes each. One engine lets go of what it can, the other keeps everything.
		const list: number[] = [];
		for (let i = 0; i < 350_000; i++) {
			if (Math.floor(i / 10) % 7 !== 3) {
				list.push(i * 6000);
			}
		}
		const [limited, full] = [new EngineCore(), new EngineCore()];
		const both = (body: Parameters<typeof run>[1]): void => {
			for (const core of [limited, full]) {
				run(core, structuredClone(body));
				while (core.backgroundStep()) {
					// Until the chunks beyond the limit are let go.
				}
			}
		};
		const expectSame = (step: string): void => {
			const held = timeline(limited);
			expect(held.length, `bars once ${step}`).toBe(timeline(full).length);
			expect(held, `bars once ${step}`).toEqual(timeline(full));
		};
		const add = (series: number, interval = MIN): void => {
			const link = { series: LINE, interval };
			both({ type: 'marks', series, change: { op: 'add', kind: 'scatter', fetchable: true, timeline: link } });
		};
		run(limited, { type: 'limit', bytes: 1 });
		both({ type: 'add', series: LINE, kind: 'line' });
		add(MARKS);
		both({ type: 'marks', series: MARKS, change: { op: 'set', data: points(list) } });
		// The chunks between the first and the last one, 65,536 trades of 20 bytes each.
		expect(limited.memory.bytes).toBeLessThan(full.memory.bytes - 2 * 65_536 * 20);
		expectSame('one series is set');
		// Another joins, in a minute without trades and in minutes with some.
		add(MARKS + 1);
		both({ type: 'marks', series: MARKS + 1, change: { op: 'set', data: points(minutes(3, 5, 9000)) } });
		expectSame('another joins');
		// Its marks go: the minutes the first one has trades in, let go or not, keep their bars.
		both({ type: 'marks', series: MARKS + 1, change: { op: 'delete', from: 2 * MIN, to: 9500 * MIN } });
		expectSame('its marks are removed');
		both({ type: 'marks', series: MARKS + 1, change: { op: 'append', data: points(minutes(9001, 99_999)) } });
		add(MARKS + 2, 15 * MIN);
		both({ type: 'marks', series: MARKS + 2, change: { op: 'set', data: points(minutes(1, 40_000)) } });
		expectSame('one of another interval joins');
		both({ type: 'marks', series: MARKS + 2, change: { op: 'remove' } });
		both({ type: 'marks', series: MARKS + 1, change: { op: 'remove' } });
		expectSame('both have left');
		// Trades moved into a minute without any, among the trades held at the end.
		const empty = Math.floor(list.at(-1)! / MIN / 7) * 7 - 4;
		const [from, to] = [(empty - 1) * MIN, empty * MIN + 7];
		both({ type: 'marks', series: MARKS, change: { op: 'correct', data: points([from, to]), from, to } });
		expect(timeline(full)).toContain(empty * MIN);
		expectSame('a trade is corrected into an empty minute');
	});
});
