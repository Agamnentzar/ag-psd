import { RenderError } from '../render';
import type { PixelProcessor, PixelSurface } from './png';

interface CanvasModule {
	createCanvas(width: number, height: number): HTMLCanvasElement;
	Image: new () => HTMLImageElement & { src: any; };
	ImageData?: new (data: Uint8ClampedArray, width: number, height: number) => any;
}

/** The `canvas` package is loaded only when a request needs pixel operations. */
export async function nodePixels(): Promise<PixelProcessor> {
	let mod: CanvasModule;
	try {
		// Keep the optional Node dependency out of browser bundles.
		const packageName = 'canvas';
		mod = await import(/* webpackIgnore: true */ /* @vite-ignore */ packageName);
	} catch (e) {
		throw new RenderError('CANVAS_UNAVAILABLE', 'Node canvas package is required for PNG scanning, cropping or scaling (install "canvas")', e);
	}
	if (!mod || typeof mod.createCanvas !== 'function' || typeof mod.Image !== 'function') {
		throw new RenderError('CANVAS_UNAVAILABLE', 'Node canvas package does not provide createCanvas and Image');
	}
	return {
		async decode(bytes: Uint8Array): Promise<PixelSurface> {
			try {
				const image = new mod.Image();
				image.src = Buffer.from(bytes);
				if (!(image.width > 0 && image.height > 0)) throw new Error('invalid image size');
				const canvas = mod.createCanvas(image.width, image.height);
				const ctx = canvas.getContext('2d')!;
				ctx.drawImage(image, 0, 0);
				return { width: image.width, height: image.height, data: ctx.getImageData(0, 0, image.width, image.height).data };
			} catch (e) {
				throw new RenderError('PIXEL_PROCESSING_FAILED', 'Failed to decode engine PNG', e);
			}
		},
		async output(surface: PixelSurface, window: [number, number, number, number], width: number, height: number, scale: number): Promise<Uint8Array> {
			try {
				const [left, top, right, bottom] = window;
				const sw = right - left, sh = bottom - top;
				const source = mod.createCanvas(surface.width, surface.height);
				const ImageDataCtor = mod.ImageData ?? (globalThis as any).ImageData;
				const imageData = ImageDataCtor ? new ImageDataCtor(surface.data, surface.width, surface.height) :
					{ data: surface.data, width: surface.width, height: surface.height };
				source.getContext('2d')!.putImageData(imageData as any, 0, 0);
				const out = mod.createCanvas(width, height);
				const ctx = out.getContext('2d')!;
				if (scale !== 1) ctx.imageSmoothingEnabled = true;
				ctx.drawImage(source as any, left, top, sw, sh, 0, 0, width, height);
				const buffer = (out as any).toBuffer('image/png');
				return new Uint8Array(buffer.buffer ?? buffer, buffer.byteOffset ?? 0, buffer.byteLength ?? buffer.length);
			} catch (e) {
				throw new RenderError('PIXEL_PROCESSING_FAILED', 'Failed to crop, scale or encode PNG', e);
			}
		},
	};
}
