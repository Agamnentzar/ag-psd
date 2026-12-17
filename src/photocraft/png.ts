import { RenderError } from '../render';

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Validate PNG signature, chunks, lengths and IHDR size; does not decode pixels. */
export function validatePng(bytes: Uint8Array, width?: number, height?: number): { width: number; height: number; } {
	if (!(bytes instanceof Uint8Array) || bytes.length < 8 + 25 + 12) {
		throw new RenderError('INVALID_OUTPUT', 'Engine returned no PNG or too few bytes');
	}
	for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIGNATURE[i]) {
		throw new RenderError('INVALID_OUTPUT', 'Engine output is missing the PNG signature');
	}
	let offset = 8;
	let size: { width: number; height: number; } | undefined;
	let idat = false, iend = false;
	while (offset + 12 <= bytes.length) {
		const length = readUint32(bytes, offset);
		const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
		const end = offset + 12 + length;
		if (!Number.isSafeInteger(length) || end > bytes.length) {
			throw new RenderError('INVALID_OUTPUT', `Invalid PNG chunk length for ${type}`);
		}
		if (type === 'IHDR') {
			if (length !== 13) throw new RenderError('INVALID_OUTPUT', 'Invalid PNG IHDR length');
			const w = readUint32(bytes, offset + 8);
			const h = readUint32(bytes, offset + 12);
			if (!(w > 0 && h > 0 && Number.isSafeInteger(w) && Number.isSafeInteger(h))) {
				throw new RenderError('INVALID_OUTPUT', 'Invalid PNG IHDR size');
			}
			size = { width: w, height: h };
		} else if (type === 'IDAT') idat = true;
		else if (type === 'IEND') { iend = true; break; }
		offset = end;
	}
	if (!size || !idat || !iend) throw new RenderError('INVALID_OUTPUT', 'PNG is missing required chunks');
	if (width !== undefined && size.width !== width || height !== undefined && size.height !== height) {
		throw new RenderError('INVALID_OUTPUT', `PNG size ${size.width}x${size.height} does not match ${width}x${height}`);
	}
	return size;
}

function readUint32(bytes: Uint8Array, offset: number): number {
	return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

export interface PixelSurface {
	width: number;
	height: number;
	/** RGBA, 4 bytes per pixel, straight alpha where the platform can provide it. */
	data: Uint8ClampedArray;
	close?: () => void;
}

/** The platform supplies PNG decode, crop/scale and PNG encode using the same rules. */
export interface PixelProcessor {
	decode(bytes: Uint8Array): Promise<PixelSurface>;
	/** Source rect in the decoded surface coordinates; one scaling step only. */
	output(surface: PixelSurface, window: [number, number, number, number], width: number, height: number, scale: number): Promise<Uint8Array>;
}

/** alpha > 0 bounding box in surface coordinates; half-open [L,T,R,B), or undefined. */
export function alphaBounds(surface: PixelSurface): [number, number, number, number] | undefined {
	const { width, height, data } = surface;
	let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (data[(y * width + x) * 4 + 3] > 0) {
				if (x < x0) x0 = x;
				if (y < y0) y0 = y;
				if (x + 1 > x1) x1 = x + 1;
				if (y + 1 > y1) y1 = y + 1;
			}
		}
	}
	return x1 > x0 ? [x0, y0, x1, y1] : undefined;
}

/** Compare the intersection of two RGBA surfaces with different origins (document coordinates). */
export function sameOverlap(a: PixelSurface, originA: [number, number], b: PixelSurface, originB: [number, number]): boolean {
	const [ax, ay] = originA, [bx, by] = originB;
	const x0 = Math.max(ax, bx), y0 = Math.max(ay, by);
	const x1 = Math.min(ax + a.width, bx + b.width), y1 = Math.min(ay + a.height, by + b.height);
	if (!(x1 > x0 && y1 > y0)) return true;
	for (let y = y0; y < y1; y++) {
		for (let x = x0; x < x1; x++) {
			const ia = ((y - ay) * a.width + (x - ax)) * 4;
			const ib = ((y - by) * b.width + (x - bx)) * 4;
			for (let k = 0; k < 4; k++) if (a.data[ia + k] !== b.data[ib + k]) return false;
		}
	}
	return true;
}
