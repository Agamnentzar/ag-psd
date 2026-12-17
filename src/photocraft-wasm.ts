import { createRenderer, RenderError, type PsdRenderer } from './render';
import { createPhotoCraftCallback } from './photocraft/engine';
import { message } from './photocraft/isolation';
import { browserPixels } from './photocraft/browserPixels';
import { createWasmRuntime } from './photocraft/wasmRuntime';

export interface WasmRendererOptions {
	/** Trusted PhotoCraft Web application or Lite Engine v1, uncompressed. */
	wasm: Uint8Array;
	/** Optional font files registered in order, isolated to this renderer. */
	fonts?: readonly Uint8Array[];
}

export const MAX_WASM_BYTES = 256 * 1024 * 1024;
export const MAX_FONT_BYTES = 64 * 1024 * 1024;

async function pixels() {
	if (typeof createImageBitmap === 'undefined' && typeof process !== 'undefined' && process.versions?.node) {
		const { nodePixels } = await import('./photocraft/nodePixels.js');
		return nodePixels();
	}
	return browserPixels();
}

export async function createPhotoCraftRenderer(options: WasmRendererOptions): Promise<PsdRenderer> {
	const { wasm, fonts = [] } = options ?? {};
	if (!(wasm instanceof Uint8Array) || !wasm.byteLength || wasm.byteLength > MAX_WASM_BYTES) {
		throw new RenderError('WASM_INIT_FAILED', 'wasm must be a nonempty Uint8Array within the size limit');
	}
	if (!Array.isArray(fonts)) throw new RenderError('WASM_INIT_FAILED', 'fonts must be an array of Uint8Array');
	const fontBytes = Array.from(fonts, (font, i) => {
		if (!(font instanceof Uint8Array) || !font.byteLength || font.byteLength > MAX_FONT_BYTES) {
			throw new RenderError('FONT_REGISTRATION_FAILED', 'Invalid font input at index ' + i);
		}
		return new Uint8Array(font);
	});
	try {
		const shared = typeof SharedArrayBuffer !== 'undefined' && wasm.buffer instanceof SharedArrayBuffer;
		const runtime = await createWasmRuntime(shared ? new Uint8Array(wasm) : wasm, fontBytes);
		return createRenderer(createPhotoCraftCallback({ ...runtime, pixels }));
	} catch (e) {
		if (e instanceof RenderError) throw e;
		throw new RenderError('WASM_INIT_FAILED', 'PhotoCraft initialization failed: ' + message(e), e);
	}
}
