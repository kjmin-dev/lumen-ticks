# Dashes laid out in the pane only

A browser lays the dashes of a path out along all of it before it draws the few that are in view.
The middle line of a parallel channel and the trend line of a Fibonacci retracement are always
dashed, and reached from one point of the drawing to the other: from bars far before the view, that
is a path a million pixels long, laid out again for every frame of a pan. Rectangles and Fibonacci
levels with a dashed or dotted `lineStyle` did the same.

These lines now start next to the pane, a whole number of dash periods after the point they came
from, and end where the pane does.

## Method

Apple M1, headless Chrome 159.0.0.0 (canvases on the GPU), page 1200 × 700 at DPR 2, engine on the
page's thread. 300,000 one-minute candles with 200 in view; every drawing ends in the view and
starts the given number of bars before it. The view pans by a bar per frame, and the time between
two animation frames is measured over 100 frames (or nine seconds of them). Before and after are
two builds of the sources in two browsers, in turns; where two numbers are given, they are two
rounds. The machine was busy with other work throughout (load average 120–210 on 8 cores), which
adds to the slow cases; 16.7 ms is the display's interval, the least there is.

## Results

Median time between frames, in ms.

| Drawings                                 | Bars before the view | Before        | After       |
| ---------------------------------------- | -------------------- | ------------- | ----------- |
| 5 parallel channels                      | 200,000              | 116.6 / 116.6 | 16.7 / 16.7 |
| 100 parallel channels                    | 20,000               | 183.4         | 16.7        |
| 20 Fibonacci retracements                | 20,000               | 16.8 / 33.3   | 16.7 / 16.7 |
| 20 Fibonacci retracements, dashed levels | 200,000              | 1,217 / 983   | 16.7 / 16.7 |
| 20 rectangles, dashed                    | 200,000              | 333.3         | 16.7        |
| 100 trend lines (control)                | 200,000              | 16.7 / 16.7   | 16.7 / 16.7 |

- **The cost followed the distance**, not what is on screen: five channels drawn from the start of a
  long history took a chart from 60 to 9 frames a second.
- **The dashes stay where they were.** With points 300 bars before the view, screenshots before and
  after differ in at most 3 pixels for channels and retracements, and in none for rectangles, at
  three scroll positions each.
- **Dashed trend lines, rays and extended lines look different on purpose.** They were cut at the
  edge of the pane already, and their dashes started there, so they slid along the line during a pan.
  They now start from the line's first point like the others.
