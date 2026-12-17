import { strict as assert } from 'assert';
import { createPhotoCraftRenderer } from '../photocraft/wasm';
import { parseTextBounds } from '../photocraft/wasmBounds';
import { patchWebModule } from '../photocraft/wasmPatch';
import { writePsdUint8Array } from '../../index';

const wasmHeader = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);

describe('PhotoCraft web WASM input validation', () => {
	it('classifies absent and malformed engine input', async () => {
		for (const value of [undefined, null, {}, { wasm: new Uint8Array(0) }, { wasm: 'binary' }]) {
			await assert.rejects(createPhotoCraftRenderer(value as any), { code: 'WASM_INIT_FAILED' });
		}
		await assert.rejects(createPhotoCraftRenderer({ wasm: Uint8Array.of(1, 2, 3) }), { code: 'WASM_INIT_FAILED' });
		await assert.rejects(createPhotoCraftRenderer({ wasm: wasmHeader }), { code: 'WASM_INIT_FAILED' });
	});

	it('rejects invalid font arguments before compiling and leaves their bytes unchanged', async () => {
		const wasm = wasmHeader.slice();
		const font = Uint8Array.of(1, 2, 3);
		await assert.rejects(createPhotoCraftRenderer({ wasm, fonts: 'font' as any }), { code: 'WASM_INIT_FAILED' });
		await assert.rejects(createPhotoCraftRenderer({ wasm, fonts: [new Uint8Array(0)] }), { code: 'FONT_REGISTRATION_FAILED' });
		await assert.rejects(createPhotoCraftRenderer({ wasm, fonts: [font] }), { code: 'WASM_INIT_FAILED' });
		assert.deepEqual(font, Uint8Array.of(1, 2, 3));
		assert.deepEqual(wasm, wasmHeader);
	});

	it('rejects modules with a start section before any function can run', () => {
		// Section 8, start function index zero. No functions are present, and the
		// structural gate must fail before compilation or instantiation.
		const start = Uint8Array.of(...wasmHeader, 8, 1, 0);
		assert.throws(() => patchWebModule(start), /Unsupported PhotoCraft web build/);
		assert.deepEqual(start, Uint8Array.of(...wasmHeader, 8, 1, 0));
	});

	it('rejects missing discovery links and truncated sections without modifying the module', () => {
		for (const module of [wasmHeader, Uint8Array.of(...wasmHeader, 1, 2, 0)]) {
			const before = module.slice();
			assert.throws(() => patchWebModule(module), /Unsupported PhotoCraft web build/);
			assert.deepEqual(module, before);
		}
	});
});

describe('PhotoCraft web WASM text bounds output validation', () => {
	it('accepts a single Lite v1 rectangle in document coordinates and rejects ambiguous results', () => {
		const valid = { version: 1, warnings: [], text: [{ bounds: [-30, -5, 14, 10] }] };
		assert.deepEqual(parseTextBounds(JSON.stringify(valid)), [-30, -5, 14, 10]);
		for (const result of [
			{ version: 2 }, { warnings: ['skipped text'] }, { warnings: null }, { text: [] },
			{ text: [...valid.text, ...valid.text] }, { text: [{ bounds: [1.5, 0, 5, 7] }] },
			{ text: [{ bounds: [1, 2, 3] }] }, { text: [null] },
		]) {
			assert.throws(() => parseTextBounds(JSON.stringify({ ...valid, ...result })), { code: 'INVALID_OUTPUT' });
		}
		assert.throws(() => parseTextBounds('{'), { code: 'INVALID_OUTPUT' });
		assert.throws(() => parseTextBounds(JSON.stringify({ ...valid, text: [{ bounds: [0, 0, 0, 0] }] })),
			{ code: 'EMPTY_RENDER' });
	});

	it('reads exactly one nonempty text layer from a PSD without modifying it', () => {
		const psd = writePsdUint8Array({ width: 64, height: 48, children: [{
			name: 'text', left: 3, top: 5, right: 23, bottom: 17,
			imageData: { width: 20, height: 12, data: new Uint8ClampedArray(20 * 12 * 4) },
			text: { text: 'A', transform: [1, 0, 0, 1, 3, 17], style: { font: { name: 'ArialMT' }, fontSize: 12 } },
		}] });
		const before = psd.slice();
		assert.deepEqual(parseTextBounds(psd), [3, 5, 23, 17]);
		assert.deepEqual(psd, before);
	});

	it('rejects non PSD, missing text, multiple text layers and empty bounds', () => {
		assert.throws(() => parseTextBounds(Uint8Array.of(1, 2, 3)), { code: 'INVALID_OUTPUT' });
		const noText = writePsdUint8Array({ width: 2, height: 2, children: [{ name: 'pixels' }] });
		assert.throws(() => parseTextBounds(noText), { code: 'INVALID_OUTPUT' });
		const textLayer = (name: string) => ({
			name, imageData: { width: 1, height: 1, data: new Uint8ClampedArray(4) },
			text: { text: 'A', transform: [1, 0, 0, 1, 0, 1], style: { font: { name: 'ArialMT' }, fontSize: 12 } },
		});
		const multiple = writePsdUint8Array({ width: 2, height: 2, children: [textLayer('a'), textLayer('b')] });
		assert.throws(() => parseTextBounds(multiple), { code: 'INVALID_OUTPUT' });
		const empty = writePsdUint8Array({ width: 64, height: 48, children: [{
			name: 'blank', left: 0, top: 0, right: 0, bottom: 0,
			text: { text: ' ', transform: [1, 0, 0, 1, 0, 0], style: { font: { name: 'ArialMT' }, fontSize: 12 } },
		}] });
		assert.throws(() => parseTextBounds(empty), { code: 'EMPTY_RENDER' });
	});
});
