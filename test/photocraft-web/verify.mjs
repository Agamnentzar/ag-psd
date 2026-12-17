import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import canvas from 'canvas';
import '../../initialize-canvas.js';
import ag from '../../index.js';

const require = createRequire(import.meta.url);
const { createPhotoCraftRenderer } = require('../../photocraft-wasm');
// The public API takes parsed targets. Exercise malformed serialized PSDs at
// the adapter's private boundary too, without bypassing the production patcher.
const { createWasmRuntime } = require('../../dist/photocraft/wasmRuntime');

const paths = process.argv.slice(2);
if (paths.length < 2) throw new Error('Pass two or more distinct PhotoCraft Web or Lite WASM paths.');
const root = process.env.PHOTOCRAFT_VERIFY_DIR || fileURLToPath(new URL('../../results/wasm-binary-patch/', import.meta.url));
const samples = join(root, 'samples');
const output = join(root, 'final');
const hash = data => createHash('sha256').update(data).digest('hex');
const encode = doc => ag.writePsdUint8Array(doc, { invalidateTextLayers: true });
const read = bytes => ag.readPsd(bytes, { useImageData: true, skipThumbnail: true, trackChanges: true });
const solid = (width, height, rgba) => {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
	return { width, height, data };
};
const red = solid(12, 8, [255, 0, 0, 255]);
const green = solid(12, 8, [0, 255, 0, 255]);
const blue = solid(12, 8, [0, 0, 255, 255]);
const doc = {
	width: 12, height: 8, imageData: green,
	children: [{ name: 'red', imageData: red }, { name: 'blue', imageData: blue }],
};
const fixtures = { blue: encode(doc) };
doc.children[1].hidden = true;
fixtures.red = encode(doc);
// The two PSDs carry the same deliberately wrong composite.
for (const bytes of Object.values(fixtures)) assert.deepEqual(read(bytes).imageData.data, green.data);

const text = read(await readFile(new URL('../text-simple.psd', import.meta.url)));
delete text.imageData;
delete text.children[0].imageData;
for (const value of ['OLD', 'NEW']) {
	text.children[0].text.text = value;
	fixtures[value] = encode(text);
}
await mkdir(samples, { recursive: true });
for (const [name, bytes] of Object.entries(fixtures)) await writeFile(join(samples, name + '.psd'), bytes);

async function decode(png) {
	const image = await canvas.loadImage(Buffer.from(png));
	const ctx = canvas.createCanvas(image.width, image.height).getContext('2d');
	ctx.drawImage(image, 0, 0);
	return ctx.getImageData(0, 0, image.width, image.height);
}

const emptyModule = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
await assert.rejects(createPhotoCraftRenderer({ wasm: emptyModule }), { code: 'WASM_INIT_FAILED' });
const reports = [];
for (const path of paths) {
	const wasm = await readFile(path);
	const sha256 = hash(wasm);
	assert.ok(!reports.some(r => r.sha256 === sha256), 'Duplicate binary');
	const dir = join(output, sha256.slice(0, 12));
	await mkdir(dir, { recursive: true });
	const start = performance.now();
	const renderer = await createPhotoCraftRenderer({ wasm });
	const report = { file: basename(path), sha256, initMs: performance.now() - start, outputs: {} };
	// One red RGB pixel, no layer records. The only source of pixels is the raw composite.
	const flat = Buffer.from('38425053000100000000000000030000000100000001000800030000000000000000000000000000ff0000', 'hex');
	const raw = ag.readPsd(flat, { useRawData: true });
	assert.deepEqual([...(await decode(await renderer.render(raw))).data], [255, 0, 0, 255]);
	const rgba = {};
	for (const [name, bytes] of Object.entries(fixtures)) {
		const before = hash(bytes);
		const psd = read(bytes);
		const png = await renderer.render(psd);
		assert.equal(hash(bytes), before, 'input PSD changed');
		const { width, height, data } = await decode(png);
		const expected = name === 'blue' ? blue : name === 'red' ? red : text;
		assert.deepEqual([width, height], [expected.width, expected.height]);
		if (expected.data) assert.deepEqual(data, expected.data);
		const visible = data.filter((v, i) => i % 4 === 3 && v > 0).length;
		assert.ok(visible > 0, name + ' is blank');
		rgba[name] = data;
		await writeFile(join(dir, name + '.png'), png);
		report.outputs[name] = { width, height, visible, pngBytes: png.length, rgbaSha256: hash(data) };
	}
	const before = new Uint32Array(rgba.OLD.buffer);
	const after = new Uint32Array(rgba.NEW.buffer);
	report.changedTextPixels = before.filter((v, i) => v !== after[i]).length;
	assert.ok(report.changedTextPixels > 0);
	// Immediate edits after a call must not affect the queued result.
	const layers = read(fixtures.blue);
	const first = renderer.render(layers);
	layers.children[1].hidden = true;
	const second = renderer.render(layers);
	assert.deepEqual((await decode(await first)).data, blue.data);
	assert.deepEqual((await decode(await second)).data, red.data);
	assert.deepEqual(layers.imageData.data, green.data);
	const tracked = read(await readFile(new URL('../text-simple.psd', import.meta.url)));
	const layer = tracked.children[0];
	const cache = hash(layer.imageData.data);
	for (const value of ['OLD', 'NEW']) {
		layer.text.text = value;
		assert.deepEqual((await decode(await renderer.render(tracked))).data, rgba[value], 'stale text cache');
		assert.equal(hash(layer.imageData.data), cache);
	}
	const clipped = read(fixtures.blue).children[1];
	const pending = renderer.render(clipped, { bounds: 'layer' });
	clipped.right += 12;
	assert.deepEqual((await decode(await pending)).data, blue.data);
	const textLayer = await decode(await renderer.render(layer));
	assert.ok(textLayer.width && textLayer.height);
	report.textLayer = { width: textLayer.width, height: textLayer.height, digest: hash(textLayer.data) };

	// Check bounded views and caller mutation immediately after initialization
	// starts. Probe a real import stub and count native compilations.
	const padded = new Uint8Array(wasm.length + 8);
	padded.set(wasm, 4);
	const { compile, instantiate } = WebAssembly;
	let compiles = 0, instances = 0, runtime, lite;
	try {
		WebAssembly.compile = (...args) => { compiles++; return compile(...args); };
		WebAssembly.instantiate = (module, host) => {
			instances++;
			lite = WebAssembly.Module.exports(module).some(x => x.name === 'engine_render_png');
			if (!lite) {
				const { module: namespace, name } = WebAssembly.Module.imports(module)[0];
				assert.throws(() => host[namespace][name](), /Unavailable PhotoCraft web import/);
			}
			return instantiate(module, host);
		};
		const ready = createWasmRuntime(padded.subarray(4, -4), []);
		padded.fill(0);
		runtime = await ready;
		await assert.rejects(runtime.convert(Uint8Array.of(1, 2)), { code: 'WASM_EXECUTION_FAILED' });
		await assert.rejects(runtime.convert(fixtures.blue.subarray(0, 26)), { code: 'WASM_EXECUTION_FAILED' });
		assert.deepEqual((await decode(await runtime.convert(fixtures.blue))).data, blue.data);
		assert.equal(compiles, 1);
		assert.equal(instances, 3);
		report.recovery = { compiles, instances, lite, unavailableImportRejected: lite ? undefined : true };
	} finally {
		WebAssembly.compile = compile;
		WebAssembly.instantiate = instantiate;
	}
	report.query = {};
	for (const value of ['OLD', 'NEW']) {
		report.query[value] = await runtime.query(fixtures[value]);
	}
	assert.notDeepEqual(report.query.OLD, report.query.NEW);
	const shifted = read(fixtures.NEW);
	delete shifted.children[0].imageData;
	const transform = shifted.children[0].text.transform;
	transform[4] -= 300;
	transform[5] -= 300;
	report.query.outside = await runtime.query(encode(shifted));
	assert.deepEqual(report.query.outside, report.query.NEW.map(n => n - 300));
	shifted.children[0].text.text = ' ';
	await assert.rejects(runtime.query(encode(shifted)), { code: 'EMPTY_RENDER' });
	if (reports.length) {
		assert.deepEqual(report.textLayer, reports[0].textLayer, 'isolated text across builds');
		assert.deepEqual(report.query, reports[0].query, 'text bounds across builds');
	}
	assert.equal(hash(wasm), sha256, 'input WASM changed');
	reports.push(report);
	console.log(sha256.slice(0, 12), 'passed', report.changedTextPixels, 'changed text pixels');
}
const samePixels = Object.keys(fixtures).every(key =>
	reports.every(r => r.outputs[key].rgbaSha256 === reports[0].outputs[key].rgbaSha256));
await writeFile(join(output, 'verification.json'), JSON.stringify({ samePixels, reports }, null, 2) + '\n');
console.log('Same decoded pixels across all builds:', samePixels);
assert.ok(samePixels, 'decoded pixels differ across builds');
