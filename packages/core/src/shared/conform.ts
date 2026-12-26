export type Plain = Record<string, unknown>;

export function isPlain(value: unknown): value is Plain {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const LINE_STYLES = ['solid', 'dotted', 'dashed'];
const SCALE_MODES = ['normal', 'logarithmic', 'percentage', 'indexed'];
const ALIGNMENTS = ['left', 'center', 'right'];

/** Values of the options that take one of a few strings, by key; `crosshair.mode` by its path. */
const CHOICES: Readonly<Record<string, readonly string[]>> = {
	theme: ['light', 'dark', 'auto'],
	style: LINE_STYLES,
	lineStyle: LINE_STYLES,
	priceLineStyle: LINE_STYLES,
	lineType: ['simple', 'step'],
	priceFormat: ['plain', 'grouped', 'compact'],
	position: ['left', 'right'],
	horzAlign: ALIGNMENTS,
	vertAlign: ['top', 'center', 'bottom'],
	mode: SCALE_MODES,
	'crosshair.mode': ['normal', 'magnet', 'nearest', 'hidden'],
};

/** Where a value is, for an error: made only when there is one, as most values are right. */
export type Where = () => string;
/** Throws the error for a value that is wrong: where it is, and what it has to be. */
export type Fail = (path: string, reason: string) => never;

/**
 * Copy of `value` with the keys `template` has, each holding a value of the kind it holds there: a
 * finite number, a string (one of its choices, where it has some), a boolean, an array of finite
 * numbers, or an object checked the same way. Keys the template lacks are left out, and so are those
 * it holds null for, which are not saved. A value of another kind throws with `fail`, and is left out
 * without one. `where` says where `value` is, and `parent` is the key it is under. Written into
 * `result` when given, over what it holds.
 */
export function conform(
	value: unknown,
	template: Plain,
	where: Where,
	fail: Fail | null,
	parent = '',
	result: Plain = {},
): Plain {
	if (!isPlain(value)) {
		if (fail !== null) {
			fail(where(), 'must be an object');
		}
		return result;
	}
	// The template's keys, read from the value: a key of the value the template lacks is never looked at.
	for (const key in template) {
		const given = value[key];
		if (given === undefined || !Object.hasOwn(value, key)) {
			continue;
		}
		const model = template[key];
		let kind: string;
		if (typeof model === 'number') {
			if (typeof given === 'number' && Number.isFinite(given)) {
				result[key] = given;
				continue;
			}
			kind = 'a finite number';
		} else if (typeof model === 'string') {
			const choices = CHOICES[key === 'mode' && parent === 'crosshair' ? 'crosshair.mode' : key];
			if (typeof given === 'string' && (choices === undefined || choices.includes(given))) {
				result[key] = given;
				continue;
			}
			kind = choices === undefined ? 'a string' : `one of ${choices.join(', ')}`;
		} else if (typeof model === 'boolean') {
			if (typeof given === 'boolean') {
				result[key] = given;
				continue;
			}
			kind = 'a boolean';
		} else if (Array.isArray(model)) {
			if (Array.isArray(given) && given.every(item => typeof item === 'number' && Number.isFinite(item))) {
				result[key] = [...(given as number[])];
				continue;
			}
			kind = 'an array of finite numbers';
		} else if (isPlain(model)) {
			if (isPlain(given)) {
				result[key] = conform(given, model, () => `${where()}.${key}`, fail, key);
				continue;
			}
			kind = 'an object';
		} else {
			continue;
		}
		if (fail !== null) {
			fail(`${where()}.${key}`, `must be ${kind}`);
		}
	}
	return result;
}
