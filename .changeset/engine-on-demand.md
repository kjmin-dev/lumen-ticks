---
'@lumen-ticks/engine': patch
'@lumen-ticks/core': patch
---

A page whose charts run in workers no longer loads the data engine a second time for the page's thread. That copy is a file of its own now, and a page with a chart loads 104 instead of 143 KB of script (gzip) when it is bundled with Vite, Rollup, webpack or Rspack. esbuild keeps it in the main bundle, as before.

- **Without a worker** (`worker: false`, or a page that blocks workers), the first chart waits for one more request. Data handed over meanwhile is kept. Nothing needs to be configured: bundlers write the file next to the others, and it is loaded from there.
- **If the file does not arrive**, it is asked for twice more within five seconds. After that the chart reports an `error` of the kind `worker` (`onlost` for an `EngineClient`) and takes no data.
