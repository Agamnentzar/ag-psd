import { RenderError } from '../render';
import { parseTextBounds } from './wasmBounds';

// PhotoCraft Lite Engine v1, wasm-bindgen 0.2.130. One instance serves one
// query or conversion. No pointers or views survive the operation.
type Result = [ptr: number, size: number, error: number, failed: number];
interface LiteExports extends WebAssembly.Exports {
	memory: WebAssembly.Memory;
	__wbindgen_externrefs: WebAssembly.Table;
	__wbindgen_start(): void;
	__wbindgen_malloc(length: number, align: number): number;
	interface_version(): number;
	engine_new(): number;
	engine_version(handle: number): number;
	engine_register_font(handle: number, ptr: number, size: number): [number, number];
	engine_render_png(handle: number, ptr: number, size: number): Result;
	engine_text_bounds(handle: number, ptr: number, size: number): Result;
}

export async function instantiateLite(module: WebAssembly.Module, fonts: Uint8Array[]) {
	const decoder = new TextDecoder('utf-8', { fatal: true });
	const view = (ptr: number, size: number) => new Uint8Array(wasm.memory.buffer, ptr >>> 0, size >>> 0);
	const string = (ptr: number, size: number): string => decoder.decode(view(ptr, size));
	// Only the three host functions in the distributed Lite binding are available.
	const host = {
		__wbindgen_generic_0000000000000001: string,
		__wbg___wbindgen_throw_4c88d8bf264fd984(ptr: number, size: number) { throw new Error(string(ptr, size)); },
		__wbindgen_init_externref_table() {
			const table = wasm.__wbindgen_externrefs;
			if (table.length !== 1028) throw new Error('Unsupported Lite externref table');
			table.set(0, undefined);
			[undefined, null, true, false].forEach((value, i) => table.set(1024 + i, value));
		},
	};
	const namespace = './ag-psd-photocraft_bg.js';
	for (const entry of WebAssembly.Module.imports(module)) {
		if (entry.kind !== 'function' || entry.module !== namespace || !Object.prototype.hasOwnProperty.call(host, entry.name)) {
			throw new Error('Unsupported Lite import: ' + entry.name);
		}
	}
	const instance = await WebAssembly.instantiate(module, { [namespace]: host });
	const wasm = instance.exports as LiteExports;
	if (!(wasm.memory instanceof WebAssembly.Memory) || !(wasm.__wbindgen_externrefs instanceof WebAssembly.Table) ||
		wasm.__wbindgen_malloc.length !== 2 || wasm.engine_render_png.length !== 3 ||
		wasm.engine_text_bounds.length !== 3 || wasm.engine_register_font.length !== 3) {
		throw new Error('Unsupported PhotoCraft Lite binding');
	}
	wasm.__wbindgen_start();
	if (wasm.interface_version() !== 1) throw new Error('Expected PhotoCraft Lite interface v1');
	const engine = wasm.engine_new();
	if (!engine || wasm.engine_version(engine) !== 1) throw new Error('Expected PhotoCraft Lite Engine v1');

	const store = (bytes: Uint8Array) => {
		const ptr = wasm.__wbindgen_malloc(bytes.length, 1);
		if (!ptr) throw new Error('Lite allocation failed');
		view(ptr, bytes.length).set(bytes);
		return ptr;
	};
	for (const [index, font] of fonts.entries()) {
		try {
			const families = JSON.parse(string(...wasm.engine_register_font(engine, store(font), font.length)));
			if (!Array.isArray(families) || !families.length || !families.every(s => typeof s === 'string' && s.length)) {
				throw new Error('No font family registered');
			}
		} catch (error) {
			throw new RenderError('FONT_REGISTRATION_FAILED', 'Lite font input ' + index + ' failed', error);
		}
	}
	function call(fn: LiteExports['engine_render_png'], bytes: Uint8Array) {
		const [ptr, size, error, failed] = fn(engine, store(bytes), bytes.length);
		if (failed) throw new Error(String(wasm.__wbindgen_externrefs.get(error)));
		return view(ptr, size);
	}
	return {
		query: (bytes: Uint8Array) => parseTextBounds(decoder.decode(call(wasm.engine_text_bounds, bytes))),
		convert: (bytes: Uint8Array) => call(wasm.engine_render_png, bytes).slice(),
	};
}
