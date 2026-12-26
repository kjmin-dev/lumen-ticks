import type { ChartApi } from '@lumen-ticks/core';
import {
	LumenChart,
	configureWorker,
	createWorkerPool,
	getMaxWorkers,
	getWorkerConfig,
	setMaxWorkers,
} from '@lumen-ticks/vue';
import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick, reactive, ref } from 'vue';

describe('LumenChart (Vue)', () => {
	it('creates, updates and destroys the chart with the component', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const background = ref('#101010');
		const app = createApp({
			render: () => h(LumenChart, { options: { autoSize: false, layout: { background: background.value } } }),
		});
		app.mount(host);
		const canvases = host.querySelectorAll('canvas').length;
		expect(canvases).toBeGreaterThan(0);

		background.value = '#202020';
		await nextTick();
		// An update must reuse the chart, not create a second one.
		expect(host.querySelectorAll('canvas').length).toBe(canvases);

		app.unmount();
		expect(host.querySelector('canvas')).toBeNull();
		host.remove();
	});

	it('applies changes made inside the options, in their arrays too', async () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const options = reactive({
			autoSize: false,
			sessions: {
				schedule: {
					timeZone: 'UTC',
					days: [1, 2, 3, 4, 5],
					hours: [{ start: '09:30', end: '16:00' }],
					holidays: [] as string[],
				},
			},
		});
		const component = ref<{ chart: ChartApi } | null>(null);
		const app = createApp({ render: () => h(LumenChart, { ref: component, options }) });
		app.mount(host);
		const { chart } = component.value!;
		const christmas = Date.UTC(2024, 11, 25, 12);
		expect(chart.timeScale().isInSession(christmas)).toBe(true);
		options.sessions.schedule.holidays.push('2024-12-25');
		await nextTick();
		expect(chart.timeScale().isInSession(christmas)).toBe(false);
		options.sessions.schedule.hours[0]!.start = '13:00';
		await nextTick();
		expect(chart.timeScale().isInSession(Date.UTC(2024, 11, 24, 12))).toBe(false);
		app.unmount();
		host.remove();
	});

	it('re-exports worker configuration helpers directly', () => {
		expect(typeof configureWorker).toBe('function');
		expect(typeof createWorkerPool).toBe('function');
		expect(typeof getWorkerConfig).toBe('function');
		expect(typeof getMaxWorkers).toBe('function');
		expect(typeof setMaxWorkers).toBe('function');
	});
});
