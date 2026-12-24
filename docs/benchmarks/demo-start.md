# Until a demo shows its chart

[Live demos](live-demos.md) measured the demos of the documentation site once they run. This document
measures a first visit: how long a page takes to show the chart of its demo, and what its script
consists of. The aim was to shorten that by giving each demo a script of its own. That turned out to
be the small part; asking for the files earlier was the large one.

## What the script consisted of

One script held all ten demos: 476 KB, about 144 KB compressed. By source, before compression:

| Part                                                             |  Size  | Share |
| ---------------------------------------------------------------- | :----: | :---: |
| The chart (`@lumen-ticks/core`)                                  | 293 KB |  61%  |
| The data engine for pages without workers, and the engine client | 151 KB |  32%  |
| The ten demos and their data                                     | 25 KB  |  5%   |
| The bundler's own code, and what its source map leaves out       |  9 KB  |  2%   |

A demo's own code is 1.4 to 3.9 KB. Every demo needs the chart, which comes in one piece but for the
WebGPU renderer.

## Where the time went

On the home page, 60 ms from the server, the document arrived after 70 ms and its frame started only
after 190 ms: the browser gets to a frame once the stylesheets above it are in. Only then did the
frame ask for its script, a round trip and a download away.

## What changed

- **A module per demo** (`apps/docs/src/demos/<name>.ts`), beside one file with the chart that all of
  them share. A page no longer loads the other nine demos, a visitor who goes on to another guide
  loads about 2 KB for its demo, and a change to a demo leaves the chart's file in their cache.
- **The page asks for the files first.** `apps/docs/scripts/demo-frames.ts` writes a line behind the
  page's `<meta charset>` that fetches what its demo needs into the cache, where the frame finds it. It
  asks at low priority, so that the page's stylesheets go first.
- **The list of files comes from the bundler.** It used to be read from the built code with patterns.

## Method

`node benchmarks/runner/demo-start.mjs` serves builds in turns to headless Chromium 159.0.8154.112 on
Linux (4 cores of a Xeon at 2.1 GHz, no GPU), each visit with an empty cache. The server speaks HTTP/2,
answers after one round trip and sends over one line of the given rate, the most urgent file first.
On the slow line the CPU is slowed four times as well. "Page" is when the page's own text is first
painted, "chart" when the candles are drawn. Medians of 7 visits, 5 on the slow line.

## Results

Milliseconds, before → after.

| Line, page                           |   Page    |    Chart    |   Chart, all visits   |
| ------------------------------------ | :-------: | :---------: | :-------------------: |
| 60 ms, 20 Mbit/s, home page          | 176 → 176 |  408 → 311  |   370–437 → 293–338   |
| 60 ms, 20 Mbit/s, drawings guide     | 176 → 180 |  425 → 329  |   377–441 → 310–357   |
| 60 ms, 20 Mbit/s, time zones guide   | 176 → 180 |  415 → 336  |   377–445 → 303–351   |
| 60 ms, 20 Mbit/s, playground         | 176 → 176 |  440 → 346  |   416–456 → 316–359   |
| 150 ms, 1.6 Mbit/s, home page        | 448 → 448 | 1716 → 1579 | 1699–1809 → 1570–1604 |
| 150 ms, 1.6 Mbit/s, time zones guide | 460 → 456 | 1846 → 1609 | 1792–1923 → 1594–1642 |

- **The chart shows 19–24% sooner** on the fast line and 8–13% sooner on the slow one. The page itself
  is painted when it was.
- **The split alone makes no measurable difference** to that: 400 → 397 ms on the home page, 410 → 385 ms
  in the drawings guide, with ranges that overlap; the early request takes them to 304 and 336 ms. It
  saves 3.5 of 186 KB of a first visit. What it is worth is the cache, and one file per demo to read.
- **No file is sent twice.** The frame joins the request that is under way. That needs a cache: from a
  server whose certificate it does not trust, Chromium keeps nothing and loads every file again.
- **A server that ignores priorities** and shares the slow line evenly (`--even`) delays the page: 508 →
  576 ms, for a chart after 1,769 instead of 2,141 ms. How the host of the site sends was not measured,
  and neither were Safari and Firefox, which may handle a request under way differently.

All ten demos were compared by screenshot between both builds: nine are the same to the pixel, and
`hero` takes a tick every 180 ms, so no two pictures of it are.

## Tried and left alone

- **`modulepreload` links in the page** instead of the fetch: the chart as soon, within the spread. The
  page would compile modules it never runs, was painted later on the slow line, and needs the fetch for
  the worker anyway.
- **Asking behind the stylesheets**, so as not to compete with them: the script then waits for them, and
  so does everything below it. The page was painted 60 ms later, and the chart too was later.
- **Loading the in-page data engine only where workers are blocked** would take the shared file from 143
  to 104 KB compressed (27% less), the largest part that most pages never run. It is a change to
  `@lumen-ticks/engine`, for every page that uses the library, and not one of the site.

Raw runs: [fast line](demo-start-fast.json), [slow line](demo-start-slow.json),
[slow line shared evenly](demo-start-slow-even.json), [with the split alone as the second of three
builds](demo-start-split.json).

## Reproduce

```sh
pnpm bench:install
pnpm docs:build
node benchmarks/runner/demo-start.mjs --dist ../other-checkout/apps/docs/dist,apps/docs/dist
node benchmarks/runner/demo-start.mjs --rtt 150 --mbps 1.6 --cpu 4 --runs 5 --page /,/guides/time-zones/   # and --even
```
