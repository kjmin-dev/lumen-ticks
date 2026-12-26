---
'@lumen-ticks/core': patch
---

A page without a heatmap or scatter series no longer loads the WebGL2 renderer: 95 instead of 106 KB of script (gzip) before the first frame. Its code is loaded when the first such series is added, and until it has arrived the series is drawn with Canvas 2D; `whenIdle()` waits for it.
