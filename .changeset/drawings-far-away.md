---
'@lumen-ticks/core': patch
---

Drawings that reach far back, and times that are far off, no longer slow the page down.

- **Dashed lines** of drawings are drawn in the pane only. A pan over five parallel channels anchored 200,000 bars before the view ran at 9 frames a second in Chrome on an M1, and now runs at 60; Fibonacci retracements and dashed rectangles had the same cost.
- **Dashes** of trend lines, rays and extended lines stay where they are on the line while the chart scrolls. They used to start at the edge of the pane and slide along it.
- **Time zones** are looked up for the years 1800 to 2100. A single bar with a time in microseconds froze the page for minutes in any zone but UTC. Beyond those years the offset at the end of the range holds.
