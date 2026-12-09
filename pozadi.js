// Odstranění pozadí – běží ve Web Workeru, aby stránka nezamrzla.
// Model ORMBG (Apache 2.0) přes Transformers.js (Apache 2.0). Stáhne se jen jednou, pak je v mezipaměti prohlížeče.
import { pipeline, RawImage, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;
// Úrovně (na iPhonu/iPadu se při pádu stránky příště použije další, viz app.js):
// 0 = ORMBG z Hugging Face, vstup 1024 × 1024; s WebGPU (fp16), jinak WebAssembly (uint8). Ve WebAssembly si bere ~600–700 MB.
// 1 = stejný ORMBG upravený na libovolnou velikost vstupu (models/ormbg-dyn), zmenšený na ~200 tisíc pixelů → ~170 MB
// 2 = totéž, ~120 tisíc pixelů – pro zařízení, kterým nestačí ani úroveň 1
const q = new URL(self.location.href).searchParams;
let lvl = +q.get("lvl") || 0, seg = null, segLvl = -1;
const BUDGET = { 1: 200_000, 2: 120_000 };
const DYN = "ormbg-dyn";

async function load() {
  if (seg && (segLvl === lvl || (segLvl > 0 && lvl > 0))) return seg;
  seg = null;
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
  const cached = async (repo, dtype) => {
    try { return (await (await caches.open("transformers-cache")).keys()).some((r) => r.url.includes(repo) && r.url.endsWith(`/onnx/model_${dtype}.onnx`)); }
    catch { return false; }
  };
  const use = async (level, repo, device, dtype) => {
    postMessage({ type: "trying", lvl: level });
    files.clear(); net = !(await cached(repo, dtype));
    if (repo === DYN) { env.remoteHost = new URL("models/", self.location.href).href; env.remotePathTemplate = "{model}/"; }
    seg = await pipeline("background-removal", repo, { device, dtype, progress_callback });
    segLvl = level;
    postMessage({ type: "device", device, lvl: level });
    return seg;
  };
  if (lvl === 0 && self.navigator?.gpu) {
    try {
      if (await navigator.gpu.requestAdapter()) return await use(0, "onnx-community/ormbg-ONNX", "webgpu", "fp16");
    } catch (e) { console.warn("WebGPU nejde, zkouším WebAssembly", e); }
  }
  if (lvl === 0) return use(0, "onnx-community/ormbg-ONNX", "wasm", "uint8");
  return use(lvl, DYN, "wasm", "uint8");
}

// velikost vstupu pro upravený model: zachová poměr stran, násobky 64 (vnitřní bloky sítě běží na polovině a 5× půlí)
function fitSize(w, h) {
  const k = Math.min(1, Math.sqrt(BUDGET[lvl] / (w * h)));
  const r = (v) => Math.max(64, Math.round((v * k) / 64) * 64);
  return { width: r(w), height: r(h) };
}

// když model selže (chyba při načtení nebo výpočtu), potichu se přejde na úspornější úroveň a fotka se zpracuje znovu
async function run(img) {
  for (;;) {
    try {
      const s = await load();
      if (lvl > 0) s.processor.image_processor.size = fitSize(img.width, img.height);
      return await s(img);
    } catch (err) {
      if (lvl >= 2) throw err;
      console.warn(`úroveň ${lvl} selhala, zkouším úspornější`, err);
      lvl++; seg = null;
    }
  }
}

self.onmessage = async (e) => {
  const { id, w, h, data } = e.data;
  try {
    await load().catch(() => {});
    postMessage({ type: "working", id });
    // vstup už je zmenšený na nejvýš 1024 px (tak velký obrázek model zpracovává), stačí čisté pixely – bez OffscreenCanvas
    const img = new RawImage(new Uint8ClampedArray(data), w, h, 4);
    let out = await run(img);
    if (Array.isArray(out)) out = out[0];
    // vracíme pixely RGBA, důležitý je alfa kanál (maska)
    const rgba = out.channels === 4 ? out.data : out.rgba().data;
    const buf = rgba.byteOffset === 0 && rgba.byteLength === rgba.buffer.byteLength ? rgba.buffer : rgba.slice().buffer;
    postMessage({ type: "done", id, w: out.width, h: out.height, data: buf }, [buf]);
  } catch (err) {
    postMessage({ type: "error", id, message: String(err?.message || err) });
  }
};
