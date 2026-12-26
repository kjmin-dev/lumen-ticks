# Errors

```ts
const unsubscribe = chart.subscribe('error', error => {
	switch (error.kind) {
		case 'refused':
			console.warn(`${error.count} updates on ${error.seriesId} were refused`);
			break;
		case 'engine':
			log(error.message, error.cause);
			break;
		case 'worker':
			showReloadBanner(); // chart stays interactive with cached bars, but stops accepting new data
			break;
	}
});
```

Data methods (`setData`, `update`, `prepend`, etc.) return immediately and execute asynchronously inside the data engine (in a Web Worker or time-sliced on the main thread). Because failures happen off the call stack, they are delivered to `chart.subscribe('error', ...)` as a `ChartError` with one of three `kind` values:

## Error kinds

- **`engine`**: The engine threw while executing a command or background job.
  - When a command throws, the chart's state stays valid and subsequent commands continue normally. `error.message` contains the error message; `error.cause` contains the original thrown value (with stack) when running on the main thread, or is omitted across a worker boundary.
  - When background work throws (for example, inside a custom indicator kernel during recomputation), background computation pauses for that chart so it does not loop on the same error—pending indicators stay at their last values and `whenIdle()` unblocks. Normal commands keep working and sibling charts on the same worker are unaffected. Recreate the chart to resume background computation (see [Recovering from a worker error](#recovering-from-a-worker-error)).
- **`worker`**: The engine's worker crashed after startup (emitting an unhandled `error` or `messageerror` event), or the lazy-loaded main-thread fallback bundle failed to fetch even after retrying at 1 s and 5 s. The crashed worker is terminated and every chart sharing that worker receives a `worker` error (see [Several charts on one page](several-charts.md)). `error.cause` holds the browser event or load error.
- **`refused`**: The engine rejected `error.count` bars or points on `error.seriesId`:
  - **Bar series:** An `update()` with a non-finite timestamp or a timestamp earlier than the latest bar / between existing bars, or a `setData()` / `prepend()` array whose timestamps are not strictly ascending. Partial data up to the first bad bar is still applied: `setData` drops the out-of-order bar and everything after it, while `prepend` (which inserts from newest to oldest) drops the out-of-order bar and everything before it. Check `error.count` and sort/deduplicate input bars before loading.
  - **Mark series:** Also fires when a `correct()` (`count`: number of marks) or `removeMarks()` (`count: 1`) waiting on evicted chunks fails checksum validation for three consecutive fetch rounds (see [Evicting marks under a memory limit](heatmap-scatter.md#evicting-marks-under-a-memory-limit)). The waiting edit is dropped so subsequent queued edits can run.

## Unhandled error reporting

If no `error` listener is registered, `engine` and `worker` errors are forwarded to `reportError()` so they appear in DevTools and error-tracking tools. `refused` errors stay silent unless you subscribe—occasional out-of-order live ticks are normal in real feeds. If your own error listener throws, that exception is also passed to `reportError()` without stopping other listeners.

## Recovering from a worker error

After a `worker` error, the chart does not silently spawn a replacement engine because full bar history lived inside the crashed worker and cannot be reconstructed from the main thread's viewport cache. Instead, the chart:

- keeps rendering its cached viewport bars so the user can still pan and zoom what is already loaded;
- ignores further data calls (`setData`, `update`, etc.) and rejects `registerIndicators()`;
- resolves `whenIdle()` and `whenApplied()`, aborts in-flight datafeed requests, and runs queued view calls (like `fitContent()`) against the cached bars.

To recover, call `const state = chart.saveState()`, destroy the failed chart, create a new chart, call `newChart.restoreState(state)`, and reload series data.

Note that a worker failing _during initial startup_ (for example due to CSP restrictions) is not reported as an error: the chart transparently falls back to the lazy-loaded main-thread engine without losing queued data.
