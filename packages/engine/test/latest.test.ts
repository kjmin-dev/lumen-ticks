import { EngineCore } from '@lumen-ticks/engine';
import { describe, expect, it } from 'vitest';
import { line, ohlcv, run, ticks } from './helpers';

const MINUTE = 60_000;

/** The latest values of an event by series: open and close. */
function latest(event: { latest?: Float64Array }): Record<number, [number, number]> {
	const result: Record<number, [number, number]> = {};
	const values = event.latest!;
	for (let i = 0; i < values.length; i += 3) {
		result[values[i]!] = [values[i + 1]!, values[i + 2]!];
	}
	return result;
}

describe('latest values of an event', () => {
	it('come with every change that makes the client ask for its window again, and with no tick', () => {
		const core = new EngineCore();
		run(core, { type: 'add', series: 1, kind: 'ohlcv' });
		run(core, { type: 'add', series: 2, kind: 'line' });
		const set = run(core, { type: 'set', series: 1, count: 100, data: ohlcv(100) });
		expect(latest(set)).toEqual({ 1: [199, 200], 2: [NaN, NaN] });

		// A line that ends before the bars do, with a gap at its end, shows the last value it has.
		const second = run(core, {
			type: 'set',
			series: 2,
			count: 3,
			data: line([10 * MINUTE, 11 * MINUTE, 12 * MINUTE], [7, 8, NaN]),
		});
		expect(latest(second)).toEqual({ 1: [199, 200], 2: [8, 8] });

		const tick = run(core, ticks([1, 99 * MINUTE, 5, 9, 4, 6, 1]));
		expect(tick.stale).toBe(false);
		expect(tick.latest).toBeUndefined();

		const removed = run(core, { type: 'delete', series: 1, from: 99 * MINUTE, to: 99 * MINUTE });
		expect(latest(removed)).toMatchObject({ 1: [198, 199] });
	});

	it('hold the outputs of an indicator once it is computed', () => {
		const core = new EngineCore();
		run(core, { type: 'add', series: 1, kind: 'ohlcv' });
		run(core, { type: 'set', series: 1, count: 100, data: ohlcv(100) });
		run(core, {
			type: 'indicator',
			id: 5,
			name: 'sma',
			params: [3],
			inputs: [{ series: 1, column: 4 }],
			outputs: [6],
		});
		while (core.backgroundStep()) {
			// Until every indicator is computed.
		}
		const event = core.takeNotice();
		expect(event?.stale).toBe(true);
		expect(latest(event!)).toMatchObject({ 6: [199, 199] });
	});
});
