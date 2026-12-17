import { readPsd } from '../index';
import type { Layer } from '../psd';
import { RenderError } from '../render';
import type { Rect } from './geometry';

/** Read the sole text layer's raster bounds from a PhotoCraft PSD export. */
export function parseTextBounds(bytes: Uint8Array): Rect {
	if (!(bytes instanceof Uint8Array) || bytes.length < 26 ||
		bytes[0] !== 0x38 || bytes[1] !== 0x42 || bytes[2] !== 0x50 || bytes[3] !== 0x53) {
		throw new RenderError('INVALID_OUTPUT', 'PhotoCraft text query did not return a PSD');
	}
	let doc;
	try {
		// The query needs layer records only. The engine's flattened composite and
		// raster channel contents can be much larger than the four bounds fields.
		doc = readPsd(bytes, {
			skipCompositeImageData: true, skipLayerImageData: true,
			skipThumbnail: true, totalMemoryLimit: 256 * 1024 * 1024,
		});
	} catch (error) {
		throw new RenderError('INVALID_OUTPUT', 'Could not read PhotoCraft text query PSD', error);
	}
	const text: Layer[] = [];
	const visit = (layers: readonly Layer[] | undefined) => {
		for (const layer of layers ?? []) {
			if (layer.text) text.push(layer);
			visit(layer.children);
		}
	};
	visit(doc.children);
	if (text.length !== 1) {
		throw new RenderError('INVALID_OUTPUT', `PhotoCraft text query returned ${text.length} text layers`);
	}
	const { left, top, right, bottom } = text[0];
	if (![left, top, right, bottom].every(v => typeof v === 'number' && Number.isSafeInteger(v))) {
		throw new RenderError('INVALID_OUTPUT', 'PhotoCraft text query returned invalid layer bounds');
	}
	if (!(right! > left! && bottom! > top!)) {
		throw new RenderError('EMPTY_RENDER', 'PhotoCraft text query returned empty text bounds');
	}
	return [left!, top!, right!, bottom!];
}
