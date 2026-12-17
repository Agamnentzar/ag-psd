import { RenderError } from '../render';
import type { PixelProcessor, PixelSurface } from './png';

/** Browser PNG handling with createImageBitmap, Canvas 2D and toBlob/convertToBlob. */
export async function browserPixels(): Promise<PixelProcessor> {
	if (typeof createImageBitmap !== 'function' || typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') {
		throw new RenderError('CANVAS_UNAVAILABLE', 'createImageBitmap and Canvas 2D are required for browser pixel processing');
	}
	const makeCanvas = (w: number, h: number): HTMLCanvasElement | OffscreenCanvas => {
		if (typeof document !== 'undefined') {
			const c = document.createElement('canvas');
			c.width = w; c.height = h;
			return c;
		}
		return new OffscreenCanvas(w, h);
	};
	return {
		async decode(bytes: Uint8Array): Promise<PixelSurface> {
			let bitmap: ImageBitmap | undefined;
			try {
				bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' }));
				const canvas = makeCanvas(bitmap.width, bitmap.height);
				const ctx = canvas.getContext('2d', { willReadFrequently: true } as any) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
				ctx.drawImage(bitmap, 0, 0);
				return { width: bitmap.width, height: bitmap.height, data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data };
			} catch (e) {
				throw new RenderError('PIXEL_PROCESSING_FAILED', 'Failed to decode engine PNG', e);
			} finally {
				bitmap?.close(); // always close our own bitmap; never release caller canvases
			}
		},
		async output(surface: PixelSurface, window: [number, number, number, number], width: number, height: number, scale: number): Promise<Uint8Array> {
			try {
				const [left, top, right, bottom] = window;
				const source = makeCanvas(surface.width, surface.height);
				const sctx = source.getContext('2d', { willReadFrequently: true } as any) as CanvasRenderingContext2D;
				const ImageDataCtor = (globalThis as any).ImageData;
				const imageData = ImageDataCtor ? new ImageDataCtor(surface.data, surface.width, surface.height) :
					sctx.createImageData(surface.width, surface.height);
				if (!ImageDataCtor) (imageData.data as Uint8ClampedArray).set(surface.data);
				(sctx as any).putImageData(imageData, 0, 0);
				const out = makeCanvas(width, height);
				const ctx = out.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
				if (scale !== 1) ctx.imageSmoothingEnabled = true;
				ctx.drawImage(source as any, left, top, right - left, bottom - top, 0, 0, width, height);
				let blob: Blob;
				if (typeof (out as OffscreenCanvas).convertToBlob === 'function') {
					blob = await (out as OffscreenCanvas).convertToBlob({ type: 'image/png' });
				} else {
					blob = await new Promise<Blob>((resolve, reject) =>
						(out as HTMLCanvasElement).toBlob(b => b ? resolve(b) : reject(new Error('toBlob returned null')), 'image/png'));
				}
				return new Uint8Array(await blob.arrayBuffer());
			} catch (e) {
				throw new RenderError('PIXEL_PROCESSING_FAILED', 'Failed to crop, scale or encode PNG', e);
			}
		},
	};
}
