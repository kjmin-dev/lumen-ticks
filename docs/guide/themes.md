# Themes and display options

```ts
const chart = createChart(element, {
	theme: 'auto', // 'light' (default), 'dark', or follow the system setting
	grid: { vertLines: { visible: false }, horzLines: { style: 'dashed' } },
	crosshair: { mode: 'magnet' }, // or 'nearest', 'normal', 'hidden'
	priceScale: { position: 'left', scaleMargins: { top: 0.1, bottom: 0.2 } },
	watermark: { visible: true, text: 'BTCUSD · 1m' },
});

// Nested options merge: this updates only textColor and leaves everything else intact.
chart.applyOptions({ layout: { textColor: '#8a93a6' } });

const candles = chart.addSeries('candlestick', {
	upColor: 'rgba(0, 0, 0, 0)', // hollow up candles
	borderVisible: true,
	priceLineStyle: 'dotted',
});
const average = chart.addSeries('line', { color: '#f5b83d', lineType: 'step', lineStyle: 'dashed' });
```

Themes only set colors. Any color you pass explicitly takes precedence and stays intact when you switch themes, so calling `applyOptions({ theme: 'dark' })` flips the chart without overwriting a custom grid color. The built-in presets are exported as `themes` if you want to extend them. See `ChartOptions`, `PriceScaleOptions`, and each [series type](series-types.md) for all available options and defaults.

## Partial vs. full redraws on ticks

```ts
const chart = createChart(element, { redraw: 'full' }); // default: 'auto'
chart.applyOptions({ redraw: 'auto' });
```

With `redraw: 'auto'` (the default), incoming ticks that do not pan, zoom, or change price scales only repaint the pixel columns affected by the new data. On GPU-rasterized canvases (the default in modern browsers), the output matches a full redraw pixel for pixel, including dashed and dotted lines.

Switch to `redraw: 'full'` if your pages render 2D canvases in software—for example, with a blocklisted GPU driver, inside a VM, with `--disable-gpu`, or when 2D contexts use `willReadFrequently`. Software rasterizers antialias lines across their entire path, so repainting only a few columns can produce slight antialiasing differences along line edges (though they do not accumulate over time). With `redraw: 'full'`, every tick repaints the full series layer instead, taking about 4 ms of JS per frame instead of 0.5 ms when drawing 20 indicators over a million bars.

The chart cannot detect software rasterization automatically: browsers expose no API for it, and reading pixels back from a canvas to probe it would itself force the browser into software mode.
