import { expect } from 'chai';
import './common';
import { Psd, Layer, Filter, ReadOptions, GradientMapAdjustment, PhotoFilterAdjustment, WriteOptions, Annotation } from '../psd';
import { readPsd, writePsdBuffer } from '../index';
import { infoHandlersMap, ExtendedWriteOptions } from '../additionalInfo';
import { createWriter, getWriterBuffer, writeUint16, writeUint32, writeUint8, writeSignature, writeInt32, writePascalString, writeColor, writeZeros, writeInt16, writeFloat64 } from '../psdWriter';
import { createReader, readUint32, readSignature, readUint8, skipBytes } from '../psdReader';
import { readVersionAndDescriptor, writeVersionAndDescriptor } from '../descriptor';

const readOpts: ReadOptions = { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true };

function roundTrip(psd: Psd, writeOptions: WriteOptions = {}, readOptions: ReadOptions = {}) {
	const buffer = writePsdBuffer(psd, writeOptions);
	return readPsd(buffer, { ...readOpts, ...readOptions });
}

function writeHandler(key: string, target: any, psd: Psd, options: Partial<ExtendedWriteOptions> = {}) {
	const writer = createWriter();
	const opts: ExtendedWriteOptions = { layerIds: new Set(), layerToId: new Map(), ...options };
	infoHandlersMap[key].write(writer, target, psd, opts);
	return getWriterBuffer(writer);
}

function readHandler(key: string, buffer: ArrayBuffer, psd: Psd = { width: 10, height: 10 }) {
	const reader = createReader(buffer);
	const target: any = {};
	const end = buffer.byteLength;
	infoHandlersMap[key].read(reader, target, () => end - reader.offset, psd, {} as any);
	return target;
}

const guid1 = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
const guid2 = '20953ddb-9391-11ec-b4f1-c15674f50bc5';

describe('additionalInfo', () => {
	it('round-trips brst without dropping the last value', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [{ name: 'a', channelBlendingRestrictions: [0, 2] }],
		});
		expect(psd.children![0].channelBlendingRestrictions).eql([0, 2]);
	});

	it('round-trips brst with single value', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [{ name: 'a', channelBlendingRestrictions: [1] }],
		});
		expect(psd.children![0].channelBlendingRestrictions).eql([1]);
	});

	it('writes FEid extra data per mask', () => {
		const masks: Layer['filterEffectsMasks'] = [
			{
				id: 'a', top: 0, left: 0, bottom: 2, right: 2, depth: 8,
				channels: [{ compressionMode: 0, data: new Uint8Array([1, 2, 3, 4]) }, undefined, undefined],
				extra: { top: 0, left: 0, bottom: 1, right: 1, compressionMode: 0, data: new Uint8Array([9]) },
			},
			{
				id: 'b', top: 0, left: 0, bottom: 2, right: 2, depth: 8,
				channels: [{ compressionMode: 0, data: new Uint8Array([5, 6, 7, 8]) }, undefined, undefined],
			},
		];
		const buffer = writeHandler('FEid', { filterEffectsMasks: masks }, { width: 10, height: 10 });
		const result = readHandler('FEid', buffer).filterEffectsMasks as Layer['filterEffectsMasks'];

		expect(result!.length).equal(2);
		expect(result![0].id).equal('a');
		expect(result![0].extra).not.undefined;
		expect(Array.from(result![0].extra!.data)).eql([9]);
		expect(result![1].id).equal('b');
		expect(result![1].extra).undefined;
		expect(Array.from(result![1].channels[0]!.data)).eql([5, 6, 7, 8]);
	});

	it('reads invalid external linked file time as unix epoch', () => {
		const linkedFile = { fileSize: 1, name: 'a.png', fullPath: 'file:///C:/a.png', originalPath: 'C:\a.png', relativePath: 'a.png' };
		const buffer = writePsdBuffer({ width: 10, height: 10, linkedFiles: [{ id: guid1, name: 'a.png', time: '2020-01-02T03:04:05.250Z', linkedFile }] });
		// year, month, day, hour and minute of the time
		const offset = buffer.indexOf(Buffer.from([0, 0, 0x07, 0xe4, 0, 2, 3, 4]));
		expect(offset).greaterThan(0);
		buffer.writeUInt32BE(0x7fffffff, offset); // out of range year
		const psd = readPsd(buffer, { ...readOpts, throwForMissingFeatures: true });
		expect(psd.linkedFiles![0].time).equal('1970-01-01T00:00:00.000Z');
	});

	it('round-trips external linked file (lnkE)', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			linkedFiles: [
				{
					id: guid1,
					name: 'external.png',
					time: '2020-01-02T03:04:05.250Z',
					linkedFile: {
						fileSize: 1234,
						name: 'external.png',
						fullPath: 'file:///C:/external.png',
						originalPath: 'C:\\external.png',
						relativePath: 'external.png',
					},
				},
				{
					id: guid2,
					name: 'embedded.png',
					data: new Uint8Array([1, 2, 3, 4, 5]),
				},
			],
		});

		expect(psd.linkedFiles!.length).equal(2);
		const embedded = psd.linkedFiles!.find(f => f.id === guid2)!;
		expect(Array.from(embedded.data!)).eql([1, 2, 3, 4, 5]);
		const external = psd.linkedFiles!.find(f => f.id === guid1)!;
		expect(external.time).equal('2020-01-02T03:04:05.250Z');
		expect(external.data).undefined;
		expect(external.linkedFile).eql({
			fileSize: 1234,
			name: 'external.png',
			fullPath: 'file:///C:/external.png',
			originalPath: 'C:\\external.png',
			relativePath: 'external.png',
		});
	});

	it('writes embedded data for external linked file with data', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			linkedFiles: [
				{
					id: guid1,
					name: 'external.png',
					data: new Uint8Array([1, 2, 3]),
					linkedFile: { fileSize: 0, name: 'external.png', fullPath: '', originalPath: '', relativePath: '' },
				},
			],
		});

		expect(psd.linkedFiles!.length).equal(1);
		expect(psd.linkedFiles![0].linkedFile!.fileSize).equal(3);
		expect(Array.from(psd.linkedFiles![0].data!)).eql([1, 2, 3]);
	});

	it('writes correct LaID in mlst for layers with duplicate ids', () => {
		const psd: Psd = { width: 10, height: 10 };
		const layer1: Layer = { id: 5, animationFrames: [{ frames: [1], enable: true }] };
		const layer2: Layer = { id: 5, animationFrames: [{ frames: [1], enable: true }] };
		const options: Partial<ExtendedWriteOptions> = { layerIds: new Set(), layerToId: new Map() };

		writeHandler('lyid', layer1, psd, options);
		writeHandler('lyid', layer2, psd, options);
		expect(options.layerToId!.get(layer2)).equal(105);

		const buffer = writeHandler('shmd', layer2, psd, options);
		const reader = createReader(buffer);
		expect(readUint32(reader)).equal(1); // count
		expect(readSignature(reader)).equal('8BIM');
		expect(readSignature(reader)).equal('mlst');
		readUint8(reader);
		skipBytes(reader, 3);
		readUint32(reader); // length
		const desc = readVersionAndDescriptor(reader);
		expect(desc.LaID).equal(105);

		// full round trip doesn't throw
		const result = roundTrip({ width: 10, height: 10, children: [{ ...layer1 }, { ...layer2 }] });
		expect(result.children![0].animationFrames).not.undefined;
		expect(result.children![1].animationFrames).not.undefined;
	});

	it('does not use ids of other layers when generating layer id', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [
				{ name: 'a', animationFrames: [{ frames: [1], enable: true }] },
				{ name: 'b', id: 1 },
				{ name: 'c', children: [{ name: 'd', id: 2 }] },
			],
		});

		const [a, b, c] = psd.children!;
		expect(b.id).equal(1);
		expect(c.children![0].id).equal(2);
		expect(a.id).not.undefined;
		expect(a.id !== 1 && a.id !== 2).true;
	});

	it('generates layer id when writing mlst for layer without id', () => {
		const psd: Psd = { width: 10, height: 10 };
		const layer1: Layer = { animationFrames: [{ frames: [1], enable: true }] };
		const layer2: Layer = { id: 1, animationFrames: [{ frames: [1], enable: true }] };
		const options: Partial<ExtendedWriteOptions> = { layerIds: new Set(), layerToId: new Map() };

		writeHandler('lyid', layer1, psd, options);
		writeHandler('lyid', layer2, psd, options);
		const id1 = options.layerToId!.get(layer1)!;
		const id2 = options.layerToId!.get(layer2)!;
		expect(id1).not.undefined;
		expect(id2).not.equal(id1);
		expect(layer1.id).undefined; // doesn't modify input

		const reader = createReader(writeHandler('shmd', layer1, psd, options));
		readUint32(reader); // count
		readSignature(reader);
		expect(readSignature(reader)).equal('mlst');
		readUint8(reader);
		skipBytes(reader, 3);
		readUint32(reader); // length
		expect(readVersionAndDescriptor(reader).LaID).equal(id1);

		const result = roundTrip({ width: 10, height: 10, children: [{ ...layer1 }, { ...layer2 }] });
		expect(result.children![0].id).not.undefined;
		expect(result.children![1].id).not.undefined;
		expect(result.children![0].id).not.equal(result.children![1].id);
		expect(result.children![0].animationFrames).not.undefined;
	});

	it('writes TySh without left/top/right/bottom', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [{ name: 'text', text: { text: 'hello', transform: [1, 0, 0, 1, 0, 0] } }],
		});
		const text = psd.children![0].text!;
		expect(text.text).equal('hello');
		expect(text.left).equal(0);
		expect(text.top).equal(0);
		expect(text.right).equal(0);
		expect(text.bottom).equal(0);
	});

	function writeAnnotationRecord(writer: ReturnType<typeof createWriter>, text: string | undefined, dataLength: number, extraPadding: number) {
		const lengthOffset = writer.offset;
		writeUint32(writer, 0); // length
		writeSignature(writer, 'txtA');
		writeUint8(writer, 1); // open
		writeUint8(writer, 28);
		writeUint16(writer, 1);
		for (let i = 0; i < 8; i++) writeInt32(writer, i);
		writeColor(writer, { r: 255, g: 0, b: 0 });
		writePascalString(writer, 'author', 2);
		writePascalString(writer, 'name', 2);
		writePascalString(writer, 'date', 2);
		writeUint32(writer, 12 + dataLength); // content length
		writeSignature(writer, 'txtC');
		writeUint32(writer, dataLength);
		if (text !== undefined) {
			writeUint16(writer, 0xfeff);
			for (let i = 0; i < text.length; i++) writeUint16(writer, text.charCodeAt(i));
			if ((dataLength - 2) % 2) writeUint8(writer, 0); // odd trailing byte
		}
		writeZeros(writer, extraPadding);
		writer.view.setUint32(lengthOffset, writer.offset - lengthOffset, false);
	}

	it('reads Anno records with empty data, odd data length and record padding', () => {
		const writer = createWriter();
		writeUint16(writer, 2);
		writeUint16(writer, 1);
		writeUint32(writer, 3);
		writeAnnotationRecord(writer, undefined, 0, 4); // empty data + padding
		writeAnnotationRecord(writer, 'ab', 7, 0); // odd data length with BOM
		writeAnnotationRecord(writer, 'xyz', 8, 2); // regular + padding
		const buffer = getWriterBuffer(writer);
		const annotations = readHandler('Anno', buffer).annotations as Annotation[];

		expect(annotations.length).equal(3);
		expect(annotations[0].data).equal('');
		expect(annotations[0].author).equal('author');
		expect(annotations[1].data).equal('ab');
		expect(annotations[2].data).equal('xyz');
		expect(annotations[2].name).equal('name');
	});

	it('round-trips Anno', () => {
		const annotations: Annotation[] = [
			{
				type: 'text', open: true, author: 'a', name: 'n', date: 'd', data: 'hello\nworld',
				color: { r: 255, g: 0, b: 0 },
				iconLocation: { left: 1, top: 2, right: 3, bottom: 4 },
				popupLocation: { left: 5, top: 6, right: 7, bottom: 8 },
			},
			{
				type: 'text', open: false, author: '', name: '', date: '', data: '',
				color: { r: 0, g: 255, b: 0 },
				iconLocation: { left: 1, top: 2, right: 3, bottom: 4 },
				popupLocation: { left: 5, top: 6, right: 7, bottom: 8 },
			},
		];
		const psd = roundTrip({ width: 10, height: 10, annotations });
		expect(psd.annotations!.length).equal(2);
		expect(psd.annotations![0].data).equal('hello\nworld');
		expect(psd.annotations![1].data).equal('');
	});

	it('round-trips gradient map with smoothness 0', () => {
		const adjustment: GradientMapAdjustment = {
			type: 'gradient map',
			gradientType: 'solid',
			smoothness: 0,
			colorStops: [
				{ location: 0, midpoint: 0.5, color: { r: 0, g: 0, b: 0 } },
				{ location: 0.25, midpoint: 0.5, color: { r: 128, g: 0, b: 0 } },
				{ location: 1, midpoint: 0.5, color: { r: 255, g: 255, b: 255 } },
			],
			opacityStops: [
				{ location: 0, midpoint: 0.5, opacity: 1 },
				{ location: 0.5, midpoint: 0.5, opacity: 1 },
			],
		};
		const psd = roundTrip({ width: 10, height: 10, children: [{ name: 'gm', adjustment }] });
		const result = psd.children![0].adjustment as GradientMapAdjustment;
		expect(result.smoothness).equal(0);
		expect(result.colorStops!.map(s => s.location)).eql([0, 0.25, 1]);
		expect(result.opacityStops!.map(s => s.location)).eql([0, 0.5]);
	});

	it('round-trips gradient map with smoothness 0.5 keeping locations', () => {
		const adjustment: GradientMapAdjustment = {
			type: 'gradient map',
			gradientType: 'solid',
			smoothness: 0.5,
			colorStops: [
				{ location: 0, midpoint: 0.5, color: { r: 0, g: 0, b: 0 } },
				{ location: 1, midpoint: 0.5, color: { r: 255, g: 255, b: 255 } },
			],
			opacityStops: [
				{ location: 0, midpoint: 0.5, opacity: 1 },
				{ location: 1, midpoint: 0.5, opacity: 1 },
			],
		};
		const psd = roundTrip({ width: 10, height: 10, children: [{ name: 'gm', adjustment }] });
		const result = psd.children![0].adjustment as GradientMapAdjustment;
		expect(result.smoothness).equal(0.5);
		expect(result.colorStops!.map(s => s.location)).eql([0, 1]);
		expect(result.opacityStops!.map(s => s.location)).eql([0, 1]);
	});

	it('rounds fill opacity (iOpa)', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [
				{ name: 'a', fillOpacity: 0.5 },
				{ name: 'b', fillOpacity: 0.999 },
				{ name: 'c', fillOpacity: 1.5 },
			],
		});
		expect(psd.children![0].fillOpacity).equal(128 / 255);
		expect(psd.children![1].fillOpacity).equal(1);
		expect(psd.children![2].fillOpacity).equal(1);
	});

	it('rounds photo filter density (phfl)', () => {
		const adjustment: PhotoFilterAdjustment = {
			type: 'photo filter',
			color: { l: 0.5, a: 0.25, b: -0.25 },
			density: 0.337,
			preserveLuminosity: true,
		};
		const psd = roundTrip({ width: 10, height: 10, children: [{ name: 'pf', adjustment }] });
		const result = psd.children![0].adjustment as PhotoFilterAdjustment;
		expect(result.density).equal(0.34);
		expect(result.preserveLuminosity).true;
	});

	it('reads photo filter version 3 (XYZ) as Lab color', () => {
		// Photoshop "Yellow" photo filter preset (#F9E31C)
		const writer = createWriter();
		writeUint16(writer, 3);
		writeInt32(writer, 24191);
		writeInt32(writer, 25002);
		writeInt32(writer, 3827);
		writeUint32(writer, 25); // density
		writeUint8(writer, 1);
		writeZeros(writer, 3);
		const target = readHandler('phfl', getWriterBuffer(writer));
		const adjustment = target.adjustment as PhotoFilterAdjustment;
		const color = adjustment.color as { l: number; a: number; b: number; };
		expect(color.l * 100).closeTo(90.0, 0.1);
		expect(color.a * 128).closeTo(-5.0, 0.1);
		expect(color.b * 127).closeTo(85.0, 0.1);
		expect(adjustment.density).equal(0.25);

		// writes back as version 2 and reads the same values
		const result = readHandler('phfl', writeHandler('phfl', target, { width: 10, height: 10 }));
		expect(result.adjustment.color.l).closeTo(color.l, 0.001);
		expect(result.adjustment.color.a).closeTo(color.a, 0.001);
		expect(result.adjustment.color.b).closeTo(color.b, 0.001);
		expect(result.adjustment.density).equal(0.25);
	});

	it('round-trips user mask and filter mask opacity in 0-100 range', () => {
		const writer = createWriter();
		writeColor(writer, { r: 0, g: 0, b: 0 });
		writeUint16(writer, 50);
		const target = readHandler('FMsk', getWriterBuffer(writer));
		expect(target.filterMask.opacity).equal(0.5);

		const result = readHandler('FMsk', writeHandler('FMsk', { filterMask: { colorSpace: { r: 0, g: 0, b: 0 }, opacity: 0.333 } }, { width: 10, height: 10 }));
		expect(result.filterMask.opacity).equal(0.33);

		const result2 = readHandler('LMsk', writeHandler('LMsk', { userMask: { colorSpace: { r: 0, g: 0, b: 0 }, opacity: 0.5 } }, { width: 10, height: 10 }));
		expect(result2.userMask.opacity).equal(0.5);
	});

	it('round-trips hsb/hsl smart filter', () => {
		// serialize/parse through SoLd writer and reader
		const layer: Layer = {
			name: 'p',
			placedLayer: {
				id: guid1, type: 'raster', transform: [0, 0, 10, 0, 10, 10, 0, 10], width: 10, height: 10,
				filter: {
					enabled: true, validAtPosition: true, maskEnabled: false, maskLinked: false, maskExtendWithWhite: false,
					list: [{
						name: 'hsb', opacity: 1, blendMode: 'normal', enabled: true, hasOptions: true,
						foregroundColor: { r: 0, g: 0, b: 0 }, backgroundColor: { r: 255, g: 255, b: 255 },
						type: 'hsb/hsl', filter: { inputMode: 'rgb', rowOrder: 'hsl' },
					}],
				},
			},
		};
		const buffer = writeHandler('SoLd', layer, { width: 10, height: 10 });
		const result = readHandler('SoLd', buffer);
		const filter = result.placedLayer.filter.list[0];
		expect(filter.type).equal('hsb/hsl');
		expect(filter.filter).eql({ inputMode: 'rgb', rowOrder: 'hsl' });
	});

	it('reads curves filter without preset kind and skips unknown smart filters', () => {
		const base = {
			opacity: 1, blendMode: 'normal' as const, enabled: true, hasOptions: true,
			foregroundColor: { r: 0, g: 0, b: 0 }, backgroundColor: { r: 255, g: 255, b: 255 },
		};
		const list: Filter[] = [
			{ ...base, name: 'Curves', type: 'curves', filter: { adjustments: [{ channels: ['composite'], curve: [{ x: 0, y: 0 }, { x: 255, y: 200 }] }] } },
		];
		const layer: Layer = {
			placedLayer: {
				id: guid1, type: 'raster', transform: [0, 0, 10, 0, 10, 10, 0, 10], width: 10, height: 10,
				filter: { enabled: true, validAtPosition: true, maskEnabled: false, maskLinked: false, maskExtendWithWhite: false, list },
			},
		};
		const buffer = writeHandler('SoLd', layer, { width: 10, height: 10 });
		expect(readHandler('SoLd', buffer).placedLayer.filter.list).eql(list);

		// add unknown filters (unknown class and unknown filter id without settings)
		const reader = createReader(buffer);
		readSignature(reader);
		readUint32(reader);
		const desc = readVersionAndDescriptor(reader, true);
		const curves = desc.filterFX.filterFXList[0];
		desc.filterFX.filterFXList = [
			{ ...curves, filterID: 587, Fltr: { _name: 'Lighting Effects', _classID: 'lightFilterLightingEffects' } },
			{ ...curves, filterID: 781, Fltr: undefined },
			curves,
		];
		const writer = createWriter();
		writeSignature(writer, 'soLD');
		writeUint32(writer, 4);
		writeVersionAndDescriptor(writer, '', 'null', desc);
		expect(readHandler('SoLd', getWriterBuffer(writer)).placedLayer.filter.list).eql(list);
	});

	it('round-trips levels smart filter', () => {
		const base = {
			opacity: 1, blendMode: 'normal' as const, enabled: true, hasOptions: true,
			foregroundColor: { r: 0, g: 0, b: 0 }, backgroundColor: { r: 255, g: 255, b: 255 },
		};
		const list: Filter[] = [
			{
				...base, name: 'Levels...', type: 'levels', filter: {
					presetKind: 'custom',
					adjustments: [
						{ channels: ['composite'], shadowInput: 20, highlightInput: 220, midtoneInput: 1.4 },
						{ channels: ['red'], shadowOutput: 10, highlightOutput: 240 },
					],
				},
			},
		];
		const layer: Layer = {
			placedLayer: {
				id: guid1, type: 'raster', transform: [0, 0, 10, 0, 10, 10, 0, 10], width: 10, height: 10,
				filter: { enabled: true, validAtPosition: true, maskEnabled: false, maskLinked: false, maskExtendWithWhite: false, list },
			},
		};
		const buffer = writeHandler('SoLd', layer, { width: 10, height: 10 });
		expect(readHandler('SoLd', buffer).placedLayer.filter.list).eql(list);

		// levels with settings we don't know about are skipped
		const reader = createReader(buffer);
		readSignature(reader);
		readUint32(reader);
		const desc = readVersionAndDescriptor(reader, true);
		desc.filterFX.filterFXList[0].Fltr.Adjs[0].Auto = true;
		const writer = createWriter();
		writeSignature(writer, 'soLD');
		writeUint32(writer, 4);
		writeVersionAndDescriptor(writer, '', 'null', desc);
		expect(readHandler('SoLd', getWriterBuffer(writer)).placedLayer.filter.list).eql([]);
	});

	it('writes linked smart objects as SoLE without PlLd', () => {
		const placedLayer: Layer['placedLayer'] = { id: guid1, type: 'raster', external: true, transform: [0, 0, 10, 0, 10, 10, 0, 10], width: 10, height: 10 };
		expect(infoHandlersMap['SoLd'].has({ placedLayer })).false;
		expect(infoHandlersMap['PlLd'].has({ placedLayer })).false;
		expect(infoHandlersMap['SoLE'].has({ placedLayer })).true;
		const result = readHandler('SoLE', writeHandler('SoLE', { placedLayer }, { width: 10, height: 10 }));
		expect(result.placedLayer.external).true;
		expect(readHandler('SoLd', writeHandler('SoLd', { placedLayer: { ...placedLayer, external: undefined } }, { width: 10, height: 10 })).placedLayer.external).undefined;
	});

	it('reads and writes hue/saturation colorize values', () => {
		const writer = createWriter();
		writeUint16(writer, 2); // version
		writeUint8(writer, 1); // colorize
		writeUint8(writer, 0);
		for (const v of [-160, 40, 5, 10, 20, -30]) writeInt16(writer, v); // colorize hue/sat/lightness, master hue/sat/lightness
		for (let i = 0; i < 6 * 7; i++) writeInt16(writer, i);
		const bytes = new Uint8Array(getWriterBuffer(writer));
		const target = readHandler('hue2', bytes.buffer);
		expect(target.adjustment.colorize).true;
		expect(target.adjustment.colorization).eql({ hue: 200, saturation: 40, lightness: 5 });
		expect(target.adjustment.master).eql({ hue: 10, saturation: 20, lightness: -30 });
		expect(target.adjustment.reds).eql({ a: 0, b: 1, c: 2, d: 3, hue: 4, saturation: 5, lightness: 6 });
		expect(Array.from(new Uint8Array(writeHandler('hue2', target, { width: 10, height: 10 })))).eql(Array.from(bytes));
	});

	it('reads vector stroke without line dash set', () => {
		const writer = createWriter();
		writeVersionAndDescriptor(writer, '', 'strokeStyle', {
			strokeStyleVersion: 2, strokeEnabled: true, fillEnabled: true,
			strokeStyleLineWidth: { units: 'Points', value: 3 },
			strokeStyleLineDashOffset: { units: 'Points', value: 0 },
			strokeStyleMiterLimit: 100,
			strokeStyleLineCapType: 'strokeStyleLineCapType.strokeStyleButtCap',
			strokeStyleLineJoinType: 'strokeStyleLineJoinType.strokeStyleMiterJoin',
			strokeStyleLineAlignment: 'strokeStyleLineAlignment.strokeStyleAlignInside',
			strokeStyleScaleLock: false, strokeStyleStrokeAdjust: false,
			strokeStyleBlendMode: 'BlnM.Nrml',
			strokeStyleOpacity: { units: 'Percent', value: 100 },
			strokeStyleContent: { _name: '', _classID: 'solidColorLayer', 'Clr ': { _name: '', _classID: 'RGBC', 'Rd  ': 255, 'Grn ': 0, 'Bl  ': 0 } },
			strokeStyleResolution: 72,
		});
		const target = readHandler('vstk', getWriterBuffer(writer));
		expect(target.vectorStroke.lineDashSet).eql([]);
		expect(target.vectorStroke.lineWidth).eql({ units: 'Points', value: 3 });
	});

	it('replaces 8bit compatibility layers with layers from Lr16', () => {
		// layer info section of 8bit document is the same structure as Lr16 data
		const buffer = writePsdBuffer({ width: 10, height: 10, children: [{ name: 'real' }] });
		const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
		let offset = 26 + 4 + view.getUint32(26); // header, color mode data
		offset += 4 + view.getUint32(offset); // image resources
		const layerInfoLength = view.getUint32(offset + 4);
		const layerInfo = new Uint8Array(buffer.buffer, buffer.byteOffset + offset + 8, layerInfoLength).slice();

		const psd: Psd = { width: 10, height: 10, bitsPerChannel: 16, children: [{ name: 'compatibility' }] };
		const reader = createReader(layerInfo.buffer);
		reader.skipLayerImageData = true;
		infoHandlersMap['Lr16'].read(reader, psd, () => layerInfo.byteLength - reader.offset, psd, {});
		expect(psd.children!.map(c => c.name)).eql(['real']);

		// Layr in 8bit document doesn't replace layers from layer info section
		const psd8: Psd = { width: 10, height: 10, bitsPerChannel: 8, children: [{ name: 'section' }] };
		const reader8 = createReader(layerInfo.buffer);
		infoHandlersMap['Layr'].read(reader8, psd8, () => layerInfo.byteLength - reader8.offset, psd8, {});
		expect(psd8.children!.map(c => c.name)).eql(['section']);

		// broken Lr16 data keeps layers from layer info section
		const broken = layerInfo.slice(0, 20);
		const psdBroken: Psd = { width: 10, height: 10, bitsPerChannel: 16, children: [{ name: 'compatibility' }] };
		const readerBroken = createReader(broken.buffer);
		readerBroken.skipLayerImageData = true;
		expect(() => infoHandlersMap['Lr16'].read(readerBroken, psdBroken, () => broken.byteLength - readerBroken.offset, psdBroken, {})).throw();
		expect(psdBroken.children!.map(c => c.name)).eql(['compatibility']);
	});

	it('round-trips pixelSource (PxSc)', () => {
		const pixelSource: Layer['pixelSource'] = {
			type: 'vdPS',
			origin: { x: 0, y: -24 },
			interpretation: { interpretAlpha: 'straight', profile: new Uint8Array([1, 2, 3, 4]) },
			frameReader: {
				type: 'QTFR',
				link: { name: 'a.mp4', fullPath: 'file:///a.mp4', originalPath: '/a.mp4', relativePath: 'a.mp4', alias: 'abc' },
				mediaDescriptor: 'ImporterMPEG',
			},
			showAlteredVideo: true,
		};
		const result = readHandler('PxSc', writeHandler('PxSc', { pixelSource }, { width: 10, height: 10 }));
		expect(result.pixelSource).eql(pixelSource);
	});

	it('throws for invalid placed layer type in SoLd', () => {
		const layer: Layer = {
			placedLayer: { id: guid1, type: 'foo' as any, transform: [0, 0, 10, 0, 10, 10, 0, 10], width: 10, height: 10 },
		};
		expect(() => writeHandler('SoLd', layer, { width: 10, height: 10 })).throw('Invalid placedLayer type');
	});

	it('round-trips gradient map interpolation method', () => {
		const adjustment: GradientMapAdjustment = {
			type: 'gradient map',
			gradientType: 'solid',
			method: 'linear',
			colorStops: [
				{ location: 0, midpoint: 0.5, color: { r: 0, g: 0, b: 0 } },
				{ location: 1, midpoint: 0.5, color: { r: 255, g: 255, b: 255 } },
			],
			opacityStops: [
				{ location: 0, midpoint: 0.5, opacity: 1 },
				{ location: 1, midpoint: 0.5, opacity: 1 },
			],
		};
		const psd = roundTrip({ width: 10, height: 10, children: [{ name: 'gm', adjustment }] });
		expect((psd.children![0].adjustment as GradientMapAdjustment).method).equal('linear');
	});

	it('reads metadata items with 8ELE signature (Photoshop Elements)', () => {
		const buffer = new Uint8Array(writeHandler('shmd', { timestamp: 1688087424.5 }, { width: 10, height: 10 }));
		const offset = Buffer.from(buffer).indexOf('8BIMcust');
		expect(offset).greaterThan(0);
		buffer.set(Buffer.from('8ELE', 'latin1'), offset);
		expect(readHandler('shmd', buffer.buffer).timestamp).equal(1688087424.5);
	});

	it('reads other metadata items if one of them fails to read', () => {
		const comps = { settings: [{ compList: [1], enabled: true }] };
		const buffer = new Uint8Array(writeHandler('shmd', { id: 1, timestamp: 1688087424.5, comps }, { width: 10, height: 10 }));
		// corrupt value type of layerTime in 'cust' item
		const offset = Buffer.from(buffer).indexOf('layerTimedoub');
		expect(offset).greaterThan(0);
		buffer.set(Buffer.from('xxxx', 'latin1'), offset + 9);
		const target = readHandler('shmd', buffer.buffer);
		expect(target.timestamp).undefined;
		expect(target.comps).eql(comps);
	});

	it('round-trips layer generator settings', () => {
		const generatorSettings: Layer['generatorSettings'] = {
			exportAs: { exportOption: '{"format":"JPG","scale":1}', scaleSettings: '[{"size":1}]' },
			layerTime: 1716984064.42108,
		};
		const psd = roundTrip({ width: 10, height: 10, children: [{ name: 'a', generatorSettings }] });
		expect(psd.children![0].generatorSettings).eql(generatorSettings);
	});

	it('round-trips "lock all" protection flag', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [{ name: 'a', protected: { transparency: false, composite: false, position: false, all: true } }],
		});
		expect(psd.children![0].protected).eql({ transparency: false, composite: false, position: false, all: true });
	});

	it('does not take explicit id of other layer when fixing duplicate layer ids', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [{ name: 'a', id: 1 }, { name: 'b', id: 1 }, { name: 'c', id: 101 }],
		});
		const ids = psd.children!.map(c => c.id!);
		expect(ids[0]).equal(1);
		expect(ids[2]).equal(101);
		expect(new Set(ids).size).equal(3);
	});

	it('round-trips multiple effects and exact opacity of animation frames', () => {
		const shadow = (distance: number) => ({
			enabled: true, distance: { units: 'Pixels' as const, value: distance }, size: { units: 'Pixels' as const, value: 5 },
		});
		const psd = roundTrip({
			width: 10, height: 10,
			children: [{
				name: 'a',
				animationFrames: [{ frames: [1], opacity: 0.5294117647058824, effects: { dropShadow: [shadow(5), shadow(10)] } }],
			}],
		});
		const frame = psd.children![0].animationFrames![0];
		expect(frame.opacity).equal(0.5294117647058824);
		expect(frame.effects!.dropShadow!.map(s => s.distance!.value)).eql([5, 10]);
	});

	it('reads artboard info without colors', () => {
		const artdWriter = createWriter();
		writeVersionAndDescriptor(artdWriter, '', 'null', { 'Cnt ': 2, autoExpandEnabled: true }, 'artd');
		expect(readHandler('artd', getWriterBuffer(artdWriter)).artboards).eql({ count: 2, autoExpandEnabled: true, shrinkwrapOnSaveEnabled: false });

		const artbWriter = createWriter();
		const artboardRect = { 'Top ': 0, Left: 0, Btom: 10, Rght: 20 };
		writeVersionAndDescriptor(artbWriter, '', 'artboard', { artboardRect, guideIndeces: [], artboardPresetName: '' });
		expect(readHandler('artb', getWriterBuffer(artbWriter)).artboard).eql({
			rect: { top: 0, left: 0, bottom: 10, right: 20 }, guideIndices: [], presetName: '',
		});
	});

	it('reads empty linked file creator as undefined', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			linkedFiles: [{ id: guid1, name: 'a.png', data: new Uint8Array([1, 2, 3]) }],
		});
		expect(psd.linkedFiles![0].creator).undefined;
		expect(psd.linkedFiles![0].type).undefined;
	});

	it('round-trips curves and levels for all channels (including CMYK black)', () => {
		const curve = (y: number) => [{ input: 0, output: 0 }, { input: 128, output: y }, { input: 255, output: 255 }];
		const level = (shadowInput: number) => ({ shadowInput, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 });
		const defaultLevel = level(0);

		const psd = roundTrip({
			width: 10, height: 10,
			children: [
				{ name: 'curves', adjustment: { type: 'curves', channels: [curve(100), [], [], [], curve(150)] } },
				{ name: 'levels', adjustment: { type: 'levels', channels: [level(10), defaultLevel, defaultLevel, defaultLevel, level(20)] } },
			],
		});

		expect(psd.children![0].adjustment).eql({ type: 'curves', channels: [curve(100), [], [], [], curve(150)] });
		expect(psd.children![1].adjustment).eql({ type: 'levels', channels: [level(10), defaultLevel, defaultLevel, defaultLevel, level(20)] });
	});

	it('skips trailing default channels of levels', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [{ name: 'levels', adjustment: { type: 'levels', channels: [] } }],
		});

		expect(psd.children![0].adjustment).eql({ type: 'levels', channels: [] });
	});

	it('writes effects of group layers in lfxs section', () => {
		const effects = { dropShadow: [{ enabled: true, size: { units: 'Pixels' as const, value: 5 } }] };
		const psd: Psd = {
			width: 10, height: 10,
			children: [{ name: 'group', effects, children: [{ name: 'layer', effects }] }],
		};
		const buffer = Buffer.from(writePsdBuffer(psd));

		expect(buffer.indexOf('8BIMlfxs')).not.equal(-1);
		expect(buffer.indexOf('8BIMlfx2')).not.equal(-1); // child layer
		expect(buffer.indexOf('8BIMlfxs')).equal(buffer.lastIndexOf('8BIMlfxs'));

		const result = readPsd(buffer, readOpts);
		expect(result.children![0].effects!.dropShadow![0].size).eql({ units: 'Pixels', value: 5 });
		expect(result.children![0].children![0].effects!.dropShadow![0].size).eql({ units: 'Pixels', value: 5 });
	});

	it('writes vector mask as vsms only for layers with vector stroke', () => {
		const vectorMask = { paths: [{ open: false, fillRule: 'even-odd' as const, knots: [{ linked: false, points: [0, 0, 0, 0, 0, 0] }] }] };
		const psd: Psd = {
			width: 10, height: 10,
			children: [
				{ name: 'fill', vectorMask, vectorFill: { type: 'color', color: { r: 255, g: 0, b: 0 } } },
				{ name: 'stroke', vectorMask, vectorFill: { type: 'color', color: { r: 255, g: 0, b: 0 } }, vectorStroke: { strokeEnabled: true } },
			],
		};

		for (const psb of [false, true]) {
			const buffer = Buffer.from(writePsdBuffer(psd, { psb }));
			expect(buffer.indexOf('8BIMvmsk'), `psb: ${psb}`).not.equal(-1);
			expect(buffer.indexOf('8BIMvmsk'), `psb: ${psb}`).equal(buffer.lastIndexOf('8BIMvmsk'));
			expect(buffer.indexOf('8BIMvsms'), `psb: ${psb}`).not.equal(-1);
			expect(buffer.indexOf('8BIMvsms'), `psb: ${psb}`).equal(buffer.lastIndexOf('8BIMvsms'));
		}
	});

	it('writes path component index in vector mask', () => {
		const knots = [{ linked: false, points: [0, 0, 0, 0, 0, 0] }];
		const target = {
			vectorMask: {
				paths: [
					{ open: false, fillRule: 'even-odd' as const, operation: 'combine' as const, knots },
					{ open: false, fillRule: 'even-odd' as const, knots }, // part of the previous component
					{ open: false, fillRule: 'even-odd' as const, operation: 'subtract' as const, knots },
				],
			},
		};
		const buffer = new Uint8Array(writeHandler('vmsk', target, { width: 10, height: 10 }));
		const view = new DataView(buffer.buffer, buffer.byteOffset);
		const indices: number[] = [];

		for (let offset = 8; offset + 26 <= buffer.byteLength; offset += 26) {
			if (view.getUint16(offset) === 0) indices.push(view.getUint32(offset + 12));
		}

		expect(indices).eql([0, 0, 1]);
	});

	it('writes placed layer size from warp bounds if width and height are missing', () => {
		const warp = {
			style: 'custom' as const,
			bounds: {
				top: { units: 'Pixels' as const, value: 0 },
				left: { units: 'Pixels' as const, value: 0 },
				bottom: { units: 'Pixels' as const, value: 20 },
				right: { units: 'Pixels' as const, value: 30 },
			},
			uOrder: 4,
			vOrder: 4,
		};
		const psd = roundTrip({
			width: 10, height: 10,
			children: [{ name: 'a', placedLayer: { id: guid1, type: 'raster', transform: [0, 0, 30, 0, 30, 20, 0, 20], warp } }],
		});

		expect(psd.children![0].placedLayer!.width).equal(30);
		expect(psd.children![0].placedLayer!.height).equal(20);
	});

	it('round-trips document generator settings (extn)', () => {
		const generatorSettings = { assets: '{"enabled":true}', layerTime: 1, crema: '{"docSettings":{}}' };
		const psd = roundTrip({
			width: 10, height: 10,
			generatorSettings,
			children: [{ name: 'a', generatorSettings: { exportAs: { scaleSettings: '[{"size":1}]' }, layerTime: 2 } }],
		});

		expect(psd.generatorSettings).eql(generatorSettings);
		expect(psd.children![0].generatorSettings).eql({ exportAs: { scaleSettings: '[{"size":1}]' }, layerTime: 2 });
	});

	it('round-trips new layer colors', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [{ name: 'a', layerColor: 'seafoam' }, { name: 'b', layerColor: 'fuchsia' }],
		});
		expect(psd.children!.map(c => c.layerColor)).eql(['seafoam', 'fuchsia']);
	});

	it('round-trips curves drawn with pencil tool', () => {
		const map = Array.from({ length: 256 }, (_, i) => 255 - i);
		const values: number[][] = [map, [], map.map(v => v >> 1)];
		const result = readHandler('curv', writeHandler('curv', { adjustment: { type: 'curves', values } }, { width: 10, height: 10 }));
		expect(result.adjustment).eql({ type: 'curves', values });
	});

	describe('malformed curves', () => {
		// version 1 block without channels in the mask and with single empty curve in the extra section
		function curvesWithIndex(index: number) {
			const writer = createWriter();
			writeUint8(writer, 0);
			writeUint16(writer, 1);
			writeUint32(writer, 0);
			writeSignature(writer, 'Crv ');
			writeUint16(writer, 4);
			writeUint32(writer, 1);
			writeUint16(writer, index);
			writeUint16(writer, 0);
			return getWriterBuffer(writer);
		}

		function readWithLimit(buffer: ArrayBuffer, totalMemoryLimit: number) {
			const reader = createReader(buffer);
			reader.totalMemoryLimit = totalMemoryLimit;
			infoHandlersMap['curv'].read(reader, {}, () => buffer.byteLength - reader.offset, { width: 10, height: 10 }, {} as any);
		}

		it('rejects channel index out of range', () => {
			expect(readHandler('curv', curvesWithIndex(63)).adjustment.channels).length(64);
			expect(() => readHandler('curv', curvesWithIndex(64))).throw('Invalid curv channel index: 64');
			expect(() => readHandler('curv', curvesWithIndex(65535))).throw('Invalid curv channel index: 65535');
		});

		it('counts skipped channels against totalMemoryLimit', () => {
			expect(() => readWithLimit(curvesWithIndex(0), 1000)).not.throw();
			expect(() => readWithLimit(curvesWithIndex(63), 1000)).throw('Exceeded memory limit');
		});

		it('counts lookup tables against totalMemoryLimit', () => {
			const values = [Array.from({ length: 256 }, (_, i) => i)];
			const buffer = writeHandler('curv', { adjustment: { type: 'curves', values } }, { width: 10, height: 10 });
			expect(() => readWithLimit(buffer, 10000)).not.throw();
			expect(() => readWithLimit(buffer, 1000)).throw('Exceeded memory limit');
		});
	});

	it('reads curves for channels outside of channel mask from extra section', () => {
		const channels = [[{ input: 0, output: 10 }, { input: 255, output: 255 }]];
		channels[20] = [{ input: 0, output: 0 }, { input: 128, output: 200 }, { input: 255, output: 255 }];
		for (let i = 1; i < 20; i++) channels[i] = [];
		const result = readHandler('curv', writeHandler('curv', { adjustment: { type: 'curves', channels } }, { width: 10, height: 10 }));
		expect(result.adjustment.channels).eql(channels);
	});

	it('reads levels written by Clip Studio Paint', () => {
		const writer = createWriter();
		writeUint16(writer, 2); // version
		const record = (shadow: number) => [shadow, 255, 0, 255, 100].forEach(v => writeInt16(writer, v));
		record(10);
		for (let i = 1; i < 29; i++) record(0);
		writeSignature(writer, 'ls\x00\x03'); // 'ls' instead of 'Lvls' signature, followed by version
		writeUint16(writer, 33); // count
		record(0);
		record(20);
		record(0);
		const result = readHandler('levl', getWriterBuffer(writer));
		expect(result.adjustment.channels.length).equal(31);
		expect(result.adjustment.channels[0].shadowInput).equal(10);
		expect(result.adjustment.channels[30].shadowInput).equal(20);
	});

	it('reads old hue/saturation, placed layer, filter effects and artboard keys', () => {
		expect(infoHandlersMap['hue ']).equal(infoHandlersMap['hue2']);
		expect(infoHandlersMap['plLd']).equal(infoHandlersMap['PlLd']);
		expect(infoHandlersMap['FELS']).equal(infoHandlersMap['FEid']);
		expect(infoHandlersMap['abdd']).equal(infoHandlersMap['artb']);
	});

	it('round-trips vector mask as global mask, foreign effect id, frame group, animation effects, pattern data and pixel source data', () => {
		const layer: Layer = {
			name: 'a',
			vectorMaskAsGlobalMask: true,
			foreignEffectId: 123,
			framedGroup: { rect: { top: 16, left: 186, bottom: 1122, right: 1153 }, type: 1, lockPPI: false, preferredResolution: 300, savedIteratedName: 'Frame 1' },
			animationEffects: new Uint8Array([0, 0, 0, 16, 1, 2, 3, 4]),
			patternData: [{
				signature: '8BIM', key: 'patt', copyOnSheetDuplication: true,
				patterns: [{ colorHandling: 'avoid conversion', name: 'Pattern 1', id: 'abc' }],
			}],
			pixelSourceData: [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6, 7])],
		};
		const result = roundTrip({ width: 10, height: 10, children: [layer] }).children![0];
		expect(result.vectorMaskAsGlobalMask).true;
		expect(result.foreignEffectId).equal(123);
		expect(result.framedGroup).eql(layer.framedGroup);
		expect(result.animationEffects).eql(layer.animationEffects);
		expect(result.patternData).eql(layer.patternData);
		expect(result.pixelSourceData).eql(layer.pixelSourceData);
	});

	it('reads layer generator settings from extd section', () => {
		const writer = createWriter();
		writeVersionAndDescriptor(writer, '', 'null', {
			generatorSettings: { _name: '', _classID: 'null', crema: { _name: '', _classID: 'null', json: '{"a":1}' }, layerTime: 5 },
		});
		expect(readHandler('extd', getWriterBuffer(writer)).generatorSettings).eql({ crema: '{"a":1}', layerTime: 5 });
		expect(infoHandlersMap['extd'].has({ generatorSettings: {} })).false; // written in 'shmd' section
	});

	it('reads legacy type tool info (tySh) as text data', () => {
		const writer = createWriter();
		writeInt16(writer, 1); // version
		[1, 0, 0, 1, 10, 20].forEach(v => writeFloat64(writer, v));
		writeInt16(writer, 6); // font version
		writeInt16(writer, 1); // faces
		writeInt16(writer, 1); // mark
		writeInt32(writer, 1); // font type
		writePascalString(writer, 'Arial-BoldMT', 1);
		writePascalString(writer, 'Arial', 1);
		writePascalString(writer, 'Bold', 1);
		writeInt16(writer, 0); // script
		writeInt32(writer, 0); // design axes
		writeInt16(writer, 2); // styles
		for (const [mark, kerning] of [[1, 0], [2, -0.1]]) {
			writeInt16(writer, mark);
			writeInt16(writer, 1); // face mark
			writeInt32(writer, 24 * 0x10000); // size
			writeInt32(writer, 0); // tracking
			writeInt32(writer, Math.round(kerning * 0x10000)); // kerning
			writeInt32(writer, 0); // leading
			writeInt32(writer, 0); // baseline shift
			writeUint8(writer, 1); // auto kern
			writeUint8(writer, 0); // rotate
		}
		writeInt16(writer, 0); // type
		[0x10000, 4, 0, 0, 0, 0].forEach(v => writeInt32(writer, v));
		writeInt16(writer, 1); // lines
		writeInt32(writer, 4); // characters
		writeInt16(writer, 0); // orientation
		writeInt16(writer, 2); // alignment
		for (const [char, style] of [['A', 1], ['b', 2], ['c', 1], ['\r', 1]] as [string, number][]) {
			writeUint16(writer, char.charCodeAt(0));
			writeInt16(writer, style);
		}
		writeColor(writer, { r: 255, g: 0, b: 0 });
		writeUint8(writer, 1); // anti-alias

		const text = readHandler('tySh', getWriterBuffer(writer)).text;
		expect(text.text).equal('Abc');
		expect(text.transform).eql([1, 0, 0, 1, 10, 20]);
		expect(text.antiAlias).equal('smooth');
		expect(text.paragraphStyle).eql({ justification: 'center' });
		expect(text.style).eql({
			font: { name: 'Arial-BoldMT', script: 0 }, fontSize: 24, autoLeading: true, tracking: 0, autoKerning: true,
			baselineShift: 0, fillColor: { r: 255, g: 0, b: 0 },
		});
		expect(text.styleRuns).eql([
			{ length: 1, style: { kerning: 0 } },
			{ length: 1, style: { kerning: -100 } },
			{ length: 1, style: { kerning: 0 } },
		]);
		expect(infoHandlersMap['tySh'].has({ text })).false; // written as 'TySh'
	});

	it('round-trips camera raw smart filter', () => {
		const filter: Filter = {
			name: 'Camera Raw Filter', opacity: 1, blendMode: 'normal', enabled: true, hasOptions: true,
			foregroundColor: { r: 0, g: 0, b: 0 }, backgroundColor: { r: 255, g: 255, b: 255 },
			type: 'camera raw',
			filter: {
				version: '18.4', processVersion: 6, processVersionCode: 251920384, whiteBalance: 'Cst ',
				temperature: 10, exposure: 0.5, contrast: -20, texture: 5, saturation: 15,
				parametricCurve: { shadows: 10, shadowSplit: 25, midtoneSplit: 50, highlightSplit: 75 },
				pointCurve: { composite: [{ input: 0, output: 0 }, { input: 128, output: 140 }, { input: 255, output: 255 }] },
				hsl: { hue: { red: 5, magenta: -10 }, saturation: { aqua: 20 } },
				colorGrading: { shadows: { hue: 200, saturation: 30 }, blending: 50 },
				sharpening: { amount: 40, radius: 1.2 },
				noiseReduction: { luminance: 10 },
				grain: { amount: 5 },
				postCropVignette: { amount: -10, roundness: 0 },
			},
		};
		const layer: Layer = {
			placedLayer: {
				id: guid1, type: 'raster', transform: [0, 0, 10, 0, 10, 10, 0, 10], width: 10, height: 10,
				filter: { enabled: true, validAtPosition: true, maskEnabled: false, maskLinked: false, maskExtendWithWhite: false, list: [filter] },
			},
		};
		const result = readHandler('SoLd', writeHandler('SoLd', layer, { width: 10, height: 10 }));
		expect(result.placedLayer.filter.list).eql([filter]);
	});

	it('writes neutral values for omitted channel mixer channels', () => {
		const zero = { red: 0, green: 0, blue: 0, constant: 0 };
		const red = { red: 50, green: 20, blue: 0, constant: 5 };
		const adjustment = (value: any) => readHandler('mixr', writeHandler('mixr', { adjustment: { type: 'channel mixer', ...value } }, { width: 10, height: 10 })).adjustment;

		expect(adjustment({ red })).eql({
			type: 'channel mixer', monochrome: false, red,
			green: { ...zero, green: 100 }, blue: { ...zero, blue: 100 }, gray: { ...zero, black: 100 },
		});
		expect(adjustment({ green: zero })).eql({
			type: 'channel mixer', monochrome: false,
			red: { ...zero, red: 100 }, green: zero, blue: { ...zero, blue: 100 }, gray: { ...zero, black: 100 },
		});
		expect(adjustment({ monochrome: true })).eql({
			type: 'channel mixer', monochrome: true, gray: { red: 40, green: 40, blue: 20, constant: 0 },
		});

		// the same as stored by Photoshop
		const view = new DataView(writeHandler('mixr', { adjustment: { type: 'channel mixer' } }, { width: 10, height: 10 }));
		const values = Array.from({ length: 20 }, (_, i) => view.getInt16(4 + i * 2));
		expect(values).eql([100, 0, 0, 0, 0, 0, 100, 0, 0, 0, 0, 0, 100, 0, 0, 0, 0, 0, 100, 0]);
	});

	it('preserves black channel values of channel mixer', () => {
		const adjustment = {
			type: 'channel mixer', monochrome: false,
			red: { red: 90, green: 0, blue: 0, black: 10, constant: 1 },
			green: { red: 0, green: 100, blue: 0, black: -20, constant: 0 },
			blue: { red: 0, green: 0, blue: 100, constant: 0 },
			gray: { red: 5, green: 0, blue: 0, black: 80, constant: -2 },
		};
		expect(readHandler('mixr', writeHandler('mixr', { adjustment }, { width: 10, height: 10 })).adjustment).eql(adjustment);

		const monochrome = { type: 'channel mixer', monochrome: true, gray: { red: 40, green: 30, blue: 20, black: 10, constant: 0 } };
		expect(readHandler('mixr', writeHandler('mixr', { adjustment: monochrome }, { width: 10, height: 10 })).adjustment).eql(monochrome);
	});

	it('does not write NaN for missing numbers', () => {
		const psd: Psd = { width: 10, height: 10 };
		expect(readHandler('fxrp', writeHandler('fxrp', { referencePoint: { x: 5 } }, psd)).referencePoint).eql({ x: 5, y: 0 });
		expect(() => writeHandler('vstk', { vectorStroke: { lineWidth: { units: 'Points' } } }, psd)).throw('Invalid number value');
		expect(() => writeHandler('TySh', { text: { text: 'a', transform: [1, 0, 0, 1] } }, psd)).throw('Text transform must have 6 values');
		const placedLayer = { id: guid1, type: 'raster', transform: [0, 0, 10, 0], width: 10, height: 10 };
		expect(() => writeHandler('PlLd', { placedLayer }, psd)).throw('Placed layer transform must have 8 values');

		const adjustment = { type: 'gradient map', gradientType: 'solid', colorStops: [{ location: 0, color: { r: 0, g: 0, b: 0 } }], opacityStops: [{ location: 0, opacity: 1 }] };
		const result = readHandler('grdm', writeHandler('grdm', { adjustment }, psd)).adjustment;
		expect(result.colorStops[0].midpoint).equal(0.5);
		expect(result.opacityStops[0].midpoint).equal(0.5);
	});

	it('writes default values for omitted levels adjustment fields', () => {
		const channels: any[] = [{ shadowInput: 5 }, { highlightInput: 0, highlightOutput: 0, midtoneInput: 1.5 }];
		const result = readHandler('levl', writeHandler('levl', { adjustment: { type: 'levels', channels } }, { width: 10, height: 10 }));
		expect(result.adjustment.channels).eql([
			{ shadowInput: 5, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 },
			{ shadowInput: 0, highlightInput: 0, shadowOutput: 0, highlightOutput: 0, midtoneInput: 1.5 },
		]);
	});

	it('defaults missing gradient map maxima to 1 and preserves explicit zeros', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [
				{ name: 'empty', adjustment: { type: 'gradient map', gradientType: 'noise' } },
				{ name: 'explicit', adjustment: { type: 'gradient map', gradientType: 'noise', max: [0, 0.5, 1, 0] } },
			],
		});

		expect((psd.children![0].adjustment as GradientMapAdjustment).max).eql([1, 1, 1, 1]);
		expect((psd.children![1].adjustment as GradientMapAdjustment).max).eql([0, 0.5, 1, 0]);
	});

	it('writes default values for omitted exposure adjustment fields', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [
				{ name: 'empty', adjustment: { type: 'exposure' } },
				{ name: 'partial', adjustment: { type: 'exposure', exposure: 1 } },
				{ name: 'explicit', adjustment: { type: 'exposure', exposure: 0, offset: 0, gamma: 0 } },
			],
		});

		expect(psd.children![0].adjustment).eql({ type: 'exposure', exposure: 0, offset: 0, gamma: 1 });
		expect(psd.children![1].adjustment).eql({ type: 'exposure', exposure: 1, offset: 0, gamma: 1 });
		expect(psd.children![2].adjustment).eql({ type: 'exposure', exposure: 0, offset: 0, gamma: 0 });
	});

	it('writes default values for omitted black & white adjustment fields', () => {
		const read = (adjustment: any) => readHandler('blwh', writeHandler('blwh', { adjustment }, { width: 10, height: 10 })).adjustment;
		const defaults = { reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80 };
		const zeros = { reds: 0, yellows: 0, greens: 0, cyans: 0, blues: 0, magentas: 0 };

		expect(read({ type: 'black & white' })).deep.include({ ...defaults, useTint: false, tintColor: { r: 225, g: 211, b: 179 } });
		expect(read({ type: 'black & white', reds: 0, blues: 100 })).deep.include({ ...defaults, reds: 0, blues: 100 });
		expect(read({ type: 'black & white', ...zeros, tintColor: { r: 0, g: 0, b: 0 } })).deep.include({ ...zeros, tintColor: { r: 0, g: 0, b: 0 } });
	});

	it('writes default values for omitted hue/saturation adjustment fields', () => {
		const read = (adjustment: any) => readHandler('hue2', writeHandler('hue2', { adjustment }, { width: 10, height: 10 })).adjustment;
		const none = { hue: 0, saturation: 0, lightness: 0 };

		expect(read({ type: 'hue/saturation', colorize: true })).eql({
			type: 'hue/saturation',
			colorize: true,
			colorization: { hue: 0, saturation: 25, lightness: 0 },
			master: none,
			reds: { a: 315, b: 345, c: 15, d: 45, ...none },
			yellows: { a: 15, b: 45, c: 75, d: 105, ...none },
			greens: { a: 75, b: 105, c: 135, d: 165, ...none },
			cyans: { a: 135, b: 165, c: 195, d: 225, ...none },
			blues: { a: 195, b: 225, c: 255, d: 285, ...none },
			magentas: { a: 255, b: 285, c: 315, d: 345, ...none },
		});

		const colorization = { hue: 10, saturation: 0, lightness: 0 };
		const reds = { a: 0, b: 0, c: 10, d: 20, hue: 5, saturation: 0, lightness: 0 };
		expect(read({ type: 'hue/saturation', colorization, reds })).deep.include({ colorization, reds });
	});

	it('writes default values for omitted photo filter adjustment fields', () => {
		const read = (adjustment: any) => readHandler('phfl', writeHandler('phfl', { adjustment }, { width: 10, height: 10 })).adjustment;
		const color = { l: 0, a: 0, b: 0 };

		expect(read({ type: 'photo filter' })).deep.include({ color: { l: 0.6706, a: 32 / 127, b: 120 / 127 }, density: 0.25 });
		expect(read({ type: 'photo filter', color, density: 0 })).deep.include({ color, density: 0 });
	});

	it('writes default stops for solid gradient map with omitted stops', () => {
		const read = (adjustment: any) => readHandler('grdm', writeHandler('grdm', { adjustment }, { width: 10, height: 10 })).adjustment;
		const result = read({ type: 'gradient map', gradientType: 'solid' });

		expect(result.colorStops).eql([
			{ color: { r: 0, g: 0, b: 0 }, location: 0, midpoint: 0.5 },
			{ color: { r: 255, g: 255, b: 255 }, location: 1, midpoint: 0.5 },
		]);
		expect(result.opacityStops).eql([
			{ opacity: 1, location: 0, midpoint: 0.5 },
			{ opacity: 1, location: 1, midpoint: 0.5 },
		]);
	});

	it('writes default opacity and size for stroke effect with omitted fields', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [
				{ name: 'empty', effects: { stroke: [{ enabled: true, color: { r: 255, g: 0, b: 0 } }] } },
				{ name: 'explicit', effects: { stroke: [{ enabled: true, opacity: 0, size: { units: 'Pixels', value: 0 } }] } },
			],
		});

		expect(psd.children![0].effects!.stroke![0]).deep.include({ opacity: 1, size: { units: 'Pixels', value: 3 } });
		expect(psd.children![1].effects!.stroke![0]).deep.include({ opacity: 0, size: { units: 'Pixels', value: 0 } });
	});

	it('writes effect fields set to undefined the same as omitted fields', () => {
		const write = (shadow: any) => writePsdBuffer({
			width: 10, height: 10,
			children: [{ name: 'a', effects: { dropShadow: [{ enabled: true, ...shadow }] } }],
		});

		const empty: any = { opacity: undefined, size: undefined, color: undefined, contour: undefined };
		expect(write(empty).equals(write({}))).true;
	});

	it('writes white color for artboards with omitted color', () => {
		const rect = { top: 0, left: 0, bottom: 10, right: 10 };
		const psd = roundTrip({
			width: 10, height: 10,
			artboards: { count: 1 },
			children: [{ name: 'artboard', artboard: { rect }, children: [] }],
		});

		expect(psd.artboards!.docDefaultNewArtboardBackgroundColor).eql({ r: 255, g: 255, b: 255 });
		expect(psd.children![0].artboard!.color).eql({ r: 255, g: 255, b: 255 });
	});

	it('writes default warp order for placed layers with omitted fields', () => {
		const id = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
		const psd = roundTrip({
			width: 10, height: 10,
			linkedFiles: [{ id, name: 'a.png', data: new Uint8Array([1, 2, 3]) }],
			children: [{
				name: 'a',
				placedLayer: { id, type: 'raster', transform: [0, 0, 10, 0, 10, 10, 0, 10], width: 10, height: 10, warp: { style: 'arc', value: 50 } },
			}],
		});

		expect(psd.children![0].placedLayer!.warp).deep.include({ uOrder: 4, vOrder: 4 });
	});

	it('rounds fractional values of adjustments instead of truncating them', () => {
		const read = (key: string, adjustment: any) => readHandler(key, writeHandler(key, { adjustment }, { width: 10, height: 10 })).adjustment;
		const v = 0.57 * 100; // 56.99999999999999
		const hue = { a: v, b: v, c: v, d: v, hue: v, saturation: v, lightness: -v };
		const cmyk = { c: v, m: v, y: v, k: -v };

		expect(read('brit', { type: 'brightness/contrast', brightness: v, contrast: -v, meanValue: v })).deep.include({ brightness: 57, contrast: -57, meanValue: 57 });
		expect(read('levl', { type: 'levels', channels: [{ shadowInput: v, highlightInput: 200.9, shadowOutput: v, highlightOutput: 200.9, midtoneInput: 1 }] }).channels[0])
			.eql({ shadowInput: 57, highlightInput: 201, shadowOutput: 57, highlightOutput: 201, midtoneInput: 1 });
		expect(read('curv', { type: 'curves', channels: [[{ input: 0, output: 0 }, { input: v, output: 200.9 }]] }).channels[0]).eql([{ input: 0, output: 0 }, { input: 57, output: 201 }]);
		expect(read('hue2', { type: 'hue/saturation', reds: hue }).reds).eql({ a: 57, b: 57, c: 57, d: 57, hue: 57, saturation: 57, lightness: -57 });
		expect(read('blnc', { type: 'color balance', midtones: { cyanRed: v, magentaGreen: v, yellowBlue: -v } }).midtones).eql({ cyanRed: 57, magentaGreen: 57, yellowBlue: -57 });
		expect(read('mixr', { type: 'channel mixer', red: { red: v, green: v, blue: v, constant: -v } }).red).eql({ red: 57, green: 57, blue: 57, constant: -57 });
		expect(read('selc', { type: 'selective color', reds: cmyk }).reds).eql({ c: 57, m: 57, y: 57, k: -57 });
		expect(read('post', { type: 'posterize', levels: v }).levels).equal(57);
		expect(read('thrs', { type: 'threshold', level: v }).level).equal(57);
	});

	it('round-trips fractional opacity of vector stroke', () => {
		const psd = roundTrip({
			width: 10, height: 10,
			children: [{ name: 'a', vectorStroke: { opacity: 0.125, content: { type: 'color', color: { r: 0, g: 0, b: 0 } } } }],
		});
		expect(psd.children![0].vectorStroke!.opacity).equal(0.125);
	});

	describe('Txt2', () => {
		// counts how many times layers of the document are visited
		function createDocument() {
			const children: Layer[] = [{ name: 'a' }, { name: 'b' }];
			const counter = { visits: 0 };
			const psd: Psd = { width: 10, height: 10, get children() { counter.visits++; return children; } };
			return { psd, counter };
		}

		function readTxt2(target: any, psd: Psd, data: string) {
			const bytes = Uint8Array.from(Buffer.from(data, 'latin1'));
			const reader = createReader(bytes.buffer);
			infoHandlersMap['Txt2'].read(reader, target, () => bytes.byteLength - reader.offset, psd, {} as any);
			expect(reader.offset).equal(bytes.byteLength);
		}

		it('reads only the first block and ignores repeated ones', () => {
			for (const first of ['<< >>', '']) {
				const { psd, counter } = createDocument();
				readTxt2(psd, psd, first);
				const visits = counter.visits;
				expect(visits).greaterThan(0);

				for (let i = 0; i < 10; i++) readTxt2(psd, psd, '<< /0 1 >>');

				expect(psd.engineData).equal(Buffer.from(first).toString('base64'));
				expect(counter.visits).equal(visits);
			}
		});

		it('does not go over layers of the document for blocks inside layers', () => {
			const { psd, counter } = createDocument();
			const layer: any = {};
			readTxt2(layer, psd, '<< >>');
			expect(layer.engineData).equal(Buffer.from('<< >>').toString('base64'));
			expect(counter.visits).equal(0);
		});
	});

});
