# The code of the GPU renderers, loaded on demand

What a page with a chart loads before its first frame, for `packages/core/src/index.ts` bundled with
Vite (gzip level 9, the entry and every file it imports statically):

|                                     | First load | Loaded later                                           |
| ----------------------------------- | ---------- | ------------------------------------------------------ |
| WebGL2 renderer imported statically | 106.0 KB   | WebGPU renderer 6.5, engine for the page's thread 39.8 |
| WebGL2 renderer loaded on demand    | 95.4 KB    | the same, and WebGL2 renderer 12.0                     |

The file is asked for when the first heatmap or scatter series is added, not at its first frame, so
it usually arrives while the engine is still working on the data. A frame before that draws with
Canvas 2D, and the series is drawn once more when the file is there. A second series on the page has
the renderer from its first frame.

`packages/engine/test/bundle.test.ts` fails when a static import brings either renderer back into the
first load.
