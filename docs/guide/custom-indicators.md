# Custom indicators

Custom indicators are loaded as standalone ES modules. Because the kernel runs inside the data engine (in a Web Worker, or on the main thread when workers are blocked), the module is loaded by URL:

```ts
// my-indicators.js: a standalone module (no bare imports), served by your app
export default [
	{
		name: 'momentum',
		inputs: ['close'],
		outputs: [{ name: 'value', style: 'histogram', color: '#26a69a' }],
		params: [{ name: 'period', default: 10, min: 1, integer: true }],
		windowed: true, // values depend only on the last `lookback + 1` rows
		stateSize: () => 0,
		lookback: params => params[0],
		warmup: params => params[0],
		// Computes rows [offset, offset + length) in a column-major buffer (inputs, then outputs).
		// The `carry` rows immediately before `offset` contain prior input values.
		kernel(buffer, offset, length, state, carry, params) {
			const stride = buffer.length / 2;
			for (let r = offset; r < offset + length; r++) {
				buffer[stride + r] = buffer[r] - buffer[r - params[0]];
			}
		},
	},
];
```

```ts
await chart.registerIndicators(new URL('./my-indicators.js', import.meta.url));
candles.addIndicator('momentum', { params: { period: 14 } });
```

If a custom indicator uses the same name as a built-in indicator, the custom one wins on that chart. This ensures your indicator keeps working even if a future version of Lumen Ticks adds a built-in with that name. Two custom modules cannot register the same name on the same chart.

See `IndicatorKernel` and `IndicatorDefinition` in the TypeScript types for the full contract:

- **Cumulative vs. windowed kernels:** A cumulative kernel (the default) stores running values in `state`, which starts zero-initialized. A `windowed` kernel must rebuild its state from the `carry` rows after a reset, allowing the engine to recompute only the bars near a prepend.
- **Bundling and CSP:** Serve the module as a standalone file at a stable URL (for example in `public/`), since the engine's dynamic `import()` is marked to bypass Vite and webpack bundling. Your page's Content Security Policy must allow loading it via `script-src` (plus `blob:` if you create the module from a `Blob`).
- **Custom rendering:** To draw an indicator output as something other than a line or histogram, attach a custom renderer (see [Primitives and custom renderers](primitives.md)).
