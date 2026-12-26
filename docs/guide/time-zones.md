# Time zones and sessions

```ts
const chart = createChart(element, {
	// Any IANA zone name, 'UTC' (default), or 'local'; update anytime with applyOptions.
	localization: { timeZone: 'America/New_York', locale: 'en-US' },
	sessions: {
		// Market trading schedule: plain JSON, included in saveState/restoreState.
		schedule: {
			timeZone: 'America/New_York', // exchange time zone; defaults to the chart's zone if omitted
			days: [1, 2, 3, 4, 5],
			hours: [
				{ start: '04:00', end: '09:30', kind: 'pre' },
				{ start: '09:30', end: '16:00' },
				{ start: '16:00', end: '20:00', kind: 'post' },
			],
			holidays: ['2024-12-25'],
		},
		breaks: { visible: true }, // vertical divider at the first bar of each trading day
	},
});

chart.timeScale().isInSession(bar.time); // includes extended hours
chart.timeScale().sessionAt(bar.time); // { index: 1, kind: 'regular', tradingDay: '2024-06-03' } or null
```

## Time zones

Bar timestamps always stay in UTC milliseconds—the data engine never tracks time zones, and only the rendered labels change.

- **Intraday bars:** The time axis and crosshair follow the selected zone's wall clock. Day, month, and year ticks land on local midnight across daylight saving transitions, hourly ticks stay aligned to local hours (including 30- and 45-minute UTC offsets), and repeated hours during fall-back transitions are labeled cleanly on fine grids.
- **Daily and longer bars:** Bars spaced at least 20 hours apart are treated as calendar dates and keep their UTC date in every time zone, matching TradingView's convention of stamping daily bars at `00:00 UTC`. A single-bar chart is also treated as daily if its timestamp is `00:00 UTC`.

### Fast offset lookup

Timestamp conversion uses a precomputed table of offset transitions instead of calling `Intl` during rendering. When a zone is first selected, the chart builds the table around the visible range and expands it as you scroll, sampling `Intl` every two days and narrowing transitions to the exact second. Tables cover years 1800–2100 (clamping beyond that so malformed timestamps never stall `Intl`) and are shared across all charts on the page.

Switching to a new zone takes about 1 ms for two years of bars, plus a one-time ~10 ms cost on the page's first zone while `Intl` loads time-zone data. Subsequent switches cost the same as any option update, and frames make zero `Intl` calls (see [stage-4-time-zones.md](../benchmarks/stage-4-time-zones.md)).

## Trading sessions

A trading day is named after the date its sessions end, so an overnight session running 18:00–17:00 (like CME Globex) belongs to the next calendar day.

When a `schedule` is configured:

- Day labels on the time axis mark trading days.
- Every session open is eligible for an axis tick, with the regular-session open taking priority over nearby hours.
- Extended hours (`pre` and `post`) are shaded according to `sessions.extendedHours`.
- Session breaks and shading draw whenever a trading day is at least 6 CSS pixels wide.

Without `hours`, the market is treated as always open: `isInSession()` always returns `true`, and `breaks` (if enabled) mark calendar days instead. Passing an unknown time zone, invalid locale, or malformed schedule throws a `RangeError` and leaves the chart unchanged.

## Locale and custom formatters

`localization.locale` formats month names, dates, and clock times using that locale (caching each distinct label). Dates always use the Gregorian calendar with the locale's language and digits, even for locales whose default calendar differs (such as `fa-IR`).

To override built-in labels, pass `tickMarkFormatter(time, kind, wall)` or `timeFormatter(time, wall)`, where `wall` is a `Date` shifted to the chart's wall clock (read its fields with `getUTC*`).
