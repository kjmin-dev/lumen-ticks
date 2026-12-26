# Keyboard navigation and screen readers

Every chart exposes a single tab stop so keyboard and screen-reader users can step through data without getting trapped inside the widget. Press `Tab` to focus the chart navigator and hear its current reading; press `Tab` or `Shift+Tab` again to move to the next or previous control on the page. Mounting charts and receiving live data never steal focus.

Give each chart a descriptive `label` identifying the instrument and timeframe, plus an optional `description` for units or data source. Series IDs are used to label individual readings.

```ts
const chart = createChart(container, {
	accessibility: { label: 'EUR/USD hourly', description: 'Prices in US dollars per euro.' },
	localization: { timeZone: 'Europe/Berlin', locale: 'de-DE' },
});
chart.addSeries('candlestick', { id: 'Bid', precision: 5 }).setData(bars);
```

## Default keyboard controls

| Action ID                      | Default keys               | Behavior                                          |
| ------------------------------ | -------------------------- | ------------------------------------------------- |
| `previous` / `next`            | Left or Down / Right or Up | Move to the previous or next bar (or LOD bucket). |
| `pageBackward` / `pageForward` | Page Down / Page Up        | Jump by one viewport width.                       |
| `first` / `last`               | Home / End                 | Jump to the first or last bar on the timeline.    |
| `zoomIn` / `zoomOut`           | `+` or `=` / `-`           | Zoom around the currently focused bar.            |
| `fitContent`                   | `0`                        | Fit the entire timeline to the pane.              |
| `refresh`                      | `Enter`                    | Re-read the focused bar after live tick updates.  |

Navigation starts at the rightmost visible bar. Stepping past the viewport edge pans the chart and loads data as usual. When zoomed out into coarse LOD buckets, each step visits one bucket—announcing its bar range and start time—and zooming in lets you inspect individual bars. Missing values are announced explicitly, and the chart's crosshair tracks keyboard focus whenever the crosshair is visible.

## Custom key bindings

Customize shortcuts with `accessibility.keyBindings` in `createChart()` or `applyOptions()`. Each key maps an action ID to an array of shortcut chords:

- Navigation actions (`previous`, `next`, `pageBackward`, `pageForward`, `first`, `last`) always keep their standard slider keys and treat your array as additional shortcuts (pass `[]` to remove extra shortcuts).
- `zoomIn`, `zoomOut`, `fitContent`, and `refresh` replace their default shortcuts with your array (pass `[]` to disable the shortcut).
- Omitted actions keep their existing bindings.

```ts
chart.applyOptions({
	accessibility: {
		keyBindings: {
			previous: ['Shift+J'], // Shift+J in addition to arrow keys
			next: ['Shift+K'],
			fitContent: ['Ctrl+Shift+F', 'Cmd+Shift+F'],
			refresh: ['Option+[KeyR]'], // physical R key on any keyboard layout
			zoomOut: [], // disable default minus shortcut
		},
	},
});
```

### Chord syntax and rules

- Combine modifiers and a key with `+` in any order (exact modifier match required). Supported modifiers: `Shift`, `Ctrl` (`Control`), `Alt` (`Option`), and `Meta` (`Cmd`, `Command`). Modifier names and ASCII letters are case-insensitive.
- Use a character produced by the keyboard layout or a `KeyboardEvent.key` name such as `ArrowRight`, `F8`, `Space`, or `Plus` (for a literal `+`; layouts that require Shift for `+` use `Shift+Plus`). Default zoom and fit bindings work with or without Shift.
- Wrap a physical `KeyboardEvent.code` in brackets (e.g. `Shift+[Digit1]`, `Alt+[KeyR]`) to match a physical key regardless of layout or Option-key characters. Dead keys, IME composition, and AltGr text input are left to the OS. Logical key bindings take precedence over physical code bindings if both match.
- `Tab` and `Shift+Tab` are reserved for page focus movement. Binding `Tab`, a bare modifier, or the same chord to two actions throws a `RangeError` before applying changes. OS- or browser-intercepted shortcuts only trigger if the browser delivers the key event to the page.
- Read active bindings via `chart.options().accessibility.keyBindings`. Key bindings are per chart and survive `restoreState()`.

## Assistive technology output

The chart container exposes an accessible name along with a summary of bar count, visible series, displayed date range, and the primary price range. The underlying native slider supports both keyboard navigation and direct assistive-technology adjustments, while the canvas elements themselves are hidden from the accessibility tree.

- **Readings:** Announces OHLC for candles/bars, values for lines/histograms/indicators (including low, high, and last value at coarse LOD levels), and dataset counts for mark series. Prices follow each series' tick size and precision; dates follow the chart's time zone and formatter. Built-in guidance text is in English.
- **Live regions:** A polite status region announces the focused reading. Incoming ticks on the focused timestamp keep the current reading stable until you press `Enter` (`refresh`). The passive range summary updates at most twice per second while unfocused so live ticks and pans never cause per-frame layout work, and refreshes immediately on focus. Custom `label` and `description` values survive `restoreState()` and can be updated with `applyOptions()`.
