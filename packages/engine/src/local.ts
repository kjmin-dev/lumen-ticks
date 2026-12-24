import { EngineCore } from './core.js';
import type { Command, EngineEvent } from './protocol.js';
import type { EngineTransport } from './transport.js';

/** Longest stretch the main-thread engine runs before giving the thread back. */
const SLICE_MS = 4;
/** Background work waits at most this long for idle time on a busy main thread. */
const IDLE_TIMEOUT_MS = 500;

/**
 * Runs the engine on the calling thread, for pages where workers are blocked.
 * Commands are still answered asynchronously, and work is cut into slices of a few milliseconds
 * with a task boundary between them so input and rendering stay responsive.
 */
export class LocalTransport implements EngineTransport {
	public onevent: ((event: EngineEvent) => void) | null = null;
	private readonly _core = new EngineCore();
	private _queue: Command[] = [];
	private _head = 0;
	private _current: Generator<undefined, EngineEvent, undefined> | null = null;
	private _command: Command | null = null;
	private _scheduled = false;
	private _idleScheduled = false;
	private _closed = false;
	private _channel: MessageChannel | null = null;

	public constructor() {
		// A notice that comes between commands is delivered by the pump once the queue is empty.
		this._core.onwake = () => this._schedule();
	}

	public post(command: Command, _transfer: ArrayBuffer[]): void {
		if (this._closed) {
			return;
		}
		this._queue.push(command);
		this._schedule();
	}

	public close(): void {
		this._closed = true;
		this._queue = [];
		this._current = null;
		if (this._channel !== null) {
			this._channel.port1.removeEventListener('message', this._pump);
			this._channel.port1.close();
			this._channel.port2.close();
			this._channel = null;
		}
	}

	private _schedule(): void {
		if (this._scheduled) {
			return;
		}
		this._scheduled = true;
		// A message task runs without the clamping browsers apply to nested timers.
		if (typeof MessageChannel === 'undefined') {
			setTimeout(this._pump, 0);
			return;
		}
		if (this._channel === null) {
			this._channel = new MessageChannel();
			this._channel.port1.addEventListener('message', this._pump);
			this._channel.port1.start();
		}
		this._channel.port2.postMessage(null);
	}

	/**
	 * Background work (building levels of detail) waits for idle time, so it never runs between an
	 * answer and the frame that draws it, as message tasks posted back to back would.
	 */
	private _scheduleIdle(): void {
		if (this._idleScheduled || this._closed) {
			return;
		}
		this._idleScheduled = true;
		if (typeof requestIdleCallback === 'function') {
			requestIdleCallback(this._idle, { timeout: IDLE_TIMEOUT_MS });
		} else {
			setTimeout(this._idle, 0);
		}
	}

	private readonly _idle = (deadline?: IdleDeadline): void => {
		this._idleScheduled = false;
		if (this._closed || this._current !== null || this._head < this._queue.length) {
			// Commands come first; the pump schedules this again once they are answered.
			return;
		}
		const remaining = deadline === undefined || deadline.didTimeout ? SLICE_MS : deadline.timeRemaining();
		const end = performance.now() + Math.min(SLICE_MS, Math.max(1, remaining));
		try {
			while (this._core.backgroundStep()) {
				if (performance.now() >= end) {
					this._notify();
					this._scheduleIdle();
					return;
				}
			}
		} catch (error) {
			this._stopBackground(error);
			return;
		}
		this._notify();
	};

	/** A step of background work threw: the engine stops it and the client is told (see `EngineCore.stopBackground`). */
	private _stopBackground(error: unknown): void {
		const notice = this._core.stopBackground(error);
		notice.cause = error;
		this.onevent?.(notice);
	}

	private _notify(): void {
		const notice = this._core.takeNotice();
		if (notice !== null) {
			this.onevent?.(notice);
		}
	}

	private readonly _pump = (): void => {
		this._scheduled = false;
		const deadline = performance.now() + SLICE_MS;
		while (!this._closed) {
			if (this._current === null) {
				if (this._head >= this._queue.length) {
					this._queue.length = 0;
					this._head = 0;
					// Indicator values the chart waits for are computed in tasks like commands, not in idle
					// time; at least one step per task, so they get there however busy the thread is.
					if (this._core.urgent) {
						try {
							do {
								this._core.backgroundStep();
							} while (this._core.urgent && performance.now() < deadline);
						} catch (error) {
							this._stopBackground(error);
							return;
						}
					}
					this._notify();
					if (this._core.urgent) {
						this._schedule();
					} else if (this._core.busy) {
						this._scheduleIdle();
					}
					return;
				}
				this._command = this._queue[this._head++]!;
				this._current = this._core.run(this._command);
			}
			let event: EngineEvent | null = null;
			try {
				const step = this._current.next();
				if (step.done === true) {
					event = step.value;
				}
			} catch (error) {
				// Every command is answered, or the client would wait for this one forever. On this thread
				// the client gets what was thrown as it is.
				event = this._core.failure(this._command!, error);
				event.cause = error;
			}
			if (event !== null) {
				this._current = null;
				this._command = null;
				this.onevent?.(event);
			}
			if (performance.now() >= deadline) {
				// The last command may have finished just now and left background work behind it.
				if (this._current !== null || this._head < this._queue.length || this._core.urgent) {
					this._schedule();
				} else if (this._core.busy) {
					this._scheduleIdle();
				}
				return;
			}
		}
	};
}
