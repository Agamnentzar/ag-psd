import { execFileSync } from 'child_process';
import * as path from 'path';
import { expect } from 'chai';
import './common';
import { Filter, FilterGalleryEffect, Layer } from '../psd';
import { infoHandlersMap } from '../additionalInfo';
import { createReader, readBytes, readFloat64, readInt32, readSignature, readUint32, readUint8, readUnicodeString, PsdReader } from '../psdReader';
import { createWriter, getWriterBuffer } from '../psdWriter';
import { readAsciiStringOrClassId } from '../descriptor';

type FilterSettings = Filter extends infer T ? T extends { type: infer U; filter: infer F; } ? { type: U; filter: F; } : never : never;

const psd = { width: 10, height: 10 };
const guid = '20953ddb-9391-11ec-b4f1-c15674f50bc4';

function createLayer(settings: any[]): Layer {
	const base = {
		name: 'filter', opacity: 1, blendMode: 'normal' as const, enabled: true, hasOptions: true,
		foregroundColor: { r: 0, g: 0, b: 0 }, backgroundColor: { r: 255, g: 255, b: 255 },
	};

	return {
		placedLayer: {
			id: guid, type: 'raster', transform: [0, 0, 10, 0, 10, 10, 0, 10], width: 10, height: 10,
			filter: {
				enabled: true, validAtPosition: true, maskEnabled: false, maskLinked: false, maskExtendWithWhite: false,
				list: settings.map(s => ({ ...base, ...s })),
			},
		},
	};
}

function writeFilters(settings: any[]) {
	const writer = createWriter();
	infoHandlersMap['SoLd'].write(writer, createLayer(settings), psd, { layerIds: new Set(), layerToId: new Map() });
	return getWriterBuffer(writer);
}

function readFilters(buffer: ArrayBuffer, throwForMissingFeatures = true): any[] {
	const reader = createReader(buffer);
	reader.throwForMissingFeatures = throwForMissingFeatures;
	const target: Layer = {};
	infoHandlersMap['SoLd'].read(reader, target, () => buffer.byteLength - reader.offset, psd, {} as any);
	return target.placedLayer!.filter!.list.map((f: any) => f.filter ? { type: f.type, filter: f.filter } : { type: f.type });
}

// describes descriptor including types of all fields
function dumpDescriptor(reader: PsdReader): string {
	readUnicodeString(reader); // name
	const classID = readAsciiStringOrClassId(reader);
	const fields: string[] = [];
	const count = readUint32(reader);
	for (let i = 0; i < count; i++) fields.push(`${readAsciiStringOrClassId(reader)}:${dumpValue(reader)}`);
	return `${classID}{${fields.join(', ')}}`;
}

function dumpValue(reader: PsdReader): string {
	const type = readSignature(reader);

	switch (type) {
		case 'Objc': return `Objc ${dumpDescriptor(reader)}`;
		case 'VlLs': {
			const items: string[] = [];
			const count = readInt32(reader);
			for (let i = 0; i < count; i++) items.push(dumpValue(reader));
			return `VlLs[${items.join(', ')}]`;
		}
		case 'long': return `long ${readInt32(reader)}`;
		case 'doub': return `doub ${readFloat64(reader)}`;
		case 'bool': return `bool ${!!readUint8(reader)}`;
		case 'enum': return `enum ${readAsciiStringOrClassId(reader)}.${readAsciiStringOrClassId(reader)}`;
		case 'TEXT': return `TEXT ${JSON.stringify(readUnicodeString(reader))}`;
		case 'UntF': return `UntF ${readSignature(reader)} ${readFloat64(reader)}`;
		case 'tdta': return `tdta ${readBytes(reader, readInt32(reader)).join(' ')}`;
		case 'Pth ': readBytes(reader, readInt32(reader)); return 'Pth ';
		default: throw new Error(`Unexpected type: ${type}`);
	}
}

function dumpFilters(buffer: ArrayBuffer) {
	const text = Buffer.from(buffer).toString('latin1');
	const result: { Fltr?: string; filterID?: string; }[] = [];
	let index = text.indexOf('filterFXListVlLs');
	const reader = createReader(buffer, index + 16);
	const count = readInt32(reader);

	for (let i = 0; i < count; i++) {
		readSignature(reader); // 'Objc'
		readUnicodeString(reader); // name
		readAsciiStringOrClassId(reader); // classID
		const fields = readUint32(reader);
		const item: any = {};
		for (let j = 0; j < fields; j++) item[readAsciiStringOrClassId(reader)] = dumpValue(reader);
		result.push({ Fltr: item.Fltr, filterID: item.filterID });
	}

	return result;
}

// expected descriptors were recorded from Photoshop
const filters: [FilterSettings, number, string][] = [
	[{ type: 'hue/saturation', filter: { presetKind: 'custom', colorize: false, master: { hue: 12, saturation: -20, lightness: 5 }, reds: { a: 315, b: 345, c: 15, d: 45, hue: 7, saturation: 30, lightness: -3 } } }, 1213428850, 'HStr{presetKind:enum presetKindType.presetKindCustom, Clrz:bool false, Adjs:VlLs[Objc Hst2{H   :long 12, Strt:long -20, Lght:long 5}, Objc Hst2{LclR:long 1, BgnR:long 315, BgnS:long 345, EndS:long 15, EndR:long 45, H   :long 7, Strt:long 30, Lght:long -3}]}'],
	[{ type: 'hue/saturation', filter: { presetKind: 'custom', colorize: true, colorization: { hue: 200, saturation: 40, lightness: 5 } } }, 1213428850, 'HStr{presetKind:enum presetKindType.presetKindCustom, Clrz:bool true, Adjs:VlLs[Objc Hst2{H   :long 200, Strt:long 40, Lght:long 5}]}'],
	[{ type: 'exposure', filter: { presetKind: 'custom', exposure: 1.25, offset: -0.05000000074506, gamma: 1.5 } }, 1165521011, 'Exps{presetKind:enum presetKindType.presetKindCustom, Exps:doub 1.25, Ofst:doub -0.05000000074506, gammaCorrection:doub 1.5}'],
	[{ type: 'vibrance', filter: { vibrance: 25, saturation: -10 } }, 153, 'vibrance{vibrance:long 25, Strt:long -10}'],
	[{ type: 'color balance', filter: { shadows: { cyanRed: 1, magentaGreen: 2, yellowBlue: 3 }, midtones: { cyanRed: -10, magentaGreen: 20, yellowBlue: 30 }, highlights: { cyanRed: 4, magentaGreen: 5, yellowBlue: -6 }, preserveLuminosity: true } }, 1131180610, 'ClrB{ShdL:VlLs[long 1, long 2, long 3], MdtL:VlLs[long -10, long 20, long 30], HghL:VlLs[long 4, long 5, long -6], PrsL:bool true}'],
	[{ type: 'black & white', filter: { presetKind: 'custom', reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80, useTint: false, tintColor: { r: 225.000457763672, g: 211.000671386719, b: 179.001159667969 } } }, 1113681495, 'BanW{presetKind:enum presetKindType.presetKindCustom, Rd  :long 40, Yllw:long 60, Grn :long 40, Cyn :long 60, Bl  :long 20, Mgnt:long 80, useTint:bool false, tintColor:Objc RGBC{Rd  :doub 225.000457763672, Grn :doub 211.000671386719, Bl  :doub 179.001159667969}}'],
	[{ type: 'photo filter', filter: { color: { l: 0.6706, a: 0.25196850393700787, b: 0.9448818897637795 }, density: 40, preserveLuminosity: true } }, 152, 'photoFilter{Clr :Objc LbCl{Lmnc:doub 67.06, A   :doub 32, B   :doub 120}, Dnst:long 40, PrsL:bool true}'],
	[{ type: 'channel mixer', filter: { presetKind: 'custom', red: { red: 80, green: 30, blue: 0, constant: 5 } } }, 1130917453, 'ChnM{presetKind:enum presetKindType.presetKindCustom, Rd  :Objc ChMx{Rd  :UntF #Prc 80, Grn :UntF #Prc 30, Cnst:UntF #Prc 5}}'],
	[{ type: 'channel mixer', filter: { presetKind: 'custom', monochrome: true, gray: { red: 40, green: 40, blue: 20, constant: 0 } } }, 1130917453, 'ChnM{presetKind:enum presetKindType.presetKindCustom, Mnch:bool true, Gry :Objc ChMx{Rd  :UntF #Prc 40, Grn :UntF #Prc 40, Bl  :UntF #Prc 20}}'],
	[{ type: 'selective color', filter: { presetKind: 'custom', mode: 'absolute', reds: { c: 1, m: 0, y: 5, k: 2 }, yellows: { c: 2, m: -1, y: 5, k: 2 }, greens: { c: 3, m: -2, y: 5, k: 2 }, cyans: { c: 4, m: -3, y: 5, k: 2 }, blues: { c: 5, m: -4, y: 5, k: 2 }, magentas: { c: 6, m: -5, y: 5, k: 2 }, whites: { c: 7, m: -6, y: 5, k: 2 }, neutrals: { c: 8, m: -7, y: 5, k: 2 }, blacks: { c: 9, m: -8, y: 5, k: 2 } } }, 1399612227, 'SlcC{presetKind:enum presetKindType.presetKindCustom, Mthd:enum CrcM.Absl, ClrC:VlLs[Objc ClrC{Clrs:enum Clrs.Rds , Cyn :UntF #Prc 1, Ylw :UntF #Prc 5, Blck:UntF #Prc 2}, Objc ClrC{Clrs:enum Clrs.Ylws, Cyn :UntF #Prc 2, Mgnt:UntF #Prc -1, Ylw :UntF #Prc 5, Blck:UntF #Prc 2}, Objc ClrC{Clrs:enum Clrs.Grns, Cyn :UntF #Prc 3, Mgnt:UntF #Prc -2, Ylw :UntF #Prc 5, Blck:UntF #Prc 2}, Objc ClrC{Clrs:enum Clrs.Cyns, Cyn :UntF #Prc 4, Mgnt:UntF #Prc -3, Ylw :UntF #Prc 5, Blck:UntF #Prc 2}, Objc ClrC{Clrs:enum Clrs.Bls , Cyn :UntF #Prc 5, Mgnt:UntF #Prc -4, Ylw :UntF #Prc 5, Blck:UntF #Prc 2}, Objc ClrC{Clrs:enum Clrs.Mgnt, Cyn :UntF #Prc 6, Mgnt:UntF #Prc -5, Ylw :UntF #Prc 5, Blck:UntF #Prc 2}, Objc ClrC{Clrs:enum Clrs.Whts, Cyn :UntF #Prc 7, Mgnt:UntF #Prc -6, Ylw :UntF #Prc 5, Blck:UntF #Prc 2}, Objc ClrC{Clrs:enum Clrs.Ntrl, Cyn :UntF #Prc 8, Mgnt:UntF #Prc -7, Ylw :UntF #Prc 5, Blck:UntF #Prc 2}, Objc ClrC{Clrs:enum Clrs.Blks, Cyn :UntF #Prc 9, Mgnt:UntF #Prc -8, Ylw :UntF #Prc 5, Blck:UntF #Prc 2}]}'],
	[{ type: 'threshold', filter: { level: 100 } }, 1416131187, 'Thrs{Lvl :long 100}'],
	[{ type: 'posterize', filter: { levels: 6 } }, 1349743730, 'Pstr{Lvls:long 6}'],
	[{ type: 'gradient map', filter: { gradient: { type: 'solid', name: 'Foreground to Background', smoothness: 1, colorStops: [{ color: { r: 106.0000012815, g: 161.000005602837, b: 255 }, location: 0, midpoint: 0.5 }, { color: { r: 255, g: 255, b: 255 }, location: 1, midpoint: 0.5 }], opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 1, location: 1, midpoint: 0.5 }] } } }, 1198673264, 'GrMp{Grad:Objc Grdn{Nm  :TEXT "Foreground to Background", GrdF:enum GrdF.CstS, Intr:doub 4096, Clrs:VlLs[Objc Clrt{Clr :Objc RGBC{Rd  :doub 106.0000012815, Grn :doub 161.000005602837, Bl  :doub 255}, Type:enum Clry.UsrS, Lctn:long 0, Mdpn:long 50}, Objc Clrt{Clr :Objc RGBC{Rd  :doub 255, Grn :doub 255, Bl  :doub 255}, Type:enum Clry.UsrS, Lctn:long 4096, Mdpn:long 50}], Trns:VlLs[Objc TrnS{Opct:UntF #Prc 100, Lctn:long 0, Mdpn:long 50}, Objc TrnS{Opct:UntF #Prc 100, Lctn:long 4096, Mdpn:long 50}]}}'],
	[{ type: 'shadows/highlights', filter: { shadows: { amount: 0.35, tonalWidth: 0.5, radius: 30 }, highlights: { amount: 0, tonalWidth: 0.5, radius: 30 }, blackClip: 0.01, whiteClip: 0.01, midtoneContrast: 0, colorCorrection: 20 } }, 655, 'adaptCorrect{sdwM:Objc adaptCorrectTones{Amnt:UntF #Prc 35, Wdth:UntF #Prc 50, Rds :long 30}, hglM:Objc adaptCorrectTones{Amnt:UntF #Prc 0, Wdth:UntF #Prc 50, Rds :long 30}, BlcC:doub 0.01, WhtC:doub 0.01, Cntr:long 0, ClrC:long 20}'],
];

// default settings of each filter gallery effect
const galleryEffects: [FilterGalleryEffect, string][] = [
	[{ type: 'colored pencil', pencilWidth: 4, strokePressure: 8, paperBrightness: 25 }, '{GEfk:enum GEft.ClrP, Pncl:long 4, StrP:long 8, PprB:long 25}'],
	[{ type: 'cutout', levels: 4, edgeSimplicity: 4, edgeFidelity: 2 }, '{GEfk:enum GEft.Ct  , NmbL:long 4, EdgS:long 4, EdgF:long 2}'],
	[{ type: 'dry brush', brushSize: 2, brushDetail: 8, texture: 1 }, '{GEfk:enum GEft.DryB, BrsS:long 2, BrsD:long 8, Txtr:long 1}'],
	[{ type: 'film grain', grain: 4, highlightArea: 0, intensity: 10 }, '{GEfk:enum GEft.FlmG, Grn :long 4, HghA:long 0, Intn:long 10}'],
	[{ type: 'fresco', brushSize: 2, brushDetail: 8, texture: 1 }, '{GEfk:enum GEft.Frsc, BrsS:long 2, BrsD:long 8, Txtr:long 1}'],
	[{ type: 'neon glow', size: 5, brightness: 15, color: { r: 0, g: 0, b: 255 } }, '{GEfk:enum GEft.NGlw, Sz  :long 5, Brgh:long 15, Clr :Objc RGBC{Rd  :doub 0, Grn :doub 0, Bl  :doub 255}}'],
	[{ type: 'paint daubs', size: 8, sharpness: 7, brushType: 'simple' }, '{GEfk:enum GEft.PntD, Sz  :long 8, Shrp:long 7, BrsT:enum BrsT.BrSm}'],
	[{ type: 'palette knife', strokeSize: 25, strokeDetail: 3, softness: 0 }, '{GEfk:enum GEft.PltK, StrS:long 25, StDt:long 3, Sftn:long 0}'],
	[{ type: 'plastic wrap', highlightStrength: 15, detail: 9, smoothness: 7 }, '{GEfk:enum GEft.PlsW, HghS:long 15, Dtl :long 9, Smth:long 7}'],
	[{ type: 'poster edges', edgeThickness: 2, edgeIntensity: 1, posterization: 2 }, '{GEfk:enum GEft.PstE, EdgT:long 2, EdgI:long 1, Pstr:long 2}'],
	[{ type: 'rough pastels', strokeLength: 6, strokeDetail: 4, textureType: 'canvas', scaling: 100, relief: 20, lightDirection: 'bottom', invertTexture: false }, '{GEfk:enum GEft.RghP, StrL:long 6, StDt:long 4, TxtT:enum TxtT.TxCa, Scln:long 100, Rlf :long 20, LghD:enum LghD.LDBt, InvT:bool false}'],
	[{ type: 'smudge stick', strokeLength: 2, highlightArea: 0, intensity: 10 }, '{GEfk:enum GEft.SmdS, StrL:long 2, HghA:long 0, Intn:long 10}'],
	[{ type: 'sponge', brushSize: 2, definition: 12, smoothness: 5 }, '{GEfk:enum GEft.Spng, BrsS:long 2, Dfnt:long 12, Smth:long 5}'],
	[{ type: 'underpainting', brushSize: 6, textureCoverage: 16, textureType: 'canvas', scaling: 100, relief: 4, lightDirection: 'top', invertTexture: false }, '{GEfk:enum GEft.Undr, BrsS:long 6, TxtC:long 16, TxtT:enum TxtT.TxCa, Scln:long 100, Rlf :long 4, LghD:enum LghD.LDTp, InvT:bool false}'],
	[{ type: 'watercolor', brushDetail: 9, shadowIntensity: 1, texture: 1 }, '{GEfk:enum GEft.Wtrc, BrsD:long 9, ShdI:long 1, Txtr:long 1}'],
	[{ type: 'accented edges', edgeWidth: 2, edgeBrightness: 38, smoothness: 5 }, '{GEfk:enum GEft.AccE, EdgW:long 2, EdgB:long 38, Smth:long 5}'],
	[{ type: 'angled strokes', directionBalance: 50, strokeLength: 15, sharpness: 3 }, '{GEfk:enum GEft.AngS, DrcB:long 50, StrL:long 15, Shrp:long 3}'],
	[{ type: 'crosshatch', strokeLength: 9, sharpness: 6, strength: 1 }, '{GEfk:enum GEft.Crsh, StrL:long 9, Shrp:long 6, Strg:long 1}'],
	[{ type: 'dark strokes', balance: 5, blackIntensity: 6, whiteIntensity: 2 }, '{GEfk:enum GEft.DrkS, Blnc:long 5, BlcI:long 6, WhtI:long 2}'],
	[{ type: 'ink outlines', strokeLength: 4, darkIntensity: 20, lightIntensity: 10 }, '{GEfk:enum GEft.InkO, StrL:long 4, DrkI:long 20, LghI:long 10}'],
	[{ type: 'spatter', sprayRadius: 10, smoothness: 5 }, '{GEfk:enum GEft.Spt , SprR:long 10, Smth:long 5}'],
	[{ type: 'sprayed strokes', strokeLength: 12, sprayRadius: 7, strokeDirection: 'right diagonal' }, '{GEfk:enum GEft.SprS, StrL:long 12, SprR:long 7, SDir:enum StrD.SDRD}'],
	[{ type: 'sumi-e', strokeWidth: 10, strokePressure: 2, contrast: 16 }, '{GEfk:enum GEft.Smie, StrW:long 10, StrP:long 2, Cntr:long 16}'],
	[{ type: 'diffuse glow', graininess: 6, glowAmount: 10, clearAmount: 15 }, '{GEfk:enum GEft.DfsG, Grns:long 6, GlwA:long 10, ClrA:long 15}'],
	[{ type: 'glass', distortion: 5, smoothness: 3, textureType: 'frosted', scaling: 100, invertTexture: false }, '{GEfk:enum GEft.Gls , Dstr:long 5, Smth:long 3, TxtT:enum TxtT.TxFr, Scln:long 100, InvT:bool false}'],
	[{ type: 'ocean ripple', rippleSize: 9, rippleMagnitude: 9 }, '{GEfk:enum GEft.OcnR, RplS:long 9, RplM:long 9}'],
	[{ type: 'bas relief', detail: 13, smoothness: 3, lightDirection: 'bottom' }, '{GEfk:enum GEft.BsRl, Dtl :long 13, Smth:long 3, LghD:enum LghD.LDBt}'],
	[{ type: 'chalk & charcoal', charcoalArea: 6, chalkArea: 6, strokePressure: 1 }, '{GEfk:enum GEft.ChlC, ChrA:long 6, ChlA:long 6, StrP:long 1}'],
	[{ type: 'charcoal', charcoalThickness: 1, detail: 5, lightDarkBalance: 50 }, '{GEfk:enum GEft.Chrc, ChAm:long 1, Dtl :long 5, LgDr:long 50}'],
	[{ type: 'chrome', detail: 4, smoothness: 7 }, '{GEfk:enum GEft.Chrm, Dtl :long 4, Smth:long 7}'],
	[{ type: 'conte crayon', foregroundLevel: 11, backgroundLevel: 7, textureType: 'canvas', scaling: 100, relief: 4, lightDirection: 'top', invertTexture: false }, '{GEfk:enum GEft.CntC, FrgL:long 11, BckL:long 7, TxtT:enum TxtT.TxCa, Scln:long 100, Rlf :long 4, LghD:enum LghD.LDTp, InvT:bool false}'],
	[{ type: 'graphic pen', strokeLength: 15, lightDarkBalance: 50, strokeDirection: 'right diagonal' }, '{GEfk:enum GEft.GraP, StrL:long 15, LgDr:long 50, SDir:enum StrD.SDRD}'],
	[{ type: 'halftone pattern', size: 1, contrast: 5, patternType: 'dot' }, '{GEfk:enum GEft.HlfS, HlSz:long 1, Cntr:long 5, ScrT:enum ScrT.ScrD}'],
	[{ type: 'note paper', imageBalance: 25, graininess: 10, relief: 11 }, '{GEfk:enum GEft.NtPr, ImgB:long 25, Grns:long 10, Rlf :long 11}'],
	[{ type: 'photocopy', detail: 7, darkness: 8 }, '{GEfk:enum GEft.Phtc, Dtl :long 7, Drkn:long 8}'],
	[{ type: 'plaster', imageBalance: 20, smoothness: 2, lightDirection: 'top' }, '{GEfk:enum GEft.Plst, ImgB:long 20, Smth:long 2, LghP:enum LghP.LPTp}'],
	[{ type: 'reticulation', density: 12, foregroundLevel: 40, backgroundLevel: 5 }, '{GEfk:enum GEft.Rtcl, Dnst:long 12, BlcL:long 40, WhtL:long 5}'],
	[{ type: 'stamp', lightDarkBalance: 25, smoothness: 5 }, '{GEfk:enum GEft.Stmp, LgDr:long 25, Smth:long 5}'],
	[{ type: 'torn edges', imageBalance: 25, smoothness: 11, contrast: 17 }, '{GEfk:enum GEft.TrnE, ImgB:long 25, Smth:long 11, Cntr:long 17}'],
	[{ type: 'water paper', fiberLength: 15, brightness: 60, contrast: 80 }, '{GEfk:enum GEft.WtrP, FbrL:long 15, Brgh:long 60, Cntr:long 80}'],
	[{ type: 'glowing edges', edgeWidth: 2, edgeBrightness: 6, smoothness: 5 }, '{GEfk:enum GEft.GlwE, EdgW:long 2, EdgB:long 6, Smth:long 5}'],
	[{ type: 'craquelure', crackSpacing: 15, crackDepth: 6, crackBrightness: 9 }, '{GEfk:enum GEft.Crql, CrcS:long 15, CrcD:long 6, CrcB:long 9}'],
	[{ type: 'grain', intensity: 40, contrast: 50, grainType: 'regular' }, '{GEfk:enum GEft.Grn , Intn:long 40, Cntr:long 50, Grnt:enum Grnt.GrnR}'],
	[{ type: 'mosaic tiles', tileSize: 12, groutWidth: 3, lightenGrout: 9 }, '{GEfk:enum GEft.MscT, TlSz:long 12, GrtW:long 3, LghG:long 9}'],
	[{ type: 'patchwork', squareSize: 4, relief: 8 }, '{GEfk:enum GEft.Ptch, SqrS:long 4, Rlf :long 8}'],
	[{ type: 'stained glass', cellSize: 10, borderThickness: 4, lightIntensity: 3 }, '{GEfk:enum GEft.StnG, ClSz:long 10, BrdT:long 4, LghI:long 3}'],
	[{ type: 'texturizer', textureType: 'canvas', scaling: 100, relief: 4, lightDirection: 'top', invertTexture: false }, '{GEfk:enum GEft.Txtz, TxtT:enum TxtT.TxCa, Scln:long 100, Rlf :long 4, LghD:enum LghD.LDTp, InvT:bool false}'],
];

const profile = new Uint8Array([1, 2, 3]);
const lut3DFileData = new Uint8Array([4, 5]);

describe('smart filters', () => {
	for (const [settings, filterID, expected] of filters) {
		it(`reads and writes ${settings.type} filter`, () => {
			const input = JSON.stringify(settings);
			const buffer = writeFilters([settings]);
			expect(dumpFilters(buffer)).eql([{ Fltr: `Objc ${expected}`, filterID: `long ${filterID}` }]);
			expect(readFilters(buffer)).eql([settings]);
			expect(JSON.stringify(settings)).equal(input); // input is not changed
		});
	}

	for (const [effect, expected] of galleryEffects) {
		it(`reads and writes ${effect.type} filter gallery effect`, () => {
			const settings = { type: 'filter gallery', filter: { effects: [effect] } };
			const buffer = writeFilters([settings]);
			expect(dumpFilters(buffer)).eql([{ Fltr: `Objc GEfc${expected}`, filterID: 'long 1195730531' }]);
			expect(readFilters(buffer)).eql([settings]);
		});
	}

	it('reads and writes list of filter gallery effects', () => {
		const effects: FilterGalleryEffect[] = [
			...galleryEffects.map(e => e[0]),
			{ type: 'glowing edges', edgeWidth: 2, visible: false },
			{ type: 'grain', grainType: 'speckle', randomSeed: 444438032 },
			{ type: 'glass', textureFile: { signature: 'txtu', path: 'C:\\texture.psd' }, scaling: 50, invertTexture: true },
		];
		const settings = { type: 'filter gallery', filter: { effects } };
		const buffer = writeFilters([settings]);
		const items = galleryEffects.map(e => `Objc GEfc${e[1]}`);
		items.push('Objc GEfc{GEfk:enum GEft.GlwE, EdgW:long 2, GELv:bool false}');
		items.push('Objc GEfc{GEfk:enum GEft.Grn , Grnt:enum Grnt.GrSp, FlRs:long 444438032}');
		items.push('Objc GEfc{GEfk:enum GEft.Gls , TxtT:Pth , Scln:long 50, InvT:bool true}');
		expect(dumpFilters(buffer)[0].Fltr).equal(`Objc GEfc{GEfs:VlLs[${items.join(', ')}]}`);
		expect(readFilters(buffer)).eql([settings]);
	});

	it('reads and writes color lookup, lens correction, variations and noise gradient map', () => {
		const list = [
			{
				type: 'color lookup', filter: {
					lookupType: '3dlut', name: 'test.CUBE', dither: true, profile, lutFormat: 'cube', dataOrder: 'rgb', tableOrder: 'bgr',
					lut3DFileData, lut3DFileName: 'test.CUBE',
				},
			},
			{ type: 'lens correction', filter: { autoScale: true, profilePath: 'test.lcp', distortion: 5, rotation: 12, edgeFill: 2, vignetteAmount: -30, vignetteMidpoint: 50, gridColor: { r: 127, g: 127, b: 127 } } },
			{ type: 'variations', filter: { redGamma: 1.25, greenGamma: 1, redWhite: 240, blueBlack: 5, saturation: 10 } },
			{
				type: 'gradient map', filter: {
					gradient: { type: 'noise', name: 'n', roughness: 0.5, colorModel: 'rgb', randomSeed: 3, restrictColors: true, addTransparency: false, min: [0, 0, 0, 0], max: [1, 1, 1, 1] },
					dither: true, reverse: true, interpolationMethod: 'classic',
				},
			},
		];
		const buffer = writeFilters(list);
		const dump = dumpFilters(buffer);
		expect(dump[0].Fltr).contain('profile:tdta 1 2 3, LUTFormat:enum LUTFormatType.LUTFormatCUBE');
		expect(dump[1].Fltr).equal('Objc LnCr{LnAs:bool true, LnPp:TEXT "test.lcp", LnIa:doub 5, LnRa:doub 12, LnFt:long 2, LnSb:doub -30, LnSt:long 50, LnIs:Objc RGBC{Rd  :doub 127, Grn :doub 127, Bl  :doub 127}}');
		expect(dump[2].Fltr).equal('Objc Vrtn{RdGm:doub 1.25, GrnG:doub 1, RdWh:long 240, BlBl:long 5, Strt:long 10}');
		expect(readFilters(buffer)).eql(list);
	});

	it('reads and writes filters without settings', () => {
		const types = [...filters.map(f => f[0].type), 'color lookup', 'variations', 'lens correction'];
		const list: any[] = types.map(type => ({ type, filter: {} }));
		list.push({ type: 'filter gallery', filter: { effects: [] } });
		const buffer = writeFilters(list);
		for (const f of dumpFilters(buffer)) {
			// ids below are assigned by Photoshop at runtime, filter can only be identified by its class
			const classID: string | undefined = ({ 'long 152': 'photoFilter', 'long 153': 'vibrance', 'long 154': 'colorLookup', 'long 655': 'adaptCorrect' } as any)[f.filterID!];
			expect(f.Fltr).equal(classID && `Objc ${classID}{}`);
		}
		expect(readFilters(buffer)).eql(list);
	});

	it('identifies filters by class instead of id assigned by Photoshop', () => {
		const settings = { type: 'vibrance', filter: { vibrance: 25 } };
		const buffer = writeFilters([settings]);
		const view = new DataView(buffer);
		const offset = Buffer.from(buffer).indexOf('filterIDlong') + 12;
		expect(view.getInt32(offset)).equal(153);
		view.setInt32(offset, 157);
		expect(readFilters(buffer)).eql([settings]);
	});

	it('avoids floating point noise in percent values', () => {
		const buffer = writeFilters([{ type: 'shadows/highlights', filter: { shadows: { amount: 0.07 } } }]);
		expect(dumpFilters(buffer)[0].Fltr).equal('Objc adaptCorrect{sdwM:Objc adaptCorrectTones{Amnt:UntF #Prc 7}}');
	});

	it('does not depend on import order', () => {
		// modules import each other, values imported by smartFilters can be undefined while it's being loaded
		for (const file of ['abr', 'descriptor', 'psdReader', 'additionalInfo', 'smartFilters']) {
			const code = `
				require('./${file}');
				const { serializeSmartFilter, parseSmartFilter } = require('./smartFilters');
				const check = (type, filter) => {
					const { Fltr, filterID } = serializeSmartFilter({ type, filter });
					if (JSON.stringify(parseSmartFilter(filterID, Fltr)) !== JSON.stringify({ type, filter })) throw new Error(type);
				};
				check('exposure', { presetKind: 'custom', exposure: 1 });
				check('photo filter', { color: { r: 1, g: 2, b: 3 } });
				check('gradient map', { interpolationMethod: 'classic' });
				check('color lookup', { lookupType: '3dlut' });
				check('filter gallery', { effects: [{ type: 'chrome', detail: 4 }] });`;
			// compile cache would be written to 'dist' if NODE_COMPILE_CACHE is a relative path, restarting tests in watch mode
			const env = { ...process.env, NODE_DISABLE_COMPILE_CACHE: '1' };
			execFileSync(process.execPath, ['-e', code], { cwd: path.join(__dirname, '..'), env, stdio: 'pipe' });
		}
	});

	it('skips filter gallery with unknown effect', () => {
		const buffer = writeFilters([{ type: 'filter gallery', filter: { effects: [{ type: 'chrome', detail: 4 }] } }]);
		const bytes = Buffer.from(buffer);
		bytes.write('Xxxx', bytes.indexOf('Chrm'), 'latin1');
		expect(readFilters(buffer, false)).eql([]);
		expect(() => readFilters(buffer)).throw('Unknown filter classId: GEfc');
	});

	it('throws when writing unknown filter gallery effect', () => {
		expect(() => writeFilters([{ type: 'filter gallery', filter: { effects: [{ type: 'foo' }] } }])).throw('Unknown filter gallery effect: foo');
	});
});
