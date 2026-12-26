# Level of detail

When you zoom out, Lumen Ticks avoids iterating over millions of raw bars on every frame. The data engine automatically maintains pre-aggregated pyramids in buckets of `16`, `64`, `256`, ... bars—preserving each bucket's first open, highest high, lowest low, last close, and peak volume.

Once more than 16 bars fit into a single device pixel, the chart renders from the coarsest pyramid level whose buckets fit within one pixel column. Frame time stays bounded by screen width rather than dataset size, and the main thread only needs to cache buckets instead of raw bars for zoomed-out views.
