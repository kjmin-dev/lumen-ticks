# Several charts on one page

```ts
import { configureWorker, createChart, createWorkerPool } from '@lumen-ticks/core';

// Optional: cap shared workers globally (equivalent to `setMaxWorkers(2)`), or set a bundler entry once.
configureWorker({ maxWorkers: 2 });
const charts = cells.map(cell => createChart(cell));

// Optional: isolate a heavy flagship chart on its own worker, or create a separate pre-warmed pool.
const watchlistPool = createWorkerPool({ maxWorkers: 2 });
watchlistPool.warmup(1);
const mainChart = createChart(mainCell, { worker: 'dedicated' });
```

Multiple charts on the same page automatically share browser resources instead of spinning up separate loops, observers, and workers:

- **Worker pool:** The first charts each receive a worker up to the pool limit (`min(4, hardwareConcurrency - 1)` by default). Additional charts are assigned to the worker with the fewest charts. Inside a shared worker, each chart runs its own engine instance in short time slices of a few milliseconds, and a worker terminates automatically when its last chart is destroyed.
  - Call `configureWorker({ maxWorkers: n })` (or `setMaxWorkers(n)`) to change the cap for future charts (`1` shares one worker globally; `Infinity` gives every chart its own). Read the active settings with `getMaxWorkers()` and `getWorkerConfig()`.
  - Charts configured with the same worker URL, bundler constructor (`?worker`), or factory automatically share workers.
  - Pass `worker: 'dedicated'` to isolate a heavy chart on its own thread, or use `createWorkerPool(...)` for an independent pool with optional `warmup()` and `destroy()`.
- **Animation frames:** A single `requestAnimationFrame` loop renders every dirty chart in two phases—all layout reads before all DOM writes—so charts never cause layout thrashing, and an error in one chart cannot break the others. Charts updated by an event handler (such as [synced charts](events.md#synced-charts)) paint in the exact same frame.
- **Resizing:** One shared `ResizeObserver` tracks all auto-sized charts. Each chart fits its container's content box (so CSS padding and borders work cleanly) and defers its initial layout read until the first frame or first measurement.
- **Off-screen pausing:** Charts scrolled out of the viewport continue applying incoming data in the background, but skip canvas drawing until they scroll back into view (`whenIdle()` does not block on off-screen charts).

See [docs/benchmarks/shared-resources.md](../benchmarks/shared-resources.md) for multi-chart measurements.
