---
'@lumen-ticks/engine': patch
'@lumen-ticks/core': patch
---

Scatters with many points cost less with odd prices and with live data.

- **A few prices far from the others no longer slow a scatter down.** One trade reported at 0, or with its decimal point lost, made every view of a long history read and draw all of its points. A history of 1.5M points with one such price now sends 89,000 rows instead of 1.5M.
- **A live point draws only what it changes** when a scatter shows a coarse level of detail, instead of every cell in view. With 246,000 cells in view that takes 1 to 2 ms of CPU time instead of 50 ms or more on Canvas 2D, and under 1 ms instead of 17 ms or more on WebGL2. Density coloring still sums the view again.
