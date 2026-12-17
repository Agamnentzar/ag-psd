import { strict as assert } from 'assert';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../../initializeCanvas';
import { readPsd, RenderError, writePsdBuffer } from '../../index';
import { createPhotoCraftRenderer } from '../photocraft/cli';
import { createCliRenderer, parseInfoDetail, type CliHost } from '../photocraft/cliRuntime';
import { decodePng, solid, textSimple } from './photocraftFixtures';

const pngPixels = (bytes: Uint8Array) => decodePng(bytes).data;

const CLI = process.env.PHOTOCRAFT_CLI;

describe('PhotoCraft CLI adapter specifics', () => {
	let parent: string;
	beforeEach(async () => { parent = await mkdtemp(join(tmpdir(), 'ag-psd cli-')); });
	afterEach(async () => { await rm(parent, { recursive: true, force: true }); });

	it('parses info --detail [x,y,width,height] and rejects bad query output', () => {
		const json = Buffer.from(JSON.stringify({ layers: [{ bounds: [902, 585, 506, 37] }] }));
		assert.deepEqual(parseInfoDetail(json, 1024), [902, 585, 1408, 622]);
		assert.throws(() => parseInfoDetail(Buffer.from('not json'), 1024), { code: 'INVALID_OUTPUT' });
		assert.throws(() => parseInfoDetail(Buffer.from(JSON.stringify({ layers: [] })), 1024), { code: 'INVALID_OUTPUT' });
		assert.throws(() => parseInfoDetail(Buffer.from(JSON.stringify({ layers: [{ bounds: [0, 0, 0, 10] }] })), 1024), { code: 'EMPTY_RENDER' });
		assert.throws(() => parseInfoDetail(json, 4), { code: 'RENDER_LIMIT' });
	});

	it('reports a missing executable with diagnostics and cleans up', async () => {
		const renderer = createPhotoCraftRenderer({ executablePath: join(parent, 'missing'), tempDirectory: parent });
		await assert.rejects(renderer.render({ width: 1, height: 1 }), (e: any) => {
			assert.equal(e.code, 'CLI_NOT_FOUND');
			assert.equal(e.cause?.code, 'ENOENT');
			assert.equal(typeof e.diagnostics?.step, 'string');
			return true;
		});
		assert.deepEqual(await readdir(parent), []);
	});

	it('cleans up temporary files after conversion and text query failures', async () => {
		const cleaned: string[] = [];
		let sequence = 0;
		const host: CliHost = {
			async tempDir() { return `temporary-${++sequence}`; },
			async cleanup(dir) { cleaned.push(dir); },
			async run(args) {
				if (args[0] === 'info') return { stdout: Buffer.from('not-json') };
				throw new RenderError('CLI_FAILED', 'conversion failed', new Error('exit 7'), { exitCode: 7 });
			},
			async write() { /* only external I/O is simulated */ },
			async read() { throw new Error('conversion should fail before reading'); },
			join: (dir, name) => `${dir}/${name}`,
			maxQueryBytes: 1024,
		};
		const renderer = createCliRenderer(host);
		const document = readPsd(writePsdBuffer({
			width: 4, height: 4, imageData: solid(4, 4, 255, 0, 0),
			children: [{ imageData: solid(4, 4, 255, 0, 0) }],
		}), { useImageData: true });
		await assert.rejects(renderer.render(document), (e: any) => {
			assert.equal(e.code, 'CLI_FAILED');
			assert.equal(e.diagnostics?.exitCode, 7);
			return true;
		});
		assert.deepEqual(cleaned, ['temporary-1']);
		const textPsd = readPsd(textSimple(), { useImageData: true, trackChanges: true });
		textPsd.children![0].text!.text = 'NEW';
		await assert.rejects(renderer.render(textPsd.children![0]), { code: 'INVALID_OUTPUT' });
		assert.deepEqual(cleaned, ['temporary-1', 'temporary-2']);
	});

	const withCli = CLI ? it : it.skip;
	withCli('renders ten concurrent document requests with isolated temp dirs', async () => {
		const renderer = createPhotoCraftRenderer({ executablePath: CLI, tempDirectory: parent });
		const psd = readPsd(writePsdBuffer({
			width: 4, height: 4, imageData: solid(4, 4, 0, 0, 255),
			children: [{ imageData: solid(4, 4, 0, 0, 255) }],
		}), { useImageData: true });
		const results = await Promise.all(Array.from({ length: 10 }, () => renderer.render(psd)));
		for (const r of results) assert.deepEqual(pngPixels(r), solid(4, 4, 0, 0, 255).data);
		assert.deepEqual(await readdir(parent), []);
	});

	withCli('keeps original objects unchanged when the caller edits immediately after the call', async () => {
		const renderer = createPhotoCraftRenderer({ executablePath: CLI, tempDirectory: parent });
		const psd = readPsd(writePsdBuffer({
			width: 4, height: 4, imageData: solid(4, 4, 0, 255, 0),
			children: [{ imageData: solid(4, 4, 0, 255, 0) }, { imageData: solid(4, 4, 0, 0, 255) }],
		}), { useImageData: true });
		const first = renderer.render(psd);
		psd.children![1].hidden = true;
		const second = renderer.render(psd);
		assert.deepEqual(pngPixels(await first), solid(4, 4, 0, 0, 255).data);
		assert.deepEqual(pngPixels(await second), solid(4, 4, 0, 255, 0).data);
		assert.deepEqual(await readdir(parent), []);
	});

	withCli('uses layer bounds captured when a render begins', async () => {
		const renderer = createPhotoCraftRenderer({ executablePath: CLI, tempDirectory: parent });
		const psd = readPsd(writePsdBuffer({
			width: 4, height: 4, imageData: solid(4, 4, 255, 0, 0),
			children: [{ left: 0, top: 0, right: 4, bottom: 4, imageData: solid(4, 4, 255, 0, 0) }],
		}), { useImageData: true });
		const layer = psd.children![0];
		const first = renderer.render(layer, { bounds: 'layer' });
		layer.right = 8;
		const bytes = await first;
		assert.deepEqual(pngPixels(bytes), solid(4, 4, 255, 0, 0).data);
		assert.deepEqual(await readdir(parent), []);
	});
});
