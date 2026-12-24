import { generateCandles } from './data.ts';
import {
	type DemoContext,
	HOUR,
	buildShell,
	createReadout,
	el,
	formatPrice,
	formatUtcTime,
	makeChart,
} from './shell.ts';

export function mount(ctx: DemoContext): void {
	const { toolbar, stage } = buildShell(ctx, { split: true });
	const topPane = el('div', { class: 'demo-pane demo-pane--top' });
	const bottomPane = el('div', { class: 'demo-pane demo-pane--bottom' });
	stage.append(topPane, bottomPane);

	const data = generateCandles({
		count: 340,
		stepMs: HOUR,
		startTime: Date.UTC(2025, 1, 10),
		startPrice: 92,
		volatility: 0.006,
		seed: 707,
	});

	const priceChart = makeChart(ctx, topPane, {
		accessibility: { label: 'Synchronized price chart' },
		timeScale: { visible: false },
	});
	const volumeChart = makeChart(ctx, bottomPane, {
		accessibility: { label: 'Synchronized volume chart' },
	});

	const candles = priceChart.addSeries('candlestick', { id: 'Price' });
	candles.setData(data);
	const vol = volumeChart.addSeries('histogram', { id: 'Volume', color: '#26a69a', base: 0 });
	vol.setData({ time: data.time, value: data.volume });

	const initial = { from: 190, to: 344 };
	priceChart.timeScale().setVisibleLogicalRange(initial);
	volumeChart.timeScale().setVisibleLogicalRange(initial);

	const readout = createReadout('Move pointer or pan/zoom either chart to sync both');
	toolbar?.append(el('span', { class: 'demo-label' }, 'Synced charts'), readout.element);

	const charts = [priceChart, volumeChart];
	for (const chart of charts) {
		const others = charts.filter(other => other !== chart);
		chart.subscribe('crosshairMove', event => {
			if (event.source === 'api') {
				return;
			}
			for (const other of others) {
				if (event.time === null) {
					other.clearCrosshairPosition();
				} else {
					other.setCrosshairPosition(event.time, null);
				}
			}
			if (event.time !== null) {
				const bar = event.values.get('Price');
				const v = event.values.get('Volume');
				const time = `${formatUtcTime(event.time)} UTC`;
				if (bar !== undefined && 'close' in bar) {
					readout.show(`${time} · Close `, formatPrice(bar.close));
				} else if (v !== undefined && 'value' in v) {
					readout.show(`${time} · Vol `, String(Math.round(v.value)));
				} else {
					readout.show(time);
				}
			}
		});
		chart.timeScale().subscribe('visibleLogicalRangeChange', range => {
			if (range !== null) {
				for (const other of others) {
					other.timeScale().setVisibleLogicalRange(range);
				}
			}
		});
	}
}
