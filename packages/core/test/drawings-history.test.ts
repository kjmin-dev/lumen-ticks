import type { DrawingApi, DrawingInput, DrawingsApi } from '@lumen-ticks/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HISTORY_LIMIT } from '../src/drawings/history';
import { MINUTE, TestChart, candles } from './drawing-helpers';

const line = (id: string, from = 920, to = 980): DrawingInput => ({
	type: 'trendLine',
	id,
	points: [
		{ time: from * MINUTE, price: 95 },
		{ time: to * MINUTE, price: 105 },
	],
});

describe('undo and redo of drawings', () => {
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

	const at = (bar: number, price: number): { x: number; y: number } => ({
		x: (t.chart as unknown as { scale: { indexToX(index: number): number } }).scale.indexToX(bar),
		y: t.chart.priceScale().priceToCoordinate(price)!,
	});

	function press(key: string, init: KeyboardEventInit): KeyboardEvent {
		const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
		t.chart.element().dispatchEvent(event);
		return event;
	}

	function drag(from: { x: number; y: number }, to: { x: number; y: number }, steps = 3): void {
		t.pointer('pointerdown', from.x, from.y);
		t.runFrames();
		for (let i = 1; i <= steps; i++) {
			t.pointer('pointermove', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
			t.runFrames();
		}
		t.pointer('pointerup', to.x, to.y);
		t.runFrames();
	}

	/** Undoes everything and does it again, checking each state on the way against `states`, oldest first. */
	function walk(states: string[]): void {
		const now = (): string => JSON.stringify(drawings.toJSON());
		expect(now()).toBe(states.at(-1));
		for (let i = states.length - 2; i >= 0; i--) {
			expect(drawings.canUndo()).toBe(true);
			expect(drawings.undo()).toBe(true);
			expect(now()).toBe(states[i]);
		}
		expect(drawings.canUndo()).toBe(false);
		expect(drawings.undo()).toBe(false);
		for (const state of states.slice(1)) {
			expect(drawings.canRedo()).toBe(true);
			expect(drawings.redo()).toBe(true);
			expect(now()).toBe(state);
		}
		expect(drawings.canRedo()).toBe(false);
		expect(drawings.redo()).toBe(false);
	}

	it('goes back and forth through every kind of change', () => {
		const states: string[] = [];
		const note = (): void => void states.push(JSON.stringify(drawings.toJSON()));
		note();
		const a = drawings.add(line('a'));
		note();
		const b = drawings.add(line('b', 930, 990));
		note();
		drawings.add({ ...line('c'), type: 'fibRetracement', options: { levels: [0, 1] } });
		note();
		a.setPoints(line('a', 910, 950).points);
		note();
		a.applyOptions({ color: '#ff0000', text: 'a' });
		note();
		drawings.get('c')!.applyOptions({ levels: [0, 0.5, 1] });
		note();
		a.bringToFront();
		note();
		b.remove();
		note();
		b.setPoints(line('b').points);
		drawings.clear();
		note();
		drawings.add(line('b', 940, 950));
		note();
		expect(new Set(states).size).toBe(states.length - 1);
		walk(states);
	});

	it('puts a removed drawing back in its place, as the object it was', () => {
		const [a, b, c] = ['a', 'b', 'c'].map(id => drawings.add(line(id))) as [DrawingApi, DrawingApi, DrawingApi];
		b.remove();
		drawings.undo();
		// Equal z-indexes: the order is that of adding.
		expect(drawings.list()).toEqual([a, b, c]);
		b.applyOptions({ color: '#ff0000' });
		expect(drawings.get('b')!.options().color).toBe('#ff0000');
		drawings.clear();
		drawings.undo();
		expect(drawings.list()).toEqual([a, b, c]);
	});

	it('takes a drag as one step, and a drag back to the start as none', async () => {
		drawings.batch(() => drawings.add(line('a')), { undoable: false });
		await t.settle();
		const drawing = drawings.get('a')!;
		const before = drawing.points();
		const middle = at(950, 100);
		drag(middle, at(960, 102), 5);
		const after = drawing.points();
		expect(after[0]!.time).toBe(930 * MINUTE);
		expect(drawings.undo()).toBe(true);
		expect(drawing.points()).toEqual(before);
		expect(drawings.canUndo()).toBe(false);
		drawings.redo();
		expect(drawing.points()).toEqual(after);
		drawings.undo();
		await t.settle();
		t.pointer('pointerdown', middle.x, middle.y);
		t.runFrames();
		t.pointer('pointermove', middle.x + 40, middle.y);
		t.runFrames();
		t.key('Escape');
		t.pointer('pointerup', middle.x + 40, middle.y);
		t.runFrames();
		expect(drawings.canUndo()).toBe(false);
		// The step undone can still be done again.
		expect(drawings.canRedo()).toBe(true);
	});

	it('undoes a drawing made with a tool, and drops one that is being placed', async () => {
		drawings.startTool('trendLine');
		t.click(at(920, 95).x, at(920, 95).y);
		expect(drawings.canUndo()).toBe(true);
		expect(press('z', { ctrlKey: true }).defaultPrevented).toBe(true);
		expect(drawings.activeTool()).toBeNull();
		expect(drawings.canUndo()).toBe(false);
		drawings.startTool('trendLine');
		t.click(at(920, 95).x, at(920, 95).y);
		t.click(at(980, 105).x, at(980, 105).y);
		const [made] = drawings.list();
		expect(drawings.selected()).toBe(made);
		drawings.undo();
		expect(drawings.list()).toEqual([]);
		expect(drawings.selected()).toBeNull();
		drawings.redo();
		await t.settle();
		expect(drawings.list()).toEqual([made]);
		const { x, y } = at(950, 100);
		expect(drawings.hitTest(x, y)).toBe(made);
	});

	it('drops the drag in progress instead of undoing a step', async () => {
		const drawing = drawings.add(line('a'));
		await t.settle();
		const before = drawing.points();
		const middle = at(950, 100);
		t.pointer('pointerdown', middle.x, middle.y);
		t.runFrames();
		t.pointer('pointermove', middle.x + 40, middle.y);
		t.runFrames();
		expect(drawings.undo()).toBe(true);
		t.pointer('pointerup', middle.x + 40, middle.y);
		t.runFrames();
		expect(drawing.points()).toEqual(before);
		expect(drawings.list()).toEqual([drawing]);
	});

	it.each([
		['Ctrl', { ctrlKey: true }],
		['Cmd', { metaKey: true }],
	])('takes %s with Z, with Shift and Z, and Y', (_, modifier) => {
		const drawing = drawings.add(line('a'));
		drawings.select(drawing);
		t.key('Delete');
		expect(drawings.list()).toEqual([]);
		expect(press('z', modifier).defaultPrevented).toBe(true);
		expect(drawings.list()).toEqual([drawing]);
		expect(press('Z', { ...modifier, shiftKey: true }).defaultPrevented).toBe(true);
		expect(drawings.list()).toEqual([]);
		// The Z of a Greek layout, by its place on the keyboard.
		press('ζ', { ...modifier, code: 'KeyZ' });
		expect(drawings.list()).toEqual([drawing]);
		press('y', modifier);
		expect(drawings.list()).toEqual([]);
		// Nothing left to do again: the page may have a use for the key.
		expect(press('y', modifier).defaultPrevented).toBe(false);
		expect(press('z', { ...modifier, altKey: true }).defaultPrevented).toBe(false);
		expect(drawings.list()).toEqual([]);
	});

	it('forgets what was undone with the next change, and the oldest steps past the limit', () => {
		const drawing = drawings.add(line('a'));
		drawing.applyOptions({ lineWidth: 5 });
		drawings.undo();
		drawing.applyOptions({ color: '#ff0000' });
		expect(drawings.canRedo()).toBe(false);
		for (let i = 0; i < HISTORY_LIMIT + 10; i++) {
			drawing.applyOptions({ lineWidth: 10 + i });
		}
		let steps = 0;
		while (drawings.undo()) {
			steps++;
		}
		expect(steps).toBe(HISTORY_LIMIT);
		expect(drawing.options().lineWidth).toBe(19);
	});

	it('takes a batch as one step, also one that fails half way', () => {
		drawings.batch(() => {
			drawings.add(line('a'));
			drawings.batch(() => drawings.add(line('b')).applyOptions({ lineWidth: 5 }));
			drawings.get('a')!.remove();
		});
		expect(drawings.list().map(drawing => drawing.id)).toEqual(['b']);
		expect(() =>
			drawings.batch(() => {
				drawings.add(line('c'));
				throw new Error('half way');
			}),
		).toThrow('half way');
		drawings.undo();
		expect(drawings.list().map(drawing => drawing.id)).toEqual(['b']);
		drawings.undo();
		expect(drawings.list()).toEqual([]);
		expect(drawings.canUndo()).toBe(false);
	});

	it('leaves out what a batch says is not to be undone, and does not undo it with other steps', () => {
		const loaded = (): void => void drawings.add(line('a'));
		drawings.batch(loaded, { undoable: false });
		expect(drawings.canUndo()).toBe(false);
		const drawing = drawings.get('a')!;
		drawing.applyOptions({ color: '#ff0000' });
		drawings.batch(() => drawing.setPoints(line('a', 930, 940).points), { undoable: false });
		drawings.batch(() => drawing.applyOptions({ lineWidth: 7 }), { undoable: false });
		drawings.undo();
		expect(drawing.options()).toMatchObject({ color: '#2962ff', lineWidth: 7 });
		expect(drawing.points()).toEqual(line('a', 930, 940).points);
		// A drawing gone meanwhile stays gone.
		drawings.batch(() => drawing.remove(), { undoable: false });
		drawings.redo();
		expect(drawings.list()).toEqual([]);
	});

	it('sends the events of the changes it makes, and counts what handlers do to the step of the event', () => {
		const events: string[] = [];
		drawings.subscribe('created', drawing => {
			events.push(`created ${drawing.id}, undo ${drawings.canUndo()}, redo ${drawings.canRedo()}`);
			// In a handler the step is not finished.
			expect(drawings.undo()).toBe(false);
			drawing.applyOptions({ text: 'named' });
		});
		drawings.subscribe('changed', drawing => events.push(`changed ${drawing.id}`));
		drawings.subscribe('removed', drawing => {
			events.push(`removed ${drawing.id}, undo ${drawings.canUndo()}, redo ${drawings.canRedo()}`);
		});
		drawings.add(line('a'));
		expect(events.splice(0)).toEqual(['created a, undo true, redo false', 'changed a']);
		drawings.undo();
		expect(events.splice(0)).toEqual(['removed a, undo false, redo true']);
		expect(drawings.canUndo()).toBe(false);
		drawings.redo();
		expect(events.splice(0)).toEqual(['created a, undo true, redo false', 'changed a']);
		expect(drawings.get('a')!.options().text).toBe('named');
	});

	it('starts over when a state is restored', () => {
		drawings.add(line('a'));
		const state = t.chart.saveState();
		drawings.add(line('b'));
		drawings.undo();
		t.chart.restoreState(state, { parts: ['options'] });
		expect(drawings.canUndo()).toBe(true);
		t.chart.restoreState(state);
		expect([drawings.canUndo(), drawings.canRedo()]).toEqual([false, false]);
		drawings.get('a')!.remove();
		drawings.undo();
		expect(drawings.list().map(drawing => drawing.id)).toEqual(['a']);
	});
});
