export type BlendMode = 'pass through' | 'normal' | 'dissolve' | 'darken' | 'multiply' |
	'color burn' | 'linear burn' | 'darker color' | 'lighten' | 'screen' | 'color dodge' |
	'linear dodge' | 'lighter color' | 'overlay' | 'soft light' | 'hard light' |
	'vivid light' | 'linear light' | 'pin light' | 'hard mix' | 'difference' | 'exclusion' |
	'subtract' | 'divide' | 'hue' | 'saturation' | 'color' | 'luminosity' | 'linear height' | 'height' | 'subtraction';

export const enum ColorMode {
	Bitmap = 0,
	Grayscale = 1,
	Indexed = 2,
	RGB = 3,
	CMYK = 4,
	// 5
	// 6
	Multichannel = 7,
	Duotone = 8,
	Lab = 9,
}

export const enum SectionDividerType {
	Other = 0,
	OpenFolder = 1,
	ClosedFolder = 2,
	BoundingSectionDivider = 3,
}

export type RGBA = { r: number; g: number; b: number; a: number; }; // values from 0 to 255
export type RGB = { r: number; g: number; b: number; }; // values from 0 to 255
export type FRGB = { fr: number; fg: number; fb: number; }; // values from 0 to 1 (can be above 1, can be negative)
export type HSB = { h: number; s: number; b: number; }; // values from 0 to 1
export type CMYK = { c: number; m: number; y: number; k: number; }; // values from 0 to 255
export type LAB = { l: number; a: number; b: number; }; // values `l` from 0 to 1; `a` and `b` from -1 to 1
export type Grayscale = { k: number }; // values from 0 to 255
export interface ColorBookInfo {
	book: string; // name of the color book (e.g. 'PANTONE+® Solid Coated')
	name: string; // name of the color in the book (e.g. 'PANTONE 688 C')
	bookID: number;
	bookKey: string; // unique key of the color in the book
}
// `book` is only present for colors picked from color books (Pantone, etc.) in descriptors, color values are the
// book color converted to document color space
export type Color = (RGBA | RGB | FRGB | HSB | CMYK | LAB | Grayscale) & { book?: ColorBookInfo; };

export interface EffectContour {
	name: string;
	curve: { x: number; y: number; curved?: boolean; }[]; // curved: smooth point (corner point if false)
}

export interface EffectPattern {
	name: string;
	id: string; // pattern data is stored in `patterns` field of the document
}

export interface LayerEffectShadow {
	present?: boolean;
	showInDialog?: boolean;
	enabled?: boolean;
	size?: UnitsValue;
	angle?: number;
	distance?: UnitsValue;
	color?: Color;
	blendMode?: BlendMode;
	opacity?: number;
	useGlobalLight?: boolean;
	antialiased?: boolean;
	contour?: EffectContour;
	choke?: UnitsValue; // spread
	noise?: number;
	layerConceals?: boolean; // only drop shadow
}

export interface LayerEffectsOuterGlow {
	present?: boolean;
	showInDialog?: boolean;
	enabled?: boolean;
	size?: UnitsValue;
	color?: Color;
	blendMode?: BlendMode;
	opacity?: number;
	source?: GlowSource;
	technique?: GlowTechnique;
	antialiased?: boolean;
	noise?: number;
	range?: number;
	choke?: UnitsValue;
	jitter?: number;
	contour?: EffectContour;
	gradient?: EffectSolidGradient | EffectNoiseGradient;
	interpolationMethod?: InterpolationMethod;
}

export interface LayerEffectInnerGlow {
	present?: boolean;
	showInDialog?: boolean;
	enabled?: boolean;
	size?: UnitsValue;
	color?: Color;
	blendMode?: BlendMode;
	opacity?: number;
	source?: GlowSource;
	technique?: GlowTechnique;
	antialiased?: boolean;
	noise?: number;
	range?: number;
	choke?: UnitsValue; // spread
	jitter?: number;
	contour?: EffectContour;
	gradient?: EffectSolidGradient | EffectNoiseGradient;
	interpolationMethod?: InterpolationMethod;
}

export interface LayerEffectBevel {
	present?: boolean;
	showInDialog?: boolean;
	enabled?: boolean;
	size?: UnitsValue;
	angle?: number;
	strength?: number; // depth
	highlightBlendMode?: BlendMode;
	shadowBlendMode?: BlendMode;
	highlightColor?: Color;
	shadowColor?: Color;
	style?: BevelStyle;
	highlightOpacity?: number;
	shadowOpacity?: number;
	soften?: UnitsValue;
	useGlobalLight?: boolean;
	altitude?: number;
	technique?: BevelTechnique;
	direction?: BevelDirection;
	useTexture?: boolean;
	useShape?: boolean;
	antialiasGloss?: boolean;
	contour?: EffectContour; // gloss contour
	shapeContour?: EffectContour; // contour of the bevel shape, used when `useShape` is enabled
	range?: number;
	antialiased?: boolean;
}

export interface LayerEffectSolidFill {
	present?: boolean;
	showInDialog?: boolean;
	enabled?: boolean;
	blendMode?: BlendMode;
	color?: Color;
	opacity?: number;
}

export interface LayerEffectStroke {
	present?: boolean;
	showInDialog?: boolean;
	enabled?: boolean;
	overprint?: boolean;
	size?: UnitsValue;
	position?: 'inside' | 'center' | 'outside';
	fillType?: 'color' | 'gradient' | 'pattern';
	blendMode?: BlendMode;
	opacity?: number;
	color?: Color;
	gradient?: (EffectSolidGradient | EffectNoiseGradient) & ExtraGradientInfo;
	pattern?: EffectPattern & ExtraPatternInfo;
}

export interface LayerEffectSatin {
	present?: boolean;
	showInDialog?: boolean;
	enabled?: boolean;
	size?: UnitsValue;
	blendMode?: BlendMode;
	color?: Color;
	antialiased?: boolean;
	opacity?: number;
	distance?: UnitsValue;
	invert?: boolean;
	angle?: number;
	contour?: EffectContour;
}

export interface LayerEffectPatternOverlay {
	present?: boolean;
	showInDialog?: boolean;
	enabled?: boolean;
	blendMode?: BlendMode;
	opacity?: number;
	scale?: number;
	angle?: number;
	pattern?: EffectPattern;
	phase?: { x: number; y: number; };
	align?: boolean;
}

export interface EffectSolidGradient {
	name: string;
	type: 'solid';
	smoothness?: number;
	colorStops: ColorStop[];
	opacityStops: OpacityStop[];
}

export interface EffectNoiseGradient {
	name: string;
	type: 'noise';
	roughness?: number;
	colorModel?: 'rgb' | 'hsb' | 'lab' | 'hsl';
	randomSeed?: number;
	restrictColors?: boolean;
	addTransparency?: boolean;
	min: number[];
	max: number[];
}

export interface LayerEffectGradientOverlay {
	present?: boolean;
	showInDialog?: boolean;
	enabled?: boolean;
	blendMode?: string;
	opacity?: number;
	align?: boolean;
	scale?: number;
	dither?: boolean;
	reverse?: boolean;
	type?: GradientStyle;
	offset?: { x: number; y: number; };
	gradient?: EffectSolidGradient | EffectNoiseGradient;
	interpolationMethod?: InterpolationMethod;
	angle?: number; // degrees
}

export interface LayerEffectsInfo {
	disabled?: boolean;
	scale?: number;
	dropShadow?: LayerEffectShadow[];
	innerShadow?: LayerEffectShadow[];
	outerGlow?: LayerEffectsOuterGlow;
	innerGlow?: LayerEffectInnerGlow;
	bevel?: LayerEffectBevel;
	solidFill?: LayerEffectSolidFill[];
	satin?: LayerEffectSatin;
	stroke?: LayerEffectStroke[];
	gradientOverlay?: LayerEffectGradientOverlay[];
	patternOverlay?: LayerEffectPatternOverlay; // pattern is referenced only by name/id
}

export type PixelArray = Uint8ClampedArray | Uint8Array | Uint16Array | Float32Array;

export interface PixelData {
	data: PixelArray; // type depends on document bit depth
	width: number;
	height: number;
}

export interface LayerMaskData {
	top?: number;
	left?: number;
	bottom?: number;
	right?: number;
	defaultColor?: number;
	disabled?: boolean;
	positionRelativeToLayer?: boolean;
	fromVectorData?: boolean; // set to true if the mask is generated from vector data, false if it's a bitmap provided by user
	userMaskDensity?: number;
	userMaskFeather?: number; // px
	vectorMaskDensity?: number;
	vectorMaskFeather?: number;
	canvas?: HTMLCanvasElement;
	imageData?: PixelData;
}

export type TextGridding = 'none' | 'round';
export type Orientation = 'horizontal' | 'vertical';
export type AntiAlias = 'none' | 'sharp' | 'crisp' | 'strong' | 'smooth' | 'platform' | 'platformLCD';
export type WarpStyle =
	'none' | 'arc' | 'arcLower' | 'arcUpper' | 'arch' | 'bulge' | 'shellLower' | 'shellUpper' | 'flag' |
	'wave' | 'fish' | 'rise' | 'fisheye' | 'inflate' | 'squeeze' | 'twist' | 'custom' | 'cylinder';
export type BevelStyle = 'outer bevel' | 'inner bevel' | 'emboss' | 'pillow emboss' | 'stroke emboss';
export type BevelTechnique = 'smooth' | 'chisel hard' | 'chisel soft';
export type BevelDirection = 'up' | 'down';
export type GlowTechnique = 'softer' | 'precise';
export type GlowSource = 'edge' | 'center';
export type GradientStyle = 'linear' | 'radial' | 'angle' | 'reflected' | 'diamond' | 'shape burst';
export type Justification = 'left' | 'right' | 'center' | 'justify-left' | 'justify-right' | 'justify-center' | 'justify-all';
export type LineCapType = 'butt' | 'round' | 'square';
export type LineJoinType = 'miter' | 'round' | 'bevel';
export type LineAlignment = 'inside' | 'center' | 'outside';
export type InterpolationMethod = 'classic' | 'perceptual' | 'linear' | 'smooth';

export interface Warp {
	style?: WarpStyle;
	value?: number;
	values?: number[];
	perspective?: number;
	perspectiveOther?: number;
	rotate?: Orientation;
	// for custom warps
	bounds?: { top: UnitsValue; left: UnitsValue; bottom: UnitsValue; right: UnitsValue; };
	uOrder?: number;
	vOrder?: number;
	deformNumRows?: number;
	deformNumCols?: number;
	customEnvelopeWarp?: {
		quiltSliceX?: number[];
		quiltSliceY?: number[];
		// 16 points from top left to bottom right, rows first, all points are relative to the first point
		meshPoints: { x: number; y: number; }[];
	};
}

export interface Animations {
	activeAnimation?: number;
	frames: {
		id: number;
		delay: number;
		dispose?: 'auto' | 'none' | 'dispose';
		globalAngle?: number; // global light angle in this frame
		globalAltitude?: number; // global light altitude in this frame
	}[];
	animations: {
		id: number;
		frames: number[];
		repeats?: number;
		activeFrame?: number;
	}[];
}

export interface Font {
	name: string;
	script?: number;
	type?: number;
	synthetic?: number;
}

export interface ParagraphStyle {
	justification?: Justification;
	firstLineIndent?: number;
	startIndent?: number;
	endIndent?: number;
	spaceBefore?: number;
	spaceAfter?: number;
	autoHyphenate?: boolean;
	hyphenatedWordSize?: number;
	preHyphen?: number;
	postHyphen?: number;
	consecutiveHyphens?: number;
	zone?: number;
	wordSpacing?: number[];
	letterSpacing?: number[];
	glyphSpacing?: number[];
	autoLeading?: number;
	leadingType?: number;
	hanging?: boolean;
	burasagari?: boolean;
	kinsokuOrder?: number;
	everyLineComposer?: boolean;
}

export interface ParagraphStyleRun {
	length: number;
	style: ParagraphStyle;
}

export interface TextStyle {
	font?: Font;
	fontSize?: number;
	fauxBold?: boolean;
	fauxItalic?: boolean;
	autoLeading?: boolean;
	leading?: number;
	horizontalScale?: number;
	verticalScale?: number;
	tracking?: number;
	autoKerning?: boolean;
	kerning?: number;
	baselineShift?: number;
	fontCaps?: number; // 0 - none, 1 - small caps, 2 - all caps
	fontBaseline?: number; // 0 - normal, 1 - superscript, 2 - subscript
	underline?: boolean;
	strikethrough?: boolean;
	ligatures?: boolean;
	dLigatures?: boolean;
	baselineDirection?: number;
	tsume?: number;
	styleRunAlignment?: number;
	language?: number;
	noBreak?: boolean;
	fillColor?: Color;
	strokeColor?: Color;
	fillFlag?: boolean;
	strokeFlag?: boolean;
	fillFirst?: boolean;
	yUnderline?: number;
	outlineWidth?: number;
	characterDirection?: number;
	hindiNumbers?: boolean;
	kashida?: number;
	diacriticPos?: number;
}

export interface TextStyleRun {
	length: number;
	style: TextStyle;
}

export interface TextGridInfo {
	isOn?: boolean;
	show?: boolean;
	size?: number;
	leading?: number;
	color?: Color;
	leadingFillColor?: Color;
	alignLineHeightToGridFlags?: boolean;
}

export interface UnitsBounds {
	top: UnitsValue;
	left: UnitsValue;
	right: UnitsValue;
	bottom: UnitsValue;
}

export interface TextPath {
	name?: number[]; // TODO: this is probably not a name
	bezierCurve?: {
		controlPoints: number[]; // 8 values per bezier curve
	};
	data: {
		// TODO: other fields
		type?: number;
		orientation?: number;
		frameMatrix: number[];
		textRange: number[];
		rowGutter?: number;
		columnGutter?: number;
		baselineAlignment?: {
			flag?: number;
			min?: number;
		};
		pathData: {
			// TODO: other fields
			reversed?: boolean;
			spacing?: number;
		};
	};
	uuid?: string;
}

export interface LayerTextData {
	text: string;
	transform?: number[]; // 2d transform matrix [xx, xy, yx, yy, tx, ty]
	antiAlias?: AntiAlias;
	gridding?: TextGridding;
	orientation?: Orientation;
	index?: number; // index of Editor in extra editor data related to this layer
	warp?: Warp;
	substitutesUsed?: boolean; // missing fonts were substituted
	clickPoint?: { x: number; y: number; }; // text click point (Photoshop 7)
	textOnPath?: {
		type?: string; // raw enum value, e.g. 'TxTo'
		direction?: string; // raw enum value, e.g. 'TxCW'
		mirror?: boolean;
	};
	verticalAlignment?: number; // raw value of `VAlign`
	top?: number;
	left?: number;
	bottom?: number;
	right?: number;

	gridInfo?: TextGridInfo;
	useFractionalGlyphWidths?: boolean;
	style?: TextStyle; // base style
	styleRuns?: TextStyleRun[]; // spans of different style
	paragraphStyle?: ParagraphStyle; // base paragraph style
	paragraphStyleRuns?: ParagraphStyleRun[]; // style for each line

	superscriptSize?: number;
	superscriptPosition?: number;
	subscriptSize?: number;
	subscriptPosition?: number;
	smallCapSize?: number;

	shapeType?: 'point' | 'box';
	pointBase?: number[];
	boxBounds?: number[];
	bounds?: UnitsBounds;
	boundingBox?: UnitsBounds;

	/** This is read-only field, any changes will not be saved */
	textPath?: TextPath;
}

export interface PatternInfo {
	name: string;
	id: string;
	x: number;
	y: number;
	bounds: { x: number; y: number; w: number, h: number; };
	data: Uint8Array;
}

export interface BezierKnot {
	linked: boolean;
	points: number[]; // x0, y0, x1, y1, x2, y2
}

export type BooleanOperation = 'exclude' | 'combine' | 'subtract' | 'intersect';

export interface BezierPath {
	open: boolean;
	operation?: BooleanOperation;
	knots: BezierKnot[];
	fillRule: 'even-odd' | 'non-zero';
}

export interface ExtraGradientInfo {
	style?: GradientStyle;
	scale?: number;
	angle?: number;
	dither?: boolean;
	interpolationMethod?: InterpolationMethod;
	reverse?: boolean;
	align?: boolean;
	offset?: { x: number; y: number; };
	aspectRatio?: number;
	noisePreSeed?: number;
}

export interface ExtraPatternInfo {
	align?: boolean;
	linked?: boolean;
	phase?: { x: number; y: number; };
	scale?: number;
	angle?: number;
}

export type VectorContent = { type: 'color'; color: Color; } |
	(EffectSolidGradient & ExtraGradientInfo) |
	(EffectNoiseGradient & ExtraGradientInfo) |
	(EffectPattern & { type: 'pattern'; } & ExtraPatternInfo);

export type RenderingIntent = 'perceptual' | 'saturation' | 'relative colorimetric' | 'absolute colorimetric';

export type Units = 'Pixels' | 'Points' | 'Picas' | 'Millimeters' | 'Centimeters' | 'Inches' | 'None' | 'Density' | 'Distance'; // Distance is in points (1/72 inch)

export interface UnitsValue {
	units: Units;
	value: number;
}

export interface BrightnessAdjustment {
	type: 'brightness/contrast';
	brightness?: number;
	contrast?: number;
	meanValue?: number;
	useLegacy?: boolean;
	labColorOnly?: boolean;
	auto?: boolean;
}

export interface LevelsAdjustmentChannel {
	shadowInput: number;
	highlightInput: number;
	shadowOutput: number;
	highlightOutput: number;
	midtoneInput: number;
}

export interface PresetInfo {
	presetKind?: number;
	presetFileName?: string;
}

export interface LevelsAdjustment extends PresetInfo {
	type: 'levels';
	// levels for each channel, index 0 is composite channel, followed by document color channels (red, green, blue for RGB,
	// cyan, magenta, yellow, black for CMYK, gray for Grayscale), missing channels use default values (no change)
	channels?: LevelsAdjustmentChannel[];
}

export type CurvesAdjustmentChannel = { input: number; output: number; }[];

export interface CurvesAdjustment extends PresetInfo {
	type: 'curves';
	// curve for each channel, index 0 is composite channel, followed by document color channels (red, green, blue for RGB,
	// cyan, magenta, yellow, black for CMYK, gray for Grayscale), missing or empty curve means no change to the channel
	channels?: CurvesAdjustmentChannel[];
	// curves drawn with pencil tool, lookup table of 256 output values (0-255) for each channel (same indexing as
	// `channels`), missing or empty table means no change to the channel, used instead of `channels` when present
	values?: number[][];
}

export interface ExposureAdjustment extends PresetInfo {
	type: 'exposure';
	exposure?: number;
	offset?: number;
	gamma?: number;
}

export interface VibranceAdjustment {
	type: 'vibrance';
	vibrance?: number;
	saturation?: number;
}

export interface HueSaturationAdjustmentChannel {
	a: number;
	b: number;
	c: number;
	d: number;
	hue: number;
	saturation: number;
	lightness: number;
}

export interface HueSaturationAdjustment extends PresetInfo {
	type: 'hue/saturation';
	colorize?: boolean;
	colorization?: {
		hue: number; // 0..360
		saturation: number; // 0..100
		lightness: number; // -100..100
	};
	master?: {
		hue: number;
		saturation: number;
		lightness: number;
	};
	reds?: HueSaturationAdjustmentChannel;
	yellows?: HueSaturationAdjustmentChannel;
	greens?: HueSaturationAdjustmentChannel;
	cyans?: HueSaturationAdjustmentChannel;
	blues?: HueSaturationAdjustmentChannel;
	magentas?: HueSaturationAdjustmentChannel;
}

export interface ColorBalanceValues {
	cyanRed: number;
	magentaGreen: number;
	yellowBlue: number;
}

export interface ColorBalanceAdjustment {
	type: 'color balance';
	shadows?: ColorBalanceValues;
	midtones?: ColorBalanceValues;
	highlights?: ColorBalanceValues;
	preserveLuminosity?: boolean;
}

export interface BlackAndWhiteAdjustment extends PresetInfo {
	type: 'black & white';
	reds?: number;
	yellows?: number;
	greens?: number;
	cyans?: number;
	blues?: number;
	magentas?: number;
	useTint?: boolean;
	tintColor?: Color;
}

export interface PhotoFilterAdjustment {
	type: 'photo filter';
	color?: Color;
	density?: number;
	preserveLuminosity?: boolean;
}

// Amount of each source channel in percent. In CMYK documents `red`, `green`, `blue` and `black` are cyan, magenta, yellow
// and black source channels, and `red`, `green`, `blue` and `gray` fields of the adjustment are cyan, magenta, yellow and
// black output channels.
export interface ChannelMixerChannel {
	red: number;
	green: number;
	blue: number;
	black?: number; // missing if 0, not used in RGB documents, not supported by smart filters
	constant: number;
}

export interface ChannelMixerAdjustment extends PresetInfo {
	type: 'channel mixer';
	monochrome?: boolean;
	red?: ChannelMixerChannel;
	green?: ChannelMixerChannel;
	blue?: ChannelMixerChannel;
	gray?: ChannelMixerChannel;
}

export interface ColorLookupAdjustment {
	type: 'color lookup';
	lookupType?: '3dlut' | 'abstractProfile' | 'deviceLinkProfile';
	name?: string;
	dither?: boolean;
	profile?: Uint8Array;
	lutFormat?: 'look' | 'cube' | '3dl';
	dataOrder?: 'rgb' | 'bgr';
	tableOrder?: 'rgb' | 'bgr';
	lut3DFileData?: Uint8Array;
	lut3DFileName?: string;
}

export interface InvertAdjustment {
	type: 'invert';
}

export interface PosterizeAdjustment {
	type: 'posterize';
	levels?: number;
}

export interface ThresholdAdjustment {
	type: 'threshold';
	level?: number;
}

export interface ColorStop {
	color: Color;
	location: number;
	midpoint: number;
	type?: 'foreground' | 'background'; // stop uses foreground/background color (`color` is the color at the time of saving)
}

export interface OpacityStop {
	opacity: number;
	location: number;
	midpoint: number;
}

export interface GradientMapAdjustment {
	type: 'gradient map';
	name?: string;
	gradientType: 'solid' | 'noise';
	dither?: boolean;
	reverse?: boolean;
	method?: InterpolationMethod;
	// solid
	smoothness?: number;
	colorStops?: ColorStop[];
	opacityStops?: OpacityStop[];
	// noise
	roughness?: number;
	colorModel?: 'rgb' | 'hsb' | 'lab';
	randomSeed?: number;
	restrictColors?: boolean;
	addTransparency?: boolean;
	min?: number[];
	max?: number[];
}

export interface SelectiveColorAdjustment {
	type: 'selective color';
	mode?: 'relative' | 'absolute';
	reds?: CMYK;
	yellows?: CMYK;
	greens?: CMYK;
	cyans?: CMYK;
	blues?: CMYK;
	magentas?: CMYK;
	whites?: CMYK;
	neutrals?: CMYK;
	blacks?: CMYK;
}

export type LinkedFile = {
	id: string; // must be in a GUID format (example: 20953ddb-9391-11ec-b4f1-c15674f50bc4)
	name: string;
	type?: string;
	creator?: string;
	data?: Uint8Array;
	time?: string; // for external files
	descriptor?: {
		compInfo: { compID: number; originalCompID: number; };
	};
	childDocumentID?: string;
	assetModTime?: number;
	assetLockedState?: number;

	// external files
	linkedFile?: {
		fileSize: number;
		name: string;
		fullPath: string;
		originalPath: string;
		relativePath: string;
		alias?: string; // binary data of macOS alias record (one character per byte)
	};
}

export interface LevelsFilterAdjustment {
	channels: ('composite' | 'red' | 'green' | 'blue')[];
	shadowInput?: number; // 0..255
	highlightInput?: number; // 0..255
	shadowOutput?: number; // 0..255
	highlightOutput?: number; // 0..255
	midtoneInput?: number; // gamma, 1 by default
}

export type FilterGalleryStrokeDirection = 'right diagonal' | 'horizontal' | 'left diagonal' | 'vertical';
export type FilterGalleryLightDirection = 'bottom' | 'bottom left' | 'left' | 'top left' | 'top' | 'top right' | 'right' | 'bottom right';

export interface FilterGalleryTexture {
	textureType?: 'brick' | 'burlap' | 'canvas' | 'sandstone' | 'blocks' | 'frosted' | 'tiny lens';
	textureFile?: { signature: string; path: string; }; // custom texture, used instead of `textureType`
	scaling?: number; // percent
	invertTexture?: boolean;
}

// setting values are the same as in Photoshop filter gallery dialog
export type FilterGalleryEffect = {
	visible?: boolean; // effect is visible if missing
	randomSeed?: number; // only used by effects with random patterns
} & (
	{ type: 'accented edges'; edgeWidth?: number; edgeBrightness?: number; smoothness?: number; } |
	{ type: 'angled strokes'; directionBalance?: number; strokeLength?: number; sharpness?: number; } |
	{ type: 'bas relief'; detail?: number; smoothness?: number; lightDirection?: FilterGalleryLightDirection; } |
	{ type: 'chalk & charcoal'; charcoalArea?: number; chalkArea?: number; strokePressure?: number; } |
	{ type: 'charcoal'; charcoalThickness?: number; detail?: number; lightDarkBalance?: number; } |
	{ type: 'chrome'; detail?: number; smoothness?: number; } |
	{ type: 'colored pencil'; pencilWidth?: number; strokePressure?: number; paperBrightness?: number; } |
	(FilterGalleryTexture & { type: 'conte crayon'; foregroundLevel?: number; backgroundLevel?: number; relief?: number; lightDirection?: FilterGalleryLightDirection; }) |
	{ type: 'craquelure'; crackSpacing?: number; crackDepth?: number; crackBrightness?: number; } |
	{ type: 'crosshatch'; strokeLength?: number; sharpness?: number; strength?: number; } |
	{ type: 'cutout'; levels?: number; edgeSimplicity?: number; edgeFidelity?: number; } |
	{ type: 'dark strokes'; balance?: number; blackIntensity?: number; whiteIntensity?: number; } |
	{ type: 'diffuse glow'; graininess?: number; glowAmount?: number; clearAmount?: number; } |
	{ type: 'dry brush'; brushSize?: number; brushDetail?: number; texture?: number; } |
	{ type: 'film grain'; grain?: number; highlightArea?: number; intensity?: number; } |
	{ type: 'fresco'; brushSize?: number; brushDetail?: number; texture?: number; } |
	(FilterGalleryTexture & { type: 'glass'; distortion?: number; smoothness?: number; }) |
	{ type: 'glowing edges'; edgeWidth?: number; edgeBrightness?: number; smoothness?: number; } |
	{ type: 'grain'; intensity?: number; contrast?: number; grainType?: 'regular' | 'soft' | 'sprinkles' | 'clumped' | 'contrasty' | 'enlarged' | 'stippled' | 'horizontal' | 'vertical' | 'speckle'; } |
	{ type: 'graphic pen'; strokeLength?: number; lightDarkBalance?: number; strokeDirection?: FilterGalleryStrokeDirection; } |
	{ type: 'halftone pattern'; size?: number; contrast?: number; patternType?: 'circle' | 'dot' | 'line'; } |
	{ type: 'ink outlines'; strokeLength?: number; darkIntensity?: number; lightIntensity?: number; } |
	{ type: 'mosaic tiles'; tileSize?: number; groutWidth?: number; lightenGrout?: number; } |
	{ type: 'neon glow'; size?: number; brightness?: number; color?: Color; } |
	{ type: 'note paper'; imageBalance?: number; graininess?: number; relief?: number; } |
	{ type: 'ocean ripple'; rippleSize?: number; rippleMagnitude?: number; } |
	{ type: 'paint daubs'; size?: number; sharpness?: number; brushType?: 'simple' | 'light rough' | 'dark rough' | 'wide sharp' | 'wide blurry' | 'sparkle'; } |
	{ type: 'palette knife'; strokeSize?: number; strokeDetail?: number; softness?: number; } |
	{ type: 'patchwork'; squareSize?: number; relief?: number; } |
	{ type: 'photocopy'; detail?: number; darkness?: number; } |
	{ type: 'plaster'; imageBalance?: number; smoothness?: number; lightDirection?: FilterGalleryLightDirection; } |
	{ type: 'plastic wrap'; highlightStrength?: number; detail?: number; smoothness?: number; } |
	{ type: 'poster edges'; edgeThickness?: number; edgeIntensity?: number; posterization?: number; } |
	{ type: 'reticulation'; density?: number; foregroundLevel?: number; backgroundLevel?: number; } |
	(FilterGalleryTexture & { type: 'rough pastels'; strokeLength?: number; strokeDetail?: number; relief?: number; lightDirection?: FilterGalleryLightDirection; }) |
	{ type: 'smudge stick'; strokeLength?: number; highlightArea?: number; intensity?: number; } |
	{ type: 'spatter'; sprayRadius?: number; smoothness?: number; } |
	{ type: 'sponge'; brushSize?: number; definition?: number; smoothness?: number; } |
	{ type: 'sprayed strokes'; strokeLength?: number; sprayRadius?: number; strokeDirection?: FilterGalleryStrokeDirection; } |
	{ type: 'stained glass'; cellSize?: number; borderThickness?: number; lightIntensity?: number; } |
	{ type: 'stamp'; lightDarkBalance?: number; smoothness?: number; } |
	{ type: 'sumi-e'; strokeWidth?: number; strokePressure?: number; contrast?: number; } |
	(FilterGalleryTexture & { type: 'texturizer'; relief?: number; lightDirection?: FilterGalleryLightDirection; }) |
	{ type: 'torn edges'; imageBalance?: number; smoothness?: number; contrast?: number; } |
	(FilterGalleryTexture & { type: 'underpainting'; brushSize?: number; textureCoverage?: number; relief?: number; lightDirection?: FilterGalleryLightDirection; }) |
	{ type: 'watercolor'; brushDetail?: number; shadowIntensity?: number; texture?: number; } |
	{ type: 'water paper'; fiberLength?: number; brightness?: number; contrast?: number; }
);

export interface ShadowsHighlightsTones {
	amount?: number; // 0..1
	tonalWidth?: number; // 0..1
	radius?: number; // px
}

type FilterVariant = {
	type: 'average' | 'blur' | 'blur more';
} | {
	type: 'box blur';
	filter: {
		radius: UnitsValue;
	};
} | {
	type: 'gaussian blur';
	filter: {
		radius: UnitsValue;
	};
} | {
	type: 'motion blur';
	filter: {
		angle: number; // in degrees
		distance: UnitsValue;
	};
} | {
	type: 'radial blur';
	filter: {
		amount: number;
		method: 'spin' | 'zoom';
		quality: 'draft' | 'good' | 'best';
	};
} | {
	type: 'shape blur';
	filter: {
		radius: UnitsValue;
		customShape: { name: string; id: string };
	};
} | {
	type: 'smart blur';
	filter: {
		radius: number;
		threshold: number;
		quality: 'low' | 'medium' | 'high';
		mode: 'normal' | 'edge only' | 'overlay edge';
	};
} | {
	type: 'surface blur';
	filter: {
		radius: UnitsValue;
		threshold: number;
	};
} | {
	type: 'displace';
	filter: {
		horizontalScale: number;
		verticalScale: number;
		displacementMap: 'stretch to fit' | 'tile';
		undefinedAreas: 'wrap around' | 'repeat edge pixels';
		displacementFile: {
			signature: string;
			path: string;
		};
	};
} | {
	type: 'pinch';
	filter: {
		amount: number;
	};
} | {
	type: 'polar coordinates';
	filter: {
		conversion: 'rectangular to polar' | 'polar to rectangular';
	};
} | {
	type: 'ripple';
	filter: {
		amount: number;
		size: 'small' | 'medium' | 'large';
	};
} | {
	type: 'shear';
	filter: {
		shearPoints: { x: number; y: number }[];
		shearStart: number;
		shearEnd: number;
		undefinedAreas: 'wrap around' | 'repeat edge pixels';
	};
} | {
	type: 'spherize';
	filter: {
		amount: number;
		mode: 'normal' | 'horizontal only' | 'vertical only';
	};
} | {
	type: 'twirl';
	filter: {
		angle: number; // degrees
	};
} | {
	type: 'wave';
	filter: {
		numberOfGenerators: number;
		type: 'sine' | 'triangle' | 'square';
		wavelength: { min: number; max: number };
		amplitude: { min: number; max: number };
		scale: { x: number; y: number };
		randomSeed: number;
		undefinedAreas: 'wrap around' | 'repeat edge pixels';
	};
} | {
	type: 'zigzag';
	filter: {
		amount: number;
		ridges: number;
		style: 'around center' | 'out from center' | 'pond ripples';
	};
} | {
	type: 'add noise';
	filter: {
		amount: number; // 0..1
		distribution: 'uniform' | 'gaussian';
		monochromatic: boolean;
		randomSeed: number;
	};
} | {
	type: 'despeckle';
} | {
	type: 'dust and scratches';
	filter: {
		radius: number; // pixels
		threshold: number; // levels
	};
} | {
	type: 'median';
	filter: {
		radius: UnitsValue;
	};
} | {
	type: 'reduce noise';
	filter: {
		preset: string;
		removeJpegArtifact: boolean;
		reduceColorNoise: number; // 0..1
		sharpenDetails: number; // 0..1
		channelDenoise: {
			channels: ('red' | 'green' | 'blue' | 'composite')[];
			amount: number;
			preserveDetails?: number; // percent
		}[];
	};
} | {
	type: 'color halftone';
	filter: {
		radius: number; // pixels
		angle1: number; // degrees
		angle2: number; // degrees
		angle3: number; // degrees
		angle4: number; // degrees
	};
} | {
	type: 'crystallize';
	filter: {
		cellSize: number;
		randomSeed: number;
	};
} | {
	type: 'facet' | 'fragment';
} | {
	type: 'mezzotint';
	filter: {
		type: 'fine dots' | 'medium dots' | 'grainy dots' | 'coarse dots' | 'short lines' | 'medium lines' | 'long lines' | 'short strokes' | 'medium strokes' | 'long strokes';
		randomSeed: number;
	};
} | {
	type: 'mosaic';
	filter: {
		cellSize: UnitsValue;
	};
} | {
	type: 'pointillize';
	filter: {
		cellSize: number;
		randomSeed: number;
	};
} | {
	type: 'clouds';
	filter: {
		randomSeed: number;
	};
} | {
	type: 'difference clouds';
	filter: {
		randomSeed: number;
	};
} | {
	type: 'fibers';
	filter: {
		variance: number;
		strength: number;
		randomSeed: number;
	};
} | {
	type: 'lens flare';
	filter: {
		brightness: number; // percent
		position: { x: number; y: number; };
		lensType: '50-300mm zoom' | '32mm prime' | '105mm prime' | 'movie prime';
	};
} /*| {
	type: 'lighting effects';
	filter: {
		lights: Light3D;
		cameraPosition: Position3D;
		gloss: number;
		metallic: number;
		exposure: number;
		ambience: number;
		ambientColor: Color;
		// TODO: BmpA, BmpC / Hotspot / color ?
		width: number;
		height: number;
	};
}*/ | {
	type: 'sharpen' | 'sharpen edges' | 'sharpen more';
} | {
	type: 'smart sharpen';
	filter: {
		amount: number; // 0..1
		radius: UnitsValue;
		threshold: number;
		angle: number; // degrees
		moreAccurate: boolean;
		blur: 'gaussian blur' | 'lens blur' | 'motion blur';
		preset: string;
		shadow: {
			fadeAmount: number; // 0..1
			tonalWidth: number; // 0..1
			radius: number; // px
		};
		highlight: {
			fadeAmount: number; // 0..1
			tonalWidth: number; // 0..1
			radius: number; // px
		};
	};
} | {
	type: 'unsharp mask';
	filter: {
		amount: number; // 0..1
		radius: UnitsValue;
		threshold: number; // levels
	};
} | {
	type: 'diffuse';
	filter: {
		mode: 'normal' | 'darken only' | 'lighten only' | 'anisotropic';
		randomSeed: number;
	};
} | {
	type: 'emboss';
	filter: {
		angle: number; // degrees
		height: number; // pixels
		amount: number; // percent
	};
} | {
	type: 'extrude';
	filter: {
		type: 'blocks' | 'pyramids';
		size: number; // pixels
		depth: number;
		depthMode: 'random' | 'level-based';
		randomSeed: number;
		solidFrontFaces: boolean;
		maskIncompleteBlocks: boolean;
	};
} | {
	type: 'find edges' | 'solarize';
} | {
	type: 'tiles';
	filter: {
		numberOfTiles: number;
		maximumOffset: number; // percent
		fillEmptyAreaWith: 'background color' | 'foreground color' | 'inverse image' | 'unaltered image';
		randomSeed: number;
	};
} | {
	type: 'trace contour';
	filter: {
		level: number;
		edge: 'lower' | 'upper';
	};
} | {
	type: 'wind';
	filter: {
		method: 'wind' | 'blast' | 'stagger';
		direction: 'left' | 'right';
	};
} | {
	type: 'de-interlace';
	filter: {
		eliminate: 'odd lines' | 'even lines';
		newFieldsBy: 'duplication' | 'interpolation';
	};
} | {
	type: 'ntsc colors';
} | {
	type: 'custom';
	filter: {
		scale: number;
		offset: number;
		matrix: number[];
	};
} | {
	type: 'high pass' | 'maximum' | 'minimum';
	filter: {
		radius: UnitsValue;
	};
} | {
	type: 'offset';
	filter: {
		horizontal: number; // pixels
		vertical: number; // pixels
		undefinedAreas: 'set to transparent' | 'repeat edge pixels' | 'wrap around';
	};
} | {
	type: 'puppet';
	filter: {
		rigidType: boolean;
		bounds: { x: number; y: number; }[];
		puppetShapeList: {
			rigidType: boolean;
			// VrsM: number;
			// VrsN: number;
			originalVertexArray: { x: number; y: number; }[];
			deformedVertexArray: { x: number; y: number; }[];
			indexArray: number[];
			pinOffsets: { x: number; y: number; }[];
			posFinalPins: { x: number; y: number; }[];
			pinVertexIndices: number[];
			selectedPin: number[];
			pinPosition: { x: number; y: number; }[];
			pinRotation: number[]; // in degrees
			pinOverlay: boolean[];
			pinDepth: number[];
			meshQuality: number;
			meshExpansion: number;
			meshRigidity: number;
			imageResolution: number;
			meshBoundaryPath: {
				pathComponents: {
					shapeOperation: string;
					paths: {
						closed: boolean;
						points: {
							anchor: { x: UnitsValue; y: UnitsValue; };
							forward: { x: UnitsValue; y: UnitsValue; };
							backward: { x: UnitsValue; y: UnitsValue; };
							smooth: boolean;
						}[];
					}[];
				}[];
			};
		}[];
	};
} | {
	type: 'oil paint plugin';
	filter: {
		name: string;
		gpu: boolean;
		lighting: boolean;
		// FPth ???
		parameters: {
			name: string;
			value: number;
		}[];
	};
} /* | {
	type: 'adaptive wide angle';
	filter: {
		correction: 'fisheye' | 'perspective' | 'auto' | 'full spherical';
		focalLength: number;
		cropFactor: number;
		imageScale: number;
		imageX: number;
		imageY: number;
	};
}*/ | {
	type: 'hsb/hsl';
	filter: {
		inputMode: 'rgb' | 'hsb' | 'hsl';
		rowOrder: 'rgb' | 'hsb' | 'hsl';
	};
} | {
	type: 'oil paint';
	filter: {
		lightingOn: boolean;
		stylization: number;
		cleanliness: number;
		brushScale: number;
		microBrush: number;
		lightDirection: number; // degrees
		specularity: number;
	};
} | {
	type: 'liquify';
	filter: {
		liquifyMesh: Uint8Array;
	};
} | {
	type: 'perspective warp';
	filter: {
		quads: number[][]; // quad indices
		vertices: { x: UnitsValue; y: UnitsValue; }[];
		warpedVertices: { x: UnitsValue; y: UnitsValue; }[];
	};
} | {
	type: 'curves';
	filter: {
		presetKind?: 'custom' | 'default';
		adjustments?: ({
			channels: ('composite' | 'red' | 'green' | 'blue')[];
			curve: { x: number; y: number; curved?: boolean; }[];
		} | {
			channels: ('composite' | 'red' | 'green' | 'blue')[];
			values: number[];
		})[];
	};
} | {
	type: 'levels';
	filter: {
		presetKind?: 'custom' | 'default';
		adjustments?: LevelsFilterAdjustment[];
	};
} | {
	type: 'invert';
} | {
	type: 'brightness/contrast';
	filter: {
		brightness: number;
		contrast: number;
		useLegacy: boolean;
	};
} | {
	type: 'camera raw';
	filter: CameraRawFilterSettings;
} | {
	// settings of filters below are missing if they're not stored in the file (happens for filters applied by a script)
	type: 'hue/saturation';
	filter: Omit<HueSaturationAdjustment, 'type' | keyof PresetInfo> & {
		presetKind?: 'custom' | 'default';
	};
} | {
	type: 'exposure';
	filter: Omit<ExposureAdjustment, 'type' | keyof PresetInfo> & {
		presetKind?: 'custom' | 'default';
	};
} | {
	type: 'vibrance';
	filter: Omit<VibranceAdjustment, 'type'>;
} | {
	type: 'color balance';
	filter: Omit<ColorBalanceAdjustment, 'type'>;
} | {
	type: 'black & white';
	filter: Omit<BlackAndWhiteAdjustment, 'type' | keyof PresetInfo> & {
		presetKind?: 'custom' | 'default';
	};
} | {
	type: 'photo filter';
	filter: Omit<PhotoFilterAdjustment, 'type'>;
} | {
	type: 'gradient map';
	filter: {
		gradient?: EffectSolidGradient | EffectNoiseGradient;
		dither?: boolean;
		reverse?: boolean;
		interpolationMethod?: InterpolationMethod;
	};
} | {
	type: 'selective color';
	filter: Omit<SelectiveColorAdjustment, 'type'> & {
		presetKind?: 'custom' | 'default';
	};
} | {
	type: 'threshold';
	filter: Omit<ThresholdAdjustment, 'type'>;
} | {
	type: 'channel mixer';
	filter: Omit<ChannelMixerAdjustment, 'type' | keyof PresetInfo> & {
		presetKind?: 'custom' | 'default';
	};
} | {
	type: 'color lookup';
	filter: Omit<ColorLookupAdjustment, 'type'>;
} | {
	type: 'posterize';
	filter: Omit<PosterizeAdjustment, 'type'>;
} | {
	type: 'shadows/highlights';
	filter: {
		shadows?: ShadowsHighlightsTones;
		highlights?: ShadowsHighlightsTones;
		blackClip?: number; // percent
		whiteClip?: number; // percent
		midtoneContrast?: number; // -100..100
		colorCorrection?: number; // -100..100
	};
} | {
	type: 'variations';
	filter: {
		redGamma?: number; // 1 = no change
		greenGamma?: number;
		blueGamma?: number;
		redWhite?: number; // 255 = no change
		greenWhite?: number;
		blueWhite?: number;
		redBlack?: number; // 0 = no change
		greenBlack?: number;
		blueBlack?: number;
		saturation?: number;
	};
} | {
	type: 'lens correction';
	filter: {
		autoGeometricDistortion?: boolean;
		autoChromaticAberration?: boolean;
		autoVignette?: boolean;
		autoScale?: boolean;
		profileInterpolation?: boolean;
		focusDistance?: number;
		profile?: string; // lens profile (XMP)
		profilePath?: string;
		distortion?: number;
		distortionCoefficient0?: number;
		distortionCoefficient1?: number;
		distortionCoefficient2?: number;
		distortionCoefficient3?: number;
		rotation?: number; // degrees
		verticalPerspective?: number;
		horizontalPerspective?: number;
		scale?: number; // percent
		edgeFill?: number; // raw value
		vignetteAmount?: number;
		vignetteMidpoint?: number;
		redCyanFringe?: number;
		greenMagentaFringe?: number;
		blueYellowFringe?: number;
		gridSize?: number;
		gridOffsetX?: number;
		gridOffsetY?: number;
		gridColor?: Color;
		showGrid?: boolean;
	};
} | {
	type: 'filter gallery';
	filter: {
		effects: FilterGalleryEffect[]; // in the same order as in the file
	};
};

export type CameraRawCurvePoint = { input: number; output: number; };
export type CameraRawColors = { red?: number; orange?: number; yellow?: number; green?: number; aqua?: number; blue?: number; purple?: number; magenta?: number; };
export type CameraRawColorGradingWheel = { hue?: number; saturation?: number; luminance?: number; };

// Camera Raw Filter settings (missing values use Camera Raw defaults), settings that are not supported are not preserved
export interface CameraRawFilterSettings {
	version?: string; // Camera Raw version (e.g. '18.4')
	processVersion?: number;
	processVersionCode?: number;
	whiteBalance?: string; // raw white balance value (e.g. 'Cst ' for custom)
	temperature?: number;
	tint?: number;
	exposure?: number;
	contrast?: number;
	highlights?: number;
	shadows?: number;
	whites?: number;
	blacks?: number;
	texture?: number;
	clarity?: number;
	dehaze?: number;
	vibrance?: number;
	saturation?: number;
	parametricCurve?: {
		shadows?: number;
		darks?: number;
		lights?: number;
		highlights?: number;
		shadowSplit?: number;
		midtoneSplit?: number;
		highlightSplit?: number;
	};
	pointCurve?: {
		composite?: CameraRawCurvePoint[];
		red?: CameraRawCurvePoint[];
		green?: CameraRawCurvePoint[];
		blue?: CameraRawCurvePoint[];
	};
	hsl?: {
		hue?: CameraRawColors;
		saturation?: CameraRawColors;
		luminance?: CameraRawColors;
	};
	colorGrading?: {
		shadows?: CameraRawColorGradingWheel;
		midtones?: CameraRawColorGradingWheel;
		highlights?: CameraRawColorGradingWheel;
		global?: CameraRawColorGradingWheel;
		blending?: number;
		balance?: number;
	};
	sharpening?: { amount?: number; radius?: number; detail?: number; masking?: number; };
	noiseReduction?: {
		luminance?: number;
		luminanceDetail?: number;
		luminanceContrast?: number;
		color?: number;
		colorDetail?: number;
		colorSmoothness?: number;
	};
	grain?: { amount?: number; size?: number; roughness?: number; };
	postCropVignette?: { amount?: number; midpoint?: number; feather?: number; roundness?: number; };
}

/*
export interface Position3D {
	x: number;
	y: number;
	z: number;
	angleX: number;
	angleY: number;
	angleZ: number;
}

export interface Light3D {
	name: string;
	type: 'point' | 'spot' | 'infinite';
	red: number; // 0..1
	green: number; // 0..1
	blue: number; // 0..1
	// TODO: hots
	falloff: number;
	shadow: number;
	// TODO: attn
	// TODO: attt atta, attb, attc, orad, irad, mult, Type
	// ...
}
*/

export type Filter = FilterVariant & {
	name: string;
	opacity: number;
	blendMode: BlendMode;
	enabled: boolean;
	hasOptions: boolean;
	foregroundColor: Color;
	backgroundColor: Color;
}

export interface PlacedLayerFilter {
	enabled: boolean;
	validAtPosition: boolean;
	maskEnabled: boolean;
	maskLinked: boolean;
	maskExtendWithWhite: boolean;
	list: Filter[];
}

export type PlacedLayerType = 'unknown' | 'vector' | 'raster' | 'image stack';

export interface PlacedLayer {
	id: string; // id of linked image file (psd.linkedFiles), must be in a GUID format (example: 20953ddb-9391-11ec-b4f1-c15674f50bc4)
	placed?: string; // unique id
	type: PlacedLayerType;
	external?: boolean; // linked smart object (linked file is stored outside of the document)
	pageNumber?: number;
	totalPages?: number;
	frameStep?: { numerator: number; denominator: number; };
	duration?: { numerator: number; denominator: number; };
	frameCount?: number;
	transform: number[]; // x, y of 4 corners of the transform
	nonAffineTransform?: number[]; // x, y of 4 corners of the transform
	width?: number; // width of the linked image
	height?: number; // height of the linked image
	resolution?: UnitsValue;
	// antialias ?
	warp?: Warp; // warp coordinates are relative to the linked image size
	crop?: number;
	comp?: number;
	compInfo?: { compID: number; originalCompID: number; };
	filter?: PlacedLayerFilter;
	imported?: boolean; // `Impr` flag
}

export type AdjustmentLayer = BrightnessAdjustment | LevelsAdjustment | CurvesAdjustment |
	ExposureAdjustment | VibranceAdjustment | HueSaturationAdjustment | ColorBalanceAdjustment |
	BlackAndWhiteAdjustment | PhotoFilterAdjustment | ChannelMixerAdjustment | ColorLookupAdjustment |
	InvertAdjustment | PosterizeAdjustment | ThresholdAdjustment | GradientMapAdjustment |
	SelectiveColorAdjustment;

export type LayerColor = 'none' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'violet' | 'gray' |
	'seafoam' | 'indigo' | 'magenta' | 'fuchsia';

// TODO: remove keyOrigin prefix from fields in future version
export interface KeyDescriptorItem {
	keyShapeInvalidated?: boolean;
	keyOriginType?: number; // shape type: 1 - rectangle, 2 - rounded rectangle, 4 - line, 5 - ellipse, 8 - polygon
	keyOriginResolution?: number;
	keyOriginRRectRadii?: {
		topRight: UnitsValue;
		topLeft: UnitsValue;
		bottomLeft: UnitsValue;
		bottomRight: UnitsValue;
	};
	keyOriginShapeBoundingBox?: {
		top: UnitsValue;
		left: UnitsValue;
		bottom: UnitsValue;
		right: UnitsValue;
	};
	keyOriginBoxCorners?: { x: number; y: number; }[];
	// polygon
	keyOriginPolySides?: number;
	keyOriginPolyCornerRadius?: number;
	keyOriginPolyStarRatio?: number; // 0..1, only for stars
	keyOriginPolyPreviousTightBoxCorners?: { x: number; y: number; }[];
	keyOriginPolyTrueRectCorners?: { x: number; y: number; }[];
	keyOriginPolyPixelHSF?: number;
	// line
	keyOriginLineStart?: { x: number; y: number; };
	keyOriginLineEnd?: { x: number; y: number; };
	keyOriginLineWeight?: number;
	keyOriginLineArrowStart?: boolean;
	keyOriginLineArrowEnd?: boolean;
	keyOriginLineArrowWidth?: number;
	keyOriginLineArrowLength?: number;
	keyOriginLineArrowConcavity?: number;
	transform?: number[]; // 2d transform matrix [xx, xy, yx, yy, tx, ty]
}

export interface VectorPathData {
	fillStartsWithAllPixels?: boolean;
	clipboard?: {
		top: number;
		left: number;
		bottom: number;
		right: number;
		resolution: number;
	};
	paths: BezierPath[];
}

export interface LayerVectorMask extends VectorPathData {
	invert?: boolean;
	notLink?: boolean;
	disable?: boolean;
}

export interface SavedPath extends VectorPathData {
	name: string;
	symmetryMode?: string; // raw enum value, e.g. 'pathSymmetryModeBasicPath'
	vectorOrigination?: {
		keyDescriptorList: KeyDescriptorItem[];
	};
}

export type Knockout = 'none' | 'shallow' | 'deep';

// layer properties overridden in animation frame or layer comp
export interface LayerStateBlendOptions {
	blendMode?: BlendMode;
	opacity?: number;
	fillOpacity?: number;
	blendClippedElements?: boolean;
	blendInteriorElements?: boolean;
	knockout?: Knockout;
}

export interface LayerStateText {
	warp: Warp;
	warpRect: number[];
}

export interface AnimationFrame extends LayerStateBlendOptions {
	frames: number[]; // IDs of frames that this modifiers applies to
	enable?: boolean;
	offset?: { x: number; y: number; };
	maskOffset?: { x: number; y: number; };
	vectorMaskOffset?: { x: number; y: number; };
	referencePoint?: { x: number; y: number; };
	effects?: LayerEffectsInfo;
	text?: LayerStateText; // text layer settings (warp)
	placedLayerCompId?: number; // smart object layer comp
}

export interface Fraction {
	numerator: number;
	denominator: number;
}

export type TimelineKeyInterpolation = 'linear' | 'hold';

export type TimelineKey = {
	interpolation: TimelineKeyInterpolation;
	time: Fraction;
	selected?: boolean;
} & ({
	type: 'opacity';
	value: number;
} | {
	type: 'position';
	x: number;
	y: number;
} | {
	type: 'transform';
	scale: { x: number; y: number; };
	skew: { x: number; y: number; };
	rotation: number;
	translation: { x: number; y: number; };
} | {
	type: 'style';
	style?: LayerEffectsInfo;
} | {
	type: 'globalLighting';
	globalAngle: number;
	globalAltitude: number;
});

export type TimelineTrackType = 'opacity' | 'style' | 'sheetTransform' | 'sheetPosition' | 'globalLighting';

export interface TimelineTrack {
	type: TimelineTrackType;
	enabled?: boolean;
	effectParams?: {
		keys: TimelineKey[];
		fillCanvas: boolean;
		zoomOrigin: number;
	};
	keys: TimelineKey[];
}

export interface Timeline {
	start: Fraction;
	duration: Fraction;
	inTime: Fraction;
	outTime: Fraction;
	autoScope: boolean;
	audioLevel: number;
	tracks?: TimelineTrack[];
}

export interface FilterEffectsMask {
	id: string;
	top: number;
	left: number;
	bottom: number;
	right: number;
	depth: number;
	// color mode of the document (not stored in the file), used for decoding channels, defaults to RGB
	colorMode?: ColorMode;
	// color channels, followed by user mask and transparency channel
	channels: ({
		compressionMode: Compression;
		data: Uint8Array;
	} | undefined)[];
	extra?: {
		top: number;
		left: number;
		bottom: number;
		right: number;
		compressionMode: Compression;
		data: Uint8Array;
	};
}

export interface LayerAdditionalInfo {
	name?: string; // layer name
	nameSource?: string; // layer name source
	id?: number; // layer id
	version?: number; // layer version
	mask?: LayerMaskData;
	realMask?: LayerMaskData;
	blendClippendElements?: boolean; // has to be set to `true` when using `color burn` blend mode (otherwise `transparencyShapesLayer` is set incorrectly)
	blendInteriorElements?: boolean;
	knockout?: boolean;
	layerMaskAsGlobalMask?: boolean;
	vectorMaskAsGlobalMask?: boolean;
	protected?: {
		transparency?: boolean;
		composite?: boolean;
		position?: boolean;
		artboards?: boolean;
		all?: boolean;
	};
	layerColor?: LayerColor;
	referencePoint?: {
		x: number;
		y: number;
	};
	sectionDivider?: {
		type: SectionDividerType;
		key?: string;
		subType?: number; // 0 = normal, 1 = scene group, affects the animation timeline.
	};
	filterMask?: {
		colorSpace: Color;
		opacity: number;
	};
	effects?: LayerEffectsInfo;
	text?: LayerTextData;
	patterns?: PatternInfo[];
	vectorFill?: VectorContent;
	vectorStroke?: {
		strokeEnabled?: boolean;
		fillEnabled?: boolean;
		lineWidth?: UnitsValue;
		lineDashOffset?: UnitsValue;
		miterLimit?: number;
		lineCapType?: LineCapType;
		lineJoinType?: LineJoinType;
		lineAlignment?: LineAlignment;
		scaleLock?: boolean;
		strokeAdjust?: boolean;
		lineDashSet?: UnitsValue[];
		blendMode?: BlendMode;
		opacity?: number;
		content?: VectorContent;
		resolution?: number;
	};
	vectorMask?: LayerVectorMask;
	usingAlignedRendering?: boolean;
	timestamp?: number; // seconds
	generatorSettings?: { // Generator (Export As) settings
		exportAs?: {
			exportOption?: string; // JSON string
			scaleSettings?: string; // JSON string
		};
		assets?: string; // JSON string, Generator image assets settings (only on document)
		layerTime?: number; // seconds
		crema?: string; // JSON string, Export As document settings (only on document)
	};
	adjustment?: AdjustmentLayer;
	placedLayer?: PlacedLayer;
	vectorOrigination?: {
		keyDescriptorList: KeyDescriptorItem[];
	};
	compositorUsed?: {
		version?: { major: number; minor: number; fix: number; };
		photoshopVersion?: { major: number; minor: number; fix: number; };
		description: string;
		reason: string;
		engine: string;
		enableCompCore?: string;
		enableCompCoreGPU?: string;
		enableCompCoreThreads?: string;
		compCoreSupport?: string;
		compCoreGPUSupport?: string;
	};
	artboard?: {
		rect: { top: number; left: number; bottom: number; right: number; };
		guideIndices?: any[];
		presetName?: string;
		color?: Color;
		backgroundType?: number;
	};
	fillOpacity?: number;
	transparencyShapesLayer?: boolean;
	channelBlendingRestrictions?: number[];
	animationFrames?: AnimationFrame[];
	animationFrameFlags?: {
		propagateFrameOne?: boolean;
		unifyLayerPosition?: boolean;
		unifyLayerStyle?: boolean;
		unifyLayerVisibility?: boolean;
	};
	timeline?: Timeline;
	filterEffectsMasks?: FilterEffectsMask[];
	// per-layer settings of layer comps (layer comps are listed in `imageResources.layerComps`), each item of `settings`
	// stores layer properties (visibility, position, appearance) recorded for the layer comps listed in its `compList`
	comps?: {
		originalEffectsReferencePoint?: { x: number; y: number; };
		settings: (LayerStateBlendOptions & {
			enabled?: boolean;
			compList: number[]; // IDs of layer comps (`id` of `imageResources.layerComps.list` items) these settings apply to, `0` seems to be used for Last Document State
			offset?: { x: number; y: number; };
			vectorMaskOffset?: { x: number; y: number; };
			effects?: LayerEffectsInfo;
			effectsReferencePoint?: { x: number; y: number; };
			text?: LayerStateText; // text layer settings (warp)
			placedLayerCompId?: number; // smart object layer comp
		})[];
	};
	userMask?: {
		colorSpace: Color;
		opacity: number;
	};
	blendingRanges?: {
		compositeGrayBlendSource: number[];
		compositeGraphBlendDestinationRange: number[];
		ranges: { sourceRange: number[]; destRange: number[]; }[];
	};
	vowv?: number; // ???
	foreignEffectId?: number; // foreign effect ID (Photoshop 6.0)
	framedGroup?: { // frame tool group (frame layer)
		rect: { top: number; left: number; bottom: number; right: number; };
		type: number; // 1 - rectangle, 2 - ellipse
		lockPPI?: boolean;
		preferredResolution?: number;
		savedIteratedName?: string;
	};
	animationEffects?: Uint8Array; // animation effects (Photoshop CS6, raw descriptor data)
	patternData?: { // pattern data (Photoshop 6.0)
		signature: string;
		key: string;
		copyOnSheetDuplication: boolean;
		patterns: {
			colorHandling: 'convert' | 'avoid conversion' | 'luminance only';
			name: string;
			id: string;
		}[];
	}[];
	pixelSourceData?: Uint8Array[]; // pixel source data of video layers (raw data of each entry)
	pixelSource?: {
		type: 'vdPS';
		origin: { x: number; y: number; };
		interpretation: {
			interpretAlpha: string; // 'straight' | ...;
			profile: Uint8Array;
		};
		frameReader: {
			type: 'QTFR';
			link: {
				name: string;
				fullPath: string;
				originalPath: string;
				relativePath: string;
				alias: string;
			};
			mediaDescriptor: string;
		};
		showAlteredVideo: boolean;
	};

	// Base64 encoded raw EngineData, currently just kept in original state to support
	// loading and modifying PSD file without breaking text layers.
	engineData?: string;
}

export enum LayerCompCapturedInfo {
	None = 0,
	Visibility = 1,
	Position = 2,
	Appearance = 4,
}

export interface HalftoneScreen {
	frequency: number;
	frequencyUnits: 'lines/inch' | 'lines/cm';
	angle: number; // degrees
	shape: 'round' | 'ellipse' | 'line' | 'square' | 'cross' | 'diamond';
	accurateScreens: boolean;
	printerDefaultScreens: boolean;
}

export interface PrintTransferFunction {
	curve: number[]; // 13 points, values 0..1000 (0% - 100%), -1 for missing points (first and last point are always set)
	override: boolean;
}

export interface ImageResources {
	layerState?: number;
	layerSelectionIds?: number[];
	versionInfo?: {
		hasRealMergedData: boolean;
		writerName: string;
		readerName: string;
		fileVersion: number;
	};
	alphaIdentifiers?: number[];
	alphaChannelNames?: string[];
	globalAngle?: number;
	globalAltitude?: number;
	pixelAspectRatio?: {
		aspect: number;
	};
	urlsList?: {
		id: number;
		ref: 'slice';
		url: string;
	}[];
	gridAndGuidesInformation?: {
		grid?: {
			horizontal: number;
			vertical: number;
		},
		guides?: {
			location: number;
			direction: 'horizontal' | 'vertical';
			color?: RGB; // Photoshop default is cyan (74, 255, 255)
			id?: string; // unique id (GUID)
		}[];
	};
	resolutionInfo?: {
		horizontalResolution: number;
		horizontalResolutionUnit: 'PPI' | 'PPCM';
		widthUnit: 'Inches' | 'Centimeters' | 'Points' | 'Picas' | 'Columns';
		verticalResolution: number;
		verticalResolutionUnit: 'PPI' | 'PPCM';
		heightUnit: 'Inches' | 'Centimeters' | 'Points' | 'Picas' | 'Columns';
	};
	thumbnail?: HTMLCanvasElement;
	thumbnailRaw?: { width: number; height: number; data: Uint8Array; };
	captionDigest?: string;
	xmpMetadata?: string;
	printScale?: {
		style?: 'centered' | 'size to fit' | 'user defined';
		x?: number;
		y?: number;
		scale?: number;
	};
	printInformation?: {
		printerManagesColors?: boolean;
		printerName?: string;
		printerProfile?: string;
		printerProfileColorSpace?: 'rgb' | 'grayscale'; // color space of printer profile, missing value means 'rgb'
		printSixteenBit?: boolean;
		renderingIntent?: RenderingIntent;
		hardProof?: boolean;
		blackPointCompensation?: boolean;
		proofSetup?: {
			builtin: string;
		} | {
			profile: string;
			renderingIntent?: RenderingIntent;
			blackPointCompensation?: boolean;
			paperWhite?: boolean;
		};
	};
	backgroundColor?: Color;
	idsSeedNumber?: number;
	printFlags?: {
		labels?: boolean;
		cropMarks?: boolean;
		colorBars?: boolean;
		registrationMarks?: boolean;
		negative?: boolean;
		flip?: boolean;
		interpolate?: boolean;
		caption?: boolean;
		printFlags?: boolean;
	};
	iccUntaggedProfile?: boolean;
	colorSamplers?: {
		x: number; // pixels
		y: number; // pixels
		colorSpace: number; // -1 - actual color, 0 - RGB, 1 - HSB, 2 - CMYK, 7 - Lab, 8 - grayscale, ...
		depth?: number; // sample size (Photoshop CS3 format), samplers are written in Photoshop 5 format if missing
	}[];
	effectsVisible?: boolean; // global flag to show or hide all layer effects
	iccProfile?: Uint8Array; // raw ICC profile data
	exifData?: Uint8Array; // raw EXIF data (TIFF format)
	iptcData?: Uint8Array; // raw IPTC-NAA record
	windowsDevMode?: Uint8Array; // raw Windows DEVMODE structure (printer settings)
	outputSettings?: any; // Save for Web output settings (raw descriptor)
	colorHalftoneScreens?: HalftoneScreen[]; // cyan, magenta, yellow and black
	grayscaleHalftoneScreens?: HalftoneScreen[];
	colorTransferFunctions?: PrintTransferFunction[]; // one for each of 4 printing plates
	grayscaleTransferFunctions?: PrintTransferFunction[];
	duotoneHalftoneScreens?: HalftoneScreen[];
	duotoneTransferFunctions?: PrintTransferFunction[];
	duotoneImageInformation?: Uint8Array; // raw data
	alternateDuotoneColors?: {
		colors: Color[];
		labColors: Uint8Array; // Lab color table (usually 256 colors), 3 bytes for each color (L, a, b)
	};
	quickMaskInfo?: {
		channelId: number;
		initiallyEmpty: boolean;
	};
	measurementScale?: Uint8Array; // raw descriptor data
	printStyle?: {
		caption?: boolean;
		calibrationBars?: boolean;
		registrationMarks?: boolean;
		cornerCropMarks?: boolean;
		centerCropMarks?: boolean;
		labels?: boolean;
		negative?: boolean;
		emulsionDown?: boolean;
		interpolate?: boolean;
		backgroundColor?: Color;
		border?: UnitsValue;
		bleed?: UnitsValue;
		resolution?: UnitsValue;
		vectorData?: boolean;
		pagePosition?: string; // 'centered' or raw enum value
		left?: UnitsValue;
		top?: UnitsValue;
		scale?: number; // 0..1
		cropWhenPrinting?: boolean;
		cropRect?: { top: number; left: number; bottom: number; right: number; };
	};
	printFlagsInfo?: {
		centerCropMarks: boolean;
		bleedWidth: number;
		bleedWidthScale: number;
	};
	indexedColorCount?: number; // number of used colors in indexed color palette
	transparencyIndex?: number; // index of transparent color in indexed color palette
	alphaChannelDisplayInfo?: {
		color?: Color;
		rawColor?: { colorSpace: number; values: number[]; }; // color in color space not supported by this library (instead of `color`)
		opacity: number; // 0..1
		kind: 'selected' | 'protected' | 'spot'; // color indicates selected areas, protected (masked) areas or spot color
	}[];
	pathSelectionState?: string[] | string[][]; // list of references if multiple vector masks are selected
	savedPaths?: SavedPath[]; // paths from the paths panel
	workPath?: VectorPathData;
	clippingPath?: {
		name: string; // name of the saved path used as clipping path
		flatness: number; // device pixels, 0 for printer default
	};
	imageReadyVariables?: string;
	imageReadyDataSets?: string;
	animations?: Animations;
	onionSkins?: {
		enabled: boolean;
		framesBefore: number;
		framesAfter: number;
		frameSpacing: number;
		minOpacity: number;
		maxOpacity: number;
		blendMode: BlendMode;
	};
	timelineInformation?: {
		enabled: boolean;
		frameStep: Fraction;
		frameRate: number;
		time: Fraction;
		duration: Fraction;
		workInTime: Fraction;
		workOutTime: Fraction;
		repeats: number;
		hasMotion: boolean;
		globalTracks: TimelineTrack[];
		audioClipGroups?: {
			id: string;
			muted: boolean;
			audioClips: {
				id: string;
				start: Fraction;
				duration: Fraction;
				inTime: Fraction;
				outTime: Fraction;
				muted: boolean;
				audioLevel: number;
				frameReader: {
					type: number;
					mediaDescriptor: string;
					link: {
						name: string;
						fullPath: string;
						relativePath: string;
					};
				};
			}[];
		}[];
	};
	sheetDisclosure?: {
		sheetTimelineOptions?: {
			sheetID: number;
			sheetDisclosed: boolean;
			lightsDisclosed: boolean;
			meshesDisclosed: boolean;
			materialsDisclosed: boolean;
		}[];
	};
	countInformation?: {
		color: RGB;
		name: string;
		size: number;
		fontSize: number;
		visible: boolean;
		points: { x: number; y: number }[];
	}[];
	slices?: {
		bounds: { left: number; top: number; right: number; bottom: number };
		groupName: string;
		slices: {
			id: number;
			groupId: number;
			origin: 'userGenerated' | 'autoGenerated' | 'layer';
			associatedLayerId: number;
			name?: string;
			type: 'image' | 'noImage';
			bounds: { left: number; top: number; right: number; bottom: number };
			url: string;
			target: string;
			message: string;
			altTag: string;
			cellTextIsHTML: boolean;
			cellText: string;
			horizontalAlignment: 'default';
			verticalAlignment: 'default';
			backgroundColorType: 'none' | 'matte' | 'color';
			backgroundColor: RGBA;
			topOutset?: number;
			leftOutset?: number;
			bottomOutset?: number;
			rightOutset?: number;
		}[];
	}[];
	layerComps?: {
		list: {
			id: number;
			name: string;
			comment?: string;
			capturedInfo: LayerCompCapturedInfo;
			expanded?: boolean;
		}[];
		lastApplied?: number;
	};
	copyrighted?: boolean;
	url?: string;
}

export interface GlobalLayerMaskInfo {
	overlayColorSpace: number;
	colorSpace1: number;
	colorSpace2: number;
	colorSpace3: number;
	colorSpace4: number;
	opacity: number;
	kind: number;
}

export interface Annotation {
	type: 'text' | 'sound';
	open: boolean;
	iconLocation: { left: number; top: number; right: number; bottom: number };
	popupLocation: { left: number; top: number; right: number; bottom: number };
	color: Color;
	author: string;
	name: string;
	date: string;
	data: string | Uint8Array;
}

export const enum ChannelID {
	Color0 = 0, // red (rgb) / cyan (cmyk)
	Color1 = 1, // green (rgb) / magenta (cmyk)
	Color2 = 2, // blue (rgb) / yellow (cmyk)
	Color3 = 3, // - (rgb) / black (cmyk)
	Transparency = -1,
	UserMask = -2,
	RealUserMask = -3,
}

export const enum Compression {
	RawData = 0,
	RleCompressed = 1,
	ZipWithoutPrediction = 2,
	ZipWithPrediction = 3,
}

export interface LayerRawDataChannel {
	id: ChannelID;
	compression: Compression;
	data: Uint8Array | undefined;
}

export interface LayerRawData {
	colorMode: ColorMode;
	bitsPerChannel: number;
	channels: LayerRawDataChannel[];
	large: boolean;
}

export interface Layer extends LayerAdditionalInfo {
	top?: number;
	left?: number;
	bottom?: number;
	right?: number;
	blendMode?: BlendMode;
	opacity?: number;
	transparencyProtected?: boolean;
	effectsOpen?: boolean; // effects/filters panel is expanded
	hidden?: boolean;
	clipping?: boolean;
	canvas?: HTMLCanvasElement;
	imageData?: PixelData;
	rawData?: LayerRawData;
	children?: Layer[];
	/** Applies only for layer groups. */
	opened?: boolean;
	linkGroup?: number;
	linkGroupEnabled?: boolean;
}

export interface Psd extends LayerAdditionalInfo {
	width: number;
	height: number;
	channels?: number;
	bitsPerChannel?: number;
	colorMode?: ColorMode;
	palette?: RGB[]; // colors for indexed color mode
	children?: Layer[];
	canvas?: HTMLCanvasElement;
	imageData?: PixelData;
	rawCompositeData?: Uint8Array;
	/** Information needed to decode `rawCompositeData` (see `getCompositeImageData`) */
	rawCompositeDataInfo?: { large: boolean; globalAlpha: boolean; layersInGlobalInfo?: boolean; };
	imageResources?: ImageResources;
	linkedFiles?: LinkedFile[]; // used in smart objects
	artboards?: {
		count: number; // number of artboards in the document
		autoExpandOffset?: { horizontal: number; vertical: number; };
		origin?: { horizontal: number; vertical: number; };
		autoExpandEnabled?: boolean;
		autoNestEnabled?: boolean;
		autoPositionEnabled?: boolean;
		shrinkwrapOnSaveEnabled?: boolean;
		docDefaultNewArtboardBackgroundColor?: Color;
		docDefaultNewArtboardBackgroundType?: number;
	};
	globalLayerMaskInfo?: GlobalLayerMaskInfo;
	annotations?: Annotation[];
}

export interface ReadOptions {
	/** Does not load layer image data. */
	skipLayerImageData?: boolean;
	/** Does not load composite image data. */
	skipCompositeImageData?: boolean;
	/** Does not load thumbnail. */
	skipThumbnail?: boolean;
	/** Does not load linked files (used in smart-objects). */
	skipLinkedFilesData?: boolean;
	/** Total memory limit in bytes for data decoded while reading the file: bitmaps, thumbnail, data buffers and parsed structures (descriptors, text engine data, lists in image resources and layer information) (default: 2GB), set to `undefined` explicitly to disable. Does not apply to functions decoding bitmaps on demand (see "Use in production" section of README). */
	totalMemoryLimit?: number;
	/** Throws exception if features are missing. */
	throwForMissingFeatures?: boolean;
	/** Logs if features are missing. */
	logMissingFeatures?: boolean;
	/** Keep image data as byte array instead of canvas.
	 * (image data will appear in `imageData` fields instead of `canvas` fields)
	 * This avoids issues with canvas premultiplied alpha corrupting image data. */
	useImageData?: boolean;
	/** Skips decoding layer and composite bitmaps, they can be later decoded using helper functions */
	useRawData?: boolean;
	/** Loads thumbnail raw data instead of decoding it's content into canvas.
	 * `thumnailRaw` field is used instead. */
	useRawThumbnail?: boolean;
	/** Reads only listed `imageResources` fields, other image resources are skipped without decoding them
	 * (e.g. `['resolutionInfo', 'gridAndGuidesInformation']`, array or Set). Use empty array to skip all image resources.
	 * Resources needed to read layers and composite image (`alphaChannelNames`, `transparencyIndex`, layer link groups)
	 * are always read. */
	imageResourcesWhitelist?: (keyof ImageResources)[] | Set<keyof ImageResources>;

	/** Used only for development. */
	logDevFeatures?: boolean;
	/** Used only for development. */
	strict?: boolean;
	/** Used only for development. */
	debug?: boolean;
	/** Used only for development. */
	log?: (...args: any[]) => void;
}

export interface WriteOptions {
	/** Automatically generates thumbnail from composite image. */
	generateThumbnail?: boolean;
	/** Trims transparent pixels from layer image data. */
	trimImageData?: boolean;
	/** Invalidates text layer data, forcing Photoshop to redraw them on load.
	 *  Use this option if you're updating loaded text layer properties. */
	invalidateTextLayers?: boolean;
	/** Logs if features are missing. */
	logMissingFeatures?: boolean;
	/** Forces bottom layer to be treated as layer and not background even when it's missing any transparency
	 * 	(by default Photoshop treats bottom layer as background it it doesn't have any transparent pixels). */
	noBackground?: boolean;
	/** Saves document as PSB (Large Document Format) file. */
	psb?: boolean;
	/** Uses zip compression when writing PSD file, will result in smaller file size but may be incompatible
	 *  with some software. It may also be significantly slower. */
	compress?: boolean;

	/** Used only for development. */
	log?: (...args: any[]) => void;
}
