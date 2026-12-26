import type { MarkFrame, MarkRendererReason } from './backend.js';
import type * as GlRenderer from './gl/renderer.js';

type GlModule = typeof GlRenderer;

/** The renderer, once a series of the page has loaded it: later series have it from their first frame. */
let loaded: GlModule | null = null;
let loading: Promise<GlModule> | null = null;

function load(): Promise<GlModule> {
	loading ??= import('./gl/renderer.js').then(
		module => (loaded = module),
		error => {
			// Asked for again by the next series, or when the renderer is chosen again.
			loading = null;
			throw error;
		},
	);
	return loading;
}

/**
 * The WebGL2 renderer of a series, whose code is loaded with the first heatmap or scatter that uses
 * it: a page without one does not pay for it. Until it is there the series is drawn with Canvas 2D,
 * which it also falls back to.
 */
export class LazyGlClient {
	private _client: GlRenderer.GlMarkClient | null = null;
	private _reason: MarkRendererReason | null = null;
	/** Changes when the client is released: a load that ends later is not for it any more. */
	private _generation = 0;
	private readonly _doc: Document;
	private readonly _invalidate: () => void;

	public constructor(doc: Document, invalidate: () => void) {
		this._doc = doc;
		this._invalidate = invalidate;
	}

	/** Has the code loaded, if it is not yet: called before the first frame that could use it. */
	public start(): void {
		if (this._client !== null || this._reason !== null) {
			return;
		}
		if (loaded !== null) {
			this._client = new loaded.GlMarkClient(this._doc, this._invalidate);
			return;
		}
		this._reason = 'initializing';
		const generation = this._generation;
		load().then(
			module => {
				if (this._generation === generation) {
					this._reason = null;
					this._client = new module.GlMarkClient(this._doc, this._invalidate);
					this._invalidate();
				}
			},
			() => {
				if (this._generation === generation) {
					this._reason = 'initialization-failed';
					this._invalidate();
				}
			},
		);
	}

	/** Whether the code is on its way, and the series will be drawn again with it. */
	public get loading(): boolean {
		return this._reason === 'initializing';
	}

	public get bytes(): number {
		return this._client?.bytes ?? 0;
	}

	public get heatPath(): 'values' | 'slots' | null {
		return this._client?.heatPath ?? null;
	}

	public stale(): void {
		this._client?.stale();
	}

	/** Draws a frame, or says why it cannot. */
	public paint(frame: MarkFrame, target: CanvasRenderingContext2D, full: boolean): MarkRendererReason | null {
		this.start();
		return this._client === null ? this._reason : this._client.paint(frame, target, full);
	}

	public release(): void {
		this._generation++;
		this._reason = null;
		this._client?.release();
	}
}
