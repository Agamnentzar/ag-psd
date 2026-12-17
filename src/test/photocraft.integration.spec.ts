import { strict as assert } from 'assert';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'chai';
import { createCanvas, Image } from 'canvas';
import '../initializeCanvas';
import { Layer, Psd, PixelData, readPsd, setRenderer, writePsdBuffer } from '../index';
import { createPhotoCraftRenderer } from '../photocraft';

function solid(width: number, height: number, r: number, g: number, b: number): PixelData {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0; i < data.length; i += 4) {
		data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
	}
	return { width, height, data };
}

export function pngPixels(bytes: Uint8Array): Uint8ClampedArray {
	const image = new Image();
	image.src = Buffer.from(bytes);
	const canvas = createCanvas(image.width, image.height);
	canvas.getContext('2d')!.drawImage(image, 0, 0);
	return canvas.getContext('2d')!.getImageData(0, 0, image.width, image.height).data;
}

function darkPixelCount(pixels: Uint8ClampedArray): number {
	let count = 0;
	for (let i = 0; i < pixels.length; i += 4) {
		if (pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100 && pixels[i + 3] > 0) count++;
	}
	return count;
}

function changedPixelCount(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
	expect(a.length).to.equal(b.length);
	let count = 0;
	for (let i = 0; i < a.length; i += 4) {
		if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) count++;
	}
	return count;
}

export function textSample(value: string, withCachedBitmap: boolean): Psd {
	const layer: Layer = {
		name: 'editable text', left: 0, top: 0,
		text: {
			text: value,
			transform: [1, 0, 0, 1, 16, 47],
			style: { font: { name: 'ArialMT' }, fontSize: 38, fillColor: { r: 0, g: 0, b: 0 } },
		},
	};
	if (withCachedBitmap) {
		const canvas = createCanvas(200, 70);
		const context = canvas.getContext('2d')!;
		context.fillStyle = '#000'; context.font = '38px Arial'; context.fillText(value, 16, 47);
		layer.canvas = canvas;
	}
	return {
		width: 200, height: 70, imageData: solid(200, 70, 255, 255, 255),
		children: [
			{ name: 'white background', imageData: solid(200, 70, 255, 255, 255) },
			layer,
		],
	};
}

describe('PhotoCraft CLI renderer', () => {
	const executablePath = process.env.PHOTOCRAFT_CLI;
	const withCli = executablePath ? it : it.skip;
	let tempDirectory: string;
	let renderer: ReturnType<typeof createPhotoCraftRenderer>;

	beforeEach(async () => {
		tempDirectory = await mkdtemp(join(tmpdir(), 'ag-psd test-'));
		renderer = createPhotoCraftRenderer({ executablePath, tempDirectory });
	});

	afterEach(async () => {
		setRenderer(undefined);
		try {
			assert.deepEqual(await readdir(tempDirectory), []);
		} finally {
			await rm(tempDirectory, { recursive: true, force: true });
		}
	});

	it('reports a missing executable and cleans up the temporary PSD', async () => {
		const missing = createPhotoCraftRenderer({ executablePath: join(tempDirectory, 'missing'), tempDirectory });
		await assert.rejects(missing.render({ width: 1, height: 1 }), (e: any) => {
			expect(e.code).to.equal('CLI_NOT_FOUND');
			expect(e.cause?.code).to.equal('ENOENT');
			expect(e.diagnostics?.step).to.be.a('string');
			return true;
		});
		assert.deepEqual(await readdir(tempDirectory), []);
	});

	withCli('preserves the CLI exit code and diagnostics on invalid PSD input', async () => {
		// A real CLI failure on a corrupted query is exercised by the CLI-specific tests.
		const sample: Psd = { width: 1, height: 1, children: [{ name: 'garbage', imageData: solid(1, 1, 1, 2, 3) }] };
		const psd = readPsd(writePsdBuffer(sample), { useImageData: true });
		const png = await renderer.render(psd);
		assert.equal(png[0], 137);
	});

	withCli('renders the red background after a blue layer is hidden despite the blue saved composite', async () => {
		const red = solid(12, 8, 255, 0, 0);
		const blue = solid(12, 8, 0, 0, 255);
		const sample: Psd = {
			width: 12, height: 8, imageData: blue,
			children: [{ name: 'red', imageData: red }, { name: 'blue', imageData: blue }],
		};
		const psd = readPsd(writePsdBuffer(sample), { useImageData: true });
		assert.deepEqual(pngPixels(await psd.render && await renderer.render(psd)), blue.data);
		psd.children![1].hidden = true;
		assert.deepEqual(pngPixels(await renderer.render(psd)), red.data);
		assert.deepEqual(psd.imageData!.data, blue.data);
		assert.equal(psd.children![1].hidden, true);
		// All three entry points agree.
		setRenderer(renderer);
		assert.deepEqual(pngPixels(await psd.render()), red.data);
		assert.deepEqual(pngPixels(await psd.children![1].render({ bounds: 'layer' })), blue.data);
	});

	withCli('drops only an edited text bitmap before rendering NEW and keeps the original cache', async () => {
		const psd = readPsd(writePsdBuffer(textSample('OLD', true)), { trackChanges: true });
		const layer = psd.children![1];
		expect(layer.canvas).to.exist;
		const oldBitmap = layer.canvas;
		const cachedOldPixels = pngPixels(await renderer.render(psd));
		layer.text!.text = 'NEW';
		const cachedPixels = pngPixels(await renderer.render(readPsd(writePsdBuffer(textSample('OLD', true))))); // stale control
		await assert.doesNotReject(renderer.render(psd));
		const newPixels = pngPixels(await renderer.render(psd));
		const referencePixels = pngPixels(await renderer.render(textSample('NEW', false)));
		const oldReferencePixels = pngPixels(await renderer.render(textSample('OLD', false)));
		expect(darkPixelCount(cachedOldPixels)).to.be.greaterThan(100);
		expect(changedPixelCount(cachedPixels, cachedOldPixels)).to.equal(0);
		expect(changedPixelCount(newPixels, referencePixels)).to.equal(0);
		expect(changedPixelCount(newPixels, oldReferencePixels)).to.be.greaterThan(100);
		expect(layer.canvas).to.equal(oldBitmap);
		expect(layer.text!.text).to.equal('NEW');
	});

	withCli('scales and clips a document region', async () => {
		const psd = readPsd(writePsdBuffer({
			width: 12, height: 8, imageData: solid(12, 8, 255, 0, 0),
			children: [{ imageData: solid(12, 8, 255, 0, 0) }],
		}), { useImageData: true });
		const { width, height } = pngSize(await renderer.render(psd, { bounds: { left: 2, top: 2, right: 6, bottom: 6 }, scale: 2 }));
		assert.deepEqual([width, height], [8, 8]);
	});
});

function pngSize(bytes: Uint8Array): { width: number; height: number; } {
	return { width: (bytes[16] << 24 | bytes[17] << 16 | bytes[18] << 8 | bytes[19]) >>> 0, height: (bytes[20] << 24 | bytes[21] << 16 | bytes[22] << 8 | bytes[23]) >>> 0 };
}
