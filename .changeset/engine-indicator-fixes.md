---
'@lumen-ticks/engine': patch
'@lumen-ticks/core': patch
---

Indicators keep the right values in cases where they went wrong until something recomputed them in full.

- **After a failed datafeed request**, a change of parameters could leave one line with two of them: the new period near the first bars, the old one after that. The next change now computes every bar.
- **An indicator of another indicator** could keep a gap when two pages of history arrived shortly after each other.
- **Removing bars at either end** while indicators were being computed could report the error "Cannot read properties of undefined" and leave the view without its bars for a moment.
- **Bollinger bands** no longer lose their width after a price collapsed or one bar was off by orders of magnitude.
- **An infinite value** (a custom indicator that divided by zero) counts as a missing bar in averages. It used to blank them for up to 8,192 bars, and `ema`, `macd`, `rsi`, `atr` and `vwap` for good.
- **Far zoomed out**, the end of an indicator line could show a value from much older bars after history was prepended.

An update at an infinite time is refused like one at NaN. It used to be taken in, and every update after it was refused. The [errors guide](https://github.com/kjmin-dev/lumen-ticks/blob/main/docs/guide/errors.md) now says what a history out of order leaves out: the first bar out of order and all that would follow it.

With several charts on one worker, a plugin module that finishes loading while a history is applied no longer reports a timeline that is half replaced.
