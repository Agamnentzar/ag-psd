import { strict as assert } from 'assert';
import { createCanvas, Image } from 'canvas';
import '../initializeCanvas';
import { Psd, createRenderer, readPsd, setRenderer, writePsdUint8Array } from '../index';
import { createCliRenderer, type CliHost } from '../photocraft/cli';
import { createPhotoCraftRenderer } from '../photocraft';
import { createPhotoCraftCallback, type PhotoCraftEngine } from '../photocraft/engine';
import { setSerializer } from '../photocraft/isolation';
import { nodePixels } from '../photocraft/nodePixels';
import { solid } from './photocraftFixtures';

// Simulated engine tests live here; real-CLI tests use `withCli` in the other specs.
// node-canvas does not export ImageData; the pixel processor falls back to globalThis.ImageData.
(globalThis as any).ImageData ??= (require('canvas') as any).ImageData;
setSerializer(writePsdUint8Array);

function decode(bytes: Uint8Array) {
	const image = new Image();
	image.src = Buffer.from(bytes);
	const canvas = createCanvas(image.width, image.height);
	const ctx = canvas.getContext('2d')!;
	ctx.drawImage(image, 0, 0);
	return { width: image.width, height: image.height, data: ctx.getImageData(0, 0, image.width, image.height).data };
}

/** Renders the temporary PSD's own layer pixels into a PNG, so geometry bugs are observable. */
function pixelEngine(log: { converts: { width: number; height: number; step: string; }[]; pixels: number; }) {
	const engine: PhotoCraftEngine = {
		async query() { return [0, 0, 1, 1]; },
		async convert(bytes, width, height, step) {
			log.converts.push({ width, height, step });
			const doc = readPsd(bytes, { useImageData: true, skipThumbnail: true });
			const canvas = createCanvas(width, height);
			const ctx = canvas.getContext('2d')!;
			const walk = (layers: readonly any[] | undefined) => {
				for (const layer of layers ?? []) {
					if (layer.imageData) {
						const tmp = createCanvas(layer.imageData.width, layer.imageData.height);
						tmp.getContext('2d')!.putImageData(new ImageData(layer.imageData.data, layer.imageData.width, layer.imageData.height), 0, 0);
						ctx.drawImage(tmp as any, layer.left ?? 0, layer.top ?? 0);
					}
					walk(layer.children);
				}
			};
			walk(doc.children);
			return new Uint8Array(canvas.toBuffer());
		},
		async pixels() { log.pixels++; return nodePixels(); },
	};
	return engine;
}

const callbackFor = (engine: PhotoCraftEngine) => createPhotoCraftCallback(engine, () => ({ path: '(test)', untracked: [] }));

function offCanvasLayer(): Psd {
	return readPsd(writePsdUint8Array({
		width: 100, height: 100, imageData: solid(100, 100, 0, 0, 0, 0),
		children: [{ name: 'off', left: -20, top: -10, right: 20, bottom: 10, imageData: solid(40, 20, 1, 2, 3) }],
	}), { useImageData: true });
}

describe('PhotoCraft shared engine regressions (simulated engines)', () => {
	afterEach(() => setRenderer(undefined));

	it(`strict 'layer' keeps the whole current L even with negative/outside coordinates (RFC §4)`, async () => {
		const psd = offCanvasLayer();
		const log = { converts: [] as { width: number; height: number; step: string; }[], pixels: 0 };
		const renderer = createRenderer(callbackFor(pixelEngine(log)));
		const png = await renderer.render(psd.children![0], { bounds: 'layer' });
		const out = decode(png);
		assert.deepEqual([out.width, out.height], [40, 20]);
		assert.deepEqual([...out.data.slice(0, 4)], [1, 2, 3, 255]);
		assert.deepEqual(log.converts.map(c => [c.width, c.height]), [[40, 20]]);
		const clipped = decode(await renderer.render(psd.children![0], { bounds: 'layer', clipDocument: true }));
		assert.deepEqual([clipped.width, clipped.height], [20, 10]);
	});

	it('does not load pixel processing when a whole document only needs a structural check', async () => {
		const psd = readPsd(writePsdUint8Array({
			width: 4, height: 2, imageData: solid(4, 2, 1, 2, 3), children: [{ imageData: solid(4, 2, 1, 2, 3) }],
		}), { useImageData: true });
		const engine: PhotoCraftEngine = {
			async query() { return [0, 0, 1, 1]; },
			async convert(_bytes, width, height) {
				const canvas = createCanvas(width, height);
				return new Uint8Array(canvas.toBuffer());
			},
			async pixels() { throw new Error('canvas must not be needed'); },
		};
		const renderer = createRenderer(callbackFor(engine));
		// clipDocument has no effect on document targets (RFC §4), so no re-encode is needed.
		assert.equal((await renderer.render(psd))[0], 137);
		assert.equal((await renderer.render(psd, { clipDocument: true }))[0], 137);
		await assert.rejects(renderer.render(psd, { scale: 2 }), /canvas must not be needed/);
	});

	it('re-checks an extent-dependent render with a second conversion before accepting it (RFC §5.3.3)', async () => {
		const psd = readPsd(new Uint8Array(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'test', 'text-simple.psd'))),
			{ useImageData: true, skipThumbnail: true, trackChanges: true });
		const layer = psd.children![0];
		layer.text!.text = 'A VERY LONG NEW TEXT';
		let converts = 0;
		let firstOrigin: [number, number] | undefined;
		const engine: PhotoCraftEngine = {
			async query() { return [54, 38, 1472, 75]; },
			async convert(_bytes, width, height) {
				converts++;
				// The first window is Q + INITIAL_MARGIN; later ones add margin to that origin.
				const ox = 54 - 32 * Math.pow(2, converts - 1);
				const oy = 38 - 32 * Math.pow(2, converts - 1);
				firstOrigin ??= [ox, oy];
				const canvas = createCanvas(width, height);
				const ctx = canvas.getContext('2d')!;
				ctx.fillStyle = 'rgba(1,2,3,1)';
				// A fixed document-coordinate pixel: identical V and overlap in every window.
				ctx.fillRect(60 - ox, 50 - oy, 2, 2);
				return new Uint8Array(canvas.toBuffer());
			},
			async pixels() { return nodePixels(); },
		};
		await createRenderer(callbackFor(engine)).render(layer);
		assert.equal(converts, 2, 'a margin-dependent extent must be confirmed by an expanded second conversion');
	});

	it('keeps the primary error and attaches clean-up diagnostics when both fail', async () => {
		const host: CliHost = {
			async tempDir() { return 'fake'; },
			async cleanup() { throw new Error('cleanup boom'); },
			async run() {
				const e: any = new Error('cli failed');
				e.code = 7; e.stderr = Buffer.from('bad');
				throw new (require('../render').RenderError)('CLI_FAILED', 'PhotoCraft CLI failed during convert:1', e,
					{ step: 'convert:1', exitCode: 7 });
			},
			async write() { /* ok */ },
			async read() { return new Uint8Array([1]); },
			join: (dir, name) => `${dir}/${name}`,
			maxQueryBytes: 1024,
		};
		await assert.rejects(createCliRenderer(host).render({ width: 1, height: 1 }), (e: any) => {
			assert.equal(e.code, 'CLI_FAILED');
			assert.equal(e.diagnostics?.step, 'convert:1');
			assert.equal(e.diagnostics?.exitCode, 7);
			assert.match(String(e.diagnostics?.cleanupError), /cleanup boom/);
			return true;
		});
	});

	it('classifies an object with an invalid document size as INVALID_TARGET', async () => {
		await assert.rejects(createRenderer(async () => new Uint8Array([1])).render({ name: 'x', width: 20 } as any),
			{ code: 'INVALID_TARGET' });
	});
});

describe('PhotoCraft real CLI regressions', () => {
	const CLI = process.env.PHOTOCRAFT_CLI;
	const withCli = CLI ? it : it.skip;
	let r: ReturnType<typeof createPhotoCraftRenderer>;
	beforeEach(() => { r = createPhotoCraftRenderer({ executablePath: CLI }); });

	withCli(`strict 'layer' with negative coordinates returns the full 40x20 window`, async () => {
		const psd = offCanvasLayer();
		const png = await r.render(psd.children![0], { bounds: 'layer' });
		const out = decode(png);
		assert.deepEqual([out.width, out.height], [40, 20]);
		assert.deepEqual([...out.data.slice(0, 4)], [1, 2, 3, 255]);
		assert.deepEqual([...out.data.slice((19 * 40 + 39) * 4, (19 * 40 + 39) * 4 + 4)], [1, 2, 3, 255]);
	});
});
