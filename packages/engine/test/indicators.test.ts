import {
	BUILTIN_INDICATORS,
	CHUNK_ROWS,
	type IndicatorDefinition,
	adx,
	atr,
	bollinger,
	cci,
	computeIndicator,
	ema,
	highest,
	keltner,
	lowest,
	macd,
	mfi,
	obv,
	resolveParams,
	roc,
	rsi,
	sar,
	sma,
	stochastic,
	supertrend,
	vwap,
	wma,
	wpr,
} from '@lumen-ticks/engine';
import { describe, expect, it } from 'vitest';
import { random } from './helpers';

// Brute-force references: each value straight from its definition, with no running state.

const isNaN = (value: number): boolean => value !== value;

function window(values: ArrayLike<number>, i: number, n: number): number[] | null {
	if (i - n + 1 < 0) {
		return null;
	}
	const list: number[] = [];
	for (let k = i - n + 1; k <= i; k++) {
		if (isNaN(values[k]!)) {
			return null;
		}
		list.push(values[k]!);
	}
	return list;
}

function smaRef(x: ArrayLike<number>, n: number): number[] {
	return Array.from({ length: x.length }, (_, i) => {
		const w = window(x, i, n);
		return w === null ? NaN : w.reduce((a, b) => a + b, 0) / n;
	});
}

function wmaRef(x: ArrayLike<number>, n: number): number[] {
	return Array.from({ length: x.length }, (_, i) => {
		const w = window(x, i, n);
		return w === null ? NaN : w.reduce((a, b, k) => a + (k + 1) * b, 0) / ((n * (n + 1)) / 2);
	});
}

/** EMA over the non-missing values, seeded with the mean of the first `n` of them. */
function emaRef(x: ArrayLike<number>, n: number): number[] {
	const alpha = 2 / (n + 1);
	const out: number[] = [];
	const seen: number[] = [];
	let average = NaN;
	for (let i = 0; i < x.length; i++) {
		const v = x[i]!;
		if (isNaN(v)) {
			out.push(NaN);
			continue;
		}
		seen.push(v);
		if (seen.length < n) {
			out.push(NaN);
		} else if (seen.length === n) {
			average = seen.reduce((a, b) => a + b, 0) / n;
			out.push(average);
		} else {
			average = average + alpha * (v - average);
			out.push(average);
		}
	}
	return out;
}

/** Wilder's smoothing over a list of values, seeded with the mean of the first `n`. */
function wilder(values: number[], n: number): number[] {
	const out: number[] = [];
	let average = NaN;
	for (let k = 0; k < values.length; k++) {
		if (k < n - 1) {
			out.push(NaN);
		} else if (k === n - 1) {
			average = values.slice(0, n).reduce((a, b) => a + b, 0) / n;
			out.push(average);
		} else {
			average = (average * (n - 1) + values[k]!) / n;
			out.push(average);
		}
	}
	return out;
}

function rsiRef(x: ArrayLike<number>, n: number): number[] {
	const gains: number[] = [];
	const losses: number[] = [];
	const rows: number[] = [];
	for (let i = 1; i < x.length; i++) {
		if (!isNaN(x[i]!) && !isNaN(x[i - 1]!)) {
			const change = x[i]! - x[i - 1]!;
			gains.push(Math.max(change, 0));
			losses.push(Math.max(-change, 0));
			rows.push(i);
		}
	}
	const g = wilder(gains, n);
	const l = wilder(losses, n);
	const out = Array.from({ length: x.length }, () => NaN);
	rows.forEach((row, k) => {
		const gain = g[k]!;
		const loss = l[k]!;
		out[row] = isNaN(gain) ? NaN : loss === 0 ? 100 : gain === 0 ? 0 : 100 - 100 / (1 + gain / loss);
	});
	return out;
}

function atrRef(h: ArrayLike<number>, l: ArrayLike<number>, c: ArrayLike<number>, n: number): number[] {
	const ranges: number[] = [];
	const rows: number[] = [];
	for (let i = 0; i < h.length; i++) {
		if (isNaN(h[i]!) || isNaN(l[i]!)) {
			continue;
		}
		const previous = i > 0 ? c[i - 1]! : NaN;
		const range = isNaN(previous)
			? h[i]! - l[i]!
			: Math.max(h[i]! - l[i]!, Math.abs(h[i]! - previous), Math.abs(l[i]! - previous));
		ranges.push(range);
		rows.push(i);
	}
	const smoothed = wilder(ranges, n);
	const out = Array.from({ length: h.length }, () => NaN);
	rows.forEach((row, k) => {
		out[row] = smoothed[k]!;
	});
	return out;
}

function bollingerRef(x: ArrayLike<number>, n: number, k: number): number[][] {
	const upper: number[] = [];
	const middle: number[] = [];
	const lower: number[] = [];
	for (let i = 0; i < x.length; i++) {
		const w = window(x, i, n);
		if (w === null) {
			upper.push(NaN);
			middle.push(NaN);
			lower.push(NaN);
			continue;
		}
		const mean = w.reduce((a, b) => a + b, 0) / n;
		const variance = w.reduce((a, b) => a + (b - mean) * (b - mean), 0) / n;
		const sd = Math.sqrt(variance);
		upper.push(mean + k * sd);
		middle.push(mean);
		lower.push(mean - k * sd);
	}
	return [upper, middle, lower];
}

function extremeRef(x: ArrayLike<number>, n: number, max: boolean): number[] {
	return Array.from({ length: x.length }, (_, i) => {
		const w = window(x, i, n);
		return w === null ? NaN : max ? Math.max(...w) : Math.min(...w);
	});
}

function stochasticRef(
	h: ArrayLike<number>,
	l: ArrayLike<number>,
	c: ArrayLike<number>,
	k: number,
	s: number,
	d: number,
) {
	const raw = Array.from({ length: h.length }, (_, i) => {
		const hw = window(h, i, k);
		const lw = window(l, i, k);
		if (hw === null || lw === null || isNaN(c[i]!)) {
			return NaN;
		}
		const value = (100 * (c[i]! - Math.min(...lw))) / (Math.max(...hw) - Math.min(...lw));
		return Number.isFinite(value) ? value : NaN;
	});
	const kLine = smaRef(raw, s);
	return [kLine, smaRef(kLine, d)];
}

function vwapRef(
	h: number[],
	l: number[],
	c: number[],
	v: number[],
	t: number[],
	anchor: number,
	offset = 0,
): number[] {
	const out: number[] = [];
	let period = NaN;
	let weighted = 0;
	let volume = 0;
	for (let i = 0; i < h.length; i++) {
		const current = anchor > 0 ? Math.floor((t[i]! - offset) / anchor) : 0;
		if (current !== period) {
			period = current;
			weighted = 0;
			volume = 0;
		}
		const typical = (h[i]! + l[i]! + c[i]!) / 3;
		if (isNaN(typical) || isNaN(v[i]!)) {
			out.push(NaN);
			continue;
		}
		weighted += typical * v[i]!;
		volume += v[i]!;
		out.push(volume > 0 ? weighted / volume : NaN);
	}
	return out;
}

function obvRef(c: number[], v: number[]): number[] {
	const rows = c.map((_, i) => i).filter(i => !isNaN(c[i]!) && !isNaN(v[i]!));
	const out = c.map(() => NaN);
	rows.forEach((row, k) => {
		out[row] = k === 0 ? 0 : out[rows[k - 1]!]! + Math.sign(c[row]! - c[rows[k - 1]!]!) * v[row]!;
	});
	return out;
}

function cciRef(x: number[], n: number): number[] {
	return x.map((value, i) => {
		const w = window(x, i, n);
		if (w === null) {
			return NaN;
		}
		const mean = w.reduce((a, b) => a + b, 0) / n;
		return (value - mean) / (0.015 * (w.reduce((a, b) => a + Math.abs(b - mean), 0) / n));
	});
}

/** (high + low + close) / 3, as the engine hands it to an input that names hlc3. */
const typical = ({ h, l, c }: Pick<Bars, 'h' | 'l' | 'c'>): number[] => h.map((high, i) => (high + l[i]! + c[i]!) / 3);

function adxRef(h: number[], l: number[], c: number[], n: number, smoothing: number): number[][] {
	const rows = h.map((_, i) => i).filter(i => i > 0 && !isNaN(h[i]! + l[i]! + h[i - 1]! + l[i - 1]! + c[i - 1]!));
	const up = rows.map(i => h[i]! - h[i - 1]!);
	const down = rows.map(i => l[i - 1]! - l[i]!);
	const range = wilder(
		rows.map(i => Math.max(h[i]!, c[i - 1]!) - Math.min(l[i]!, c[i - 1]!)),
		n,
	);
	const plus = wilder(
		up.map((value, k) => (value > down[k]! ? Math.max(value, 0) : 0)),
		n,
	).map((value, k) => (range[k] === 0 ? 0 : (100 * value) / range[k]!));
	const minus = wilder(
		down.map((value, k) => (value > up[k]! ? Math.max(value, 0) : 0)),
		n,
	).map((value, k) => (range[k] === 0 ? 0 : (100 * value) / range[k]!));
	const index = plus.map((value, k) => (100 * Math.abs(value - minus[k]!)) / (value + minus[k]! || 1));
	const seeded = Math.min(n - 1, index.length);
	const average = [...index.slice(0, seeded).map(() => NaN), ...wilder(index.slice(seeded), smoothing)];
	return [average, plus, minus].map(values => {
		const out = h.map(() => NaN);
		rows.forEach((row, k) => {
			out[row] = values[k]!;
		});
		return out;
	});
}

/** The bands and the side bar by bar, from the average true range of `atrRef`: `[up, down]`. */
function supertrendRef(h: number[], l: number[], c: number[], n: number, factor: number): number[][] {
	const range = atrRef(h, l, c, n);
	const up = h.map(() => NaN);
	const down = h.map(() => NaN);
	let last: { lower: number; upper: number; rising: boolean } | null = null;
	let before = NaN;
	for (let i = 0; i < h.length; i++) {
		if (isNaN(h[i]! + l[i]! + c[i]!)) {
			continue;
		}
		if (!isNaN(range[i]!)) {
			let lower = (h[i]! + l[i]!) / 2 - factor * range[i]!;
			let upper = (h[i]! + l[i]!) / 2 + factor * range[i]!;
			if (last !== null) {
				lower = before < last.lower ? lower : Math.max(lower, last.lower);
				upper = before > last.upper ? upper : Math.min(upper, last.upper);
			}
			const rising: boolean = last !== null && (last.rising ? !(c[i]! < lower) : c[i]! > upper);
			(rising ? up : down)[i] = rising ? lower : upper;
			last = { lower, upper, rising };
		}
		before = c[i]!;
	}
	return [up, down];
}

/** One trend at a time, from its first bar to the one that reaches the stop. */
function sarRef(h: number[], l: number[], c: number[], start: number, increment: number, maximum: number): number[] {
	const rows = h.map((_, i) => i).filter(i => !isNaN(h[i]! + l[i]! + c[i]!));
	const out = h.map(() => NaN);
	// In a falling trend everything is mirrored: highs are lows and signs change.
	const highOf = (k: number, side: number): number => (side > 0 ? h[rows[k]!]! : -l[rows[k]!]!);
	const lowOf = (k: number, side: number): number => (side > 0 ? l[rows[k]!]! : -h[rows[k]!]!);
	const bounded = (stop: number, k: number, side: number): number =>
		Math.min(stop, lowOf(k - 1, side), k > 1 ? lowOf(k - 2, side) : Infinity);
	if (rows.length < 2) {
		return out;
	}
	let side = c[rows[1]!]! > c[rows[0]!]! ? 1 : -1;
	let k = 1;
	let stop = lowOf(0, side);
	let extreme = highOf(1, side);
	stop += start * (extreme - stop);
	let share = start;
	let opening = true;
	while (k < rows.length) {
		if (stop > lowOf(k, side)) {
			stop = -Math.max(extreme, highOf(k, side));
			side = -side;
			extreme = highOf(k, side);
			share = start;
		} else if (!opening && highOf(k, side) > extreme) {
			extreme = highOf(k, side);
			share = Math.min(share + increment, maximum);
		}
		opening = false;
		stop = bounded(stop, k, side);
		out[rows[k]!] = side * stop;
		k++;
		stop += share * (extreme - stop);
	}
	return out;
}

function mfiRef(prices: number[], volumes: number[], n: number): number[] {
	return prices.map((_, i) => {
		const p = window(prices, i, n + 1);
		const v = window(volumes, i, n);
		if (p === null || v === null) {
			return NaN;
		}
		const flow = (side: number): number =>
			v.reduce((sum, volume, k) => (Math.sign(p[k + 1]! - p[k]!) === side ? sum + p[k + 1]! * volume : sum), 0);
		return (100 * flow(1)) / (flow(1) + flow(-1));
	});
}

// Data: a random walk long enough to cross several chunk boundaries, with gaps.

interface Bars {
	t: number[];
	o: number[];
	h: number[];
	l: number[];
	c: number[];
	v: number[];
}

function bars(count: number, seed: number, gaps = 0.002): Bars {
	const r = random(seed);
	const out: Bars = { t: [], o: [], h: [], l: [], c: [], v: [] };
	let price = 1000;
	for (let i = 0; i < count; i++) {
		const open = price;
		price = Math.max(1, price + (r() - 0.5) * 4);
		const missing = r() < gaps;
		out.t.push(1_600_000_000_000 + i * 3_600_000);
		out.o.push(missing ? NaN : open);
		out.h.push(missing ? NaN : Math.max(open, price) + r() * 2);
		out.l.push(missing ? NaN : Math.min(open, price) - r() * 2);
		out.c.push(missing ? NaN : price);
		out.v.push(missing ? NaN : Math.round(r() * 1000));
	}
	return out;
}

/**
 * The first row where `actual` is not within `tolerance` of the reference's magnitude or has NaN
 * elsewhere, described; null when they agree everywhere.
 */
function mismatch(actual: ArrayLike<number>, expected: ArrayLike<number>, tolerance: number): string | null {
	if (actual.length !== expected.length) {
		return `${actual.length} rows instead of ${expected.length}`;
	}
	for (let i = 0; i < expected.length; i++) {
		const a = actual[i]!;
		const e = expected[i]!;
		if (isNaN(a) !== isNaN(e) || (!isNaN(e) && Math.abs(a - e) > tolerance * Math.max(1, Math.abs(e)))) {
			return `row ${i}: ${a} instead of ${e}`;
		}
	}
	return null;
}

function run(definition: IndicatorDefinition, values: Record<string, number>, inputs: ArrayLike<number>[], first = 0) {
	return computeIndicator(definition, resolveParams(definition.params, values), inputs, first);
}

// Crossing chunk boundaries matters for windowed kernels, which restart at every boundary.
const COUNT = 2 * CHUNK_ROWS + 3000;
// A global index that puts the data on both sides of zero, as prepended history is.
const FIRST = -CHUNK_ROWS - 1234;
const data = bars(COUNT, 7);

describe('indicator kernels against brute force', () => {
	for (const first of [0, FIRST]) {
		describe(`first row at global index ${first}`, () => {
			it('sma', () => {
				for (const period of [1, 2, 20, 200]) {
					expect(mismatch(run(sma, { period }, [data.c], first)[0]!, smaRef(data.c, period), 1e-9)).toBeNull();
				}
			});

			it('ema', () => {
				for (const period of [1, 12, 100]) {
					expect(mismatch(run(ema, { period }, [data.c], first)[0]!, emaRef(data.c, period), 1e-12)).toBeNull();
				}
			});

			it('wma', () => {
				for (const period of [1, 2, 9, 50]) {
					expect(mismatch(run(wma, { period }, [data.c], first)[0]!, wmaRef(data.c, period), 1e-9)).toBeNull();
				}
			});

			it('rsi', () => {
				for (const period of [1, 14]) {
					expect(mismatch(run(rsi, { period }, [data.c], first)[0]!, rsiRef(data.c, period), 1e-9)).toBeNull();
				}
			});

			it('macd', () => {
				const [line, signal, histogram] = run(macd, {}, [data.c], first);
				const fast = emaRef(data.c, 12);
				const slow = emaRef(data.c, 26);
				const expectedLine = fast.map((f, i) => f - slow[i]!);
				const expectedSignal = emaRef(expectedLine, 9);
				expect(mismatch(line!, expectedLine, 1e-9)).toBeNull();
				expect(mismatch(signal!, expectedSignal, 1e-9)).toBeNull();
				expect(
					mismatch(
						histogram!,
						expectedLine.map((m, i) => m - expectedSignal[i]!),
						1e-9,
					),
				).toBeNull();
			});

			it('bollinger', () => {
				const outputs = run(bollinger, { period: 20, multiplier: 2.5 }, [data.c], first);
				const expected = bollingerRef(data.c, 20, 2.5);
				for (let o = 0; o < 3; o++) {
					expect(mismatch(outputs[o]!, expected[o]!, 1e-9)).toBeNull();
				}
			});

			it('atr', () => {
				expect(
					mismatch(run(atr, {}, [data.h, data.l, data.c], first)[0]!, atrRef(data.h, data.l, data.c, 14), 1e-9),
				).toBeNull();
			});

			it('stochastic', () => {
				for (const [k, s, d] of [
					[14, 1, 3],
					[5, 3, 4],
				] as const) {
					const outputs = run(stochastic, { kPeriod: k, kSmooth: s, dPeriod: d }, [data.h, data.l, data.c], first);
					const expected = stochasticRef(data.h, data.l, data.c, k, s, d);
					expect(mismatch(outputs[0]!, expected[0]!, 1e-9)).toBeNull();
					expect(mismatch(outputs[1]!, expected[1]!, 1e-9)).toBeNull();
				}
			});

			it('vwap, by day and over everything', () => {
				for (const anchor of [86_400_000, 0]) {
					const output = run(vwap, { anchor }, [data.h, data.l, data.c, data.v, data.t], first)[0]!;
					expect(mismatch(output, vwapRef(data.h, data.l, data.c, data.v, data.t, anchor), 1e-9)).toBeNull();
				}
			});

			it('highest and lowest, exactly', () => {
				for (const period of [1, 3, 20, 300]) {
					expect([...run(highest, { period }, [data.h], first)[0]!]).toEqual(extremeRef(data.h, period, true));
					expect([...run(lowest, { period }, [data.l], first)[0]!]).toEqual(extremeRef(data.l, period, false));
				}
			});

			it('obv', () => {
				const output = run(obv, {}, [data.c, data.v], first)[0]!;
				// Whole volumes: the sum is exact.
				expect(mismatch(output, obvRef(data.c, data.v), 0)).toBeNull();
			});

			it('cci', () => {
				const prices = typical(data);
				for (const period of [2, 20]) {
					const output = run(cci, { period }, [prices], first)[0]!;
					expect(mismatch(output, cciRef(prices, period), 1e-8)).toBeNull();
				}
				// A flat window has no deviation to measure by, whatever the rounding of its price.
				expect(Array.from(run(cci, { period: 3 }, [[0.1, 0.1, 0.1, 0.1, 0.2]], first)[0]!)).toEqual([
					NaN,
					NaN,
					NaN,
					NaN,
					expect.closeTo(100, 8),
				]);
			});

			it('adx', () => {
				for (const [period, smoothing] of [
					[14, 14],
					[5, 9],
				] as const) {
					const outputs = run(adx, { period, smoothing }, [data.h, data.l, data.c], first);
					adxRef(data.h, data.l, data.c, period, smoothing).forEach((expected, o) => {
						expect(mismatch(outputs[o]!, expected, 1e-9)).toBeNull();
					});
				}
				// Bars that do not move at all.
				const flat = Array.from({ length: 40 }, () => 5);
				expect(run(adx, {}, [flat, flat, flat], first).map(output => output[39])).toEqual([0, 0, 0]);
			});

			it('supertrend', () => {
				for (const [period, multiplier] of [
					[10, 3],
					[5, 1],
				] as const) {
					const outputs = run(supertrend, { period, multiplier }, [data.h, data.l, data.c], first);
					const expected = supertrendRef(data.h, data.l, data.c, period, multiplier);
					expect(mismatch(outputs[0]!, expected[0]!, 1e-9)).toBeNull();
					expect(mismatch(outputs[1]!, expected[1]!, 1e-9)).toBeNull();
					// Both sides occur, one at a time.
					expect(outputs.every(output => output.some(value => value === value))).toBe(true);
					expect(outputs[0]!.some((value, i) => value === value && outputs[1]![i] === outputs[1]![i])).toBe(false);
				}
				// From the first average true range on there is always one, and the first is the upper.
				const clean = bars(100, 3, 0);
				const [up, down] = run(supertrend, {}, [clean.h, clean.l, clean.c], first);
				const stops = Array.from(up!, (value, i) => (value === value ? value : down![i]!));
				expect(stops.map(isNaN)).toEqual(stops.map((_, i) => i < 9));
				expect([up![9], down![9]]).toEqual([NaN, stops[9]]);
			});

			it('sar', () => {
				for (const [start, increment, maximum] of [
					[0.02, 0.02, 0.2],
					[0.01, 0.05, 0.12],
				] as const) {
					const output = run(sar, { start, increment, maximum }, [data.h, data.l, data.c], first)[0]!;
					expect(mismatch(output, sarRef(data.h, data.l, data.c, start, increment, maximum), 1e-9)).toBeNull();
				}
			});

			it('keltner', () => {
				const middle = emaRef(data.c, 20);
				const range = atrRef(data.h, data.l, data.c, 10);
				const outputs = run(keltner, {}, [data.c, data.h, data.l, data.c], first);
				[2, 0, -2].forEach((factor, o) => {
					const expected = middle.map((value, i) => (factor === 0 ? value : value + factor * range[i]!));
					expect(mismatch(outputs[o]!, expected, 1e-9)).toBeNull();
				});
			});

			it('mfi', () => {
				const prices = typical(data);
				for (const period of [1, 14]) {
					const output = run(mfi, { period }, [prices, data.v], first)[0]!;
					expect(mismatch(output, mfiRef(prices, data.v, period), 1e-9)).toBeNull();
				}
				// Only rising, only falling, and not moving after either.
				const steps = [1, 2, 3, 2.1, 1.3, 1.3, 1.3];
				const volumes = steps.map(() => 0.1);
				expect(Array.from(run(mfi, { period: 2 }, [steps, volumes], first)[0]!)).toEqual([
					NaN,
					NaN,
					100,
					expect.closeTo((100 * 3) / 5.1, 8),
					0,
					0,
					NaN,
				]);
			});

			it('wpr: Williams %R, the stochastic counted from the top', () => {
				for (const period of [1, 14]) {
					const output = run(wpr, { period }, [data.h, data.l, data.c], first)[0]!;
					const expected = stochasticRef(data.h, data.l, data.c, period, 1, 1)[0]!.map(value => value - 100);
					expect(mismatch(output, expected, 1e-9)).toBeNull();
				}
				// At the top it is 0 and not -0; without a range there is none.
				const top = run(
					wpr,
					{ period: 2 },
					[
						[2, 3, 3, 3],
						[1, 2, 3, 3],
						[2, 3, 3, 3],
					],
					first,
				)[0]!;
				expect(Array.from(top)).toEqual([NaN, 0, 0, NaN]);
			});

			it('roc', () => {
				for (const period of [1, 9, 300]) {
					const output = run(roc, { period }, [data.c], first)[0]!;
					const expected = data.c.map((value, i) => (i < period ? NaN : 100 * (value / data.c[i - period]! - 1)));
					expect(mismatch(output, expected, 1e-9)).toBeNull();
				}
				expect(Array.from(run(roc, { period: 1 }, [[0, 1, 3]], first)[0]!)).toEqual([NaN, NaN, 200]);
			});
		});
	}

	it('vwap restarts `offset` later than the anchor', () => {
		const HOUR = 3_600_000;
		const DAY = 24 * HOUR;
		const start = Date.UTC(2026, 0, 5);
		const restarts = (values: Record<string, number>, step: number, count: number): string[] => {
			const t = Array.from({ length: count }, (_, i) => start + i * step);
			const price = t.map((_, i) => 100 + i);
			const output = run(vwap, values, [price, price, price, price.map(() => 1), t])[0]!;
			// The price rises, so the average is that of its bar only where it starts.
			return t.filter((_, i) => i > 0 && output[i] === price[i]).map(time => new Date(time).toISOString().slice(0, 13));
		};
		// A session that opens at 23:00 UTC, given as either side of midnight.
		expect(restarts({ offset: 23 * HOUR }, HOUR, 48)).toEqual(['2026-01-05T23', '2026-01-06T23']);
		expect(restarts({ offset: -HOUR }, HOUR, 48)).toEqual(['2026-01-05T23', '2026-01-06T23']);
		// Time 0 was a Thursday: a week from Monday on starts four days later.
		expect(restarts({ anchor: 7 * DAY }, DAY, 14)).toEqual(['2026-01-08T00', '2026-01-15T00']);
		expect(restarts({ anchor: 7 * DAY, offset: 4 * DAY }, DAY, 14)).toEqual(['2026-01-12T00']);
		for (const offset of [5.5 * HOUR, -3 * HOUR]) {
			const output = run(vwap, { offset }, [data.h, data.l, data.c, data.v, data.t], FIRST)[0]!;
			const expected = vwapRef(data.h, data.l, data.c, data.v, data.t, DAY, offset);
			expect(mismatch(output, expected, 1e-9)).toBeNull();
		}
	});

	it('chains: an SMA of an RSI is the SMA of the RSI values', () => {
		const values = run(rsi, {}, [data.c])[0]!;
		expect(mismatch(run(sma, { period: 9 }, [values])[0]!, smaRef(values, 9), 1e-9)).toBeNull();
	});

	it('warm-up: outputs are NaN for exactly `warmup` rows on data without gaps', () => {
		const clean = bars(500, 3, 0);
		const cases: [IndicatorDefinition, Record<string, number>, number[][]][] = [
			[sma, { period: 20 }, [clean.c]],
			[ema, { period: 20 }, [clean.c]],
			[wma, { period: 20 }, [clean.c]],
			[rsi, { period: 14 }, [clean.c]],
			[macd, {}, [clean.c]],
			[bollinger, {}, [clean.c]],
			[atr, {}, [clean.h, clean.l, clean.c]],
			[stochastic, { kPeriod: 14, kSmooth: 3, dPeriod: 3 }, [clean.h, clean.l, clean.c]],
			[vwap, {}, [clean.h, clean.l, clean.c, clean.v, clean.t]],
			[highest, { period: 20 }, [clean.h]],
			[lowest, { period: 20 }, [clean.l]],
			[roc, {}, [clean.c]],
			[wpr, {}, [clean.h, clean.l, clean.c]],
			[mfi, {}, [typical(clean), clean.v]],
			[keltner, {}, [clean.c, clean.h, clean.l, clean.c]],
			[sar, {}, [clean.h, clean.l, clean.c]],
			[adx, { period: 14, smoothing: 5 }, [clean.h, clean.l, clean.c]],
			[cci, {}, [typical(clean)]],
			[obv, {}, [clean.c, clean.v]],
		];
		for (const [definition, values, inputs] of cases) {
			const params = resolveParams(definition.params, values);
			const warmup = definition.warmup(params);
			const outputs = computeIndicator(definition, params, inputs);
			// Some output is undefined during the warm-up (the MACD line comes before its signal).
			for (let i = 0; i < warmup; i++) {
				expect(
					outputs.some(output => isNaN(output[i]!)),
					`${definition.name} row ${i}`,
				).toBe(true);
			}
			// Every output is defined from the warm-up on.
			for (const output of outputs) {
				expect(output[warmup]).not.toBeNaN();
			}
		}
	});

	it('windowed values do not depend on where the computation started', () => {
		// The same rows computed as part of a longer history and on their own give the same bits from
		// the first chunk boundary whose window lies inside both.
		const offset = 5000;
		const tail = {
			h: data.h.slice(offset),
			l: data.l.slice(offset),
			c: data.c.slice(offset),
			v: data.v.slice(offset),
		};
		const boundary = CHUNK_ROWS - FIRST - offset;
		const cases: [IndicatorDefinition, Record<string, number>, (b: typeof tail) => number[][]][] = [
			[sma, { period: 50 }, b => [b.c]],
			[wma, { period: 50 }, b => [b.c]],
			[bollinger, {}, b => [b.c]],
			[stochastic, {}, b => [b.h, b.l, b.c]],
			[highest, { period: 50 }, b => [b.h]],
			[roc, {}, b => [b.c]],
			[wpr, {}, b => [b.h, b.l, b.c]],
			[mfi, {}, b => [typical(b), b.v]],
			[cci, {}, b => [typical(b)]],
		];
		for (const [definition, values, pick] of cases) {
			const whole = run(definition, values, pick(data), FIRST);
			const part = run(definition, values, pick(tail), FIRST + offset);
			for (let o = 0; o < whole.length; o++) {
				const a = whole[o]!.subarray(offset + boundary);
				const b = part[o]!.subarray(boundary);
				expect(Array.from(b)).toEqual(Array.from(a));
			}
		}
	});

	it('takes +0 as the highest and -0 as the lowest of both zeros, wherever the window is cut', () => {
		// Zeros of both signs with gaps and a few other values. The rolling extremes cut the rows into
		// blocks from where a slice starts, so a rule that kept the first zero met would give bits
		// that depend on the slicing.
		const r = random(17);
		const pick = (): number => {
			const roll = r();
			return roll < 0.42 ? 0 : roll < 0.84 ? -0 : roll < 0.87 ? NaN : roll < 0.94 ? 1 : -1;
		};
		const count = CHUNK_ROWS + 4000;
		const zeros = { h: Array.from({ length: count }, pick), l: Array.from({ length: count }, pick) };
		const closes = Array.from({ length: count }, pick);
		for (const period of [2, 3, 20, 300]) {
			for (const first of [0, FIRST, 7]) {
				const high = run(highest, { period }, [zeros.h], first)[0]!;
				const low = run(lowest, { period }, [zeros.l], first)[0]!;
				expect([...high]).toEqual(extremeRef(zeros.h, period, true));
				expect([...low]).toEqual(extremeRef(zeros.l, period, false));
			}
		}
		const whole = run(highest, { period: 3 }, [zeros.h])[0]!;
		expect(whole.some(v => Object.is(v, 0)) && whole.some(v => Object.is(v, -0))).toBe(true);
		// The same rows on their own, from every offset within a block and more: the same bits once
		// the window lies inside both.
		const stochasticWhole = run(stochastic, { kPeriod: 5, kSmooth: 1, dPeriod: 2 }, [zeros.h, zeros.l, closes]);
		const lowWhole = run(lowest, { period: 3 }, [zeros.l])[0]!;
		for (const offset of [1, 2, 3, 7, 19, 20, 21, 333]) {
			const from = offset + 40;
			const tail = <T>(list: T[]): T[] => list.slice(offset);
			expect([...run(highest, { period: 3 }, [tail(zeros.h)], offset)[0]!.subarray(40)]).toEqual([
				...whole.subarray(from),
			]);
			expect([...run(lowest, { period: 3 }, [tail(zeros.l)], offset)[0]!.subarray(40)]).toEqual([
				...lowWhole.subarray(from),
			]);
			const part = run(
				stochastic,
				{ kPeriod: 5, kSmooth: 1, dPeriod: 2 },
				[tail(zeros.h), tail(zeros.l), tail(closes)],
				offset,
			);
			expect([...part[0]!.subarray(40)]).toEqual([...stochasticWhole[0]!.subarray(from)]);
			expect([...part[1]!.subarray(40)]).toEqual([...stochasticWhole[1]!.subarray(from)]);
		}
	});

	it('bollinger keeps its digits when the prices of a chunk differ by orders of magnitude', () => {
		const r = random(5);
		const noise = (): number => 1 + (r() - 0.5) * 0.005;
		const cases = {
			// A token that falls from 80 to 0.0001 in a few days of minutes.
			collapse: Array.from({ length: CHUNK_ROWS }, (_, i) => {
				const fallen = Math.min(1, Math.max(0, (i - 1440) / 5000));
				return 80 * Math.exp(-fallen * Math.log(80 / 1e-4)) * noise();
			}),
			// One bar with its decimal point in the wrong place.
			misprint: Array.from({ length: CHUNK_ROWS }, (_, i) => (i === 100 ? 5e8 : 50_000 + r() - 0.5)),
			// Prices that do not move, after some that did.
			flat: Array.from({ length: CHUNK_ROWS }, (_, i) => (i < 3000 ? 1000 * noise() : 0.1)),
		};
		for (const [name, prices] of Object.entries(cases)) {
			const [upper, , lower] = run(bollinger, { period: 20 }, [prices]);
			const [upperRef, , lowerRef] = bollingerRef(prices, 20, 2);
			let worst = 0;
			for (let i = 19; i < prices.length; i++) {
				const width = upperRef![i]! - lowerRef![i]!;
				// A flat window has the width 0 apart from the rounding of the reference's own mean.
				worst = Math.max(worst, Math.abs(upper![i]! - lower![i]! - width) / Math.max(width, 1e-9 * prices[i]!));
			}
			expect({ name, close: worst < 1e-4, worst }).toEqual({ name, close: true, worst });
		}
	});

	it('bollinger gives the same bits however its rows are sliced', () => {
		// Sums taken again along the way must not depend on where a slice starts: one row at a time, as
		// ticks compute them, against a chunk at a time.
		const prices = Array.from({ length: 2000 }, (_, i) => (i % 300 === 7 ? 1e9 : 1 + Math.sin(i) * 1e-3));
		const params = resolveParams(bollinger.params, { period: 20 });
		const lookback = bollinger.lookback(params);
		const compute = (size: number): number[] => {
			const stride = lookback + prices.length;
			const buffer = new Float64Array(4 * stride).fill(NaN);
			buffer.set(prices, lookback);
			const state = new Float64Array(bollinger.stateSize(params));
			for (let i = 0; i < prices.length; i += size) {
				bollinger.kernel(buffer, lookback + i, Math.min(size, prices.length - i), state, lookback, params);
			}
			return Array.from(buffer.subarray(stride));
		};
		expect(compute(1)).toEqual(compute(prices.length));
		expect(compute(37)).toEqual(compute(prices.length));
	});

	it('indicators read an infinite value as a missing one, and go on after it', () => {
		// The highest of a window is infinite with it, and so is the place in its range.
		const others = new Set(['highest', 'lowest', 'stochastic', 'wpr']);
		const columns: Record<string, number[]> = {
			time: data.t,
			high: data.h,
			low: data.l,
			close: data.c,
			volume: data.v,
			hlc3: typical(data),
		};
		for (const definition of BUILTIN_INDICATORS.filter(entry => !others.has(entry.name))) {
			for (const infinity of [Infinity, -Infinity]) {
				const inputs = (value: number): number[][] =>
					definition.inputs.map(name => {
						const column = columns[name]!.slice();
						if (name !== 'time') {
							column[500] = value;
							column[CHUNK_ROWS + 3] = value;
						}
						return column;
					});
				const got = run(definition, {}, inputs(infinity), FIRST);
				run(definition, {}, inputs(NaN), FIRST).forEach((want, o) => {
					const row = want.findIndex((value, i) => !Object.is(value, got[o]![i]));
					expect(`${definition.name}.${o} row ${row}`).toBe(`${definition.name}.${o} row -1`);
				});
			}
		}
	});

	it('rejects parameters out of range', () => {
		expect(() => resolveParams(sma.params, { period: 0 })).toThrow(RangeError);
		expect(() => resolveParams(sma.params, { period: 2.5 })).toThrow(RangeError);
		expect(() => resolveParams(sma.params, { period: Number.NaN })).toThrow(RangeError);
		expect([...resolveParams(macd.params, { slow: 30 })]).toEqual([12, 30, 9]);
	});
});
