import { generateSessionCandles } from './data.ts';
import { type DemoContext, buildShell, createReadout, el, formatUtcTime, makeChart } from './shell.ts';

export function mount(ctx: DemoContext): void {
	const { toolbar, stage } = buildShell(ctx);
	const data = generateSessionCandles(4, 606);

	const chart = makeChart(ctx, stage, {
		accessibility: { label: 'US equity intraday sessions with timezone selector' },
		localization: { timeZone: 'America/New_York', locale: 'en-US' },
		sessions: {
			schedule: {
				timeZone: 'America/New_York',
				days: [1, 2, 3, 4, 5],
				hours: [
					{ start: '04:00', end: '09:30', kind: 'pre' },
					{ start: '09:30', end: '16:00' },
					{ start: '16:00', end: '20:00', kind: 'post' },
				],
				holidays: [],
			},
			breaks: { visible: true },
			extendedHours: { visible: true },
		},
	});

	const candles = chart.addSeries('candlestick', { id: 'SPY' });
	candles.setData(data);
	chart.timeScale().setVisibleLogicalRange({ from: data.time.length - 230, to: data.time.length + 4 });

	const tzGroup = el('div', { class: 'demo-group' });
	tzGroup.append(el('span', { class: 'demo-label' }, 'Time zone'));
	const zones: [string, string][] = [
		['America/New_York', 'New York'],
		['UTC', 'UTC'],
		['Europe/London', 'London'],
		['Asia/Seoul', 'Seoul'],
	];
	for (const [tz, label] of zones) {
		const btn = el(
			'button',
			{ type: 'button', class: 'demo-btn', 'aria-pressed': String(tz === 'America/New_York') },
			label,
		);
		btn.addEventListener('click', () => {
			chart.applyOptions({ localization: { timeZone: tz } });
			for (const sibling of tzGroup.querySelectorAll('button')) {
				sibling.setAttribute('aria-pressed', String(sibling === btn));
			}
		});
		tzGroup.append(btn);
	}

	const readout = createReadout('Shaded pre/post market · Dashed trading-day breaks');
	chart.subscribe('crosshairMove', event => {
		if (event.time === null) {
			return;
		}
		const session = chart.timeScale().sessionAt(event.time);
		if (session === null) {
			readout.show(formatUtcTime(event.time));
		} else {
			readout.show('Session: ', session.kind, ' · Trading day ', session.tradingDay);
		}
	});

	toolbar?.append(tzGroup, readout.element);
}
