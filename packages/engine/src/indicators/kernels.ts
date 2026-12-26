// Built-in indicator kernels. Each follows the contract of `IndicatorKernel`: column-major
// buffer (inputs, then outputs), carry rows in front of `offset`, state that is all zeros on a
// fresh start. Only +, -, *, / and Math.sqrt are used, so results are the same bits everywhere.
//
// Averages read a value that is not finite as missing (`v - v` is 0 for every other number). An
// infinity (a custom indicator that divided by zero, say) would stay in a running sum or average for
// good: taken out again it leaves NaN.

/**
 * One step of an exponential moving average seeded with the simple average of its first `period`
 * values. State at `at`: count, sum, average. Returns the average, or NaN during the warm-up and for
 * a missing value (which leaves the state alone).
 */
function emaStep(state: Float64Array, at: number, value: number, period: number, alpha: number): number {
	if (value - value !== 0) {
		return NaN;
	}
	const count = state[at]!;
	if (count < period) {
		const sum = state[at + 1]! + value;
		state[at + 1] = sum;
		state[at] = count + 1;
		if (count + 1 < period) {
			return NaN;
		}
		const average = sum / period;
		state[at + 2] = average;
		// The sum is not needed any more. Clearing it keeps in the state only what later rows depend
		// on, so a recomputation after a prepend can recognize the state it had before.
		state[at + 1] = 0;
		return average;
	}
	const average = state[at + 2]!;
	const next = average + alpha * (value - average);
	state[at + 2] = next;
	return next;
}

/** Wilder's smoothing (an EMA with alpha 1 / period), seeded like `emaStep`. Same state layout. */
function wilderStep(state: Float64Array, at: number, value: number, period: number): number {
	const count = state[at]!;
	if (count < period) {
		const sum = state[at + 1]! + value;
		state[at + 1] = sum;
		state[at] = count + 1;
		if (count + 1 < period) {
			return NaN;
		}
		const average = sum / period;
		state[at + 2] = average;
		state[at + 1] = 0;
		return average;
	}
	const next = (state[at + 2]! * (period - 1) + value) / period;
	state[at + 2] = next;
	return next;
}

/** Simple moving average. Inputs: value. Outputs: value. Params: period. Windowed. */
export function smaKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const stride = buffer.length / 2;
	let sum = state[1]!;
	let missing = state[2]!;
	if (state[0] === 0) {
		// Fresh start: the window of the first row is the carry plus that row.
		sum = 0;
		missing = 0;
		for (let r = offset - carry; r < offset; r++) {
			const v = buffer[r]!;
			if (v - v === 0) {
				sum += v;
			} else {
				missing++;
			}
		}
		state[0] = 1;
	}
	const back = period - 1;
	for (let r = offset, end = offset + length; r < end; r++) {
		const v = buffer[r]!;
		if (v - v === 0) {
			sum += v;
		} else {
			missing++;
		}
		buffer[stride + r] = missing > 0 ? NaN : sum / period;
		const old = buffer[r - back]!;
		if (old - old === 0) {
			sum -= old;
		} else {
			missing--;
		}
	}
	state[1] = sum;
	state[2] = missing;
}

/** Exponential moving average seeded with the simple average of the first `period` values. Cumulative. */
export function emaKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const alpha = 2 / (period + 1);
	const stride = buffer.length / 2;
	for (let r = offset, end = offset + length; r < end; r++) {
		buffer[stride + r] = emaStep(state, 0, buffer[r]!, period, alpha);
	}
}

/**
 * Linearly weighted moving average: the newest value weighs `period`, the oldest 1. Windowed.
 * State: started, sum and weighted sum of the `period - 1` values before the next row, missing count.
 */
export function wmaKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const stride = buffer.length / 2;
	const denominator = (period * (period + 1)) / 2;
	let sum = state[1]!;
	let weighted = state[2]!;
	let missing = state[3]!;
	if (state[0] === 0) {
		sum = 0;
		weighted = 0;
		missing = 0;
		for (let r = offset - carry, weight = 1; r < offset; r++, weight++) {
			const v = buffer[r]!;
			if (v - v === 0) {
				sum += v;
				weighted += weight * v;
			} else {
				missing++;
			}
		}
		state[0] = 1;
	}
	const back = period - 1;
	for (let r = offset, end = offset + length; r < end; r++) {
		let v = buffer[r]!;
		if (v - v !== 0) {
			v = 0;
			missing++;
		}
		const windowSum = sum + v;
		const windowWeighted = weighted + period * v;
		buffer[stride + r] = missing > 0 ? NaN : windowWeighted / denominator;
		let old = buffer[r - back]!;
		if (old - old !== 0) {
			old = 0;
			missing--;
		}
		// Every remaining value loses one unit of weight; the oldest one drops out.
		sum = windowSum - old;
		weighted = windowWeighted - windowSum;
	}
	state[1] = sum;
	state[2] = weighted;
	state[3] = missing;
}

/** Relative strength index with Wilder's smoothing. Cumulative; reads one row back. */
export function rsiKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const stride = buffer.length / 2;
	for (let r = offset, end = offset + length; r < end; r++) {
		const previous = buffer[r - 1]!;
		const current = buffer[r]!;
		if (previous - previous !== 0 || current - current !== 0) {
			buffer[stride + r] = NaN;
			continue;
		}
		const change = current - previous;
		// Gains at 0 and losses at 3, always stepped together.
		const gain = wilderStep(state, 0, change > 0 ? change : 0, period);
		const loss = wilderStep(state, 3, change < 0 ? -change : 0, period);
		if (gain !== gain) {
			buffer[stride + r] = NaN;
		} else if (loss === 0) {
			buffer[stride + r] = 100;
		} else if (gain === 0) {
			buffer[stride + r] = 0;
		} else {
			buffer[stride + r] = 100 - 100 / (1 + gain / loss);
		}
	}
}

/**
 * Moving average convergence divergence. Inputs: value. Outputs: macd (fast EMA minus slow EMA),
 * signal (EMA of macd), histogram (macd minus signal). Params: fast, slow, signal. Cumulative.
 */
export function macdKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const fast = params[0]!;
	const slow = params[1]!;
	const signal = params[2]!;
	const fastAlpha = 2 / (fast + 1);
	const slowAlpha = 2 / (slow + 1);
	const signalAlpha = 2 / (signal + 1);
	const stride = buffer.length / 4;
	for (let r = offset, end = offset + length; r < end; r++) {
		const v = buffer[r]!;
		const macd = emaStep(state, 0, v, fast, fastAlpha) - emaStep(state, 3, v, slow, slowAlpha);
		const line = emaStep(state, 6, macd, signal, signalAlpha);
		buffer[stride + r] = macd;
		buffer[2 * stride + r] = line;
		buffer[3 * stride + r] = macd - line;
	}
}

/** Share of the largest sum of squares held below which a variance has lost too many digits. */
const VARIANCE_PRECISION = 1e-7;

/**
 * Bollinger bands: the simple average plus and minus `multiplier` population standard deviations.
 * Outputs: upper, middle, lower. Windowed. Sums are kept relative to a value of the window (the
 * first one seen after a fresh start), which keeps the variance accurate for large prices.
 *
 * A running sum keeps the rounding errors of the largest values that went through it. After a price
 * collapsed, or one bar was off by orders of magnitude, they can be larger than the variance of the
 * window, and the bands would be made of them until the next chunk. When the variance is that small
 * next to the largest sum of squares since, the sums are taken from the window again, around a value
 * in it. Then the variance is at least 1 / period of the sum, so this happens at most once per
 * window however the prices move.
 *
 * State: started, has shift, shift, sum, sum of squares, missing count, largest sum of squares.
 */
export function bollingerKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const multiplier = params[1]!;
	const stride = buffer.length / 4;
	let hasShift = state[1]!;
	let shift = state[2]!;
	let sum = state[3]!;
	let squares = state[4]!;
	let missing = state[5]!;
	let largest = state[6]!;
	if (state[0] === 0) {
		hasShift = 0;
		shift = 0;
		sum = 0;
		squares = 0;
		missing = 0;
		largest = 0;
		for (let r = offset - carry; r < offset; r++) {
			const v = buffer[r]!;
			if (v - v !== 0) {
				missing++;
				continue;
			}
			if (hasShift === 0) {
				hasShift = 1;
				shift = v;
			}
			const d = v - shift;
			sum += d;
			squares += d * d;
		}
		state[0] = 1;
	}
	const back = period - 1;
	for (let r = offset, end = offset + length; r < end; r++) {
		const v = buffer[r]!;
		if (v - v === 0) {
			if (hasShift === 0) {
				hasShift = 1;
				shift = v;
			}
			const d = v - shift;
			sum += d;
			squares += d * d;
		} else {
			missing++;
		}
		if (missing > 0) {
			buffer[stride + r] = NaN;
			buffer[2 * stride + r] = NaN;
			buffer[3 * stride + r] = NaN;
		} else {
			if (squares > largest) {
				largest = squares;
			}
			let mean = sum / period;
			let variance = squares / period - mean * mean;
			if (largest > 0 && variance * period < largest * VARIANCE_PRECISION) {
				shift = v;
				sum = 0;
				squares = 0;
				for (let k = r - back; k <= r; k++) {
					const d = buffer[k]! - shift;
					sum += d;
					squares += d * d;
				}
				largest = squares;
				mean = sum / period;
				variance = squares / period - mean * mean;
			}
			if (variance < 0) {
				variance = 0;
			}
			const middle = shift + mean;
			const width = multiplier * Math.sqrt(variance);
			buffer[stride + r] = middle + width;
			buffer[2 * stride + r] = middle;
			buffer[3 * stride + r] = middle - width;
		}
		const old = buffer[r - back]!;
		if (old - old === 0) {
			const d = old - shift;
			sum -= d;
			squares -= d * d;
		} else {
			missing--;
		}
	}
	state[1] = hasShift;
	state[2] = shift;
	state[3] = sum;
	state[4] = squares;
	state[5] = missing;
	state[6] = largest;
}

/** The true range of a bar: from the previous close, if there is one, to the farther of high and low. */
function trueRange(high: number, low: number, previous: number): number {
	let range = high - low;
	if (previous - previous === 0) {
		const up = high > previous ? high - previous : previous - high;
		const down = low > previous ? low - previous : previous - low;
		if (up > range) {
			range = up;
		}
		if (down > range) {
			range = down;
		}
	}
	return range;
}

/**
 * Average true range with Wilder's smoothing. Inputs: high, low, close. Cumulative; reads the
 * previous close. Without one (the first bar, or after a gap) the range is high minus low.
 */
export function atrKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const stride = buffer.length / 4;
	const out = 3 * stride;
	for (let r = offset, end = offset + length; r < end; r++) {
		const high = buffer[r]!;
		const low = buffer[stride + r]!;
		if (high - high !== 0 || low - low !== 0) {
			buffer[out + r] = NaN;
			continue;
		}
		buffer[out + r] = wilderStep(state, 0, trueRange(high, low, buffer[2 * stride + r - 1]!), period);
	}
}

// Rolling extremes with the van Herk/Gil-Werman algorithm: rows are cut into blocks of the window
// length, and the extreme of a window is the larger of the suffix extreme of the block where it
// starts and the prefix extreme of the block where it ends. Three passes, O(1) per row and O(window)
// for a single row; maxima and minima are exact, so the result does not depend on how rows are
// sliced, and the kernels need no state.

/** Scratch reused across calls (the engine runs one kernel at a time). */
let prefixScratch: Float64Array = new Float64Array(0);
let suffixScratch: Float64Array = new Float64Array(0);
let rawScratch: Float64Array = new Float64Array(0);
let lineScratch: Float64Array = new Float64Array(0);

function scratch(array: Float64Array, size: number): Float64Array {
	return array.length >= size ? array : new Float64Array(Math.max(size, array.length * 2, 1024));
}

/**
 * Writes the highest (or lowest) of `buffer[base + j]` over `j` in `[i - window + 1, i]` to
 * `out[target + i - from]`, for every `i` in `[from, to)`. Rows from `from - window + 1` on must be in
 * the buffer. Missing values are skipped: a window of only missing values gives an infinity, and
 * callers that output NaN for windows with missing values check for them themselves.
 */
function rollingExtreme(
	buffer: Float64Array,
	base: number,
	from: number,
	to: number,
	window: number,
	max: boolean,
	out: Float64Array,
	target: number,
): void {
	const start = from - window + 1;
	const size = to - start;
	prefixScratch = scratch(prefixScratch, size);
	suffixScratch = scratch(suffixScratch, size);
	const prefix = prefixScratch;
	const suffix = suffixScratch;
	// Minima are the maxima of the negated values (negation is exact), so one loop serves both.
	const sign = max ? 1 : -1;
	const at = base + start;
	for (let block = 0; block < size; block += window) {
		const end = block + window < size ? block + window : size;
		let running = -Infinity;
		for (let j = block; j < end; j++) {
			const v = sign * buffer[at + j]!;
			if (v === v) {
				running = Math.max(running, v);
			}
			prefix[j] = running;
		}
		running = -Infinity;
		for (let j = end - 1; j >= block; j--) {
			const v = sign * buffer[at + j]!;
			if (v === v) {
				running = Math.max(running, v);
			}
			suffix[j] = running;
		}
	}
	const lag = window - 1;
	for (let i = from - start, k = target, end = to - start; i < end; i++, k++) {
		const a = suffix[i - lag]!;
		const b = prefix[i]!;
		out[k] = sign * Math.max(a, b);
	}
}

/**
 * Highest or lowest value over the last `period` rows, NaN while any of them is missing (and in
 * the warm-up, whose carry rows are NaN). Stateless.
 */
function extremeKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	carry: number,
	params: Float64Array,
	max: boolean,
): void {
	const period = params[0]!;
	const stride = buffer.length / 2;
	const end = offset + length;
	rollingExtreme(buffer, 0, offset, end, period, max, buffer, stride + offset);
	let missing = -Infinity;
	for (let r = offset - carry; r < end; r++) {
		if (buffer[r] !== buffer[r]) {
			missing = r;
		}
		if (r >= offset && missing > r - period) {
			buffer[stride + r] = NaN;
		}
	}
}

export function highestKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	_state: Float64Array,
	carry: number,
	params: Float64Array,
): void {
	extremeKernel(buffer, offset, length, carry, params, true);
}

export function lowestKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	_state: Float64Array,
	carry: number,
	params: Float64Array,
): void {
	extremeKernel(buffer, offset, length, carry, params, false);
}

/**
 * Stochastic oscillator. Inputs: high, low, close. Outputs: k (the close's position in the range of
 * the last `kPeriod` bars, 0 to 100, averaged over `kSmooth` bars) and d (k averaged over `dPeriod`
 * bars). A range of zero leaves k undefined. Windowed and stateless: the averages are summed from
 * their window in order every row, so their bits do not depend on how rows are sliced.
 */
export function stochasticKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	_state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const kPeriod = params[0]!;
	const kSmooth = params[1]!;
	const dPeriod = params[2]!;
	const stride = buffer.length / 5;
	const end = offset + length;
	// Raw values are needed from here on, for the averages of the first rows.
	const from = offset - (kSmooth - 1) - (dPeriod - 1);
	const rows = end - from;
	rawScratch = scratch(rawScratch, 2 * rows);
	lineScratch = scratch(lineScratch, rows);
	const raw = rawScratch;
	const line = lineScratch;
	rollingExtreme(buffer, 0, from, end, kPeriod, true, raw, 0);
	rollingExtreme(buffer, stride, from, end, kPeriod, false, raw, rows);
	let missing = -Infinity;
	for (let r = from - kPeriod + 1; r < end; r++) {
		if (buffer[r] !== buffer[r] || buffer[stride + r] !== buffer[stride + r]) {
			missing = r;
		}
		if (r >= from) {
			const k = r - from;
			const close = buffer[2 * stride + r]!;
			const highest = raw[k]!;
			const lowest = raw[rows + k]!;
			let value = (100 * (close - lowest)) / (highest - lowest);
			if (missing > r - kPeriod || value !== value || value === Infinity || value === -Infinity) {
				value = NaN;
			}
			raw[k] = value;
		}
	}
	// k from the raw values, d from k: each a mean of its window, NaN if any value in it is.
	const kFrom = from + kSmooth - 1;
	for (let r = kFrom; r < end; r++) {
		let sum = 0;
		for (let j = r - kSmooth + 1; j <= r; j++) {
			sum += raw[j - from]!;
		}
		line[r - from] = sum / kSmooth;
	}
	for (let r = offset; r < end; r++) {
		let sum = 0;
		for (let j = r - dPeriod + 1; j <= r; j++) {
			sum += line[j - from]!;
		}
		buffer[3 * stride + r] = line[r - from]!;
		buffer[4 * stride + r] = sum / dPeriod;
	}
}

/**
 * Volume-weighted average price of the typical price (high + low + close) / 3, restarting at every
 * multiple of `anchor` milliseconds of bar time (UTC days by default; 0 never restarts), `offset`
 * milliseconds later. Inputs: high, low, close, volume, time. Params: anchor, offset. Cumulative.
 * State: started, period, price times volume, volume.
 */
export function vwapKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const anchor = params[0]!;
	const offsetTime = params[1]!;
	const stride = buffer.length / 6;
	let period = state[1]!;
	let weighted = state[2]!;
	let volume = state[3]!;
	for (let r = offset, end = offset + length; r < end; r++) {
		const time = buffer[4 * stride + r]!;
		const current = anchor > 0 ? Math.floor((time - offsetTime) / anchor) : 0;
		if (state[0] === 0 || current !== period) {
			state[0] = 1;
			period = current;
			weighted = 0;
			volume = 0;
		}
		const typical = (buffer[r]! + buffer[stride + r]! + buffer[2 * stride + r]!) / 3;
		const v = buffer[3 * stride + r]!;
		if (typical - typical === 0 && v - v === 0) {
			weighted += typical * v;
			volume += v;
			buffer[5 * stride + r] = volume > 0 ? weighted / volume : NaN;
		} else {
			buffer[5 * stride + r] = NaN;
		}
	}
	state[1] = period;
	state[2] = weighted;
	state[3] = volume;
}

/**
 * On-balance volume: a running sum of volume, added when the close is above the one before and taken
 * away when it is below. The first bar counts as 0. Inputs: close, volume. Cumulative; a missing bar
 * is left out, and the next close compares with the last one there was. State: started, sum,
 * previous close.
 */
export function obvKernel(buffer: Float64Array, offset: number, length: number, state: Float64Array): void {
	const stride = buffer.length / 3;
	let total = state[1]!;
	let previous = state[2]!;
	for (let r = offset, end = offset + length; r < end; r++) {
		const close = buffer[r]!;
		const volume = buffer[stride + r]!;
		if (close - close !== 0 || volume - volume !== 0) {
			buffer[2 * stride + r] = NaN;
			continue;
		}
		if (state[0] === 0) {
			state[0] = 1;
		} else if (close > previous) {
			total += volume;
		} else if (close < previous) {
			total -= volume;
		}
		previous = close;
		buffer[2 * stride + r] = total;
	}
	state[1] = total;
	state[2] = previous;
}

/**
 * Commodity channel index: how far a value is from the simple average of its window, in units of
 * 0.015 mean absolute deviations. Inputs: value (the typical price by default). Windowed and
 * stateless: the deviations are from another average in every row, so each takes a pass over its
 * window. Undefined where nothing deviates.
 */
export function cciKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	_state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const stride = buffer.length / 2;
	for (let r = offset, end = offset + length; r < end; r++) {
		const from = r - period + 1;
		// Relative to a value of the window, equal values deviate by exactly 0.
		const base = buffer[from]!;
		let sum = 0;
		for (let k = from; k <= r; k++) {
			sum += buffer[k]! - base;
		}
		const mean = sum / period;
		let deviation = 0;
		for (let k = from; k <= r; k++) {
			const d = buffer[k]! - base - mean;
			// One instruction, where a comparison is a branch that prices mispredict.
			deviation += Math.max(d, -d);
		}
		const value = (buffer[r]! - base - mean) / ((0.015 * deviation) / period);
		buffer[stride + r] = value - value === 0 ? value : NaN;
	}
}

/**
 * Average directional index with Wilder's smoothing. Inputs: high, low, close. Outputs: adx, plusDi
 * and minusDi. Params: period of the directional indicators, period of the average of their
 * index. Cumulative; reads the bar before, so the first bar, and one after a gap, is left out.
 *
 * The movement up is how far the high rose, when that is more than the low fell, and the other way
 * round; each is smoothed and divided by the smoothed true range. Without any range both are 0, and
 * without any movement so is the index. State: averages of range, up, down and index.
 */
export function adxKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const smoothing = params[1]!;
	const stride = buffer.length / 6;
	for (let r = offset, end = offset + length; r < end; r++) {
		const high = buffer[r]!;
		const low = buffer[stride + r]!;
		const highBefore = buffer[r - 1]!;
		const lowBefore = buffer[stride + r - 1]!;
		const closeBefore = buffer[2 * stride + r - 1]!;
		const all = high + low + highBefore + lowBefore + closeBefore;
		let adx = NaN;
		let plus = NaN;
		let minus = NaN;
		if (all - all === 0) {
			const up = high - highBefore;
			const down = lowBefore - low;
			// The three are always stepped together.
			const range = wilderStep(state, 0, trueRange(high, low, closeBefore), period);
			const rise = wilderStep(state, 3, up > down && up > 0 ? up : 0, period);
			const fall = wilderStep(state, 6, down > up && down > 0 ? down : 0, period);
			if (range === range) {
				plus = range > 0 ? (100 * rise) / range : 0;
				minus = range > 0 ? (100 * fall) / range : 0;
				const apart = plus > minus ? plus - minus : minus - plus;
				const sum = plus + minus;
				adx = wilderStep(state, 9, sum > 0 ? (100 * apart) / sum : 0, smoothing);
			}
		}
		buffer[3 * stride + r] = adx;
		buffer[4 * stride + r] = plus;
		buffer[5 * stride + r] = minus;
	}
}

/**
 * Supertrend: a stop `multiplier` average true ranges from the middle of the bar, which only moves
 * with the trend and changes sides when a bar closes beyond it. Inputs: high, low, close. Outputs:
 * up (the stop below the price in a rising trend) and down (the one above it in a falling trend);
 * the other one is missing. Params: period of the average true range (Wilder's), multiplier.
 *
 * Both bands are followed all the time: one moves toward the price, and away from it only after a
 * bar closed beyond it. The first bar with an average true range counts as falling. Cumulative;
 * reads the previous close. State: average true range, lower band, upper band, side (1 rising, -1
 * falling, 0 before the first), close of the last bar there was.
 */
export function supertrendKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const multiplier = params[1]!;
	const stride = buffer.length / 5;
	for (let r = offset, end = offset + length; r < end; r++) {
		const high = buffer[r]!;
		const low = buffer[stride + r]!;
		const close = buffer[2 * stride + r]!;
		const all = high + low + close;
		let up = NaN;
		let down = NaN;
		if (all - all === 0) {
			const range = wilderStep(state, 0, trueRange(high, low, buffer[2 * stride + r - 1]!), period);
			if (range === range) {
				const middle = (high + low) / 2;
				let lower = middle - multiplier * range;
				let upper = middle + multiplier * range;
				let side = state[5]!;
				if (side === 0) {
					side = -1;
				} else {
					const before = state[6]!;
					if (lower < state[3]! && before >= state[3]!) {
						lower = state[3]!;
					}
					if (upper > state[4]! && before <= state[4]!) {
						upper = state[4]!;
					}
					if (side < 0 && close > upper) {
						side = 1;
					} else if (side > 0 && close < lower) {
						side = -1;
					}
				}
				state[3] = lower;
				state[4] = upper;
				state[5] = side;
				if (side > 0) {
					up = lower;
				} else {
					down = upper;
				}
			}
			state[6] = close;
		}
		buffer[3 * stride + r] = up;
		buffer[4 * stride + r] = down;
	}
}

/**
 * Parabolic SAR (stop and reverse) after Wilder: a stop that closes in on the price by a share of
 * its distance to the extreme of the trend. The share starts at `start`, grows by `increment` with
 * every new extreme up to `maximum`, and the trend turns when a bar reaches the stop, which then
 * starts from the extreme. The stop never lies inside the two bars before.
 *
 * Inputs: high, low, close (the first trend is up when the second bar closes above the first).
 * Params: start, increment, maximum. Cumulative; a missing bar is left out. State: bars seen (up to
 * 2), direction, stop, extreme, share, high and low of the last bar and of the one before, close of
 * the last bar.
 */
export function sarKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const start = params[0]!;
	const increment = params[1]!;
	const maximum = params[2]!;
	const stride = buffer.length / 4;
	for (let r = offset, end = offset + length; r < end; r++) {
		const high = buffer[r]!;
		const low = buffer[stride + r]!;
		const close = buffer[2 * stride + r]!;
		const all = high + low + close;
		if (all - all !== 0) {
			buffer[3 * stride + r] = NaN;
			continue;
		}
		const seen = state[0]!;
		const high1 = state[5]!;
		const low1 = state[6]!;
		if (seen === 0) {
			buffer[3 * stride + r] = NaN;
		} else {
			let turned = false;
			if (seen === 1) {
				const rising = close > state[9]!;
				state[1] = rising ? 1 : -1;
				state[2] = rising ? low1 : high1;
				state[3] = rising ? high : low;
				state[4] = start;
				turned = true;
			}
			let extreme = state[3]!;
			let stop = state[2]! + state[4]! * (extreme - state[2]!);
			if (state[1]! > 0 ? stop > low : stop < high) {
				// The new trend starts from the extreme of the old one, or of this bar if it went further.
				const falls = state[1]! > 0;
				stop = falls ? (high > extreme ? high : extreme) : low < extreme ? low : extreme;
				extreme = falls ? low : high;
				state[1] = falls ? -1 : 1;
				state[4] = start;
				turned = true;
			}
			const rising = state[1]! > 0;
			if (!turned && (rising ? high > extreme : low < extreme)) {
				extreme = rising ? high : low;
				const share = state[4]! + increment;
				state[4] = share < maximum ? share : maximum;
			}
			if (rising ? low1 < stop : high1 > stop) {
				stop = rising ? low1 : high1;
			}
			if (seen === 2 && (rising ? state[8]! < stop : state[7]! > stop)) {
				stop = rising ? state[8]! : state[7]!;
			}
			state[2] = stop;
			state[3] = extreme;
			buffer[3 * stride + r] = stop;
		}
		state[0] = seen < 2 ? seen + 1 : 2;
		state[7] = high1;
		state[8] = low1;
		state[5] = high;
		state[6] = low;
		state[9] = close;
	}
}

/**
 * Keltner channels: an exponential average plus and minus `multiplier` average true ranges. Inputs:
 * value (averaged; the close by default), high, low, close. Outputs: upper, middle, lower. Params:
 * period of the average, multiplier, period of the average true range (Wilder's). Cumulative;
 * reads the previous close. State: average, average true range.
 */
export function keltnerKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const multiplier = params[1]!;
	const rangePeriod = params[2]!;
	const alpha = 2 / (period + 1);
	const stride = buffer.length / 7;
	for (let r = offset, end = offset + length; r < end; r++) {
		const high = buffer[stride + r]!;
		const low = buffer[2 * stride + r]!;
		const bar = high + low;
		const middle = emaStep(state, 0, buffer[r]!, period, alpha);
		const range =
			bar - bar === 0 ? wilderStep(state, 3, trueRange(high, low, buffer[3 * stride + r - 1]!), rangePeriod) : NaN;
		buffer[4 * stride + r] = middle + multiplier * range;
		buffer[5 * stride + r] = middle;
		buffer[6 * stride + r] = middle - multiplier * range;
	}
}

/**
 * Money flow index: the share, 0 to 100, of the money (price times volume) of the last `period` bars
 * that changed hands at a rising price. Inputs: price (the typical price by default), volume. A
 * bar at the same price as the one before counts for neither side, and a window of only such bars
 * has no index. Windowed and stateless: the two sums are taken from the window in every row, since
 * a running one would leave rounding errors where a side is empty and its sum should be 0.
 */
export function mfiKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	_state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const stride = buffer.length / 3;
	const end = offset + length;
	const from = offset - period + 1;
	// The money of every bar, by side: rising first, falling behind it.
	const rows = end - from;
	rawScratch = scratch(rawScratch, 2 * rows);
	const flows = rawScratch;
	for (let r = from, k = 0; r < end; r++, k++) {
		const price = buffer[r]!;
		const change = price - buffer[r - 1]!;
		const flow = change - change === 0 ? price * buffer[stride + r]! : NaN;
		// 0 for the other side, and still NaN for a missing bar.
		flows[k] = change > 0 ? flow : flow - flow;
		flows[rows + k] = change < 0 ? flow : 0;
	}
	for (let r = offset; r < end; r++) {
		let up = 0;
		let down = 0;
		for (let k = r - offset, last = k + period; k < last; k++) {
			up += flows[k]!;
			down += flows[rows + k]!;
		}
		const value = (100 * up) / (up + down);
		buffer[2 * stride + r] = value - value === 0 ? value : NaN;
	}
}

/**
 * Williams %R: how far the close lies below the highest high of the last `period` bars, as a share of
 * their range, from 0 at the top to -100 at the bottom. Inputs: high, low, close. A range of zero
 * leaves it undefined. Windowed and stateless, as the rolling extremes are.
 */
export function wprKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	_state: Float64Array,
	carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const stride = buffer.length / 4;
	const end = offset + length;
	const out = 3 * stride;
	rawScratch = scratch(rawScratch, length);
	const lows = rawScratch;
	rollingExtreme(buffer, 0, offset, end, period, true, buffer, out + offset);
	rollingExtreme(buffer, stride, offset, end, period, false, lows, 0);
	let missing = -Infinity;
	for (let r = offset - carry; r < end; r++) {
		if (buffer[r] !== buffer[r] || buffer[stride + r] !== buffer[stride + r]) {
			missing = r;
		}
		if (r >= offset) {
			const highest = buffer[out + r]!;
			const value = (100 * (buffer[2 * stride + r]! - highest)) / (highest - lows[r - offset]!);
			buffer[out + r] = missing > r - period || value - value !== 0 ? NaN : value;
		}
	}
}

/**
 * Rate of change: how much a value differs from the one `period` rows back, in percent of that one.
 * Undefined where that is 0. Inputs: value. Windowed and stateless.
 */
export function rocKernel(
	buffer: Float64Array,
	offset: number,
	length: number,
	_state: Float64Array,
	_carry: number,
	params: Float64Array,
): void {
	const period = params[0]!;
	const stride = buffer.length / 2;
	for (let r = offset, end = offset + length; r < end; r++) {
		const before = buffer[r - period]!;
		const value = (100 * (buffer[r]! - before)) / before;
		buffer[stride + r] = value - value === 0 ? value : NaN;
	}
}
