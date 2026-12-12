// Čeština / angličtina pro ukázkové weby a aplikace na *.ondrejskovajsa.cz.
// Zdroj: C:\Prace\nastroj_na_stranky\tools\portfolio\preklad\jazyk.js (do webů se kopíruje beze změn).
// Stránka je napsaná česky. Slovník jazyk-en.js (window.SLOVNIK_EN) přiřadí českým textům anglické:
//   t: { "český text": "English text" } pro texty i atributy (mezery se porovnávají sloučené),
//   v: [["regulární výraz", "náhrada"], …] pro texty s čísly a jinými proměnnými.
// Překládá se hned při načítání (MutationObserver od <head>), takže čeština neprobleskne,
// a dál i všechno, co stránka doplní skriptem. Skripty mohou použít T("česky", "anglicky").
// Jazyk: ?lang=en|cs (odkaz z portfolia) → uložená volba → jazyk prohlížeče (cs/sk → čeština).
// Přepínač CZ | EN se vloží do prvku [data-jazyk-misto], jinak do lišty .ukazka-pruh, jinak vpravo dolů.
(() => {
  const S = window.SLOVNIK_EN || { t: {}, v: [] };
  const norm = (s) => s.replace(/[\s\u00a0]+/g, " ").trim();
  const slovnik = new Map(Object.entries(S.t).map(([k, v]) => [norm(k), v]));
  const vzory = (S.v || []).map(([r, n]) => [new RegExp("^" + r + "$"), n]);
  const ATR = ["alt", "title", "placeholder", "aria-label", "aria-description", "aria-roledescription", "data-title", "content", "label", "value"];
  const BOT = /bot|crawl|spider|slurp|lighthouse/i;

  let lang = "cs";
  try {
    const q = new URLSearchParams(location.search).get("lang");
    const ulozeny = localStorage.getItem("jazyk");
    if (q === "cs" || q === "en") { lang = q; localStorage.setItem("jazyk", q); }
    else if (ulozeny === "cs" || ulozeny === "en") lang = ulozeny;
    else if (!BOT.test(navigator.userAgent)) {
      const j = navigator.languages?.length ? navigator.languages : [navigator.language || "cs"];
      lang = j.some((l) => /^(cs|sk)\b/i.test(l)) ? "cs" : "en";
    }
  } catch {}

  function anglicky(text) {
    const k = norm(text);
    if (!k) return null;
    if (slovnik.has(k)) return slovnik.get(k);
    for (const [r, n] of vzory) if (r.test(k)) return k.replace(r, (...m) => n.replace(/\$(\d)/g, (_, i) => { const g = m[+i]; return g == null ? "" : (slovnik.get(g) ?? g); }));
    return null;
  }
  const T = (cs, en) => (lang === "en" ? (en ?? anglicky(cs) ?? cs) : cs);

  // původní české texty: uzel → { cs, en }, prvek → { atribut: { cs, en } }
  const texty = new WeakMap(), atributy = new WeakMap();
  const PRESKOC = new Set(["SCRIPT", "STYLE", "TEXTAREA", "NOSCRIPT", "CODE", "PRE"]);
  let pisu = false;

  function textUzel(n) {
    const p = n.parentNode;
    if (!p || PRESKOC.has(p.nodeName) || p.closest?.("[data-neprekladat]")) return;
    const v = n.nodeValue, z = texty.get(n);
    if (lang === "en") {
      if (z && v === z.en) return;
      const en = anglicky(v);
      if (en == null) return;
      const m = v.match(/^[\s\u00a0]*/)[0], k = v.match(/[\s\u00a0]*$/)[0];
      const nove = m + en + k;
      texty.set(n, { cs: v, en: nove });
      if (v !== nove) n.nodeValue = nove;
    } else if (z && v === z.en) {
      n.nodeValue = z.cs;
      texty.delete(n);
    }
  }
  function prvek(el) {
    if (el.closest("[data-neprekladat]")) return;
    let z = atributy.get(el);
    for (const a of ATR) {
      if (!el.hasAttribute(a)) continue;
      if (a === "value" && !(el.tagName === "INPUT" && /^(submit|button|reset)$/i.test(el.type))) continue;
      if (a === "content" && el.tagName !== "META") continue;
      const v = el.getAttribute(a), stare = z?.[a];
      if (lang === "en") {
        if (stare && v === stare.en) continue;
        const en = anglicky(v);
        if (en == null) continue;
        (z ||= {})[a] = { cs: v, en };
        atributy.set(el, z);
        if (v !== en) el.setAttribute(a, en);
      } else if (stare && v === stare.en) {
        el.setAttribute(a, stare.cs);
        delete z[a];
      }
    }
    // odkaz zpět na portfolio vede na anglickou verzi
    if (el.tagName === "A") {
      const h = el.getAttribute("href") || "";
      if (lang === "en" && /^https:\/\/ondrejskovajsa\.cz\/(#.*)?$/.test(h)) { el.dataset.hrefCs = h; el.setAttribute("href", h.replace("ondrejskovajsa.cz/", "ondrejskovajsa.cz/en/")); }
      else if (lang === "cs" && el.dataset.hrefCs) { el.setAttribute("href", el.dataset.hrefCs); delete el.dataset.hrefCs; }
    }
  }
  function projdi(koren) {
    if (koren.nodeType === 3) return textUzel(koren);
    if (koren.nodeType !== 1 && koren.nodeType !== 9) return;
    if (koren.nodeType === 1) { prvek(koren); if (PRESKOC.has(koren.nodeName)) return; }
    // obsah skriptů, stylů a textových polí se nepřekládá, atributy (např. placeholder) ano
    const w = document.createTreeWalker(koren, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => { if (!PRESKOC.has(n.nodeName)) return NodeFilter.FILTER_ACCEPT; prvek(n); return NodeFilter.FILTER_REJECT; },
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? textUzel(n) : prvek(n);
  }
  function vse() {
    pisu = true;
    document.documentElement.lang = lang;
    projdi(document);
    pisu = false;
    for (const b of document.querySelectorAll("[data-jazyk]")) b.setAttribute("aria-pressed", String(b.dataset.jazyk === lang));
  }

  new MutationObserver((zaznamy) => {
    if (pisu || lang === "cs") return;
    pisu = true;
    for (const z of zaznamy) {
      if (z.type === "childList") z.addedNodes.forEach(projdi);
      else if (z.type === "characterData") textUzel(z.target);
      else if (z.type === "attributes") prvek(z.target);
    }
    pisu = false;
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATR });

  function nastav(novy) {
    if ((novy !== "cs" && novy !== "en") || novy === lang) return;
    lang = novy;
    try { localStorage.setItem("jazyk", lang); } catch {}
    vse();
    document.dispatchEvent(new CustomEvent("jazyk", { detail: lang }));
  }

  // přepínač
  const CSS = `.jazyk-prep{display:inline-flex;align-items:center;gap:2px;margin-left:12px;font:600 11px/1 system-ui,sans-serif;letter-spacing:.06em;vertical-align:middle;flex:none;white-space:nowrap}
.jazyk-prep button{font:inherit;letter-spacing:inherit;color:inherit;background:none;border:0;border-radius:999px;padding:5px 8px;cursor:pointer;opacity:.6}
.jazyk-prep button:hover{opacity:1}
.jazyk-prep button[aria-pressed="true"]{opacity:1;box-shadow:inset 0 0 0 1.5px currentColor}
.jazyk-prep button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
.jazyk-prep.is-volny{position:fixed;right:12px;bottom:12px;z-index:2147483000;margin:0;padding:3px;border-radius:999px;background:rgba(20,20,22,.85);color:#fff;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}`;
  function prepinac() {
    if (document.querySelector(".jazyk-prep")) return;
    const st = document.createElement("style");
    st.textContent = CSS;
    document.head.append(st);
    const box = document.createElement("span");
    box.className = "jazyk-prep";
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "Jazyk / Language");
    box.dataset.neprekladat = "";
    for (const [k, nazev] of [["cs", "Čeština"], ["en", "English"]]) {
      const b = document.createElement("button");
      b.type = "button"; b.dataset.jazyk = k; b.lang = k;
      b.setAttribute("aria-label", nazev);
      b.setAttribute("aria-pressed", String(k === lang));
      b.textContent = k === "cs" ? "CZ" : "EN";
      b.addEventListener("click", (e) => { nastav(k); if (e.detail > 0) b.blur(); });
      box.append(b);
    }
    const misto = document.querySelector("[data-jazyk-misto]") || document.querySelector(".ukazka-pruh");
    if (misto) misto.append(box);
    else { box.classList.add("is-volny"); document.body.append(box); }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { vse(); prepinac(); }, { once: true });
  else { vse(); prepinac(); }
  document.documentElement.lang = lang;

  window.jazyk = { get lang() { return lang; }, nastav, anglicky };
  window.T = T;
})();
