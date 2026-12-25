import { createEnum, filterGalleryClassID, ownValue } from './helpers';
import {
	gradientInterpolationMethodType, parseColor, parseColorLookup, parseGradient, presetKindType,
	serializeColor, serializeColorLookup, serializeGradient,
} from './descriptor';
import { ChannelMixerChannel, CMYK, ColorBalanceValues, Filter, FilterGalleryEffect } from './psd';

// Smart filters with all settings optional. Photoshop stores all settings of filters applied from a dialog, but only
// the settings that were provided for filters applied by a script, so missing settings are left out from public types.
//
// This file is a part of an import cycle (descriptor -> psdReader -> additionalInfo -> smartFilters -> descriptor),
// values imported from './descriptor' can be undefined when this file is loaded, use them only inside of functions.

interface Codec {
	parse(value: any): any;
	serialize(value: any): any;
}

type Field = [key: string, property: string, codec?: Codec];

interface FilterHandler {
	type: Filter['type'];
	filterID: number;
	name: string;
	classID: string;
	altClassID?: string;
	parse(desc: any): any; // returns undefined if filter is not supported
	serialize(filter: any): any;
}

// Filter ids are either 4 character codes or ids assigned to longer names by Photoshop when it starts. Assigned ids are
// different each time (and are ignored by Photoshop when opening a file), so they can't be used to identify the filter.
function charID(code: string) {
	return (code.charCodeAt(0) << 24) | (code.charCodeAt(1) << 16) | (code.charCodeAt(2) << 8) | code.charCodeAt(3);
}

function isCharID(id: number) {
	return id > 0xffffff;
}

function parseFields(desc: any, fields: Field[]) {
	const result: any = {};
	for (const [key, property, codec] of fields) {
		if (desc[key] !== undefined) result[property] = codec ? codec.parse(desc[key]) : desc[key];
	}
	return result;
}

function serializeFields(filter: any, fields: Field[]) {
	const result: any = {};
	for (const [key, property, codec] of fields) {
		if (filter[property] !== undefined) result[key] = codec ? codec.serialize(filter[property]) : filter[property];
	}
	return result;
}

function fieldsCodec(_name: string, _classID: string, fields: Field[]): Codec {
	return {
		parse: desc => parseFields(desc, fields),
		serialize: value => ({ _name, _classID, ...serializeFields(value, fields) }),
	};
}

interface EnumType {
	decode(value: string): any;
	encode(value: any): string;
}

function enumCodec(getEnum: EnumType | (() => EnumType)): Codec {
	const get = () => typeof getEnum === 'function' ? getEnum() : getEnum;
	return { parse: value => get().decode(value), serialize: value => get().encode(value) };
}

function percentValue(value: number) {
	return { units: 'Percent', value };
}

const color: Codec = { parse: value => parseColor(value), serialize: value => serializeColor(value) };

const gradient: Codec = {
	parse: value => parseGradient(value),
	serialize: value => ({ _name: 'Gradient', _classID: 'Grdn', ...serializeGradient(value) }),
};

// 0..1 value stored as percent, limits precision to avoid values like 7.000000000000001
const fraction: Codec = {
	parse: value => value.value / 100,
	serialize: (value: number) => percentValue(+(value * 100).toPrecision(15)),
};

const presetKind: Field = ['presetKind', 'presetKind', enumCodec(() => presetKindType)];

function fieldsHandler(type: Filter['type'], filterID: number, name: string, classID: string, fields: Field[]): FilterHandler {
	return {
		type, filterID, name, classID,
		parse: desc => parseFields(desc, fields),
		serialize: filter => serializeFields(filter, fields),
	};
}

// hue/saturation

const hueRanges = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'];

function parseHueSaturation(desc: any) {
	const result = parseFields(desc, [presetKind, ['Clrz', 'colorize']]);

	for (const a of desc.Adjs || []) {
		const values = { hue: a['H   '] ?? 0, saturation: a.Strt ?? 0, lightness: a.Lght ?? 0 };

		if (a.LclR === undefined) {
			result[desc.Clrz ? 'colorization' : 'master'] = values;
		} else if (a.LclR >= 1 && a.LclR <= hueRanges.length) {
			result[hueRanges[a.LclR - 1]] = { a: a.BgnR ?? 0, b: a.BgnS ?? 0, c: a.EndS ?? 0, d: a.EndR ?? 0, ...values };
		}
	}

	return result;
}

function serializeHueSaturation(filter: any) {
	const adjustments: any[] = [];

	function add(values: any, range: {}) {
		if (!values) return;
		adjustments.push({ _name: '', _classID: 'Hst2', ...range, 'H   ': values.hue ?? 0, Strt: values.saturation ?? 0, Lght: values.lightness ?? 0 });
	}

	add(filter.colorize ? filter.colorization : filter.master, {});

	hueRanges.forEach((property, i) => {
		const v = filter[property];
		if (v) add(v, { LclR: i + 1, BgnR: v.a ?? 0, BgnS: v.b ?? 0, EndS: v.c ?? 0, EndR: v.d ?? 0 });
	});

	return {
		...serializeFields(filter, [presetKind, ['Clrz', 'colorize']]),
		...(adjustments.length ? { Adjs: adjustments } : {}),
	};
}

// color balance

const colorBalance: Codec = {
	parse: (v: number[]): ColorBalanceValues => ({ cyanRed: v[0] ?? 0, magentaGreen: v[1] ?? 0, yellowBlue: v[2] ?? 0 }),
	serialize: (v: Partial<ColorBalanceValues>) => [v.cyanRed ?? 0, v.magentaGreen ?? 0, v.yellowBlue ?? 0],
};

// channel mixer, selective color (Photoshop doesn't store values that are 0)

function parsePercentValues(desc: any, fields: Field[]) {
	const result: any = {};
	for (const [key, property] of fields) result[property] = desc[key]?.value ?? 0;
	return result;
}

function serializePercentValues(values: any, fields: Field[]) {
	const result: any = {};
	for (const [key, property] of fields) {
		if (values[property]) result[key] = percentValue(values[property]);
	}
	return result;
}

const mixerFields: Field[] = [['Rd  ', 'red'], ['Grn ', 'green'], ['Bl  ', 'blue'], ['Cnst', 'constant']];

const mixerChannel: Codec = {
	parse: (desc): ChannelMixerChannel => parsePercentValues(desc, mixerFields),
	serialize: (value: Partial<ChannelMixerChannel>) => ({ _name: '', _classID: 'ChMx', ...serializePercentValues(value, mixerFields) }),
};

const correctionMethod = createEnum<'relative' | 'absolute'>('CrcM', 'relative', {
	relative: 'Rltv',
	absolute: 'Absl',
});

const selectiveColorFields: Field[] = [presetKind, ['Mthd', 'mode', enumCodec(() => correctionMethod)]];
const cmykFields: Field[] = [['Cyn ', 'c'], ['Mgnt', 'm'], ['Ylw ', 'y'], ['Blck', 'k']];
const selectiveColors: { [code: string]: string; } = {
	'Clrs.Rds ': 'reds',
	'Clrs.Ylws': 'yellows',
	'Clrs.Grns': 'greens',
	'Clrs.Cyns': 'cyans',
	'Clrs.Bls ': 'blues',
	'Clrs.Mgnt': 'magentas',
	'Clrs.Whts': 'whites',
	'Clrs.Ntrl': 'neutrals',
	'Clrs.Blks': 'blacks',
};

function parseSelectiveColor(desc: any) {
	const result = parseFields(desc, selectiveColorFields);
	for (const c of desc.ClrC || []) {
		const property = ownValue(selectiveColors, c.Clrs);
		if (property) result[property] = parsePercentValues(c, cmykFields) as CMYK;
	}
	return result;
}

function serializeSelectiveColor(filter: any) {
	const colors = Object.keys(selectiveColors)
		.filter(code => filter[selectiveColors[code]])
		.map(code => ({ _name: '', _classID: 'ClrC', Clrs: code, ...serializePercentValues(filter[selectiveColors[code]], cmykFields) }));

	return { ...serializeFields(filter, selectiveColorFields), ...(colors.length ? { ClrC: colors } : {}) };
}

// shadows/highlights

const correctionTones = fieldsCodec('Parameters', 'adaptCorrectTones', [
	['Amnt', 'amount', fraction],
	['Wdth', 'tonalWidth', fraction],
	['Rds ', 'radius'],
]);

// filter gallery

const lightDirections = ['bottom', 'bottom left', 'left', 'top left', 'top', 'top right', 'right', 'bottom right'];
const lightDirectionCodes = ['Bt', 'BL', 'Lf', 'TL', 'Tp', 'TR', 'Rg', 'BR'];

function lightDirectionCodec(prefix: string, codePrefix: string, def: string) {
	const map: { [key: string]: string; } = {};
	lightDirections.forEach((name, i) => map[name] = codePrefix + lightDirectionCodes[i]);
	return enumCodec(createEnum<string>(prefix, def, map));
}

const galleryFields: Field[] = [
	['BckL', 'backgroundLevel'],
	['Blnc', 'balance'],
	['BlcI', 'blackIntensity'],
	['BlcL', 'foregroundLevel'],
	['BrdT', 'borderThickness'],
	['Brgh', 'brightness'],
	['BrsD', 'brushDetail'],
	['BrsS', 'brushSize'],
	['BrsT', 'brushType', enumCodec(createEnum<string>('BrsT', 'simple', {
		'simple': 'BrSm',
		'light rough': 'BrsL',
		'dark rough': 'BrDR',
		'wide sharp': 'BrsW',
		'wide blurry': 'BrbW',
		'sparkle': 'BrSp',
	}))],
	['ClSz', 'cellSize'],
	['ChlA', 'chalkArea'],
	['ChAm', 'charcoalThickness'],
	['ChrA', 'charcoalArea'],
	['ClrA', 'clearAmount'],
	['Clr ', 'color', color],
	['Cntr', 'contrast'],
	['CrcB', 'crackBrightness'],
	['CrcD', 'crackDepth'],
	['CrcS', 'crackSpacing'],
	['DrkI', 'darkIntensity'],
	['Drkn', 'darkness'],
	['Dfnt', 'definition'],
	['Dnst', 'density'],
	['Dtl ', 'detail'],
	['DrcB', 'directionBalance'],
	['Dstr', 'distortion'],
	['EdgB', 'edgeBrightness'],
	['EdgF', 'edgeFidelity'],
	['EdgI', 'edgeIntensity'],
	['EdgS', 'edgeSimplicity'],
	['EdgT', 'edgeThickness'],
	['EdgW', 'edgeWidth'],
	['FbrL', 'fiberLength'],
	['FrgL', 'foregroundLevel'],
	['GlwA', 'glowAmount'],
	['Grn ', 'grain'],
	['Grns', 'graininess'],
	['Grnt', 'grainType', enumCodec(createEnum<string>('Grnt', 'regular', {
		regular: 'GrnR',
		soft: 'GrSf',
		sprinkles: 'GrSr',
		clumped: 'GrnC',
		contrasty: 'GrCn',
		enlarged: 'GrnE',
		stippled: 'GrSt',
		horizontal: 'GrnH',
		vertical: 'GrnV',
		speckle: 'GrSp',
	}))],
	['GrtW', 'groutWidth'],
	['HlSz', 'size'],
	['HghA', 'highlightArea'],
	['HghS', 'highlightStrength'],
	['ImgB', 'imageBalance'],
	['Intn', 'intensity'],
	['InvT', 'invertTexture'],
	['LgDr', 'lightDarkBalance'],
	['LghD', 'lightDirection', lightDirectionCodec('LghD', 'LD', 'bottom')],
	['LghP', 'lightDirection', lightDirectionCodec('LghP', 'LP', 'top')],
	['LghG', 'lightenGrout'],
	['LghI', 'lightIntensity'],
	['NmbL', 'levels'],
	['PprB', 'paperBrightness'],
	['Pncl', 'pencilWidth'],
	['Pstr', 'posterization'],
	['Rlf ', 'relief'],
	['RplM', 'rippleMagnitude'],
	['RplS', 'rippleSize'],
	['Scln', 'scaling'],
	['ScrT', 'patternType', enumCodec(createEnum<string>('ScrT', 'dot', { circle: 'ScrC', dot: 'ScrD', line: 'ScrL' }))],
	['ShdI', 'shadowIntensity'],
	['Shrp', 'sharpness'],
	['Sz  ', 'size'],
	['Smth', 'smoothness'],
	['Sftn', 'softness'],
	['SprR', 'sprayRadius'],
	['SqrS', 'squareSize'],
	['Strg', 'strength'],
	['StDt', 'strokeDetail'],
	['SDir', 'strokeDirection', enumCodec(createEnum<string>('StrD', 'right diagonal', {
		'right diagonal': 'SDRD',
		'horizontal': 'SDHz',
		'left diagonal': 'SDLD',
		'vertical': 'SDVt',
	}))],
	['StrL', 'strokeLength'],
	['StrP', 'strokePressure'],
	['StrS', 'strokeSize'],
	['StrW', 'strokeWidth'],
	['Txtr', 'texture'],
	['TxtC', 'textureCoverage'],
	['TlSz', 'tileSize'],
	['WhtI', 'whiteIntensity'],
	['WhtL', 'backgroundLevel'],
];

const textureType = createEnum<string>('TxtT', 'canvas', {
	'brick': 'TxBr',
	'burlap': 'TxBu',
	'canvas': 'TxCa',
	'sandstone': 'TxSt',
	'blocks': 'TxBl',
	'frosted': 'TxFr',
	'tiny lens': 'TxTL',
});

const galleryFieldsByKey: { [key: string]: Field; } = {};
for (const field of galleryFields) galleryFieldsByKey[field[0]] = field;

// type and settings of each effect ('TxtT' is either texture type or path to a custom texture file)
const galleryEffects: { [code: string]: [type: FilterGalleryEffect['type'], ...keys: string[]]; } = {
	AccE: ['accented edges', 'EdgW', 'EdgB', 'Smth'],
	AngS: ['angled strokes', 'DrcB', 'StrL', 'Shrp'],
	BsRl: ['bas relief', 'Dtl ', 'Smth', 'LghD'],
	ChlC: ['chalk & charcoal', 'ChrA', 'ChlA', 'StrP'],
	Chrc: ['charcoal', 'ChAm', 'Dtl ', 'LgDr'],
	Chrm: ['chrome', 'Dtl ', 'Smth'],
	ClrP: ['colored pencil', 'Pncl', 'StrP', 'PprB'],
	CntC: ['conte crayon', 'FrgL', 'BckL', 'TxtT', 'Scln', 'Rlf ', 'LghD', 'InvT'],
	Crql: ['craquelure', 'CrcS', 'CrcD', 'CrcB'],
	Crsh: ['crosshatch', 'StrL', 'Shrp', 'Strg'],
	'Ct  ': ['cutout', 'NmbL', 'EdgS', 'EdgF'],
	DrkS: ['dark strokes', 'Blnc', 'BlcI', 'WhtI'],
	DfsG: ['diffuse glow', 'Grns', 'GlwA', 'ClrA'],
	DryB: ['dry brush', 'BrsS', 'BrsD', 'Txtr'],
	FlmG: ['film grain', 'Grn ', 'HghA', 'Intn'],
	Frsc: ['fresco', 'BrsS', 'BrsD', 'Txtr'],
	'Gls ': ['glass', 'Dstr', 'Smth', 'TxtT', 'Scln', 'InvT'],
	GlwE: ['glowing edges', 'EdgW', 'EdgB', 'Smth'],
	'Grn ': ['grain', 'Intn', 'Cntr', 'Grnt'],
	GraP: ['graphic pen', 'StrL', 'LgDr', 'SDir'],
	HlfS: ['halftone pattern', 'HlSz', 'Cntr', 'ScrT'],
	InkO: ['ink outlines', 'StrL', 'DrkI', 'LghI'],
	MscT: ['mosaic tiles', 'TlSz', 'GrtW', 'LghG'],
	NGlw: ['neon glow', 'Sz  ', 'Brgh', 'Clr '],
	NtPr: ['note paper', 'ImgB', 'Grns', 'Rlf '],
	OcnR: ['ocean ripple', 'RplS', 'RplM'],
	PntD: ['paint daubs', 'Sz  ', 'Shrp', 'BrsT'],
	PltK: ['palette knife', 'StrS', 'StDt', 'Sftn'],
	Ptch: ['patchwork', 'SqrS', 'Rlf '],
	Phtc: ['photocopy', 'Dtl ', 'Drkn'],
	Plst: ['plaster', 'ImgB', 'Smth', 'LghP'],
	PlsW: ['plastic wrap', 'HghS', 'Dtl ', 'Smth'],
	PstE: ['poster edges', 'EdgT', 'EdgI', 'Pstr'],
	Rtcl: ['reticulation', 'Dnst', 'BlcL', 'WhtL'],
	RghP: ['rough pastels', 'StrL', 'StDt', 'TxtT', 'Scln', 'Rlf ', 'LghD', 'InvT'],
	SmdS: ['smudge stick', 'StrL', 'HghA', 'Intn'],
	'Spt ': ['spatter', 'SprR', 'Smth'],
	Spng: ['sponge', 'BrsS', 'Dfnt', 'Smth'],
	SprS: ['sprayed strokes', 'StrL', 'SprR', 'SDir'],
	StnG: ['stained glass', 'ClSz', 'BrdT', 'LghI'],
	Stmp: ['stamp', 'LgDr', 'Smth'],
	Smie: ['sumi-e', 'StrW', 'StrP', 'Cntr'],
	Txtz: ['texturizer', 'TxtT', 'Scln', 'Rlf ', 'LghD', 'InvT'],
	TrnE: ['torn edges', 'ImgB', 'Smth', 'Cntr'],
	Undr: ['underpainting', 'BrsS', 'TxtC', 'TxtT', 'Scln', 'Rlf ', 'LghD', 'InvT'],
	Wtrc: ['watercolor', 'BrsD', 'ShdI', 'Txtr'],
	WtrP: ['water paper', 'FbrL', 'Brgh', 'Cntr'],
};

function parseGalleryEffect(desc: any): FilterGalleryEffect | undefined {
	const effect = typeof desc.GEfk === 'string' ? ownValue(galleryEffects, desc.GEfk.split('.')[1]) : undefined;
	if (!effect) return undefined;

	const [type, ...keys] = effect;
	const result: any = { type };

	for (const key of keys) {
		const value = desc[key];
		if (value === undefined) continue;

		if (key === 'TxtT') {
			if (typeof value === 'string') result.textureType = textureType.decode(value);
			else result.textureFile = { signature: value.sig, path: value.path };
		} else {
			const [, property, codec] = galleryFieldsByKey[key];
			result[property] = codec ? codec.parse(value) : value;
		}
	}

	if (desc.FlRs !== undefined) result.randomSeed = desc.FlRs;
	if (desc.GELv !== undefined) result.visible = desc.GELv;
	return result;
}

function serializeGalleryEffect(effect: any) {
	const code = Object.keys(galleryEffects).find(code => galleryEffects[code][0] === effect.type);
	if (!code) throw new Error(`Unknown filter gallery effect: ${effect.type}`);

	const [, ...keys] = galleryEffects[code];
	const result: any = { GEfk: `GEft.${code}` };

	for (const key of keys) {
		if (key === 'TxtT') {
			if (effect.textureFile) result.TxtT = { sig: effect.textureFile.signature, path: effect.textureFile.path };
			else if (effect.textureType !== undefined) result.TxtT = textureType.encode(effect.textureType);
		} else {
			const [, property, codec] = galleryFieldsByKey[key];
			const value = effect[property];
			if (value !== undefined) result[key] = codec ? codec.serialize(value) : value;
		}
	}

	if (effect.randomSeed !== undefined) result.FlRs = effect.randomSeed;
	if (effect.visible !== undefined) result.GELv = effect.visible;
	return result;
}

function parseFilterGallery(desc: any) {
	const items: any[] = desc.GEfs || (desc.GEfk !== undefined ? [desc] : []);
	const effects = items.map(parseGalleryEffect);
	return effects.every(e => !!e) ? { effects } : undefined;
}

function serializeFilterGallery(filter: any) {
	const effects: any[] = (filter.effects || []).map(serializeGalleryEffect);
	if (!effects.length) return {};
	if (effects.length === 1) return effects[0]; // Photoshop stores single effect without a list
	return { GEfs: effects.map(e => ({ _name: 'Filter Gallery', _classID: filterGalleryClassID, ...e })) };
}

const handlers: FilterHandler[] = [
	{
		type: 'hue/saturation', filterID: charID('HStr'), name: 'Hue/Saturation', classID: 'HStr',
		parse: parseHueSaturation, serialize: serializeHueSaturation,
	},
	fieldsHandler('exposure', charID('Exps'), 'Exposure', 'Exps', [
		presetKind,
		['Exps', 'exposure'],
		['Ofst', 'offset'],
		['gammaCorrection', 'gamma'],
	]),
	fieldsHandler('vibrance', 153, 'Vibrance', 'vibrance', [
		['vibrance', 'vibrance'],
		['Strt', 'saturation'],
	]),
	fieldsHandler('color balance', charID('ClrB'), 'Color Balance', 'ClrB', [
		['ShdL', 'shadows', colorBalance],
		['MdtL', 'midtones', colorBalance],
		['HghL', 'highlights', colorBalance],
		['PrsL', 'preserveLuminosity'],
	]),
	fieldsHandler('black & white', charID('BanW'), 'Black & White', 'BanW', [
		presetKind,
		['Rd  ', 'reds'],
		['Yllw', 'yellows'],
		['Grn ', 'greens'],
		['Cyn ', 'cyans'],
		['Bl  ', 'blues'],
		['Mgnt', 'magentas'],
		['useTint', 'useTint'],
		['tintColor', 'tintColor', color],
	]),
	fieldsHandler('photo filter', 152, 'Photo Filter', 'photoFilter', [
		['Clr ', 'color', color],
		['Dnst', 'density'],
		['PrsL', 'preserveLuminosity'],
	]),
	{
		...fieldsHandler('gradient map', charID('GrMp'), 'Gradient Map', 'GrMp', [
			['Grad', 'gradient', gradient],
			['Dthr', 'dither'],
			['Rvrs', 'reverse'],
			['gradientsInterpolationMethod', 'interpolationMethod', enumCodec(() => gradientInterpolationMethodType)],
		]),
		altClassID: 'GdMp',
	},
	{
		type: 'selective color', filterID: charID('SlcC'), name: 'Selective Color', classID: 'SlcC',
		parse: parseSelectiveColor, serialize: serializeSelectiveColor,
	},
	fieldsHandler('threshold', charID('Thrs'), 'Threshold', 'Thrs', [['Lvl ', 'level']]),
	fieldsHandler('channel mixer', charID('ChnM'), 'Channel Mixer', 'ChnM', [
		presetKind,
		['Mnch', 'monochrome'],
		['Rd  ', 'red', mixerChannel],
		['Grn ', 'green', mixerChannel],
		['Bl  ', 'blue', mixerChannel],
		['Gry ', 'gray', mixerChannel],
	]),
	{
		type: 'color lookup', filterID: 154, name: 'Color Lookup', classID: 'colorLookup',
		parse: desc => parseColorLookup(desc), serialize: filter => serializeColorLookup(filter),
	},
	fieldsHandler('posterize', charID('Pstr'), 'Posterize', 'Pstr', [['Lvls', 'levels']]),
	fieldsHandler('shadows/highlights', 655, 'Shadow/Highlight', 'adaptCorrect', [
		['sdwM', 'shadows', correctionTones],
		['hglM', 'highlights', correctionTones],
		['BlcC', 'blackClip'],
		['WhtC', 'whiteClip'],
		['Cntr', 'midtoneContrast'],
		['ClrC', 'colorCorrection'],
	]),
	fieldsHandler('variations', charID('Vrtn'), 'Variations', 'Vrtn', [
		['RdGm', 'redGamma'],
		['GrnG', 'greenGamma'],
		['BlGm', 'blueGamma'],
		['RdWh', 'redWhite'],
		['GrnW', 'greenWhite'],
		['BlWh', 'blueWhite'],
		['RdBl', 'redBlack'],
		['GrnB', 'greenBlack'],
		['BlBl', 'blueBlack'],
		['Strt', 'saturation'],
	]),
	fieldsHandler('lens correction', charID('LnCr'), 'Lens Correction', 'LnCr', [
		['LnAg', 'autoGeometricDistortion'],
		['LnAc', 'autoChromaticAberration'],
		['LnAv', 'autoVignette'],
		['LnAs', 'autoScale'],
		['LnIp', 'profileInterpolation'],
		['LnFo', 'focusDistance'],
		['LnPr', 'profile'],
		['LnPp', 'profilePath'],
		['LnIa', 'distortion'],
		['LnI0', 'distortionCoefficient0'],
		['LnI1', 'distortionCoefficient1'],
		['LnI2', 'distortionCoefficient2'],
		['LnI3', 'distortionCoefficient3'],
		['LnRa', 'rotation'],
		['LnVp', 'verticalPerspective'],
		['LnHp', 'horizontalPerspective'],
		['LnSi', 'scale'],
		['LnFt', 'edgeFill'],
		['LnSb', 'vignetteAmount'],
		['LnSt', 'vignetteMidpoint'],
		['LnRc', 'redCyanFringe'],
		['LnGm', 'greenMagentaFringe'],
		['LnBy', 'blueYellowFringe'],
		['LnNa', 'gridSize'],
		['LnIh', 'gridOffsetX'],
		['LnIv', 'gridOffsetY'],
		['LnIs', 'gridColor', color],
		['LnNm', 'showGrid'],
	]),
	{
		type: 'filter gallery', filterID: charID('GEfc'), name: 'Filter Gallery', classID: filterGalleryClassID,
		parse: parseFilterGallery, serialize: serializeFilterGallery,
	},
];

/** Returns undefined for filters that are not supported */
export function parseSmartFilter(filterID: number, desc: any): { type: Filter['type']; filter: any; } | undefined {
	// filters applied by a script without any settings are stored without descriptor
	const handler = handlers.find(h => desc ? (h.classID === desc._classID || h.altClassID === desc._classID) : (isCharID(filterID) && h.filterID === filterID));
	const filter = handler?.parse(desc || {});
	return filter && { type: handler!.type, filter };
}

/** Returns undefined for filters that are not supported */
export function serializeSmartFilter(f: Filter): { Fltr?: any; filterID: number; } | undefined {
	const handler = handlers.find(h => h.type === f.type);
	if (!handler) return undefined;

	const { name: _name, classID: _classID, filterID } = handler;
	const desc = handler.serialize(('filter' in f && f.filter) || {});
	if (!Object.keys(desc).length && isCharID(filterID)) return { filterID };
	return { Fltr: { _name, _classID, ...desc }, filterID };
}
