import type { ChartReadoutEvent, SeriesMarker } from '@lumen-ticks/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartBench, MINUTE, candles } from './chart-helpers';

let bench: ChartBench;

beforeEach(() => {
	bench = new ChartBench();
});

afterEach(() => bench.destroy());

describe('price lines', () => {
	it('are drawn at their price with a label and a title, change, and go', async () => {
		const series = bench.chart.addSeries('candlestick', { priceLineVisible: false, lastValueVisible: false });
		series.setData(candles(300));
		await bench.settle();
		bench.clear();
		const line = series.createPriceLine({ price: 95, color: '#123456', title: 'Stop', lineStyle: 'solid' });
		await bench.settle();
		const y = Math.round(series.priceToCoordinate(95)!);
		const rule = bench.calls(3).find(call => call.name === 'fillRect' && call.args[3] === 1)!;
		expect(rule).toMatchObject({ fillStyle: '#123456', args: [0, y, expect.any(Number), 1] });
		expect(bench.texts(3)).toEqual(expect.arrayContaining(['95.00', 'Stop']));

		bench.clear();
		line.applyOptions({ price: 96, title: '', axisLabelVisible: false });
		await bench.settle();
		expect(bench.texts(3)).toEqual([]);
		expect(bench.calls(3).some(call => call.name === 'fillRect')).toBe(true);
		expect(series.priceLines()).toEqual([line]);
		expect(line.options()).toMatchObject({ price: 96, color: '#123456', lineWidth: 1 });

		line.remove();
		line.remove();
		await bench.settle();
		expect(series.priceLines()).toEqual([]);
		// A line that is gone draws nothing and asks for no frame.
		bench.clear();
		line.applyOptions({ price: 97 });
		expect(bench.frames).toHaveLength(0);
	});

	it('refuses a price that is none, before anything changes', () => {
		const series = bench.chart.addSeries('line');
		expect(() => series.createPriceLine({ price: NaN })).toThrow(/finite price/);
		expect(series.priceLines()).toEqual([]);
		const line = series.createPriceLine({ price: 5 });
		expect(() => line.applyOptions({ price: Infinity, title: 'x' })).toThrow(/finite price/);
		expect(line.options()).toMatchObject({ price: 5, title: '' });
	});

	it('widen the range of an autoscaled scale only when asked to', async () => {
		const series = bench.chart.addSeries('candlestick');
		series.setData(candles(300));
		await bench.settle();
		const range = bench.chart.priceScale().getVisibleRange()!;
		const line = series.createPriceLine({ price: 200 });
		await bench.settle();
		expect(bench.chart.priceScale().getVisibleRange()).toEqual(range);
		line.applyOptions({ autoscale: true });
		await bench.settle();
		expect(bench.chart.priceScale().getVisibleRange()).toEqual({ from: range.from, to: 200 });
	});
});

/** The canvas of the drawings, which markers are drawn on: below the overlay. */
const marks = () => bench.calls(3);
const at = (index: number, position: SeriesMarker['position'], extra: Partial<SeriesMarker> = {}): SeriesMarker => ({
	time: index * MINUTE,
	position,
	shape: 'circle',
	...extra,
});

const layerOf = (): number => [...bench.chart.element().querySelectorAll('canvas')].length - 1;
const centers = (): [number, number][] =>
	marks()
		.filter(call => call.name === 'arc')
		.map(call => [call.args[0] as number, call.args[1] as number]);

describe('markers', () => {
	it('sit above and below their bars and at prices, in any order given', async () => {
		const series = bench.chart.addSeries('candlestick');
		const data = candles(300);
		series.setData(data);
		await bench.settle();
		series.setMarkers([
			at(290, 'below', { text: 'Sell', color: '#ff0000' }),
			at(250, 'at', { price: 95 }),
			// Between two bars: on the one before.
			{ ...at(270, 'above'), time: 270.5 * MINUTE },
			at(5, 'above'),
		]);
		await bench.settle();
		expect(layerOf()).toBe(4);
		const x = (index: number): number => bench.chart.timeScale().logicalToCoordinate(index)!;
		const [first, second, third] = centers();
		expect(centers()).toHaveLength(3);
		expect(first![0]).toBeCloseTo(x(250), 0);
		expect(first![1]).toBeCloseTo(series.priceToCoordinate(95)!, 6);
		expect(second![0]).toBeCloseTo(x(270), 0);
		expect(second![1]).toBeLessThan(series.priceToCoordinate(data.high[270]!)!);
		expect(third![1]).toBeGreaterThan(series.priceToCoordinate(data.low[290]!)!);
		expect(bench.texts(3)).toEqual(['Sell']);
		expect(series.markers().map(marker => marker.time / MINUTE)).toEqual([5, 250, 270.5, 290]);
		expect(series.markerAt(third![0], third![1])).toMatchObject({ text: 'Sell' });
		expect(series.markerAt(third![0], third![1] + 60)).toBeNull();
	});

	it('stack on one bar, and thin out where they would cover each other', async () => {
		const series = bench.chart.addSeries('candlestick');
		series.setData(candles(20_000));
		await bench.settle();
		series.setMarkers([at(19_990, 'above'), at(19_990, 'above'), at(19_990, 'above')]);
		await bench.settle();
		const stacked = centers().map(([, y]) => y);
		expect(stacked).toHaveLength(3);
		expect(stacked[0]! - stacked[1]!).toBeGreaterThan(8);
		expect(stacked[1]! - stacked[2]!).toBeGreaterThan(8);

		bench.clear();
		series.setMarkers(Array.from({ length: 20_000 }, (_, i) => at(i, 'above')));
		bench.chart.timeScale().fitContent();
		await bench.settle();
		bench.clear();
		series.setMarkers(Array.from({ length: 20_000 }, (_, i) => at(i, 'above')));
		await bench.settle();
		const shown = centers();
		expect(shown.length).toBeGreaterThan(20);
		expect(shown.length).toBeLessThan(120);
		for (let i = 1; i < shown.length; i++) {
			expect(shown[i]![0] - shown[i - 1]![0]).toBeGreaterThanOrEqual(6);
		}
	});

	it('follow the high of the live bar, and are drawn again for no other tick', async () => {
		const series = bench.chart.addSeries('candlestick');
		const data = candles(300);
		series.setData(data);
		bench.chart.priceScale().setVisibleRange({ from: 50, to: 150 });
		series.setMarkers([at(299, 'above')]);
		await bench.settle();
		const [[, before]] = centers() as [[number, number]];
		bench.clear();
		series.update({ time: 299 * MINUTE, open: 100, high: 120, low: 90, close: 101 });
		await bench.settle();
		const [[, after]] = centers() as [[number, number]];
		expect(after).toBeLessThan(before - 20);

		series.setMarkers([at(290, 'above')]);
		await bench.settle();
		bench.clear();
		series.update({ time: 299 * MINUTE, open: 100, high: 121, low: 90, close: 102 });
		await bench.settle();
		expect(marks()).toEqual([]);
	});

	it('go with an empty list, are hidden with their series, and follow it to another scale', async () => {
		const series = bench.chart.addSeries('candlestick');
		series.setData(candles(300));
		series.setMarkers([at(290, 'above')]);
		await bench.settle();
		bench.clear();
		series.applyOptions({ visible: false });
		await bench.settle();
		expect(centers()).toEqual([]);
		series.applyOptions({ visible: true, priceScaleId: 'below' });
		bench.chart.applyOptions({ priceScales: { below: { paneWeight: 1 } } });
		await bench.settle();
		bench.clear();
		series.setMarkers([at(290, 'above')]);
		await bench.settle();
		// Clipped to the pane below, where its series is now.
		const clip = marks().find(call => call.name === 'rect')!;
		expect(clip.args[1]).toBeGreaterThan(100);
		expect(centers()[0]![1]).toBeGreaterThan(clip.args[1] as number);
		bench.clear();
		series.setMarkers([]);
		await bench.settle();
		expect(centers()).toEqual([]);
		expect(series.markers()).toEqual([]);
	});

	it.each([
		[{ time: NaN }, /marker 1 needs a time/],
		[{ position: 'over' }, /needs a position: above, below, at/],
		[{ shape: 'star' }, /needs a shape/],
		[{ position: 'at' }, /needs a price/],
		[{ size: 0 }, /needs a size above 0/],
	])('refuse %o and keep what was there', (wrong, message) => {
		const series = bench.chart.addSeries('line');
		series.setMarkers([at(1, 'above')]);
		expect(() => series.setMarkers([at(2, 'above'), { ...at(3, 'above'), ...wrong } as SeriesMarker])).toThrow(message);
		expect(series.markers().map(marker => marker.time)).toEqual([MINUTE]);
	});
});

describe('the readout', () => {
	it('tells the last bar in view, the bar under the crosshair, and what a tick makes of either', async () => {
		const series = bench.chart.addSeries('candlestick', { id: 'price' });
		const data = candles(300);
		series.setData(data);
		await bench.settle();
		const seen: ChartReadoutEvent[] = [];
		const stop = bench.chart.subscribe('readout', event => seen.push(event));
		await bench.settle();
		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({ crosshair: false, logical: 299, time: 299 * MINUTE });
		expect(seen[0]!.values.get('price')).toMatchObject({ close: data.close[299] });

		const x = bench.chart.timeScale().logicalToCoordinate(299)!;
		bench.pointer('pointermove', x, 100);
		await bench.settle();
		bench.pointer('pointermove', x, 140);
		await bench.settle();
		// Along the same bar nothing new is there to tell.
		expect(seen).toHaveLength(2);
		expect(seen[1]!.crosshair).toBe(true);

		// The pointer rests, and the bar moves on under it.
		series.update({ time: 299 * MINUTE, open: 100, high: 120, low: 90, close: 111 });
		await bench.settle();
		expect(seen).toHaveLength(3);
		expect(seen[2]!.values.get('price')).toEqual({ open: 100, high: 120, low: 90, close: 111 });

		// A tick elsewhere, and a frame without data, tell nothing.
		series.update({ time: 280 * MINUTE, open: 100, high: 101, low: 99, close: 100 });
		await bench.settle();
		bench.chart.applyOptions({ layout: { textColor: '#010203' } });
		await bench.settle();
		expect(seen).toHaveLength(3);

		bench.chart.timeScale().setVisibleLogicalRange({ from: 99.5, to: 199.5 });
		bench.pointer('pointerleave', 0, 0);
		await bench.settle();
		expect(seen.at(-1)).toMatchObject({ crosshair: false, logical: 199 });

		stop();
		series.setData(candles(10));
		await bench.settle();
		expect(seen.at(-1)).toMatchObject({ logical: 199 });
	});

	it('says so when there are no bars', async () => {
		const handler = vi.fn<(event: ChartReadoutEvent) => void>();
		bench.chart.subscribe('readout', handler);
		await bench.settle();
		expect(handler).toHaveBeenCalledExactlyOnceWith({ crosshair: false, logical: null, time: null, values: new Map() });
	});
});

describe('takeScreenshot', () => {
	it('puts the layers together as they are now, without the crosshair unless asked', async () => {
		const series = bench.chart.addSeries('candlestick');
		series.setData(candles(300));
		series.setMarkers([{ time: 290 * MINUTE, position: 'above', shape: 'square' }]);
		await bench.settle();
		bench.pointer('pointermove', 200, 100);
		await bench.settle();
		const canvases = [...bench.chart.element().querySelectorAll('canvas')];
		bench.clear();
		// A change that waits for a frame is in the picture, and takes no further frame.
		bench.chart.applyOptions({ layout: { background: '#fedcba' } });
		const shot = bench.chart.takeScreenshot();
		expect([shot.width, shot.height]).toEqual([640, 400]);
		const calls = bench.recorders.get(shot)!.calls;
		expect(calls[0]).toMatchObject({ name: 'fillRect', fillStyle: '#fedcba', args: [0, 0, 640, 400] });
		const images = calls.filter(call => call.name === 'drawImage');
		// The pane, the drawings above it, the axes, and the overlay on top.
		expect(images.map(call => canvases.indexOf(call.args[0] as HTMLCanvasElement))).toEqual([0, 3, 1, 2, 4]);
		expect(images.map(call => call.args.slice(1))).toEqual([
			[0, 0],
			[0, 0],
			[expect.any(Number), 0],
			[0, 372],
			[0, 0],
		]);
		// The crosshair was away while the overlay was copied, and is back.
		const crosshair = (bench.chart as unknown as { _crosshair: { visible: boolean } })._crosshair;
		expect(crosshair.visible).toBe(true);
		bench.clear();
		bench.chart.takeScreenshot();
		expect(bench.calls(4).length).toBeGreaterThan(0);
		bench.clear();
		bench.chart.takeScreenshot({ crosshair: true });
		expect(bench.calls(4)).toEqual([]);
	});

	it('works from a handler of a chart event', async () => {
		const series = bench.chart.addSeries('line');
		const shots: HTMLCanvasElement[] = [];
		bench.chart.subscribe('readout', () => {
			bench.chart.applyOptions({ layout: { background: `#00000${shots.length}` } });
			shots.push(bench.chart.takeScreenshot());
		});
		series.setData([{ time: 0, value: 1 }]);
		await bench.settle();
		expect(shots.length).toBeGreaterThan(0);
	});
});
