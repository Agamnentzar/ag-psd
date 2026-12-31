import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import { expect } from 'chai';
import { loadCanvasFromFile, compareBuffers, createCanvas, compareCanvases } from './common';
import { Color, Psd, WriteOptions, ReadOptions, PatternInfo, PixelData, LayerMaskData, ColorMode, PixelArray, Layer, LayerStateText, AnimationFrame, Animations } from '../psd';
import { writePsd, writeSignature, getWriterBuffer, createWriter, writePattern, getRLEChannelBound, writeColor } from '../psdWriter';
import { readPsd, createReader, readPattern, readColor, readDataRLE, readDataZip } from '../psdReader';
import { writeDataRLEBytes, writeDataZipWithPrediction, rgbToCmykValues, cmykToRgbValues, clamp } from '../helpers';
import { writePsdBuffer, writePsdUint8Array, readPsd as readPsdBuffer } from '../index';

const layerImagesPath = path.join(__dirname, '..', '..', 'test', 'layer-images');
const writeFilesPath = path.join(__dirname, '..', '..', 'test', 'write');
const resultsFilesPath = path.join(__dirname, '..', '..', 'results');

function writeAndRead(psd: Psd, writeOptions: WriteOptions = {}, readOptions: ReadOptions = {}) {
	const writer = createWriter();
	writePsd(writer, psd, writeOptions);
	const buffer = getWriterBuffer(writer);
	const reader = createReader(buffer);
	return readPsd(reader, { ...readOptions, throwForMissingFeatures: true, logMissingFeatures: true });
}

function tryLoadCanvasFromFile(filePath: string) {
	try {
		return loadCanvasFromFile(filePath);
	} catch {
		return undefined;
	}
}

function loadPsdFromJSONAndPNGFiles(basePath: string) {
	const psd: Psd = JSON.parse(fs.readFileSync(path.join(basePath, 'data.json'), 'utf8'));
	psd.canvas = loadCanvasFromFile(path.join(basePath, 'canvas.png'));
	psd.children!.forEach((l, i) => {
		if (!l.children) {
			l.canvas = tryLoadCanvasFromFile(path.join(basePath, `layer-${i}.png`));

			if (l.mask) {
				l.mask.canvas = tryLoadCanvasFromFile(path.join(basePath, `layer-${i}-mask.png`));
			}
		}
	});
	psd.linkedFiles?.forEach(f => {
		try {
			f.data = fs.readFileSync(path.join(basePath, f.name));
		} catch (e) { }
	});
	return psd;
}

function createPixels(width: number, height: number, alpha: boolean, seed = 1): PixelData {
	const data = new Uint8ClampedArray(width * height * 4);
	let s = seed;
	const next = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) >> 16;

	for (let i = 0; i < data.length; i += 4) {
		// random noise is the worst case for RLE
		data[i + 0] = next() & 0xff;
		data[i + 1] = next() & 0xff;
		data[i + 2] = next() & 0xff;
		data[i + 3] = alpha ? ((next() & 1) ? 255 : 0) : 255; // no semi-transparency, it would be altered by white matte
	}

	return { width, height, data };
}

function bytes(data: PixelData['data']) {
	return Array.from(data as Uint8ClampedArray);
}

function findBytes(haystack: Uint8Array, needle: number[]) {
	outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
		for (let j = 0; j < needle.length; j++) {
			if (haystack[i + j] !== needle[j]) continue outer;
		}
		return i;
	}
	return -1;
}

describe('PsdWriter', () => {
	it('does not throw if writing psd with empty canvas', () => {
		const writer = createWriter();
		const psd: Psd = {
			width: 300,
			height: 200
		};

		writePsd(writer, psd);
	});

	it('throws if passed invalid signature', () => {
		const writer = createWriter();

		for (const s of ['a', 'ab', 'abcde']) {
			expect(() => writeSignature(writer, s), s).throw(`Invalid signature: '${s}'`);
		}
	});

	it('throws exception if has layer with both children and canvas properties set', () => {
		const writer = createWriter();
		const psd: Psd = {
			width: 300,
			height: 200,
			children: [{ children: [], canvas: createCanvas(300, 300) }]
		};

		expect(() => writePsd(writer, psd)).throw(`Invalid layer, cannot have both 'canvas' and 'children' properties`);
	});

	it('throws exception if has layer with both children and imageData properties set', () => {
		const writer = createWriter();
		const psd: Psd = {
			width: 300,
			height: 200,
			children: [{ children: [], imageData: {} as any }]
		};

		expect(() => writePsd(writer, psd)).throw(`Invalid layer, cannot have both 'imageData' and 'children' properties`);
	});

	it('throws if psd has invalid width or height', () => {
		const writer = createWriter();
		const psd: Psd = {
			width: -5,
			height: 0,
		};

		expect(() => writePsd(writer, psd)).throw(`Invalid document size`);
	});

	it('round-trips a pattern through writePattern/readPattern', () => {
		const w = 5, h = 3;
		const data = new Uint8Array(w * h * 4);
		for (let i = 0; i < w * h; i++) {
			data[i * 4 + 0] = i * 10;
			data[i * 4 + 1] = i * 5;
			data[i * 4 + 2] = i * 2;
			data[i * 4 + 3] = 255;
		}
		const pattern: PatternInfo = { id: 'abc123', name: 'mypat', x: 1, y: 2, bounds: { x: 0, y: 0, w, h }, data };

		const writer = createWriter();
		writePattern(writer, pattern);
		const buffer = getWriterBuffer(writer);
		const result = readPattern(createReader(buffer));

		expect(result.id).equal(pattern.id);
		expect(result.name).equal(pattern.name);
		expect(result.x).equal(pattern.x);
		expect(result.y).equal(pattern.y);
		expect(result.bounds).eql(pattern.bounds);
		expect(Array.from(result.data)).eql(Array.from(data));
	});

	const fullImage = loadCanvasFromFile(path.join(layerImagesPath, 'full.png'));
	const transparentImage = loadCanvasFromFile(path.join(layerImagesPath, 'transparent.png'));
	const trimmedImage = loadCanvasFromFile(path.join(layerImagesPath, 'trimmed.png'));
	// const croppedImage = loadCanvasFromFile(path.join(layerImagesPath, 'cropped.png'));
	// const paddedImage = loadCanvasFromFile(path.join(layerImagesPath, 'padded.png'));

	describe('layer left, top, right, bottom handling', () => {
		it('handles undefined left, top, right, bottom with layer image the same size as document', () => {
			const psd: Psd = {
				width: 300,
				height: 200,
				children: [
					{
						name: 'test',
						canvas: fullImage,
					},
				],
			};

			const result = writeAndRead(psd);

			const layer = result.children![0];
			compareCanvases(fullImage, layer.canvas, 'full-layer-image.png');
			expect(layer.left).equal(0);
			expect(layer.top).equal(0);
			expect(layer.right).equal(300);
			expect(layer.bottom).equal(200);
		});

		it('handles layer image larger than document', () => {
			const psd: Psd = {
				width: 100,
				height: 50,
				children: [
					{
						name: 'test',
						canvas: fullImage,
					},
				],
			};

			const result = writeAndRead(psd);

			const layer = result.children![0];
			compareCanvases(fullImage, layer.canvas, 'oversized-layer-image.png');
			expect(layer.left).equal(0);
			expect(layer.top).equal(0);
			expect(layer.right).equal(300);
			expect(layer.bottom).equal(200);
		});

		it('aligns layer image to top left if layer image is smaller than document', () => {
			const psd: Psd = {
				width: 300,
				height: 200,
				children: [
					{
						name: 'test',
						canvas: trimmedImage,
					},
				],
			};

			const result = writeAndRead(psd);

			const layer = result.children![0];
			compareCanvases(trimmedImage, layer.canvas, 'smaller-layer-image.png');
			expect(layer.left).equal(0);
			expect(layer.top).equal(0);
			expect(layer.right).equal(192);
			expect(layer.bottom).equal(68);
		});

		it('does not trim transparent layer image if trim option is not passed', () => {
			const psd: Psd = {
				width: 300,
				height: 200,
				children: [
					{
						name: 'test',
						canvas: transparentImage,
					},
				],
			};

			const result = writeAndRead(psd);

			const layer = result.children![0];
			compareCanvases(transparentImage, layer.canvas, 'transparent-layer-image.png');
			expect(layer.left).equal(0);
			expect(layer.top).equal(0);
			expect(layer.right).equal(300);
			expect(layer.bottom).equal(200);
		});

		it('trims transparent layer image if trim option is set', () => {
			const psd: Psd = {
				width: 300,
				height: 200,
				children: [
					{
						name: 'test',
						canvas: transparentImage,
					},
				],
			};

			const result = writeAndRead(psd, { trimImageData: true });

			const layer = result.children![0];
			compareCanvases(trimmedImage, layer.canvas, 'trimmed-layer-image.png');
			expect(layer.left).equal(51);
			expect(layer.top).equal(65);
			expect(layer.right).equal(243);
			expect(layer.bottom).equal(133);
		});

		it('positions the layer at given left/top offsets', () => {
			const psd: Psd = {
				width: 300,
				height: 200,
				children: [
					{
						name: 'test',
						left: 50,
						top: 30,
						canvas: fullImage,
					},
				],
			};

			const result = writeAndRead(psd);

			const layer = result.children![0];
			compareCanvases(fullImage, layer.canvas, 'left-top-layer-image.png');
			expect(layer.left).equal(50);
			expect(layer.top).equal(30);
			expect(layer.right).equal(350);
			expect(layer.bottom).equal(230);
		});

		it('ignores right/bottom values', () => {
			const psd: Psd = {
				width: 300,
				height: 200,
				children: [
					{
						name: 'test',
						right: 200,
						bottom: 100,
						canvas: fullImage,
					},
				],
			};

			const result = writeAndRead(psd);

			const layer = result.children![0];
			compareCanvases(fullImage, layer.canvas, 'cropped-layer-image.png');
			expect(layer.left).equal(0);
			expect(layer.top).equal(0);
			expect(layer.right).equal(300);
			expect(layer.bottom).equal(200);
		});

		it('ignores larger right/bottom values', () => {
			const psd: Psd = {
				width: 300,
				height: 200,
				children: [
					{
						name: 'test',
						right: 400,
						bottom: 250,
						canvas: fullImage,
					},
				],
			};

			const result = writeAndRead(psd);

			const layer = result.children![0];
			compareCanvases(fullImage, layer.canvas, 'padded-layer-image.png');
			expect(layer.left).equal(0);
			expect(layer.top).equal(0);
			expect(layer.right).equal(300);
			expect(layer.bottom).equal(200);
		});

		it('ignores right/bottom values if they do not match canvas size', () => {
			const psd: Psd = {
				width: 300,
				height: 200,
				children: [
					{
						name: 'test',
						left: 50,
						top: 50,
						right: 50,
						bottom: 50,
						canvas: fullImage,
					},
				],
			};

			const result = writeAndRead(psd);

			const layer = result.children![0];
			compareCanvases(fullImage, layer.canvas, 'empty-layer-image.png');
			expect(layer.left).equal(50);
			expect(layer.top).equal(50);
			expect(layer.right).equal(350);
			expect(layer.bottom).equal(250);
		});

		it('ignores right/bottom values if they amount to negative size', () => {
			const psd: Psd = {
				width: 300,
				height: 200,
				children: [
					{
						name: 'test',
						left: 50,
						top: 50,
						right: 0,
						bottom: 0,
						canvas: fullImage,
					},
				],
			};

			const result = writeAndRead(psd);

			const layer = result.children![0];
			compareCanvases(fullImage, layer.canvas, 'empty-layer-image.png');
			expect(layer.left).equal(50);
			expect(layer.top).equal(50);
			expect(layer.right).equal(350);
			expect(layer.bottom).equal(250);
		});
	});

	it('placedLayer with transform', () => {
		const w = 300;
		const h = 200;
		const psd: Psd = {
			width: 1000,
			height: 1000,
			canvas: createCanvas(1000, 1000),
			children: [
				{
					name: 'canvas.png',
					left: 200,
					top: 200,
					canvas: createCanvas(600, 600),
					placedLayer: {
						id: '20953ddb-9391-11ec-b4f1-c15674f50bc4',
						placed: 'aaa',
						type: 'raster',
						transform: [200, 200, 800, 200, 800, 800, 200, 800],
						width: w,
						height: h,
					},
				},
			],
			linkedFiles: [
				{
					id: '20953ddb-9391-11ec-b4f1-c15674f50bc4',
					name: 'canvas.png',
					data: fs.readFileSync(path.join('test', 'write', 'simple', 'canvas.png')),
				},
			],
		};

		const buffer = writePsdBuffer(psd);
		fs.writeFileSync(path.join(resultsFilesPath, `placedLayer-with-transform.psd`), buffer);

		const psd2 = readPsdBuffer(buffer, { throwForMissingFeatures: true });
		const layer = psd2.children![0];
		expect(layer.left).equal(200);
		expect(layer.top).equal(200);
		expect(layer.right).equal(800);
		expect(layer.bottom).equal(800);
		expect(layer.placedLayer!.id).equal('20953ddb-9391-11ec-b4f1-c15674f50bc4');
		expect(layer.placedLayer!.placed).equal('aaa');
		expect(layer.placedLayer!.type).equal('raster');
		expect(layer.placedLayer!.transform).eql([200, 200, 800, 200, 800, 800, 200, 800]);
		expect(layer.placedLayer!.width).equal(w);
		expect(layer.placedLayer!.height).equal(h);
		expect(psd2.linkedFiles!.length).equal(1);
		expect(psd2.linkedFiles![0].id).equal('20953ddb-9391-11ec-b4f1-c15674f50bc4');
		expect(Array.from(psd2.linkedFiles![0].data!)).eql(Array.from(psd.linkedFiles![0].data!));
	});

	it.skip('vectorMaskFeather', () => {
		const psd: Psd = {
			width: 821,
			height: 523,
			children: [
				{
					name: 'Circle',
					mask: { fromVectorData: true, vectorMaskFeather: 5 },
					vectorFill: { type: 'color', color: { r: 0, g: 0, b: 255 } },
					vectorMask: {
						paths: [
							{
								fillRule: 'even-odd',
								open: true,
								operation: 'combine',
								knots: [
									{ points: [78, 162.1389086942608, 78, 124.02013999999997, 78, 85.90136716453082], linked: false },
									{ points: [108.90136716453082, 55, 147.02013999999997, 55, 185.13890869426086, 55], linked: false },
									{ points: [216.04027999999994, 85.90136716453082, 216.04027999999994, 124.02013999999997, 216.04027999999994, 162.1389086942608], linked: false },
									{ points: [185.13890869426086, 193.04028, 147.02013999999997, 193.04028, 108.90136716453082, 193.04028], linked: false },
								],
							},
						],
					},
				},
				{
					name: 'Image',
					left: 296,
					top: 271,
					right: 476,
					bottom: 361,
					canvas: loadCanvasFromFile('test/gradient.png'),
				},
			],
		};

		const buffer = writePsdBuffer(psd);
		fs.writeFileSync(path.join(resultsFilesPath, `vectorMaskFeather.psd`), buffer);
		fs.writeFileSync(path.join(resultsFilesPath, `vectorMaskFeather.bin`), buffer);

		const psd2 = readPsdBuffer(buffer, { throwForMissingFeatures: true, logMissingFeatures: true });
		if (0) console.log(require('util').inspect(psd2, false, 99, false), 'utf8');
	});

	// fs.readdirSync(writeFilesPath).filter(f => /float-size/.test(f)).forEach(f => {
	fs.readdirSync(writeFilesPath).filter(f => !/pattern/.test(f)).forEach(f => {
		it(`writes PSD file (${f})`, () => {
			const compress = f.includes('-compress');

			const basePath = path.join(writeFilesPath, f);
			const psd = loadPsdFromJSONAndPNGFiles(basePath);

			const before = JSON.stringify(psd, replacer);
			const buffer = writePsdBuffer(psd, {
				generateThumbnail: false,
				trimImageData: true,
				logMissingFeatures: true,
				compress,
				log: (...args: any[]) => console.log(`[${f}]`, ...args),
			});
			const after = JSON.stringify(psd, replacer);

			expect(before).equal(after, 'psd object mutated');

			const resultsDir = path.join(resultsFilesPath, 'write', f);
			fs.mkdirSync(resultsDir, { recursive: true });
			fs.writeFileSync(path.join(resultsDir, `expected.psd`), buffer);
			// fs.writeFileSync(path.join(resultsDir, `expected.bin`), buffer); // TEMP

			const reader = createReader(buffer.buffer, buffer.byteOffset, buffer.byteLength);
			const result = readPsd(reader, { skipLayerImageData: true, logMissingFeatures: true, throwForMissingFeatures: true });
			fs.writeFileSync(path.join(resultsDir, `composite.png`), result.canvas!.toBuffer());
			//compareCanvases(psd.canvas, result.canvas, 'composite image');

			const expected = fs.readFileSync(path.join(basePath, 'expected.psd'));
			compareBuffers(buffer, expected, `ArrayBufferPsdWriter`, 0);
		});
	});

	it.skip('test', () => {
		const canvas = createCanvas(5000, 5000);
		const context = canvas.getContext('2d')!;
		context.fillStyle = 'pink';
		context.fillRect(0, 0, canvas.width, canvas.height);

		const canvas2 = createCanvas(300, 200);
		const context2 = canvas2.getContext('2d')!;
		context2.fillStyle = 'orange';
		context2.fillRect(0, 0, canvas.width, canvas.height);

		const canvas3 = createCanvas(300, 200);
		const context3 = canvas3.getContext('2d')!;
		context3.fillStyle = 'red';
		context3.fillRect(0, 0, canvas.width, canvas.height);

		const psd: Psd = {
			width: 5000,
			height: 5000,
			canvas: canvas,
			children: [
				{
					name: 'bg',
					canvas: canvas3,
				},
			],
			imageResources: {
				thumbnail: canvas2,
			},
		};

		const buffer = writePsdBuffer(psd, { generateThumbnail: false });
		fs.writeFileSync(path.join(resultsFilesPath, `thumb_test.psd`), buffer);
	});

	describe('RLE buffer bounds for narrow images', () => {
		for (const psb of [false, true]) {
			for (const alpha of [false, true]) {
				for (const [width, height] of [[1, 1], [1, 100], [2, 100], [3, 100], [100, 1], [129, 3]]) {
					it(`round-trips ${width}x${height} ${alpha ? 'RGBA' : 'RGB'} composite and layer (psb: ${psb})`, () => {
						const imageData = createPixels(width, height, alpha, width * 1000 + height);
						const layerData = createPixels(width, height, alpha, width * 7 + height * 3);
						const psd: Psd = {
							width, height,
							imageData: imageData as ImageData,
							children: [
								{ name: 'background', imageData: createPixels(width, height, false, 5) as ImageData },
								{ name: 'layer', imageData: layerData as ImageData },
							],
						};

						const buffer = writePsdUint8Array(psd, { psb });
						const result = readPsdBuffer(buffer, { useImageData: true });

						expect(result.width).equal(width);
						expect(result.height).equal(height);
						expect(bytes(result.imageData!.data)).eql(bytes(imageData.data));
						expect(bytes(result.children![0].imageData!.data)).eql(bytes(psd.children![0].imageData!.data));
						expect(bytes(result.children![1].imageData!.data)).eql(bytes(layerData.data));
					});
				}
			}
		}

		it('round-trips layer mask on narrow layer', () => {
			const mask = createPixels(1, 100, false, 3);
			const psd: Psd = {
				width: 1, height: 100,
				children: [{ name: 'layer', imageData: createPixels(1, 100, true, 4) as ImageData, mask: { imageData: mask as ImageData } }],
			};

			const result = readPsdBuffer(writePsdUint8Array(psd, { psb: true }), { useImageData: true });
			const expected: number[] = [];
			for (let i = 0; i < mask.data.length; i += 4) expected.push(mask.data[i], mask.data[i], mask.data[i], 255);

			expect(bytes(result.children![0].mask!.imageData!.data)).eql(expected);
		});

		it('computes exact worst-case RLE size', () => {
			expect(getRLEChannelBound(1, 1, false)).equal(1 * (2 + 1 + 1));
			expect(getRLEChannelBound(2, 10, false)).equal(10 * (2 + 2 + 1));
			expect(getRLEChannelBound(128, 1, true)).equal(4 + 128 + 1);
			expect(getRLEChannelBound(129, 1, false)).equal(2 + 129 + 2);
		});
	});

	describe('writePattern', () => {
		for (const [w, h] of [[128, 2000], [1, 100], [2, 50], [129, 7]]) {
			it(`round-trips ${w}x${h} noise pattern`, () => {
				// opaque, readPattern does not read the alpha channel
				const data = new Uint8Array(createPixels(w, h, false, w + h).data.buffer);
				const pattern: PatternInfo = { id: 'id', name: 'noise', x: 0, y: 0, bounds: { x: 0, y: 0, w, h }, data };

				const writer = createWriter();
				writePattern(writer, pattern);
				const result = readPattern(createReader(getWriterBuffer(writer)));

				expect(result.bounds).eql(pattern.bounds);
				expect(Array.from(result.data)).eql(Array.from(data));
			});
		}
	});

	describe('layer mask parameters', () => {
		function roundTripMask(maskParams: Partial<LayerMaskData>, realMask = false) {
			const psd: Psd = {
				width: 10, height: 10,
				children: [{
					name: 'layer',
					imageData: createPixels(10, 10, true, 1) as ImageData,
					mask: { top: 0, left: 0, imageData: createPixels(10, 10, false, 2) as ImageData, ...maskParams },
					realMask: realMask ? { top: 1, left: 1, imageData: createPixels(5, 5, false, 3) as ImageData, defaultColor: 255 } : undefined,
				}],
			};

			return readPsdBuffer(writePsdUint8Array(psd), { useImageData: true }).children![0];
		}

		it('round-trips user and vector mask feather without real mask', () => {
			const layer = roundTripMask({ userMaskFeather: 2.5, vectorMaskFeather: 1.5 });

			expect(layer.mask!.userMaskFeather).equal(2.5);
			expect(layer.mask!.vectorMaskFeather).equal(1.5);
			expect(layer.realMask).undefined;
		});

		it('round-trips mask densities and one feather', () => {
			const layer = roundTripMask({ userMaskDensity: 0.4, vectorMaskDensity: 0.6, userMaskFeather: 3 });

			expect(layer.mask!.userMaskDensity).closeTo(0.4, 0.01);
			expect(layer.mask!.vectorMaskDensity).closeTo(0.6, 0.01);
			expect(layer.mask!.userMaskFeather).equal(3);
			expect(layer.realMask).undefined;
		});

		it('round-trips all mask parameters without real mask', () => {
			const layer = roundTripMask({ userMaskDensity: 0.4, userMaskFeather: 2.5, vectorMaskDensity: 0.6, vectorMaskFeather: 1.5 });

			expect(layer.mask!.userMaskDensity).closeTo(0.4, 0.01);
			expect(layer.mask!.userMaskFeather).equal(2.5);
			expect(layer.mask!.vectorMaskDensity).closeTo(0.6, 0.01);
			expect(layer.mask!.vectorMaskFeather).equal(1.5);
			expect(layer.realMask).undefined;
			expect(bytes(layer.imageData!.data)).eql(bytes(createPixels(10, 10, true, 1).data));
		});

		// returns lengths of layer mask data sections of all layer records
		function getMaskDataLengths(buffer: Uint8Array) {
			const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
			let offset = 26;
			offset += 4 + view.getUint32(offset); // color mode data
			offset += 4 + view.getUint32(offset); // image resources
			offset += 4 + 4; // layer and mask info length, layer info length
			const count = Math.abs(view.getInt16(offset));
			offset += 2;
			const lengths: number[] = [];

			for (let i = 0; i < count; i++) {
				offset += 16; // bounds
				offset += 2 + view.getUint16(offset) * 6; // channels
				offset += 4 + 4 + 4; // signature, blend mode, opacity, clipping, flags, filler
				const extraLength = view.getUint32(offset);
				lengths.push(view.getUint32(offset + 4));
				offset += 4 + extraLength;
			}

			return lengths;
		}

		it('pads layer mask data to multiple of 4 bytes', () => {
			const cases: [Partial<LayerMaskData>, boolean, number][] = [
				[{}, false, 20],
				[{}, true, 36],
				[{ userMaskFeather: 1 }, false, 28],
				[{ userMaskFeather: 1, vectorMaskFeather: 1 }, false, 36],
				[{ userMaskDensity: 0.5, userMaskFeather: 1, vectorMaskDensity: 0.5, vectorMaskFeather: 1 }, false, 40],
				[{ userMaskDensity: 0.5, userMaskFeather: 1, vectorMaskDensity: 0.5, vectorMaskFeather: 1 }, true, 56],
			];

			for (const [params, realMask, expected] of cases) {
				const psd: Psd = {
					width: 10, height: 10,
					children: [{
						imageData: createPixels(10, 10, true, 1) as ImageData,
						mask: { top: 0, left: 0, imageData: createPixels(10, 10, false, 2) as ImageData, ...params },
						realMask: realMask ? { top: 1, left: 1, imageData: createPixels(5, 5, false, 3) as ImageData } : undefined,
					}],
				};
				expect(getMaskDataLengths(writePsdUint8Array(psd)), JSON.stringify(params)).eql([expected]);
			}
		});

		it('writes layer mask data with the same size as photoshop', () => {
			const src = fs.readFileSync(path.join(__dirname, '..', '..', 'test', 'read-write', 'masks', 'src.psd'));
			const psd = readPsdBuffer(src, { useImageData: true });
			const output = writePsdUint8Array(psd);
			expect(getMaskDataLengths(output)).eql(getMaskDataLengths(src));
		});

		it('round-trips all mask parameters with real mask', () => {
			const layer = roundTripMask({ userMaskDensity: 0.4, userMaskFeather: 2.5, vectorMaskDensity: 0.6, vectorMaskFeather: 1.5 }, true);

			expect(layer.mask!.userMaskFeather).equal(2.5);
			expect(layer.mask!.vectorMaskFeather).equal(1.5);
			expect(layer.realMask).eql({
				top: 1, left: 1, bottom: 6, right: 6, defaultColor: 255,
				positionRelativeToLayer: false, disabled: false, fromVectorData: false,
				imageData: layer.realMask!.imageData,
			});
		});
	});

	describe('bit depth verification', () => {
		it('accepts 8-bit image data from another realm', () => {
			const data = vm.runInNewContext('new Uint8ClampedArray(4 * 4 * 4)');
			expect(data instanceof Uint8ClampedArray).false;
			const psd: Psd = { width: 4, height: 4, imageData: { width: 4, height: 4, data } };
			expect(() => writePsdUint8Array(psd)).not.throw();
		});

		it('rejects Uint32Array composite image data', () => {
			const psd: Psd = { width: 2, height: 2, imageData: { width: 2, height: 2, data: new Uint32Array(16) } as any };
			expect(() => writePsdUint8Array(psd)).throw(/imageData has incorrect bitDepth/);
		});

		it('rejects Uint32Array realMask image data', () => {
			const psd: Psd = {
				width: 2, height: 2,
				children: [{ realMask: { imageData: { width: 2, height: 2, data: new Uint32Array(16) } as any } }],
			};
			expect(() => writePsdUint8Array(psd)).throw(/realMask imageData has incorrect bitDepth/);
		});

		it('converts 16 and 32 bit image data to document bit depth', () => {
			const data16 = new Uint16Array([0, 0x8080, 0xffff, 0xffff, 0x1010, 0x2020, 0x3030, 0xffff]);
			const data32 = new Float32Array([0, Math.pow(128 / 255, 2.2), 1, 1, 0.5, 0.5, 0.5, 1]);
			const psd: Psd = {
				width: 2, height: 1,
				imageData: { width: 2, height: 1, data: data16 },
				children: [{ imageData: { width: 2, height: 1, data: data32 } }],
			};
			const result = readPsdBuffer(writePsdBuffer(psd), { useImageData: true });
			expect(Array.from(result.imageData!.data)).eql([0, 128, 255, 255, 16, 32, 48, 255]);
			expect(Array.from(result.children![0].imageData!.data)).eql([0, 128, 255, 255, 186, 186, 186, 255]);
		});

		it('does not darken semi-transparent pixels of composite image', () => {
			// white and colored pixel for each alpha value
			const data = new Uint8ClampedArray(256 * 2 * 4);
			for (let alpha = 0; alpha < 256; alpha++) {
				data.set([255, 255, 255, alpha], alpha * 4);
				data.set([200, 100, 50, alpha], (256 + alpha) * 4);
			}
			const save = (imageData: PixelData) =>
				readPsdBuffer(writePsdBuffer({ width: 256, height: 2, imageData }), { useImageData: true }).imageData!;
			const first = save({ width: 256, height: 2, data });
			expect(bytes(first.data).slice(0, 256 * 4)).eql(bytes(data).slice(0, 256 * 4));
			const second = save(first);
			expect(bytes(second.data)).eql(bytes(first.data));
		});

		it('accepts Uint8Array image data', () => {
			const psd: Psd = { width: 2, height: 2, imageData: { width: 2, height: 2, data: new Uint8Array(16) } as any };
			expect(() => writePsdUint8Array(psd)).not.throw();
		});
	});

	describe('color modes and bit depths', () => {
		function testData(width: number, height: number, max: number, ArrayType: any, alpha = true): PixelData {
			const data: PixelArray = new ArrayType(width * height * 4);
			for (let i = 0; i < data.length; i++) {
				const v = ((i * 37) % 101) / 100;
				data[i] = (i % 4 === 3 && !alpha) ? max : (max === 1 ? v : Math.round(v * max));
			}
			return { width, height, data };
		}

		function roundTrip(psd: Psd, options: WriteOptions = {}) {
			return readPsdBuffer(writePsdBuffer(psd, options), { useImageData: true, throwForMissingFeatures: true, skipThumbnail: true });
		}

		for (const bitsPerChannel of [16, 32]) {
			for (const psb of [false, true]) {
				it(`writes ${bitsPerChannel}bit RGB document${psb ? ' (PSB)' : ''}`, () => {
					const [max, ArrayType] = bitsPerChannel === 16 ? [0xffff, Uint16Array] : [1, Float32Array];
					const layerData = testData(5, 3, max, ArrayType);
					const maskData = testData(2, 2, max, ArrayType, false);
					for (let i = 0; i < maskData.data.length; i += 4) maskData.data[i + 1] = maskData.data[i + 2] = maskData.data[i];
					const imageData = testData(4, 4, max, ArrayType);
					const psd: Psd = {
						width: 4, height: 4, bitsPerChannel, imageData,
						children: [
							{ name: 'a', left: 1, top: 1, imageData: layerData, mask: { left: 0, top: 0, imageData: maskData } },
							{ name: 'b', children: [{ name: 'c' }] },
						],
					};
					const result = roundTrip(psd, { psb });

					expect(result.bitsPerChannel).equal(bitsPerChannel);
					expect(result.children!.map(c => c.name)).eql(['a', 'b']);
					expect(result.children![1].children![0].name).equal('c');
					expect(Array.from(result.children![0].imageData!.data)).eql(Array.from(layerData.data));
					expect(Array.from(result.children![0].mask!.imageData!.data)).eql(Array.from(maskData.data));
					// composite with transparency, colors are blended with white
					expect(result.imageData!.data.length).equal(imageData.data.length);
					for (let i = 3; i < imageData.data.length; i += 4) expect(result.imageData!.data[i]).equal(imageData.data[i]);
				});
			}
		}

		it('writes HDR toning color mode data for 32bit documents', () => {
			const buffer = Buffer.from(writePsdBuffer({ width: 1, height: 1, bitsPerChannel: 32 }));
			expect(buffer.readUInt32BE(26)).equal(110);
			expect(buffer.toString('latin1', 30, 34)).equal('hdrt');
		});

		for (const bitsPerChannel of [8, 16, 32]) {
			it(`writes ${bitsPerChannel}bit grayscale document`, () => {
				const [max, ArrayType] = bitsPerChannel === 8 ? [255, Uint8ClampedArray] : (bitsPerChannel === 16 ? [0xffff, Uint16Array] : [1, Float32Array]);
				const data = testData(5, 3, max, ArrayType);
				for (let i = 0; i < data.data.length; i += 4) data.data[i + 1] = data.data[i + 2] = data.data[i];
				const imageData = testData(3, 3, max, ArrayType, false);
				for (let i = 0; i < imageData.data.length; i += 4) imageData.data[i + 1] = imageData.data[i + 2] = imageData.data[i];
				const result = roundTrip({
					width: 3, height: 3, colorMode: ColorMode.Grayscale, bitsPerChannel, imageData,
					children: [{ name: 'a', imageData: data }],
				});
				expect(result.colorMode).equal(ColorMode.Grayscale);
				expect(result.channels).equal(1);
				expect(Array.from(result.children![0].imageData!.data)).eql(Array.from(data.data));
				expect(Array.from(result.imageData!.data)).eql(Array.from(imageData.data));
			});
		}

		for (const bitsPerChannel of [8, 16]) {
			it(`writes ${bitsPerChannel}bit CMYK document`, () => {
				const max = bitsPerChannel === 8 ? 255 : 0xffff;
				// colors converted from CMYK are in gamut, they should convert back without significant changes
				const rgb = [0, 0, 0];
				const data = bitsPerChannel === 8 ? new Uint8ClampedArray(4 * 4 * 4) : new Uint16Array(4 * 4 * 4);
				for (let i = 0; i < 16; i++) {
					cmykToRgbValues((i % 4) / 3, ((i >> 2) % 4) / 3, (i % 3) / 2, (i % 5) / 4, rgb);
					for (let j = 0; j < 3; j++) data[i * 4 + j] = Math.round(clamp(rgb[j], 0, 255) * max / 255);
					data[i * 4 + 3] = i < 8 ? max : Math.round(max / 2);
				}
				const imageData = { width: 4, height: 4, data };
				const result = roundTrip({ width: 4, height: 4, colorMode: ColorMode.CMYK, bitsPerChannel, children: [{ name: 'a', imageData }] });
				expect(result.colorMode).equal(ColorMode.CMYK);
				const resultData = result.children![0].imageData!.data;
				for (let i = 0; i < data.length; i++) {
					expect(Math.abs(resultData[i] - data[i]), `value ${i}`).lessThan(max * 3 / 255);
				}
			});
		}

		it('converts RGB colors to CMYK (inverse of CMYK to RGB conversion)', () => {
			const cmyk = [0, 0, 0, 0], rgb = [0, 0, 0];
			for (const source of [[0, 0, 0, 0], [0.3, 0.2, 0.2, 0.1], [0.8, 0.4, 0, 0], [0.1, 0.7, 0.9, 0.2], [0.5, 0.5, 0.5, 0.9]]) {
				cmykToRgbValues(source[0], source[1], source[2], source[3], rgb);
				const color = rgb.map(v => clamp(v, 0, 255) / 255);
				rgbToCmykValues(color[0], color[1], color[2], cmyk);
				cmykToRgbValues(cmyk[0], cmyk[1], cmyk[2], cmyk[3], rgb);
				for (let i = 0; i < 3; i++) expect(Math.abs(clamp(rgb[i], 0, 255) / 255 - color[i])).lessThan(0.01);
			}
		});

		it('writes indexed document', () => {
			const palette = [{ r: 255, g: 0, b: 0 }, { r: 0, g: 255, b: 0 }, { r: 0, g: 0, b: 255 }, { r: 10, g: 20, b: 30 }];
			const data = new Uint8ClampedArray(4 * 2 * 4);
			[0, 1, 2, 3, 2, 1, 0, 3].forEach((index, i) => {
				const color = i === 7 ? { r: 12, g: 19, b: 31 } : palette[index]; // last color is closest to the palette color
				data.set([color.r, color.g, color.b, 255], i * 4);
			});
			const result = roundTrip({ width: 4, height: 2, colorMode: ColorMode.Indexed, palette, imageData: { width: 4, height: 2, data } });
			expect(result.colorMode).equal(ColorMode.Indexed);
			expect(result.palette!.slice(0, 4)).eql(palette);
			expect(result.children).undefined;
			const expected = Array.from(data);
			expected.splice(28, 3, 10, 20, 30);
			expect(Array.from(result.imageData!.data)).eql(expected);
		});

		it('writes bitmap document', () => {
			const data = new Uint8ClampedArray(10 * 2 * 4);
			for (let i = 0; i < 20; i++) data.set(i % 3 ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4);
			const result = roundTrip({ width: 10, height: 2, colorMode: ColorMode.Bitmap, imageData: { width: 10, height: 2, data } });
			expect(result.colorMode).equal(ColorMode.Bitmap);
			expect(result.bitsPerChannel).equal(1);
			expect(Array.from(result.imageData!.data)).eql(Array.from(data));
		});

		it('throws for unsupported color modes and bit depths', () => {
			expect(() => writePsdBuffer({ width: 1, height: 1, colorMode: ColorMode.Lab })).throw(/Lab color mode is not supported for writing/);
			expect(() => writePsdBuffer({ width: 1, height: 1, colorMode: ColorMode.CMYK, bitsPerChannel: 32 })).throw(/bitsPerChannel 32 is not supported/);
			expect(() => writePsdBuffer({ width: 1, height: 1, bitsPerChannel: 1 })).throw(/bitsPerChannel 1 is not supported/);
			expect(() => writePsdBuffer({ width: 1, height: 1, colorMode: ColorMode.Indexed, palette: [], children: [{}] })).throw(/Layers are not supported/);
			expect(() => writePsdBuffer({ width: 1, height: 1, colorMode: ColorMode.Indexed })).throw(/Missing color palette/);
		});

		it('writes RLE compressed rows of bytes', () => {
			const rows = [[1, 1, 1, 1, 2, 3, 4, 4, 5], [7, 7, 8, 9, 9, 9, 10, 11, 11], new Array(9).fill(3)];
			const bytes = new Uint8Array(([] as number[]).concat(...rows));
			for (const large of [false, true]) {
				const encoded = writeDataRLEBytes(bytes, 9, 3, large);
				const decoded = new Uint8Array(27);
				readDataRLE(createReader(encoded.buffer, encoded.byteOffset, encoded.byteLength), { width: 9, height: 3, data: decoded }, 9, 3, 8, 1, [0], large);
				expect(Array.from(decoded)).eql(Array.from(bytes));
			}
		});

		it('writes zip compressed data with prediction', () => {
			const tests: [any, number][] = [
				[new Uint8Array([0, 255, 3, 2, 200, 100, 5, 5]), 8],
				[new Uint16Array([0, 65535, 3, 2, 50000, 100, 5, 5]), 16],
				[new Float32Array([0, 1, 0.25, -1, 100, 0.5, 3, 3]), 32],
			];
			for (const [values, bitDepth] of tests) {
				const pixels = { width: 4, height: 2, data: new values.constructor(8) };
				readDataZip(writeDataZipWithPrediction(values, 4, 2), pixels, 4, 2, bitDepth, 1, 0, true);
				expect(Array.from(pixels.data), `${bitDepth}bit`).eql(Array.from(values));
			}
		});
	});

	describe('thumbnail', () => {
		for (const [width, height] of [[2000, 1], [1, 2000]]) {
			it(`generates thumbnail for extreme aspect ratio ${width}x${height}`, () => {
				const canvas = createCanvas(width, height);
				const psd: Psd = { width, height, canvas };
				const result = readPsdBuffer(writePsdUint8Array(psd, { generateThumbnail: true }), { useRawThumbnail: true });
				const thumb = result.imageResources!.thumbnailRaw!;

				expect(thumb.width).greaterThan(0);
				expect(thumb.height).greaterThan(0);
			});
		}
	});

	describe('writePsdBuffer', () => {
		it('returns buffer that is not larger than the file', () => {
			// large enough to not use node's buffer pool
			const buffer = writePsdBuffer({ width: 200, height: 200, imageData: createPixels(200, 200, false) as ImageData });
			expect(buffer.length).greaterThan(Buffer.poolSize >>> 1);
			expect(buffer.buffer.byteLength).equal(buffer.length);
		});

		it('does not grow writer buffer much past the size of the file', () => {
			// composite image reserves worst case RLE size in the writer buffer
			const data = writePsdUint8Array({ width: 300, height: 300, imageData: createPixels(300, 300, false) as ImageData });
			expect(data.buffer.byteLength).lessThan(data.byteLength * 1.1);
		});
	});

	describe('global layer mask info', () => {
		it('writes opacity in 0-100 range', () => {
			for (const [opacity, expected] of [[0.5, 50], [1, 100], [0, 0], [2, 100], [-1, 0], [0.333, 33]]) {
				const psd: Psd = {
					width: 1, height: 1,
					globalLayerMaskInfo: {
						overlayColorSpace: 0x1234, colorSpace1: 0x5678, colorSpace2: 0x9abc, colorSpace3: 0xdef0, colorSpace4: 0x4321,
						opacity, kind: 128,
					},
				};
				const buffer = writePsdUint8Array(psd);
				const index = findBytes(buffer, [0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0, 0x43, 0x21]);
				expect(index).greaterThan(0);
				expect((buffer[index + 10] << 8) | buffer[index + 11], `opacity ${opacity}`).equal(expected);
				expect(buffer[index + 12]).equal(128);

				// reader keeps the other values
				const result = readPsdBuffer(buffer).globalLayerMaskInfo!;
				expect(result.colorSpace4).equal(0x4321);
				expect(result.kind).equal(128);
			}
		});
	});

	describe('fixes', () => {
		function testImageData(width: number, height: number): PixelData {
			const data = new Uint8ClampedArray(width * height * 4);
			for (let i = 0; i < data.length; i++) data[i] = (i * 37) & 0xff;
			return { width, height, data };
		}

		it('re-encodes layer raw data read from PSB when writing PSD', () => {
			const imageData = testImageData(5, 3);
			const psb = writePsdBuffer({ width: 8, height: 8, children: [{ name: 'a', left: 1, top: 2, imageData }] }, { psb: true });
			const raw = readPsdBuffer(psb, { useRawData: true, skipCompositeImageData: true, skipThumbnail: true });
			expect(raw.children![0].rawData!.large).true;

			const psd = writePsdBuffer(raw);
			const result = readPsdBuffer(psd, { useImageData: true, skipCompositeImageData: true, skipThumbnail: true });
			expect(Array.from(result.children![0].imageData!.data)).eql(Array.from(imageData.data));
		});

		it('writes real mask as the main mask if layer has no other mask', () => {
			const imageData = testImageData(3, 3);
			const buffer = writePsdBuffer({
				width: 8, height: 8,
				children: [{ name: 'a', imageData: testImageData(4, 4), realMask: { left: 1, top: 1, imageData, defaultColor: 255 } }],
			});
			const layer = readPsdBuffer(buffer, { useImageData: true, skipCompositeImageData: true, skipThumbnail: true }).children![0];
			expect(layer.realMask).undefined;
			expect(layer.mask).include({ left: 1, top: 1, right: 4, bottom: 4, defaultColor: 255 });
		});

		it('writes real mask as the main mask if layer with raw data has no other mask', () => {
			const imageData = testImageData(3, 3);
			const buffer = writePsdBuffer({
				width: 8, height: 8,
				children: [{ name: 'a', imageData: testImageData(4, 4), mask: { left: 1, top: 1, imageData, defaultColor: 255 } }],
			});
			const raw = readPsdBuffer(buffer, { useRawData: true, skipCompositeImageData: true, skipThumbnail: true });
			const rawLayer = raw.children![0];
			rawLayer.realMask = rawLayer.mask;
			delete rawLayer.mask;

			const layer = readPsdBuffer(writePsdBuffer(raw), { useImageData: true, skipCompositeImageData: true, skipThumbnail: true }).children![0];
			expect(layer.mask).include({ left: 1, top: 1, right: 4, bottom: 4, defaultColor: 255 });
			expect(Array.from(layer.mask!.imageData!.data)).eql(Array.from(readPsdBuffer(buffer, { useImageData: true }).children![0].mask!.imageData!.data));
		});

		it('writes and reads cmyk colors with 0 representing 100% ink', () => {
			const writer = createWriter();
			writeColor(writer, { c: 255, m: 0, y: 51, k: 0 });
			const bytes = new Uint8Array(getWriterBuffer(writer));
			expect(Array.from(bytes)).eql([0, 2, 0, 0, 0xff, 0xff, 0xcc, 0xcc, 0xff, 0xff]);
			expect(readColor(createReader(bytes.buffer))).eql({ c: 255, m: 0, y: 51, k: 0 });
		});

		it('clamps out of range color values instead of wrapping them around', () => {
			const write = (color: Color) => {
				const writer = createWriter();
				writeColor(writer, color);
				return readColor(createReader(getWriterBuffer(writer)));
			};

			expect(write({ r: 256, g: -1, b: 128 })).eql({ r: 255, g: 0, b: 128 });
			expect(write({ fr: 1.5, fg: -0.5, fb: 1 })).eql({ r: 255, g: 0, b: 255 });
			expect(write({ h: 0, s: 1.5, b: -0.5 })).eql({ h: 0, s: 1, b: 0 });
			expect(write({ k: -1 })).eql({ k: 0 });
			expect((write({ l: 5, a: 0, b: 0 }) as any).l).greaterThan(1);
		});

		it('clamps out of range colors of guides, slices and palette', () => {
			const palette = [{ r: 300, g: -5, b: 127.6 }];
			const result = readPsdBuffer(writePsdBuffer({
				width: 1, height: 1, colorMode: ColorMode.Indexed, palette,
				imageData: { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 128, 255]) },
				imageResources: { gridAndGuidesInformation: { guides: [{ location: 0, direction: 'vertical', color: { r: 256, g: -1, b: 7 } }] } },
			}), { useImageData: true });
			expect(result.palette![0]).eql({ r: 255, g: 0, b: 128 });
			expect(result.imageResources!.gridAndGuidesInformation!.guides![0].color).eql({ r: 255, g: 0, b: 7 });

			const src = readPsdBuffer(fs.readFileSync(path.join('test', 'read', 'slices', 'src.psd')), { useRawData: true, skipThumbnail: true });
			const slice = src.imageResources!.slices![0].slices.find(s => s.backgroundColorType === 'color')!;
			slice.backgroundColor = { r: 256, g: -1, b: 7, a: 255 };
			const slices = readPsdBuffer(writePsdBuffer(src), { useRawData: true, skipThumbnail: true }).imageResources!.slices![0].slices;
			expect(slices.find(s => s.id === slice.id)!.backgroundColor).eql({ r: 255, g: 0, b: 7, a: 255 });
		});

		it('writes composite image from raw composite data (useRawData)', () => {
			const imageData = testImageData(5, 3);
			for (let i = 3; i < imageData.data.length; i += 4) imageData.data[i] = 255; // opaque, transparent composite is not stored exactly
			const buffer = writePsdBuffer({ width: 5, height: 3, imageData, children: [{ name: 'a' }] });
			const raw = readPsdBuffer(buffer, { useRawData: true, skipThumbnail: true });
			expect(raw.imageData).undefined;
			expect(raw.rawCompositeData).not.undefined;

			const expected = readPsdBuffer(buffer, { useImageData: true, skipThumbnail: true }).imageData!;
			const result = readPsdBuffer(writePsdBuffer(raw), { useImageData: true, skipThumbnail: true }).imageData!;
			expect(Array.from(result.data)).eql(Array.from(expected.data));
		});

		it('does not write color palette (color mode data) to RGB file', () => {
			const psd = readPsdBuffer(fs.readFileSync(path.join('test', 'read', 'indexed', 'src.psd')), { skipThumbnail: true });
			expect(psd.palette).not.undefined;

			const buffer = Buffer.from(writePsdBuffer({ ...psd, colorMode: ColorMode.RGB }));
			expect(buffer.readUInt16BE(24)).equal(3); // RGB color mode
			expect(buffer.readUInt32BE(26)).equal(0); // color mode data length
		});
	});

	describe('descriptor fields', () => {
		const guid = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
		const textState: LayerStateText = {
			warp: { style: 'wave', value: 10, perspective: 0, perspectiveOther: 0, rotate: 'vertical' },
			warpRect: [1, 2, 3, 4],
		};

		it('writes layer comp settings', () => {
			const settings: NonNullable<Layer['comps']>['settings'][0] = {
				compList: [5],
				enabled: true,
				offset: { x: 3, y: -4 },
				vectorMaskOffset: { x: 7, y: 8 },
				blendMode: 'pass through',
				opacity: 0.5,
				fillOpacity: 0.25,
				blendInteriorElements: true,
				blendClippedElements: false,
				knockout: 'deep',
				effectsReferencePoint: { x: 1.5, y: 2.5 },
				text: textState,
				placedLayerCompId: -1,
			};
			const psd = writeAndRead({
				width: 8, height: 8,
				children: [{
					name: 'a',
					comps: {
						settings: [{
							...settings,
							effects: { stroke: [{ enabled: true, position: 'outside', fillType: 'color', blendMode: 'normal', opacity: 1, size: { units: 'Pixels', value: 3 }, color: { r: 255, g: 0, b: 0 } }] },
						}],
					},
				}],
			});
			const result = psd.children![0].comps!.settings[0];
			const { effects, ...rest } = result;
			expect(rest).eql(settings);
			expect(effects!.stroke![0].size).eql({ units: 'Pixels', value: 3 });
		});

		it('writes animation frame offsets, blend options and layer specific settings', () => {
			const frame: AnimationFrame = {
				frames: [1], enable: true, offset: { x: 1, y: -2 }, maskOffset: { x: 3, y: 4 }, vectorMaskOffset: { x: -5, y: 6 },
				blendMode: 'multiply', opacity: 0.5, fillOpacity: 0.75, knockout: 'shallow', text: textState, placedLayerCompId: 7,
			};
			const psd = writeAndRead({ width: 8, height: 8, children: [{ name: 'a', animationFrames: [frame] }] });
			expect(psd.children![0].animationFrames).eql([frame]);
		});

		it('writes animations active animation and frame global light', () => {
			const animations: Animations = {
				activeAnimation: 0,
				frames: [{ id: 1, delay: 0.5, dispose: 'auto', globalAngle: 120, globalAltitude: 30 }],
				animations: [{ id: 0, frames: [1], repeats: 0, activeFrame: 0 }],
			};
			const buffer = writePsdBuffer({ width: 8, height: 8, imageResources: { animations } });
			expect(buffer.indexOf('8BIMRoll')).not.equal(-1); // rollover states written like in Photoshop
			const psd = readPsdBuffer(buffer, { throwForMissingFeatures: true });
			expect(psd.imageResources!.animations).eql(animations);
		});

		it('writes layer comp expanded flag', () => {
			const layerComps = { list: [{ id: 1, name: 'comp', capturedInfo: 7, expanded: true }] };
			const psd = writeAndRead({ width: 8, height: 8, imageResources: { layerComps } });
			expect(psd.imageResources!.layerComps).eql(layerComps);
		});

		it('writes line and polygon shape origination', () => {
			const corners = [{ x: 1, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 4 }, { x: 1, y: 4 }];
			const keyDescriptorList = [
				{
					keyOriginType: 4,
					keyOriginLineStart: { x: 1, y: 2 },
					keyOriginLineEnd: { x: 5, y: 6 },
					keyOriginLineWeight: 1.5,
					keyOriginLineArrowStart: true,
					keyOriginLineArrowEnd: false,
					keyOriginLineArrowWidth: 3,
					keyOriginLineArrowLength: 4,
					keyOriginLineArrowConcavity: 10,
				},
				{
					keyOriginType: 8,
					keyOriginBoxCorners: corners,
					keyOriginPolySides: 5,
					keyOriginPolyCornerRadius: 2.5,
					keyOriginPolyStarRatio: 0.5,
					keyOriginPolyPreviousTightBoxCorners: corners,
					keyOriginPolyTrueRectCorners: corners,
					keyOriginPolyPixelHSF: 1,
				},
			];
			const psd = writeAndRead({ width: 8, height: 8, children: [{ name: 'a', vectorOrigination: { keyDescriptorList } }] });
			expect(psd.children![0].vectorOrigination!.keyDescriptorList).eql(keyDescriptorList);
		});

		it('writes pattern align and gradient aspect ratio and noise seed of vector content', () => {
			const psd = writeAndRead({
				width: 8, height: 8,
				children: [{
					name: 'a',
					vectorFill: {
						type: 'solid', style: 'linear', name: 'g', aspectRatio: 1.5, noisePreSeed: 1234,
						colorStops: [{ color: { r: 0, g: 0, b: 0 }, location: 0, midpoint: 50 }, { color: { r: 255, g: 255, b: 255 }, location: 1, midpoint: 50 }],
						opacityStops: [{ opacity: 1, location: 0, midpoint: 50 }, { opacity: 1, location: 1, midpoint: 50 }],
					},
					vectorStroke: { content: { type: 'pattern', name: 'p', id: guid, align: true } },
				}],
			});
			const layer = psd.children![0];
			expect(layer.vectorFill).include({ aspectRatio: 1.5, noisePreSeed: 1234 });
			expect(layer.vectorStroke!.content).include({ type: 'pattern', align: true });
		});

		it('writes text substitutes used flag, click point, text on path settings and vertical alignment', () => {
			const textOnPath = { type: 'TxTo', direction: 'TxCW', mirror: true };
			const psd = writeAndRead({
				width: 8, height: 8,
				children: [{ name: 'a', text: { text: 'a', substitutesUsed: true, clickPoint: { x: 1.5, y: 2 }, textOnPath, verticalAlignment: 1 } }],
			});
			expect(psd.children![0].text).include({ substitutesUsed: true, verticalAlignment: 1 });
			expect(psd.children![0].text!.clickPoint).eql({ x: 1.5, y: 2 });
			expect(psd.children![0].text!.textOnPath).eql(textOnPath);
		});

		it('writes smooth and corner points of effect contour', () => {
			const contour = { name: 'c', curve: [{ x: 0, y: 0, curved: true }, { x: 128, y: 200, curved: false }, { x: 255, y: 255 }] };
			const psd = writeAndRead({
				width: 8, height: 8,
				children: [{
					name: 'a',
					effects: {
						dropShadow: [{
							enabled: true, blendMode: 'multiply', color: { r: 0, g: 0, b: 0 }, opacity: 0.5, angle: 90,
							distance: { units: 'Pixels', value: 5 }, size: { units: 'Pixels', value: 5 }, contour,
						}],
					},
				}],
			});
			expect(psd.children![0].effects!.dropShadow![0].contour).eql(contour);
		});

		it('rounds fractional positions of layers and masks', () => {
			const imageData = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) };
			const position = { left: 0.57 * 100, top: -2.7 }; // left is 56.99999999999999
			const expected = { left: 57, top: -3, right: 59, bottom: -1 };
			const psd = writeAndRead({ width: 8, height: 8, children: [{ name: 'a', ...position, imageData, mask: { ...position, imageData } }] });
			const layer = psd.children![0];
			expect(layer).deep.include(expected);
			expect(layer.mask).deep.include(expected);
		});

		it('writes external linked file alias and placed layer imported flag', () => {
			const alias = '\x00\x01\x02\xffalias';
			const psd = writeAndRead({
				width: 8, height: 8,
				linkedFiles: [{ id: guid, name: 'a.png', linkedFile: { fileSize: 0, name: 'a.png', fullPath: 'file:///a.png', originalPath: '', relativePath: 'a.png', alias } }],
				children: [{ name: 'a', placedLayer: { id: guid, type: 'raster', transform: [0, 0, 8, 0, 8, 8, 0, 8], width: 8, height: 8, imported: true } }],
			});
			expect(psd.linkedFiles![0].linkedFile!.alias).equal(alias);
			expect(psd.children![0].placedLayer!.imported).true;
		});
	});
});

function replacer(key: string, value: any) {
	if (key === 'canvas') {
		return '<canvas>';
	} else {
		return value;
	}
}
