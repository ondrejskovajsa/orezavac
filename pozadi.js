// Odstranění pozadí – běží ve Web Workeru, aby stránka nezamrzla.
// Model ORMBG (Apache 2.0) přes Transformers.js (Apache 2.0). Stáhne se jen jednou, pak je v mezipaměti prohlížeče.
import { pipeline, RawImage, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;
const MODEL = "onnx-community/ormbg-ONNX";
let seg = null;

async function load() {
  if (seg) return seg;
  const files = new Map();
  // průběh hlásí knihovna i při čtení z mezipaměti – proto se zvlášť zjistí, jestli už je model uložený
  let net = true;
  const progress_callback = (p) => {
    if (p.status !== "progress" || !p.total) return;
    files.set(p.file, [p.loaded, p.total]);
    let a = 0, b = 0;
    for (const [l, t] of files.values()) { a += l; b += t; }
    postMessage({ type: "progress", loaded: a, total: b, net });
  };
  // s WebGPU rychleji (fp16), jinak WebAssembly s menším modelem (uint8)
  // na iPhonu/iPadu jen WebAssembly – WebGPU s fp16 modelem tam umí shodit celou stránku
  const ios = new URL(self.location.href).searchParams.has("ios");
  const cached = async (dtype) => {
    try { return (await (await caches.open("transformers-cache")).keys()).some((r) => r.url.includes("ormbg") && r.url.endsWith(`model_${dtype}.onnx`)); }
    catch { return false; }
  };
  if (self.navigator?.gpu && !ios) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) {
        net = !(await cached("fp16"));
        seg = await pipeline("background-removal", MODEL, { device: "webgpu", dtype: "fp16", progress_callback });
        postMessage({ type: "device", device: "webgpu" });
        return seg;
      }
    } catch (e) { console.warn("WebGPU nejde, zkouším WebAssembly", e); }
  }
  files.clear();
  net = !(await cached("uint8"));
  seg = await pipeline("background-removal", MODEL, { device: "wasm", dtype: "uint8", progress_callback });
  postMessage({ type: "device", device: "wasm" });
  return seg;
}

self.onmessage = async (e) => {
  const { id, w, h, data } = e.data;
  try {
    const s = await load();
    postMessage({ type: "working", id });
    // vstup už je zmenšený na nejvýš 1024 px (tak velký obrázek model zpracovává), stačí čisté pixely – bez OffscreenCanvas
    const img = new RawImage(new Uint8ClampedArray(data), w, h, 4);
    let out = await s(img);
    if (Array.isArray(out)) out = out[0];
    // vracíme pixely RGBA, důležitý je alfa kanál (maska)
    const rgba = out.channels === 4 ? out.data : out.rgba().data;
    const buf = rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength ? rgba.buffer : rgba.slice().buffer;
    postMessage({ type: "done", id, w: out.width, h: out.height, data: buf }, [buf]);
  } catch (err) {
    postMessage({ type: "error", id, message: String(err?.message || err) });
  }
};
