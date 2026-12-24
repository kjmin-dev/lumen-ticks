# The live demos of the documentation site

The charts a reader meets first are the demos embedded in the documentation. This document measures
them as they are used, in the built pages at the width the page gives them, and records what was
changed, what was left alone, and a bug the measurements found: synced charts followed a drag only
half way. What was built is in [the design](../design/stage-5.md#around-the-canvas-linked-charts-the-description-the-page).

## Method

- `node benchmarks/runner/demos.mjs` opens each built page, scrolls to its demo and sends real mouse
  input: 60 pointer moves over the chart, a drag of 60 moves out and back, and 60 wheel events in and
  out. It counts animation frames, layouts and style passes through the DevTools protocol, and how
  often the area of the charts changed its height.
- Before is `main` at `d773c21`, after is this change. Two rounds: before, after, then after, before.
- Headless Chromium 159.0.8154.112 on Linux, DPR 2, in a virtual machine with 4 cores of a Xeon at
  2.1 GHz and **no GPU**: canvases are drawn and WebGL runs in software, on the CPU. Two of the
  demos were measured at a time. Read the counts as they are and the times as a comparison; on a
  GPU, drawing takes a smaller part of a frame ([profile](stage-5-profile.md)). No device with a GPU
  was measured for this document.

## Results

At a window of 1280 px, where a guide gives its demo 630 px (the home page 1078 px). Each cell gives
before → after; counts are for 60 inputs and were the same in both rounds but for one or two, times
are the mean of both rounds.

| Demo, step               | Animation frames | Chart resizes | Layouts | Style passes | Main thread per input (ms) |
| ------------------------ | :--------------: | :-----------: | :-----: | :----------: | :------------------------: |
| `hero`, hover            |     60 → 60      |     0 → 0     | 61 → 61 |   61 → 25    |         6.1 → 6.0          |
| `hero`, pan              |     62 → 61      |     0 → 0     | 63 → 7  |    63 → 4    |         10.8 → 9.0         |
| `hero`, zoom             |     72 → 75      |     0 → 0     | 67 → 12 |    67 → 8    |        15.5 → 13.7         |
| `events`, hover          |     60 → 60      |     0 → 0     | 60 → 60 |    60 → 1    |         6.3 → 6.0          |
| `events`, pan            |     63 → 61      |     0 → 0     | 62 → 3  |    62 → 2    |         8.4 → 6.0          |
| `events`, zoom           |     181 → 64     |     0 → 0     | 121 → 7 |   121 → 6    |         15.3 → 9.0         |
| `time-zones`, hover      |     60 → 60      |    15 → 0     | 60 → 26 |    74 → 1    |         10.8 → 5.1         |
| `time-zones`, pan        |     61 → 61      |     1 → 0     | 61 → 3  |    62 → 2    |         7.9 → 6.1          |
| `heatmap-scatter`, hover |     60 → 60      |     1 → 0     | 57 → 54 |   58 → 11    |         9.6 → 6.5          |
| `heatmap-scatter`, pan   |     61 → 63      |     0 → 0     | 61 → 9  |    62 → 9    |        66.1 → 59.2         |
| `indicators`, hover      |     60 → 60      |     1 → 0     | 59 → 59 |    60 → 1    |         5.9 → 4.9          |
| `indicators`, pan        |     61 → 61      |     0 → 0     | 61 → 3  |    61 → 2    |         10.6 → 9.4         |

At a window of 390 px (a frame of 356 px), hovering `heatmap-scatter` resized its chart 9 → 0 times
(16.5 → 6.7 ms per input), and zooming `events` took 14.7 → 6.9 ms. Over the six demos and both
widths, the main thread's time per input fell by 12% (hover), 17% (pan) and 16% (zoom) at the median.
The times of `heatmap-scatter` vary by up to 15% between rounds; its pan and zoom are the software
GPU at work (below).

- **Hovering resized charts.** The readout in a demo's toolbar grew with its text. At the widths of
  the guides the toolbar then wrapped onto another line, took 20 px from the chart and gave them back
  a few bars later. The chart jumped, and each jump was a full redraw at a new size. The readouts now
  have a size that does not depend on the text.
- **Synced charts followed a drag half way.** In `events` the second chart was drawn a frame after the
  first and handed back the range it had just been given. With a pointer move in every frame, the
  first chart had moved on by then, and was put back: a drag of 240 px moved the charts by 120 px, or
  by 240 px with 8 ms or more between the moves. Both charts are now drawn in the same animation frame
  and follow the pointer all the way. This was in the library, so it affected every page whose charts
  hand their ranges to each other.
- **A layout in every frame.** The summary for screen readers names the times in view, so each frame
  of a pan or a zoom wrote it and the browser computed styles and layout for it. It is now written
  at most twice a second while the navigator does not have the focus.
- **Readouts** built new elements for each pointer move (`innerHTML`); they now change the text of
  the elements they have. What remains of the layouts of a hover is that text.
- **The primitives demo** filled each of its 115–161 dots on its own, and now fills them as one path.
- **The first chart** of the home page appears sooner, as its frame asks for the engine's worker while
  the script is still on its way: 478 → 449 ms with a round trip of 60 ms, 836 → 718 ms with 150 ms
  (means of two runs, at 20 Mbit/s).

## The same pixels

The canvases of nine demos were compared pixel for pixel between the demos on the old and on the new
library, at rest and after a hover, a pan and a zoom. Seven were the same. `events` was the same once
there was time between the moves, so that no range was handed back late. `hero`, whose last bar takes a
tick every 180 ms, differs now and then, and does so between two runs of one build as well.

## Measured and left alone

- **Lines with more bars than pixels.** With all 25,000 bars of `hero` in view, stroking the merged
  lines is most of a frame here: 25.7 ms of main thread per move, 7.6 ms without the lines. Filling the
  outline of a line, or a rectangle per column, would take 0.8–3 ms instead of 8–12 ms, but 700–6,000
  pixels differ visibly from the stroke (by more than 32 of 255 levels), and against a line drawn at
  eight times the resolution they are the less accurate ones. Stroking the covered columns apart
  saves 10–25% and is not exact either. On a GPU the same lines take about 0.1 ms each
  ([profile](stage-5-profile.md)), so this would trade quality for time where little is to be gained.
- **Heatmap and scatter without a GPU.** A pan of `heatmap-scatter` spends 30 ms of script per frame
  reading the WebGL image back from the software renderer, where Canvas 2D takes about 6 ms. A page
  that must serve such machines can ask for `markRenderer: 'canvas2d'`. `failIfMajorPerformanceCaveat`,
  the browser's own test for this case, still hands out a context here, and `auto` stays as
  [decided](mark-renderer-auto.md).
- **Moving the drawn picture during a pan** instead of drawing it again was [rejected
  earlier](../design/stage-5.md) for reasons that still hold.
- **One script for all demos** (148 KB compressed): splitting it by demo would load less per page. It
  does not affect rendering. (Done since, and measured: [until a demo shows its chart](demo-start.md).)

Raw runs: [before](live-demos-before.json), [after](live-demos-after.json),
[after, round 2](live-demos-after-2.json), [before, round 2](live-demos-before-2.json).

## Reproduce

```sh
pnpm bench:install
pnpm docs:build
node benchmarks/runner/demos.mjs --out after.json
node benchmarks/runner/demos.mjs --dist ../other-checkout/apps/docs/dist --out before.json
npx vitest run packages/core/test/events.test.ts -t 'pans charts that sync'   # the drag of synced charts
```
