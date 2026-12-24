import { generateCandles } from './data.ts';
import { type DemoContext, MINUTE, buildShell, createReadout, el, formatPrice, makeChart } from './shell.ts';

export function mount(ctx: DemoContext): void {
	const { toolbar, stage } = buildShell(ctx);
	const data = generateCandles({
		count: 25_000,
		stepMs: MINUTE,
		startTime: Date.UTC(2025, 0, 1),
		startPrice: 184.5,
		volatility: 0.0028,
		seed: 101,
	});

	const chart = makeChart(ctx, stage, {
		accessibility: { label: 'LUMEN/USD 1-minute candlesticks with Bollinger Bands and EMA 50' },
		watermark: { visible: true, text: 'LUMEN · 1m' },
		crosshair: { mode: 'normal' },
	});

	const candles = chart.addSeries('candlestick', { id: 'LUMEN' });
	candles.setData(data);
	let bands = candles.addIndicator('bollinger', { params: { period: 20, multiplier: 2 } });
	let ema = candles.addIndicator('ema', { params: { period: 50 }, outputs: { value: { color: '#f5b83d' } } });

	const count = data.time.length;
	chart.timeScale().setVisibleLogicalRange({ from: count - 130, to: count + 4 });

	// Live ticks updating the tail bar and starting a new bar every 18 ticks.
	let lastTime = data.time[count - 1]!;
	let barOpen = data.open[count - 1]!;
	let barHigh = data.high[count - 1]!;
	let barLow = data.low[count - 1]!;
	let price = data.close[count - 1]!;
	let barVolume = data.volume[count - 1]!;
	let live = true;
	let tickIndex = 0;

	const status = el('span', { class: 'demo-status' });
	const dot = el('span', { class: 'demo-dot' });
	const statusLabel = el('span', {}, '25,000 bars · Live');
	status.append(dot, statusLabel);

	const liveBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'true' }, 'Live ticks');
	liveBtn.addEventListener('click', () => {
		live = !live;
		liveBtn.setAttribute('aria-pressed', String(live));
		dot.className = live ? 'demo-dot' : 'demo-dot demo-dot--paused';
		statusLabel.textContent = live ? '25,000 bars · Live' : '25,000 bars · Paused';
	});

	let showIndicators = true;
	const indBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'true' }, 'Bollinger + EMA');
	indBtn.addEventListener('click', () => {
		showIndicators = !showIndicators;
		indBtn.setAttribute('aria-pressed', String(showIndicators));
		if (showIndicators) {
			bands = candles.addIndicator('bollinger', { params: { period: 20, multiplier: 2 } });
			ema = candles.addIndicator('ema', { params: { period: 50 }, outputs: { value: { color: '#f5b83d' } } });
		} else {
			bands.remove();
			ema.remove();
		}
	});

	const fitBtn = el('button', { type: 'button', class: 'demo-btn' }, 'Fit all 25k');
	fitBtn.addEventListener('click', () => chart.timeScale().fitContent());

	const recentBtn = el('button', { type: 'button', class: 'demo-btn' }, 'Latest');
	recentBtn.addEventListener('click', () =>
		chart.timeScale().setVisibleLogicalRange({ from: count - 130, to: count + 4 }),
	);

	const readout = createReadout('', 'O 100.00 H 100.00 L 100.00 C 100.00'.length);
	const renderReadout = (o: number, h: number, l: number, c: number) => {
		readout.show('O ', formatPrice(o), ' H ', formatPrice(h), ' L ', formatPrice(l), ' C ', formatPrice(c));
		const trend = c >= o ? 'up' : 'down';
		if (readout.element.dataset.trend !== trend) {
			readout.element.dataset.trend = trend;
		}
	};
	renderReadout(barOpen, barHigh, barLow, price);

	chart.subscribe('crosshairMove', event => {
		const value = event.values.get('LUMEN');
		if (value !== undefined && 'close' in value) {
			renderReadout(value.open, value.high, value.low, value.close);
		} else if (event.point === null) {
			renderReadout(barOpen, barHigh, barLow, price);
		}
	});

	toolbar?.append(status, liveBtn, indBtn, fitBtn, recentBtn, readout.element);

	const timer = window.setInterval(() => {
		if (!live) {
			return;
		}
		tickIndex++;
		if (tickIndex % 18 === 0) {
			lastTime += MINUTE;
			barOpen = price;
			barHigh = price;
			barLow = price;
			barVolume = 140;
		}
		const step = (Math.sin(tickIndex * 0.73) * 0.42 + Math.cos(tickIndex * 1.91) * 0.31) * 0.45;
		price = Math.max(10, price + step);
		barHigh = Math.max(barHigh, price);
		barLow = Math.min(barLow, price);
		barVolume += 12;
		candles.update({ time: lastTime, open: barOpen, high: barHigh, low: barLow, close: price, volume: barVolume });
		if (tickIndex % 3 === 0) {
			renderReadout(barOpen, barHigh, barLow, price);
		}
	}, 180);
	ctx.onCleanup(() => window.clearInterval(timer));
}
