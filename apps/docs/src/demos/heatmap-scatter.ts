import { PALETTES, type MarkRenderer } from '@lumen-ticks/core';
import { generateCandles, generateOrderBookAndTrades } from './data.ts';
import { type DemoContext, MINUTE, buildShell, createReadout, el, formatPrice, makeChart } from './shell.ts';

export function mount(ctx: DemoContext): void {
	const { toolbar, stage } = buildShell(ctx);
	const stepMs = MINUTE;
	const data = generateCandles({
		count: 260,
		stepMs,
		startTime: Date.UTC(2025, 3, 1, 13, 30),
		startPrice: 100,
		volatility: 0.0022,
		seed: 505,
	});
	const { book, trades } = generateOrderBookAndTrades(data, stepMs, 509);

	const chart = makeChart(ctx, stage, {
		accessibility: { label: 'Order book heatmap and trade scatter series' },
		markRenderer: 'webgl2',
	});

	const candles = chart.addSeries('candlestick', { id: 'Price' });
	candles.setData(data);

	const heat = chart.addSeries('heatmap', {
		id: 'Book',
		palette: 'heat',
		valueScale: 'log',
		opacity: 0.85,
	});
	heat.setData(book);

	const scatter = chart.addSeries('scatter', {
		id: 'Trades',
		palette: 'turbo',
		shape: 'circle',
		barAlign: 'start',
		opacity: 0.9,
	});
	scatter.setData(trades);

	chart.timeScale().setVisibleLogicalRange({ from: 110, to: 262 });

	const rendererGroup = el('div', { class: 'demo-group' });
	rendererGroup.append(el('span', { class: 'demo-label' }, 'Renderer'));
	const rendererSelect = el('select', { class: 'demo-select', 'aria-label': 'Mark renderer' });
	for (const choice of ['webgl2', 'webgpu', 'canvas2d'] as MarkRenderer[]) {
		rendererSelect.add(new Option(choice, choice));
	}
	rendererSelect.value = chart.options().markRenderer;
	rendererGroup.append(rendererSelect);

	const paletteGroup = el('div', { class: 'demo-group' });
	paletteGroup.append(el('span', { class: 'demo-label' }, 'Heatmap'));
	const paletteSelect = el('select', { class: 'demo-select', 'aria-label': 'Heatmap palette' });
	for (const name of Object.keys(PALETTES)) {
		paletteSelect.add(new Option(name, name));
	}
	paletteSelect.value = 'heat';
	paletteSelect.addEventListener('change', () => heat.applyOptions({ palette: paletteSelect.value }));
	paletteGroup.append(paletteSelect);

	let densityMode = false;
	const densityBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'false' }, 'Density coloring');
	densityBtn.addEventListener('click', () => {
		densityMode = !densityMode;
		densityBtn.setAttribute('aria-pressed', String(densityMode));
		scatter.applyOptions({
			colorBy: densityMode ? 'density' : 'value',
			palette: densityMode ? 'inferno' : 'turbo',
			valueScale: densityMode ? 'log' : 'linear',
		});
	});

	const readout = createReadout('Initializing renderer...', 'Active: canvas2d · Hover for book & trade readout'.length);
	const updateRendererReadout = () => {
		const status = heat.renderer();
		readout.show('Active: ', status.effective, ' · Hover for book & trade readout');
	};
	rendererSelect.addEventListener('change', () => {
		chart.applyOptions({ markRenderer: rendererSelect.value as MarkRenderer });
		void chart.whenIdle().then(updateRendererReadout);
	});
	void chart.whenIdle().then(updateRendererReadout);

	chart.subscribe('crosshairMove', event => {
		if (event.point === null) {
			updateRendererReadout();
			return;
		}
		const time = chart.timeScale().coordinateToTime(event.point.x);
		const price = heat.coordinateToPrice(event.point.y);
		const depth = time !== null && price !== null ? heat.valueAt(time, price) : null;
		const hit = scatter.pointAt(event.point.x, event.point.y);
		const parts: string[] = [];
		if (depth !== null) {
			parts.push('Book ', depth.toFixed(0));
		}
		if (hit !== null) {
			parts.push(parts.length > 0 ? ' · Trade ' : 'Trade ', formatPrice(hit.price));
			if (hit.value !== null) {
				parts.push(` size ${hit.value.toFixed(0)}`);
			}
		}
		if (parts.length > 0) {
			readout.show(...parts);
		}
	});

	toolbar?.append(rendererGroup, paletteGroup, densityBtn, readout.element);
}
