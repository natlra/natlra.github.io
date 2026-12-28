const asset = name => new URL(`./vendor/${name}`, import.meta.url).href;
let pdfModule, heifModule, pdfLib, zipLib, typeLib, defaultFont, pdfResources;

function script(url, name) {
  return new Promise((resolve, reject) => {
    if (globalThis[name]) { resolve(globalThis[name]); return; }
    const tag = document.createElement("script");
    tag.src = url;
    tag.onload = () => globalThis[name] ? resolve(globalThis[name]) : reject(new Error(name + " could not start."));
    tag.onerror = () => { tag.remove(); reject(new Error(name + " could not load.")); };
    document.head.append(tag);
  });
}

export function pdfjs() {
  return pdfModule ??= import(asset("pdf.min.mjs")).then(module => {
    module.GlobalWorkerOptions.workerSrc = asset("pdf.worker.min.mjs");
    return module;
  }).catch(error => { pdfModule = null; throw error; });
}
export function pdfWriter() {
  return pdfLib ??= script(asset("pdf-lib.min.js"), "PDFLib")
    .catch(error => { pdfLib = null; throw error; });
}
export function zip() {
  return zipLib ??= script(asset("jszip.min.js"), "JSZip")
    .catch(error => { zipLib = null; throw error; });
}
class PdfResources {
  async fetch({ kind, filename }) {
    const folders = { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm" };
    const folder = folders[kind];
    if (!folder || !/^[\w.-]+$/.test(filename)) throw new Error("Invalid PDF resource.");
    pdfResources ??= Promise.all([zip(), fetch(asset("pdf-resources.zip"))]).then(async ([JSZip, response]) => {
      if (!response.ok) throw new Error("The bundled PDF resources could not load.");
      return JSZip.loadAsync(await response.arrayBuffer());
    }).catch(error => { pdfResources = null; throw error; });
    const file = (await pdfResources).file(`${folder}/${filename}`);
    if (!file) throw new Error(`Missing bundled PDF resource ${filename}.`);
    return file.async("uint8array");
  }
}

export async function readPdf(bytes) {
  const api = await pdfjs();
  const options = {
    data: bytes,
    BinaryDataFactory: PdfResources,
    useWorkerFetch: false,
    cMapPacked: true,
    isEvalSupported: false
  };
  return api.getDocument(options).promise;
}
export async function rasterPdf(page, maxWidth, maxHeight, maxScale = 2.75) {
  const raw = page.getViewport({scale: 1});
  const viewport = page.getViewport({scale: Math.min(maxScale, maxWidth / raw.width, maxHeight / raw.height)});
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  await page.render({canvas, canvasContext: canvas.getContext("2d"), viewport}).promise;
  return canvas;
}

export async function readHeif(file) {
  const module = await (heifModule ??= import(asset("libheif-bundle.mjs"))
    .catch(error => { heifModule = null; throw error; }));
  let api = module.default ?? module;
  if (!api.HeifDecoder && typeof api === "function") api = await api();
  const frames = new api.HeifDecoder().decode(new Uint8Array(await file.arrayBuffer()));
  try {
    if (!frames.length) throw new Error("This HEIC file has no readable image.");
    const frame = frames[0], width = frame.get_width(), height = frame.get_height();
    if (width * height > 42000000) throw new Error("This HEIC exceeds the 42 megapixel limit.");
    const buffer = new ImageData(width, height);
    const output = await new Promise((resolve, reject) => frame.display(buffer,
      data => data ? resolve(data) : reject(new Error("HEIC decoding failed."))));
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("2d").putImageData(new ImageData(output.data, width, height), 0, 0);
    return canvas;
  } finally {
    for (const frame of frames) frame.free?.();
  }
}

export function readImage(blob) {
  return new Promise((resolve, reject) => {
    const image = new Image(), url = URL.createObjectURL(blob);
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This browser could not decode the image.")); };
    image.src = url;
  });
}

export async function fontOutline(text, height, file) {
  const library = await (typeLib ??= script(asset("opentype.min.js"), "opentype")
    .catch(error => { typeLib = null; throw error; }));
  const font = file ? library.parse(await file.arrayBuffer()) :
    await (defaultFont ??= fetch(asset("tinos-latin-400-normal.woff"))
      .then(response => {
        if (!response.ok) throw new Error("The default font could not load. Choose a local font and retry.");
        return response.arrayBuffer();
      }).then(buffer => library.parse(buffer)).catch(error => { defaultFont = null; throw error; }));
  const probe = font.getPath(text, 0, 0, 100);
  const box = probe.getBoundingBox();
  if (!(box.y2 > box.y1)) throw new Error("Enter text containing visible glyphs.");
  const scale = height / (box.y2 - box.y1);
  const path = font.getPath(text, -box.x1 * scale, -box.y1 * scale, 100 * scale);
  const outline = path.commands.map(command => {
    const result = {type: command.type};
    for (const key of ["x", "y", "x1", "y1", "x2", "y2"]) if (Number.isFinite(command[key])) result[key] = command[key];
    return result;
  });
  return {outline, width: (box.x2 - box.x1) * scale, height};
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
