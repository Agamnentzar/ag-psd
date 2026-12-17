// Run after npm run build and verify.mjs. See the README for fixture paths.
// Tests only a freshly packed and installed package. Chrome has no network route
// except this script's fixture server, and every request is recorded.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir, rm, mkdtemp } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const evidenceRoot = process.env.PHOTOCRAFT_BROWSER_EVIDENCE_DIR || join(root, 'results/wasm-binary-patch/final');
const chromePath = process.env.CHROME_PATH;
const browserify = join(root, 'node_modules/browserify/bin/cmd.js');
const npmCli = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const source = join(root, 'results/wasm-binary-patch');
const samples = join(process.env.PHOTOCRAFT_VERIFY_DIR || source, 'samples');
const wasmPaths = [process.env.PHOTOCRAFT_WASM_FIRST || join(source, 'photocraft-web_bg.wasm'), process.env.PHOTOCRAFT_WASM_SECOND || join(source, 'runtime/official/photocraft-web.wasm')];
const litePath = process.env.PHOTOCRAFT_WASM_LITE;
if (litePath) wasmPaths.push(litePath);
const wasmUrls = ['/wasm/first', '/wasm/second', ...(litePath ? ['/wasm/lite'] : [])];
const fontPath = process.env.PHOTOCRAFT_FONT || join(root, 'results/wasm-acceptance/site/ArialMT.ttf');
const report = { timestamp: new Date().toISOString(), cases: [], requests: [], blockedRequests: [], pageErrors: [], package: null };
report.wasm = await Promise.all(wasmPaths.map(async path => {
	const bytes = await readFile(path);
	return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}));
await mkdir(evidenceRoot, { recursive: true });
assert.equal(new Set(report.wasm.map(w => w.sha256)).size, wasmPaths.length, 'supply distinct WASM modules');
// This directory was created by mkdtemp for this run alone.
const stage = await mkdtemp(join(tmpdir(), 'ag-psd-chrome-'));
assert.ok(resolve(stage).startsWith(resolve(tmpdir()) + sep), 'stage must be inside temp directory');
async function buildBundle() {
	const { stdout: packed } = await run(process.execPath, [npmCli, 'pack', root, '--json', '--ignore-scripts', '--pack-destination', stage], { cwd: root, maxBuffer: 8 * 1024 * 1024 });
	const meta = JSON.parse(packed)[0];
	const filesInPack = meta.files.map(file => file.path);
	assert.deepEqual(filesInPack.filter(path => /^photocraft(?:-wasm)?\.(?:d\.ts|js)$/.test(path)), []);
	assert.deepEqual(filesInPack.filter(path =>
		/(?:^|\/)test\/|^(?:results|wasm|\.notes|photocraft-wasm)\/|\.(?:wasm|ttf|otf|exe|rs)$|wasmGlue|ag-psd-photocraft/.test(path)), []);
	report.package = { filename: meta.filename, size: meta.size, integrity: meta.integrity };
	await writeFile(join(stage, 'package.json'), '{"private":true,"type":"commonjs"}\n');
	await run(process.execPath, [npmCli, 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', join(stage, meta.filename)], { cwd: stage, maxBuffer: 8 * 1024 * 1024 });
	const bridge = join(stage, 'entry.cjs');
	const installed = createRequire(bridge);
	report.package.entries = ['ag-psd', 'ag-psd/photocraft', 'ag-psd/photocraft-wasm'].map(name => {
		assert.equal(typeof installed(name)[name === 'ag-psd' ? 'readPsd' : 'createPhotoCraftRenderer'], 'function');
		return installed.resolve(name).slice(stage.length + 1);
	});
	for (const path of ['initialize-canvas', 'photocraft', 'photocraft-wasm', 'dist/psdReader', 'dist-es/index']) {
		assert.equal(installed.resolve('ag-psd/' + path), installed.resolve('ag-psd/' + path + '.js'));
	}
	assert.equal(installed('ag-psd/package.json').name, 'ag-psd');
	await run(process.execPath, ['--input-type=module', '-e', `
		import assert from 'node:assert/strict';
		import { createPhotoCraftRenderer as cli } from 'ag-psd/photocraft';
		import { createPhotoCraftRenderer as wasm } from 'ag-psd/photocraft-wasm';
		assert.equal(typeof cli, 'function');
		assert.equal(typeof wasm, 'function');
		assert.equal((await import('ag-psd/photocraft.js')).createPhotoCraftRenderer, cli);
		assert.equal((await import('ag-psd/photocraft-wasm.js')).createPhotoCraftRenderer, wasm);
	`], { cwd: stage });
	report.package.esm = 'passed';
	await writeFile(join(stage, 'example.ts'), `
		import { readPsd, setRenderer, type PsdRenderer } from 'ag-psd';
		import { createPhotoCraftRenderer as cli } from 'ag-psd/photocraft';
		import { createPhotoCraftRenderer } from 'ag-psd/photocraft-wasm';
		import type { PhotoCraftRendererOptions } from 'ag-psd/photocraft.js';
		import type { WasmRendererOptions } from 'ag-psd/photocraft-wasm.js';
		const cliOptions: PhotoCraftRendererOptions = {};
		const opts: WasmRendererOptions = { wasm: new Uint8Array(100), fonts: [] };
		const ready: Promise<PsdRenderer> = createPhotoCraftRenderer(opts);
		setRenderer(cli(cliOptions));
		ready.then(renderer => renderer.render(readPsd(new Uint8Array(100), { trackChanges: true })));
	`);
	for (const mode of ['node16', 'commonjs']) {
		await run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--strict', '--noEmit',
			'--skipLibCheck', '--target', 'es2020', '--module', mode, 'example.ts'], { cwd: stage });
	}
	report.package.types = 'passed';
	await writeFile(bridge, "globalThis.agPsd = require('ag-psd'); globalThis.photoCraft = require('ag-psd/photocraft-wasm');\n");
	await run(process.execPath, [browserify, bridge, '-o', bundle], { cwd: stage, maxBuffer: 8 * 1024 * 1024 });
}
const bundle = join(stage, 'bundle.js');
const files = new Map([
	['/bundle.js', [bundle, 'text/javascript']],
	['/wasm/first', [wasmPaths[0], 'application/wasm']],
	['/wasm/second', [wasmPaths[1], 'application/wasm']],
	...(litePath ? [['/wasm/lite', [litePath, 'application/wasm']]] : []),
	['/samples/blue', [join(samples, 'blue.psd'), 'application/octet-stream']],
	['/samples/red', [join(samples, 'red.psd'), 'application/octet-stream']],
	['/samples/old', [join(samples, 'OLD.psd'), 'application/octet-stream']],
	['/samples/new', [join(samples, 'NEW.psd'), 'application/octet-stream']],
	['/fonts/arial', [fontPath, 'font/ttf']],
	['/samples/cached', [join(root, 'test/text-simple.psd'), 'application/octet-stream']],
]);
const server = createServer(async (req, res) => {
	const path = new URL(req.url, 'http://127.0.0.1').pathname;
	report.requests.push({ method: req.method, path });
	if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>PhotoCraft package acceptance</title>'); return; }
	const file = files.get(path);
	if (!file || req.method !== 'GET') { res.writeHead(404).end('unknown fixture'); return; }
	try { const bytes = await readFile(file[0]); res.writeHead(200, { 'content-type': file[1], 'content-length': bytes.length }).end(bytes); }
	catch (error) { res.writeHead(500).end(String(error)); }
});

async function suite({ wasmPath, withFont, fixtures }) {
	fixtures ||= globalThis.__fixtures;
	const bytes = path => { const data = fixtures[path]; if (!data) throw Error(`Missing fixture ${path}`); return data; };
	const equal = (actual, expected, label) => { if (actual !== expected) throw Error(`${label}: ${actual} != ${expected}`); };
	const check = (condition, label) => { if (!condition) throw Error(label); };
	const decode = async png => {
		const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const context = canvas.getContext('2d', { willReadFrequently: true });
		context.drawImage(bitmap, 0, 0); bitmap.close();
		return { width: canvas.width, height: canvas.height, rgba: context.getImageData(0, 0, canvas.width, canvas.height).data };
	};
	const digest = async data => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(x => x.toString(16).padStart(2, '0')).join('');
	const diff = (a, b) => { if (a.length !== b.length) return -1; let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i+1] !== b[i+1] || a[i+2] !== b[i+2] || a[i+3] !== b[i+3]) n++; return n; };
	const wasm = bytes(wasmPath);
	const originalDigest = await digest(wasm);
	const psdPaths = ['/samples/blue','/samples/red','/samples/old','/samples/new','/samples/cached'];
	const originalPsdDigests = await Promise.all(psdPaths.map(path => digest(fixtures[path])));
	const font = withFont ? bytes('/fonts/arial') : undefined;
	const fontDigest = font ? await digest(font) : undefined;
	const initStart = performance.now();
	const renderer = await photoCraft.createPhotoCraftRenderer({ wasm, ...(font ? { fonts: [font] } : {}) });
	(globalThis.__renderers ||= []).push(renderer);
	const initMs = performance.now() - initStart;
	const read = path => agPsd.readPsd(bytes(path), { useImageData: true, skipThumbnail: true, trackChanges: true });
	const results = { initMs, cases: {}, fontDigest };
	if (font) {
		const doc = read('/samples/cached');
		doc.children[0].text.text = 'FONT REGISTRATION';
		const image = await decode(await renderer.render(doc));
		const isolated = await decode(await renderer.render(doc.children[0]));
		check(isolated.width > image.width, 'registered font query clipped long text');
		results.cases.fontText = { rgbaDigest: await digest(image.rgba), width: image.width, height: image.height };
		results.cases.fontText.isolatedWidth = isolated.width;
		let badFont = '';
		try { await photoCraft.createPhotoCraftRenderer({ wasm, fonts: [Uint8Array.of(1,2,3)] }); }
		catch (error) { badFont = `${error.code || error.name}: ${error.message}`; }
		check(badFont.startsWith('FONT_REGISTRATION_FAILED:'), `invalid font code ${badFont}`);
		results.cases.invalidFont = badFont;
		equal(await digest(font), fontDigest, 'input font mutated');
		equal(await digest(wasm), originalDigest, 'input WASM mutated');
		for (let i = 0; i < psdPaths.length; i++) equal(await digest(fixtures[psdPaths[i]]), originalPsdDigests[i], `PSD ${psdPaths[i]} mutated`);
		return results;
	}
	for (const [name, color] of [['blue', [0,0,255,255]], ['red', [255,0,0,255]]]) {
		const psd = read(`/samples/${name}`);
		const start = performance.now();
		const png = await renderer.render(psd);
		const durationMs = performance.now() - start;
		const image = await decode(png);
		equal(image.width, 12, `${name} width`); equal(image.height, 8, `${name} height`);
		let mismatch = 0; for (let i = 0; i < image.rgba.length; i += 4) if (color.some((v, j) => v !== image.rgba[i+j])) mismatch++;
		equal(mismatch, 0, `${name} pixels`);
		results.cases[name] = { rgbaDigest: await digest(image.rgba), durationMs, mismatch, pngBytes: png.length };
		if (name === 'blue') {
			agPsd.setRenderer(renderer);
			psd.children[1].hidden = true;
			const hidden = await decode(await psd.render());
			check(hidden.rgba.every((v, i) => v === [255, 0, 0, 255][i % 4]), 'live visibility edit');
			const layer = await decode(await psd.children[1].render({ bounds: 'layer' }));
			agPsd.setRenderer(undefined);
			check(psd.children[1].hidden, 'isolated render changed visibility');
			psd.children[1].hidden = false;
			equal(layer.width, 12, 'layer width'); equal(layer.height, 8, 'layer height');
			equal(diff(layer.rgba, image.rgba), 0, 'layer pixels');
			results.cases.layer = { rgbaDigest: await digest(layer.rgba) };
			const cropped = await decode(await renderer.render(psd, { bounds: { left: 2, top: 1, right: 7, bottom: 4 }, scale: 2 }));
			equal(cropped.width, 10, 'crop scale width'); equal(cropped.height, 6, 'crop scale height');
			check(cropped.rgba.every((v, i) => v === color[i % 4]), 'crop scale pixels');
			results.cases.cropScale = { rgbaDigest: await digest(cropped.rgba) };
			const groupDoc = { width: 12, height: 8, children: [{ name: 'group', children: psd.children }] };
			const grouped = agPsd.readPsd(agPsd.writePsdUint8Array(groupDoc), { useImageData: true, trackChanges: true });
			const group = await decode(await renderer.render(grouped.children[0]));
			equal(diff(group.rgba, image.rgba), 0, 'group pixels');
			grouped.children[0].children[1].hidden = true;
			const redGroup = await decode(await renderer.render(grouped.children[0]));
			check(redGroup.rgba.every((v, i) => v === [255, 0, 0, 255][i % 4]), 'hidden group child');
			results.cases.group = { rgbaDigest: await digest(group.rgba) };
		}
	}
	const oldDoc = read('/samples/old'); const newDoc = read('/samples/new');
	const oldStart = performance.now(); const old = await decode(await renderer.render(oldDoc));
	results.cases.old = { rgbaDigest: await digest(old.rgba), durationMs: performance.now() - oldStart };
	const newStart = performance.now(); const newest = await decode(await renderer.render(newDoc));
	const repeatStart = performance.now(); const repeated = await decode(await renderer.render(newDoc));
	results.cases.new = { rgbaDigest: await digest(newest.rgba), durationMs: repeatStart - newStart,
		repeatMs: performance.now() - repeatStart, changedPixels: diff(old.rgba, newest.rgba) };
	check(results.cases.new.changedPixels > 100, 'changed text was not redrawn');
	equal(diff(newest.rgba, repeated.rgba), 0, 'repeat render pixels');
	const cached = read('/samples/cached');
	const textLayer = cached.children[0];
	const originalText = textLayer.text.text;
	const cachedPixels = textLayer.imageData.data;
	const originalCache = await digest(cachedPixels);
	const originalTextRgba = await decode(await renderer.render(cached));
	textLayer.text.text = 'NEW';
	const changedText = await decode(await renderer.render(cached));
	equal(diff(changedText.rgba, newest.rgba), 0, 'tracked edit differs from uncached NEW');
	check(diff(originalTextRgba.rgba, changedText.rgba) > 100, 'cached text edit was not redrawn');
	const isolatedText = await decode(await renderer.render(textLayer));
	check(isolatedText.width > 0 && isolatedText.height > 0, 'isolated text is empty');
	equal(textLayer.text.text, 'NEW', 'text edit reverted');
	equal(await digest(textLayer.imageData.data), originalCache, 'original cached bitmap changed');
	results.cases.cachedText = { originalText, changedPixels: diff(originalTextRgba.rgba, changedText.rgba),
		isolatedSize: [isolatedText.width, isolatedText.height], cachePreserved: true,
		rgbaDigest: await digest(changedText.rgba) };
	for (const [id, text, transform] of [
		['gap', 'A' + ' '.repeat(28) + 'Z', undefined],
		['faroff', 'MOVED FAR OUTSIDE', [1,0,0,1,900,620]],
	]) {
		const current = read('/samples/cached');
		const layer = current.children[0]; layer.text.text = text;
		if (transform) layer.text.transform = transform;
		delete layer.imageData; delete layer.canvas; delete layer.rawData;
		delete layer.left; delete layer.top; delete layer.right; delete layer.bottom;
		const image = await decode(await renderer.render(layer));
		check(image.width > 0 && image.height > 0 && image.rgba.some((v,i) => i % 4 === 3 && v > 0), `${id} bounds`);
		if (id === 'faroff') {
			let code;
			try { await renderer.render(layer, { clipDocument: true }); } catch (error) { code = error.code; }
			equal(code, 'EMPTY_RENDER', 'off-canvas clip');
		}
		results.cases[id] = { width: image.width, height: image.height, rgbaDigest: await digest(image.rgba) };
	}
	equal(await digest(wasm), originalDigest, 'input WASM mutated');
	for (let i = 0; i < psdPaths.length; i++) equal(await digest(fixtures[psdPaths[i]]), originalPsdDigests[i], `PSD ${psdPaths[i]} mutated`);
	// The renderer must reject malformed engine bytes at initialization.
	let malformedError = '';
	try { await photoCraft.createPhotoCraftRenderer({ wasm: Uint8Array.of(0,97,115,109,1,0,0,0) }); }
	catch (error) { malformedError = `${error.code || error.name}: ${error.message}`; }
	check(malformedError.length > 0, 'invalid WASM accepted');
	check(malformedError.startsWith('WASM_INIT_FAILED:'), `invalid WASM code ${malformedError}`);
	results.cases.invalidWasm = malformedError;
	let invalidTarget = '';
	try { await renderer.render({ width: 0, height: 0 }); }
	catch (error) { invalidTarget = `${error.code || error.name}: ${error.message}`; }
	check(invalidTarget.length > 0, 'invalid render target accepted');
	check(invalidTarget.startsWith('INVALID_OPTIONS:'), `invalid target code ${invalidTarget}`);
	results.cases.invalidTarget = invalidTarget;
	return results;
}

async function alternate({ fixtures, indices = [0, 1] } = {}) {
	fixtures ||= globalThis.__fixtures;
	const renderers = globalThis.__renderers;
	if (!renderers || indices.some(index => !renderers[index])) throw Error('Live renderers required');
	const targets = indices.map(() => agPsd.readPsd(fixtures['/samples/blue'], { useImageData: true }));
	const baseline = new Map();
	const digests = [];
	for (const index of [...indices, ...indices]) {
		const png = await renderers[index].render(targets[indices.indexOf(index)]);
		const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const context = canvas.getContext('2d', { willReadFrequently: true });
		context.drawImage(bitmap, 0, 0); bitmap.close();
		const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
		const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', rgba))].map(x => x.toString(16).padStart(2, '0')).join('');
		if (baseline.has(index) && baseline.get(index) !== digest) throw Error(`Renderer ${index} changed after alternation`);
		baseline.set(index, digest);
		digests.push({ index, digest });
	}
	return digests;
}

async function alternateFont(hasLite) {
	const psd = agPsd.readPsd(globalThis.__fixtures['/samples/cached'], { useImageData: true, trackChanges: true });
	psd.children[0].text.text = 'FONT REGISTRATION';
	const digests = [];
	for (const index of [2, 4, 2, 3, 1, 3, ...(hasLite ? [6, 5, 6] : [])]) {
		const png = await globalThis.__renderers[index].render(psd);
		const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const context = canvas.getContext('2d', { willReadFrequently: true });
		context.drawImage(bitmap, 0, 0); bitmap.close();
		const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
		digests.push([...new Uint8Array(await crypto.subtle.digest('SHA-256', rgba))].map(x => x.toString(16).padStart(2, '0')).join(''));
	}
	if (digests[0] !== digests[2] || digests[0] === digests[1] ||
			digests[3] !== digests[5] || digests[3] === digests[4] ||
			(hasLite && (digests[6] !== digests[8] || digests[6] === digests[7] || digests[6] !== digests[0])))
		throw Error(`Font instance isolation failed: ${digests.join(',')}`);
	return digests;
}

let browser, context;
try {
	await buildBundle();
	await new Promise((ok, fail) => server.listen(0, '127.0.0.1', error => error ? fail(error) : ok()));
	const origin = `http://127.0.0.1:${server.address().port}`;
	browser = await chromium.launch({ headless: true, ...(chromePath ? { executablePath: chromePath } : {}) });
	report.chromeVersion = browser.version();
	context = await browser.newContext({ serviceWorkers: 'block' });
	let offline = false;
	await context.route('**/*', route => {
		if (offline) {
			report.blockedRequests.push(route.request().url());
			return route.abort();
		}
		if (new URL(route.request().url()).origin === origin) return route.continue();
		report.blockedRequests.push(route.request().url()); return route.abort();
	});
	const page = await context.newPage();
	page.on('pageerror', error => report.pageErrors.push(String(error)));
	await page.goto(origin);
	await page.addScriptTag({ url: `${origin}/bundle.js` });
	await page.evaluate(async wasmUrls => {
		const paths = [...wasmUrls,'/samples/blue','/samples/red','/samples/old','/samples/new','/samples/cached','/fonts/arial'];
		globalThis.__fixtures = {};
		for (const path of paths) {
			const response = await fetch(path);
			if (!response.ok) throw Error(`Preload ${path}: ${response.status}`);
			globalThis.__fixtures[path] = new Uint8Array(await response.arrayBuffer());
		}
		globalThis.__bundleText = await (await fetch('/bundle.js')).text();
	}, wasmUrls);
	const requestCount = report.requests.length;
	report.requestsBeforeOffline = requestCount;
	offline = true;
	await context.setOffline(true);
	for (const [surface, wasmPath, withFont] of [
		['main', '/wasm/first', false], ['main', '/wasm/second', false],
		['main', '/wasm/first', true], ['main', '/wasm/second', true],
		['main', '/wasm/first', false],
		...(litePath ? [['main', '/wasm/lite', false], ['main', '/wasm/lite', true], ['main', '/wasm/lite', false]] : []),
	]) {
		const item = { surface, wasmPath, withFont, passed: false };
		report.cases.push(item);
		try {
			item.result = await page.evaluate(suite, { wasmPath, withFont });
			item.passed = true;
		} catch (error) { item.error = String(error.stack || error); }
	}
	const workerCase = { surface: 'worker', wasmPath: litePath ? 'all' : 'both', withFont: false, passed: false };
	report.cases.push(workerCase);
	try {
		workerCase.result = await page.evaluate(async ({ suiteSource, alternateSource, wasmUrls }) => {
			const code = `${globalThis.__bundleText}
				agPsd.initializeCanvas((width, height) => new OffscreenCanvas(width, height));
				const runSuite = ${suiteSource};
				const alternate = ${alternateSource};
				onmessage = async event => {
					try {
						globalThis.__fixtures = event.data;
						const results = [], fonts = [];
						const paths = ${JSON.stringify(wasmUrls)};
						for (const wasmPath of paths) results.push(await runSuite({ wasmPath, withFont: false }));
						const alternation = await alternate({ indices: paths.map((_, index) => index) });
						for (const wasmPath of paths) fonts.push(await runSuite({ wasmPath, withFont: true }));
						postMessage({ results, alternation, fonts });
					} catch (error) { postMessage({ error: String(error.stack || error) }); }
				};`;
			const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
			const worker = new Worker(url);
			try {
				return await new Promise((resolve, reject) => {
					worker.onmessage = e => e.data.error ? reject(Error(e.data.error)) : resolve(e.data);
					worker.onerror = reject;
					worker.postMessage(globalThis.__fixtures);
				});
			} finally { worker.terminate(); URL.revokeObjectURL(url); }
		}, { suiteSource: suite.toString(), alternateSource: alternate.toString(), wasmUrls });
		workerCase.passed = true;
	} catch (error) { workerCase.error = String(error.stack || error); }
	assert.deepEqual(report.cases.filter(x => !x.passed), [], 'Chrome cases failed');
	report.alternation = await page.evaluate(alternate, { indices: litePath ? [0, 1, 5] : [0, 1] });
	if (report.cases[2].passed && report.cases[3].passed) report.fontAlternation = await page.evaluate(alternateFont, !!litePath);
	report.requestsAfterOffline = report.requests.length;
	assert.equal(report.requests.length, requestCount, 'request occurred while offline');
	await page.close();
	assert.equal(report.blockedRequests.length, 0, 'extra engine requests');
	assert.equal(report.pageErrors.length, 0, 'page errors');
	for (const result of [...report.cases.filter(x => !x.withFont && x.surface === 'main').slice(1).map(x => x.result), ...(workerCase.passed ? workerCase.result.results : [])]) {
		for (const key of ['blue','red','old','new','layer','group','cropScale','cachedText','gap','faroff'])
			assert.equal(result.cases[key].rgbaDigest, report.cases[0].result.cases[key].rgbaDigest, `cross-version ${key}`);
	}
	const firstNoFont = report.cases[0].result, firstFont = report.cases[2].result, firstAfter = report.cases[4].result;
	for (const key of ['blue','red','old','new','cachedText','gap','faroff'])
		assert.equal(firstAfter.cases[key].rgbaDigest, firstNoFont.cases[key].rgbaDigest, `font isolation ${key}`);
	assert.equal(firstFont.cases.fontText.rgbaDigest, report.cases[3].result.cases.fontText.rgbaDigest, 'font text across versions');
	if (litePath) {
		assert.equal(report.cases[6].result.cases.fontText.rgbaDigest, firstFont.cases.fontText.rgbaDigest, 'Lite font text');
		for (const key of ['blue','red','old','new','cachedText','gap','faroff'])
			assert.equal(report.cases[7].result.cases[key].rgbaDigest, report.cases[5].result.cases[key].rgbaDigest, `Lite repeat ${key}`);
	}
	for (const workerFont of workerCase.result.fonts) {
		assert.deepEqual(firstFont.cases.fontText, workerFont.cases.fontText, 'font text in Worker');
	}
	report.passed = true;
} finally {
	if (context) await context.close(); if (browser) await browser.close();
	if (server.listening) await new Promise(ok => server.close(ok));
	await writeFile(join(evidenceRoot, 'browser-evidence.json'), JSON.stringify(report, null, 2) + '\n');
	await rm(stage, { recursive: true, force: true });
}
console.log(`Chrome package acceptance: ${report.cases.filter(x => x.passed).length}/${report.cases.length} passed`);
