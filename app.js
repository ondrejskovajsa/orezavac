// Ořezávač – odstranění pozadí a fotky na přesné rozměry pro web a sociální sítě. Vše běží v prohlížeči.
"use strict";

const $ = (s) => document.querySelector(s);
const PRESETS = [
  { id: "ig", name: "Instagram čtverec", w: 1080, h: 1080 },
  { id: "ig45", name: "Instagram na výšku", w: 1080, h: 1350 },
  { id: "story", name: "Story / Reels", w: 1080, h: 1920 },
  { id: "og", name: "Náhled odkazu (OG)", w: 1200, h: 630 },
  { id: "x", name: "X / Twitter příspěvek", w: 1600, h: 900 },
  { id: "fb", name: "Facebook titulní", w: 1640, h: 624 },
  { id: "li", name: "LinkedIn banner", w: 1584, h: 396 },
  { id: "yt", name: "YouTube náhled", w: 1280, h: 720 },
  { id: "hero", name: "Web – hlavní obrázek", w: 1920, h: 1080 },
  { id: "custom", name: "Vlastní rozměr", w: 0, h: 0 },
  { id: "max", name: "Bez ořezu", w: 0, h: 0 },
];
const EXT = { "image/webp": "webp", "image/avif": "avif", "image/jpeg": "jpg", "image/png": "png" };
const S = { items: [], cur: -1, preset: PRESETS.find((p) => p.id === "max"), fit: "cover", fmt: "image/png", quality: 0.82, avif: false, cutout: true, peek: false };

// ---------- načítání ----------
const fileIn = $("#file"), drop = $("#drop");
async function addFiles(files) {
  const imgs = [...files].filter((f) => f.type.startsWith("image/"));
  if (!imgs.length) return toast("Žádný z vybraných souborů není obrázek.");
  for (const f of imgs) {
    try {
      const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
      S.items.push({ file: f, bmp, url: URL.createObjectURL(f), zoom: 1, cx: bmp.width / 2, cy: bmp.height / 2, outSize: 0, cut: null, cutState: "none" });
    } catch { toast(`Soubor ${f.name} se nepodařilo otevřít.`); }
  }
  if (S.cur < 0 && S.items.length) S.cur = 0;
  $("#drop").hidden = S.items.length > 0; $("#editor").hidden = !S.items.length;
  renderThumbs(); select(S.cur); queueCuts();
}
fileIn.addEventListener("change", () => { addFiles(fileIn.files); fileIn.value = ""; });
$("#more").addEventListener("click", () => fileIn.click());
for (const t of ["dragenter", "dragover"]) addEventListener(t, (e) => { e.preventDefault(); document.body.classList.add("over"); });
for (const t of ["dragleave", "drop"]) addEventListener(t, (e) => { e.preventDefault(); if (t === "drop" || !e.relatedTarget) document.body.classList.remove("over"); });
addEventListener("drop", (e) => addFiles(e.dataTransfer.files));
document.addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) addFiles(f); });

function renderThumbs() {
  const box = $("#thumbs"); box.innerHTML = "";
  S.items.forEach((it, i) => {
    const b = document.createElement("div");
    b.className = "thumb" + (i === S.cur ? " on" : "") + (S.cutout && it.cut ? " cut" : ""); b.tabIndex = 0; b.title = it.file.name;
    b.innerHTML = `<img src="${it.url}" alt=""><button class="x" type="button" aria-label="Odebrat">×</button>`;
    b.addEventListener("click", () => select(i));
    b.addEventListener("keydown", (e) => { if (e.key === "Enter") select(i); });
    b.querySelector(".x").addEventListener("click", (e) => { e.stopPropagation(); remove(i); });
    box.appendChild(b);
  });
  $("#dlAll").disabled = !S.items.length; $("#dl").disabled = !S.items.length;
  $("#dlAll").textContent = S.items.length > 1 ? `Stáhnout vše (ZIP, ${S.items.length})` : "Stáhnout vše (ZIP)";
}
function remove(i) {
  const it = S.items.splice(i, 1)[0]; it.bmp.close?.(); it.cut?.close?.(); it.cutState = "removed"; URL.revokeObjectURL(it.url);
  if (S.cur >= S.items.length) S.cur = S.items.length - 1;
  $("#drop").hidden = S.items.length > 0; $("#editor").hidden = !S.items.length;
  renderThumbs(); if (S.items.length) select(S.cur);
}
function select(i) { S.cur = i; renderThumbs(); const it = S.items[i]; $("#zoom").value = it.zoom; draw(); estimate(); showCutStatus(); }

// ---------- geometrie výřezu ----------
function outSize(it) {
  const p = S.preset;
  if (p.id === "max") {
    const m = Math.max(16, +$("#maxSide").value || 1920), k = Math.min(1, m / Math.max(it.bmp.width, it.bmp.height));
    return [Math.round(it.bmp.width * k), Math.round(it.bmp.height * k)];
  }
  if (p.id === "custom") return [clampInt($("#cw").value), clampInt($("#ch").value)];
  return [p.w, p.h];
}
const clampInt = (v) => Math.min(8000, Math.max(16, Math.round(+v || 16)));
// měřítko (výstupní px na px fotky) a střed výřezu omezený na fotku
function layout(it, W, H) {
  const iw = it.bmp.width, ih = it.bmp.height;
  if (S.preset.id === "max") return { s: W / iw, cx: iw / 2, cy: ih / 2 };
  const base = S.fit === "cover" ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
  const s = base * it.zoom;
  const hw = W / s / 2, hh = H / s / 2;
  const cl = (c, half, len) => (half * 2 >= len ? len / 2 : Math.min(len - half, Math.max(half, c)));
  it.cx = cl(it.cx, hw, iw); it.cy = cl(it.cy, hh, ih);
  return { s, cx: it.cx, cy: it.cy };
}
function render(ctx, it, W, H, scale = 1) {
  const L = layout(it, W, H), fmt = S.fmt;
  const cut = S.cutout && it.cut && !S.peek;
  const transparent = $("#transparent").checked && (fmt === "image/png" || fmt === "image/webp" || fmt === "image/avif");
  ctx.clearRect(0, 0, W * scale, H * scale);
  if (!transparent && (S.fit === "contain" || fmt === "image/jpeg" || cut)) { ctx.fillStyle = S.fit === "contain" || cut ? $("#bg").value : "#ffffff"; ctx.fillRect(0, 0, W * scale, H * scale); }
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  const s = L.s * scale;
  ctx.drawImage(cut ? it.cut : it.bmp, (W * scale) / 2 - L.cx * s, (H * scale) / 2 - L.cy * s, it.bmp.width * s, it.bmp.height * s);
  return L;
}

// ---------- náhled ----------
const view = $("#view"), vctx = view.getContext("2d");
function draw() {
  const it = S.items[S.cur]; if (!it) return;
  const [W, H] = outSize(it);
  const wrap = $("#frameWrap"), maxW = wrap.clientWidth - 36, maxH = Math.min(innerHeight * 0.62, 640);
  const k = Math.min(maxW / W, maxH / H, 1), dpr = Math.min(devicePixelRatio, 2);
  view.style.width = Math.round(W * k) + "px"; view.style.height = Math.round(H * k) + "px";
  view.width = Math.round(W * k * dpr); view.height = Math.round(H * k * dpr);
  const L = render(vctx, it, W, H, k * dpr);
  $("#dims").textContent = `${W} × ${H} px`;
  // upozornění, když se fotka musí zvětšovat
  const w = $("#warn");
  if (L.s > 1.02) { w.hidden = false; w.textContent = `Výřez z fotky je menší než výstup (zvětšení ${L.s.toFixed(1)}×), výsledek bude méně ostrý.`; } else w.hidden = true;
  const locked = S.preset.id === "max";
  $("#zoom").disabled = locked; $("#reset").disabled = locked; view.style.cursor = locked ? "default" : "";
}
addEventListener("resize", () => draw());

// tažení a přibližování
let drag = null;
view.addEventListener("pointerdown", (e) => {
  const it = S.items[S.cur]; if (!it || S.preset.id === "max") return;
  view.setPointerCapture(e.pointerId); view.classList.add("drag");
  drag = { x: e.clientX, y: e.clientY, cx: it.cx, cy: it.cy };
});
view.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const it = S.items[S.cur], [W, H] = outSize(it), L = layout(it, W, H);
  const k = view.clientWidth / W;                          // obrazovkové px na výstupní px
  it.cx = drag.cx - (e.clientX - drag.x) / (L.s * k); it.cy = drag.cy - (e.clientY - drag.y) / (L.s * k);
  draw();
});
const endDrag = () => { if (drag) { drag = null; view.classList.remove("drag"); estimate(); } };
view.addEventListener("pointerup", endDrag); view.addEventListener("pointercancel", endDrag);
view.addEventListener("wheel", (e) => {
  const it = S.items[S.cur]; if (!it || S.preset.id === "max") return;
  e.preventDefault();
  it.zoom = Math.min(4, Math.max(1, it.zoom * Math.exp(-e.deltaY * 0.0015)));
  $("#zoom").value = it.zoom; draw(); estimateSoon();
}, { passive: false });
view.addEventListener("dblclick", () => $("#reset").click());
$("#zoom").addEventListener("input", (e) => { const it = S.items[S.cur]; if (!it) return; it.zoom = +e.target.value; draw(); estimateSoon(); });
$("#reset").addEventListener("click", () => { const it = S.items[S.cur]; if (!it) return; it.zoom = 1; it.cx = it.bmp.width / 2; it.cy = it.bmp.height / 2; $("#zoom").value = 1; draw(); estimate(); });

// ---------- nastavení ----------
const pBox = $("#presets");
PRESETS.forEach((p) => {
  const b = document.createElement("button");
  b.type = "button"; b.className = "preset" + (p === S.preset ? " on" : "");
  b.innerHTML = `${p.name}<small>${p.w ? `${p.w} × ${p.h}` : p.id === "max" ? "celá fotka, jen zmenšit" : "šířka × výška"}</small>`;
  b.addEventListener("click", () => {
    S.preset = p; pBox.querySelectorAll(".preset").forEach((x) => x.classList.toggle("on", x === b));
    $("#custom").hidden = p.id !== "custom"; $("#maxBox").hidden = p.id !== "max"; $("#fitSeg").hidden = p.id === "max";
    updateBgRow(); draw(); estimate();
  });
  pBox.appendChild(b);
});
$("#custom").hidden = true; $("#maxBox").hidden = S.preset.id !== "max"; $("#fitSeg").hidden = S.preset.id === "max";
for (const id of ["#cw", "#ch", "#maxSide"]) $(id).addEventListener("input", () => { draw(); estimateSoon(); });
document.querySelectorAll("[data-fit]").forEach((b) => b.addEventListener("click", () => {
  S.fit = b.dataset.fit; document.querySelectorAll("[data-fit]").forEach((x) => x.classList.toggle("on", x === b)); updateBgRow(); draw(); estimate();
}));
function updateBgRow() {
  $("#bgRow").hidden = !(S.cutout || (S.fit === "contain" && S.preset.id !== "max"));
  $("#jpgNote").hidden = !(S.fmt === "image/jpeg" && !$("#bgRow").hidden);
}
for (const id of ["#bg", "#transparent"]) $(id).addEventListener("input", () => { draw(); estimateSoon(); });
document.querySelectorAll("[data-fmt]").forEach((b) => b.addEventListener("click", () => {
  if (b.disabled) return;
  S.fmt = b.dataset.fmt; document.querySelectorAll("[data-fmt]").forEach((x) => x.classList.toggle("on", x === b));
  $("#qRow").hidden = S.fmt === "image/png"; updateBgRow(); draw(); estimate();
}));
$("#quality").addEventListener("input", (e) => { S.quality = e.target.value / 100; $("#qOut").textContent = e.target.value; estimateSoon(); });

// umí prohlížeč uložit AVIF?
(() => {
  const c = document.createElement("canvas"); c.width = c.height = 2;
  c.toBlob((b) => {
    S.avif = !!b && b.type === "image/avif";
    if (!S.avif) $("#avifNote").hidden = false;
  }, "image/avif", 0.5);
})();

// Když canvas AVIF neumí (Chrome), kóduje ho WebAssembly (libaom přes jSquash), načte se až při prvním použití.
let avifWasm;
const avifEncoder = () => (avifWasm ??= import("https://esm.sh/@jsquash/avif@2.1.1/encode.js").then((m) => m.default));

// ---------- export ----------
async function encode(it) {
  if (S.cutout) await cutReady(it);
  const [W, H] = outSize(it);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d", { willReadFrequently: S.fmt === "image/avif" && !S.avif });
  render(g, it, W, H, 1);
  if (S.fmt === "image/avif" && !S.avif) {
    const enc = await avifEncoder();
    const buf = await enc(g.getImageData(0, 0, W, H), { quality: Math.round(S.quality * 100), speed: 7 });
    return new Blob([buf], { type: "image/avif" });
  }
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error("encode"))), S.fmt, S.fmt === "image/png" ? undefined : S.quality));
}
const fmtB = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + " MB" : Math.max(1, Math.round(n / 1e3)) + " kB");
let estT, estN = 0;
function estimateSoon() { clearTimeout(estT); estT = setTimeout(estimate, 250); }
async function estimate() {
  const it = S.items[S.cur]; if (!it) return;
  const n = ++estN;
  $("#sIn").textContent = fmtB(it.file.size); $("#sOut").textContent = "…";
  if (S.cutout && !it.cut) return; // odhad dopočítá, až bude pozadí pryč
  try {
    const b = await encode(it); if (n !== estN) return;
    $("#sOut").textContent = fmtB(b.size);
    const save = 1 - b.size / it.file.size;
    $("#sSave").textContent = save > 0 ? Math.round(save * 100) + " %" : "–";
  } catch { $("#sOut").textContent = "chyba"; }
}
function outName(it) {
  const [W, H] = outSize(it), base = it.file.name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 60) || "fotka";
  return `${base}${S.cutout ? "-bez-pozadi" : ""}-${W}x${H}.${EXT[S.fmt]}`;
}
function save(blob, name) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
$("#dl").addEventListener("click", async () => { const it = S.items[S.cur]; if (it) save(await encode(it), outName(it)); });
$("#dlAll").addEventListener("click", async () => {
  if (!S.items.length) return;
  const btn = $("#dlAll"); btn.disabled = true;
  const files = [], used = new Set();
  for (let i = 0; i < S.items.length; i++) {
    btn.textContent = `Ukládám ${i + 1}/${S.items.length}…`;
    let name = outName(S.items[i]);
    for (let k = 2; used.has(name); k++) name = name.replace(/(\.\w+)$/, `-${k}$1`);
    used.add(name);
    files.push({ name, data: new Uint8Array(await (await encode(S.items[i])).arrayBuffer()) });
  }
  save(zip(files), S.cutout ? "fotky-bez-pozadi.zip" : "orezane-fotky.zip");
  btn.disabled = false; renderThumbs();
  toast(`Hotovo: ${files.length} ${files.length === 1 ? "fotka" : files.length < 5 ? "fotky" : "fotek"} v ZIPu`);
});

// Jednoduchý ZIP bez komprese (obrázky už komprimované jsou)
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (d) => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  const now = new Date(), time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h, name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(c, name);
    off += 30 + name.length + f.data.length;
  }
  const cSize = central.reduce((s, p) => s + p.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cSize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, e], { type: "application/zip" });
}

let tt;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("on"), 2200); }

// ---------- odstranění pozadí (pozadi.js ve Web Workeru) ----------
let worker = null, busy = null, modelReady = false, dl = null;
const waiters = new Map();   // položka → funkce, které čekají na výsledek
function getWorker() {
  if (worker) return worker;
  worker = new Worker("pozadi.js?v=2", { type: "module" });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === "progress") { dl = m; showCutStatus(); return; }
    if (m.type === "device") { modelReady = true; dl = null; showCutStatus(); return; }
    if (m.type === "working") return;
    const it = busy; busy = null;
    if (it && it.cutState !== "removed") {
      if (m.type === "done") { it.cut = m.bitmap; it.cutState = "done"; }
      else { it.cutState = "error"; console.warn("pozadí", m.message); toast("Pozadí se nepodařilo odstranit: " + m.message.slice(0, 80)); }
      (waiters.get(it) || []).forEach((f) => f()); waiters.delete(it);
      if (it === S.items[S.cur]) { draw(); estimate(); }
      renderThumbs();
    } else m.bitmap?.close?.();
    showCutStatus(); queueCuts();
  };
  worker.onerror = (e) => {
    console.warn(e); toast("Odstranění pozadí se nepodařilo spustit.");
    if (busy) { busy.cutState = "error"; (waiters.get(busy) || []).forEach((f) => f()); waiters.delete(busy); busy = null; }
    showCutStatus();
  };
  return worker;
}
// zpracuje další fotku: aktuální má přednost
async function queueCuts() {
  if (!S.cutout || busy) return;
  const cur = S.items[S.cur];
  const it = cur && cur.cutState === "none" ? cur : S.items.find((x) => x.cutState === "none");
  if (!it) return;
  busy = it; it.cutState = "work"; showCutStatus();
  const copy = await createImageBitmap(it.bmp);
  getWorker().postMessage({ id: 1, bitmap: copy }, [copy]);
}
function cutReady(it) {
  if (it.cut || it.cutState === "error") return Promise.resolve();
  if (it.cutState === "none") queueCuts();
  return new Promise((r) => { const a = waiters.get(it) || []; a.push(r); waiters.set(it, a); });
}
function showCutStatus() {
  const it = S.items[S.cur], box = $("#cutStatus");
  $("#peek").hidden = !(S.cutout && it?.cut);
  if (!S.cutout || !it || it.cut || it.cutState === "error" || it.cutState === "none") { box.hidden = true; return; }
  box.hidden = false;
  const bar = $("#cutBar"), barBox = $("#cutBarBox");
  if (!modelReady && dl) {
    const pct = dl.total ? Math.round((dl.loaded / dl.total) * 100) : 0;
    $("#cutText").textContent = `Stahuji model pro odstranění pozadí (jen poprvé) · ${pct} % z ${fmtB(dl.total)}`;
    barBox.classList.remove("indet"); bar.style.width = pct + "%";
  } else {
    $("#cutText").textContent = !modelReady ? "Připravuji odstranění pozadí…" : it === busy ? "Odstraňuji pozadí…" : "Čeká ve frontě…";
    barBox.classList.add("indet"); bar.style.width = "";
  }
}
document.querySelectorAll("[data-cut]").forEach((b) => b.addEventListener("click", () => {
  S.cutout = b.dataset.cut === "1";
  document.querySelectorAll("[data-cut]").forEach((x) => x.classList.toggle("on", x === b));
  $("#cutNote").hidden = !S.cutout;
  updateBgRow(); renderThumbs(); showCutStatus(); queueCuts(); draw(); estimate();
}));
// porovnání s originálem: podržet tlačítko
const peek = $("#peek");
const peekOn = (v) => { S.peek = v; draw(); };
peek.addEventListener("pointerdown", () => peekOn(true));
for (const t of ["pointerup", "pointerleave", "pointercancel"]) peek.addEventListener(t, () => S.peek && peekOn(false));
peek.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); peekOn(true); } });
peek.addEventListener("keyup", () => peekOn(false));
updateBgRow();
