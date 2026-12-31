import { expect } from 'chai';
import './common';
import { readAbr } from '../abr';
import { infoHandlersMap } from '../additionalInfo';
import { createReader } from '../psdReader';

// Raw descriptor builder, descriptor writer can't be used here because it doesn't allow fields of wrong type
interface Field { type: string; data: Buffer; }
type Fields = { [key: string]: Field; };

const ascii = (value: string) => Buffer.from(value, 'latin1');
const int16 = (value: number) => Buffer.from([(value >> 8) & 0xff, value & 0xff]);
const int32 = (value: number) => Buffer.from([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);

function float64(value: number) {
	const buffer = Buffer.alloc(8);
	buffer.writeDoubleBE(value, 0);
	return buffer;
}

const id = (value: string) => Buffer.concat([int32(value.length), ascii(value)]);
const unicode = (value: string) => Buffer.concat([int32(value.length), ...value.split('').map(c => int16(c.charCodeAt(0)))]);

const structure = (classID: string, fields: Fields) => Buffer.concat([
	unicode(''), id(classID), int32(Object.keys(fields).length),
	...Object.keys(fields).map(key => Buffer.concat([id(key), ascii(fields[key].type), fields[key].data])),
]);

const descriptor = (classID: string, fields: Fields) => Buffer.concat([int32(16), structure(classID, fields)]);
const objc = (classID: string, fields: Fields): Field => ({ type: 'Objc', data: structure(classID, fields) });
const doub = (value: number): Field => ({ type: 'doub', data: float64(value) });
const long = (value: number): Field => ({ type: 'long', data: int32(value) });
const bool = (value: boolean): Field => ({ type: 'bool', data: Buffer.from([value ? 1 : 0]) });
const text = (value: string): Field => ({ type: 'TEXT', data: unicode(value) });
const enumerated = (type: string, value: string): Field => ({ type: 'enum', data: Buffer.concat([id(type), id(value)]) });
const units = (type: string, value: number): Field => ({ type: 'UntF', data: Buffer.concat([ascii(type), float64(value)]) });
const raw = (...bytes: number[]): Field => ({ type: 'tdta', data: Buffer.concat([int32(bytes.length), Buffer.from(bytes)]) });
const list = (...items: Field[]): Field => ({
	type: 'VlLs', data: Buffer.concat([int32(items.length), ...items.map(i => Buffer.concat([ascii(i.type), i.data]))]),
});

// small count, so the tests fail instead of freezing when the type is not checked
const count = 1000;
const fakeList = objc('null', { length: doub(count) });
const fakeBytes = objc('null', { length: doub(count), byteLength: doub(count * 4), byteOffset: doub(0), buffer: text(`${count}`) });

function read(key: string, data: Buffer) {
	const reader = createReader(data.buffer, data.byteOffset, data.byteLength);
	const target: any = {};
	infoHandlersMap[key].read(reader, target, () => data.byteLength - reader.offset, { width: 1, height: 1 }, {} as any);
	return target;
}

const noWarp: Fields = { warpStyle: enumerated('warpStyle', 'warpNone'), warpRotate: enumerated('Ornt', 'Hrzn') };

const readText = (engineData: Field) => read('TySh', Buffer.concat([
	int16(1), Buffer.alloc(6 * 8), int16(50),
	descriptor('TxLr', {
		'Txt ': text('a'), textGridding: enumerated('textGridding', 'None'), Ornt: enumerated('Ornt', 'Hrzn'),
		AntA: enumerated('Annt', 'antiAliasSharp'), EngineData: engineData,
	}),
	int16(1), descriptor('warp', noWarp), Buffer.alloc(16),
]));

const readWarp = (envelope: Fields) => read('PlLd', Buffer.concat([
	ascii('plcL'), int32(3), Buffer.from([0]), int32(1), int32(1), int32(0), int32(2), Buffer.alloc(8 * 8), int32(0),
	descriptor('warp', { ...noWarp, customEnvelopeWarp: objc('customEnvelopeWarp', envelope) }),
])).placedLayer.warp.customEnvelopeWarp;

const meshPoints = (x: Field, y: Field) => list(
	objc('rationalPoint', { type: text('Hrzn'), values: x }),
	objc('rationalPoint', { type: text('Vrtc'), values: y }));

const black = objc('RGBC', { 'Rd  ': doub(0), 'Grn ': doub(0), 'Bl  ': doub(0) });
const fraction = objc('null', { numerator: long(0), denominator: long(600) });

const readFilter = (filter: Field) => read('SoLd', Buffer.concat([
	ascii('soLD'), int32(4),
	descriptor('null', {
		Idnt: text('a'), Type: long(2), Trnf: list(), frameStep: fraction, duration: fraction,
		'Sz  ': objc('Pnt ', { Wdth: doub(1), Hght: doub(1) }), Rslt: units('#Rsl', 72), warp: objc('warp', noWarp),
		filterFX: objc('filterFXStyle', {
			enab: bool(true),
			filterFXList: list(objc('filterFX', {
				'Nm  ': text('a'), enab: bool(true), hasoptions: bool(true), FrgC: black, BckC: black, filterID: long(777),
				blendOptions: objc('blendOptions', { Opct: units('#Prc', 100), 'Md  ': enumerated('BlnM', 'Nrml') }),
				Fltr: filter,
			})),
		}),
	}),
])).placedLayer.filter.list[0].filter;

const readPuppet = (fields: Fields) => readFilter(objc('rigidTransform', {
	rigidType: bool(false),
	puppetShapeList: list(objc('puppetShape', {
		originalVertexArray: raw(), deformedVertexArray: raw(), indexArray: raw(), pinOffsets: list(), posFinalPins: list(), PinP: list(),
		meshBoundaryPath: objc('pathClass', { pathComponents: list() }),
		...fields,
	})),
})).puppetShapeList[0];

const readBookColor = (bookKey: Field) => read('SoCo', descriptor('null', {
	'Clr ': objc('BkCl', { 'Bk  ': text('a'), 'Rd  ': doub(0), 'Grn ': doub(0), 'Bl  ': doub(0), bookKey }),
})).vectorFill.color.book.bookKey;

function readTips(heightMap: Field) {
	const desc = descriptor('null', {
		Brsh: list(objc('brushPreset', {
			'Nm  ': text('a'),
			Brsh: objc('dTips', {
				Angl: units('#Ang', 0), Dmtr: units('#Pxl', 1), Spcn: units('#Prc', 1), dtipsLengthRatio: units('#Prc', 1),
				dtipsHardness: units('#Prc', 1), dtipsGridSize: doub(1), dtipsErodibleTipHeightMap: heightMap,
			}),
		})),
	});
	const data = Buffer.concat([int16(6), int16(1), ascii('8BIMdesc'), int32(desc.byteLength), desc]);
	return (readAbr(data, { throwForMissingFeatures: true }).brushes[0].shape as any).tipsErodibleTipHeightMap;
}

describe('descriptors in place of lists and raw data', () => {
	it('rejects text engine data', () => {
		expect(() => readText(fakeBytes)).throw('Invalid EngineData, expected raw data');
	});

	it('rejects warp mesh points', () => {
		const values = list(doub(1), doub(2));
		expect(readWarp({ meshPoints: meshPoints(values, values) }).meshPoints).eql([{ x: 1, y: 1 }, { x: 2, y: 2 }]);
		expect(() => readWarp({ meshPoints: meshPoints(fakeList, values) })).throw('Invalid meshPoints values, expected a list');
		expect(() => readWarp({ meshPoints: meshPoints(values, fakeList) })).throw('Invalid meshPoints values, expected a list');
	});

	for (const key of ['quiltSliceX', 'quiltSliceY']) {
		it(`rejects warp ${key}`, () => {
			const envelope = (values: Field) => ({ meshPoints: list(), [key]: list(objc('UntF', { type: text(key), values })) });
			expect(readWarp(envelope(list(doub(1))))[key]).eql([1]);
			expect(() => readWarp(envelope(fakeList))).throw(`Invalid ${key} values, expected a list`);
		});
	}

	for (const key of ['pinOffsets', 'posFinalPins', 'PinP']) {
		it(`rejects puppet warp ${key}`, () => {
			expect(readPuppet({ [key]: list(doub(1), doub(2)) })[key === 'PinP' ? 'pinPosition' : key]).eql([{ x: 1, y: 2 }]);
			expect(() => readPuppet({ [key]: fakeList })).throw(`Invalid ${key}, expected a list`);
		});
	}

	for (const key of ['originalVertexArray', 'deformedVertexArray', 'indexArray']) {
		it(`rejects puppet warp ${key}`, () => {
			expect(readPuppet({ [key]: raw(0, 0, 0, 0, 0, 0, 0, 0) })[key]).eql(key === 'indexArray' ? [0, 0] : [{ x: 0, y: 0 }]);
			expect(() => readPuppet({ [key]: fakeBytes })).throw(`Invalid ${key}, expected raw data`);
		});
	}

	for (const key of ['Crv ', 'CrvR', 'CrvG', 'CrvB']) {
		it(`rejects camera raw curve (${key})`, () => {
			expect(() => readFilter(objc('Adobe Camera Raw Filter', { [key]: list(long(0), long(255)) }))).not.throw();
			expect(() => readFilter(objc('Adobe Camera Raw Filter', { [key]: fakeList }))).throw(`Invalid ${key}, expected a list`);
		});
	}

	it('rejects color book key', () => {
		expect(readBookColor(raw(65, 66))).equal('AB');
		expect(() => readBookColor(fakeBytes)).throw('Invalid bookKey, expected raw data');
	});

	it('rejects ABR erodible tip height map', () => {
		expect(readTips(raw(1, 2))).eql([1, 2]);
		expect(() => readTips(fakeBytes)).throw('Invalid dtipsErodibleTipHeightMap, expected raw data');
	});
});
