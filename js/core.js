/* =====================================================================
   core.js — משותף לעמדה, לממשק הניהול ולגלריה
   ציור פריימים, תבניות הדפסה, מנוע עריכה ו-Presets, כלי עזר.
   ===================================================================== */
(function () {
const C = {};

/* ---------- כלי עזר ---------- */
C.$ = s => document.querySelector(s);
C.$$ = s => [...document.querySelectorAll(s)];
C.esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
C.sleep = ms => new Promise(r => setTimeout(r, ms));
C.uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
C.loadFont = f => document.fonts ? document.fonts.load(`80px "${f}"`).catch(() => {}) : Promise.resolve();
C.fmtDate = d => d ? new Date(d).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: 'numeric' }) : '';
let toastT;
C.toast = m => { let t = C.$('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.append(t); }
  t.textContent = m; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => t.style.display = 'none', 2800); };
C.phoneOk = p => /^0?5\d{8}$/.test(p) || /^9725\d{8}$/.test(p);
C.waNum = p => p.startsWith('972') ? p : '972' + p.replace(/^0/, '');
C.galleryUrl = q => new URL('g.html' + q, location.href.replace(/[^/]*$/, '')).href;

/* ---------- קטלוגים ---------- */
C.FONTS = ['Suez One', 'Secular One', 'Frank Ruhl Libre', 'Amatic SC', 'Karantina', 'Rubik'];
C.FRAMES = { classic: 'קלאסי (מסגרת + כיתוב)', polaroid: 'פולארויד', film: 'סרט צילום', full: 'תמונה מלאה + כיתוב', none: 'ללא פריים', custom: 'פריים משלי (PNG)' };
C.PAPERS = { '4x6': ['10×15 ס"מ (4×6)', 101.6, 152.4], '5x7': ['13×18 ס"מ (5×7)', 127, 177.8], 'A5': ['A5', 148, 210], 'A4': ['A4', 210, 297] };
C.TPLS = { single: { name: 'תמונה אחת', n: 1 }, double: { name: 'שתיים', n: 2 }, strip: { name: 'סטריפים', n: 3 }, grid: { name: 'רביעייה', n: 4 } };
C.EVENT_DEFAULTS = { title: '', sub: '', font: 'Suez One', fc: '#ffffff', ink: '#1d1d1f', frame: 'classic', overlay_path: null,
  filters: ['original', 'golden', 'natural', 'cinematic', 'bw', 'vintage'], tpls: ['single', 'double', 'strip', 'grid'],
  timer: 3, gap: 2, burst: true, album: true, later: true };
// מראה לפי יעד: הדפסה / גלריה ושיתוף / מסך. split=false → אותו מראה לכולם
C.OUTS = { print: 'הדפסה', gallery: 'גלריה ושיתוף', screen: 'מסך באירוע' };
C.LOOK_KEYS = ['frame', 'fc', 'ink', 'overlay_path', 'fx'];
C.baseLook = s => ({ frame: s.frame, fc: s.fc, ink: s.ink, overlay_path: s.overlay_path || null, fx: s.fx || 'guest' });
C.look = (s, out) => ({ ...s, ...C.baseLook(s), ...(s.split && s.looks && s.looks[out] ? s.looks[out] : {}) });
C.sameLook = (a, b) => C.LOOK_KEYS.every(k => (a[k] || null) === (b[k] || null) || (k === 'overlay_path' && a.frame !== 'custom' && b.frame !== 'custom'));
C.fxFor = (ls, guestFilter) => ls.fx && ls.fx !== 'guest' ? ls.fx : (guestFilter || 'original');
C.applyLook = (raw, ls, guestFilter) => { const f = C.fxFor(ls, guestFilter); return f && f !== 'original' ? C.applyFx(raw, C.presetAdj(f)) : raw; };
// האם צריך קובץ נפרד למסך (screen.jpg) כי המראה שלו שונה מהגלריה
C.screenVariant = s => !!s.split && !C.sameLook(C.look(s, 'screen'), C.look(s, 'gallery'));
C.guestPicks = s => Object.keys(C.OUTS).some(o => C.look(s, o).fx === 'guest');
C.withVariant = s => ({ ...s, screen: { ...(s.screen || {}), variant: C.screenVariant(s) } });
C.eventSettings = ev => ({ ...C.EVENT_DEFAULTS, title: ev?.title || '', sub: ev?.event_date ? C.fmtDate(ev.event_date) : '', ...(ev?.settings || {}) });

/* ---------- מנוע עריכה ---------- */
C.ADJ = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, fade: 0, temp: 0, tint: 0, saturation: 0, vibrance: 0, bw: false,
  shHue: 200, shAmt: 0, hiHue: 35, hiAmt: 0, vignette: 0, grain: 0 };
C.PRESETS = {
  original:      { name: 'מקור', adj: {} },
  golden:        { name: 'Golden Memories', adj: { exposure: 5, contrast: -10, highlights: -20, shadows: 15, fade: 18, temp: 25, tint: 3, saturation: -5, vibrance: 10, hiHue: 40, hiAmt: 22, vignette: 15 } },
  editorial:     { name: 'Luxury Editorial', adj: { contrast: 25, highlights: -25, shadows: -5, fade: 5, temp: -5, saturation: -20, shHue: 215, shAmt: 22, hiHue: 35, hiAmt: 8, vignette: 20 } },
  cinematic:     { name: 'Cinematic', adj: { contrast: 20, highlights: -30, shadows: 10, fade: 8, saturation: -10, shHue: 190, shAmt: 40, hiHue: 30, hiAmt: 30, vignette: 30 } },
  natural:       { name: 'Natural Light', adj: { exposure: 8, shadows: 15, temp: 5, vibrance: 20 } },
  mediterranean: { name: 'Mediterranean', adj: { exposure: 5, contrast: 10, highlights: -15, temp: 15, saturation: 10, vibrance: 15, shHue: 185, shAmt: 30, hiHue: 40, hiAmt: 20 } },
  soft:          { name: 'רך', adj: { exposure: 10, contrast: -20, highlights: -20, fade: 10, vibrance: 5 } },
  bw:            { name: 'שחור-לבן', adj: { bw: true, contrast: 25, grain: 15, vignette: 15 } },
  vintage:       { name: 'וינטג\'', adj: { contrast: -5, fade: 30, temp: 20, saturation: -25, hiHue: 50, hiAmt: 20, vignette: 25, grain: 25 } },
};
C.presetAdj = k => ({ ...C.ADJ, ...(C.PRESETS[k]?.adj || {}) });
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
function hueRgb(h) { h = ((h % 360) + 360) % 360 / 60; const x = 1 - Math.abs(h % 2 - 1);
  const t = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.floor(h) % 6]; return t; }
C.isIdentity = a => Object.keys(C.ADJ).every(k => k === 'shHue' || k === 'hiHue' || a[k] === C.ADJ[k] || a[k] == null);
C.applyFx = function (src, a) {
  a = { ...C.ADJ, ...a };
  const [cv, c] = C.mk(src.width, src.height); c.drawImage(src, 0, 0);
  if (C.isIdentity(a)) return cv;
  const im = c.getImageData(0, 0, cv.width, cv.height), d = im.data, W = cv.width, H = cv.height;
  // עקומת טון אחת לכל ערוץ: חשיפה, הבהרות, צללים, ניגודיות, דהייה
  const mult = Math.pow(2, a.exposure / 100 * 1.5), hl = a.highlights / 100, sh = a.shadows / 100, k = a.contrast / 100, fd = a.fade / 100;
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    let v = clamp01(i / 255 * mult);
    const wh = smooth(.45, 1, v); v += hl * .35 * wh * (hl > 0 ? 1 - v : v);
    const ws = 1 - smooth(0, .55, v); v += sh * .4 * ws * (sh > 0 ? 1 - v : v);
    const s = v < .5 ? 2 * v * v : 1 - 2 * (1 - v) * (1 - v);
    v = k >= 0 ? v + (s - v) * k : v + (.5 - v) * -k * .5;
    v = fd * .16 + v * (1 - fd * .2);
    lut[i] = clamp01(v);
  }
  const tr = 1 + a.temp / 100 * .14, tb = 1 - a.temp / 100 * .14, tg = 1 - a.tint / 100 * .1;
  const sat = 1 + a.saturation / 100, vib = a.vibrance / 100;
  const sc = hueRgb(a.shHue), hc = hueRgb(a.hiHue), sa = a.shAmt / 100 * .3, ha = a.hiAmt / 100 * .3;
  const vg = a.vignette / 100 * .7, gr = a.grain / 100 * .14, cx = W / 2, cy = H / 2, md = Math.hypot(cx, cy);
  for (let y = 0, p = 0; y < H; y++) {
    const dy = (y - cy) * (y - cy);
    for (let x = 0; x < W; x++, p += 4) {
      let r = lut[d[p]] * tr, g = lut[d[p + 1]] * tg, b = lut[d[p + 2]] * tb;
      let l = .2126 * r + .7152 * g + .0722 * b;
      if (a.bw) { r = g = b = l; }
      else {
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), f = sat * (1 + vib * (1 - (mx - mn)));
        r = l + (r - l) * f; g = l + (g - l) * f; b = l + (b - l) * f;
      }
      if (sa || ha) { const ws = (1 - l) * (1 - l) * sa, wh = l * l * ha;
        r += (sc[0] - .5) * ws + (hc[0] - .5) * wh; g += (sc[1] - .5) * ws + (hc[1] - .5) * wh; b += (sc[2] - .5) * ws + (hc[2] - .5) * wh; }
      if (vg) { const f = 1 - vg * smooth(.4, 1, Math.sqrt((x - cx) * (x - cx) + dy) / md); r *= f; g *= f; b *= f; }
      if (gr) { const n = (Math.random() - .5) * gr; r += n; g += n; b += n; }
      d[p] = r * 255; d[p + 1] = g * 255; d[p + 2] = b * 255;
    }
  }
  c.putImageData(im, 0, 0); return cv;
};
// סיבוב, היפוך וחיתוך ליחס
C.ASPECTS = { orig: 'מקורי', '3:2': '3:2', '2:3': '2:3', '4:5': '4:5', '1:1': 'ריבוע', '16:9': '16:9' };
C.geometry = function (src, g = {}) {
  const rot = ((g.rot || 0) % 360 + 360) % 360, sw = rot % 180 ? src.height : src.width, sh = rot % 180 ? src.width : src.height;
  let [cv, c] = C.mk(sw, sh);
  c.translate(sw / 2, sh / 2); c.rotate(rot * Math.PI / 180); if (g.flip) c.scale(-1, 1);
  c.drawImage(src, -src.width / 2, -src.height / 2);
  const z = Math.max(1, g.zoom || 1);
  if ((!g.aspect || g.aspect === 'orig') && z === 1) return cv;
  let ar = sw / sh; if (g.aspect && g.aspect !== 'orig') { const [x, y] = g.aspect.split(':').map(Number); ar = x / y; }
  let w = sw, h = sw / ar; if (h > sh) { h = sh; w = sh * ar; } w /= z; h /= z;
  const ox = (sw - w) / 2 * (1 + (g.panX || 0)), oy = (sh - h) / 2 * (1 + (g.panY || 0));
  const [o, oc] = C.mk(Math.round(w), Math.round(h)); oc.drawImage(cv, ox, oy, w, h, 0, 0, o.width, o.height); return o;
};

/* ---------- ציור ---------- */
C.mk = (w, h, bg) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const c = cv.getContext('2d'); if (bg) { c.fillStyle = bg; c.fillRect(0, 0, w, h); } return [cv, c]; };
C.cover = (c, src, x, y, w, h) => { const sw = src.width, sh = src.height, r = Math.max(w / sw, h / sh), cw = w / r, ch = h / r; c.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x, y, w, h); };
C.shrink = (src, max = 2400) => { const r = Math.min(1, max / Math.max(src.width, src.height)); const [cv, c] = C.mk(Math.round(src.width * r), Math.round(src.height * r)); c.drawImage(src, 0, 0, cv.width, cv.height); return cv; };
C.toBlob = (cv, q = .92) => new Promise(r => cv.toBlob(r, 'image/jpeg', q));
C.bmp = b => createImageBitmap(b);
C.loadImg = async url => { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error('image ' + r.status); return C.bmp(await r.blob()); };

C.caption = function (c, s, cx, cy, maxW, size, color) {
  const title = (s.title || '').trim(), sub = (s.sub || '').trim(); if (!title && !sub) return;
  c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle'; c.direction = 'rtl';
  const f = n => `${s.font === 'Frank Ruhl Libre' ? '700 ' : ''}${n}px "${s.font}"`; let fs = size; c.font = f(fs);
  while (c.measureText(title).width > maxW && fs > 16) { fs -= 2; c.font = f(fs); }
  if (title) c.fillText(title, cx, sub ? cy - fs * .3 : cy);
  if (sub) { let ss = Math.round(size * .4); c.font = `400 ${ss}px Rubik`; while (c.measureText(sub).width > maxW && ss > 12) { ss -= 2; c.font = `400 ${ss}px Rubik`; }
    c.globalAlpha = .75; c.fillText(sub, cx, title ? cy + fs * .5 : cy); c.globalAlpha = 1; }
};
C.frameIt = function (src, s, overlay) {
  const land = src.width >= src.height, W = land ? 1800 : 1200, H = land ? 1200 : 1800; let cv, c;
  switch (s.frame) {
    case 'polaroid': { [cv, c] = C.mk(1200, 1800, s.fc); C.cover(c, src, 80, 80, 1040, 1240); C.caption(c, s, 600, 1560, 1000, 120, s.ink); return cv; }
    case 'film': { [cv, c] = C.mk(W, H, '#141414'); c.fillStyle = '#f4f2ef'; for (let x = 20; x < W; x += 90) { c.fillRect(x, 22, 48, 32); c.fillRect(x, H - 54, 48, 32); }
      const b = Math.round(H * .15); C.cover(c, src, 40, 80, W - 80, H - 160 - b); C.caption(c, s, W / 2, H - 80 - b / 2, W - 160, Math.round(b * .55), '#f4f2ef'); return cv; }
    case 'full': { [cv, c] = C.mk(W, H); C.cover(c, src, 0, 0, W, H); const g = c.createLinearGradient(0, H * .6, 0, H); g.addColorStop(0, '#0000'); g.addColorStop(1, '#000b');
      c.fillStyle = g; c.fillRect(0, H * .6, W, H * .4); C.caption(c, s, W / 2, H * .9, W - 200, Math.round(H * .09), '#ffffff'); return cv; }
    case 'none': { [cv, c] = C.mk(W, H); C.cover(c, src, 0, 0, W, H); return cv; }
    case 'custom': if (overlay) { [cv, c] = C.mk(overlay.width, overlay.height, s.fc); C.cover(c, src, 0, 0, overlay.width, overlay.height); c.drawImage(overlay, 0, 0); return cv; }
    // eslint-disable-next-line no-fallthrough
    default: { [cv, c] = C.mk(W, H, s.fc); const p = Math.round(Math.min(W, H) * .042), b = Math.round(H * .19);
      C.cover(c, src, p, p, W - 2 * p, H - p - b); C.caption(c, s, W / 2, H - b / 2, W - 2 * p - 40, Math.round(b * .48), s.ink); return cv; }
  }
};
C.pageSize = paper => { const p = C.PAPERS[paper] || C.PAPERS['4x6']; return [Math.round(p[1] / 25.4 * 300), Math.round(p[2] / 25.4 * 300)]; };
C.drawPage = function (t, imgs, s, paper = '4x6', marginMm = 0) {
  const [W, H] = C.pageSize(paper), m = Math.round(marginMm / 25.4 * 300); const [cv, c] = C.mk(W, H, '#ffffff'); const iw = W - 2 * m, ih = H - 2 * m;
  if (t === 'single') { let f = imgs[0]; if (f.width > f.height) { const [r, rc] = C.mk(f.height, f.width); rc.translate(f.height, 0); rc.rotate(Math.PI / 2); rc.drawImage(f, 0, 0); f = r; }
    C.cover(c, f, m, m, iw, ih); return cv; }
  c.fillStyle = s.fc; c.fillRect(m, m, iw, ih);
  if (t === 'strip') { const cw = iw / 2;
    for (let k = 0; k < 2; k++) { const x0 = m + k * cw, p = Math.round(cw * .06), b = Math.round(ih * .15), g = Math.round(p * .6), h = (ih - p - b - 2 * g) / 3;
      imgs.forEach((im, i) => C.cover(c, im, x0 + p, m + p + i * (h + g), cw - 2 * p, h)); C.caption(c, s, x0 + cw / 2, m + ih - b / 2, cw - 2 * p, Math.round(cw * .11), s.ink); }
    c.strokeStyle = '#0002'; c.setLineDash([12, 12]); c.beginPath(); c.moveTo(W / 2, 0); c.lineTo(W / 2, H); c.stroke(); return cv; }
  const p = Math.round(iw * .045), g = Math.round(p * .5), b = Math.round(ih * .13);
  if (t === 'double') { const h = (ih - p - b - g) / 2; imgs.forEach((im, i) => C.cover(c, im, m + p, m + p + i * (h + g), iw - 2 * p, h)); }
  else { const w = (iw - 2 * p - g) / 2, h = (ih - p - b - g) / 2; imgs.forEach((im, i) => C.cover(c, im, m + p + (i % 2) * (w + g), m + p + Math.floor(i / 2) * (h + g), w, h)); }
  C.caption(c, s, W / 2, m + ih - b / 2, iw - 2 * p, Math.round(b * .45), s.ink); return cv;
};
// תמונות דוגמה לתצוגה מקדימה
C.samples = Array.from({ length: 4 }, (_, i) => { const [c, x] = C.mk(1600, 1200); const g = x.createLinearGradient(0, 0, 1600, 1200);
  g.addColorStop(0, ['#c98f6b', '#3f6e8c', '#b4664f', '#4f7d5c'][i]); g.addColorStop(1, '#2a2730'); x.fillStyle = g; x.fillRect(0, 0, 1600, 1200);
  x.fillStyle = '#ffe2c4'; x.globalAlpha = .55; x.beginPath(); x.arc(800, 560, 250, 0, 7); x.fill(); x.beginPath(); x.ellipse(800, 1300, 520, 480, 0, 0, 7); x.fill(); x.globalAlpha = 1; return c; });

window.Core = C;
})();
