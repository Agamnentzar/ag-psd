# ag-psd

[![npm version](https://img.shields.io/npm/v/ag-psd)](https://www.npmjs.com/package/ag-psd)

JavaScript library for reading and writing PSD files (Photoshop Document files)

Implemented according to [official documentation](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)
, [fileformat.info](http://www.fileformat.info/format/psd/egff.htm) and a lot of trial and error.

## Limitations

* Does not support reading Multichannel, Duotone and LAB color modes (image data of all supported color modes - Bitmap, Grayscale, Indexed, RGB and CMYK - is converted to RGB when reading, CMYK colors are converted using approximation of U.S. Web Coated (SWOP) v2 profile, embedded color profile is not used)
* Does not support writing Multichannel, Duotone and LAB color modes (Bitmap, Grayscale, Indexed, RGB and CMYK documents are written in their color mode and bit depth, image data is converted from RGB)
* Does not support writing 16 or 32 bits per channel (reading is supported)
* Limited pattern support: reads and writes document-level pattern blocks (`Patt`/`Pat2`/`Pat3`) for raw/RLE-compressed RGB/Grayscale patterns and raw Indexed patterns (patterns are always written as RGB). Does not support zip-compressed patterns (used by most real Photoshop files), RLE-compressed Indexed patterns or 16-bit patterns. Pattern references in layer effects and vector fills (such as "Pattern Overlay") only carry pattern name/id and are not linked to pattern data
* Does not support some metadata fields
* Does not support 3d effects
* Does not support some new features from latest versions of Photoshop
* Does not support all filters on smart layers (please report if you need a filter support added)
* Text layers implementation is incomplete
  * Writing text layer with "vertical" orientation may result in broken PSD file
  * Does not support writing or reading predefined "Paragraph Styles" or "Character Styles"
  * The library does not redraw bitmap data for the text layer, so files with updated/written text layers will result in a warning prompt when opening the file in Photoshop. [see more below](#updating-text-layers)
* This library does not handle redrawing layer and composite image data by itself when blending options, vector data or text options are changed. Any updates to image data have to be done by the user or updated by opening and re-saving the file in Photoshop.

## Installation

```bash
npm install ag-psd
```

## Usage

Description of the structure of Psd object used by `readPsd` and `writePsd` functions can be found in our [PSD Readme document](/README_PSD.md)

### Functions

```ts
// Reading

// read PSD from ArrayBuffer, typed array or Node.js Buffer object
export function readPsd(buffer: Buffer | ArrayBuffer | BufferLike, options?: ReadOptions): Psd;

// functions for reading composite, layer and mask bitmaps when using `useRawData` option
export function getLayerImageData(layer: Layer): PixelData | undefined;
export function getLayerMaskImageData(layer: Layer): PixelData | undefined;
export function getLayerRealMaskImageData(layer: Layer): PixelData | undefined;
export function getLayerCanvas(layer: Layer): Canvas | undefined;
export function getLayerMaskCanvas(layer: Layer): Canvas | undefined;
export function getLayerRealMaskCanvas(layer: Layer): Canvas | undefined;
export function getCompositeImageData(psd: Psd): PixelData | undefined;
export function getCompositeCanvas(psd: Psd): Canvas | undefined;

// functions for reading image data stored in `filterEffectsMasks` field
export function getFilterEffectsMaskImageData(mask: FilterEffectsMask): PixelData | undefined;
export function getFilterEffectsMaskExtraImageData(mask: FilterEffectsMask): PixelData | undefined;
export function getFilterEffectsMaskCanvas(mask: FilterEffectsMask): Canvas | undefined;
export function getFilterEffectsMaskExtraCanvas(mask: FilterEffectsMask): Canvas | undefined;

// Writing

// write PSD to ArrayBuffer
export function writePsd(psd: Psd, options?: WriteOptions): ArrayBuffer;

// write PSD to Uint8Array (avoids some memory allocation)
export function writePsdUint8Array(psd: Psd, options?: WriteOptions): Uint8Array;

// write PSD to Node.js Buffer object
export function writePsdBuffer(psd: Psd, options?: WriteOptions): Buffer;
```

### Node.js

#### Reading

Needs [node-canvas](https://github.com/Automattic/node-canvas) to read image data and thumbnails.

```javascript
import * as fs from 'fs';
import 'ag-psd/initialize-canvas'; // only needed for reading image data and thumbnails
import { readPsd } from 'ag-psd';

const buffer = fs.readFileSync('my-file.psd');

// read only document structure
const psd1 = readPsd(buffer, { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
console.log(psd1);

// read document structure and image data
const psd2 = readPsd(buffer);
console.log(psd2);
// The canvas field is typed as HTMLCanvasElement, but node-canvas canvases
// also have toBuffer(). In TypeScript, cast it to the node-canvas `Canvas` type.
fs.writeFileSync('layer-1.png', psd2.children[0].canvas.toBuffer('image/png'));
```

#### Writing

```javascript
import * as fs from 'fs';
import 'ag-psd/initialize-canvas'; // only needed for writing image data and thumbnails
import { writePsdBuffer } from 'ag-psd';

const psd = {
  width: 300,
  height: 200,
  children: [
    {
      name: 'Layer #1',
    }
  ]
};

const buffer = writePsdBuffer(psd);
fs.writeFileSync('my-file.psd', buffer);
```

#### Exporting to PNG or JPEG

`readPsd` puts a canvas on the document (`psd.canvas`) and on every layer that has image data (`layer.canvas`). In Node.js, write either one with node-canvas:

```javascript
import * as fs from 'fs';
import 'ag-psd/initialize-canvas';
import { readPsd } from 'ag-psd';

const psd = readPsd(fs.readFileSync('my-file.psd'));

fs.writeFileSync('composite.png', psd.canvas.toBuffer('image/png'));
fs.writeFileSync('layer-1.png', psd.children[0].canvas.toBuffer('image/png'));
```

Use `toBuffer('image/jpeg', { quality: 0.8 })` for JPEG. In the browser, call `canvas.toDataURL('image/png')` or draw the canvas into another one.

These canvases come from the image data stored in the file. The library does not re-render the composite after you change layers, blending or text, so export before making changes or update `psd.canvas` yourself. See the note under "Modifying documents" below.

### Browser

#### Reading

```javascript
import { readPsd } from 'ag-psd';

const xhr = new XMLHttpRequest();
xhr.open('GET', 'my-file.psd', true);
xhr.responseType = 'arraybuffer';
xhr.addEventListener('load', function () {
  const buffer = xhr.response;
  const psd = readPsd(buffer);

  console.log(psd);

  document.body.appendChild(psd.children[0].canvas);
}, false);
xhr.send();
```

#### Writing

`saveAs` function from [FileSaver.js](https://github.com/eligrey/FileSaver.js/)

```javascript
import { writePsd } from 'ag-psd';

const psd = {
  width: 300,
  height: 200,
  children: [
    {
      name: 'Layer #1',
    }
  ]
};

const buffer = writePsd(psd);
const blob = new Blob([buffer], { type: 'application/octet-stream' });
saveAs(blob, 'my-file.psd');
```

### Browser (bundle)

```html
<script src="node_modules/ag-psd/dist/bundle.js"></script>
<script>
  var readPsd = agPsd.readPsd;
  // rest the same as above
</script>
```

### Browser in Web Worker

#### Reading

Browser has to support `OffscreenCanvas` and `bitmaprenderer` context. `initializeCanvas` only needs the `createCanvas` function: thumbnail data is decoded from its JPEG bytes internally, so no DOM `Image` is needed in the worker.

```js
// worker.js

importScripts('bundle.js');

const createCanvas = (width, height) => {
  return new OffscreenCanvas(width, height);
};

agPsd.initializeCanvas(createCanvas);

onmessage = message => {
  // skipping thumbnail and layer images here so we don't have to clear and convert them all
  // before posting data back
  const psd = agPsd.readPsd(message.data, { skipLayerImageData: true, skipThumbnail: true });
  const bmp = psd.canvas.transferToImageBitmap();
  delete psd.canvas; // can't post canvases back from workers
  postMessage({ psd: psd, image: bmp }, [bmp]); // need to mark bitmap for transfer
};


// main script (assumes using bundle)

const worker = new Worker('worker.js');
worker.onmessage = message => {
  const psd = message.data.psd;
  const image = message.data.image;
  
  // convert image back to canvas
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('bitmaprenderer').transferFromImageBitmap(image);

  document.body.appendChild(canvas);
  console.log('psd:', psd);
};

const xhr = new XMLHttpRequest();
xhr.open('GET', 'src.psd', true);
xhr.responseType = 'arraybuffer';
xhr.addEventListener('load', function () {
  // read using worker
  worker.postMessage(buffer, [buffer]);
}, false);
xhr.send();
```

#### Writing

```js
// worker.js

importScripts('bundle.js');

const createCanvas = (width, height) => {
  return new OffscreenCanvas(width, height);
};

agPsd.initializeCanvas(createCanvas);

onmessage = message => {
  const psd = message.data.psd;
  const image = message.data.image;

  // convert bitmap back to canvas
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext('bitmaprenderer').transferFromImageBitmap(image);
  // need to draw onto new canvas because single canvas can't use both '2d' and 'bitmaprenderer' contexts
  const canvas2 = new OffscreenCanvas(canvas.width, canvas.height);
  canvas2.getContext('2d').drawImage(canvas, 0, 0);

  console.log(psd, canvas2);
  psd.children[0].canvas = canvas2;
  psd.canvas = canvas2;
  const data = agPsd.writePsd(psd);
  postMessage(data, [data]); // mark data as transferable
};


// main script (assumes using bundle)

const worker = new Worker('/test/worker-write.js');
worker.onmessage = message => {
  const blob = new Blob([message.data]);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.textContent = 'Download generated PSD';
  a.download = 'example_psd.psd';
  document.body.appendChild(a);
};

const canvas = new OffscreenCanvas(200, 200);
const context = canvas.getContext('2d');
context.fillStyle = 'white';
context.fillRect(0, 0, 200, 200);
context.fillStyle = 'red';
context.fillRect(50, 50, 120, 110);
const bmp = canvas.transferToImageBitmap(); // convert canvas to image bitmap for transfering to worker
const psd = {
  width: 200,
  height: 200,
  children: [
    {
      name: 'Layer 1',
    }
  ]
};
worker.postMessage({ psd: psd, image: bmp }, [bmp]);
```

You can see working example in `test/index.html`, `test/worker-read.js` and `test/worker-write.js`.

### Options

```typescript
interface ReadOptions {
  /** Does not load layer image data. */
  skipLayerImageData?: boolean;
  /** Does not load composite image data. */
  skipCompositeImageData?: boolean;
  /** Does not load thumbnail. */
  skipThumbnail?: boolean;
  /** Does not load linked files (used in smart-objects). */
  skipLinkedFilesData?: boolean;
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
   * `thumnailRaw` field is used instead of `thumbnail` field. */
  useRawThumbnail?: boolean;
  /** Reads only listed `imageResources` fields, other image resources are skipped without decoding them
   * (e.g. `['resolutionInfo', 'gridAndGuidesInformation']`, array or Set). Use empty array to skip all image resources.
   * Resources needed to read layers and composite image (`alphaChannelNames`, `transparencyIndex`, layer link groups)
   * are always read. */
  imageResourcesWhitelist?: (keyof ImageResources)[] | Set<keyof ImageResources>;
	/** Total memory limit in bytes for data decoded while reading the file: bitmaps, thumbnail, data buffers and parsed structures (descriptors, text engine data, lists in image resources and layer information) (default: 2GB), set to `undefined` explicitly to disable. Does not apply to functions decoding bitmaps on demand (see "Use in production" section of README). */
	totalMemoryLimit?: number;
  /** Usend only for development */
  logDevFeatures?: boolean;
}

interface WriteOptions {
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
   *  (by default Photoshop treats bottom layer as background if it doesn't have any transparent pixels) */
  noBackground?: boolean;
}
```

### Sample PSD document

Below is a simple example of document structure returned from `readPsd`. You can see full document structure in [psd.ts file](https://github.com/Agamnentzar/ag-psd/blob/master/src/psd.ts)

```json
{
  "width": 300,
  "height": 200,
  "channels": 3,
  "bitsPerChannel": 8,
  "colorMode": 3,
  "children": [
    {
      "top": 0,
      "left": 0,
      "bottom": 200,
      "right": 300,
      "blendMode": "normal",
      "opacity": 1,
      "transparencyProtected": false,
      "hidden": true,
      "clipping": false,
      "name": "Layer 0",
      "canvas": [Canvas]
    },
    {
      "top": 0,
      "left": 0,
      "bottom": 0,
      "right": 0,
      "blendMode": "multiply",
      "opacity": 1,
      "transparencyProtected": true,
      "hidden": false,
      "clipping": false,
      "name": "Layer 3",
      "canvas": [Canvas]
    }
  ],
  "canvas": [Canvas]
}
```

## Modifying documents

General approach with `ag-psd` to modifying documents is to read the document, apply the updates and write the document back.

If you read and write the same document, image data can get corrupted by automatic alpha channel pre-multiplication that happens when you load data into the canvas element. To avoid that, use raw image data, set `useImageData` option to `true` in `ReadOptions`. You can also use `useRawThumbnail` option to avoid any changes to thumbnail image.

```js
const psd = readPsd(inputBuffer, { useImageData: true });

// TODO: update psd document here

const outuptBuffer = writePsd(psd); 
```

Updating general properties that don't have visual impact on the canvas, like printing info or layer name will work correctly without any extra work.

This library does NOT generate new composite canvas based on the layer data, so changing layer order, adding or removing layers or changing layer canvas data, or blending mode, or any other property that has visual impact on the canvas will cause the composite image and thumbnail to not be valid anymore. If you need composite image or thumbnail to be correct you need to update them yourself by updating `psd.canvas` or `psd.imageData` and `psd.imageResources.thumbnail` or  `psd.imageResources.thumbnailRaw` fields. Composite image data is not required for PSD file to be readble in Photoshop so leaving old version or removing it completely may be good option. Thumbnail is only necessary for file preview in programs like Adobe Bridge or File Explorer, if you don't need to support that you can skip thumbnail as well.

This library also does NOT generate new layer canvas based on layer settings, so if you're changing any layer properties, that impact layer bitmap, you also need to update `layer.canvas` or `layer.imageData`. This includes: text layer properties, vector layer properties, smart object, etc. (this does not include layer blending options)

### Writing text layers

```js
// simple example
const psd = {
  width: 200,
  height: 200,
  children: [
    {
      name: 'text layer',
      text: {
        text: 'Hello world', // text you want to draw
        transform: [1, 0, 0, 1, 50, 50], // move text 50px horizontally and 50px vertically
        style: {
          font: { name: 'ArialMT' }, // need to provide full name here
          fontSize: 30,
          fillColor: { r: 255, g: 0, b: 0 }, // opaque red
        },
      },
    }, 
  ],
};

const buffer = writePsd(psd);
```

```js
// advanced example
const psd = {
  width: 200,
  height: 200,
  children: [
    {  
      name: 'text layer',
      text: {
        text: 'Hello world\nanother line', // text you want to draw
        transform: [1, 0, 0, 1, 50, 50], // move text 50px horizontally and 50px vertically
        style: {
          font: { name: 'ArialMT' }, // need to provide full name here
          fontSize: 30,
        },
        styleRuns: [
          {
            length: 5, // length of 'Hello'
            style: { fillColor: { r: 255, g: 0, b: 0 } }, // make 'Hello' red
          },
          {
            length: 7, // length of ' world\n'
            style: { fillColor: { r: 0, g: 0, b: 255 } }, // make 'world' blue
          },
          {
            length: 12, // length of 'another line'
            style: { fillColor: { r: 0, g: 255, b: 0 }, underline: true }, // make 'another line' green and underlined
          },
        ],
        paragraphStyle: {
          justification: 'center', // center justify whole block of text
        },
      },
    },
  ],
};

const buffer = writePsd(psd);
```

### Updating text layers

```js
const psd = readPsd(inputBuffer);

// assuming first layer is the one you want to update and has text already present
psd.children[0].text.text = 'New text here';

// optionally remove outdated image data
psd.children[0].canvas = undefined;

// needs `invalidateTextLayers` option to force Photoshop to redraw text layer on load,
// otherwise it will keep the old image data
const outuptBuffer = writePsd(psd, { invalidateTextLayers: true }); 
```

When you add text layer to PSD file it is missing image data and additional text engine information. When you open file created this way in Photoshop it will display this error message, prompting you to update layer image data. You should choose "Update" which will force Photoshop to redraw text layers from text data. Clicking "No" will result in text layers being left in broken state.

![](https://raw.githubusercontent.com/Agamnentzar/ag-psd/master/files/update-text-layers.png)

### Text layer issues

Writing or updating layer orientation to vertical can end up creating broken PSD file that will crash Photoshop on opening. This is result of incomplete text layer implementation.

## Use in production environments and handling unsafe user-provided data

Size limit of PSD canvas can go up to 300000x300000 pixels with no reasonable limits on layer count, additionally maliciously formatted files can declare large layer sizes without having to encode any data inside the file. As such even valid PSD files could require terabytes of memory to be decompressed into bitmaps. In order to handle this correctly in production with unknown PSD files, provided from users, please follow these steps in order to prevent your application from crashing or geting DoS attack:

1. Do not use default options when reading the psd files, the default method works only for trusted files and testing. Instead structure your code as follows:

```ts
// read only structure of the psd file, without decoding any bitmaps
const psd = readPsd(buffer, { useRawData: true, useRawThumbnail: true });

// check psd size and format according to your environment limitations
if (psd.width > 10000 || psd.height > 10000) throw new Error('Too large');
if (psd.bitsPerChannel > 8) throw new Error('Only 8-bit color data is supported');
// etc...

let totalLayers = 0;

function processLayer(layer) {
  totalLayers++;

  // if needed limit layer count
  if (totalLayers > 100) throw new Error('Too many layers');

  const layerWidth = layer.right - layer.left;  
  const layerHeight = layer.bottom - layer.top;

  // layer sizes are independent of document size and can exceed it
  if (layerWidth > 10000 || layerHeight > 10000) throw new Error('Layer too large');
  // etc...

  const layerImageData = getLayerImageData(layer);
  if (layerImageData) {
    // process the layer image data however you want
    // then let the memory get freed so you only need to keep single layer bitmap in memory at a time
  }

  layer.children?.forEach(processLayer);
}

psd.children?.forEach(processLayer);
```

Always verify the size of bitmap data before decoding it. Functions decoding bitmaps on demand (`getLayerImageData`, `getLayerMaskImageData`, `getLayerRealMaskImageData`, `getCompositeImageData`, `getFilterEffectsMaskImageData`, `getFilterEffectsMaskExtraImageData`, their `*Canvas` variants and `decodeLayerPixels`) do not apply `totalMemoryLimit` from read options. They allocate memory based on the dimensions declared in the file, even if the file doesn't contain any actual image data for them, so a small file can cause an out of memory crash. Check the dimensions of each bitmap you're going to decode:

- layer image: `layer.right - layer.left` and `layer.bottom - layer.top`
- layer masks: same for `layer.mask` and `layer.realMask` (mask sizes are independent of layer size)
- composite image: `psd.width` and `psd.height`
- filter effects masks: same for `layer.filterEffectsMasks` items and their `extra` field

Decoded bitmaps are always RGBA, taking `width * height * 4 * bytesPerChannel` bytes (1 byte for 8 bit, 2 bytes for 16 bit and 4 bytes for 32 bit documents), regardless of the color mode of the document. Decoding can temporarily take more memory than that, up to around 2.25x for CMYK documents, and `*Canvas` functions additionally allocate the canvas.

2. Make sure you queue processing of multiple PSD documents. Processing can still take significant amount of memory and time, decoding many documents in parallel can exhaust your memory limit.

3. Decoding document is synchronous and can take significant amount of time, especially decoding the bitmaps. If your application is processing everything in single main thread make sure you run decoding in separate process/thread or you risk stalling entire application.

## Development

### Building

```bash
gulp build
```

### Testing

```bash
gulp test            # run tests
gulp cov             # run tests & coverage
```

### Coding

Watch task with building, testing and code coverage

```bash
gulp dev             # run with build watch task
gulp dev --coverage  # run with build & tests & coverage watch tasks
npm run lint         # run tslint
```
