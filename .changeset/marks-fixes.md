---
'@lumen-ticks/engine': patch
'@lumen-ticks/core': patch
---

Fixes for heatmap and scatter series.

- **New data is shown.** `setData` right after a pan, a zoom or another `setData` could leave the old data on screen until the view moved away.
- **A heatmap alone on its scale stays fitted** as its prices change; it was fitted once, so another symbol was drawn out of view.
- **Bars of a shared `timeline` survive a memory limit.** With a `datafeed` and a `memoryLimit`, bars went missing when a series joined, left or changed the timeline.
- **A live view holds the marks around it**, not all that came since it was opened. Long sessions no longer grow the memory of the page or fall back to Canvas 2D for it.
- **Detail is kept across nights and weekends, and on logarithmic, percentage and indexed scales**, where points and columns were merged that had room of their own. On a logarithmic scale more points are drawn than before, up to `maxMarks`.
- **Colors:** with only `valueMin` or `valueMax` set, values that all lie beyond it get its color instead of the opposite one; an infinite value no longer turns all others to the first color.
- **`valueAt`** returns the cell that starts at a price for the price itself, not the one below.
- **Scales with marks only:** a logarithmic scale is fitted to the prices above 0, and a percentage or indexed scale counts from the first mark in view. Both could stay empty.
- **Also:** a WebGL2 heatmap comes back after the browser lost its canvas, a saved `maxMarks: Infinity` can be restored, a change of `maxMarks` applies at once, a datafeed that failed gets its pause when the view moves on, and a heatmap's last column is up to date when messages crossed.
