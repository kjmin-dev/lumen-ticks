import type { DrawTarget, PanePrimitive, PaneView, PrimitiveBounds } from '@lumen-ticks/core';
import { generateCandles } from './data.ts';
import { type DemoContext, HOUR, buildShell, el, makeChart } from './shell.ts';

class HighlightBand implements PanePrimitive {
	public readonly zOrder = 'bottom' as const;
	private left = 0;
	private right = 0;
	private readonly from: number;
	private readonly to: number;
	private readonly label: string;
	private readonly color: string;

	public constructor(from: number, to: number, label: string, color: string) {
		this.from = from;
		this.to = to;
		this.label = label;
		this.color = color;
	}

	public update(view: PaneView, bounds: PrimitiveBounds): void {
		this.left = view.logicalToX(view.timeToLogical(this.from));
		this.right = view.logicalToX(view.timeToLogical(this.to));
		bounds.left = Math.min(this.left, this.right);
		bounds.right = Math.max(this.left, this.right);
	}

	public draw({ context, pixelRatio, height }: DrawTarget): void {
		const x = this.left * pixelRatio;
		const w = (this.right - this.left) * pixelRatio;
		if (w <= 0) {
			return;
		}
		context.save();
		context.fillStyle = this.color;
		context.fillRect(x, 0, w, height * pixelRatio);
		context.fillStyle = 'rgba(130, 150, 185, 0.9)';
		context.font = `${Math.round(11 * pixelRatio)}px -apple-system, BlinkMacSystemFont, sans-serif`;
		context.fillText(this.label, x + 8 * pixelRatio, 18 * pixelRatio);
		context.restore();
	}
}

export function mount(ctx: DemoContext): void {
	const { toolbar, stage } = buildShell(ctx);
	const data = generateCandles({
		count: 200,
		stepMs: HOUR,
		startTime: Date.UTC(2025, 3, 1),
		startPrice: 140,
		volatility: 0.0055,
		seed: 909,
	});

	const chart = makeChart(ctx, stage, {
		accessibility: { label: 'Chart with custom pane primitive and custom indicator renderer' },
	});
	const candles = chart.addSeries('candlestick', { id: 'Price' });
	candles.setData(data);

	const band1 = new HighlightBand(data.time[95]!, data.time[128]!, 'Accumulation', 'rgba(41, 98, 255, 0.1)');
	const band2 = new HighlightBand(data.time[148]!, data.time[176]!, 'Breakout window', 'rgba(38, 166, 154, 0.11)');
	chart.attachPrimitive(band1);
	chart.attachPrimitive(band2);

	const sma = candles.addIndicator('sma', { params: { period: 14 } });
	let dottedDots = true;
	const applyCustomRenderer = () => {
		if (dottedDots) {
			sma.output().setRenderer({
				draw({ context, pixelRatio }, items) {
					context.fillStyle = '#f5b83d';
					const r = 2.4 * pixelRatio;
					// One path for all dots, filled once: a fill per dot is a draw call per dot.
					context.beginPath();
					for (let i = 0; i < items.count; i++) {
						const x = items.x[i]!;
						const y = items.yClose[i]!;
						context.moveTo(x + r, y);
						context.arc(x, y, r, 0, Math.PI * 2);
					}
					context.fill();
				},
			});
		} else {
			sma.output().setRenderer(null);
		}
	};
	applyCustomRenderer();
	chart.timeScale().setVisibleLogicalRange({ from: 85, to: 202 });

	const renderBtn = el(
		'button',
		{ type: 'button', class: 'demo-btn', 'aria-pressed': 'true' },
		'Custom dot renderer (SMA 14)',
	);
	renderBtn.addEventListener('click', () => {
		dottedDots = !dottedDots;
		renderBtn.setAttribute('aria-pressed', String(dottedDots));
		applyCustomRenderer();
	});

	let bandsAttached = true;
	const bandsBtn = el('button', { type: 'button', class: 'demo-btn', 'aria-pressed': 'true' }, 'Bottom primitives');
	bandsBtn.addEventListener('click', () => {
		bandsAttached = !bandsAttached;
		bandsBtn.setAttribute('aria-pressed', String(bandsAttached));
		if (bandsAttached) {
			chart.attachPrimitive(band1);
			chart.attachPrimitive(band2);
		} else {
			chart.detachPrimitive(band1);
			chart.detachPrimitive(band2);
		}
	});

	toolbar?.append(renderBtn, bandsBtn);
}
