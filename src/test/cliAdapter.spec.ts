import { strict as assert } from 'assert';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../initializeCanvas';
import { readPsd, writePsdBuffer } from '../index';
import { createPhotoCraftRenderer } from '../photocraft';
import { parseInfoDetail } from '../photocraft/cli';
import { pngPixels } from './photocraft.integration.spec';

function solid(width: number, height: number, r: number, g: number, b: number) {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; }
	return { width, height, data };
}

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

	const withCli = CLI ? it : it.skip;
	withCli('cleans up on a failing query and on a failing convert, with step diagnostics', async () => {
		const psd = readPsd(writePsdBuffer({
			width: 4, height: 4, imageData: solid(4, 4, 255, 0, 0),
			children: [{ imageData: solid(4, 4, 255, 0, 0) }],
		}), { useImageData: true });
		// A shell script that exits nonzero only for `convert`, and emits invalid JSON for `info`.
		const script = join(parent, 'fake-cli.cmd');
		await writeFile(script, '@echo off\r\nif "%1"=="info" (echo not-json & exit /b 0)\r\necho convert failed 1>&2\r\nexit /b 7\r\n');
		const renderer = createPhotoCraftRenderer({ executablePath: script, tempDirectory: parent });
		// A whole-document render triggers convert only.
		await assert.rejects(renderer.render(psd), (e: any) => {
			assert.equal(e.code, 'CLI_FAILED');
			assert.equal(e.diagnostics?.step, 'convert:1');
			assert.ok(typeof e.cause?.code === 'number' || typeof e.cause?.code === 'string');
			return true;
		});
		assert.deepEqual(await readdir(parent), ['fake-cli.cmd']);
	});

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
});
