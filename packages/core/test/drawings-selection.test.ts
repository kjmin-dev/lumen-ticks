import type { DrawingApi, DrawingInput, DrawingOptions, DrawingsApi } from '@lumen-ticks/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MINUTE, TestChart, candles } from './drawing-helpers';

interface Place {
	x: number;
	y: number;
}

const HANDLE = 'arc';

const line = (id: string, from: number, price: number, options: Partial<DrawingOptions> = {}): DrawingInput => ({
	type: 'trendLine',
	id,
	points: [
		{ time: from * MINUTE, price },
		{ time: (from + 20) * MINUTE, price },
	],
	options,
});

const bars = (drawing: DrawingApi): number => drawing.points()[0]!.time / MINUTE;

function press(t: TestChart, key: string): void {
	t.chart.element().dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }));
}

describe('several selected drawings', () => {
	let t: TestChart;
	let drawings: DrawingsApi;
	let a: DrawingApi;
	let b: DrawingApi;
	let c: DrawingApi;

	beforeEach(async () => {
		t = new TestChart();
		t.chart.addSeries('candlestick').setData(candles(1000));
		t.chart.timeScale().setVisibleLogicalRange({ from: 900, to: 999 });
		drawings = t.chart.drawings();
		await t.settle();
		a = drawings.add(line('a', 910, 96));
		b = drawings.add(line('b', 940, 100));
		c = drawings.add(line('c', 970, 104));
		await t.settle();
	});

	afterEach(() => t.destroy());

	const at = (bar: number, price: number): Place => ({
		x: (t.chart as unknown as { scale: { indexToX(index: number): number } }).scale.indexToX(bar),
		y: t.chart.priceScale().priceToCoordinate(price)!,
	});

	/** The middle of a drawing of `line`, away from its handles. */
	const middle = (drawing: DrawingApi): Place => {
		const [from] = drawing.points();
		return at(from!.time / MINUTE + 10, from!.price);
	};

	const click = (place: Place, shiftKey = false): void => t.click(place.x, place.y, { shiftKey });

	function drag(from: Place, dx: number, dy: number, shiftKey = false): void {
		t.pointer('pointerdown', from.x, from.y, { shiftKey });
		t.runFrames();
		for (const part of [0.5, 1]) {
			t.pointer('pointermove', from.x + dx * part, from.y + dy * part, { shiftKey });
			t.runFrames();
		}
	}

	function drop(from: Place, dx: number, dy: number): void {
		t.pointer('pointerup', from.x + dx, from.y + dy);
		t.runFrames();
	}

	const barWidth = (): number => at(911, 100).x - at(910, 100).x;

	it('adds with a shift-click and removes with another, and a plain click selects one', () => {
		const selected: (string | null)[] = [];
		const selection: string[][] = [];
		drawings.subscribe('selected', drawing => selected.push(drawing?.id ?? null));
		drawings.subscribe('selection', list => selection.push(list.map(drawing => drawing.id)));
		click(middle(a));
		click(middle(b), true);
		click(middle(c), true);
		expect(drawings.selection()).toEqual([a, b, c]);
		expect(drawings.selected()).toBe(c);
		click(middle(b), true);
		expect(drawings.selection()).toEqual([a, c]);
		click(middle(c), true);
		expect(drawings.selected()).toBe(a);
		click(middle(b), true);
		// Among several, a plain click leaves the one clicked.
		click(middle(a));
		expect(drawings.selection()).toEqual([a]);
		click(at(950, 92), true);
		expect(drawings.selection()).toEqual([a]);
		click(at(950, 92));
		expect(drawings.selection()).toEqual([]);
		// `selected` comes only when the drawing it is about is another one.
		expect(selected).toEqual(['a', 'b', 'c', 'a', 'b', 'a', null]);
		expect(selection).toEqual([['a'], ['a', 'b'], ['a', 'b', 'c'], ['a', 'c'], ['a'], ['a', 'b'], ['a'], []]);
	});

	it('selects several through the API, and leaves out what is not on the chart', () => {
		b.remove();
		drawings.select(['a', c, b, 'nothing', a]);
		expect(drawings.selection()).toEqual([a, c]);
		drawings.select('a');
		expect(drawings.selection()).toEqual([a]);
		drawings.select([]);
		expect(drawings.selected()).toBeNull();
	});

	it('shows the handles of every selected drawing', () => {
		drawings.select([a, b, c]);
		t.clearCalls();
		t.runFrames();
		expect(t.overlay.filter(call => call.name === HANDLE).length).toBe(6);
		drawings.select(a);
		t.clearCalls();
		t.runFrames();
		expect(t.overlay.filter(call => call.name === HANDLE).length).toBe(2);
	});

	it('drags all of them by the body of one, as one step', () => {
		c.applyOptions({ locked: true });
		drawings.select([a, b, c]);
		const before = JSON.stringify(drawings.toJSON());
		const changed: string[] = [];
		drawings.subscribe('changed', drawing => changed.push(drawing.id));
		const from = middle(b);
		const y = [a, b].map(drawing => middle(drawing).y);
		drag(from, 5 * barWidth(), 30);
		expect(changed).toEqual([]);
		drop(from, 5 * barWidth(), 30);
		expect(changed).toEqual(['b', 'a']);
		expect([a, b, c].map(bars)).toEqual([915, 945, 970]);
		expect(middle(a).y - y[0]!).toBeCloseTo(30, 6);
		expect(middle(b).y - y[1]!).toBeCloseTo(30, 6);
		expect(drawings.selection()).toEqual([a, b, c]);
		drawings.undo();
		expect(JSON.stringify(drawings.toJSON())).toBe(before);
		drawings.redo();
		expect([a, b, c].map(bars)).toEqual([915, 945, 970]);
	});

	it('draws the dragged drawings on the overlay and not in their layer', () => {
		drawings.select([a, b]);
		const from = middle(a);
		drag(from, 5 * barWidth(), 0);
		t.clearCalls();
		t.pointer('pointermove', from.x + 8 * barWidth(), from.y);
		t.runFrames();
		expect(t.drawingsLayer).toEqual([]);
		expect(t.overlay.filter(call => call.name === HANDLE).length).toBe(4);
		drop(from, 8 * barWidth(), 0);
		expect(t.drawingsLayer.length).toBeGreaterThan(0);
	});

	it('takes a drag with shift as a drag, and one of a handle as one of that drawing', () => {
		drawings.select([a, b]);
		const from = middle(a);
		drag(from, 3 * barWidth(), 0, true);
		drop(from, 3 * barWidth(), 0);
		expect(drawings.selection()).toEqual([a, b]);
		expect([a, b].map(bars)).toEqual([913, 943]);
		const handle = at(913, 96);
		drag(handle, -3 * barWidth(), 0);
		drop(handle, -3 * barWidth(), 0);
		expect([a, b].map(bars)).toEqual([910, 943]);
		expect(a.points()[1]!.time).toBe(933 * MINUTE);
	});

	it('puts all of them back on Escape', () => {
		drawings.select([a, b, c]);
		const before = drawings.toJSON();
		const from = middle(a);
		drag(from, 60, 40);
		expect(drawings.toJSON()).not.toEqual(before);
		t.key('Escape');
		drop(from, 60, 40);
		expect(drawings.toJSON()).toEqual(before);
		expect(drawings.selection()).toEqual([a, b, c]);
		t.key('Escape');
		expect(drawings.selection()).toEqual([]);
	});

	it('removes all but the locked ones with Delete, as one step', () => {
		b.applyOptions({ locked: true });
		drawings.select([a, b, c]);
		const selection: string[][] = [];
		const removed: string[] = [];
		drawings.subscribe('selection', list => selection.push(list.map(drawing => drawing.id)));
		drawings.subscribe('removed', drawing => removed.push(drawing.id));
		t.key('Delete');
		expect(drawings.list()).toEqual([b]);
		expect(drawings.selection()).toEqual([b]);
		expect(selection).toEqual([['b']]);
		expect(removed).toEqual(['a', 'c']);
		drawings.undo();
		expect(drawings.list()).toEqual([a, b, c]);
	});

	it('goes on with the others when one that is dragged along is removed', () => {
		drawings.select([a, b, c]);
		const from = middle(a);
		drag(from, 4 * barWidth(), 0);
		b.remove();
		drop(from, 4 * barWidth(), 0);
		expect([a, c].map(bars)).toEqual([914, 974]);
		drawings.undo();
		drawings.undo();
		// Where it was before the drag, not where the pointer had it.
		expect([a, b, c].map(bars)).toEqual([910, 940, 970]);
	});

	it('ends the drag when the one pressed is removed, and puts the others back', () => {
		drawings.select([a, b]);
		const from = middle(a);
		drag(from, 4 * barWidth(), 0);
		a.remove();
		drop(from, 4 * barWidth(), 0);
		expect(bars(b)).toBe(940);
		drawings.undo();
		expect([a, b].map(bars)).toEqual([910, 940]);
	});

	it('copies and pastes all of them, in their order and places among each other', () => {
		drawings.select([c, a]);
		press(t, 'c');
		press(t, 'v');
		const copies = drawings.selection();
		expect(drawings.list()).toEqual([a, b, c, ...copies]);
		const [first, second] = copies as [DrawingApi, DrawingApi];
		expect(bars(second) - bars(first)).toBe(60);
		expect(bars(first)).not.toBe(910);
		drawings.undo();
		expect(drawings.list()).toEqual([a, b, c]);
	});
});
