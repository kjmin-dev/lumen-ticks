import type { Command, EngineEvent } from './protocol.js';

/** Carries commands to an engine and events back. The engine may live in a worker or on this thread. */
export interface EngineTransport {
	onevent: ((event: EngineEvent) => void) | null;
	/**
	 * Called once if the engine stops for good, with a message and what reported it: the worker it
	 * runs in failed after it started. No event comes after it, also none for commands sent before.
	 */
	onlost?: ((message: string, cause: unknown) => void) | null;
	post(command: Command, transfer: ArrayBuffer[]): void;
	close(): void;
}

/**
 * The message for a worker that failed after it started: an error it did not handle, after which
 * its state is unknown, or a message from it that could not be read, which was lost.
 */
export function workerFailure(event: Event): string {
	if (event.type === 'messageerror') {
		return 'The data engine worker sent a message that could not be read';
	}
	const message = (event as ErrorEvent).message;
	return typeof message === 'string' && message !== ''
		? `The data engine worker failed: ${message}`
		: 'The data engine worker failed';
}

/** A worker of its own for one engine. A worker that fails after it started is stopped (see `onlost`). */
export class WorkerTransport implements EngineTransport {
	public onevent: ((event: EngineEvent) => void) | null = null;
	public onlost: ((message: string, cause: unknown) => void) | null = null;
	private readonly _worker: Worker;

	public constructor(worker: Worker) {
		this._worker = worker;
		worker.addEventListener('message', this._onMessage);
		worker.addEventListener('error', this._onFailure);
		worker.addEventListener('messageerror', this._onFailure);
	}

	public post(command: Command, transfer: ArrayBuffer[]): void {
		this._worker.postMessage(command, transfer);
	}

	public close(): void {
		this._worker.removeEventListener('message', this._onMessage);
		this._worker.removeEventListener('error', this._onFailure);
		this._worker.removeEventListener('messageerror', this._onFailure);
		this._worker.terminate();
	}

	private readonly _onMessage = (message: MessageEvent<EngineEvent>): void => {
		this.onevent?.(message.data);
	};

	private readonly _onFailure = (event: Event): void => {
		const lost = this.onlost;
		this.onevent = null;
		this.onlost = null;
		this.close();
		lost?.(workerFailure(event), event);
	};
}
