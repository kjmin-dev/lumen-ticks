---
title: Architecture
description: How Lumen Ticks splits work between the main thread and the worker engine, stores data in columnar chunks, builds level-of-detail pyramids, and shares browser resources.
---

Lumen Ticks follows four core design rules from [docs/design.md](https://github.com/kjmin-dev/lumen-ticks/blob/main/docs/design.md):

1. **Per-frame work scales with visible pixels; per-tick work stays constant.**
2. **Algorithmic wins (level of detail, incremental indicator state) come before micro-optimization.**
3. **Every optimization must pass a measured browser benchmark gate before landing.**
4. **No special host-page requirements.** Workers, WebGPU, WebGL2, and `SharedArrayBuffer` are optional and fall back cleanly.

## Process split

```text
Main thread                              Data engine (worker; time-sliced on main if blocked)
┌───────────────────────────────┐       ┌───────────────────────────────────┐
│ API & Datafeed adapter        │ bars, │ Chunked columnar store (owner)    │
│ Model: TimeScale, PriceScale  │ ticks │ LOD pyramid (16, 64, 256, ...)    │
│ Window cache: visible range   │──────▶│ Indicator engine (full &          │
│   ±2 screens & coarse LODs    │◀──────│   incremental, holds state)       │
│ View: f32 coordinate buffers  │ snap- │ Mark stores (heatmap & scatter)   │
│ Renderer: Canvas 2D + WebGL2/ │ shots,│ Custom indicator ES modules       │
│   WebGPU mark layers          │patches└───────────────────────────────────┘
│ Input, hit testing, drawings  │
└───────────────────────────────┘
```

- **Single owner**: Only the data engine holds full bar history, mark history, and indicator state. The main thread keeps a sliding window around the viewport plus coarse LOD levels, swapping in raw bars asynchronously after fast scrolls.
- **Single patch per tick**: Each live tick goes to the engine, which replies with one patch containing the updated tail bar, affected LOD buckets, and updated tail values for every indicator. Bars and indicators never fall out of sync by a frame.
- **Same async protocol everywhere**: Whether the engine runs in a Web Worker or in short slices on the main thread, the calling code uses the exact same protocol.

## Chunked columnar store and LOD pyramid

- Bars are stored in fixed **8,192-row chunks** of `Float64Array` columns (`time`, `open`, `high`, `low`, `close`, `volume`) inside a deque. Prepends and appends run in O(1) time with stable signed global indexes.
- When `memoryLimit` is set with a [datafeed](/guides/datafeed/), distant chunks are evicted while keeping time summaries and checksums to validate data when it is fetched again.
- **Level-of-detail pyramids** group bars by powers of 4 starting at 16 (`16, 64, 256, ...`), keeping the first open, highest high, lowest low, last close, and min/max extremes for lines and indicator outputs.

## Layered rendering and GPU mark backends

- **Three Canvas 2D pane layers** (series, drawings, crosshair/overlay) plus separate axis canvases keep redraw areas small. When a tick only changes the latest bar on a GPU-rasterized canvas, `redraw: 'auto'` repaints only the affected device-pixel columns.
- **Mark series** (`heatmap` and `scatter`) render on a per-chart backend: `webgl2` (default, sharing one GL context per document), `webgpu` (specialized compute and instanced paths with automatic fallback to WebGL2 and Canvas 2D), or `canvas2d`.
- **Shared page resources**: Multiple charts on one page share a bounded worker pool, one two-phase `requestAnimationFrame` loop (all DOM reads before all writes), one `ResizeObserver`, one `IntersectionObserver` (pausing off-screen draws), and shared time-zone offset tables.

## Design documents

Full design records and per-stage notes live in the repository:

- [High-performance chart engine design](https://github.com/kjmin-dev/lumen-ticks/blob/main/docs/design.md)
- [Stage 2: Level of detail & memory limit](https://github.com/kjmin-dev/lumen-ticks/blob/main/docs/design/stage-2.md)
- [Stage 3: Indicators & plugins](https://github.com/kjmin-dev/lumen-ticks/blob/main/docs/design/stage-3-indicators.md)
- [Stage 4: Price axes, drawings, time zones, save/restore](https://github.com/kjmin-dev/lumen-ticks/blob/main/docs/README.md#what-each-stage-built)
- [Stage 5: Heatmap, scatter & mark renderers](https://github.com/kjmin-dev/lumen-ticks/blob/main/docs/design/stage-5-heatmap-scatter.md)
