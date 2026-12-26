import { resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type EngineClient, type EngineEvent, LocalTransport, createEngine } from '@lumen-ticks/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeWorker } from './fake-worker';
import { ohlcv } from './helpers';

/** Module loading goes through the bundler's transform, which can take a while on a busy machine. */
const WAIT = { timeout: 10_000 };

function collect(engine: EngineClient): EngineEvent[] {
	const events: EngineEvent[] = [];
	engine.onevent = event => {
		events.push(event);
	};
	return events;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
	FakeWorker.behavior = 'ok';
});

describe('EngineClient on the calling thread', () => {
	it('answers every command asynchronously and in order', async () => {
		const engine = createEngine({ worker: false });
		const events = collect(engine);
		const series = engine.addSeries('ohlcv');
		engine.setData(series, ohlcv(100), 100);
		engine.requestWindow(0, 100, 128);
		expect(events.length).toBe(0);
		expect(engine.pending).toBe(3);
		await engine.whenIdle();
		expect(engine.mode).toBe('local');
		expect(events.map(event => event.ack)).toEqual([1, 2, 3]);
		expect(events[2]!.window!.count).toBe(100);
		expect(engine.pending).toBe(0);
		engine.destroy();
	});

	it('lets go of the buffer a burst of ticks grew', async () => {
		const engine = createEngine({ worker: false });
		const events = collect(engine);
		const series = engine.addSeries('line');
		const buffer = (): number => (engine as unknown as { _ticks: Float64Array })._ticks.byteLength;
		const small = buffer();
		for (let i = 0; i < 50_000; i++) {
			engine.tick(series, i, i);
		}
		expect(buffer()).toBeGreaterThan(50_000 * 56 - 1);
		await engine.whenIdle();
		expect(buffer()).toBe(small);
		// Ordinary batches keep theirs.
		for (let i = 0; i < 1000; i++) {
			engine.tick(series, 50_000 + i, i);
		}
		await engine.whenIdle();
		expect(buffer()).toBeGreaterThan(small);
		expect(events.at(-1)!.end).toBe(51_000);
		engine.destroy();
	});

	it('sends ticks issued in one task as one command, ahead of later commands', async () => {
		const engine = createEngine({ worker: false });
		const events = collect(engine);
		const series = engine.addSeries('ohlcv');
		engine.setData(series, ohlcv(10, 0, 60_000), 10);
		for (let i = 0; i < 1000; i++) {
			engine.tick(series, 9 * 60_000, 1, 2, 0, i, 5);
		}
		expect(engine.pending).toBe(3);
		engine.requestWindow(0, 10, 16);
		await engine.whenIdle();
		expect(events.length).toBe(4);
		expect(events[2]!.patches!.find(patch => patch.series === series)!.data[3]).toBe(999);
		// The window was requested after the ticks, so it already holds their result.
		const window = events[3]!.window!;
		expect(window.series[0]!.data[3 * window.capacity + 9]).toBe(999);
		engine.destroy();
	});

	it('does not count window requests as pending data', async () => {
		const engine = createEngine({ worker: false });
		const series = engine.addSeries('line');
		engine.setData(series, new Float64Array([1, 2, 10, 20]), 2);
		expect(engine.dataPending).toBe(true);
		expect(engine.barrier()).toBe(2);
		await engine.whenIdle();
		engine.requestWindow(0, 2, 2);
		expect(engine.pending).toBe(1);
		expect(engine.dataPending).toBe(false);
		expect(engine.barrier()).toBe(2);
		engine.tick(series, 3, 30);
		expect(engine.dataPending).toBe(true);
		// Flushing the buffered ticks issues them after the window request.
		expect(engine.barrier()).toBe(4);
		await engine.whenIdle();
		expect(engine.dataPending).toBe(false);
		engine.destroy();
	});

	it('time-slices a large load across tasks without reordering', async () => {
		const engine = createEngine({ worker: false });
		const events = collect(engine);
		const series = engine.addSeries('ohlcv');
		const count = 400_000;
		engine.setData(series, ohlcv(count), count);
		engine.tick(series, count * 60_000, 1, 1, 1, 1, 1);
		await engine.whenIdle();
		expect(events.map(event => event.ack)).toEqual([1, 2, 3]);
		expect(events[1]!.end).toBe(count);
		expect(events[2]!.end).toBe(count + 1);
		engine.destroy();
	});

	it('resolves idle waiters and ignores calls after destroy', async () => {
		const engine = createEngine({ worker: false });
		const events = collect(engine);
		engine.addSeries('line');
		const idle = engine.whenIdle();
		engine.destroy();
		await idle;
		engine.addSeries('line');
		engine.tick(1, 1, 1);
		expect(engine.pending).toBe(0);
		await Promise.resolve();
		expect(events.length).toBe(0);
	});
});

describe('EngineClient with a worker', () => {
	it('holds commands until the worker is ready, then uses it', async () => {
		vi.stubGlobal('Worker', FakeWorker);
		let worker: FakeWorker | undefined;
		const engine = createEngine({
			worker: () => {
				worker = new FakeWorker();
				return worker as unknown as Worker;
			},
		});
		const events = collect(engine);
		const series = engine.addSeries('ohlcv');
		engine.setData(series, ohlcv(50), 50);
		expect(engine.mode).toBe('connecting');
		expect(worker!.received.length).toBe(0);
		await engine.whenIdle();
		expect(engine.mode).toBe('worker');
		expect(worker!.received.map(command => command.type)).toEqual(['add', 'set']);
		expect(events[1]!.end).toBe(50);
		engine.destroy();
		expect(worker!.terminated).toBe(true);
	});

	it('falls back to the calling thread when the worker reports an error', async () => {
		vi.stubGlobal('Worker', FakeWorker);
		FakeWorker.behavior = 'error';
		let worker: FakeWorker | undefined;
		const engine = createEngine({
			worker: () => {
				worker = new FakeWorker();
				return worker as unknown as Worker;
			},
		});
		const events = collect(engine);
		const series = engine.addSeries('ohlcv');
		const data = ohlcv(50);
		engine.setData(series, data, 50);
		await engine.whenIdle();
		expect(engine.mode).toBe('local');
		expect(worker!.terminated).toBe(true);
		expect(worker!.received.length).toBe(0);
		// The data was never given to the failed worker, so the fallback could still load it.
		expect(events[1]!.end).toBe(50);
		engine.destroy();
	});

	it('falls back when creating the worker throws', async () => {
		vi.stubGlobal('Worker', FakeWorker);
		const engine = createEngine({
			worker: () => {
				throw new Error('SecurityError');
			},
		});
		expect(engine.mode).toBe('local');
		const events = collect(engine);
		engine.addSeries('line');
		await engine.whenIdle();
		expect(events.length).toBe(1);
		engine.destroy();
	});

	it('stops a worker that has not answered when destroyed', () => {
		vi.stubGlobal('Worker', FakeWorker);
		FakeWorker.behavior = 'silent';
		let worker: FakeWorker | undefined;
		const engine = createEngine({
			worker: () => {
				worker = new FakeWorker();
				return worker as unknown as Worker;
			},
		});
		engine.addSeries('line');
		engine.destroy();
		expect(worker!.terminated).toBe(true);
		expect(engine.pending).toBe(0);
	});

	it('falls back when the worker never answers', async () => {
		vi.stubGlobal('Worker', FakeWorker);
		FakeWorker.behavior = 'silent';
		const engine = createEngine({ worker: () => new FakeWorker() as unknown as Worker, workerTimeout: 20 });
		const events = collect(engine);
		engine.addSeries('line');
		await engine.whenIdle();
		expect(engine.mode).toBe('local');
		expect(events.length).toBe(1);
		engine.destroy();
	});
});

describe('the code of the engine for the calling thread', () => {
	/** What each request for the module gets, in order; the last entry goes for all later ones too. */
	let answers: ('ok' | 'fail')[] = [];
	let requests = 0;

	beforeEach(() => {
		requests = 0;
		vi.doMock('../src/local', async original => {
			if (answers[Math.min(requests++, answers.length - 1)] === 'fail') {
				throw new Error('offline');
			}
			return await original();
		});
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	});

	afterEach(() => {
		vi.doUnmock('../src/local');
	});

	/** Resolves once request `count` has failed and the next one is a timer away. */
	const failed = (count: number): Promise<void> =>
		vi.waitFor(() => expect([requests, vi.getTimerCount()]).toEqual([count, 1]), WAIT);

	it('is loaded by the first engine that runs there, and commands wait for it', async () => {
		answers = ['ok'];
		const engine = createEngine({ worker: false });
		const events = collect(engine);
		// Where the engine runs is known before its code is there.
		expect(engine.mode).toBe('local');
		const series = engine.addSeries('ohlcv');
		const data = ohlcv(50);
		engine.setData(series, data, 50);
		engine.tick(series, 50 * 60_000, 1, 2, 0, 1, 5);
		expect(engine.pending).toBe(3);
		await engine.whenIdle();
		expect(requests).toBe(1);
		expect(events.map(event => event.ack)).toEqual([1, 2, 3]);
		expect(events[2]!.end).toBe(51);
		engine.destroy();
	});

	it('is not loaded while a worker runs the engine', async () => {
		answers = ['ok'];
		vi.stubGlobal('Worker', FakeWorker);
		const engine = createEngine({ worker: () => new FakeWorker() as unknown as Worker });
		engine.addSeries('line');
		await engine.whenIdle();
		expect(engine.mode).toBe('worker');
		expect(requests).toBe(0);
		engine.destroy();
	});

	it('is asked for again when it did not arrive, and no command is lost', async () => {
		answers = ['fail', 'fail', 'ok'];
		vi.stubGlobal('Worker', FakeWorker);
		FakeWorker.behavior = 'error';
		const engine = createEngine({ worker: () => new FakeWorker() as unknown as Worker });
		const lost = vi.fn<(message: string, cause: unknown) => void>();
		engine.onlost = lost;
		const events = collect(engine);
		const series = engine.addSeries('ohlcv');
		engine.setData(series, ohlcv(50), 50);
		await failed(1);
		engine.tick(series, 50 * 60_000, 1, 2, 0, 1, 5);
		vi.advanceTimersByTime(1000);
		await failed(2);
		vi.advanceTimersByTime(4000);
		await engine.whenIdle();
		expect(requests).toBe(3);
		expect(events.map(event => event.ack)).toEqual([1, 2, 3]);
		expect(events[2]!.end).toBe(51);
		expect(lost).not.toHaveBeenCalled();
		engine.destroy();
	});

	it('stops the engine when it never arrives', async () => {
		answers = ['fail'];
		const engine = createEngine({ worker: false });
		const lost = vi.fn<(message: string, cause: unknown) => void>();
		engine.onlost = lost;
		const events = collect(engine);
		const series = engine.addSeries('line');
		await failed(1);
		vi.advanceTimersByTime(1000);
		await failed(2);
		expect(lost).not.toHaveBeenCalled();
		vi.advanceTimersByTime(4000);
		await engine.whenIdle();
		expect(requests).toBe(3);
		expect(lost).toHaveBeenCalledTimes(1);
		expect(lost.mock.calls[0]![0]).toMatch(/^The data engine could not be loaded: /);
		expect(lost.mock.calls[0]![1]).toBeInstanceOf(Error);
		expect(engine.lost).toBe(true);
		expect(engine.setData(series, new Float64Array([1, 2]), 1)).toBe(-1);
		expect(engine.pending).toBe(0);
		expect(events).toEqual([]);
		engine.destroy();
	});

	it('is not asked for again by an engine destroyed meanwhile', async () => {
		answers = ['fail'];
		const waiting = createEngine({ worker: false });
		waiting.addSeries('line');
		await failed(1);
		waiting.destroy();
		expect(vi.getTimerCount()).toBe(0);

		// Destroyed while the request is under way.
		const loading = createEngine({ worker: false });
		const lost = vi.fn<(message: string, cause: unknown) => void>();
		loading.onlost = lost;
		loading.addSeries('line');
		loading.destroy();
		await vi.waitFor(() => expect(requests).toBe(2), WAIT);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(requests).toBe(2);
		expect(lost).not.toHaveBeenCalled();
	});
});

describe('indicator plugins', () => {
	const pluginUrl = pathToFileURL(resolvePath('packages/engine/test/fixtures/plugin.ts')).href;

	for (const mode of ['worker', 'local'] as const) {
		it(`loads a module of indicators and computes them in the engine (${mode})`, async () => {
			vi.stubGlobal('Worker', FakeWorker);
			const engine = createEngine({ worker: mode === 'worker' ? () => new FakeWorker() as unknown as Worker : false });
			const events = collect(engine);
			const series = engine.addSeries('ohlcv');
			engine.setData(series, ohlcv(100), 100);
			engine.loadPlugin(pluginUrl);
			await vi.waitFor(() => {
				expect(events.some(event => event.plugins !== undefined)).toBe(true);
			}, WAIT);
			expect(engine.mode).toBe(mode);
			const result = events.find(event => event.plugins !== undefined)!.plugins![0]!;
			expect(result.url).toBe(pluginUrl);
			expect(result.indicators!.map(info => info.name)).toEqual(['test-momentum', 'test-range', 'test-decay']);
			const inputs = [
				{ series, column: 2 },
				{ series, column: 3 },
			];
			const { outputs } = engine.addIndicator('test-range', [], inputs, 1);
			// The values are computed in the background and announced by a notice.
			await vi.waitFor(() => {
				expect(events.some(event => event.stale && event.computing === undefined && event.patches !== undefined)).toBe(
					true,
				);
			}, WAIT);
			engine.requestWindow(0, 100, 100);
			await engine.whenIdle();
			const window = events[events.length - 1]!.window!;
			const values = window.series.find(entry => entry.series === outputs[0])!.data;
			// High minus low is 4 on every bar of the helper's data, summed from the first bar.
			expect(Array.from(values.subarray(0, 5))).toEqual([4, 8, 12, 16, 20]);
			expect(values[99]).toBe(400);
			engine.destroy();
		});
	}
});

describe('LocalTransport', () => {
	it('keeps computing indicators when a command ends just as its slice does', async () => {
		// Every reading of the clock moves it 5 ms on: each slice ends right after the step it began with.
		let clock = 0;
		vi.spyOn(performance, 'now').mockImplementation(() => (clock += 5));
		const transport = new LocalTransport();
		const events: EngineEvent[] = [];
		transport.onevent = event => {
			events.push(event);
		};
		const inputs = [{ series: 1, column: 4 }];
		transport.post({ type: 'add', seq: 1, series: 1, kind: 'ohlcv' }, []);
		transport.post({ type: 'set', seq: 2, series: 1, count: 100, data: ohlcv(100) }, []);
		transport.post({ type: 'indicator', seq: 3, id: 10, name: 'sma', params: [5], inputs, outputs: [11] }, []);
		await vi.waitFor(() => {
			expect(events.some(event => event.ack === 3 && event.stale && event.computing === undefined)).toBe(true);
		}, WAIT);
		transport.close();
		vi.restoreAllMocks();
	});
});
