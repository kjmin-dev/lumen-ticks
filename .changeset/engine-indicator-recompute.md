---
'@lumen-ticks/engine': patch
'@lumen-ticks/core': patch
---

A change of history recomputes an indicator only as far as the change reaches. Prepending to the main series already did; these recomputed every bar until now:

- **Correcting an older bar** (`update` with its time).
- **Removing bars at either end**, for example the oldest one with every new bar.
- **Prepending to another series** than the first, such as a volume histogram with a moving average.

With eleven indicators over a million candles each takes the engine 1 to 3 ms instead of about 200. An indicator that never forgets its start, such as `vwap` with `anchor: 0`, is still recomputed in full. Custom indicators need no change: the engine relies on what `IndicatorKernel` asks of them, that state and parameters alone decide the values.

- **Long windows** take less memory: `highest` over 98,280 bars of a million held 97 MB more than over 20, and holds about 2 MB more now.
- **Correcting thousands of bars in one task** takes time in proportion to their number.
- **Without a worker**, a long batch of updates is applied in slices.
