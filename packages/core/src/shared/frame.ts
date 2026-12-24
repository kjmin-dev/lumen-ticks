/**
 * One animation frame for every chart of the page.
 *
 * A frame runs in two phases over the charts that asked for it: first every chart reads what it
 * needs from the layout, then every chart writes to the DOM and draws. With a callback per chart,
 * the first chart's writes would make the second chart's reads recompute the layout, once per
 * chart.
 *
 * Events come at the end of a chart's write, and a handler may move another chart: linked charts do
 * in every frame of a pan. A chart asked for that way is drawn in the same animation frame, in a
 * further round of the two phases, so linked charts show the same view at the same time and take
 * one animation frame together instead of one each. No chart draws twice in an animation frame.
 */
export interface FrameClient {
	/** Set while the client waits for a frame. Owned by this module. */
	frameQueued: boolean;
	/** The animation frame the client last drew in; 0 before its first. Owned by this module. */
	frameDrawn: number;
	/** Reads from the layout (sizes, positions). Must not write to the DOM. */
	frameRead(now: number): void;
	/** Writes to the DOM and draws. */
	frameWrite(now: number): void;
}

/** Clients waiting for a frame, in the order they asked. */
const queue: FrameClient[] = [];
/** Clients of the round being run; a slot is cleared when its client leaves mid-frame. */
const batch: (FrameClient | null)[] = [];
let handle: number | null = null;
/** Counts animation frames, from 1. */
let frame = 0;
let running = false;

/**
 * Reports an error without unwinding the caller, as an uncaught error of the page: one chart that
 * throws must not keep the charts after it from drawing.
 */
export function report(error: unknown): void {
	if (typeof reportError === 'function') {
		reportError(error);
	} else {
		setTimeout(() => {
			throw error;
		}, 0);
	}
}

function run(now: number): void {
	handle = null;
	running = true;
	frame++;
	for (const client of queue) {
		batch.push(client);
	}
	queue.length = 0;
	while (batch.length > 0) {
		round(now);
		takeLinked();
	}
	running = false;
	if (queue.length > 0) {
		handle = requestAnimationFrame(run);
	}
}

/** Runs both phases over the clients of the batch and empties it. */
function round(now: number): void {
	for (let i = 0; i < batch.length; i++) {
		try {
			batch[i]?.frameRead(now);
		} catch (error) {
			report(error);
		}
	}
	for (let i = 0; i < batch.length; i++) {
		const client = batch[i];
		if (client === null || client === undefined) {
			continue;
		}
		// Cleared before the client draws, so a request it makes while drawing is for the next frame,
		// while one made earlier in this round (by another chart's draw) is served by this draw.
		client.frameQueued = false;
		client.frameDrawn = frame;
		try {
			client.frameWrite(now);
		} catch (error) {
			report(error);
		}
	}
	batch.length = 0;
}

/**
 * Moves the clients the last round asked for into the next one. Those that have drawn in this
 * animation frame wait for the next, and so do new ones: every round then takes from the charts
 * that were there before the frame, so the rounds end whatever the handlers do.
 */
function takeLinked(): void {
	let kept = 0;
	for (const client of queue) {
		if (client.frameDrawn === 0 || client.frameDrawn === frame) {
			queue[kept++] = client;
		} else {
			batch.push(client);
		}
	}
	queue.length = kept;
}

/**
 * Asks for `client` to take part in the next frame, or in the one that is running if it has not
 * drawn in it. Any number of requests give one frame.
 */
export function requestFrame(client: FrameClient): void {
	if (client.frameQueued) {
		return;
	}
	client.frameQueued = true;
	queue.push(client);
	if (handle === null && !running) {
		handle = requestAnimationFrame(run);
	}
}

/**
 * Withdraws `client` from the frame it waits for, also when that frame is running. The animation
 * frame is cancelled once nobody waits for it, so nothing is left behind by the last chart.
 */
export function cancelFrame(client: FrameClient): void {
	if (!client.frameQueued) {
		return;
	}
	client.frameQueued = false;
	const queued = queue.indexOf(client);
	if (queued >= 0) {
		queue.splice(queued, 1);
	} else {
		const slot = batch.indexOf(client);
		if (slot >= 0) {
			batch[slot] = null;
		}
	}
	if (queue.length === 0 && handle !== null) {
		cancelAnimationFrame(handle);
		handle = null;
	}
}
