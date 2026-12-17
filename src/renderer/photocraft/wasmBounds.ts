import { readPsd } from '../../index';
import type { Layer } from '../../psd';
import { RenderError } from '../core';
import type { Rect } from './geometry';

/** Lite reports JSON. The full web renderer exports a single-layer PSD. */
export function parseTextBounds(result: Uint8Array | string): Rect {
	const bounds = typeof result === 'string' ? liteBounds(result) : psdBounds(result);
	if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isSafeInteger)) {
		throw new RenderError('INVALID_OUTPUT', 'PhotoCraft text query returned invalid layer bounds');
	}
	const [left, top, right, bottom] = bounds;
	if (!(right > left && bottom > top)) {
		throw new RenderError('EMPTY_RENDER', 'PhotoCraft text query returned empty text bounds');
	}
	return [left, top, right, bottom];
}

function liteBounds(json: string): unknown {
	let result;
	try {
		result = JSON.parse(json);
	} catch (error) {
		throw new RenderError('INVALID_OUTPUT', 'Invalid Lite text query JSON', error);
	}
	if (result?.version !== 1 || !Array.isArray(result.warnings) || result.warnings.length ||
		!Array.isArray(result.text) || result.text.length !== 1) {
		throw new RenderError('INVALID_OUTPUT', 'Expected one Lite v1 text layer without import warnings');
	}
	return result.text[0]?.bounds;
}

function psdBounds(bytes: Uint8Array) {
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
	return [left, top, right, bottom];
}
