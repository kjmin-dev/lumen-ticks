import type { ChartState, DrawingType, PriceScaleMode } from '@lumen-ticks/core';
import { generateCandles, generateOrderBookAndTrades } from './data.ts';
import { type DemoContext, MINUTE, buildShell, el, makeChart } from './shell.ts';

export function mount(ctx: DemoContext): void {
	const { shell, toolbar, stage } = buildShell(ctx);
	const statePanel = el('pre', { class: 'demo-state-panel', hidden: '' });
	shell.append(statePanel);

	const stepMs = MINUTE;
	const data = generateCandles({
		count: 5000,
		stepMs,
		startTime: Date.UTC(2025, 4, 1),
		startPrice: 100,
		volatility: 0.0024,
		seed: 2026,
	});
	const tailCount = 260;
	const tailSlice = {
		time: data.time.subarray(data.time.length - tailCount),
		open: data.open.subarray(data.open.length - tailCount),
		high: data.high.subarray(data.high.length - tailCount),
		low: data.low.subarray(data.low.length - tailCount),
		close: data.close.subarray(data.close.length - tailCount),
		volume: data.volume.subarray(data.volume.length - tailCount),
	};
	const { book, trades } = generateOrderBookAndTrades(tailSlice, stepMs, 2027);

	const chart = makeChart(ctx, stage, {
		accessibility: { label: 'Lumen Ticks interactive playground' },
		watermark: { visible: true, text: 'LUMEN PLAYGROUND' },
		crosshair: { mode: 'nearest' },
		markRenderer: 'webgl2',
		priceScales: {
			oscillator: { paneWeight: 0.34, visible: true },
			volume: { paneWeight: 0.24, visible: true },
		},
	});

	const candles = chart.addSeries('candlestick', { id: 'Price' });
	candles.setData(data);
	const vol = chart.addSeries('histogram', {
		id: 'Volume',
		priceScaleId: 'volume',
		color: 'rgba(38, 166, 154, 0.7)',
	});
	vol.setData({ time: data.time, value: data.volume });

	let bb = candles.addIndicator('bollinger', { id: 'bb', params: { period: 20, multiplier: 2 } });
	let ema = candles.addIndicator('ema', {
		id: 'ema',
		params: { period: 50 },
		outputs: { value: { color: '#f5b83d' } },
	});
	let rsi = candles.addIndicator('rsi', { id: 'rsi', params: { period: 14 }, priceScaleId: 'oscillator' });

	const heat = chart.addSeries('heatmap', {
		id: 'Book',
		palette: 'heat',
		valueScale: 'log',
		opacity: 0.8,
		visible: false,
	});
	heat.setData(book);
	const scatter = chart.addSeries('scatter', {
		id: 'Trades',
		palette: 'turbo',
		shape: 'circle',
		barAlign: 'start',
		visible: false,
	});
	scatter.setData(trades);

	chart.timeScale().setVisibleLogicalRange({ from: data.time.length - 160, to: data.time.length + 4 });

	// Layer toggles.
	let bbOn = true;
	const bbBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'true' }, 'Bollinger');
	bbBtn.addEventListener('click', () => {
		bbOn = !bbOn;
		bbBtn.setAttribute('aria-pressed', String(bbOn));
		if (bbOn) {
			bb = candles.addIndicator('bollinger', { id: 'bb', params: { period: 20, multiplier: 2 } });
		} else {
			bb.remove();
		}
	});

	let emaOn = true;
	const emaBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'true' }, 'EMA 50');
	emaBtn.addEventListener('click', () => {
		emaOn = !emaOn;
		emaBtn.setAttribute('aria-pressed', String(emaOn));
		if (emaOn) {
			ema = candles.addIndicator('ema', {
				id: 'ema',
				params: { period: 50 },
				outputs: { value: { color: '#f5b83d' } },
			});
		} else {
			ema.remove();
		}
	});

	let rsiOn = true;
	const rsiBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'true' }, 'RSI pane');
	rsiBtn.addEventListener('click', () => {
		rsiOn = !rsiOn;
		rsiBtn.setAttribute('aria-pressed', String(rsiOn));
		chart.priceScale('oscillator').applyOptions({ paneWeight: rsiOn ? 0.34 : 0, visible: rsiOn });
		if (rsiOn) {
			rsi = candles.addIndicator('rsi', { id: 'rsi', params: { period: 14 }, priceScaleId: 'oscillator' });
		} else {
			rsi.remove();
		}
	});

	let marksOn = false;
	const marksBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'false' }, 'Book + Trades');
	marksBtn.addEventListener('click', () => {
		marksOn = !marksOn;
		marksBtn.setAttribute('aria-pressed', String(marksOn));
		heat.applyOptions({ visible: marksOn });
		scatter.applyOptions({ visible: marksOn });
	});

	// Scale mode selector.
	const scaleSelect = el('select', { class: 'demo-select', 'aria-label': 'Price scale mode' });
	for (const mode of ['normal', 'logarithmic', 'percentage', 'indexed'] as PriceScaleMode[]) {
		scaleSelect.add(new Option(`Scale: ${mode}`, mode));
	}
	scaleSelect.addEventListener('change', () => {
		chart.priceScale().applyOptions({ mode: scaleSelect.value as PriceScaleMode });
	});

	// Drawing tool selector.
	const drawSelect = el('select', { class: 'demo-select', 'aria-label': 'Drawing tool' });
	drawSelect.add(new Option('Draw: none', ''));
	for (const [type, label] of [
		['trendLine', 'Trend line'],
		['rectangle', 'Rectangle'],
		['fibRetracement', 'Fibonacci'],
		['horizontalLine', 'Horizontal line'],
		['priceRange', 'Price range'],
	] as [DrawingType, string][]) {
		drawSelect.add(new Option(`Draw: ${label}`, type));
	}
	drawSelect.addEventListener('change', () => {
		if (drawSelect.value === '') {
			chart.drawings().cancelTool();
		} else {
			chart.drawings().startTool(drawSelect.value as DrawingType, { color: '#2962ff' });
		}
	});
	chart.drawings().subscribe('created', () => {
		drawSelect.value = '';
	});

	// Save / restore JSON state.
	let savedState: ChartState | null = null;
	const saveBtn = el('button', { type: 'button', class: 'demo-btn' }, 'Save state');
	const restoreBtn = el('button', { type: 'button', class: 'demo-btn', disabled: '' }, 'Restore');
	saveBtn.addEventListener('click', () => {
		savedState = chart.saveState();
		restoreBtn.removeAttribute('disabled');
		statePanel.hidden = false;
		statePanel.textContent = JSON.stringify(savedState, null, 2);
	});
	restoreBtn.addEventListener('click', () => {
		if (savedState !== null) {
			chart.restoreState(savedState);
		}
	});

	const fitBtn = el('button', { type: 'button', class: 'demo-btn' }, 'Fit');
	fitBtn.addEventListener('click', () => chart.timeScale().fitContent());

	toolbar?.append(bbBtn, emaBtn, rsiBtn, marksBtn, scaleSelect, drawSelect, saveBtn, restoreBtn, fitBtn);
}
