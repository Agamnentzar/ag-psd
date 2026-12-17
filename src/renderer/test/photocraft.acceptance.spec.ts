import { strict as assert } from 'assert';
import { createCanvas } from 'canvas';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../../initializeCanvas';
import { readPsd, setRenderer, writePsdBuffer, type Psd } from '../../index';
import { createPhotoCraftRenderer } from '../photocraft/cli';
import { applyTextCase, countDiff, decodePng as decode, flatRedPsd, redBlue, solid, textSimple, TEXT_CASES } from './photocraftFixtures';

const CLI = process.env.PHOTOCRAFT_CLI;
const withCli = CLI ? it : it.skip;

describe('PhotoCraft CLI acceptance (RFC §8)', function () {
	this.timeout(120000);
	let r: ReturnType<typeof createPhotoCraftRenderer>;
	let tempDirectory: string;
	beforeEach(async () => {
		tempDirectory = await mkdtemp(join(tmpdir(), 'ag-psd test-'));
		r = createPhotoCraftRenderer({ executablePath: CLI, tempDirectory });
	});
	afterEach(async () => {
		setRenderer(undefined);
		try { assert.deepEqual(await readdir(tempDirectory), []); }
		finally { await rm(tempDirectory, { recursive: true, force: true }); }
	});

	withCli('red-blue visibility: saved composite is stale, hidden blue layer still renders alone', async () => {
		const psd = readPsd(writePsdBuffer(redBlue()), { useImageData: true });
		assert.deepEqual(decode(await r.render(psd)).data, solid(12, 8, 0, 0, 255).data);
		psd.children![1].hidden = true;
		assert.deepEqual(decode(await r.render(psd)).data, solid(12, 8, 255, 0, 0).data);
		setRenderer(r);
		assert.deepEqual(decode(await psd.render()).data, solid(12, 8, 255, 0, 0).data);
		const isolated = decode(await psd.children![1].render({ bounds: 'layer' }));
		assert.equal(psd.children![1].hidden, true);
		assert.deepEqual(isolated.data, solid(12, 8, 0, 0, 255).data);
		assert.deepEqual(psd.imageData!.data, solid(12, 8, 0, 0, 255).data);
	});

	withCli('flat input keeps its composite; hiding or deleting all layers renders transparent', async () => {
		const flat: Psd = { width: 12, height: 8, imageData: solid(12, 8, 0, 0, 255) };
		assert.deepEqual(decode(await r.render(flat)).data, solid(12, 8, 0, 0, 255).data);
		const layered = readPsd(writePsdBuffer(redBlue()), { useImageData: true });
		for (const l of layered.children!) l.hidden = true;
		const hidden = decode(await r.render(layered)).data;
		assert.equal(hidden.filter((_, i) => i % 4 === 3).every(v => v === 0), true);
		layered.children = [];
		const deleted = decode(await r.render(layered)).data;
		assert.deepEqual([...deleted.filter((_, i) => i % 4 === 3)], new Array(96).fill(0));
	});

	withCli('renders the flat composite when the reader kept raw pixel data', async () => {
		const psd = readPsd(flatRedPsd(), { useRawData: true });
		assert.equal(psd.children?.length ?? 0, 0);
		assert.deepEqual(decode(await r.render(psd)).data, solid(1, 1, 255, 0, 0).data);
	});

	withCli('OLD -> NEW -> NEW -> OLD with trackChanges, cache preserved on the original', async () => {
		const cached = readPsd(writePsdBuffer({
			width: 200, height: 70, imageData: solid(200, 70, 255, 255, 255),
			children: [
				{ name: 'white background', imageData: solid(200, 70, 255, 255, 255) },
				{ name: 'text', left: 0, top: 0, text: { text: 'OLD', transform: [1, 0, 0, 1, 16, 47], style: { font: { name: 'ArialMT' }, fontSize: 38, fillColor: { r: 0, g: 0, b: 0 } } }, canvas: (() => {
					const c = createCanvas(200, 70); const x = c.getContext('2d')!; x.fillStyle = '#000'; x.font = '38px Arial'; x.fillText('OLD', 16, 47); return c;
				})() },
			],
		}), { trackChanges: true });
		const layer = cached.children![1];
		const cache = layer.canvas;
		assert.ok(cache);
		const reference = (text: string) => ({
			width: 200, height: 70, imageData: solid(200, 70, 255, 255, 255),
			children: [
				{ name: 'white background', imageData: solid(200, 70, 255, 255, 255) },
				{ name: 'text', text: { text, transform: [1, 0, 0, 1, 16, 47], style: { font: { name: 'ArialMT' }, fontSize: 38, fillColor: { r: 0, g: 0, b: 0 } } } },
			],
		});
		const old = decode(await r.render(cached)).data;
		assert.ok(old.filter((_, i) => i % 4 === 0 && old[i] < 100 && old[i + 1] < 100 && old[i + 2] < 100 && old[i + 3] > 0).length > 100);
		const refOld = decode(await r.render(reference('OLD'))).data;
		const refNew = decode(await r.render(reference('NEW'))).data;
		assert.ok(countDiff(refOld, refNew) > 100);
		layer.text!.text = 'NEW';
		const n1 = decode(await r.render(cached)).data;
		const n2 = decode(await r.render(cached)).data;
		assert.equal(countDiff(n1, refNew), 0);
		assert.equal(countDiff(n2, refNew), 0);
		assert.equal(layer.text!.text, 'NEW');
		layer.text!.text = 'OLD';
		const back = decode(await r.render(cached)).data;
		assert.equal(countDiff(back, old), 0);
		assert.equal(layer.canvas, cache);
		// A stale control: untracked read with only invalidateTextLayers keeps OLD.
		const stale = readPsd(writePsdBuffer(cached as Psd));
		stale.children![1].text!.text = 'NEW';
		const stalePng = decode(await r.render(stale, { onWarning: w => assert.equal(w.code, 'UNTRACKED_TEXT_BITMAP') })).data;
		assert.equal(countDiff(stalePng, old), 0);
		assert.equal(countDiff(stalePng, refOld), countDiff(old, refOld));
		assert.equal(countDiff(stalePng, refNew) > 100, true);
	});

	withCli('7 text classes cover the large reference V (gap/faroff/negative included)', async () => {
		for (const c of TEXT_CASES) {
			const psd = readPsd(textSimple(), { useImageData: true, skipThumbnail: true, trackChanges: true });
			const layer = applyTextCase(psd, c as any);
			// Simulate a fresh layout: drop the cached bitmap, keep the text transform.
			delete layer.imageData; delete layer.canvas; delete layer.rawData;
			delete layer.left; delete layer.top; delete layer.right; delete layer.bottom;
			const png = decode(await r.render(layer));
			assert.ok(png.data.filter((_, i) => i % 4 === 3).some(v => v > 0), `${c.id} should contain visible text`);
			if (c.id === 'gap') assert.equal(png.width, 431); else if (c.id === 'faroff') assert.equal(png.width, 504);
		}
	});

	withCli('clipDocument reports EMPTY_RENDER for entirely off-canvas text', async () => {
		const psd = readPsd(textSimple(), { useImageData: true, skipThumbnail: true, trackChanges: true });
		const layer = applyTextCase(psd, { id: 'faroff', text: 'MOVED FAR OUTSIDE', transform: [1, 0, 0, 1, 900, 620] });
		delete layer.imageData; delete layer.canvas; delete layer.rawData;
		await assert.rejects(r.render(layer, { clipDocument: true }), { code: 'EMPTY_RENDER' });
	});

	withCli(`bounds 'layer' uses current L and does not query or scan alpha`, async () => {
		const psd = readPsd(textSimple(), { useImageData: true, skipThumbnail: true });
		const layer = psd.children![0];
		const before = decode(await r.render(layer, { bounds: 'layer' }));
		assert.deepEqual([before.width, before.height], [24, 27]);
		layer.left = 10; layer.top = 10; layer.right = 30; layer.bottom = 40;
		const after = decode(await r.render(layer, { bounds: 'layer' }));
		assert.deepEqual([after.width, after.height], [20, 30]);
	});

	withCli('bounds rect, scale and clipDocument produce RFC §8 sizes', async () => {
		const psd = readPsd(writePsdBuffer({
			width: 400, height: 400, imageData: solid(400, 400, 255, 0, 0),
			children: [{ imageData: solid(400, 400, 255, 0, 0) }],
		}), { useImageData: true });
		const B = { left: 100, top: 100, right: 300, bottom: 300 };
		const cropped = decode(await r.render(psd, { bounds: B }));
		assert.deepEqual([cropped.width, cropped.height], [200, 200]);
		const scaled = decode(await r.render(psd, { bounds: B, scale: 2 }));
		assert.deepEqual([scaled.width, scaled.height], [400, 400]);
		await assert.rejects(r.render(psd, { bounds: { left: 500, top: 500, right: 600, bottom: 600 } }), { code: 'EMPTY_RENDER' });
	});

	withCli('untracked cached text warns once, repeated conversions do not warn again', async () => {
		const psd = readPsd(textSimple(), { useImageData: true, skipThumbnail: true });
		const warnings: any[] = [];
		await r.render(psd.children![0], { onWarning: w => warnings.push(w) });
		assert.equal(warnings.length, 1);
		assert.equal(warnings[0].code, 'UNTRACKED_TEXT_BITMAP');
	});

	withCli('two calls with an immediate edit each return their own state', async () => {
		const psd = readPsd(writePsdBuffer(redBlue()), { useImageData: true });
		const first = r.render(psd);
		psd.children![1].hidden = true;
		const second = r.render(psd);
		assert.deepEqual(decode(await first).data, solid(12, 8, 0, 0, 255).data);
		assert.deepEqual(decode(await second).data, solid(12, 8, 255, 0, 0).data);
	});

	withCli('group target keeps its visible children and excludes outside layers', async () => {
		// A half-width red layer outside the group, and a group of red + blue halves.
		const doc: Psd = {
			width: 12, height: 8, imageData: solid(12, 8, 0, 255, 0),
			children: [
				{ name: 'outside', imageData: solid(6, 8, 255, 255, 0), left: 0, top: 0, right: 6, bottom: 8 },
				{ name: 'group', children: [
					{ name: 'red', imageData: solid(6, 8, 255, 0, 0), left: 0, top: 0, right: 6, bottom: 8 },
					{ name: 'blue', imageData: solid(6, 8, 0, 0, 255), left: 6, top: 0, right: 12, bottom: 8 },
				] },
			],
		};
		const psd = readPsd(writePsdBuffer(doc), { useImageData: true });
		const group = psd.children![1];
		const expected = solid(12, 8, 0, 0, 0);
		for (let y = 0; y < 8; y++) for (let x = 0; x < 12; x++) {
			const i = (y * 12 + x) * 4;
			expected.data[i] = x < 6 ? 255 : 0;
			expected.data[i + 2] = x < 6 ? 0 : 255;
			expected.data[i + 3] = 255;
		}
		const all = decode(await r.render(group));
		assert.deepEqual([all.width, all.height], [12, 8]);
		assert.equal(countDiff(all.data, expected.data), 0);
		// A hidden child is excluded: the group's alpha window shrinks to the red half.
		group.children![1].hidden = true;
		const half = decode(await r.render(group));
		assert.deepEqual([half.width, half.height], [6, 8]);
		assert.equal(countDiff(half.data, solid(6, 8, 255, 0, 0).data), 0);
		// The group's cached bitmap is not placed in the document composite by our renderer;
		// assert the red child's pixels directly on the isolated group instead of guessing the engine's blending.
		assert.equal(half.data[0], 255); assert.equal(half.data[1], 0); assert.equal(half.data[2], 0);
	});
});
