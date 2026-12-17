import { RenderError } from '../render';
import { isLiteModule, unsupported, patchWebModule } from './wasmPatch';
import { message } from './isolation';
import { instantiateLite } from './wasmLite';
import { parseTextBounds } from './wasmBounds';
import type { Rect } from './geometry';
import { locateFonts, registerFont, fontDatabase, type FontLayout } from './wasmFonts';

export interface WebInstance {
	memory: WebAssembly.Memory;
	call(name: string, ...args: number[]): number;
	store(data: Uint8Array): number;
	slot(size: number): number;
	checkLayout(): void;
}

function bind(exports: WebAssembly.Exports): WebInstance {
	const memory = exports.memory;
	const malloc = exports.__wbindgen_malloc ?? exports.__wbindgen_malloc_command_export;
	if (!(memory instanceof WebAssembly.Memory) || typeof malloc !== 'function' || malloc.length !== 2) {
		throw unsupported('expected memory and a wasm-bindgen allocator');
	}
	const allocate = (size: number) => {
		const p = malloc(size, 8) >>> 0;
		if (!p || p + size > memory.buffer.byteLength) throw unsupported('allocation failed');
		return p;
	};
	// Rust writes structs through output pointers. Guards detect some layout
	// changes but cannot make arbitrary or untrusted modules safe to execute.
	const guards: number[] = [];
	return {
		memory,
		call(name, ...args) {
			const fn = exports[name];
			if (typeof fn !== 'function' || fn.length !== args.length) throw unsupported('signature for ' + name);
			return fn(...args);
		},
		store(data) {
			const p = allocate(data.byteLength);
			new Uint8Array(memory.buffer, p, data.byteLength).set(data);
			return p;
		},
		slot(size) {
			const p = allocate(size + 64);
			new Uint8Array(memory.buffer, p, size).fill(0);
			new Uint8Array(memory.buffer, p + size, 64).fill(0xa5);
			guards.push(p + size);
			return p;
		},
		checkLayout() {
			for (const p of guards) {
				if (new Uint8Array(memory.buffer, p, 64).some(v => v !== 0xa5)) throw unsupported('Rust structure size');
			}
		},
	};
}

type Format = 'png' | 'psd';

function convert(w: WebInstance, bytes: Uint8Array, format: Format, interrupt: number, tag: number) {
	const input = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.length < 26 || input.getUint32(0) !== 0x38425053 || input.getUint16(4) !== 1) {
		throw new Error('Expected a PSD');
	}
	const encoder = new TextEncoder();
	const doc = w.slot(4096), out = w.slot(1024), opts = w.slot(1024);
	const name = encoder.encode('input.psd');
	w.call('pcLoad', doc, w.store(name), name.length, w.store(bytes), bytes.length, interrupt);
	w.checkLayout();
	// The supported Result layouts encode errors using a niche in the first
	// document field. Never pass an error result to the exporter as a document.
	const result = new DataView(w.memory.buffer);
	const status = result.getUint32(doc, true);
	if (status === 0xffffffff || status === 3) throw new Error('PhotoCraft PSD import failed');
	if (status !== 2 || result.getUint32(doc + 4, true) !== 0) throw unsupported('PSD import layout');
	w.call('pcDefaults', opts);
	w.checkLayout();
	w.call('pcSave', out, doc, w.store(encoder.encode(format)), format.length, opts);
	w.checkLayout();
	// Refresh the view after each engine call that can grow linear memory.
	const view = new DataView(w.memory.buffer);
	if (view.getInt32(out, true) !== tag || view.getInt32(out + 4, true) !== (tag >> 31)) {
		throw new Error('PhotoCraft ' + format + ' export failed');
	}
	const cap = view.getUint32(out + 8, true);
	const p = view.getUint32(out + 12, true), size = view.getUint32(out + 16, true);
	if (!p || size < 26 || size > cap || p + cap > view.byteLength) throw unsupported('export byte vector');
	const data = new Uint8Array(w.memory.buffer, p, size);
	const width = input.getUint32(18), height = input.getUint32(14);
	if (format === 'png') {
		if (view.getUint32(p + 8) !== 13 || view.getUint32(p + 12) !== 0x49484452 ||
			view.getUint32(p + size - 12) !== 0 || view.getUint32(p + size - 8) !== 0x49454e44 ||
			view.getUint32(p + size - 4) !== 0xae426082) {
			throw new RenderError('INVALID_OUTPUT', 'Invalid PhotoCraft PNG framing');
		}
	} else if (view.getUint32(p) !== 0x38425053 || view.getUint16(p + 4) !== 1 ||
		view.getUint32(p + 18) !== width || view.getUint32(p + 14) !== height) {
		throw new RenderError('INVALID_OUTPUT', 'Invalid PhotoCraft query PSD header');
	}
	return data.slice();
}

// Keep input bytes and discovery callbacks out of the long-lived render
// closure. In particular, the font locator needs the original data segments.
async function compileWebModule(wasm: Uint8Array, withFonts: boolean) {
	let layout: FontLayout | undefined;
	const { patched, interrupt, tag } = patchWebModule(wasm, !withFonts ? undefined : functions => {
		try {
			layout = locateFonts(functions, wasm);
			return layout.exports;
		} catch (e) {
			throw new RenderError('FONT_REGISTRATION_FAILED', 'Cannot locate PhotoCraft font registration: ' + message(e), e);
		}
	});
	// Only the patched copy is compiled. Both operations must be asynchronous
	// for large modules on Chrome's main thread.
	const module = await WebAssembly.compile(patched.buffer);
	return { module, interrupt, tag, layout };
}

interface WasmInstance {
	query(bytes: Uint8Array): Rect;
	convert(bytes: Uint8Array): Uint8Array;
}

function webFactory(compiled: Awaited<ReturnType<typeof compileWebModule>>, fonts: Uint8Array[]) {
	const { module, interrupt, tag, layout } = compiled;
	const host: WebAssembly.Imports = Object.create(null);
	for (const { module: namespace, name, kind } of WebAssembly.Module.imports(module)) {
		if (kind !== 'function') throw unsupported('non-function import');
		const imports = host[namespace] ?? (host[namespace] = Object.create(null));
		imports[name] = () => { throw new Error('Unavailable PhotoCraft web import: ' + name); };
	}
	return async () => {
		const w = bind((await WebAssembly.instantiate(module, host)).exports);
		if (interrupt <= 0 || interrupt >= w.memory.buffer.byteLength) throw unsupported('interrupt address');
		if (layout) {
			let index = 0;
			try {
				const fontDb = fontDatabase(w, layout);
				for (; index < fonts.length; index++) registerFont(w, layout, fontDb, fonts[index]);
			} catch (e) {
				throw new RenderError('FONT_REGISTRATION_FAILED', 'Font input ' + index + ' failed: ' + message(e), e);
			}
		}
		return {
			query: (bytes: Uint8Array) => parseTextBounds(convert(w, bytes, 'psd', interrupt, tag)),
			convert: (bytes: Uint8Array) => convert(w, bytes, 'png', interrupt, tag),
		};
	};
}

export async function createWasmRuntime(wasm: Uint8Array, fonts: Uint8Array[]) {
	if (isLiteModule(wasm)) {
		// Compilation snapshots the exact byte view before the caller can reuse it.
		const module = await WebAssembly.compile(wasm as BufferSource);
		return createSession(() => instantiateLite(module, fonts));
	}
	const compiled = await compileWebModule(wasm, fonts.length > 0);
	return createSession(webFactory(compiled, fonts));
}

async function createSession(instantiate: () => Promise<WasmInstance>) {
	// Validate the allocator and fonts at initialization. Consume that instance
	// on the first call. Each subsequent operation gets a new Rust heap, even
	// after a trap. Only this renderer's compiled code and font bytes persist.
	let first: WasmInstance | undefined = await instantiate();
	let queue = Promise.resolve();
	const run = <T>(step: string, call: (instance: WasmInstance) => T) => {
		const operation = queue.then(async () => {
			try {
				const w = first ?? await instantiate();
				first = undefined;
				return call(w);
			} catch (e) {
				if (e instanceof RenderError) throw e;
				throw new RenderError('WASM_EXECUTION_FAILED', 'PhotoCraft ' + step + ' failed: ' + message(e), e);
			}
		});
		queue = operation.then(() => undefined, () => undefined);
		return operation;
	};
	return {
		query: (bytes: Uint8Array) => run('text query', w => w.query(bytes)),
		convert: (bytes: Uint8Array) => run('PNG export', w => w.convert(bytes)),
	};
}
