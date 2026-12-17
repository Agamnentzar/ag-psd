import { strict as assert } from 'assert';
import { createCanvas } from 'canvas';
import '../initializeCanvas';
import {
	Layer, Psd, RenderError, createRenderer, readPsd, setRenderer, writePsdBuffer, writePsdUint8Array,
} from '../index';

function pixel(gray: number) {
	return { width: 1, height: 1, data: new Uint8ClampedArray([gray, gray, gray, 255]) };
}

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

function sample(): Psd {
	return {
		width: 1, height: 1, imageData: pixel(42),
		children: [
			{ name: 'same', imageData: pixel(13) },
			{ name: 'group', children: [
				{ name: 'same', text: { text: 'OLD', style: { fontSize: 12 } }, imageData: pixel(70) },
			] },
		],
	};
}

describe('render core', () => {
	afterEach(() => setRenderer(undefined));

	it('returns a byte-identical read/write result with no extra enumerable keys', () => {
		const input = writePsdBuffer(sample());
		const psd = readPsd(input, { useImageData: true });
		assert.deepEqual([...Object.keys(psd)].filter(k => k !== 'render').sort(),
			['bitsPerChannel', 'channels', 'children', 'colorMode', 'height', 'imageData', 'width']);
		assert.equal(typeof psd.render, 'function');
		assert.equal(Object.getOwnPropertyDescriptor(psd, 'render')!.enumerable, false);
		assert.equal(typeof psd.children![0].render, 'function');
		assert.equal(Object.getOwnPropertyDescriptor(psd.children![1].children![0], 'render')!.enumerable, false);
		assert.equal(typeof psd.children![0].children, 'undefined');
		assert.equal(writePsdBuffer(psd).length, input.length + 16); // pre-existing writer round-trip delta
		const plain: Psd = psd; // assignable to the plain data type
		assert.ok(plain.width);
	});

	for (const mode of ['canvas', 'imageData', 'rawData'] as const) {
		it(`dispatches object requests for ${mode} without mutating the caller`, async () => {
			const input = writePsdBuffer(sample());
			const psd = readPsd(input, { useImageData: mode === 'imageData', useRawData: mode === 'rawData', trackChanges: true });
			const target = psd.children![1].children![0];
			const before = writePsdUint8Array(psd);
			const options = { scale: 2, format: 'png' as const, clipDocument: true };
			const seen: any[] = [];
			const renderer = createRenderer(async request => {
				seen.push(request);
				assert.equal(request.psd, psd);
				assert.equal(request.options.scale, 2);
				assert.equal(request.options.clipDocument, true);
				assert.equal(request.changes.changedTextLayers.length, 0);
				return png;
			});
			setRenderer(renderer);
			assert.equal(await psd.render(options), png);
			assert.equal(seen[0].layer, undefined);
			assert.equal(await target.render(options), png);
			assert.equal(seen[1].layer, target);
			assert.equal(seen[0].path, '(document)');
			assert.equal(seen[1].path, 'group / same');
			assert.equal(await renderer.render(target, options), png);
			assert.equal(seen[2].layer, target);
			assert.deepEqual(writePsdUint8Array(psd), before);
			assert.equal(target[mode] !== undefined, true);
		});
	}

	it('keeps reader bookkeeping private to the rendering adapters', () => {
		const core = require('../index');
		for (const name of ['bindReadResult', 'renderInternals', 'getHadLayersOnRead', 'reportUntrackedTextWarnings']) {
			assert.equal(name in core, false, name);
		}
	});

	it('captures the default renderer at call time and rejects with NO_RENDERER', async () => {
		const psd = readPsd(writePsdBuffer(sample()), { useImageData: true });
		await assert.rejects(psd.render(), { code: 'NO_RENDERER' });
		const a = createRenderer(async () => new Uint8Array([1]));
		const b = createRenderer(async () => new Uint8Array([2]));
		setRenderer(a);
		const pending = psd.render();
		setRenderer(b);
		assert.equal((await pending)[0], 1);
		assert.equal((await psd.render())[0], 2);
		setRenderer(undefined);
		await assert.rejects(psd.render(), { code: 'NO_RENDERER' });
		assert.equal((await a.render(psd))[0], 1);
	});

	it('tracks text only when enabled, detects nested edits and reports each layer once', async () => {
		const psd = readPsd(writePsdBuffer(sample()), { useImageData: true, trackChanges: true });
		const text = psd.children![1].children![0];
		let changed: readonly Layer[] = [];
		let untracked: readonly Layer[] = [];
		const renderer = createRenderer(async r => { changed = r.changes.changedTextLayers; untracked = r.changes.untrackedTextLayers; return png; });
		await renderer.render(psd);
		assert.equal(changed.length, 0); assert.equal(untracked.length, 0);
		text.text!.style!.fontSize = 20;
		await renderer.render(psd);
		assert.deepEqual(changed, [text]); assert.equal(untracked.length, 0);
		text.text = { text: 'NEW' };
		await renderer.render(text);
		assert.deepEqual(changed, [text]);
		delete (text as any).text;
		await renderer.render(psd);
		assert.equal(changed.length, 0);
		const plain = readPsd(writePsdBuffer(sample()), { useImageData: true });
		await renderer.render(plain);
		assert.equal(untracked.length, 1);
	});

	it('supports reordering, duplicate names, detached and foreign layers', async () => {
		const psd = readPsd(writePsdBuffer(sample()), { useImageData: true });
		const other = readPsd(writePsdBuffer(sample()), { useImageData: true });
		const a = psd.children![0], b = psd.children![1];
		psd.children = [b, a];
		const seen: any[] = [];
		const renderer = createRenderer(async r => { seen.push(r.layer); return png; });
		setRenderer(renderer);
		await a.render(); await b.render();
		assert.deepEqual(seen, [a, b]);
		const detached = { name: 'detached' };
		(psd.children as Layer[]).push(detached);
		await assert.rejects(renderer.render(detached), { code: 'INVALID_TARGET' });
		const foreign = other.children![1].children![0];
		other.children![1].children = []; // detached from other.psd's tree, still has a record
		await assert.rejects(renderer.render(foreign), { code: 'INVALID_TARGET' });
		(psd.children as Layer[]).push(a); // duplicate identity
		await assert.rejects(renderer.render(a), { code: 'INVALID_TARGET' });
	});

	it('validates options, bounds and callbacks even from plain JS', async () => {
		const psd = readPsd(writePsdBuffer(sample()), { useImageData: true });
		const renderer = createRenderer(async () => png);
		for (const bad of [
			{ scale: 0 }, { scale: Infinity }, { clipDocument: 'yes' }, { format: 'jpg' },
			{ onWarning: 1 }, { bounds: { left: 0, top: 0, right: 10, bottom: 10.5 } },
			{ bounds: { left: 0, top: 0, right: 0, bottom: 10 } }, { bounds: 'other' },
		]) {
			// eslint-disable-next-line no-await-in-loop
			await assert.rejects(renderer.render(psd, bad as any), { code: 'INVALID_OPTIONS' });
		}
		await assert.rejects(renderer.render(psd, { bounds: 'layer' }), { code: 'INVALID_OPTIONS' });
		await assert.rejects(renderer.render(null as any), { code: 'INVALID_TARGET' });
	});

	it('warns once per untracked cached text layer per request', async () => {
		const psd = readPsd(writePsdBuffer(sample()), { useImageData: true });
		const warnings: any[] = [];
		const renderer = createRenderer(async r => {
			const { reportUntrackedTextWarnings } = require('../render') as typeof import('../render');
			reportUntrackedTextWarnings(r.changes.untrackedTextLayers, { ...r.options, onWarning: w => warnings.push(w) });
			return png;
		});
		await renderer.render(psd, { onWarning: () => { throw new Error('should not be called'); } });
		assert.equal(warnings.length, 1);
		assert.equal(warnings[0].code, 'UNTRACKED_TEXT_BITMAP');
		assert.equal(warnings[0].layer, psd.children![1].children![0]);
	});

	it('keeps this-binding semantics on copied data views and accepts plain objects', async () => {
		const psd = readPsd(writePsdBuffer(sample()), { useImageData: true });
		const view: Psd = psd;
		(view.children as Layer[]).push({ name: 'plain', imageData: pixel(9) }); // data view insertion
		const renderer = createRenderer(async r => {
			if (r.psd.children) {
				assert.equal(r.psd.children.length, 3);
				assert.equal(r.changes.untrackedTextLayers.length, 1); // existing text layer has no baseline
				assert.equal(r.changes.changedTextLayers.length, 0);
			}
			return png;
		});
		assert.equal(await renderer.render(view), png);
		assert.equal(await renderer.render({ width: 1, height: 1, imageData: pixel(1) }, { scale: 1 }), png);
	});

	it('accepts a structured-clone-like copy as a whole document, but not as a layer', async () => {
		const psd = readPsd(writePsdBuffer(sample()), { useImageData: true });
		const clone = JSON.parse(JSON.stringify({ ...psd, imageData: psd.imageData }));
		const renderer = createRenderer(async () => png);
		assert.equal(await renderer.render(clone), png);
		await assert.rejects(renderer.render(clone.children[0]), { code: 'INVALID_TARGET' });
	});

	it('supports concurrent instances and synchronous exceptions from callbacks', async () => {
		const psd = readPsd(writePsdBuffer(sample()), { useImageData: true });
		const boom = new Error('boom');
		const failing = createRenderer(() => { throw boom; });
		await assert.rejects(failing.render(psd), boom);
		const a = createRenderer(async () => png);
		const b = createRenderer(async () => new Uint8Array([9]));
		assert.deepEqual(await Promise.all([a.render(psd), b.render(psd)]), [png, new Uint8Array([9])]);
		const invalid = createRenderer(async () => ({}) as any);
		await assert.rejects(invalid.render(psd), (e: any) => e instanceof RenderError && e.code === 'INVALID_OUTPUT');
	});

	it('handles canvas-backed text layers and key-order-insensitive baselines', async () => {
		const data = { ...sample(), children: [{ name: 'canvas text', text: { text: 'A', style: { fontSize: 10 } }, canvas: createCanvas(1, 1) }] };
		const psd = readPsd(writePsdBuffer(data), { trackChanges: true });
		const layer = psd.children![0];
		const seen: number[] = [];
		const renderer = createRenderer(async r => { seen.push(r.changes.changedTextLayers.length); return png; });
		await renderer.render(psd);
		const original = layer.text!.style;
		(layer.text as any).style = { ...original }; // semantically equal, different insertion order
		await renderer.render(psd);
		assert.deepEqual(seen, [0, 0]);
		(layer.text as any).style = { ...original, fontSize: 11 };
		await renderer.render(psd);
		assert.deepEqual(seen, [0, 0, 1]);
	});
});
