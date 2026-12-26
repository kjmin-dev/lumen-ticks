# Indicators recomputed only as far as a change reaches

A prepend to the main series stopped recomputing an indicator where the rows behind it could not
differ. A correction more than four chunks back, bars removed at either end and history prepended to
another series recomputed every indicator over the whole history. They stop by the same rule now
([design](../design/stage-3-indicators.md)). Long windows no longer keep a copy of their rows per
chunk, a batch that corrects many bars no longer searches all of them for each, and a long batch of
updates is sliced.

## Method

The data engine alone, outside a browser: Node 26.15.1 on an Apple M1, 1M one-minute candles, the
eleven built-in indicators with their default parameters. Before is `dc83b8b`, after is this change
with the fixes it builds on. Every case runs a command and then background work until nothing is left,
after a warm-up, 9 times (11 for the pages of history, 7 for batches); a cell gives the medians of
three rounds, which took turns: before, after, before, after.

**The machine was busy with other work**, at a load average between 70 and 130 on 8 cores. The times
are CPU time of the thread that runs the engine (`process.threadCpuUsage`), not time on a clock, so
waiting for a core does not count; shared caches and slower cores still do. Rounds differ by up to a
factor of two. Read them for the order of magnitude: differences below that say nothing.

## Results

| Case, 1M bars and 11 indicators unless noted                            |       Before (ms) |         After (ms) |
| ----------------------------------------------------------------------- | ----------------: | -----------------: |
| Correct a bar 50,000 bars back                                          |   239 / 164 / 142 |    3.3 / 2.4 / 2.7 |
| Correct a bar 20,000 bars back                                          |   6.1 / 4.6 / 4.4 |    2.9 / 2.1 / 2.0 |
| Remove the oldest bar                                                   |   259 / 161 / 157 |   1.8 / 1.2 / 0.94 |
| Remove the newest bar                                                   |   290 / 199 / 225 | 0.26 / 0.17 / 0.18 |
| Prepend 1,000 bars to another series, 3 indicators on each              |      73 / 74 / 75 | 0.77 / 0.77 / 0.58 |
| Prepend 1,000 bars to the main series                                   |   2.8 / 1.7 / 1.3 |    2.1 / 2.1 / 2.2 |
| Correct 40,000 bars all over the history in one batch, no indicators    | 963 / 1168 / 1034 |    183 / 132 / 100 |
| Correct 1,000 bars all over the history in one batch, no indicators     |   5.1 / 4.5 / 5.8 |    5.3 / 4.9 / 2.9 |
| 100,000 new bars in one batch, no indicators: longest stretch in one go |  11.7 / 8.6 / 6.8 |    2.2 / 2.6 / 1.3 |
| 100,000 new bars in one batch, 11 indicators: longest stretch in one go |      48 / 28 / 24 |       23 / 26 / 18 |

| Per tick, 1M bars, 11 indicators |     Before (µs) |      After (µs) |
| -------------------------------- | --------------: | --------------: |
| Update of the last bar           |    36 / 28 / 28 |    28 / 28 / 27 |
| New bar                          |    33 / 30 / 30 |    30 / 33 / 26 |
| Correction of the bar before it  | 263 / 222 / 222 | 231 / 264 / 202 |

| Memory of one indicator over 1M bars (the bars take 52.5 MB) | Before (MB) | After (MB) |
| ------------------------------------------------------------ | ----------: | ---------: |
| `highest`, 20 bars                                           |          11 |         11 |
| `highest`, 98,280 bars (52 weeks of minute bars)             |         108 |         13 |

- **Changes of history** cost what the chunks around them do, a few milliseconds for eleven
  indicators, instead of the whole history: with 10M bars the times before would be ten times as
  long and those after the same.
- **An indicator that never forgets its start** (`vwap` with `anchor: 0`, a custom sum since the
  first bar) gains nothing. A correction far back costs it up to four chunks more: the attempt made
  before the full recomputation. None of the eleven with default parameters is one.
- **A long batch** gives way while its bars are stored. Their levels of detail and indicators are
  still computed in one step, which is the longer one with eleven indicators.
- **Ticks**, the main series' prepend and full computations are unchanged within the noise.
- The 40,000 corrections took time with the square of their number; now every one costs about the
  same as with 1,000.

What the work depends on is checked by counting the rows kernels compute, not by time, in
`packages/engine/test/indicator-recompute.test.ts`.
