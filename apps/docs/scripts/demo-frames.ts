// Shortens the way to the live chart demos embedded on the docs pages.
//
// Each demo is a page of its own, in a frame. As built, it appears only at the end of a chain
// of requests, each waiting for the one before: the docs page, the frame's page, its stylesheet,
// its script, the demo's module and the chart, and the data engine's worker. After the build, this
//
// - writes each demo page into its frame as `srcdoc`, so the frame needs no request of its own. The
//   frame keeps its `src`, which the dev server uses because it does not run this;
// - has the frame ask for all of its files at once;
// - has the docs page ask for them in its first line. The browser gets to the frame only once the
//   stylesheets above it are in, about two round trips later.
//
// Which files a demo needs comes from the bundler, so a demo loads its own code and no other's.

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import type { Plugin } from 'vite';

/** The files a demo page loads, as the addresses they are served at. */
interface DemoFiles {
	/** The page's script, the demo's module and what they import. */
	modules: string[];
	/** The data engine's worker, which the chart starts. */
	workers: string[];
}

export function demoFrames(): AstroIntegration {
	const files = new Map<string, DemoFiles>();
	return {
		name: 'demo-frames',
		hooks: {
			'astro:config:setup': ({ updateConfig }) => {
				updateConfig({ vite: { plugins: [collectDemoFiles(files)] } });
			},
			'astro:build:done': async ({ dir, logger }) => {
				const root = fileURLToPath(dir);
				const demoDir = join(root, 'demo');
				const demos = new Map<string, { html: string; files: DemoFiles }>();
				const demoNames = await readdir(demoDir);
				await Promise.all(
					demoNames.map(async name => {
						const needed = files.get(name);
						if (needed === undefined || needed.workers.length === 0) {
							// Without its files the demo would quietly load the slow way.
							throw new Error(`demo-frames.ts did not find the module of the demo "${name}" and its worker`);
						}
						const file = join(demoDir, name, 'index.html');
						const html = preload(await readFile(file, 'utf8'), needed);
						await writeFile(file, html);
						demos.set(name, { html, files: needed });
					}),
				);

				let frames = 0;
				const pages = (await readdir(root, { recursive: true })).filter(
					path => path.endsWith('.html') && !path.startsWith('demo/'),
				);
				await Promise.all(
					pages.map(async path => {
						const file = join(root, path);
						const html = await readFile(file, 'utf8');
						if (!html.includes('data-demo=')) {
							return;
						}
						const wanted = new Set<string>();
						const framed = html.replace(/<iframe data-demo="([^"]+)"/g, (tag, name: string) => {
							const demo = demos.get(name);
							if (demo === undefined) {
								throw new Error(`${path} embeds the demo "${name}", which has no page`);
							}
							frames++;
							for (const url of [...demo.files.modules, ...demo.files.workers]) {
								wanted.add(url);
							}
							return `${tag} srcdoc="${demo.html.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`;
						});
						// A frame the pattern missed would quietly keep the slow way; fail the build instead.
						if (framed.split('data-demo=').length !== framed.split('srcdoc=').length) {
							throw new Error(`${path} has a demo frame that demo-frames.ts did not recognize`);
						}
						await writeFile(file, askEarly(framed, [...wanted], path));
					}),
				);
				logger.info(`wrote ${demos.size} chart demos into ${frames} frames`);
			},
		},
	};
}

/** How the bundler writes the start of the engine's worker. */
const WORKER_URL = /new Worker\(\s*new URL\(\s*["'`](\/[^"'`]+\.js)["'`]/g;

/** Notes the files each demo (`src/demos/<name>.ts`) loads, from the bundler's list of chunks. */
function collectDemoFiles(files: Map<string, DemoFiles>): Plugin {
	return {
		name: 'collect-demo-files',
		generateBundle(_options, bundle) {
			const chunks = Object.values(bundle).filter(output => output.type === 'chunk');
			const page = chunks.find(chunk => chunk.facadeModuleId?.includes('/src/pages/demo/[name].astro'));
			if (page === undefined) {
				return; // Not the bundle for the browser.
			}
			for (const chunk of chunks) {
				const name = /\/src\/demos\/([^/]+)\.ts$/.exec(chunk.facadeModuleId ?? '')?.[1];
				if (name === undefined) {
					continue;
				}
				const modules = new Set<string>();
				const workers = new Set<string>();
				const visit = (fileName: string): void => {
					const file = bundle[fileName];
					if (file?.type !== 'chunk' || modules.has(`/${fileName}`)) {
						return;
					}
					modules.add(`/${fileName}`);
					for (const match of file.code.matchAll(WORKER_URL)) {
						workers.add(match[1]!);
					}
					file.imports.forEach(visit);
				};
				visit(page.fileName);
				visit(chunk.fileName);
				files.set(name, { modules: [...modules], workers: [...workers] });
			}
		},
	};
}

/** Has a demo page ask for all its files at once: `modulepreload` links, and the worker. */
function preload(html: string, { modules, workers }: DemoFiles): string {
	const links = modules
		.filter(url => !html.includes(`src="${url}"`))
		.map(url => `<link rel="modulepreload" href="${url}">`);
	return html.replace('</head>', `${links.join('')}${fetchScript(workers)}</head>`);
}

/**
 * Has a docs page ask for the files of its demos before anything else in it. At low priority, so a
 * server that sends by priority puts the page's own stylesheets first.
 */
function askEarly(html: string, urls: string[], path: string): string {
	const early = html.replace(/<meta charset="[^"]*"\s*\/?>/, tag => tag + fetchScript(urls, `, { priority: 'low' }`));
	if (early === html) {
		throw new Error(`${path} has no <meta charset> for demo-frames.ts to write behind`);
	}
	return early;
}

/**
 * A script that fetches files into the browser's cache, where whoever needs them finds them. A
 * `preload` link would not do: Chromium has none for workers, and warns about a file that only a
 * frame uses. The files are read to the end, or their entries in the cache would wait for the rest.
 */
function fetchScript(urls: string[], options = ''): string {
	return `<script>for (const url of ${JSON.stringify(urls)}) fetch(url${options}).then(r => r.arrayBuffer()).catch(() => {});</script>`;
}
