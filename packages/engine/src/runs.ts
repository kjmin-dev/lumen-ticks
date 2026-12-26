/** Rows changed by a command, as `[from, to)` pairs of numbers in one list. */
export interface Runs {
	runs: number[];
	/** Position in `runs` of the run touched last. */
	run: number;
}

/**
 * Most numbers in a list of runs that is searched for the one a row extends. A batch rarely touches
 * more than a few places; one that corrects thousands of bars would search thousands of runs for
 * each of them.
 */
const SEARCHED = 64;

/**
 * Adds row `index` to the runs. A row next to a run extends it, unless there are very many: then
 * the row starts a run of its own, and `mergeRuns` joins them.
 */
export function markDirty(state: Runs, index: number): void {
	const runs = state.runs;
	// Ticks nearly always touch the run touched last, so that one is tried first.
	let r = state.run;
	if (r >= runs.length || index < runs[r]! - 1 || index > runs[r + 1]!) {
		const searched = runs.length <= SEARCHED ? runs.length : 0;
		for (r = 0; r < searched; r += 2) {
			if (index >= runs[r]! - 1 && index <= runs[r + 1]!) {
				break;
			}
		}
		if (r >= searched) {
			state.run = runs.length;
			runs.push(index, index + 1);
			return;
		}
		state.run = r;
	}
	if (index < runs[r]!) {
		runs[r] = index;
	} else if (index >= runs[r + 1]!) {
		runs[r + 1] = index + 1;
	}
}

/**
 * Sorts the runs and joins those that touch, once a batch is through and if there were too many to
 * keep apart on the way. Below that they stay as they are, in the order they were made.
 */
export function mergeRuns(state: Runs): void {
	const runs = state.runs;
	if (runs.length <= SEARCHED) {
		return;
	}
	const pairs: [number, number][] = [];
	for (let r = 0; r < runs.length; r += 2) {
		pairs.push([runs[r]!, runs[r + 1]!]);
	}
	pairs.sort((a, b) => a[0] - b[0]);
	let length = 0;
	for (const [from, to] of pairs) {
		if (length > 0 && from <= runs[length - 1]!) {
			runs[length - 1] = Math.max(runs[length - 1]!, to);
		} else {
			runs[length++] = from;
			runs[length++] = to;
		}
	}
	runs.length = length;
	state.run = 0;
}
