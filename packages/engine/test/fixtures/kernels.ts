// Indicators as applications write them, with the kinds of state that decide where a recomputation
// may stop: one that comes back to what it was, one that hardly ever does, one that never does, and
// none at all. They compute by the contract of `IndicatorKernel` and in no way the engine relies on
// beyond it.
import { type IndicatorDefinition, defineIndicator } from '@lumen-ticks/engine';

/** Trailing stop: follows the high, flips below it and follows the low. Reads two rows back. */
export const trail: IndicatorDefinition = defineIndicator({
	name: 'test-trail',
	inputs: ['high', 'low'],
	outputs: [{ name: 'stop' }, { name: 'side', style: 'histogram' }],
	params: [{ name: 'distance', default: 20, min: 0 }],
	stateSize: () => 2,
	lookback: () => 2,
	warmup: () => 2,
	kernel(buffer, offset, length, state, _carry, params) {
		const stride = buffer.length / 4;
		const distance = params[0]!;
		for (let r = offset; r < offset + length; r++) {
			const high = Math.max(buffer[r]!, buffer[r - 1]!, buffer[r - 2]!);
			const low = Math.min(buffer[stride + r]!, buffer[stride + r - 1]!, buffer[stride + r - 2]!);
			if (high === high && low === low) {
				if (state[0] === 0) {
					state[0] = 1;
					state[1] = high - distance;
				} else if (state[0] === 1) {
					state[1] = Math.max(state[1]!, high - distance);
					if (low < state[1]!) {
						state[0] = -1;
						state[1] = low + distance;
					}
				} else {
					state[1] = Math.min(state[1]!, low + distance);
					if (high > state[1]!) {
						state[0] = 1;
						state[1] = high - distance;
					}
				}
			}
			buffer[2 * stride + r] = state[0] === 0 ? NaN : state[1]!;
			buffer[3 * stride + r] = state[0]!;
		}
	},
});

/** Mean of every value since the first bar: its count of bars never comes back to what it was. */
export const mean: IndicatorDefinition = defineIndicator({
	name: 'test-mean',
	inputs: ['close'],
	outputs: [{ name: 'value' }],
	params: [],
	stateSize: () => 2,
	lookback: () => 0,
	warmup: () => 0,
	kernel(buffer, offset, length, state) {
		const stride = buffer.length / 2;
		for (let r = offset; r < offset + length; r++) {
			const value = buffer[r]!;
			if (value === value) {
				state[0] = state[0]! + 1;
				state[1] = state[1]! + value;
			}
			buffer[stride + r] = state[1]! / state[0]!;
		}
	},
});

/** Values up to the previous one in the last `period`, counted in a state rebuilt from the carry. Windowed. */
export const rises: IndicatorDefinition = defineIndicator({
	name: 'test-rises',
	inputs: ['close'],
	outputs: [{ name: 'value' }],
	params: [{ name: 'period', default: 30, min: 1, integer: true }],
	windowed: true,
	stateSize: () => 2,
	lookback: params => params[0]!,
	warmup: () => 0,
	kernel(buffer, offset, length, state, carry, params) {
		const period = params[0]!;
		const stride = buffer.length / 2;
		const rise = (r: number): number => (buffer[r]! >= buffer[r - 1]! ? 1 : 0);
		if (state[0] === 0) {
			state[0] = 1;
			for (let r = offset - carry + 1; r < offset; r++) {
				state[1] = state[1]! + rise(r);
			}
		}
		for (let r = offset; r < offset + length; r++) {
			state[1] = state[1]! + rise(r);
			buffer[stride + r] = state[1]!;
			if (r - period + 1 > offset - carry) {
				state[1] = state[1]! - rise(r - period + 1);
			}
		}
	},
});

/** Change over `period` bars: windowed, without state, and with a window as long as asked for. */
export const change: IndicatorDefinition = defineIndicator({
	name: 'test-change',
	inputs: ['close'],
	outputs: [{ name: 'value' }],
	params: [{ name: 'period', default: 2000, min: 1, integer: true }],
	windowed: true,
	stateSize: () => 0,
	lookback: params => params[0]!,
	warmup: params => params[0]!,
	kernel(buffer, offset, length, _state, carry) {
		const stride = buffer.length / 2;
		for (let r = offset; r < offset + length; r++) {
			buffer[stride + r] = buffer[r]! - buffer[r - carry]!;
		}
	},
});

export default [trail, mean, rises, change];
