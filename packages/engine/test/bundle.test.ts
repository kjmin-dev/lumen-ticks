import { fileURLToPath } from 'node:url';
import { type Rolldown, build } from 'vite';
import { expect, it } from 'vitest';

const path = (file: string): string => fileURLToPath(new URL(`../../${file}`, import.meta.url));

// Most pages run the engine in a worker. One static import of it from the chart or the client would
// put it back into what every page loads, and nothing else would fail.
it('leaves the engine for the calling thread out of what a page with a chart loads first', async () => {
	const result = (await build({
		configFile: false,
		logLevel: 'silent',
		resolve: { alias: { '@lumen-ticks/engine': path('engine/src/index.ts') } },
		build: {
			write: false,
			rolldownOptions: { input: path('core/src/index.ts'), preserveEntrySignatures: 'strict' },
		},
	})) as Rolldown.RolldownOutput;
	const chunks = result.output.filter(file => file.type === 'chunk');
	const byFile = new Map(chunks.map(chunk => [chunk.fileName, chunk]));
	const holds = (file: string): Rolldown.OutputChunk[] => chunks.filter(chunk => chunk.moduleIds.includes(path(file)));

	const entry = chunks.find(chunk => chunk.isEntry)!;
	const first = new Set([entry]);
	for (const chunk of first) {
		for (const file of chunk.imports) {
			first.add(byFile.get(file)!);
		}
	}
	const loadedFirst = (file: string): boolean => holds(`engine/src/${file}`).some(chunk => first.has(chunk));
	expect(loadedFirst('client.ts')).toBe(true);
	const engine = ['local.ts', 'core.ts', 'store.ts', 'indicators/engine.ts', 'marks/engine.ts'];
	expect(engine.filter(loadedFirst)).toEqual([]);
	const local = holds('engine/src/local.ts');
	expect(local).toHaveLength(1);
	expect(entry.dynamicImports).toContain(local[0]!.fileName);
}, 30_000);
