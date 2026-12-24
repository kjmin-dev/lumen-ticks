// Measures the live demos of the documentation site as a reader meets them: inside the built docs
// pages, at the width the page gives them. Real mouse input hovers, pans and zooms each demo, and the
// DevTools protocol counts what the page did for it.
//
// Usage: node benchmarks/runner/demos.mjs [--dist <built docs>] [--demo hero,events] [--width 1280,390] [--out <file.json>]
//
// Build the docs first (`pnpm docs:build`); `--dist` measures the build of another checkout.
// `resizes` counts how often the area of the charts changed its height during a step: 0 unless
// something beside the charts takes room from them.
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values } = parseArgs({
	options: {
		dist: { type: 'string', default: fileURLToPath(new URL('../../apps/docs/dist', import.meta.url)) },
		demo: { type: 'string', default: 'hero,indicators,heatmap-scatter,time-zones,events,primitives' },
		width: { type: 'string', default: '1280,390' },
		out: { type: 'string' },
	},
});
const dist = resolve(values.dist);
const INPUTS = 60;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

/** The first page that embeds each demo. */
async function pagesOf(names) {
	const files = (await readdir(dist, { recursive: true })).filter(
		file => file.endsWith('index.html') && !file.startsWith('demo/') && !file.startsWith('ko/'),
	);
	files.sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
	const pages = new Map();
	const contents = await Promise.all(files.map(file => readFile(join(dist, file), 'utf8')));
	contents.forEach((html, i) => {
		for (const name of names) {
			if (!pages.has(name) && html.includes(`data-demo="${name}"`)) {
				pages.set(name, `/${files[i].slice(0, -'index.html'.length)}`);
			}
		}
	});
	return pages;
}

const server = createServer(async (request, response) => {
	const path = new URL(request.url, 'http://localhost').pathname;
	const file = join(dist, path.endsWith('/') ? `${path}index.html` : path);
	if (!file.startsWith(dist) || !existsSync(file)) {
		response.writeHead(404).end();
		return;
	}
	response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
	response.end(await readFile(file));
});
await new Promise(done => {
	server.listen(0, '127.0.0.1', done);
});

/** Counts animation frames and changes of the height the charts get, inside the demo's frame. */
function watch() {
	const stage = document.querySelector('.demo-stage');
	const seen = { frames: 0, resizes: 0, height: stage.offsetHeight };
	window.seen = seen;
	let last = -1;
	const request = window.requestAnimationFrame.bind(window);
	window.requestAnimationFrame = callback =>
		request(now => {
			if (now !== last) {
				last = now;
				seen.frames++;
			}
			callback(now);
		});
	new ResizeObserver(() => {
		if (stage.offsetHeight !== seen.height) {
			seen.height = stage.offsetHeight;
			seen.resizes++;
		}
	}).observe(stage);
}

const STEPS = {
	async hover(page, at) {
		for (let i = 0; i < INPUTS; i++) {
			await page.mouse.move(at.x(0.08 + (0.8 * ((i * 7) % INPUTS)) / INPUTS), at.y(0.15 + (i % 20) / 50));
		}
	},
	async pan(page, at) {
		await page.mouse.move(at.x(0.4), at.y(0.3));
		await page.mouse.down();
		for (let i = 1; i <= INPUTS; i++) {
			await page.mouse.move(at.x(0.4) + 4 * (i < INPUTS / 2 ? i : INPUTS - i), at.y(0.3));
		}
		await page.mouse.up();
	},
	async zoom(page, at) {
		await page.mouse.move(at.x(0.5), at.y(0.3));
		for (let i = 0; i < INPUTS; i++) {
			await page.mouse.wheel(0, i < INPUTS / 2 ? -40 : 40);
			await page.waitForTimeout(16);
		}
	},
};

const browser = await chromium.launch({ channel: 'chromium' });
const results = [];
try {
	const pages = await pagesOf(values.demo.split(','));
	for (const width of values.width.split(',').map(Number)) {
		for (const [demo, path] of pages) {
			const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
			const page = await context.newPage();
			await page.goto(`http://127.0.0.1:${server.address().port}${path}`);
			const element = page.locator(`iframe[data-demo="${demo}"]`).first();
			await element.scrollIntoViewIfNeeded();
			const frame = await (await element.elementHandle()).contentFrame();
			await frame.waitForSelector('.demo-stage canvas');
			await page.waitForTimeout(800);
			await frame.evaluate(watch);
			const stage = await frame.locator('.demo-stage').boundingBox();
			const at = { x: f => stage.x + stage.width * f, y: f => stage.y + stage.height * f };
			const cdp = await context.newCDPSession(page);
			await cdp.send('Performance.enable');
			const read = async () => {
				const { metrics } = await cdp.send('Performance.getMetrics');
				const by = Object.fromEntries(metrics.map(metric => [metric.name, metric.value]));
				return { ...by, ...(await frame.evaluate(() => window.seen)) };
			};
			for (const [step, run] of Object.entries(STEPS)) {
				const before = await read();
				await run(page, at);
				const after = await read();
				const perInput = name => Number((((after[name] - before[name]) * 1000) / INPUTS).toFixed(3));
				const result = {
					demo,
					width,
					frameWidth: Math.round(stage.width),
					step,
					inputs: INPUTS,
					frames: after.frames - before.frames,
					resizes: after.resizes - before.resizes,
					layouts: after.LayoutCount - before.LayoutCount,
					styles: after.RecalcStyleCount - before.RecalcStyleCount,
					scriptMs: perInput('ScriptDuration'),
					layoutMs: perInput('LayoutDuration'),
					taskMs: perInput('TaskDuration'),
				};
				results.push(result);
				console.log(
					`${demo} at ${result.frameWidth}px, ${step}: ${result.frames} frames, ${result.resizes} resizes, ` +
						`${result.layouts} layouts, ${result.styles} style passes, ${result.taskMs} ms of main thread per input`,
				);
				// Kinetic scrolling and the description of the view come to rest.
				await page.waitForTimeout(700);
			}
			await context.close();
		}
	}
	if (values.out !== undefined) {
		const environment = { browser: `Chromium ${browser.version()}`, platform: process.platform, deviceScaleFactor: 2 };
		await writeFile(values.out, JSON.stringify({ environment, results }));
	}
} finally {
	await browser.close();
	server.close();
}
