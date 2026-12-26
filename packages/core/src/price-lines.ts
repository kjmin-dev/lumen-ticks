import type { LineStyle } from './options.js';
import { definedOnly, shallowEqual } from './options.js';

/** A horizontal line at a price of a series, such as an order or an alert (see `SeriesApi.createPriceLine`). */
export interface PriceLineOptions {
	price: number;
	/** Color of the line and its labels; empty (default) takes the color of the series. */
	color: string;
	/** Width in CSS pixels. */
	lineWidth: number;
	lineStyle: LineStyle;
	lineVisible: boolean;
	/** Show the price as a label on the price axis. */
	axisLabelVisible: boolean;
	/** Text at the end of the line, beside the axis. */
	title: string;
	/** Keep the price in view while the scale autoscales and the series has bars in view. */
	autoscale: boolean;
}

/** A price line of a series. It is not part of saved state, and a restore leaves it where it is. */
export interface PriceLineApi {
	applyOptions(options: Partial<PriceLineOptions>): void;
	options(): Readonly<PriceLineOptions>;
	remove(): void;
}

const DEFAULTS: Omit<PriceLineOptions, 'price'> = {
	color: '',
	lineWidth: 1,
	lineStyle: 'dashed',
	lineVisible: true,
	axisLabelVisible: true,
	title: '',
	autoscale: false,
};

export class PriceLine implements PriceLineApi {
	public current: PriceLineOptions;
	private readonly _changed: () => void;
	private readonly _remove: (line: PriceLine) => void;

	public constructor(
		options: Partial<PriceLineOptions> & { price: number },
		changed: () => void,
		remove: (line: PriceLine) => void,
	) {
		this.current = checked({ ...DEFAULTS, ...definedOnly(options) } as PriceLineOptions);
		this._changed = changed;
		this._remove = remove;
	}

	public applyOptions(options: Partial<PriceLineOptions>): void {
		const next = checked({ ...this.current, ...definedOnly(options) } as PriceLineOptions);
		if (!shallowEqual(this.current, next)) {
			this.current = next;
			this._changed();
		}
	}

	public options(): Readonly<PriceLineOptions> {
		return this.current;
	}

	public remove(): void {
		this._remove(this);
	}
}

function checked(options: PriceLineOptions): PriceLineOptions {
	if (!Number.isFinite(options.price)) {
		throw new Error('lumen-ticks: a price line needs a finite price');
	}
	return options;
}
