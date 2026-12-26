---
'@lumen-ticks/engine': minor
'@lumen-ticks/core': minor
---

Nine more built-in indicators, and more for the ones there are:

- **New**: on-balance volume (`obv`), commodity channel index (`cci`), average directional index with +DI and -DI (`adx`), Supertrend (`supertrend`), Parabolic SAR (`sar`), Keltner channels (`keltner`), money flow index (`mfi`), Williams %R (`wpr`) and rate of change (`roc`). The [indicators guide](https://github.com/kjmin-dev/lumen-ticks/blob/main/docs/guide/indicators.md) has the inputs, parameters and outputs of every built-in, the definition used where there are several, and what correcting an old bar costs.
- **Mean prices as inputs**: `hl2`, `hlc3` and `ohlc4` next to `open`, `high`, `low` and `close`, as in `inputs: ['hlc3']`. They take no memory of their own.
- **`vwap` has an `offset`**, in milliseconds, for a day that starts at another time than 00:00 UTC. It is fixed and does not follow daylight saving time.
- **Names**: an indicator of your own may have the name of a built-in, and takes its place on that chart. One you registered as `obv`, for example, keeps working.
- An output in the definition of an indicator can set `lastValueVisible: false`, so that the price axis does not label its last value by default.

The indicators there were keep their names, parameters, outputs and values, and saved states restore as before.
