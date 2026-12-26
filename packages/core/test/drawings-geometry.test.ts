import { HIT_BODY, HIT_NONE, type PaneView, type PrimitiveBounds } from '@lumen-ticks/core';
import { describe, expect, it } from 'vitest';
import { Drawing, type DrawingOwner } from '../src/drawings/drawing';
import { clipLine, segmentDistance2 } from '../src/drawings/geometry';
import type { DrawingType } from '../src/drawings/types';
import { recorder } from './drawing-helpers';

/**
 * A pane 400 by 300 CSS pixels with bar `i` at x = 10 i (bars 0 to 40 in view) and price p at
 * y = 300 - 2 p (prices 0 to 150). Times are minutes: time `60_000 i` is bar `i`.
 */
function view(overrides: Partial<PaneView> = {}): PaneView {
	return {
		width: 400,
		height: 300,
		pixelRatio: 1,
		from: 0,
		to: 40,
		barSpacing: 10,
		firstBar: 0,
		lastBar: 1000,
		timelineVersion: 1,
		priceFormatVersion: 2,
		logicalToX: logical => logical * 10,
		xToLogical: x => x / 10,
		timeToLogical: time => time / 60_000,
		logicalToTime: logical => logical * 60_000,
		timeToX: time => (time / 60_000) * 10,
		xToTime: x => (x / 10) * 60_000,
		priceToY: price => 300 - 2 * price,
		yToPrice: y => (300 - y) / 2,
		formatPrice: price => price.toFixed(2),
		...overrides,
	};
}

const owner: DrawingOwner = {
	style: { handleFill: '#fff', fontFamily: 'sans-serif', measure: text => text.length * 7 },
	changing: () => {},
	paneLeft: () => 0,
	changed: () => {},
	reorder: () => {},
	remove: () => {},
	zRange: () => ({ min: 0, max: 0 }),
	outermost: () => null,
};

/** A drawing with points given as (bar, price), updated for `view`. */
function drawing(type: DrawingType, points: [number, number][], options = {}, pane = view()) {
	const d = new Drawing(
		owner,
		Drawing.stateOf({ type, points: points.map(([bar, price]) => ({ time: bar * 60_000, price })), options }),
	);
	const bounds: PrimitiveBounds = { left: 0, top: 0, right: 400, bottom: 300 };
	d.update(pane, bounds);
	return { d, bounds };
}

/** Pane position of bar `bar` at `price`. */
const xy = (bar: number, price: number): [number, number] => [bar * 10, 300 - 2 * price];

/** The points of a drawing as (bar, price). */
const corners = (d: Drawing) => d.points().map(point => [point.time / 60_000, point.price]);
const make = () =>
	drawing('rectangle', [
		[10, 40],
		[30, 80],
	]).d;

/** A pane scrolled by `x` pixels, bars 10 pixels apart. */
const scrolled = (x: number): PaneView =>
	view({
		from: x / 10,
		to: x / 10 + 40,
		logicalToX: logical => logical * 10 - x,
		xToLogical: at => (at + x) / 10,
	});

/** How far `value` is from a whole number of `period`s. */
const off = (value: number, period: number): number => Math.abs(value - Math.round(value / period) * period);

describe('drawing geometry and hit tests', () => {
	it('clips lines, rays and extended lines to the pane', () => {
		const out = new Float64Array(4);
		expect(clipLine(10, 10, 20, 20, false, false, 100, 100, out, 0)).toBe(true);
		expect([...out]).toEqual([10, 10, 20, 20]);
		expect(clipLine(10, 10, 20, 20, false, true, 100, 100, out, 0)).toBe(true);
		expect([...out]).toEqual([10, 10, 100, 100]);
		expect(clipLine(10, 10, 20, 20, true, true, 100, 100, out, 0)).toBe(true);
		expect([...out]).toEqual([0, 0, 100, 100]);
		expect(clipLine(-50, -50, -40, -10, false, false, 100, 100, out, 0)).toBe(false);
		expect(segmentDistance2(5, 5, 0, 0, 10, 0)).toBe(25);
		expect(segmentDistance2(15, 0, 0, 0, 10, 0)).toBe(25);
	});

	it('trend line: handles at the points, the body along the segment only', () => {
		const { d, bounds } = drawing('trendLine', [
			[5, 50],
			[25, 100],
		]);
		expect(d.onScreen).toBe(true);
		expect(bounds.left).toBeLessThanOrEqual(50);
		expect(bounds.right).toBeGreaterThanOrEqual(250);
		expect(d.hitTest(...xy(5, 50), 4)).toBe(1);
		expect(d.hitTest(...xy(25, 100), 4)).toBe(2);
		expect(d.hitTest(...xy(15, 75), 4)).toBe(HIT_BODY);
		expect(d.hitTest(...xy(15, 85), 4)).toBe(HIT_NONE);
		// Past the second point a segment ends, a ray goes on.
		expect(d.hitTest(...xy(35, 125), 4)).toBe(HIT_NONE);
		const ray = drawing('ray', [
			[5, 50],
			[25, 100],
		]).d;
		expect(ray.hitTest(...xy(35, 125), 4)).toBe(HIT_BODY);
		expect(ray.hitTest(...xy(1, 40), 4)).toBe(HIT_NONE);
		const extended = drawing('extendedLine', [
			[5, 50],
			[25, 100],
		]).d;
		expect(extended.hitTest(...xy(1, 40), 4)).toBe(HIT_BODY);
		expect(extended.hitTest(...xy(35, 125), 4)).toBe(HIT_BODY);
	});

	it('a wider tolerance (touch) reaches lines from further away', () => {
		const { d } = drawing('horizontalLine', [[10, 100]]);
		expect(d.hitTest(300, 100 - 9, 4)).toBe(HIT_NONE);
		expect(d.hitTest(300, 100 - 9, 12)).toBe(HIT_BODY);
	});

	it('horizontal and vertical lines span the pane wherever their point is', () => {
		const { d: horizontal, bounds } = drawing('horizontalLine', [[500, 100]]);
		expect(bounds.left).toBeLessThanOrEqual(0);
		expect(bounds.right).toBeGreaterThanOrEqual(400);
		expect(horizontal.hitTest(20, 100, 4)).toBe(HIT_BODY);
		// The handle stays in the pane although the point's bar is far right of it.
		expect(horizontal.hitTest(400 - 5, 100, 4)).toBe(1);
		const { d: vertical } = drawing('verticalLine', [[20, 500]]);
		expect(vertical.hitTest(200, 150, 4)).toBe(HIT_BODY);
		expect(vertical.hitTest(210, 150, 4)).toBe(HIT_NONE);
		// Its handle stays in the pane although its price is far above it.
		expect(vertical.hitTest(200, 5, 4)).toBe(1);
	});

	it('rectangle: filled hits inside, unfilled only on the border', () => {
		const points: [number, number][] = [
			[10, 40],
			[30, 80],
		];
		expect(drawing('rectangle', points).d.hitTest(...xy(20, 60), 4)).toBe(HIT_BODY);
		const hollow = drawing('rectangle', points, { fillColor: '' }).d;
		expect(hollow.hitTest(...xy(20, 60), 4)).toBe(HIT_NONE);
		expect(hollow.hitTest(...xy(15, 80), 4)).toBe(HIT_BODY);
		expect(hollow.hitTest(...xy(30, 50), 4)).toBe(HIT_BODY);
		expect(hollow.hitTest(...xy(30, 80), 4)).toBe(2);
	});

	it('rectangle and price range: a handle at every corner and in the middle of every edge', () => {
		for (const type of ['rectangle', 'priceRange'] as const) {
			const { d } = drawing(type, [
				[10, 40],
				[30, 80],
			]);
			expect(d.handleCount).toBe(8);
			// The two points, then the corners they do not name.
			expect(d.hitTest(...xy(10, 40), 4)).toBe(1);
			expect(d.hitTest(...xy(30, 80), 4)).toBe(2);
			expect(d.hitTest(...xy(10, 80), 4)).toBe(3);
			expect(d.hitTest(...xy(30, 40), 4)).toBe(4);
			// The edges at the first and second point's time, then at their prices.
			expect(d.hitTest(...xy(10, 60), 4)).toBe(5);
			expect(d.hitTest(...xy(30, 60), 4)).toBe(6);
			expect(d.hitTest(...xy(20, 40), 4)).toBe(7);
			expect(d.hitTest(...xy(20, 80), 4)).toBe(8);
			expect(d.handleCursor(0)).toBe('move');
			expect(d.handleCursor(3)).toBe('move');
			expect(d.handleCursor(4)).toBe('ew-resize');
			expect(d.handleCursor(7)).toBe('ns-resize');
		}
		expect(
			drawing('trendLine', [
				[10, 40],
				[30, 80],
			]).d.handleCount,
		).toBe(2);
		expect(
			drawing('parallelChannel', [
				[10, 40],
				[30, 80],
				[10, 60],
			]).d.handleCount,
		).toBe(3);
	});

	it('rectangle: a side too short for it has no handle in its middle', () => {
		// 15 pixels wide and 80 high: the corners' handles would cover one between them.
		const { d } = drawing('rectangle', [
			[10, 40],
			[11.5, 80],
		]);
		expect(d.hitTest(...xy(10, 60), 4)).toBe(5);
		expect(d.hitTest(...xy(11.5, 60), 4)).toBe(6);
		expect(d.hitTest(...xy(10.75, 40), 0)).toBe(HIT_BODY);
		const ctx = {
			arcs: 0,
			beginPath() {},
			fill() {},
			stroke() {},
			arc() {
				this.arcs++;
			},
		};
		d.drawHighlight(
			{ context: ctx as unknown as CanvasRenderingContext2D, pixelRatio: 1, width: 400, height: 300 },
			view(),
			true,
			false,
		);
		expect(ctx.arcs).toBe(6);
	});

	it('rectangle: a dragged corner or edge leaves the opposite one where it is', () => {
		let d = make();
		// The corner at the first point's time and the second's price: the opposite one is (30, 40).
		d.moveHandle(2, 5 * 60_000, 90);
		expect(corners(d)).toEqual([
			[5, 40],
			[30, 90],
		]);
		d = make();
		d.moveHandle(3, 35 * 60_000, 20);
		expect(corners(d)).toEqual([
			[10, 20],
			[35, 80],
		]);
		d = make();
		d.moveHandle(0, 12 * 60_000, 44);
		d.moveHandle(4, 8 * 60_000, 999);
		d.moveHandle(5, 33 * 60_000, 999);
		d.moveHandle(6, 0, 30);
		d.moveHandle(7, 0, 95);
		expect(corners(d)).toEqual([
			[8, 30],
			[33, 95],
		]);
		// Dragged past the opposite corner, the box turns inside out and stays a box.
		d.moveHandle(4, 50 * 60_000, 0);
		d.pointsChanged();
		d.update(view({ to: 60 }), { left: 0, top: 0, right: 400, bottom: 300 });
		expect(d.hitTest(...xy(40, 60), 4)).toBe(HIT_BODY);
	});

	it('parallel channel: both lines and the fill between them', () => {
		const { d, bounds } = drawing('parallelChannel', [
			[10, 50],
			[30, 70],
			[20, 80],
		]);
		// The base line at bar 20 is at price 60, so the parallel one is 20 higher everywhere.
		expect(d.hitTest(...xy(15, 55), 4)).toBe(HIT_BODY);
		expect(d.hitTest(...xy(25, 85), 4)).toBe(HIT_BODY);
		expect(d.hitTest(...xy(25, 75), 4)).toBe(HIT_BODY);
		expect(d.hitTest(...xy(25, 95), 4)).toBe(HIT_NONE);
		expect(bounds.top).toBeLessThanOrEqual(300 - 2 * 90);
		const hollow = drawing(
			'parallelChannel',
			[
				[10, 50],
				[30, 70],
				[20, 80],
			],
			{ fillColor: '' },
		).d;
		expect(hollow.hitTest(...xy(25, 75), 4)).toBe(HIT_NONE);
	});

	it('Fibonacci retracement: a level line at each level between the points', () => {
		const { d } = drawing('fibRetracement', [
			[10, 100],
			[30, 50],
		]);
		// Level 0.5 of the move from 100 to 50 is at 75; 0.618 at 80.9. The dashed trend from one
		// point to the other is at 95 at bar 12.
		expect(d.hitTest(...xy(12, 75), 4)).toBe(HIT_BODY);
		expect(d.hitTest(...xy(12, 80.9), 4)).toBe(HIT_BODY);
		expect(d.hitTest(...xy(12, 78), 1)).toBe(HIT_NONE);
		expect(d.hitTest(...xy(12, 95), 1)).toBe(HIT_BODY);
		expect(d.hitTest(...xy(35, 75), 4)).toBe(HIT_NONE);
		const levels = drawing(
			'fibRetracement',
			[
				[10, 100],
				[30, 50],
			],
			{ levels: [0, 1] },
		).d;
		expect(levels.hitTest(...xy(12, 75), 4)).toBe(HIT_NONE);
	});

	it('text: the box around the text, measured', () => {
		const { d, bounds } = drawing('text', [[10, 50]], { text: 'Hello' });
		// 5 characters at 7 pixels, with padding.
		expect(bounds.right - bounds.left).toBeGreaterThanOrEqual(35);
		expect(d.hitTest(100 + 20, 200 - 8, 4)).toBe(HIT_BODY);
		expect(d.hitTest(100 + 20, 200 + 20, 4)).toBe(HIT_NONE);
	});

	it('price range: the box and its label', () => {
		const { d } = drawing('priceRange', [
			[10, 50],
			[30, 80],
		]);
		expect(d.hitTest(...xy(20, 65), 4)).toBe(HIT_BODY);
		expect(d.hitTest(...xy(35, 65), 4)).toBe(HIT_NONE);
	});

	it('filters by time first: out of view, nothing is computed or hit', () => {
		const { d, bounds } = drawing('trendLine', [
			[100, 50],
			[120, 60],
		]);
		expect(d.onScreen).toBe(false);
		expect(bounds.left > bounds.right).toBe(true);
		expect(d.hitTest(1000, 200, 4)).toBe(HIT_NONE);
		// A ray from there pointing back into view is still drawn.
		const ray = drawing('ray', [
			[100, 50],
			[90, 50],
		]);
		expect(ray.d.onScreen).toBe(true);
		expect(ray.d.hitTest(...xy(20, 50), 4)).toBe(HIT_BODY);
	});

	it('hides a drawing while a time is not resolved, or when it is not visible', () => {
		const pending = drawing(
			'trendLine',
			[
				[5, 50],
				[25, 100],
			],
			{},
			view({ timeToLogical: () => NaN }),
		);
		expect(pending.d.onScreen).toBe(false);
		const hidden = drawing(
			'trendLine',
			[
				[5, 50],
				[25, 100],
			],
			{ visible: false },
		);
		expect(hidden.d.onScreen).toBe(false);
	});

	it('locked drawings show no handles to grab', () => {
		const { d } = drawing(
			'trendLine',
			[
				[5, 50],
				[25, 100],
			],
			{ locked: true },
		);
		expect(d.hitTest(...xy(5, 50), 4)).toBe(HIT_BODY);
	});

	describe('dashes', () => {
		const PANE = { width: 400, height: 300 };
		const RATIO = 2;
		/** Dash and gap of a line `width` device pixels wide. */
		const PERIOD = { dashed: 6, dotted: 3 };

		/** The straight pieces a drawing strokes with a dash set, in device pixels: from x, y to x, y. */
		function dashes(d: Drawing, pane: PaneView): number[][] {
			const { calls, ctx } = recorder();
			d.draw({ context: ctx, pixelRatio: RATIO, ...PANE }, pane);
			const pieces: number[][] = [];
			let dash: unknown[] = [];
			let from: number[] = [];
			let path: number[][] = [];
			for (const { name, args } of calls) {
				if (name === 'setLineDash') {
					dash = args[0] as unknown[];
				} else if (name === 'beginPath') {
					path = [];
				} else if (name === 'moveTo') {
					from = args as number[];
				} else if (name === 'lineTo') {
					path.push([...from, ...(args as number[])]);
				} else if (name === 'stroke' && dash.length > 0) {
					pieces.push(...path);
				} else if (name === 'strokeRect') {
					const [x, y, w, h] = args as [number, number, number, number];
					pieces.push([x, y, x + w, y + h]);
				}
			}
			return pieces;
		}

		/** The dashed lines of each drawing: their pattern and their width in device pixels. */
		const LINES: [DrawingType, 'solid' | 'dashed' | 'dotted', ['dashed' | 'dotted', number][]][] = [
			['parallelChannel', 'solid', [['dashed', 2]]],
			// The two lines, then the thin one in the middle.
			[
				'parallelChannel',
				'dashed',
				[
					['dashed', 4],
					['dashed', 4],
					['dashed', 2],
				],
			],
			[
				'parallelChannel',
				'dotted',
				[
					['dotted', 4],
					['dotted', 4],
					['dashed', 2],
				],
			],
			['fibRetracement', 'solid', [['dashed', 2]]],
			['trendLine', 'dashed', [['dashed', 4]]],
			['ray', 'dotted', [['dotted', 4]]],
			['extendedLine', 'dashed', [['dashed', 4]]],
		];

		it.each(LINES)(
			'%s, %s: lines from far away are as long as the pane, their dashes in place',
			(type, style, lines) => {
				// The first point is 200,000 bars before the view.
				const points: [number, number][] = [
					[-200_000, 20],
					[30, 100],
					[20, 60],
				];
				const drawn = type === 'parallelChannel' ? points : points.slice(0, 2);
				for (const x of [0, 1, 7.5, 123.25]) {
					const pane = scrolled(x);
					const pieces = dashes(drawing(type, drawn, { lineStyle: style, levels: [] }, pane).d, pane);
					expect(pieces.length).toBe(lines.length);
					lines.forEach(([pattern, width], i) => {
						const [x0, y0, x1, y1] = pieces[i] as [number, number, number, number];
						const period = PERIOD[pattern] * width;
						expect(Math.hypot(x1 - x0, y1 - y0)).toBeLessThan(PANE.width * RATIO + 3 * period);
						// Whole periods from the first point of the line, however far the chart is scrolled.
						const along = (x0 - (-2_000_000 - x) * RATIO) * Math.hypot(1, (y1 - y0) / (x1 - x0));
						expect(off(along, period)).toBeLessThan(1e-3);
					});
				}
			},
		);

		it.each(['dashed', 'dotted'] as const)(
			'rectangle and levels, %s: sides from far away keep their dashes',
			lineStyle => {
				const points: [number, number][] = [
					[-200_000, 40],
					[200_030, 90],
				];
				for (const x of [0, 3, 57.5]) {
					const pane = scrolled(x);
					const box = dashes(drawing('rectangle', points, { lineStyle }, pane).d, pane)[0]!;
					const left = Math.round((-2_000_000 - x) * RATIO);
					const right = Math.round((2_000_300 - x) * RATIO);
					const wide = PERIOD[lineStyle] * 4;
					expect(box[2]! - box[0]!).toBeLessThan(PANE.width * RATIO + 3 * wide);
					expect(off(box[0]! - left, wide)).toBe(0);
					expect(off(right - box[2]!, wide)).toBe(0);
					// Up and down it is in the pane, and as it was.
					expect([box[1], box[3]]).toEqual([(300 - 180) * RATIO, (300 - 80) * RATIO]);
					const fib = dashes(drawing('fibRetracement', points, { lineStyle, levels: [0, 1] }, pane).d, pane);
					const thin = PERIOD[lineStyle] * 2;
					for (const [x0, , x1] of fib.slice(0, 2)) {
						expect(x1! - x0!).toBeLessThan(PANE.width * RATIO + 3 * thin);
						expect(off(x0! - left, thin)).toBe(0);
					}
				}
			},
		);

		it('starts dashes at the first point of a line in the pane', () => {
			const { d } = drawing(
				'trendLine',
				[
					[10, 40],
					[30, 80],
				],
				{ lineStyle: 'dashed' },
			);
			expect(dashes(d, view())).toEqual([[...xy(10, 40), ...xy(30, 80)].map(value => value * RATIO)]);
		});
	});
});
