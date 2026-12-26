import { type ChartApi, type ChartOptions, type DeepPartial, createChart } from '@lumen-ticks/core';
import { vi } from 'vitest';

export const MINUTE = 60_000;

export interface Call {
	name: string;
	args: unknown[];
	fillStyle: string;
	strokeStyle: string;
}

/** Stands in for a 2D context: records what is drawn, with the colors it is drawn in. */
export function recorder(): { calls: Call[]; ctx: CanvasRenderingContext2D } {
	const calls: Call[] = [];
	const state: Record<string, unknown> = { fillStyle: '', strokeStyle: '' };
	const ctx = new Proxy(state, {
		get(target, property: string) {
			if (property === 'measureText') {
				return (text: string) => ({ width: text.length * 7 });
			}
			if (property === 'createLinearGradient') {
				return (...args: number[]) => {
					const stops: [number, string][] = [];
					return { args, stops, addColorStop: (at: number, color: string) => stops.push([at, color]) };
				};
			}
			if (property in target) {
				return target[property];
			}
			return (...args: unknown[]) => {
				calls.push({
					name: property,
					args,
					fillStyle: target.fillStyle as string,
					strokeStyle: target.strokeStyle as string,
				});
			};
		},
		set(target, property: string, value) {
			target[property] = value;
			return true;
		},
	});
	return { calls, ctx: ctx as unknown as CanvasRenderingContext2D };
}

/** The open of candle `i`. */
function base(i: number): number {
	return 100 + Math.sin(i / 50) * 10;
}

/** Candles whose close is above the open on even bars, as columns. */
export function candles(count: number, start = 0) {
	const column = (value: (i: number) => number): Float64Array =>
		Float64Array.from({ length: count }, (_, i) => value(i));
	return {
		time: column(i => start + i * MINUTE),
		open: column(base),
		high: column(i => base(i) + 2),
		low: column(i => base(i) - 2),
		close: column(i => base(i) + (i % 2 === 0 ? 1 : -1)),
	};
}

/** A chart on recording canvases whose animation frames run when a test says so. */
export class ChartBench {
	public readonly container = document.body.appendChild(document.createElement('div'));
	public frames: ((now: number) => void)[] = [];
	public readonly recorders = new Map<HTMLCanvasElement, ReturnType<typeof recorder>>();
	public readonly chart: ChartApi;
	private _now = 0;

	public constructor(options: DeepPartial<ChartOptions> = {}) {
		const { recorders } = this;
		vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => this.frames.push(callback));
		vi.stubGlobal('cancelAnimationFrame', () => {});
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
			let entry = recorders.get(this);
			if (entry === undefined) {
				entry = recorder();
				recorders.set(this, entry);
			}
			return entry.ctx;
		} as unknown as HTMLCanvasElement['getContext']);
		this.chart = createChart(this.container, {
			autoSize: false,
			width: 640,
			height: 400,
			worker: false,
			...options,
		});
	}

	/** What was drawn on a canvas of the chart: 0 the pane, 1 the price axis, 2 the time axis, 3 the overlay. */
	public calls(layer: number): Call[] {
		return this.recorders.get(this.chart.element().querySelectorAll('canvas')[layer]!)!.calls;
	}

	public clear(): void {
		for (const { calls } of this.recorders.values()) {
			calls.length = 0;
		}
	}

	public texts(layer: number): string[] {
		return this.calls(layer)
			.filter(call => call.name === 'fillText')
			.map(call => String(call.args[0]));
	}

	public frame(): void {
		for (const frame of this.frames.splice(0)) {
			this._now += 16;
			frame(this._now);
		}
	}

	/** Runs frames and engine tasks until everything is applied and painted. */
	public async settle(): Promise<void> {
		const state = { done: false };
		void this.chart.whenIdle().then(() => {
			state.done = true;
		});
		const step = async (remaining: number): Promise<void> => {
			if (state.done || remaining === 0) {
				return;
			}
			this.frame();
			await new Promise(resolve => setTimeout(resolve, 0));
			await step(remaining - 1);
		};
		await step(500);
		if (!state.done) {
			throw new Error('the chart did not come to rest');
		}
	}

	public pointer(type: string, x: number, y: number, init: PointerEventInit = {}): void {
		this.chart
			.element()
			.dispatchEvent(
				new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', bubbles: true, ...init }),
			);
	}

	public destroy(): void {
		this.chart.destroy();
		this.container.remove();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	}
}
