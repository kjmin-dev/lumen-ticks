---
'@lumen-ticks/core': patch
'@lumen-ticks/react': patch
'@lumen-ticks/vue': patch
'@lumen-ticks/svelte': patch
'@lumen-ticks/solid': patch
---

Drawings, time labels and saved layouts keep what they are given.

- **Dragging a drawing** moves all of its points, those on bars far from the view too; before, such a drawing changed its shape or stopped following the pointer. It stays under the pointer while new bars scroll the chart or its price range changes. A point placed on a chart zoomed far out is stored with the time of the bar it is drawn on, so it is on the same bar after a reload.
- **Time labels** stay on their bars while irregularly spaced bars scroll (ticks, minutes without trades left out). A single daily bar shows its own date west of UTC, and a locale with another calendar (`fa-IR`) shows Gregorian dates in its words and digits on the axis and at the crosshair.
- **Layouts.** What a chart saves can always be restored. For that, `drawings().add`, `applyOptions` of a drawing and `startTool` throw for a value of the wrong kind, such as a `lineWidth` of `NaN` or an unknown `lineStyle`, instead of taking it. Any string works as the id of a price scale, `constructor` included. A view restored before there are bars waits for the second one.
- **Options.** Arrays are copied, as objects were: a holiday pushed onto the reactive options of a Vue chart is applied. Equal arrays are recognized, so a React chart with a schedule written inline is not redrawn on every render.
- **Smaller ones.** A vertical line at a price of 0 or below shows on a logarithmic scale. `bringToFront` and `sendToBack` report a change only when they make one, and a removed drawing reports none and cannot be selected.
