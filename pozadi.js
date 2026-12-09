// Odstranění pozadí – běží ve Web Workeru, aby stránka nezamrzla.
// Model ORMBG (Apache 2.0) přes Transformers.js (Apache 2.0). Stáhne se jen jednou, pak je v mezipaměti prohlížeče.
import { pipeline, RawImage, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;
const MODEL = "onnx-community/ormbg-ONNX";
let seg = null;

async function load() {
  if (seg) return seg;
  const files = new Map();
  const progress_callback = (p) => {
    if (p.status !== "progress" || !p.total) return;
    files.set(p.file, [p.loaded, p.total]);
    let a = 0, b = 0;
    for (const [l, t] of files.values()) { a += l; b += t; }
    postMessage({ type: "progress", loaded: a, total: b });
  };
  // s WebGPU rychleji (fp16), jinak WebAssembly s menším modelem (uint8)
  // na iPhonu/iPadu jen WebAssembly – WebGPU s fp16 modelem tam umí shodit celou stránku
  const ios = new URL(self.location.href).searchParams.has("ios");
  if (self.navigator?.gpu && !ios) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) {
        seg = await pipeline("background-removal", MODEL, { device: "webgpu", dtype: "fp16", progress_callback });
        postMessage({ type: "device", device: "webgpu" });
        return seg;
      }
    } catch (e) { console.warn("WebGPU nejde, zkouším WebAssembly", e); }
  }
  files.clear();
  seg = await pipeline("background-removal", MODEL, { device: "wasm", dtype: "uint8", progress_callback });
  postMessage({ type: "device", device: "wasm" });
  return seg;
}

self.onmessage = async (e) => {
  const { id, bitmap } = e.data;
  try {
    const s = await load();
    postMessage({ type: "working", id });
    const c = new OffscreenCanvas(bitmap.width, bitmap.height);
    const g = c.getContext("2d");
    g.drawImage(bitmap, 0, 0);
    bitmap.close();
    const px = g.getImageData(0, 0, c.width, c.height);
    const img = new RawImage(px.data, c.width, c.height, 4);
    let out = await s(img);
    if (Array.isArray(out)) out = out[0];
    // vracíme jen masku (důležitý je alfa kanál), zmenšenou na nejvýš 2048 px – šetří paměť u víc fotek
    const rgba = out.channels === 4 ? out.data : out.rgba().data;
    const data = new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length), out.width, out.height);
    const k = Math.min(1, 2048 / Math.max(out.width, out.height));
    const res = await createImageBitmap(data, { resizeWidth: Math.max(1, Math.round(out.width * k)), resizeHeight: Math.max(1, Math.round(out.height * k)), resizeQuality: "high" });
    postMessage({ type: "done", id, bitmap: res }, [res]);
  } catch (err) {
    postMessage({ type: "error", id, message: String(err?.message || err) });
  }
};
