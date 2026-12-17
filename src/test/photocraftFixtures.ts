import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Layer, Psd, PixelData } from '../index';

const FIXTURES = join(__dirname, '..', '..', 'test');

/** RGBA solid, 8-bit. */
export function solid(width: number, height: number, r: number, g: number, b: number, a = 255): PixelData {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0; i < data.length; i += 4) {
		data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
	}
	return { width, height, data };
}

/** The real Arial point-text fixture used by the RFC text-bounds probe. */
export function textSimple(): Uint8Array {
	return new Uint8Array(readFileSync(join(FIXTURES, 'text-simple.psd')));
}

/** Seven RFC §5.3.1 classes of horizontal point text, rebuilt from the fixture. */
export const TEXT_CASES = [
	{ id: 'short', text: 'A' },
	{ id: 'long', text: 'NEW LONGER TEXT WITH MANY MORE GLYPHS AND WORDS' },
	{ id: 'gap', text: 'A' + ' '.repeat(28) + 'Z' },
	{ id: 'multiline', text: 'FIRST LINE\nSECOND LINE\nTHIRD LINE' },
	{ id: 'fontsize', text: 'SIZED', fontSize: 96 },
	{ id: 'negative', text: 'NEGATIVE', transform: [1, 0, 0, 1, -120, -40] },
	{ id: 'faroff', text: 'MOVED FAR OUTSIDE', transform: [1, 0, 0, 1, 900, 620] },
] as const;

export interface TextCase { id: string; text: string; fontSize?: number; transform?: number[]; }

/** Apply a case to the single text layer of a text-simple-based document. */
export function applyTextCase(psd: Psd, c: TextCase): Layer {
	const layer = psd.children![0];
	layer.text!.text = c.text;
	if (c.transform) layer.text!.transform = c.transform.slice();
	if (c.fontSize) layer.text!.style = { ...layer.text!.style, fontSize: c.fontSize };
	return layer;
}

/** Red-blue visibility fixture, 12x8, with a blue saved composite. */
export function redBlue(): Psd {
	return {
		width: 12, height: 8, imageData: solid(12, 8, 0, 0, 255),
		children: [
			{ name: 'red', imageData: solid(12, 8, 255, 0, 0) },
			{ name: 'blue', imageData: solid(12, 8, 0, 0, 255) },
		],
	};
}
