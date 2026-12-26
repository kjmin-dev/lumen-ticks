import type { SeriesApi } from '@lumen-ticks/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Call, ChartBench, MINUTE, candles } from './chart-helpers';

const UP = '#00aa00';
const DOWN = '#aa0000';

describe('series types', () => {
	let bench: ChartBench;

	beforeEach(() => {
		bench = new ChartBench();
	});

	afterEach(() => bench.destroy());

	const rects = (...colors: string[]): Call[] =>
		bench.calls(0).filter(call => call.name === 'fillRect' && colors.includes(call.fillStyle));

	it('draws bars as a stem with ticks at the open and the close, colored by direction', async () => {
		const series = bench.chart.addSeries('bar', { upColor: UP, downColor: DOWN });
		series.setData(candles(500));
		bench.chart.timeScale().setVisibleLogicalRange({ from: 399.5, to: 429.5 });
		await bench.settle();
		// Three rectangles for each of 30 bars (and those cut by the edges), all on whole pixels.
		const drawn = rects(UP, DOWN);
		expect(drawn.length).toBeGreaterThanOrEqual(90);
		expect(drawn.length).toBeLessThanOrEqual(96);
		expect(drawn.every(call => call.args.every(Number.isInteger))).toBe(true);
		expect(rects(UP).length).toBeGreaterThan(40);
		bench.clear();
		series.applyOptions({ openVisible: false });
		await bench.settle();
		expect(rects(UP, DOWN).length).toBeLessThanOrEqual(64);
		// Whole bars, for a readout as for the engine.
		expect(series.type).toBe('bar');
		series.update({ time: 500 * MINUTE, open: 1, high: 3, low: 0.5, close: 2 });
		await bench.settle();
		expect((series as unknown as { lastValue: number }).lastValue).toBe(2);
	});

	it('fills an area from the line to the edge of the pane, in pieces between gaps', async () => {
		const series = bench.chart.addSeries('area', { topColor: UP, bottomColor: DOWN });
		const time = Float64Array.from({ length: 60 }, (_, i) => i * MINUTE);
		series.setData({ time, value: time.map((_, i) => (i === 30 ? NaN : 100 + (i % 7))) });
		bench.chart.timeScale().fitContent();
		await bench.settle();
		const calls = bench.calls(0);
		const fill = calls.find(call => call.name === 'fill')!;
		const height = bench.chart.element().querySelector('canvas')!.height;
		expect(fill.fillStyle).toMatchObject({
			args: [0, 0, 0, height],
			stops: [
				[0, UP],
				[1, DOWN],
			],
		});
		const end = calls.indexOf(fill);
		const begin = calls.map(call => call.name).lastIndexOf('beginPath', end);
		const shape = calls.slice(begin, end);
		const starts = shape.filter(call => call.name === 'moveTo');
		expect(starts).toHaveLength(2);
		expect(starts.every(call => call.args[1] === height)).toBe(true);
		expect(shape.filter(call => call.name === 'closePath')).toHaveLength(2);
		// The line is on top of its area.
		expect(calls.map(call => call.name).lastIndexOf('stroke')).toBeGreaterThan(end);
	});

	it('draws a baseline in the colors of either side of its base', async () => {
		const series = bench.chart.addSeries('baseline', {
			baseValue: 104,
			topLineColor: UP,
			bottomLineColor: DOWN,
			priceLineVisible: false,
		});
		const time = Float64Array.from({ length: 60 }, (_, i) => i * MINUTE);
		series.setData({ time, value: time.map((_, i) => 100 + (i % 7)) });
		await bench.settle();
		const strokes = bench.calls(0).filter(call => call.name === 'stroke' && [UP, DOWN].includes(call.strokeStyle));
		expect(strokes.map(call => call.strokeStyle)).toEqual([UP, DOWN]);
		// Each side through a clip that ends at the row of the base.
		const base = Math.round(series.priceToCoordinate(104)!);
		const clips = bench
			.calls(0)
			.filter(call => call.name === 'rect')
			.map(call => call.args.slice(1));
		const height = bench.chart.element().querySelector('canvas')!.height;
		expect(clips).toEqual([
			[0, expect.any(Number), base],
			[base, expect.any(Number), height - base],
		]);
		// 100 + 59 % 7 is 103, below the base: the label has the color of that side.
		const labels = bench.calls(3).filter(call => call.name === 'fillRect');
		expect(labels.map(call => call.fillStyle)).toEqual([DOWN]);
	});

	it('colors a volume by the direction of the bars, and by its base while they are hidden', async () => {
		const price = bench.chart.addSeries('candlestick', { id: 'price' });
		const volume = bench.chart.addSeries('histogram', {
			priceScaleId: 'volume',
			color: UP,
			negativeColor: DOWN,
			directionOf: 'price',
		}) as SeriesApi<'histogram'>;
		const data = candles(400);
		price.setData(data);
		volume.setData({ time: data.time, value: data.time.map(() => 5) });
		await bench.settle();
		// Even bars close higher, odd ones lower.
		expect(rects(UP).length).toBeGreaterThan(40);
		expect(Math.abs(rects(UP).length - rects(DOWN).length)).toBeLessThanOrEqual(1);
		// So does a tick that turns the last bar around, in the columns it draws again.
		bench.clear();
		const last = 399 * MINUTE;
		price.update({ time: last, open: 100, high: 103, low: 99, close: 102 });
		await bench.settle();
		const x = Math.round(bench.chart.timeScale().logicalToCoordinate(399)!);
		const over = (color: string): Call[] =>
			rects(color).filter(({ args }) => (args[0] as number) <= x && x < (args[0] as number) + (args[2] as number));
		expect(over(DOWN)).toEqual([]);
		expect(over(UP)).toHaveLength(1);

		bench.clear();
		price.applyOptions({ visible: false });
		await bench.settle();
		expect(rects(DOWN)).toEqual([]);
		expect(rects(UP).length).toBeGreaterThan(80);
	});

	it('saves and restores the new types with their options', async () => {
		bench.chart.addSeries('bar', { id: 'bars', openVisible: false });
		bench.chart.addSeries('area', { id: 'area', topColor: UP, priceFormat: 'grouped' });
		bench.chart.addSeries('baseline', { id: 'base', baseValue: 12 });
		bench.chart.addSeries('histogram', { id: 'volume', directionOf: 'bars' });
		const state = JSON.parse(JSON.stringify(bench.chart.saveState()));
		const other = new ChartBench();
		other.chart.restoreState(state);
		expect(other.chart.saveState()).toEqual(state);
		expect(other.chart.series().map(series => [series.type, series.id])).toEqual([
			['bar', 'bars'],
			['area', 'area'],
			['baseline', 'base'],
			['histogram', 'volume'],
		]);
		state.series[1].options.priceFormat = 'roman';
		expect(() => other.chart.restoreState(state)).toThrow(/priceFormat must be one of plain, grouped, compact/);
		other.chart.destroy();
		other.container.remove();
	});
});
