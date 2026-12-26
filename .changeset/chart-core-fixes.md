---
'@lumen-ticks/engine': patch
'@lumen-ticks/core': patch
---

Three fixes in what a chart shows and how it follows the pointer:

- **The last value is right while the chart shows history.** After `setData`, `restoreState` or a new indicator with the last bar out of view, the price line and its label were missing until the next tick; after `removeBars` of the last bars they kept the price of a bar that was gone. Events of the engine that make a client ask for its window again now carry the `latest` value of every series.
- **Sharp canvases at a fractional pixel ratio** (Windows at 125 % or 150 %, a zoomed page). Depending on where the chart was on the page, the browser stretched its bitmaps by a pixel, which blurred every candle.
- **A drag ends when its release is lost.** A context menu or a dialog can take the `pointerup`; the chart then followed the pointer with no button down.
