// Measures how soon the live demo of a documentation page shows its chart, on a first visit.
//
// Usage: node benchmarks/runner/demo-start.mjs [--dist <built docs>[,<another build>]] [--page /,/guides/events/]
//        [--rtt 60] [--mbps 20] [--cpu 1] [--runs 7] [--even] [--workers on|blocked|off] [--out <file.json>]
//
// Serves the built site (`pnpm docs:build`) over HTTP/2 as a distant server would: every response
// starts one round trip after its request, all of them share one line, and the most urgent goes first,
// by the `priority` header browsers send (RFC 9218); with `--even`, they share the line evenly. Several
// builds are measured in turns. Needs `openssl` for a certificate of its own, which the browser is told
// to trust: from a server whose certificate it does not trust it caches nothing, and would load the
// files of a demo twice.
//
// `--workers blocked` sends a content security policy that forbids workers, and `off` leaves the page
// without `Worker`, as `worker: false` does for a chart: the data engine then runs on the page's thread.
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createSecureServer } from 'node:http2';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { brotliCompressSync, constants } from 'node:zlib';
import { chromium } from 'playwright';

const { values } = parseArgs({
	options: {
		dist: { type: 'string', default: fileURLToPath(new URL('../../apps/docs/dist', import.meta.url)) },
		page: { type: 'string', default: '/,/guides/drawings/,/guides/time-zones/,/playground/' },
		rtt: { type: 'string', default: '60' },
		mbps: { type: 'string', default: '20' },
		cpu: { type: 'string', default: '1' },
		runs: { type: 'string', default: '7' },
		even: { type: 'boolean', default: false },
		workers: { type: 'string', default: 'on' },
		out: { type: 'string' },
	},
});
const [rtt, mbps, cpu, runs] = [values.rtt, values.mbps, values.cpu, values.runs].map(Number);
if (!['on', 'blocked', 'off'].includes(values.workers)) {
	throw new Error(`--workers is on, blocked or off, not ${values.workers}`);
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
/** Bytes the line carries in a millisecond, and the size of a packet. */
const RATE = mbps * 125;
const PACKET = 1400;

const temporary = mkdtempSync(join(tmpdir(), 'demo-start-'));
const [key, cert] = ['key.pem', 'cert.pem'].map(name => join(temporary, name));
const request = ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost'];
execFileSync('openssl', [...request, '-keyout', key, '-out', cert], { stdio: 'ignore' });
const tls = { key: readFileSync(key), cert: readFileSync(cert) };
rmSync(temporary, { recursive: true });
const publicKey = new X509Certificate(tls.cert).publicKey.export({ type: 'spki', format: 'der' });
const trusted = createHash('sha256').update(publicKey).digest('base64');

/** Serves the build in `dist`; `requests` lists what was asked for. */
async function serve(dist) {
	const requests = [];
	const compressed = new Map();
	const sending = [];
	const server = createSecureServer(tls, (incoming, response) => {
		const path = new URL(incoming.url, 'https://localhost').pathname;
		requests.push(path);
		const file = join(dist, path.endsWith('/') ? `${path}index.html` : path);
		if (!file.startsWith(dist) || !existsSync(file)) {
			response.writeHead(404).end();
			return;
		}
		if (!compressed.has(file)) {
			const params = { [constants.BROTLI_PARAM_QUALITY]: 5 };
			compressed.set(file, brotliCompressSync(readFileSync(file), { params }));
		}
		const urgency = Number(/u=(\d)/.exec(incoming.headers.priority ?? '')?.[1] ?? 3);
		setTimeout(() => {
			response.on('error', () => {});
			response.writeHead(200, {
				'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
				'content-encoding': 'br',
				'cache-control': path.startsWith('/_astro/') ? 'public, max-age=31536000, immutable' : 'no-cache',
				...(values.workers === 'blocked' ? { 'content-security-policy': "worker-src 'none'" } : {}),
			});
			sending.push({ response, body: compressed.get(file), sent: 0, urgency });
		}, rtt);
	});
	let last = performance.now();
	let credit = 0;
	const line = setInterval(() => {
		const now = performance.now();
		credit = sending.length === 0 ? 0 : Math.min(credit + (now - last) * RATE, 20 * RATE);
		last = now;
		while (credit > 0 && sending.length > 0) {
			const next = values.even ? sending.shift() : sending.reduce((a, b) => (b.urgency < a.urgency ? b : a));
			const packet = next.body.subarray(next.sent, next.sent + PACKET);
			next.response.write(packet);
			next.sent += packet.length;
			credit -= packet.length;
			const done = next.sent >= next.body.length;
			if (done) {
				next.response.end();
			}
			if (values.even) {
				sending.push(...(done ? [] : [next]));
			} else if (done) {
				sending.splice(sending.indexOf(next), 1);
			}
		}
	}, 1);
	await new Promise(done => {
		server.listen(0, '127.0.0.1', done);
	});
	const close = () => {
		clearInterval(line);
		server.close();
	};
	return { url: `https://localhost:${server.address().port}`, requests, close };
}

/** Runs in every frame, and notes in the top page when the demo's candles are drawn. */
function watch() {
	const seen = (window.top.demoStart ??= { files: {} });
	if (window === window.top) {
		return;
	}
	const offset = performance.timeOrigin - window.top.performance.timeOrigin;
	seen.frame ??= performance.now() + offset;
	new PerformanceObserver(list => {
		for (const entry of list.getEntries()) {
			if (entry.name.endsWith('.js')) {
				// By name: the worker is listed for the early request and for its start.
				seen.files[entry.name] = entry.encodedBodySize;
				seen.scripts = Math.max(seen.scripts ?? 0, /worker/.test(entry.name) ? 0 : entry.responseEnd + offset);
			}
		}
	}).observe({ type: 'resource', buffered: true });
	const { fillRect } = CanvasRenderingContext2D.prototype;
	let rectangles = 0;
	CanvasRenderingContext2D.prototype.fillRect = function (...box) {
		// The axes and the grid take a few rectangles, the candles one or two each.
		if (this.canvas.width > 300 && ++rectangles > 60) {
			seen.chart ??= performance.now() + offset;
		}
		return fillRect.apply(this, box);
	};
}

const median = numbers => numbers.toSorted((a, b) => a - b)[numbers.length >> 1];
const builds = values.dist.split(',').map(dist => resolve(dist));
const servers = await Promise.all(builds.map(serve));
const browser = await chromium.launch({
	channel: 'chromium',
	args: [`--ignore-certificate-errors-spki-list=${trusted}`],
});
const results = [];
try {
	for (const path of values.page.split(',')) {
		const visits = builds.map(() => []);
		for (let run = 0; run < runs; run++) {
			for (const [i, server] of servers.entries()) {
				const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
				const page = await context.newPage();
				await page.addInitScript(watch);
				if (values.workers === 'off') {
					await page.addInitScript(() => {
						delete window.Worker;
					});
				}
				if (cpu > 1) {
					const cdp = await context.newCDPSession(page);
					await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
				}
				server.requests.length = 0;
				await page.goto(server.url + path);
				await page.waitForFunction(() => window.demoStart.chart !== undefined, null, { timeout: 20_000 });
				const visit = await page.evaluate(() => ({
					...window.demoStart,
					page: performance.getEntriesByName('first-contentful-paint')[0].startTime,
				}));
				const scripts = server.requests.filter(url => url.endsWith('.js'));
				const bytes = Object.values(visit.files).reduce((sum, size) => sum + size, 0);
				visits[i].push({ ...visit, bytes, twice: scripts.length - new Set(scripts).size });
				await context.close();
			}
		}
		for (const [i, list] of visits.entries()) {
			const of = name => Math.round(median(list.map(visit => visit[name])));
			const result = { path, build: i + 1, twice: Math.max(...list.map(visit => visit.twice)), bytes: of('bytes') };
			for (const name of ['page', 'frame', 'scripts', 'chart']) {
				result[name] = of(name);
			}
			result.charts = list.map(visit => Math.round(visit.chart));
			results.push(result);
			console.log(
				`${path} build ${i + 1}: page shown ${result.page} ms, frame ${result.frame}, its scripts in ${result.scripts}, ` +
					`chart ${result.chart} (${Math.min(...result.charts)}–${Math.max(...result.charts)}); ` +
					`${(result.bytes / 1000).toFixed(1)} KB of script, ${result.twice} files sent twice`,
			);
		}
	}
	if (values.out !== undefined) {
		const environment = {
			browser: `Chromium ${browser.version()}`,
			platform: process.platform,
			rtt,
			mbps,
			cpu,
			runs,
			even: values.even,
			workers: values.workers,
		};
		writeFileSync(values.out, JSON.stringify({ environment, results }));
	}
} finally {
	await browser.close();
	servers.forEach(server => server.close());
}
