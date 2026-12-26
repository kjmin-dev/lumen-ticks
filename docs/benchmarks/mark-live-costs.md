# Scatters with odd prices, and live points at a coarse level

Two costs of a scatter with more points than pixels: a history a few of whose prices lie far from the
others, and a point that arrives while a coarse level of detail is drawn
([design](../design/stage-5-mark-history.md#44-scatter-store-as-built-after-stage-5)).

## Method

The store, the painter and the series run in Node 26.15.1 on an Apple M1, before (`main` at dc83b8b
for both changes) and after, in turns, twice. The canvas and the WebGL2 context are stand-ins that
keep what they are given, so times are those of the library on the CPU: without the browser's copy to
the canvas and without the GPU. Rows, bytes and words are counted and the same in every run. Times
are medians of process CPU time, of both runs; other work kept the machine's load average between 19
and 80, so only their order of magnitude counts.

## A few odd prices

1.5M points of a random walk, all in view on 2400x1200 pixels, the scale fitted to the walk. One price
is replaced.

| Price replaced by | Rows sent before | Rows sent after |  Before |  After | Redraw before | Redraw after |
| ----------------- | ---------------: | --------------: | ------: | -----: | ------------: | -----------: |
| none              |           89,424 |          89,424 |  5.0 MB | 5.0 MB |   4.1, 5.8 ms |  4.2, 3.5 ms |
| 0                 |        1,500,000 |          89,425 | 30.0 MB | 5.0 MB | 23.2, 23.3 ms |  3.2, 1.6 ms |
| 1,000,000         |        1,500,000 |          89,425 | 30.0 MB | 5.0 MB | 23.6, 22.4 ms |  1.5, 1.5 ms |

## A live point at a coarse level

1M points at random prices over 199 bars, all in view at level 2 with 245,923 cells; 40 points
appended one by one. The words are those of cell records uploaded per point.

| Scale       | Renderer  | Words before | Words after |    CPU before |   CPU after |
| ----------- | --------- | -----------: | ----------: | ------------: | ----------: |
| linear      | Canvas 2D |              |             | 50.9, 71.0 ms | 1.2, 2.1 ms |
| linear      | WebGL2    |    1,229,615 |      22,740 | 17.0, 24.5 ms | 0.5, 0.8 ms |
| logarithmic | Canvas 2D |              |             | 63.4, 97.4 ms | 1.2, 1.2 ms |
| logarithmic | WebGL2    |    1,229,615 |      22,740 | 25.5, 37.7 ms | 0.7, 0.7 ms |

The strip drawn again starts at the last time bucket, so its cost follows the cells of a bucket or
two, not those of the view.

## Not changed

- Densities are summed anew for each point at a coarse level.
- WebGL2 with cells no larger than a pixel draws the whole view as before; it uploads only the rows
  that changed.
- A series holds memory by chunks of 65,536 points, 1.3 MB for a series of one point. Smaller first
  chunks would touch the accounting of the memory limit, eviction and prepends.
