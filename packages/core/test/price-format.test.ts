import { afterEach, describe, expect, it, vi } from 'vitest';
import { compact, grouped } from '../src/model/price-format';
import { ChartBench, MINUTE, candles } from './chart-helpers';

describe('grouped', () => {
	it.each([
		[0, 2, '0.00'],
		[-0.001, 2, '0.00'],
		[999, 0, '999'],
		[1000, 0, '1,000'],
		[-1234567.891, 2, '-1,234,567.89'],
		[123456, 1, '123,456.0'],
	])('writes %d with %d decimals as %s', (value, decimals, text) => {
		expect(grouped(value, decimals, '')).toBe(text);
	});

	it('takes the separators of a locale', () => {
		expect(grouped(1234567.5, 2, 'de-DE')).toBe('1.234.567,50');
	});
});

describe('compact', () => {
	it.each([
		[0, 0, '0'],
		[523, 0, '523'],
		[0.25, 0, '0.25'],
		[1000, 0, '1K'],
		[12_345, 0, '12.3K'],
		[999_960, 0, '1M'],
		[-4_560_000, 0, '-4.56M'],
		[1.2e9, 0, '1.2B'],
		[7e12, 0, '7T'],
		[7e15, 0, '7000T'],
		[1_250_000, 50_000, '1.25M'],
		[1_300_000, 50_000, '1.3M'],
		[2_000_000, 500_000, '2M'],
	])('writes %d, neighbors %d apart, as %s', (value, step, text) => {
		expect(compact(value, step, '')).toBe(text);
	});

	it('tells ticks apart whatever their size and step', () => {
		for (const step of [1, 2, 5, 20, 500, 2e3, 5e4, 1e6, 2e8]) {
			for (const from of [0, 7, 995, 12_000, 999_000, 3.2e6]) {
				const first = Math.ceil((from * step) / 10 / step) * step;
				const labels = Array.from({ length: 12 }, (_, i) => compact(first + i * step, step, ''));
				expect(new Set(labels).size, `${step} from ${first}: ${labels.join(' ')}`).toBe(12);
			}
		}
	});

	it('uses the units of a locale', () => {
		expect(compact(12_000, 0, 'ko-KR')).toBe('1.2만');
	});
});

describe('price formats on the chart', () => {
	let bench: ChartBench;

	afterEach(() => bench.destroy());

	it('writes the axis, the value label and the crosshair in the format of the series', async () => {
		bench = new ChartBench();
		const volume = bench.chart.addSeries('histogram', { priceFormat: 'compact', priceLineVisible: false });
		volume.setData({
			time: Float64Array.from({ length: 200 }, (_, i) => i * MINUTE),
			value: Float64Array.from({ length: 200 }, (_, i) => 1_000_000 + i * 12_345),
		});
		await bench.settle();
		const ticks = bench.texts(1);
		expect(ticks.length).toBeGreaterThan(3);
		expect(ticks.filter(text => !/^(0|\d+(\.\d+)?[KM])$/.test(text))).toEqual([]);
		expect(bench.texts(3)).toContain('3.46M');
		bench.clear();
		bench.pointer('pointermove', 200, 100);
		bench.frame();
		expect(bench.texts(3).some(text => /^\d\.\d+M$/.test(text))).toBe(true);

		bench.clear();
		volume.applyOptions({ priceFormat: 'grouped', minMove: 1 });
		await bench.settle();
		expect(bench.texts(1).at(-1)).toMatch(/^\d,\d{3},\d{3}$/);
		expect(bench.texts(3)).toContain('3,456,655');
	});

	it('hands every price to the formatter of the application, and none of a percentage scale', async () => {
		const priceFormatter = vi.fn<(price: number, info: { decimals: number; scaleId: string }) => string>(
			(price, { decimals }) => `${price.toFixed(decimals)} USD`,
		);
		bench = new ChartBench({ localization: { priceFormatter } });
		const series = bench.chart.addSeries('candlestick', { minMove: 0.25 });
		series.setData(candles(300));
		await bench.settle();
		const labels = [...bench.texts(1), ...bench.texts(3)];
		expect(labels.length).toBeGreaterThan(3);
		expect(labels.filter(text => !/^\d+\.(00|25|50|75) USD$/.test(text))).toEqual([]);
		expect(priceFormatter.mock.calls.every(([, info]) => info.scaleId === 'default')).toBe(true);
		// Room for the longest label, by its own width.
		const longest = Math.max(...labels.map(text => text.length));
		expect(bench.chart.priceScale().width()).toBeGreaterThanOrEqual(longest * 7 + 16);

		// Kept by a restored state, which cannot hold it.
		bench.chart.restoreState(JSON.parse(JSON.stringify(bench.chart.saveState())));
		expect(bench.chart.options().localization.priceFormatter).toBe(priceFormatter);

		bench.chart.applyOptions({ priceScale: { mode: 'percentage' } });
		await bench.settle();
		bench.clear();
		priceFormatter.mockClear();
		bench.chart.timeScale().setVisibleLogicalRange({ from: 10, to: 60 });
		await bench.settle();
		expect(bench.texts(1).every(text => text.endsWith('%'))).toBe(true);
		expect(priceFormatter).not.toHaveBeenCalled();

		bench.chart.applyOptions({ priceScale: { mode: 'normal' }, localization: { priceFormatter: null } });
		await bench.settle();
		expect(bench.texts(1).at(-1)).toMatch(/^\d+\.\d\d$/);
	});
});
