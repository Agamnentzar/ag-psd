import { strict as assert } from 'assert';
import { createCanvas } from 'canvas';
import '../initializeCanvas';
import { Psd, createRenderer, readPsd, setRenderer, writePsdUint8Array } from '../index';
import { createCliRenderer, type CliHost } from '../photocraft/cli';
import { createPhotoCraftRenderer } from '../photocraft';
import { createPhotoCraftCallback, type PhotoCraftEngine } from '../photocraft/engine';
import { buildFixedInput, serializeTemporary } from '../photocraft/isolation';
import type { RenderRequest } from '../render';
import { nodePixels } from '../photocraft/nodePixels';
import { decodePng as decode, flatRedPsd, solid, textSimple } from './photocraftFixtures';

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
						tmp.getContext('2d')!.putImageData(layer.imageData, 0, 0);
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

function offCanvasLayer(): Psd {
	return readPsd(writePsdUint8Array({
		width: 100, height: 100, imageData: solid(100, 100, 0, 0, 0, 0),
		children: [{ name: 'off', left: -20, top: -10, right: 20, bottom: 10, imageData: solid(40, 20, 1, 2, 3) }],
	}), { useImageData: true });
}

describe('PhotoCraft shared engine regressions (simulated engines)', () => {
	afterEach(() => setRenderer(undefined));

	it('keeps raw composite pixels when rendering a flat PSD', () => {
		const psd = readPsd(flatRedPsd(), { useRawData: true });
		const request: RenderRequest = { psd, path: '(document)', options: { bounds: undefined, scale: 1, format: 'png', clipDocument: false }, changes: { changedTextLayers: [], untrackedTextLayers: [] } };
		const input = buildFixedInput(request);
		const restored = readPsd(serializeTemporary(input, [0, 0, 1, 1]), { useImageData: true });
		assert.deepEqual([...restored.imageData!.data], [255, 0, 0, 255]);
	});

	it('preserves raw mask pixels when an edited text bitmap is discarded', async () => {
		const mask = solid(2, 1, 255, 255, 255);
		mask.data.fill(0, 0, 3);
		const bytes = writePsdUint8Array({ width: 2, height: 1, children: [{
			text: { text: 'A' }, imageData: solid(2, 1, 30, 30, 30),
			mask: { left: 0, top: 0, right: 2, bottom: 1, imageData: mask },
		}] });
		const psd = readPsd(bytes, { useRawData: true, trackChanges: true });
		psd.children![0].text!.text = 'B';
		const engine = pixelEngine({ converts: [], pixels: 0 });
		const renderer = createRenderer(createPhotoCraftCallback({
			...engine,
			async convert(...args) {
				const layer = readPsd(args[0], { useImageData: true }).children![0];
				assert.deepEqual(layer.mask?.imageData?.data, mask.data);
				return engine.convert(...args);
			},
		}));
		await renderer.render(psd);
	});

	it('keeps the call-time layer and document bounds across an await', async () => {
		const psd = offCanvasLayer();
		const layer = psd.children![0];
		let release!: () => void;
		const gate = new Promise<void>(resolve => { release = resolve; });
		const engine = pixelEngine({ converts: [], pixels: 0 });
		const delayed: PhotoCraftEngine = { ...engine, async convert(...args) { await gate; return engine.convert(...args); } };
		const renderer = createRenderer(createPhotoCraftCallback(delayed));
		const pending = renderer.render(layer, { bounds: 'layer', clipDocument: true });
		psd.width = 5;
		layer.right = 100;
		release();
		const result = decode(await pending);
		assert.deepEqual([result.width, result.height], [20, 10]);
	});

	it('does not copy sibling or composite pixels for a layer render', () => {
		const copied: string[] = [];
		class CopyProbe extends Uint8ClampedArray {
			label = '';
			slice(start?: number, end?: number) { copied.push(this.label); return super.slice(start, end); }
		}
		const data = (label: string) => { const bytes = new CopyProbe(4); bytes.label = label; return { width: 1, height: 1, data: bytes }; };
		const layer = { imageData: data('target') };
		const psd: Psd = { width: 1, height: 1, imageData: data('composite'),
			imageResources: { thumbnail: { width: 1, height: 1, data: data('thumbnail').data } } as any,
			children: [layer, { imageData: data('sibling') }] };
		const request: RenderRequest = { psd, layer, path: 'target', options: { bounds: undefined, scale: 1, format: 'png', clipDocument: false }, changes: { changedTextLayers: [], untrackedTextLayers: [] } };
		const input = buildFixedInput(request);
		assert.deepEqual(copied, ['target']);
		assert.equal(input.doc.children!.length, 1);
	});

	it(`strict 'layer' keeps the whole current L even with negative/outside coordinates (RFC §4)`, async () => {
		const psd = offCanvasLayer();
		const log = { converts: [] as { width: number; height: number; step: string; }[], pixels: 0 };
		const renderer = createRenderer(createPhotoCraftCallback(pixelEngine(log)));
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
		const renderer = createRenderer(createPhotoCraftCallback(engine));
		// clipDocument has no effect on document targets (RFC §4), so no re-encode is needed.
		assert.equal((await renderer.render(psd))[0], 137);
		assert.equal((await renderer.render(psd, { clipDocument: true }))[0], 137);
		await assert.rejects(renderer.render(psd, { scale: 2 }), /canvas must not be needed/);
	});

	it('re-checks an extent-dependent render with a second conversion before accepting it (RFC §5.3.3)', async () => {
		const psd = readPsd(textSimple(), { useImageData: true, skipThumbnail: true, trackChanges: true });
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
		await createRenderer(createPhotoCraftCallback(engine)).render(layer);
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
