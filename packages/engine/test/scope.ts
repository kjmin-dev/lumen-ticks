/**
 * How far the slow suites look.
 *
 * Pull requests and local runs take the default: fixed seeds, chosen so that each suite still takes
 * every path it checks, and the cases most likely to break. The nightly workflow sets
 * `LUMEN_TEST_SCOPE=nightly` for wider seed ranges and full matrices. `FUZZ_SEEDS=first..last` runs
 * exactly those seeds in every fuzz suite, to reproduce a failure or to look further.
 */
export const nightly = process.env.LUMEN_TEST_SCOPE === 'nightly';

/** Whole numbers from `first` to `last`, both included. */
function span(first: number, last: number): number[] {
	return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
}

/**
 * The seeds a fuzz suite runs: `FUZZ_SEEDS` when set; `1..nightlyLast` at night (which must hold
 * every seed of `fixed`); otherwise `fixed`.
 */
export function fuzzSeeds(fixed: readonly number[], nightlyLast: number): number[] {
	const range = /^(\d+)\.\.(\d+)$/.exec(process.env.FUZZ_SEEDS ?? '');
	if (range !== null) {
		return span(Number(range[1]), Number(range[2]));
	}
	return nightly ? span(1, Math.max(nightlyLast, ...fixed)) : [...fixed];
}

/** A test timeout that grows with the seeds it runs: `perSeed` ms each, and never under `least`. */
export function seedTimeout(seeds: readonly number[], perSeed: number, least = 60_000): number {
	return Math.max(least, seeds.length * perSeed);
}
