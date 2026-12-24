import type { PriceScaleMode } from '@lumen-ticks/core';
import { generateCandles } from './data.ts';
import { type DemoContext, HOUR, buildShell, createReadout, el, makeChart } from './shell.ts';

export function mount(ctx: DemoContext): void {
	const { toolbar, stage } = buildShell(ctx);
	const primary = generateCandles({
		count: 320,
		stepMs: HOUR,
		startTime: Date.UTC(2025, 0, 15),
		startPrice: 120,
		volatility: 0.0085,
		seed: 303,
	});
	const compare = generateCandles({
		count: 320,
		stepMs: HOUR,
		startTime: Date.UTC(2025, 0, 15),
		startPrice: 4800,
		volatility: 0.0075,
		seed: 309,
	});

	const chart = makeChart(ctx, stage, {
		accessibility: { label: 'Dual price scale comparison chart' },
		priceScale: { mode: 'normal' },
		priceScales: {
			compare: { visible: true, position: 'left', mode: 'percentage' },
			volume: { visible: false, scaleMargins: { top: 0.82, bottom: 0 } },
		},
	});

	const candles = chart.addSeries('candlestick', { id: 'Primary', minMove: 0.25 });
	candles.setData(primary);
	const benchmark = chart.addSeries('line', {
		id: 'Benchmark',
		priceScaleId: 'compare',
		color: '#2962ff',
		lineWidth: 2,
	});
	benchmark.setData({ time: compare.time, value: compare.close });
	const vol = chart.addSeries('histogram', {
		id: 'Volume',
		priceScaleId: 'volume',
		color: 'rgba(38, 166, 154, 0.35)',
	});
	vol.setData({ time: primary.time, value: primary.volume });

	chart.timeScale().setVisibleLogicalRange({ from: 170, to: 324 });

	const modeGroup = el('div', { class: 'demo-group' });
	modeGroup.append(el('span', { class: 'demo-label' }, 'Right scale'));
	const modes: PriceScaleMode[] = ['normal', 'logarithmic', 'percentage', 'indexed'];
	for (const mode of modes) {
		const btn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': String(mode === 'normal') }, mode);
		btn.addEventListener('click', () => {
			chart.priceScale().applyOptions({ mode });
			for (const sibling of modeGroup.querySelectorAll('button')) {
				sibling.setAttribute('aria-pressed', String(sibling === btn));
			}
		});
		modeGroup.append(btn);
	}

	let inverted = false;
	const invertBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'false' }, 'Invert');
	invertBtn.addEventListener('click', () => {
		inverted = !inverted;
		invertBtn.setAttribute('aria-pressed', String(inverted));
		chart.priceScale().applyOptions({ invertScale: inverted });
	});

	const hint = createReadout('Drag either price axis to scale · Double-click to reset');
	toolbar?.append(modeGroup, invertBtn, hint.element);
}
