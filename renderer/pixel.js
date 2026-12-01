'use strict';
// Turns a sprite frame into low-res "Chronomonitor" pixel art: a 4-colour palette
// (ink / TVA orange / deep orange / cream). Frames are built once and cached per
// sheet, so drawing a frame later costs nothing (no string keys, no allocations).
window.MMPixel = (() => {
  const PAL = [[10, 6, 4], [255, 122, 28], [176, 74, 14], [250, 228, 184]];
  const stores = new WeakMap();                 // sheet -> { s, p, frames[] }

  function frame(img, m, idx, scale, ps) {
    let st = stores.get(img);
    if (!st) { st = { s: 0, p: 0, frames: [] }; stores.set(img, st); }
    if (st.s !== scale || st.p !== ps) { st.s = scale; st.p = ps; st.frames = []; }   // size changed: drop old frames
    let c = st.frames[idx];
    if (c) return c;

    const w = Math.max(1, Math.round((m.w * scale) / ps));
    const h = Math.max(1, Math.round((m.h * scale) / ps));
    c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, idx * m.w, 0, m.w, m.h, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h);
    const p = d.data;
    for (let i = 0; i < p.length; i += 4) {
      if (p[i + 3] < 120) { p[i + 3] = 0; continue; }
      let best = 0, bd = Infinity;
      for (let k = 0; k < 4; k++) {
        const dr = p[i] - PAL[k][0], dg = p[i + 1] - PAL[k][1], db = p[i + 2] - PAL[k][2];
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bd) { bd = dist; best = k; }
      }
      p[i] = PAL[best][0]; p[i + 1] = PAL[best][1]; p[i + 2] = PAL[best][2]; p[i + 3] = 255;
    }
    x.putImageData(d, 0, 0);
    st.frames[idx] = c;
    return c;
  }
  return { frame };
})();
