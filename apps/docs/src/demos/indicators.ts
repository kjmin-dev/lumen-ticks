import { generateCandles } from './data.ts';
import { type DemoContext, HOUR, buildShell, createReadout, el, formatPrice, makeChart } from './shell.ts';

export function mount(ctx: DemoContext): void {
	const { toolbar, stage } = buildShell(ctx);
	const data = generateCandles({
		count: 420,
		stepMs: HOUR,
		startTime: Date.UTC(2025, 1, 1),
		startPrice: 210,
		volatility: 0.007,
		seed: 202,
	});

	const chart = makeChart(ctx, stage, {
		accessibility: { label: 'Price chart with Bollinger Bands, RSI pane, and volume pane' },
		crosshair: { mode: 'nearest' },
		priceScales: {
			oscillator: { paneWeight: 0.36, visible: true },
			volume: { paneWeight: 0.28, visible: true },
		},
	});

	const candles = chart.addSeries('candlestick', { id: 'Price' });
	candles.setData(data);

	const bands = candles.addIndicator('bollinger', {
		id: 'bb',
		params: { period: 20, multiplier: 2 },
		outputs: { middle: { color: '#ffa726', lineStyle: 'dashed' } },
	});
	const ema = candles.addIndicator('ema', {
		id: 'ema',
		params: { period: 20 },
		outputs: { value: { color: '#7e57c2' } },
	});
	const rsi = candles.addIndicator('rsi', { id: 'rsi', params: { period: 14 }, priceScaleId: 'oscillator' });
	rsi.output().addIndicator('sma', {
		id: 'rsi-sma',
		params: { period: 9 },
		priceScaleId: 'oscillator',
		outputs: { value: { color: '#f5b83d' } },
	});

	const volume = chart.addSeries('histogram', {
		id: 'Volume',
		priceScaleId: 'volume',
		color: 'rgba(38, 166, 154, 0.72)',
		base: 0,
	});
	volume.setData({ time: data.time, value: data.volume });

	chart.timeScale().setVisibleLogicalRange({ from: data.time.length - 140, to: data.time.length + 3 });

	const periodGroup = el('div', { class: 'demo-group' });
	periodGroup.append(el('span', { class: 'demo-label' }, 'EMA period'));
	for (const period of [12, 20, 50]) {
		const btn = el(
			'button',
			{ type: 'button', class: 'demo-btn', 'aria-pressed': String(period === 20) },
			String(period),
		);
		btn.addEventListener('click', () => {
			ema.applyOptions({ params: { period } });
			for (const sibling of periodGroup.querySelectorAll('button')) {
				sibling.setAttribute('aria-pressed', String(sibling === btn));
			}
		});
		periodGroup.append(btn);
	}

	let rsiSeparate = true;
	const paneBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'true' }, 'Separate RSI pane');
	paneBtn.addEventListener('click', () => {
		rsiSeparate = !rsiSeparate;
		paneBtn.setAttribute('aria-pressed', String(rsiSeparate));
		chart.priceScale('oscillator').applyOptions({ paneWeight: rsiSeparate ? 0.36 : 0, visible: rsiSeparate });
	});

	let bandsVisible = true;
	const bbBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'true' }, 'Bollinger');
	bbBtn.addEventListener('click', () => {
		bandsVisible = !bandsVisible;
		bbBtn.setAttribute('aria-pressed', String(bandsVisible));
		for (const out of bands.outputs()) {
			out.applyOptions({ visible: bandsVisible });
		}
	});

	const readout = createReadout('Hover to inspect indicator outputs');
	chart.subscribe('crosshairMove', event => {
		const r = event.values.get('rsi.value');
		const e = event.values.get('ema.value');
		if (r !== undefined && 'value' in r && e !== undefined && 'value' in e) {
			readout.show('EMA ', formatPrice(e.value), ' · RSI ', r.value.toFixed(1));
		}
	});

	toolbar?.append(periodGroup, paneBtn, bbBtn, readout.element);
}
