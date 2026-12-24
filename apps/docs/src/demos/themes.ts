import type { CrosshairMode } from '@lumen-ticks/core';
import { generateCandles } from './data.ts';
import { type DemoContext, HOUR, buildShell, el, makeChart } from './shell.ts';

export function mount(ctx: DemoContext): void {
	const { toolbar, stage } = buildShell(ctx);
	const data = generateCandles({
		count: 220,
		stepMs: HOUR,
		startTime: Date.UTC(2025, 2, 10),
		startPrice: 310,
		volatility: 0.0055,
		seed: 808,
	});

	const chart = makeChart(ctx, stage, {
		accessibility: { label: 'Styled candlestick and step line chart' },
		grid: { vertLines: { visible: false }, horzLines: { style: 'dashed' } },
		crosshair: { mode: 'magnet' },
		watermark: { visible: true, text: 'HOLLOW · STEP' },
	});

	const candles = chart.addSeries('candlestick', {
		id: 'Price',
		upColor: 'rgba(0, 0, 0, 0)',
		borderVisible: true,
		priceLineStyle: 'dotted',
	});
	candles.setData(data);

	const avg = new Float64Array(data.close.length);
	let smooth = data.close[0]!;
	for (let i = 0; i < data.close.length; i++) {
		smooth += (data.close[i]! - smooth) * 0.08;
		avg[i] = smooth;
	}
	const stepLine = chart.addSeries('line', {
		id: 'Step average',
		color: '#f5b83d',
		lineType: 'step',
		lineStyle: 'dashed',
		lineWidth: 1.5,
	});
	stepLine.setData({ time: data.time, value: avg });
	chart.timeScale().setVisibleLogicalRange({ from: 110, to: 224 });

	let hollow = true;
	const hollowBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'true' }, 'Hollow candles');
	hollowBtn.addEventListener('click', () => {
		hollow = !hollow;
		hollowBtn.setAttribute('aria-pressed', String(hollow));
		candles.applyOptions({ upColor: hollow ? 'rgba(0, 0, 0, 0)' : '#26a69a', borderVisible: hollow });
	});

	const crossGroup = el('div', { class: 'demo-group' });
	crossGroup.append(el('span', { class: 'demo-label' }, 'Crosshair'));
	for (const mode of ['magnet', 'normal', 'nearest'] as CrosshairMode[]) {
		const btn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': String(mode === 'magnet') }, mode);
		btn.addEventListener('click', () => {
			chart.applyOptions({ crosshair: { mode } });
			for (const sibling of crossGroup.querySelectorAll('button')) {
				sibling.setAttribute('aria-pressed', String(sibling === btn));
			}
		});
		crossGroup.append(btn);
	}

	let watermark = true;
	const wmBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'true' }, 'Watermark');
	wmBtn.addEventListener('click', () => {
		watermark = !watermark;
		wmBtn.setAttribute('aria-pressed', String(watermark));
		chart.applyOptions({ watermark: { visible: watermark } });
	});

	toolbar?.append(hollowBtn, crossGroup, wmBtn);
}
