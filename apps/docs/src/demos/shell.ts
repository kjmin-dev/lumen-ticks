// What the demos share: the toolbar and stage around the charts, and charts that follow the theme.

import { type ChartApi, type ThemeName, createChart } from '@lumen-ticks/core';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

export interface DemoContext {
	root: HTMLElement;
	theme: () => ThemeName;
	onThemeChange: (listener: (theme: ThemeName) => void) => void;
	onCleanup: (fn: () => void) => void;
}

export function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	attrs: Record<string, string> = {},
	text?: string,
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(attrs)) {
		node.setAttribute(key, value);
	}
	if (text !== undefined) {
		node.textContent = text;
	}
	return node;
}

/**
 * The line of text at the end of a toolbar. `show` takes labels and values in turn and sets the
 * values in bold.
 *
 * It follows the pointer, in every frame, so an update has to be cheap: the text nodes stay and only
 * those whose text differs change, where markup would be parsed into new elements each time. Its
 * width is set once, from the longest text it shows (`chars`): sized by its text, the toolbar would
 * wrap to another row and back as the pointer moves, and resize the chart below it.
 */
export function createReadout(text: string, chars = text.length) {
	const element = el('span', { class: 'demo-readout' });
	element.style.flexBasis = `${chars}ch`;
	const nodes: Text[] = [];
	const show = (...parts: string[]) => {
		while (nodes.length < parts.length) {
			const node = document.createTextNode('');
			if (nodes.length % 2 === 0) {
				element.append(node);
			} else {
				const value = el('strong');
				value.append(node);
				element.append(value);
			}
			nodes.push(node);
		}
		nodes.forEach((node, i) => {
			const next = parts[i] ?? '';
			if (node.data !== next) {
				node.data = next;
			}
		});
	};
	show(text);
	return { element, show };
}

export function buildShell(ctx: DemoContext, options: { toolbar?: boolean; split?: boolean } = {}) {
	const shell = el('div', { class: 'demo-shell' });
	const toolbar = options.toolbar === false ? null : el('div', { class: 'demo-toolbar' });
	const stage = el('div', { class: options.split ? 'demo-stage demo-stage--split' : 'demo-stage' });
	if (toolbar !== null) {
		shell.append(toolbar);
	}
	shell.append(stage);
	ctx.root.replaceChildren(shell);
	return { shell, toolbar, stage };
}

export function formatPrice(value: number): string {
	return value.toFixed(2);
}

export function formatUtcTime(ms: number): string {
	const d = new Date(ms);
	const y = d.getUTCFullYear();
	const m = String(d.getUTCMonth() + 1).padStart(2, '0');
	const day = String(d.getUTCDate()).padStart(2, '0');
	const hh = String(d.getUTCHours()).padStart(2, '0');
	const mm = String(d.getUTCMinutes()).padStart(2, '0');
	return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function makeChart(
	ctx: DemoContext,
	container: HTMLElement,
	options: Parameters<typeof createChart>[1] = {},
): ChartApi {
	const chart = createChart(container, {
		theme: ctx.theme(),
		...options,
	});
	ctx.onThemeChange(theme => chart.applyOptions({ theme }));
	ctx.onCleanup(() => chart.destroy());
	return chart;
}
