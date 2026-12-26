import type { MarkRenderer } from './backend.js';
import type { EngineClient, MarksTimeline, MarksUpdate } from '@lumen-ticks/engine';
import type { PanePrimitives } from '../drawings/pane-primitives.js';
import type { FrameModel } from '../model/frame-model.js';
import type { PriceScale } from '../model/price-scale.js';
import type { TimeScale } from '../model/time-scale.js';
import type { PriceAxes, PriceAxis } from '../price-axes.js';
import type { ChartLayout } from '../render/layout.js';
import type { AnyMarkOptions, HeatmapOptions, MarkSeriesType, ScatterOptions } from './options.js';
import { HeatmapSeries, type MarkSeries, type MarkSeriesHost, ScatterSeries, checkOptions } from './series.js';
import type { MarkSeriesPlan, MarkSeriesState } from './state.js';
import { type MarksDatafeed, MarkFetches } from './fetches.js';
import { TimeMap } from './time-map.js';

/** What the marks need from the chart. */
export interface ChartMarksHost {
	markRenderer(): MarkRenderer;
	/** The data engine, created with the first series; null once the chart is destroyed. */
	ensureEngine(): EngineClient | null;
	/** Anything on the layers may differ: the frame draws them in full. */
	invalidate(): void;
	/** Data changed and nothing else: the frame fits the scales again and keeps what it can of the layers. */
	dataChanged(): void;
	/** A datafeed request ended: whoever waits for the chart to be idle may have nothing left to wait for. */
	settled(): void;
	/**
	 * Adds a line series that draws nothing and is listed nowhere, whose bars a mark series makes:
	 * the timeline of a chart without bars of its own. Returns its engine id.
	 */
	addTimeline(): number;
	removeTimeline(engineId: number): void;
	/** A series is about to be removed: the indicators that read it go with it. */
	removing(engineId: number): void;
}

/**
 * The heatmap and scatter series of a chart: series whose marks are not bars on the main timeline
 * and are drawn through a pixel buffer. This part owns them, hands the rows the data engine sends
 * to their windows, gives each frame the mapping of times they are drawn with, asks for the rows a
 * view needs, and takes their prices into the autoscale of their price scales.
 *
 * A heatmap is drawn into the series layer below the series, a scatter into the drawings layer
 * above them (below the drawings), each as a primitive of the pane.
 */
export class ChartMarks implements MarkSeriesHost {
	public readonly list: MarkSeries[] = [];
	public readonly map = new TimeMap();
	public mapVersion = 0;
	private readonly _host: ChartMarksHost;
	private readonly _layout: ChartLayout;
	private readonly _scale: TimeScale;
	private readonly _axes: PriceAxes;
	private readonly _primitives: PanePrimitives;
	private readonly _model: FrameModel;
	private _engine: EngineClient | null = null;
	private readonly _byEngineId = new Map<number, MarkSeries>();
	/** What the time map was last set from. */
	private readonly _mapKey = new Float64Array(7).fill(Number.NaN);
	private readonly _extent = { low: 0, high: 0 };
	private _destroyed = false;
	/** Shared hidden timeline line series owned by mark series with `timeline` enabled (-1 when none). */
	private _timelineSeries = -1;
	private _timelineCount = 0;
	/** Marks fetched again from the datafeeds of series. */
	private readonly _fetches: MarkFetches;

	public constructor(
		host: ChartMarksHost,
		layout: ChartLayout,
		scale: TimeScale,
		axes: PriceAxes,
		primitives: PanePrimitives,
		model: FrameModel,
	) {
		this._host = host;
		this._layout = layout;
		this._scale = scale;
		this._axes = axes;
		this._primitives = primitives;
		this._model = model;
		this._fetches = new MarkFetches(
			() => this._engine,
			id => this._byEngineId.get(id),
			() => host.settled(),
		);
	}

	/** Datafeed requests in flight. */
	public get fetching(): number {
		return this._fetches.fetching;
	}

	public abortFetches(series: MarkSeries): void {
		this._fetches.abort(series);
	}

	// The series

	public add(
		type: MarkSeriesType,
		id: string,
		options: Partial<AnyMarkOptions>,
		datafeed: MarksDatafeed<never> | null = null,
		timeline: boolean | { interval?: number } = false,
	): MarkSeries {
		let link: MarksTimeline | null = null;
		let createdTimeline = false;
		if (timeline !== false) {
			const interval = timeline === true ? undefined : timeline.interval;
			const step = interval ?? (type === 'heatmap' ? 0 : DEFAULT_INTERVAL);
			if (!(step >= 0) || !Number.isFinite(step) || (type === 'scatter' && step === 0)) {
				throw new RangeError(
					`lumen-ticks: the timeline of a ${type} needs an interval in milliseconds above 0${type === 'heatmap' ? ', or 0 for a bar per column' : ''}`,
				);
			}
			if (this._timelineSeries < 0) {
				this._timelineSeries = this._host.addTimeline();
				createdTimeline = true;
			}
			link = { series: this._timelineSeries, interval: step };
		}
		let series: MarkSeries;
		try {
			series =
				type === 'heatmap'
					? new HeatmapSeries(this, id, options as Partial<HeatmapOptions>, datafeed, link)
					: new ScatterSeries(this, id, options as Partial<ScatterOptions>, datafeed, link);
		} catch (error) {
			if (createdTimeline) {
				this._host.removeTimeline(this._timelineSeries);
				this._timelineSeries = -1;
			}
			throw error;
		}
		if (link !== null) {
			this._timelineCount++;
		}
		this.list.push(series);
		this._byEngineId.set(series.engineId, series);
		this._attach(series);
		this._host.invalidate();
		return series;
	}

	public remove(series: unknown): boolean {
		const index = this.list.indexOf(series as MarkSeries);
		if (index < 0) {
			return false;
		}
		const removed = this.list.splice(index, 1)[0]!;
		this._host.removing(removed.engineId);
		this._byEngineId.delete(removed.engineId);
		this._fetches.abort(removed);
		this._primitives.layers.detach(removed.primitive);
		removed.release();
		this._engine?.changeMarks(removed.engineId, { op: 'remove' });
		if (removed.timeline !== null) {
			this._timelineCount--;
			if (this._timelineCount <= 0) {
				this._host.removeTimeline(removed.timeline.series);
				this._timelineSeries = -1;
				this._timelineCount = 0;
			}
		}
		this._host.invalidate();
		return true;
	}

	public named(id: string): MarkSeries | undefined {
		return this.list.find(series => series.id === id);
	}

	private _attach(series: MarkSeries): void {
		const primitives = this._primitives;
		if (series.primitive.zOrder !== 'bottom') {
			// The drawings layer is drawn once the chart has its drawings part.
			primitives.ensureDrawings();
		}
		series.attachedScale = series.scaleId;
		primitives.layers.attach(series.primitive, primitives.viewFor(series.scaleId), series);
	}

	public destroy(): void {
		this._destroyed = true;
		this._fetches.destroy();
		for (const series of this.list) {
			series.release();
		}
		this.list.length = 0;
		this._byEngineId.clear();
		this._timelineSeries = -1;
		this._timelineCount = 0;
		this._engine = null;
	}

	/** The pictures the series hold are gone with their canvases: every one is drawn again. */
	public forget(): void {
		for (const series of this.list) {
			series.forget();
		}
	}

	/** Whether a series waits for the code of its renderer, and will be drawn again with it. */
	public get loading(): boolean {
		return this.list.some(series => series.rendererLoading);
	}

	public preferenceChanged(): void {
		for (const series of this.list) series.preferenceChanged();
	}

	public markRenderer(): MarkRenderer {
		return this._host.markRenderer();
	}

	// MarkSeriesHost

	public engine(): EngineClient | null {
		if (this._engine === null && !this._destroyed) {
			const engine = this._host.ensureEngine();
			if (engine !== null) {
				this._engine = engine;
				engine.onmarks = this._onMarks;
				engine.onmarksfetch = event => this._fetches.handle(event);
			}
		}
		return this._engine;
	}

	private readonly _onMarks = (updates: MarksUpdate[]): void => {
		for (const update of updates) {
			this._byEngineId.get(update.series)?.receive(update);
		}
	};

	public optionsChanged(): void {
		this._host.invalidate();
	}

	public rowsChanged(): void {
		this._host.dataChanged();
	}

	public scaleChanged(series: MarkSeries): void {
		if (series.attachedScale !== series.scaleId && this.list.includes(series)) {
			this._primitives.layers.detach(series.primitive);
			this._attach(series);
		}
	}

	public axisOf(series: MarkSeries): PriceAxis {
		return this._axes.get(series.scaleId);
	}

	public paneWidth(): number {
		return this._layout.pane.width;
	}

	public paneHeight(): number {
		return this._layout.pane.height;
	}

	public pixelRatio(): number {
		return this._layout.pixelRatio;
	}

	public document(): Document {
		return this._layout.root.ownerDocument;
	}

	/** Asks the engine for the rows the view of `series` needs, unless its window has or awaits them. */
	public request(series: MarkSeries): void {
		const engine = this.engine();
		if (engine === null || !(series.viewTo >= series.viewFrom)) {
			// Before the first frame: that frame asks.
			this._host.dataChanged();
			return;
		}
		const now = performance.now();
		const request = series.window.plan(
			series.viewFrom,
			series.viewTo,
			series.viewStep,
			series.viewPriceStep,
			series.limit,
			series.margin,
			now,
		);
		if (request !== null) {
			series.window.sent(engine.requestMarks(series.engineId, request), now);
		}
	}

	/**
	 * Asks for the rows a view needs on the price scale as it is: a level whose price bins are taller
	 * than a pixel shows them. Called with the scale of the last frame, so the rows are on their way
	 * early, and once more when the series is drawn: a new range or kind of scale can need a finer
	 * level, and no other frame may follow. The window asks only where the difference matters.
	 */
	public drawn(series: MarkSeries): void {
		const ratio = this._layout.pixelRatio;
		series.viewPriceStep = priceStep(this.axisOf(series).scale, this._layout.pane.height / ratio, ratio);
		this.request(series);
	}

	// The frame

	/**
	 * Called by the model update of a frame, after the bars in view are known and before the price
	 * scales are fitted: sets the mapping of times from the bars the frame draws, asks for the rows
	 * each series needs for the view, and takes their prices into the range of their scales.
	 */
	public frame(): void {
		const list = this.list;
		if (list.length === 0) {
			return;
		}
		const geometry = this._model.geometry;
		const drawn = this._model.drawn;
		const scale = this._scale;
		const map = this.map;
		const key = this._mapKey;
		const version = drawn === null ? -1 : drawn.version;
		const count = drawn === null ? 0 : drawn.count;
		const start = drawn === null ? 0 : drawn.start;
		if (
			key[0] !== version ||
			key[1] !== count ||
			key[2] !== start ||
			key[3] !== geometry.shift ||
			key[4] !== scale.first ||
			key[5] !== geometry.origin ||
			key[6] !== geometry.spacing
		) {
			key[0] = version;
			key[1] = count;
			key[2] = start;
			key[3] = geometry.shift;
			key[4] = scale.first;
			key[5] = geometry.origin;
			key[6] = geometry.spacing;
			if (drawn === null) {
				map.set(EMPTY, 0, 0, 0, 0, 0, 0, 1);
			} else {
				map.set(drawn.time, 0, count, start, drawn.shift, scale.first, geometry.origin, geometry.spacing);
			}
			this.mapVersion++;
			// Scatter series are on the drawings layer, which is drawn again when something of it changed.
			this._primitives.layers.normal.changed = true;
		}
		const width = this._layout.pane.width;
		const ratio = this._layout.pixelRatio;
		const extent = this._extent;
		let fallback = false;
		for (let i = 0; i < list.length; i++) {
			const series = list[i]!;
			const options = series.seriesOptions;
			if (!options.visible || map.count === 0 || width <= 0) {
				continue;
			}
			const axis = this._axes.get(series.scaleId);
			axis.count++;
			const reach = series.reach(ratio);
			series.viewFrom = map.time(-reach);
			series.viewTo = map.time(width + reach);
			series.viewStep = (series.viewTo - series.viewFrom) / (width + 2 * reach);
			if (series.type === 'scatter') {
				// Its levels have buckets of time, which must be no wider than a pixel where the bars are close
				// together. Those of a heatmap are columns, counted over the view.
				const step = map.closeStep(0, width);
				series.viewStep = step < series.viewStep ? step : series.viewStep;
			}
			const priceScale = axis.scale;
			const base = priceScale.base;
			if (base !== base && (priceScale.mode === 'percentage' || priceScale.mode === 'indexed')) {
				// No bars in view give the scale the price its values are relative to.
				const price = series.basePrice();
				priceScale.base = price === 0 ? Number.NaN : price;
			}
			// The scale is that of the last frame until this one is fitted (see `drawn`).
			this.drawn(series);
			if (options.autoscale) {
				series.extent(extent, priceScale.mode === 'logarithmic');
				include(axis, extent.low, extent.high);
			} else {
				fallback = true;
			}
		}
		if (fallback) {
			// A series that does not autoscale follows the others of its scale, also while they have nothing
			// in view and the scale keeps its range. Where there is none to follow, it is fitted after all,
			// in every frame: its prices change as the view moves and with the data.
			for (let i = 0; i < list.length; i++) {
				const series = list[i]!;
				const options = series.seriesOptions;
				if (!options.visible || options.autoscale || map.count === 0 || width <= 0) {
					continue;
				}
				const axis = this._axes.get(series.scaleId);
				if (!(axis.low <= axis.high) && (!axis.scale.hasRange || !this._followed(axis))) {
					series.extent(extent, axis.scale.mode === 'logarithmic');
					include(axis, extent.low, extent.high);
				}
			}
		}
	}

	/** Whether a scale has a series that sets its range: one of the bars, or marks that autoscale. */
	private _followed(axis: PriceAxis): boolean {
		return (
			axis.first !== null ||
			this.list.some(({ scaleId, seriesOptions }) => {
				return seriesOptions.visible && seriesOptions.autoscale && scaleId === axis.id;
			})
		);
	}

	// Saved state

	/** The series as a state holds them, with `order` counted on from `first`. */
	public save(first: number): MarkSeriesState[] {
		return this.list.map((series, i) => ({
			id: series.id,
			type: series.type,
			options: { ...series.seriesOptions },
			pane: 0,
			order: first + i,
		}));
	}

	/** Removes the series a checked plan does not keep: those it does not name, or names as another type. */
	public drop(plans: readonly MarkSeriesPlan[]): void {
		const wanted = new Map(plans.map(plan => [plan.id, plan]));
		for (const series of this.list.slice()) {
			if (wanted.get(series.id)?.type !== series.type) {
				this.remove(series);
			}
		}
	}

	/** Makes the series those of a checked plan: kept by id and type, added, or removed. */
	public restore(plans: readonly MarkSeriesPlan[]): void {
		this.drop(plans);
		const ordered: MarkSeries[] = [];
		const sorted = plans.slice();
		sorted.sort((a, b) => a.order - b.order);
		for (const plan of sorted) {
			let series = this.named(plan.id);
			if (series === undefined) {
				series = this.add(plan.type, plan.id, plan.options);
			} else {
				series.setOptions(plan.options, checkOptions(plan.options));
			}
			ordered.push(series);
		}
		// Drawn in the order of the state, within their layers.
		for (const series of ordered) {
			this._primitives.layers.detach(series.primitive);
		}
		this.list.length = 0;
		for (const series of ordered) {
			this.list.push(series);
			this._attach(series);
		}
	}
}

const EMPTY = new Float64Array(0);

/** Bars of a scatter's timeline, without an interval of its own: a minute. */
const DEFAULT_INTERVAL = 60_000;

/**
 * The least price a device pixel of a pane `height` CSS pixels high spans on a scale, where it is
 * lowest on a logarithmic one; 0 where the scale cannot tell yet.
 */
function priceStep(scale: PriceScale, height: number, ratio: number): number {
	if (!scale.hasRange) {
		return 0;
	}
	const value = 1 / Math.abs(scale.scale * ratio);
	let step = value;
	if (scale.mode === 'logarithmic') {
		step = 10 ** Math.min(scale.yToValue(0), scale.yToValue(height)) * (10 ** value - 1);
	} else if (scale.mode !== 'normal') {
		step = (value / 100) * Math.abs(scale.base);
	}
	return step > 0 && step < Infinity ? step : 0;
}

/** Takes the prices `[low, high]` into the range an axis collects, in the values of its scale. */
function include(axis: PriceAxis, low: number, high: number): void {
	if (!(low <= high)) {
		return;
	}
	const scale = axis.scale;
	const mode = scale.mode;
	if (mode === 'normal') {
		axis.include(low, high);
	} else if (mode === 'logarithmic') {
		if (low > 0) {
			axis.include(Math.log10(low), Math.log10(high));
		}
	} else {
		const base = scale.base;
		if (base === base && base !== 0) {
			axis.include(scale.toValue(low, base), scale.toValue(high, base));
		}
	}
}
