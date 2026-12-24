import type { DrawingType } from '@lumen-ticks/core';
import { generateCandles } from './data.ts';
import { type DemoContext, HOUR, buildShell, createReadout, el, makeChart } from './shell.ts';

export function mount(ctx: DemoContext): void {
	const { toolbar, stage } = buildShell(ctx);
	const data = generateCandles({
		count: 260,
		stepMs: HOUR,
		startTime: Date.UTC(2025, 2, 1),
		startPrice: 150,
		volatility: 0.0065,
		seed: 404,
	});

	const chart = makeChart(ctx, stage, {
		accessibility: { label: 'Interactive financial chart with drawing tools' },
		crosshair: { mode: 'magnet' },
	});
	const candles = chart.addSeries('candlestick', { id: 'Price' });
	candles.setData(data);
	chart.timeScale().setVisibleLogicalRange({ from: 120, to: 264 });

	const drawings = chart.drawings();
	const seedDrawings = () => {
		drawings.clear();
		const n = data.time.length;
		// Find the true swing high and swing low across the visible slice so the Fibonacci
		// retracement spans a clear vertical range with legible level labels.
		let swingHiIdx = n - 125;
		let swingLoIdx = n - 70;
		for (let i = n - 132; i < n - 85; i++) {
			if (data.high[i]! > data.high[swingHiIdx]!) {
				swingHiIdx = i;
			}
		}
		for (let i = n - 78; i < n - 35; i++) {
			if (data.low[i]! < data.low[swingLoIdx]!) {
				swingLoIdx = i;
			}
		}

		drawings.add({
			type: 'fibRetracement',
			points: [
				{ time: data.time[swingHiIdx]!, price: data.high[swingHiIdx]! },
				{ time: data.time[swingLoIdx]!, price: data.low[swingLoIdx]! },
			],
			options: { color: '#2962ff', fillColor: 'rgba(41, 98, 255, 0.06)' },
		});
		drawings.add({
			type: 'trendLine',
			points: [
				{ time: data.time[swingHiIdx]!, price: data.high[swingHiIdx]! },
				{ time: data.time[n - 18]!, price: data.high[n - 18]! + 0.5 },
			],
			options: { color: '#f5b83d', lineWidth: 2, text: 'Resistance trend' },
		});
		const zoneTop = data.high[n - 32]! + 1.4;
		drawings.add({
			type: 'rectangle',
			points: [
				{ time: data.time[n - 46]!, price: zoneTop },
				{ time: data.time[n - 6]!, price: zoneTop - 2.6 },
			],
			options: { color: '#26a69a', fillColor: 'rgba(38, 166, 154, 0.15)', text: 'Demand zone' },
		});
	};
	seedDrawings();

	const tools: [DrawingType, string][] = [
		['trendLine', 'Trend'],
		['rectangle', 'Rectangle'],
		['fibRetracement', 'Fibonacci'],
		['horizontalLine', 'H-Line'],
		['priceRange', 'Range'],
	];

	const toolButtons = new Map<DrawingType, HTMLButtonElement>();
	const syncToolButtons = () => {
		const active = drawings.activeTool();
		for (const [type, btn] of toolButtons) {
			btn.setAttribute('aria-pressed', String(active === type));
		}
	};

	const group = el('div', { class: 'demo-group' });
	group.append(el('span', { class: 'demo-label' }, 'Tool'));
	for (const [type, label] of tools) {
		const btn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'false' }, label);
		btn.addEventListener('click', () => {
			if (drawings.activeTool() === type) {
				drawings.cancelTool();
			} else {
				drawings.startTool(type, { color: '#2962ff' });
			}
			syncToolButtons();
		});
		toolButtons.set(type, btn);
		group.append(btn);
	}

	const resetBtn = el('button', { type: 'button', class: 'demo-btn' }, 'Reset');
	resetBtn.addEventListener('click', () => {
		drawings.cancelTool();
		seedDrawings();
		syncToolButtons();
	});

	const clearBtn = el('button', { type: 'button', class: 'demo-btn' }, 'Clear');
	clearBtn.addEventListener('click', () => {
		drawings.cancelTool();
		drawings.clear();
		syncToolButtons();
	});

	const readout = createReadout('Click a tool to draw · Drag handles to edit · Del removes');
	drawings.subscribe('created', drawing => {
		syncToolButtons();
		readout.show(`Created ${drawing.type} (${drawings.list().length} total)`);
	});
	drawings.subscribe('selected', drawing => {
		readout.show(
			drawing === null ? 'Click a tool to draw · Drag handles to edit' : `Selected ${drawing.type} (Del to remove)`,
		);
	});

	toolbar?.append(group, resetBtn, clearBtn, readout.element);
}
