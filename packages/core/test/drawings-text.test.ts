import type { DrawingApi, DrawingOptions, DrawingTextBox, DrawingType, DrawingsApi } from '@lumen-ticks/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POINT_COUNTS } from '../src/drawings/types';
import { type Call, MINUTE, TestChart, candles } from './drawing-helpers';

const POINTS = [
	{ time: 920 * MINUTE, price: 96 },
	{ time: 950 * MINUTE, price: 102 },
	{ time: 935 * MINUTE, price: 94 },
];

describe('editing the text of a drawing in place', () => {
	let t: TestChart;
	let drawings: DrawingsApi;
	let opened: string[];

	beforeEach(async () => {
		t = new TestChart();
		t.chart.addSeries('candlestick').setData(candles(1000));
		t.chart.timeScale().setVisibleLogicalRange({ from: 900, to: 999 });
		drawings = t.chart.drawings();
		opened = [];
		drawings.subscribe('doubleClicked', drawing => opened.push(drawing.id));
		await t.settle();
	});

	afterEach(() => t.destroy());

	const add = (type: DrawingType, options: Partial<DrawingOptions> = {}): DrawingApi =>
		drawings.add({ type, id: type, points: POINTS.slice(0, POINT_COUNTS[type]), options });

	const at = (bar: number, price: number): [number, number] => [
		(t.chart as unknown as { scale: { indexToX(index: number): number } }).scale.indexToX(bar),
		t.chart.priceScale().priceToCoordinate(price)!,
	];

	const drawn = (): Call[] => [...t.drawingsLayer, ...t.overlay].filter(call => call.name === 'fillText');

	/** What a browser sends for a double click. */
	function doubleClick([x, y]: [number, number], pointerType = 'mouse'): void {
		t.click(x, y, { pointerType });
		t.click(x, y, { pointerType });
		t.chart.element().dispatchEvent(new MouseEvent('dblclick', { clientX: x, clientY: y, bubbles: true }));
		t.runFrames();
	}

	describe('doubleClicked', () => {
		it('comes for a drawing, locked or not, and for nothing else', async () => {
			const line = add('trendLine');
			await t.settle();
			doubleClick(at(935, 99));
			expect(opened).toEqual(['trendLine']);
			line.applyOptions({ locked: true });
			doubleClick(at(935, 99), 'touch');
			expect(opened).toEqual(['trendLine', 'trendLine']);
			doubleClick(at(935, 92));
			expect(opened.length).toBe(2);
		});

		it('comes when all of it arrives before a frame', async () => {
			add('trendLine');
			await t.settle();
			const [x, y] = at(935, 99);
			for (const type of ['pointerdown', 'pointerup', 'pointerdown', 'pointerup']) {
				t.pointer(type, x, y);
			}
			t.chart.element().dispatchEvent(new MouseEvent('dblclick', { clientX: x, clientY: y, bubbles: true }));
			expect(opened).toEqual([]);
			t.runFrames();
			expect(opened).toEqual(['trendLine']);
		});

		it('does not come for the clicks that place the points of a new drawing', () => {
			drawings.startTool('trendLine');
			doubleClick(at(935, 99));
			expect(drawings.list().length).toBe(1);
			drawings.startTool('horizontalLine');
			doubleClick(at(950, 95));
			expect(drawings.list().length).toBe(2);
			expect(opened).toEqual([]);
		});

		it('does not come when the second press landed on another drawing', async () => {
			add('trendLine');
			add('horizontalLine');
			await t.settle();
			t.click(...at(935, 99));
			t.click(...at(970, 96));
			const [clientX, clientY] = at(970, 96);
			t.chart.element().dispatchEvent(new MouseEvent('dblclick', { clientX, clientY, bubbles: true }));
			t.runFrames();
			expect(opened).toEqual([]);
		});
	});

	describe('textBox', () => {
		it.each<[DrawingType, 'left' | 'right']>([
			['trendLine', 'left'],
			['ray', 'left'],
			['extendedLine', 'left'],
			['horizontalLine', 'right'],
			['verticalLine', 'left'],
			['text', 'left'],
			['priceRange', 'left'],
		])('is where the text is drawn: %s', async (type, align) => {
			t.clearCalls();
			const drawing = add(type, { text: 'Two\nlines here', fontSize: 16 });
			await t.settle();
			const box = drawing.textBox()!;
			expect(box).toMatchObject({ width: 10 * 7, height: 2 * 20, align });
			const [first, last] = ['Two', 'lines here'].map(line => drawn().find(call => call.args[0] === line)!.args);
			const x = align === 'left' ? box.left : box.left + box.width;
			expect([first![1], last![1]]).toEqual([expect.closeTo(x, 0), expect.closeTo(x, 0)]);
			// Drawn from the top of each line, or from its bottom.
			const down = type === 'text' || type === 'verticalLine' ? 0 : 20;
			expect(first![2]).toBeCloseTo(box.top + down, -0.5);
			expect(last![2]).toBeCloseTo(box.top + 20 + down, -0.5);
		});

		it.each<DrawingType>(['trendLine', 'text'])('has the place of one line without text: %s', async type => {
			const drawing = add(type, { text: '', fontSize: 16 });
			await t.settle();
			const empty = drawing.textBox()!;
			expect(empty).toMatchObject({ width: 0, height: 20 });
			drawing.applyOptions({ text: 'Four' });
			await t.settle();
			const box = drawing.textBox() as DrawingTextBox;
			expect(box).toMatchObject({ left: empty.left, width: 28, height: 20 });
			expect(box.top).toBeCloseTo(empty.top, 6);
		});

		it.each<DrawingType>(['rectangle', 'parallelChannel', 'fibRetracement'])(
			'is null for a tool that shows no text: %s',
			async type => {
				const drawing = add(type, { text: 'Text' });
				await t.settle();
				expect(drawing.textBox()).toBeNull();
			},
		);

		it('is null out of view, and counts from the edge of the chart with an axis on the left', async () => {
			const drawing = add('text');
			expect(drawing.textBox()).toBeNull();
			await t.settle();
			drawing.applyOptions({ visible: false });
			await t.settle();
			expect(drawing.textBox()).toBeNull();
			drawing.applyOptions({ visible: true });
			await t.settle();
			const before = drawing.textBox()!.left;
			t.chart.applyOptions({ priceScale: { position: 'left' } });
			await t.settle();
			const { left, top } = drawing.textBox()!;
			expect(left).toBeGreaterThan(before + 20);
			expect(drawings.hitTest(left + 1, top + 1)).toBe(drawing);
			t.chart.timeScale().setVisibleLogicalRange({ from: 100, to: 200 });
			await t.settle();
			expect(drawing.textBox()).toBeNull();
		});
	});
});
