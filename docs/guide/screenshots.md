# Screenshots

```ts
await chart.whenIdle(); // wait for pending data and indicators to finish painting
const canvas = chart.takeScreenshot();
canvas.toBlob(blob => {
	link.href = URL.createObjectURL(blob!);
	link.download = 'chart.png';
});
```

`takeScreenshot()` composites all chart layers onto a new offscreen canvas at device-pixel resolution: background, series, drawings, markers, axes, and labels. The crosshair is omitted by default; pass `{ crosshair: true }` to include it.

Pending visual changes (such as an `applyOptions` call right before `takeScreenshot`) are flushed automatically before capture. Async work still running in the data engine is not waited for, so call `await chart.whenIdle()` first if you just loaded data or changed indicators.

HTML elements rendered outside the chart's canvases (such as a custom DOM legend or toolbar) are not included—you can draw them onto the returned canvas yourself before exporting.
