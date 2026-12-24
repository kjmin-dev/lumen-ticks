// The live chart demos, one module each. A page shows one demo, so it loads the code of that one, and
// of the chart; `scripts/demo-frames.ts` lists the modules in the page, so they load side by side.

import type { ThemeName } from '@lumen-ticks/core';
import type { DemoName } from './names.ts';
import type { DemoContext } from './shell.ts';

export type { DemoName } from './names.ts';

const DEMOS: Record<DemoName, () => Promise<{ mount: (ctx: DemoContext) => void }>> = {
	hero: () => import('./hero.ts'),
	indicators: () => import('./indicators.ts'),
	'price-axes': () => import('./price-axes.ts'),
	drawings: () => import('./drawings.ts'),
	'heatmap-scatter': () => import('./heatmap-scatter.ts'),
	'time-zones': () => import('./time-zones.ts'),
	events: () => import('./events.ts'),
	themes: () => import('./themes.ts'),
	primitives: () => import('./primitives.ts'),
	playground: () => import('./playground.ts'),
};

function readTheme(): ThemeName {
	return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** Loads the demo `name` and shows it in `root`. Resolves to a function that takes it down. */
export async function mountDemo(root: HTMLElement, name: DemoName): Promise<() => void> {
	const { mount } = await DEMOS[name]();
	const themeListeners: ((theme: ThemeName) => void)[] = [];
	const cleanups: (() => void)[] = [];

	const observer = new MutationObserver(() => {
		const next = readTheme();
		for (const listener of themeListeners) {
			listener(next);
		}
	});
	observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

	mount({
		root,
		theme: readTheme,
		onThemeChange: listener => themeListeners.push(listener),
		onCleanup: fn => cleanups.push(fn),
	});

	return () => {
		observer.disconnect();
		for (const cleanup of cleanups) {
			cleanup();
		}
	};
}
