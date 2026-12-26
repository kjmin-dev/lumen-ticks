# Images of the chart

```ts
await chart.whenIdle(); // everything handed over so far is on screen
const canvas = chart.takeScreenshot();
canvas.toBlob(blob => {
	link.href = URL.createObjectURL(blob!);
	link.download = 'chart.png';
});
```

`takeScreenshot` puts the layers of the chart together on a canvas of its own: background, series,
drawings, markers, axes and labels, in device pixels. The crosshair is left out unless you ask for it
with `{ crosshair: true }`. Changes that wait for a frame, such as an option set the line before, are
drawn first. Data the engine is still working on is not in the picture, hence the `whenIdle`.

What is not on the chart's canvases, such as a legend of your own above it, is not in the image: draw
it on the canvas you get.
