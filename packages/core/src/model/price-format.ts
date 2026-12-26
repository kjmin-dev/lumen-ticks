/**
 * How the labels of a series write its prices:
 *
 * - `plain` (default): `12345.60`.
 * - `grouped`: `12,345.60`, with the separators of `localization.locale` if one is set.
 * - `compact`: `12.3K`, `4.56M`, `1.2B`, `7T`, for volumes and market values; in the units of
 *   `localization.locale` if one is set (`1.2만` in Korean).
 */
export type PriceFormat = 'plain' | 'grouped' | 'compact';

/** What a `PriceFormatter` is told of the price it formats. */
export interface PriceFormatInfo {
	/** Id of the price scale the label is for. */
	scaleId: string;
	/** Tick size of the series, 0 without one (see `SeriesOptionsCommon.minMove`). */
	minMove: number;
	/** Decimals the built-in format would show. */
	decimals: number;
	format: PriceFormat;
}

/**
 * Writes a price, rounded to the tick size, on the price axes, value labels, the crosshair, price
 * lines, drawings and the text for screen readers. Called for every label that is made, so it
 * should be quick; the values of percentage and indexed scales are not prices and never get here.
 */
export type PriceFormatter = (price: number, info: PriceFormatInfo) => string;

const UNITS: readonly (readonly [number, string])[] = [
	[1e12, 'T'],
	[1e9, 'B'],
	[1e6, 'M'],
	[1e3, 'K'],
];

/** Significant digits a compact label has when no tick step says how many tell its neighbors apart. */
const COMPACT_DIGITS = 3;

const formats = new Map<string, Intl.NumberFormat>();

function localized(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
	const key = `${locale}|${options.notation ?? ''}|${options.minimumFractionDigits ?? ''}|${options.maximumFractionDigits ?? ''}|${options.maximumSignificantDigits ?? ''}`;
	let format = formats.get(key);
	if (format === undefined) {
		if (formats.size >= 64) {
			formats.clear();
		}
		format = new Intl.NumberFormat(locale, options);
		formats.set(key, format);
	}
	return format;
}

/** `value` with `decimals` decimals, without a sign on a value that rounds to zero. */
export function fixed(value: number, decimals: number): string {
	return (Math.abs(value) < 0.5 * 10 ** -decimals ? 0 : value).toFixed(decimals);
}

/** `value` with `decimals` decimals and thousands separators, those of `locale` if it is not empty. */
export function grouped(value: number, decimals: number, locale: string): string {
	if (locale !== '') {
		const shown = Math.abs(value) < 0.5 * 10 ** -decimals ? 0 : value;
		return localized(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(shown);
	}
	const text = fixed(value, decimals);
	const point = text.indexOf('.');
	const end = point < 0 ? text.length : point;
	const start = text.startsWith('-') ? 1 : 0;
	let result = text.slice(end);
	let i = end;
	for (; i - start > 3; i -= 3) {
		result = `,${text.slice(i - 3, i)}${result}`;
	}
	return text.slice(0, i) + result;
}

/**
 * `value` in thousands, millions and so on. `step` is the distance to the neighboring label, whose
 * text has to differ, or 0 for a label on its own, which gets three digits.
 */
export function compact(value: number, step: number, locale: string): string {
	const size = Math.abs(value);
	if (locale !== '') {
		const digits =
			step > 0 && size > 0 ? Math.min(15, Math.max(1, Math.ceil(Math.log10(size / step) + 1e-9) + 1)) : COMPACT_DIGITS;
		return localized(locale, { notation: 'compact', maximumSignificantDigits: digits }).format(value);
	}
	let unit = UNITS.length;
	while (unit > 0 && size >= UNITS[unit - 1]![0]) {
		unit--;
	}
	for (;;) {
		const [divisor, suffix] = UNITS[unit] ?? [1, ''];
		const scaled = value / divisor;
		const whole = Math.max(1, Math.floor(Math.log10(Math.max(1, Math.abs(scaled)))) + 1);
		const decimals =
			step > 0
				? Math.min(8, Math.max(0, Math.ceil(-Math.log10(step / divisor) - 1e-9)))
				: Math.max(0, COMPACT_DIGITS - whole);
		const text = fixed(scaled, decimals);
		// 999.96K rounds to 1000.0K, which is 1M.
		if (unit > 0 && Math.abs(Number(text)) >= 1000) {
			unit--;
			continue;
		}
		return (text.includes('.') ? text.replace(/\.?0+$/, '') : text) + suffix;
	}
}
