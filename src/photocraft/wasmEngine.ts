import { createRenderer, RenderError } from '../render';
import { writePsdUint8Array } from '../index';
import { createPhotoCraftCallback, type PhotoCraftEngine } from './engine';
import { engineRequestInfo } from './engineRequest';
import { message, setSerializer } from './isolation';
import { browserPixels } from './browserPixels';
import { parseTextBounds } from './wasmBounds';
import { createWebRuntime } from './wasmRuntime';

export interface WasmRendererOptions {
	/** Trusted PhotoCraft web application module, supplied as uncompressed bytes. */
	wasm: Uint8Array;
	/** Optional font files to register in order, isolated to this renderer. */
	fonts?: readonly Uint8Array[];
}

export const MAX_WASM_BYTES = 256 * 1024 * 1024;
export const MAX_FONT_BYTES = 64 * 1024 * 1024;

export async function createWasmRenderer(options: WasmRendererOptions): Promise<ReturnType<typeof createRenderer>> {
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
	let run;
	try {
		// The patcher snapshots just the supplied view before yielding. Avoid
		// scanning mutable shared memory while another worker could change it.
		const shared = typeof SharedArrayBuffer !== 'undefined' && wasm.buffer instanceof SharedArrayBuffer;
		run = await createWebRuntime(shared ? new Uint8Array(wasm) : wasm, fontBytes);
	} catch (e) {
		if (e instanceof RenderError) throw e;
		throw new RenderError('WASM_INIT_FAILED', 'PhotoCraft initialization failed: ' + message(e), e);
	}
	return rendererFor(run);
}

function rendererFor(run: Awaited<ReturnType<typeof createWebRuntime>>) {
	const platform: PhotoCraftEngine = {
		async query(bytes) { return parseTextBounds(await run(bytes, 'psd')); },
		convert(bytes) { return run(bytes, 'png'); },
		pixels: browserPixels,
	};
	setSerializer(writePsdUint8Array);
	return createRenderer(createPhotoCraftCallback(platform, engineRequestInfo));
}
