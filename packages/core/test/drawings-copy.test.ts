import type { DrawingApi, DrawingInput, DrawingsApi, DrawingType } from '@lumen-ticks/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DRAWING_TYPES, POINT_COUNTS } from '../src/drawings/types';
import { MINUTE, TestChart, candles } from './drawing-helpers';

const POINTS = [
	{ time: 920 * MINUTE, price: 96 },
	{ time: 950 * MINUTE, price: 102 },
	{ time: 935 * MINUTE, price: 94 },
];

const input = (type: DrawingType): DrawingInput => ({ type, points: POINTS.slice(0, POINT_COUNTS[type]) });

describe('copies of drawings', () => {
	let t: TestChart;
	let drawings: DrawingsApi;

	beforeEach(async () => {
		t = new TestChart();
		t.chart.addSeries('candlestick').setData(candles(1000));
		t.chart.timeScale().setVisibleLogicalRange({ from: 900, to: 999 });
		drawings = t.chart.drawings();
		await t.settle();
	});

	afterEach(() => t.destroy());

	/** Where the points of a drawing are, in CSS pixels. */
	const places = (drawing: DrawingApi, chart = t.chart): [number, number][] =>
		drawing.points().map(({ time, price }) => {
			return [chart.timeScale().timeToCoordinate(time)!, chart.priceScale().priceToCoordinate(price)!];
		});

	const press = (key: string, chart = t): void => {
		chart.chart
			.element()
			.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }));
	};

	it.each(DRAWING_TYPES)('duplicates a drawing beside the original: %s', type => {
		const original = drawings.add({ ...input(type), options: { color: '#ff0000', locked: true, levels: [0, 1] } });
		const before = original.toJSON();
		const created: DrawingApi[] = [];
		drawings.subscribe('created', drawing => created.push(drawing));
		const copy = drawings.duplicate(original);
		expect(created).toEqual([copy]);
		expect(original.toJSON()).toEqual(before);
		expect(drawings.list()).toEqual([original, copy]);
		const { id, points: _, zIndex, ...rest } = copy.toJSON();
		expect(id).not.toBe(original.id);
		expect(zIndex).toBeGreaterThan(original.zIndex);
		expect(rest).toMatchObject({ type, options: before.options, priceScaleId: 'default' });
		// The whole of it, by the same way: about 20 pixels, a whole number of bars across.
		const from = places(original);
		const by = places(copy).map(([x, y], k) => [x - from[k]![0], y - from[k]![1]] as const);
		const [across, down] = by[0]!;
		expect(Math.abs(Math.abs(across) - 20)).toBeLessThan(4);
		expect(Math.abs(down)).toBeCloseTo(20, 6);
		for (const [x, y] of by) {
			expect(x).toBeCloseTo(across, 6);
			expect(y).toBeCloseTo(down, 6);
		}
		drawings.undo();
		expect(drawings.list()).toEqual([original]);
	});

	it('keeps a copy in view at the edges of the pane', () => {
		const { height } = t.chart.element().getBoundingClientRect();
		const low = t.chart.priceScale().coordinateToPrice(height - 40)!;
		const corner = drawings.add({ type: 'horizontalLine', points: [{ time: 998 * MINUTE, price: low }] });
		const [[x, y]] = places(drawings.duplicate(corner)) as [[number, number]];
		const [[fromX, fromY]] = places(corner) as [[number, number]];
		expect(x).toBeLessThan(fromX);
		expect(y).toBeLessThan(fromY);
	});

	it('duplicates by id, and refuses a drawing the chart does not have', () => {
		const original = drawings.add({ ...input('trendLine'), id: 'a' });
		expect(drawings.duplicate('a').type).toBe('trendLine');
		original.remove();
		expect(() => drawings.duplicate(original)).toThrow('there is no drawing with id "a" to duplicate');
		expect(() => drawings.duplicate('b')).toThrow('there is no drawing with id "b" to duplicate');
	});

	it('duplicates a drawing on a chart that has shown nothing yet', () => {
		const other = new TestChart();
		const original = other.chart.drawings().add(input('trendLine'));
		expect(other.chart.drawings().duplicate(original).points()).toEqual(original.points());
		other.destroy();
	});

	it('copies the selected drawing with Ctrl+C and pastes it with Ctrl+V, each further away', () => {
		const original = drawings.add(input('trendLine'));
		press('c');
		press('v');
		expect(drawings.list()).toEqual([original]);
		drawings.select(original);
		press('c');
		original.remove();
		press('v');
		press('v');
		const pasted = drawings.list();
		expect(pasted.length).toBe(2);
		expect(drawings.selected()).toBe(pasted[1]);
		const [[first], [second]] = pasted.map(drawing => places(drawing)) as [[number, number][], [number, number][]];
		expect(Math.abs(second![1] - first![1])).toBeCloseTo(20, 6);
		drawings.undo();
		drawings.undo();
		expect(drawings.list()).toEqual([]);
		// Not in the middle of drawing something else.
		drawings.startTool('rectangle');
		press('v');
		expect(drawings.list()).toEqual([]);
	});
});
