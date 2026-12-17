import { createRenderer, RenderError } from '../render';
import { writePsdUint8Array } from '../index';
import { createPhotoCraftCallback, type PhotoCraftEngine } from './engine';
import { engineRequestInfo } from './engineRequest';
import { setSerializer } from './isolation';
import { browserPixels } from './browserPixels';
import { validatePng, type PixelProcessor } from './png';
import { loadWasmGlue } from './wasmGlue';
import type { Rect } from './geometry';

/** The shape of the version-matched wasm-bindgen glue (loaded by the adapter entry). */
export interface WasmGlue {
	default(init: { module_or_path: WebAssembly.Module | Uint8Array; }): Promise<unknown>;
	interface_version(): number;
	Engine: new () => {
		version(): number;
		register_font(bytes: Uint8Array): string;
		has_font(family: string): boolean;
		text_bounds(bytes: Uint8Array): string;
		render_png(bytes: Uint8Array): Uint8Array;
		disable(): void;
		free(): void;
	};
}

export interface WasmRendererOptions {
	/** Engine bytes, required. The factory copies the valid range before its first await. */
	wasm: Uint8Array;
	/** Font files to register, in order. */
	fonts?: readonly Uint8Array[];
	/**
	 * Version-matched glue module. Optional: native ESM / bundlers with dynamic import
	 * load the glue shipped with the subentry. Browserify-style bundles that cannot
	 * resolve that import supply an explicitly imported glue module here.
	 */
	glue?: WasmGlue;
}

export const INTERFACE_VERSION = 1;
export const MAX_WASM_BYTES = 64 * 1024 * 1024;
export const MAX_FONT_BYTES = 64 * 1024 * 1024;
const MAX_QUERY_BYTES = 1024 * 1024;

/** Parse the WASM binding's text_bounds JSON into a four-side rectangle. */
export function parseWasmTextBounds(text: string): Rect {
	let json: any;
	try { json = JSON.parse(text); }
	catch (e) { throw new RenderError('INVALID_OUTPUT', 'WASM text_bounds did not return JSON', e); }
	if (json?.version !== INTERFACE_VERSION) throw new RenderError('WASM_INIT_FAILED', 'WASM binding interface version mismatch');
	const items = json?.text;
	if (!Array.isArray(items) || items.length !== 1) {
		throw new RenderError('INVALID_OUTPUT', `WASM query must describe exactly one text layer (got ${Array.isArray(items) ? items.length : 'none'})`);
	}
	const b = items[0]?.bounds;
	if (!Array.isArray(b) || b.length !== 4 || b.some((v: any) => typeof v !== 'number' || !Number.isSafeInteger(v))) {
		throw new RenderError('INVALID_OUTPUT', 'WASM query text bounds are missing or invalid');
	}
	const rect: Rect = [b[0], b[1], b[2], b[3]]; // already [left, top, right, bottom]
	if (!(rect[2] > rect[0] && rect[3] > rect[1])) throw new RenderError('EMPTY_RENDER', 'WASM query reported empty text bounds');
	return rect;
}

/** Async factory: validates/copies inputs, instantiates, registers fonts, returns a renderer. */
export async function createWasmRenderer(options: WasmRendererOptions): Promise<ReturnType<typeof createRenderer>> {
	if (!options || typeof options !== 'object') throw new RenderError('WASM_INIT_FAILED', 'Invalid WASM renderer options');
	const { wasm, fonts = [] } = options;
	if (!(wasm instanceof Uint8Array) || !(wasm.byteLength > 0 && wasm.byteLength <= MAX_WASM_BYTES)) {
		throw new RenderError('WASM_INIT_FAILED', 'wasm must be a nonempty Uint8Array within the size limit');
	}
	if (!Array.isArray(fonts)) throw new RenderError('WASM_INIT_FAILED', 'fonts must be an array of Uint8Array');
	// Copy the valid range before the first await, so later mutation cannot affect initialization.
	const wasmBytes = new Uint8Array(wasm.buffer, wasm.byteOffset, wasm.byteLength).slice();
	const fontBytes = fonts.map((f, i) => {
		if (!(f instanceof Uint8Array)) throw new RenderError('FONT_REGISTRATION_FAILED', `Font input ${i} is not a Uint8Array`);
		if (!(f.byteLength > 0 && f.byteLength <= MAX_FONT_BYTES)) throw new RenderError('FONT_REGISTRATION_FAILED', `Font input ${i} exceeds the size limit`);
		return new Uint8Array(f.buffer, f.byteOffset, f.byteLength).slice();
	});
	let glue: WasmGlue;
	try {
		glue = options.glue ?? await loadWasmGlue();
	} catch (e) {
		throw new RenderError('WASM_INIT_FAILED', 'Failed to load the version-matched WASM glue', e);
	}
	if (!glue || typeof glue.default !== 'function' || typeof glue.Engine !== 'function' || typeof glue.interface_version !== 'function') {
		throw new RenderError('WASM_INIT_FAILED', 'WASM glue does not provide the required exports');
	}
	let module: WebAssembly.Module;
	try {
		// Async compile: Chrome disallows synchronous compilation above 8 MiB on the main thread.
		module = await WebAssembly.compile(wasmBytes.buffer as ArrayBuffer);
	} catch (e) {
		throw new RenderError('WASM_INIT_FAILED', 'Failed to compile the WASM module', e);
	}
	try {
		await glue.default({ module_or_path: module });
	} catch (e) {
		throw new RenderError('WASM_INIT_FAILED', 'Failed to instantiate the WASM module', e);
	}
	if (glue.interface_version() !== INTERFACE_VERSION) {
		throw new RenderError('WASM_INIT_FAILED', 'WASM binding interface version mismatch');
	}
	const engine = new glue.Engine();
	if (engine.version() !== INTERFACE_VERSION) throw new RenderError('WASM_INIT_FAILED', 'Engine interface version mismatch');
	for (let i = 0; i < fontBytes.length; i++) {
		let families: string[];
		try { families = JSON.parse(engine.register_font(fontBytes[i])); }
		catch (e) { throw new RenderError('FONT_REGISTRATION_FAILED', `Font input ${i} could not be registered`, e); }
		if (!Array.isArray(families) || families.length === 0) {
			throw new RenderError('FONT_REGISTRATION_FAILED', `Font input ${i} registered no font families`);
		}
	}
	let failed = false;
	let queue: Promise<void> = Promise.resolve();

	const call = <T>(fn: () => T, step: string): Promise<T> => {
		if (failed) return Promise.reject(new RenderError('WASM_EXECUTION_FAILED', `WASM instance disabled after a trap (${step})`));
		const result = queue.then(() => {
			try { return Promise.resolve(fn()); }
			catch (e) {
				if (isTrap(e)) { failed = true; try { engine.disable(); } catch { /* trap already disabled */ } }
				return Promise.reject(new RenderError('WASM_EXECUTION_FAILED', `WASM ${step} failed: ${message(e)}`, e));
			}
		});
		queue = result.then(() => undefined, () => undefined);
		return result as Promise<T>;
	};

	const platform: PhotoCraftEngine = {
		async query(bytes: Uint8Array): Promise<Rect> {
			const text = await call(() => engine.text_bounds(new Uint8Array(bytes)), 'query');
			if (text.length > MAX_QUERY_BYTES) throw new RenderError('RENDER_LIMIT', 'WASM query output exceeds the buffer limit');
			return parseWasmTextBounds(text);
		},
		async convert(bytes: Uint8Array, width: number, height: number): Promise<Uint8Array> {
			const png = await call(() => {
				const out = engine.render_png(new Uint8Array(bytes));
				return new Uint8Array(out).slice(); // copy before the next call or memory growth
			}, 'convert');
			validatePng(png, width, height);
			return png;
		},
		async pixels(): Promise<PixelProcessor> { return browserPixels(); },
	};
	setSerializer(writePsdUint8Array);
	return createRenderer(createPhotoCraftCallback(platform, engineRequestInfo));
}

function isTrap(e: any): boolean {
	return e instanceof WebAssembly.RuntimeError || (e && typeof e === 'object' && /unreachable|out of bounds|memory access/i.test(String(e.message)));
}

function message(e: any): string { return e instanceof Error ? e.message : String(e); }
