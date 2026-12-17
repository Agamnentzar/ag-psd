import { Psd, WriteOptions } from './psd';
import { PsdWriter, writePsd as writePsdInternal, getWriterBuffer, createWriter, getWriterBufferNoCopy } from './psdWriter';
import { PsdReader, readPsd as readPsdInternal, createReader, decodeLayerPixels, getLayerImageData, getLayerMaskImageData, getLayerRealMaskImageData, getLayerCanvas, getLayerMaskCanvas, getLayerRealMaskCanvas, getCompositeImageData, getCompositeCanvas, getFilterEffectsMaskImageData, getFilterEffectsMaskExtraImageData, getFilterEffectsMaskCanvas, getFilterEffectsMaskExtraCanvas } from './psdReader';
import { fromByteArray } from 'base64-js';
import { bindReadResult } from './render';
import type { ReadRenderOptions, RenderablePsd } from './render';

export * from './abr';
export * from './csh';
export * from './ase';
export { initializeCanvas } from './helpers';
export type { Bounds } from './helpers';
export * from './psd';
export { createRenderer, setRenderer, RenderError } from './render';
export type {
	NormalizedRenderOptions, PsdRenderer, ReadRenderOptions, RenderableLayer, RenderablePsd,
	RenderCallback, RenderChanges, RenderErrorCode, RenderOptions, RenderRequest, RenderWarning,
} from './render';
export type { PsdReader, PsdWriter };

export { decodeLayerPixels, getLayerImageData, getLayerMaskImageData, getLayerRealMaskImageData, getLayerCanvas, getLayerMaskCanvas, getLayerRealMaskCanvas, getCompositeImageData, getCompositeCanvas, getFilterEffectsMaskImageData, getFilterEffectsMaskExtraImageData, getFilterEffectsMaskCanvas, getFilterEffectsMaskExtraCanvas };

interface BufferLike {
	buffer: ArrayBufferLike;
	byteOffset: number;
	byteLength: number;
}

export const byteArrayToBase64 = fromByteArray;

export function readPsd(buffer: ArrayBuffer | BufferLike, options?: ReadRenderOptions): RenderablePsd {
	const reader = 'buffer' in buffer ?
		createReader(buffer.buffer, buffer.byteOffset, buffer.byteLength) :
		createReader(buffer);
	const psd = readPsdInternal(reader, options);
	return bindReadResult(psd, reader, options);
}

export function writePsd(psd: Psd, options?: WriteOptions): ArrayBuffer {
	const writer = createWriter();
	writePsdInternal(writer, psd, options);
	return getWriterBuffer(writer);
}

export function writePsdUint8Array(psd: Psd, options?: WriteOptions): Uint8Array {
	const writer = createWriter();
	writePsdInternal(writer, psd, options);
	return getWriterBufferNoCopy(writer);
}

export function writePsdBuffer(psd: Psd, options?: WriteOptions): Buffer {
	if (typeof Buffer === 'undefined') {
		throw new Error('Buffer not supported on this platform');
	}

	// copy, so the buffer doesn't hold on to the unused part of the writer's buffer
	return Buffer.from(writePsdUint8Array(psd, options));
}
