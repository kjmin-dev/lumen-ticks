import { type ChartApi, type ChartOptions, type DeepPartial, createChart } from '@lumen-ticks/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimeScale } from '../src/model/time-scale';

const MINUTE = 60_000;

describe('interaction options', () => {
	let container: HTMLDivElement;
	let frames: ((now: number) => void)[];
	let chart: ChartApi;
	let now = 0;
	let reduced = false;

	const scale = (): TimeScale => (chart as unknown as { scale: TimeScale }).scale;
	const crosshair = () => (chart as unknown as { _crosshair: { x: number; y: number; visible: boolean } })._crosshair;
	const runFrames = (rounds = 1): void => {
		for (let i = 0; i < rounds; i++) {
			for (const frame of frames.splice(0)) {
				now += 16;
				frame(now);
			}
		}
	};
	const settle = async (remaining = 500): Promise<void> => {
		const state = { done: false };
		void chart.whenIdle().then(() => {
			state.done = true;
		});
		const step = async (left: number): Promise<void> => {
			if (state.done || left === 0) {
				return;
			}
			runFrames();
			await new Promise(resolve => setTimeout(resolve, 0));
			await step(left - 1);
		};
		await step(remaining);
		expect(state.done).toBe(true);
	};
	const start = async (options: DeepPartial<ChartOptions> = {}): Promise<void> => {
		chart = createChart(container, { autoSize: false, width: 640, height: 400, worker: false, ...options });
		const time = Float64Array.from({ length: 5000 }, (_, i) => i * MINUTE);
		chart.addSeries('line').setData({ time, value: time.map((_, i) => 100 + (i % 11)) });
		await settle();
	};
	const send = (type: string, x: number, y: number, init: PointerEventInit = {}, time = 0): PointerEvent => {
		const event = new PointerEvent(type, {
			clientX: x,
			clientY: y,
			pointerId: 1,
			pointerType: 'touch',
			bubbles: true,
			cancelable: true,
			...init,
		});
		Object.defineProperty(event, 'timeStamp', { value: time });
		chart.element().dispatchEvent(event);
		return event;
	};
	const wheel = (init: WheelEventInit): boolean => {
		const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
		Object.defineProperty(event, 'clientX', { value: 300 });
		for (const key of ['ctrlKey', 'metaKey'] as const) {
			Object.defineProperty(event, key, { value: init[key] === true });
		}
		chart.element().dispatchEvent(event);
		return event.defaultPrevented;
	};

	beforeEach(() => {
		container = document.body.appendChild(document.createElement('div'));
		frames = [];
		reduced = false;
		vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => frames.push(callback));
		vi.stubGlobal('cancelAnimationFrame', () => {});
		vi.spyOn(window, 'matchMedia').mockImplementation(
			(query: string) =>
				({
					matches: query.includes('reduced-motion') && reduced,
					addEventListener: () => {},
					removeEventListener: () => {},
				}) as unknown as MediaQueryList,
		);
	});

	afterEach(() => {
		chart.destroy();
		container.remove();
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	describe('the crosshair of a finger', () => {
		beforeEach(async () => {
			await start();
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		});

		it('comes with a long press, follows the finger instead of panning, and stays until a tap', () => {
			const clicks = vi.fn<() => void>();
			const moves = vi.fn<() => void>();
			chart.subscribe('click', clicks);
			chart.subscribe('crosshairMove', moves);
			const offset = scale().rightOffset;
			send('pointerdown', 300, 150);
			vi.advanceTimersByTime(399);
			runFrames();
			expect(crosshair().visible).toBe(false);
			vi.advanceTimersByTime(1);
			runFrames();
			expect(crosshair()).toMatchObject({ x: 300, y: 150, visible: true });
			send('pointermove', 200, 120);
			runFrames();
			expect(crosshair()).toMatchObject({ x: 200, y: 120, visible: true });
			expect(scale().rightOffset).toBe(offset);
			expect(moves).toHaveBeenCalledTimes(2);
			send('pointerup', 200, 120);
			send('pointerleave', 200, 120);
			runFrames();
			expect(crosshair().visible).toBe(true);

			// The next drag pans, under the crosshair.
			send('pointerdown', 300, 150);
			send('pointermove', 360, 150);
			send('pointerup', 360, 150, {}, 1000);
			runFrames();
			expect(scale().rightOffset).toBeLessThan(offset);
			expect(crosshair().visible).toBe(true);

			// A tap puts it away, and only the one after it is a click.
			send('pointerdown', 300, 150);
			send('pointerup', 300, 150);
			runFrames();
			expect(crosshair().visible).toBe(false);
			expect(clicks).not.toHaveBeenCalled();
			send('pointerdown', 300, 150);
			send('pointerup', 300, 150);
			runFrames();
			expect(clicks).toHaveBeenCalledTimes(1);
		});

		it('does not come for a finger that moves, lifts, or is joined by another before', () => {
			send('pointerdown', 300, 150);
			send('pointermove', 330, 150);
			vi.advanceTimersByTime(1000);
			send('pointerup', 330, 150, {}, 1000);
			send('pointerdown', 300, 150);
			send('pointerup', 300, 150);
			vi.advanceTimersByTime(1000);
			send('pointerdown', 300, 150);
			send('pointerdown', 400, 150, { pointerId: 2 });
			vi.advanceTimersByTime(1000);
			runFrames();
			expect(crosshair().visible).toBe(false);
		});

		it('can be turned off, and takes no timer with the mouse or after destroy', () => {
			send('pointerdown', 300, 150, { pointerType: 'mouse' });
			expect(vi.getTimerCount()).toBe(0);
			send('pointerup', 300, 150, { pointerType: 'mouse' });
			chart.applyOptions({ interaction: { longPress: 0 } });
			send('pointerdown', 300, 150);
			expect(vi.getTimerCount()).toBe(0);
			send('pointerup', 300, 150);
			chart.applyOptions({ interaction: { longPress: 200 } });
			send('pointerdown', 300, 150);
			expect(vi.getTimerCount()).toBe(1);
			chart.destroy();
			expect(vi.getTimerCount()).toBe(0);
		});

		it('is left alone by a press that a drawing takes', () => {
			chart.drawings().startTool('trendLine');
			send('pointerdown', 300, 150);
			vi.advanceTimersByTime(1000);
			runFrames();
			expect(crosshair().visible).toBe(false);
		});
	});

	it('moves the bars with two fingers that move together, and zooms around where they are', async () => {
		await start();
		const at = (x: number): number => scale().xToLogical(x);
		const before = at(250);
		const spacing = scale().barSpacing;
		send('pointerdown', 200, 100, { pointerId: 1 });
		send('pointerdown', 300, 100, { pointerId: 2 });
		for (let i = 1; i <= 10; i++) {
			send('pointermove', 200 + i * 10, 100, { pointerId: 1 });
			send('pointermove', 300 + i * 10, 100, { pointerId: 2 });
		}
		runFrames();
		expect(at(350)).toBeCloseTo(before, 6);
		expect(scale().barSpacing).toBeCloseTo(spacing, 6);
		// Apart and to the left: the bar between the fingers is still between them.
		send('pointermove', 100, 100, { pointerId: 1 });
		runFrames();
		expect(at(250)).toBeCloseTo(before, 6);
		expect(scale().barSpacing).toBeCloseTo(spacing * 3, 6);
	});

	it.each([
		['zoom', { deltaY: 100 }, true, true],
		['zoom', { deltaX: 100 }, true, true],
		['modifier', { deltaY: 100 }, false, false],
		['modifier', { deltaX: 100 }, true, true],
		['modifier', { deltaY: 100, ctrlKey: true }, true, true],
		['modifier', { deltaY: 100, metaKey: true }, true, true],
		['page', { deltaY: 100, ctrlKey: true }, false, false],
		['page', { deltaX: 100 }, false, false],
	] as const)('leaves the wheel to the page or takes it: %s %o', async (mode, init, prevented, moved) => {
		await start({ interaction: { wheel: mode } });
		const version = scale().version;
		expect(wheel(init)).toBe(prevented);
		runFrames();
		expect(scale().version !== version).toBe(moved);
	});

	it('zooms about as much for a notch of the wheel with the control key as without it', async () => {
		await start();
		const spacing = scale().barSpacing;
		wheel({ deltaY: 100, ctrlKey: true });
		runFrames();
		expect(scale().barSpacing).toBeCloseTo(spacing * Math.exp(-0.25), 9);
	});

	it('tells the browser which touches are the page’s', async () => {
		await start();
		const style = chart.element().style;
		expect(style.touchAction).toBe('none');
		chart.applyOptions({ interaction: { verticalSwipe: 'page' } });
		expect(style.touchAction).toBe('pan-y');
		chart.applyOptions({ interaction: { pinch: false, drag: false } });
		expect(style.touchAction).toBe('pan-x pan-y pinch-zoom');
		const axis = chart.element().querySelectorAll('canvas')[1]!;
		expect([axis.style.touchAction, axis.style.cursor]).toEqual(['none', 'ns-resize']);
		chart.applyOptions({ interaction: { priceAxis: false } });
		expect([axis.style.touchAction, axis.style.cursor]).toEqual(['', 'default']);
	});

	it('does not drag, flick or pinch when told not to', async () => {
		await start({ interaction: { drag: false, pinch: false } });
		const version = scale().version;
		send('pointerdown', 300, 150, {}, 0);
		send('pointermove', 200, 180, {}, 60);
		send('pointermove', 100, 200, {}, 70);
		send('pointerup', 100, 200, {}, 72);
		send('pointerdown', 200, 100, { pointerId: 1 });
		send('pointerdown', 300, 100, { pointerId: 2 });
		send('pointermove', 400, 100, { pointerId: 2 });
		runFrames(5);
		expect(scale().version).toBe(version);
	});

	it.each([
		['by default', {}, false, true],
		['with the option off', { interaction: { kinetic: false } }, false, false],
		['where the system asks for less motion', {}, true, false],
	])('scrolls on after a flick: %s', async (_, options, reduce, scrolls) => {
		await start(options);
		reduced = reduce;
		// Into history, where there is room to scroll.
		chart.timeScale().setVisibleLogicalRange({ from: 2000, to: 2100 });
		runFrames();
		now = 1000;
		send('pointerdown', 300, 150, {}, 1000);
		send('pointermove', 320, 150, {}, 1060);
		send('pointermove', 400, 150, {}, 1070);
		send('pointerup', 400, 150, {}, 1072);
		runFrames();
		const offset = scale().rightOffset;
		runFrames(3);
		expect(scale().rightOffset !== offset).toBe(scrolls);
	});

	it('does not scale a price axis when told not to', async () => {
		await start({ interaction: { priceAxis: false } });
		const axis = chart.element().querySelectorAll('canvas')[1]!;
		const version = scale().version;
		const range = chart.priceScale().getVisibleRange();
		const press = (type: string, y: number): void => {
			axis.dispatchEvent(
				new PointerEvent(type, { clientX: 620, clientY: y, pointerId: 1, pointerType: 'mouse', bubbles: true }),
			);
		};
		press('pointerdown', 100);
		press('pointermove', 200);
		press('pointerup', 200);
		axis.dispatchEvent(new WheelEvent('wheel', { deltaY: 50, bubbles: true, cancelable: true }));
		runFrames();
		expect(chart.priceScale().getVisibleRange()).toEqual(range);
		expect(chart.priceScale().options().autoScale).toBe(true);
		expect(scale().version).toBe(version);
	});
});
