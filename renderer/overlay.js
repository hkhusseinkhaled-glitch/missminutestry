'use strict';
(() => {
  // ═════════════════════════ constants & setup ═════════════════════════
  const SP = window.SPRITES;
  const STAGE_W = 460, STAGE_H = 400;       // local canvas that follows her around
  const AX = 230, GY = 380;                 // anchor (feet, centre) inside that canvas
  const BASE = 0.5;                         // sprite scale at size 1  → disc ≈ 110 css px
  const GRAVITY = 2400;
  const WALK_SPEED = 78, TROT_SPEED = 185;  // px/s at size 1 (tuned so feet don't "skate")
  const SPRING = 240, DAMP = 13;            // squash & stretch spring
  const TAU = Math.PI * 2;

  const $ = (id) => document.getElementById(id);
  const stage = $('stage');
  const ctx = stage.getContext('2d');
  const el = { buddy: $('buddy'), bubble: $('bubble'), sign: $('sign'), shadow: $('shadow') };
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  stage.width = STAGE_W * dpr; stage.height = STAGE_H * dpr;
  let fxCanvas = null, fxCtx = null;                      // scratch layer for the pixel-dissolve (made on demand)
  function fxLayer() {
    if (!fxCanvas) { fxCanvas = document.createElement('canvas'); fxCanvas.width = stage.width; fxCanvas.height = stage.height; fxCtx = fxCanvas.getContext('2d'); }
    return fxCtx;
  }
  const dropFx = () => { fxCanvas = fxCtx = null; };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const ease = {
    inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    out: (t) => 1 - Math.pow(1 - t, 3),
  };
  const groundY = () => window.innerHeight - 4;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const imgs = {};
  const loads = Object.keys(SP).map((k) => new Promise((res) => {
    const i = new Image();
    i.onerror = res;
    i.onload = () => {
      // Keep the sheet as a bitmap: one decoded copy, and no re-decode if the <img> cache is evicted.
      if (window.createImageBitmap) createImageBitmap(i).then((b) => { imgs[k] = b; res(); }, () => { imgs[k] = i; res(); });
      else { imgs[k] = i; res(); }
    };
    i.src = `../assets/sprites/${k}.png`;
    imgs[k] = i;
  }));

  // ═════════════════════════ her state ═════════════════════════
  const S = {
    mode: 'hidden',      // hidden appearing idle walking waving worry held falling leaving vanishing
    x: 300, airY: 0, vx: 0, vy: 0, dir: 1,
    anim: 'hips', t: 0, speed: 1, loop: true, onDone: null,
    sx: 1, sy: 1, vsx: 0, vsy: 0, ang: 0, angV: 0,
    turn: null, target: null, urgent: false, onArrive: null, walkT: 0,
    idleUntil: 0, afterLand: null, afterAppear: null, pendingDismiss: false,
    fx: null, size: 1, focusing: false, quiet: false,
  };
  let st = null;                       // app state from main
  const focusInfo = { active: false, left: 0, total: 1 };
  let ready = false;
  let signHTML = '';
  const cool = {};                     // per-topic chatter cooldowns

  const pixelOn = () => !!(st && st.settings.pixelStyle);

  // ═════════════════════════ sound (tiny synth, no assets) ═════════════════════════
  let actx = null;
  function audio() {
    if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { /* no audio */ } }
    return actx;
  }
  function blip(f0, f1, dur, type = 'sine', vol = 0.1, delay = 0) {
    const a = audio(); if (!a) return;
    const t = a.currentTime + delay;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(a.destination);
    o.start(t); o.stop(t + dur + 0.03);
  }
  function sfx(kind) {
    if (!(st && st.settings.sound)) return;
    switch (kind) {
      case 'pop':   blip(260, 900, 0.14, 'sine', 0.14); blip(900, 1300, 0.08, 'triangle', 0.06, 0.1); break;
      case 'poof':  blip(900, 180, 0.24, 'sine', 0.12); break;
      case 'tick':  blip(1700, 1500, 0.03, 'square', 0.035); break;
      case 'tock':  blip(1100, 900, 0.05, 'square', 0.035); break;
      case 'ding':  blip(880, 880, 0.5, 'sine', 0.1); blip(1320, 1320, 0.6, 'sine', 0.08, 0.12); break;
      case 'alarm': for (let i = 0; i < 3; i++) blip(720, 520, 0.12, 'square', 0.05, i * 0.17); break;
      default: break;
    }
  }

  // ═════════════════════════ her voice ═════════════════════════
  // Short catchphrases from Loki (TVA / Citadel) are marked "series"; the rest are in her voice.
  const LINES = {
    greet:   ['Hey y\'all!', 'Hey y\'all!', 'Hey there!', 'Hey y\'all! I\'m Miss Minutes!', 'Right on time!', 'Tick-tock, here I am!'],
    bye:     ['For all time. Always.', 'For all time. Always.', 'Time flies! See you soon!', 'Back to the Time-Door!', 'Toodle-oo!'],
    click:   ['Hey there!', 'Hey y\'all!', 'Tick-tock!', 'Every minute counts!', 'Ooh, hello!', 'Keep that timeline tidy!', 'Yes? I am all ears. And a clock face!', 'What took you so long?', 'For all time. Always.'],
    annoyed: ['Now, don\'t play coy with me, mister.', 'Hey! I\'m on the clock here!', 'Easy on the poking!', 'My hands are ticking, not tickling!'],
    chat:    ['Hey, boss. Fancy a game of chess?', 'Welcome to the Time Variance Authority!', 'Don\'t let the minutes slip away!', 'Sip some water. Time waits for no one.', 'How is your timeline looking?', 'Tick... tock... tick...', 'Sit up straight! Minutes love good posture.', 'Keep your timeline on its path!', 'For all time. Always.'],
    landed:  ['Whoa! Stuck the landing!', 'Wheee! Again?', 'My gears are all in a spin!', 'Hey y\'all, I\'m okay!'],
    cancel:  ['Good luck with that.', 'Oh dear, we ran out of focus.', 'Timeline interrupted!', 'That was a short one!'],
    distract:['That\'s off the timeline! Back to work!', 'Hey, this is a mistake. You shouldn\'t be here!', 'Eyes on the clock, friend!', 'Psst, you are in focus mode!'],
    todo:    ['One task pruned!', 'Look at you go!', 'Tidy timeline!', 'Oh, sure you do!'],
    focusGo: ['So let\'s not waste another minute.', 'Settle in, sharpen your pencils!'],
    breakMsg:['Break time! Stretch, sip some water, rest those eyes.', 'Hey y\'all, you\'ve been at it a while. Stand up and stretch!', 'Look away from the screen for a bit. I will keep time.'],
    code:    ['Code time! I will keep the clock ticking.', 'Ooh, programming? Lovely.', 'Happy codin\'!'],
    write:   ['Words, words, words! I love a good draft.', 'Happy readin\', happy writin\'!'],
    music:   ['Ooh, music! Keep it timeline-friendly.', 'Hey y\'all, is that a good tune?'],
  };
  const timeGreeting = () => {
    const h = new Date().getHours();
    return h < 5 ? 'Burning the midnight oil?' : h < 12 ? 'Good morning!' : h < 18 ? 'Good afternoon!' : 'Good evening!';
  };

  // ═════════════════════════ animation helpers ═════════════════════════
  function play(name, o = {}) {
    S.anim = name; S.t = 0;
    S.loop = o.loop !== false; S.speed = o.speed || 1; S.onDone = o.onDone || null;
  }
  function frameIdx() {
    const m = SP[S.anim];
    const raw = Math.floor((S.t * S.speed) / m.dur);
    return S.loop ? raw % m.n : Math.min(raw, m.n - 1);
  }
  const kick = (sx, sy) => { S.sx = sx; S.sy = sy; S.vsx = 0; S.vsy = 0; };

  // ═════════════════════════ behaviour ═════════════════════════
  const now = () => performance.now();
  const STABLE = ['idle', 'walking', 'waving'];

  function goIdle(min = 2500, max = 7000) {
    if (S.pendingDismiss) { S.pendingDismiss = false; dismiss(); return; }
    S.mode = 'idle'; play('hips'); S.idleUntil = now() + rand(min, max);
    S.target = null; S.onArrive = null;
  }
  function startTurn(to) { if (S.dir !== to) S.turn = { t: 0, dur: 0.2, to }; }
  function goWalk(tx, urgent = false, onArrive = null) {
    S.mode = 'walking';
    S.target = clamp(tx, 60, window.innerWidth - 60);
    S.urgent = urgent; S.onArrive = onArrive; S.walkT = 0;
    startTurn(S.target > S.x ? 1 : -1);
    play('walk', { speed: urgent ? 1.7 : 1 });
    kick(1.07, 0.93);                                    // little anticipation squash
  }
  function randomWalk() {
    const d = rand(130, 430) * (Math.random() < 0.5 ? -1 : 1);
    let tx = S.x + d;
    if (tx < 70 || tx > window.innerWidth - 70) tx = S.x - d;
    goWalk(tx);
  }
  function goWave(onDone) {
    S.mode = 'waving';
    play('wave', { loop: false, onDone: onDone || (() => goIdle(1500, 4000)) });
  }
  function goWorry(ms) {
    S.mode = 'worry'; play('worry'); S.idleUntil = now() + ms;
  }
  function nextAction() {
    const r = Math.random();
    if (S.quiet) return goIdle(6000, 14000);
    if (S.focusing) return goIdle(5000, 12000);     // holds her post while you focus
    if (r < 0.55) return randomWalk();
    if (r < 0.75) return goWave();
    return goIdle(2000, 6000);
  }
  const withStable = (fn, tries = 8) => {
    if (S.mode === 'hidden') return;
    if (STABLE.includes(S.mode) || S.mode === 'worry') fn();
    else if (tries > 0) setTimeout(() => withStable(fn, tries - 1), 1200);
  };

  // ── entrances & exits (the show's "bloop in / iris out") ──
  function appear(x, afterFn) {
    if (S.mode !== 'hidden') return;
    hideBubble();
    S.x = x != null ? x : rand(140, window.innerWidth - 140);
    S.dir = S.x < window.innerWidth / 2 ? 1 : -1;
    S.airY = 0; S.vy = 0; S.vx = 0; S.sx = S.sy = 1; S.ang = 0; S.angV = 0;
    S.mode = 'appearing';
    S.afterAppear = afterFn || null;
    S.fx = { kind: pixelOn() ? 'dissolve' : 'iris', dir: 'in', t: 0, dur: pixelOn() ? 0.9 : 1.0, popped: false };
    play('hips');
    el.buddy.style.display = 'block'; el.shadow.style.display = 'block';
    sfx('pop'); burst();
    window.mm.visible(true);
    wake();
  }
  function finishAppear() {
    S.fx = null; dropFx();
    kick(1.1, 0.9);
    const after = S.afterAppear; S.afterAppear = null;
    goWave(() => goIdle(1500, 4000));
    if (after) after(); else say(Math.random() < 0.7 ? pick(LINES.greet) : `Hey y'all! ${timeGreeting()} Let's make every minute count!`);
  }
  function dismiss() {
    if (S.mode === 'hidden' || S.mode === 'leaving' || S.mode === 'vanishing' || S.mode === 'appearing') return;
    if (S.airY > 1 || S.mode === 'held' || S.mode === 'falling') { S.pendingDismiss = true; return; }
    S.mode = 'leaving'; hideBubble();
    play('wave', { loop: false, onDone: startVanish });
    say(pick(LINES.bye), 2200);
  }
  function startVanish() {
    S.mode = 'vanishing';
    S.fx = { kind: pixelOn() ? 'dissolve' : 'iris', dir: 'out', t: 0, dur: pixelOn() ? 0.9 : 0.95 };
    sfx('poof'); burst();
  }
  function finishVanish() {
    S.mode = 'hidden'; S.fx = null; parts.length = 0; dropFx();
    el.buddy.style.display = 'none'; el.shadow.style.display = 'none';
    hideBubble(); setIgnore(true);
    window.mm.visible(false);
  }

  // ═════════════════════════ speech bubble & sign ═════════════════════════
  let bubbleTimer = null;
  function say(text, ms) {
    if (!text || S.mode === 'hidden') return;
    el.bubble.textContent = text;
    el.bubble.hidden = false;
    el.bubble.classList.remove('pop');
    UI.bw = el.bubble.offsetWidth; UI.bDx = UI.tail = NaN;          // measured once per message (also restarts the pop)
    el.bubble.classList.add('pop');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(hideBubble, ms || Math.max(3400, text.length * 75));
    layoutUI();
  }
  function hideBubble() { clearTimeout(bubbleTimer); el.bubble.hidden = true; }

  const mmss = (ms) => {
    const s = Math.ceil(ms / 1000);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  function renderSign() {
    let html = '';
    if (focusInfo.active) {
      const pct = clamp(100 - (focusInfo.left / focusInfo.total) * 100, 0, 100);
      html = `<div class="hd">FOCUS</div><div class="big">${mmss(focusInfo.left)}</div><div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>`;
    } else if (st && st.settings.todoSign) {
      const open = st.todos.filter((t) => !t.done);
      if (open.length) {
        html = `<div class="hd">TO-DO · ${open.length}</div>` +
          open.slice(0, 3).map((t) => `<div class="it">▸ ${esc(t.text.length > 24 ? t.text.slice(0, 23) + '…' : t.text)}</div>`).join('') +
          (open.length > 3 ? `<div class="more">+${open.length - 3} more</div>` : '');
      }
    }
    if (html !== signHTML) { signHTML = html; el.sign.innerHTML = html; UI.sw = 0; UI.sDx = NaN; }
  }

  // Layout is measured once per message / sign change; per frame we only move them with the
  // compositor-only `translate` property (no layout, no style writes when nothing moved).
  const UI = { bw: 0, sw: 0, bDx: NaN, sDx: NaN, tail: NaN, bBottom: NaN, sBottom: NaN };
  const SIGN_MODES = ['idle', 'walking', 'waving', 'worry'];
  const leftFor = (width) => clamp(S.x - width / 2, 8, window.innerWidth - width - 8);
  function layoutUI() {
    const bubbleUp = !el.bubble.hidden;
    const signOk = !!signHTML && !bubbleUp && SIGN_MODES.includes(S.mode);
    if (el.sign.hidden === signOk) { el.sign.hidden = !signOk; UI.sw = 0; UI.sDx = NaN; }
    if (!signOk && !bubbleUp) return;
    const base = (STAGE_H - GY) + 166 * S.size;      // just above her head, measured from container bottom
    if (signOk) {
      if (!UI.sw) UI.sw = el.sign.offsetWidth;
      const dx = leftFor(UI.sw) - (S.x - AX);
      if (dx !== UI.sDx) { UI.sDx = dx; el.sign.style.translate = `${dx}px 0`; }
      if (base !== UI.sBottom) { UI.sBottom = base; el.sign.style.bottom = `${base}px`; }
    }
    if (bubbleUp) {
      if (!UI.bw) UI.bw = el.bubble.offsetWidth;
      const left = leftFor(UI.bw);
      const dx = left - (S.x - AX);
      if (dx !== UI.bDx) { UI.bDx = dx; el.bubble.style.translate = `${dx}px 0`; }
      const tail = clamp(S.x - left, 24, UI.bw - 24);
      if (tail !== UI.tail) { UI.tail = tail; el.bubble.style.setProperty('--tail', `${tail}px`); }
      if (base !== UI.bBottom) { UI.bBottom = base; el.bubble.style.bottom = `${base}px`; }
    }
  }

  // ═════════════════════════ particles (tick burst + stars) ═════════════════════════
  const parts = [];
  function burst() {
    const cx = AX, cy = GY - 85 * S.size;
    for (let i = 0; i < 12; i++) parts.push({ k: 'tick', a: (i * TAU) / 12, t: 0, max: 0.65, cx, cy });
    for (let i = 0; i < 8; i++) {
      parts.push({ k: 'star', x: cx + rand(-125, 125) * S.size, y: cy + rand(-100, 80) * S.size, r: rand(5, 10), t: -rand(0, 0.3), max: rand(0.6, 1.0) });
    }
  }
  function drawParts(c) {
    const px = pixelOn();
    for (const p of parts) {
      if (p.t < 0) continue;
      const u = clamp(p.t / p.max, 0, 1);
      c.save();
      c.globalAlpha = 1 - u * u;
      if (p.k === 'tick') {
        const r0 = (58 + 34 * ease.out(u)) * S.size, len = 15 * S.size * (1 - u * 0.6);
        const x0 = p.cx + Math.cos(p.a) * r0, y0 = p.cy + Math.sin(p.a) * r0;
        const x1 = p.cx + Math.cos(p.a) * (r0 + len), y1 = p.cy + Math.sin(p.a) * (r0 + len);
        c.lineCap = 'round';
        c.strokeStyle = '#1b0f08'; c.lineWidth = 5.5; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
        c.strokeStyle = '#ff7a1c'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
      } else {
        const s = p.r * Math.sin(Math.PI * u) * S.size * 1.25;
        c.fillStyle = '#fff4d6'; c.strokeStyle = '#ff7a1c'; c.lineWidth = 1.5;
        if (px) { c.fillRect(p.x - s / 2, p.y - s / 2, s, s); c.strokeRect(p.x - s / 2, p.y - s / 2, s, s); }
        else {
          c.beginPath();
          c.moveTo(p.x, p.y - s); c.quadraticCurveTo(p.x, p.y, p.x + s, p.y);
          c.quadraticCurveTo(p.x, p.y, p.x, p.y + s); c.quadraticCurveTo(p.x, p.y, p.x - s, p.y);
          c.quadraticCurveTo(p.x, p.y, p.x, p.y - s); c.closePath(); c.fill(); c.stroke();
        }
      }
      c.restore();
    }
  }

  // ═════════════════════════ drawing ═════════════════════════
  function drawFrame(c) {
    const m = SP[S.anim], img = imgs[S.anim], sc = BASE * S.size, idx = frameIdx();
    if (pixelOn()) {
      const ps = 3.4 * S.size;
      const pc = window.MMPixel.frame(img, m, idx, sc, ps);
      c.imageSmoothingEnabled = false;
      c.drawImage(pc, -m.anchorX * sc, -m.h * sc, pc.width * ps, pc.height * ps);
      c.imageSmoothingEnabled = true;
    } else {
      c.drawImage(img, idx * m.w, 0, m.w, m.h, -m.anchorX * sc, -m.h * sc, m.w * sc, m.h * sc);
    }
  }
  function drawChar(c) {
    const m = SP[S.anim], sc = BASE * S.size;
    c.save();
    c.translate(AX, GY);
    if (S.ang) {                                         // dangle from the top of her head when picked up
      const pv = (m.h - m.discTop - 10) * sc;
      c.translate(0, -pv); c.rotate(S.ang); c.translate(0, pv);
    }
    const tx = S.turn ? Math.max(0.06, Math.abs(1 - 2 * clamp(S.turn.t / S.turn.dur, 0, 1))) : 1;
    c.scale(S.dir * tx * S.sx, S.sy);
    drawFrame(c);
    c.restore();
  }

  function renderIris(reveal) {
    const cx = AX, cy = GY - 80 * S.size, R = 165 * S.size;
    const r = R * ease.inOut(reveal);
    if (r > 0.5) {
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.clip(); drawChar(ctx); ctx.restore();
    }
    if (reveal > 0.01 && reveal < 0.985) {               // the cartoon iris ring
      ctx.lineWidth = 8; ctx.strokeStyle = '#1b0f08'; ctx.beginPath(); ctx.arc(cx, cy, r + 4, 0, TAU); ctx.stroke();
      ctx.lineWidth = 4; ctx.strokeStyle = '#ff7a1c'; ctx.beginPath(); ctx.arc(cx, cy, r + 4, 0, TAU); ctx.stroke();
    }
  }

  const CELL = 10, COLS = Math.ceil(STAGE_W / CELL), ROWS = Math.ceil(STAGE_H / CELL);
  const THR = Float32Array.from({ length: COLS * ROWS }, Math.random);
  function renderDissolve(reveal) {                       // Chronomonitor-style block dissolve
    const fx = fxLayer();
    fx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fx.clearRect(0, 0, STAGE_W, STAGE_H);
    drawChar(fx);
    const r0 = Math.floor((GY - 200 * S.size) / CELL);
    fx.globalCompositeOperation = 'destination-out'; fx.fillStyle = '#000';
    for (let r = Math.max(0, r0); r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (THR[r * COLS + c] > reveal) fx.fillRect(c * CELL, r * CELL, CELL, CELL);
    }
    fx.globalCompositeOperation = 'source-atop'; fx.fillStyle = '#ff7a1c';
    for (let r = Math.max(0, r0); r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const t = THR[r * COLS + c];
      if (t <= reveal && t > reveal - 0.14) fx.fillRect(c * CELL, r * CELL, CELL, CELL);
    }
    fx.globalCompositeOperation = 'source-over';
    ctx.drawImage(fxCanvas, 0, 0, STAGE_W, STAGE_H);
  }

  // Only repaint when the picture actually changed. Moving her around is a CSS transform on the
  // container, so walking / idling repaints at the sprite's own ~14 fps instead of every display frame.
  const L = { anim: '', idx: -1, dir: 0, sx: 0, sy: 0, ang: 0, busy: false, stale: true, blank: false };
  function render() {
    if (S.mode === 'hidden') {
      if (!L.blank) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, STAGE_W, STAGE_H); L.blank = true; L.stale = true; }
      return;
    }
    const idx = frameIdx();
    const busy = !!(S.fx || S.turn || parts.length);
    if (!busy && !L.busy && !L.stale && !L.blank && idx === L.idx && S.anim === L.anim && S.dir === L.dir &&
        Math.abs(S.sx - L.sx) < 1e-3 && Math.abs(S.sy - L.sy) < 1e-3 && Math.abs(S.ang - L.ang) < 1e-3) return;
    L.idx = idx; L.anim = S.anim; L.dir = S.dir; L.sx = S.sx; L.sy = S.sy; L.ang = S.ang;
    L.busy = busy; L.stale = false; L.blank = false;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);
    const f = S.fx;
    if (f) {
      const p = clamp(f.t / f.dur, 0, 1);
      const reveal = f.dir === 'in' ? p : 1 - p;
      if (f.kind === 'iris') renderIris(reveal); else renderDissolve(reveal);
    } else drawChar(ctx);
    drawParts(ctx);
  }

  // ═════════════════════════ update loop ═════════════════════════
  function update(dt) {
    S.t += dt * 1000;
    if (!S.loop && S.onDone) {
      const m = SP[S.anim];
      if (Math.floor((S.t * S.speed) / m.dur) >= m.n) { const cb = S.onDone; S.onDone = null; cb(); }
    }
    // squash & stretch spring
    S.vsx += ((1 - S.sx) * SPRING - S.vsx * DAMP) * dt; S.sx += S.vsx * dt;
    S.vsy += ((1 - S.sy) * SPRING - S.vsy * DAMP) * dt; S.sy += S.vsy * dt;
    if (Math.abs(S.sx - 1) < 0.002 && Math.abs(S.vsx) < 0.05) { S.sx = 1; S.vsx = 0; }
    if (Math.abs(S.sy - 1) < 0.002 && Math.abs(S.vsy) < 0.05) { S.sy = 1; S.vsy = 0; }
    // pendulum (only matters when picked up)
    const tgt = drag && drag.moved ? clamp(-drag.vx * 0.0007, -0.45, 0.45) : 0;
    S.angV += ((tgt - S.ang) * 80 - S.angV * 6) * dt; S.ang += S.angV * dt;
    if (!tgt && Math.abs(S.ang) < 0.001 && Math.abs(S.angV) < 0.02) { S.ang = 0; S.angV = 0; }
    if (S.turn) {
      S.turn.t += dt;
      if (S.turn.t >= S.turn.dur * 0.5 && S.dir !== S.turn.to) S.dir = S.turn.to;
      if (S.turn.t >= S.turn.dur) S.turn = null;
    }
    for (let i = parts.length - 1; i >= 0; i--) { parts[i].t += dt; if (parts[i].t >= parts[i].max) parts.splice(i, 1); }

    switch (S.mode) {
      case 'appearing': {
        S.fx.t += dt;
        if (!S.fx.popped && S.fx.t > 0.38) { S.fx.popped = true; kick(0.8, 1.28); }
        if (S.fx.t >= S.fx.dur) finishAppear();
        break;
      }
      case 'vanishing': {
        S.fx.t += dt;
        if (S.fx.t >= S.fx.dur) finishVanish();
        break;
      }
      case 'idle':
        if (now() > S.idleUntil) nextAction();
        break;
      case 'worry':
        if (now() > S.idleUntil) goIdle(1500, 3500);
        break;
      case 'walking': {
        S.walkT += dt;
        if (S.turn) break;
        const dist = S.target - S.x, dirT = Math.sign(dist);
        if (dirT !== S.dir && Math.abs(dist) > 4) { startTurn(dirT); break; }
        const base = (S.urgent ? TROT_SPEED : WALK_SPEED) * S.size;
        const f = Math.min(1, S.walkT / 0.35, Math.abs(dist) / (60 * S.size) + 0.2);   // ease in / out
        const step = base * f * dt;
        if (Math.abs(dist) <= step + 1) {
          S.x = S.target; kick(1.06, 0.94);
          const cb = S.onArrive; S.onArrive = null;
          if (cb) cb(); else goIdle();
        } else S.x += dirT * step;
        break;
      }
      case 'falling': {
        S.vy -= GRAVITY * dt; S.airY += S.vy * dt;
        S.x = clamp(S.x + S.vx * dt, 40, window.innerWidth - 40);
        S.vx *= Math.pow(0.2, dt);
        if (S.airY <= 0 && S.vy < 0) {
          const imp = -S.vy; S.airY = 0;
          if (S.mode === 'falling' && imp > 500) { S.vy = imp * 0.3; kick(1.28, 0.72); sfx('tock'); }
          else {
            kick(1.2 + Math.min(0.15, imp / 6000), 0.8); sfx('tock'); S.vy = 0;
            const cb = S.afterLand; S.afterLand = null;
            if (cb) cb(); else goIdle();
          }
        }
        break;
      }
      default: break;
    }
  }

  const T = { x: NaN, y: NaN, vis: NaN, shX: NaN, shY: NaN, shK: NaN };
  function applyTransforms() {
    const gy = groundY();
    const x = S.x - AX, y = gy - GY - S.airY;
    if (x !== T.x || y !== T.y) { T.x = x; T.y = y; el.buddy.style.transform = `translate3d(${x}px, ${y}px, 0)`; }
    const vis = S.fx ? clamp(S.fx.dir === 'in' ? S.fx.t / S.fx.dur : 1 - S.fx.t / S.fx.dur, 0, 1) : 1;
    if (vis !== T.vis) { T.vis = vis; el.shadow.style.opacity = String(vis); }
    const k = clamp(1 - S.airY / 260, 0.35, 1) * S.size, shX = S.x - 45, shY = gy - 11;
    if (shX !== T.shX || shY !== T.shY || k !== T.shK) {
      T.shX = shX; T.shY = shY; T.shK = k;
      el.shadow.style.transform = `translate3d(${shX}px, ${shY}px, 0) scale(${k})`;
    }
  }

  // ── main loop ──
  // 60 fps only while something is actually moving (walking, falling, dragging, entrances, springs, particles).
  // Standing, waving and worrying only need the sprite's own ~14 fps, so they tick every ~33 ms.
  // Fully hidden or paused (screen locked / asleep) → no timers at all.
  const FAST_MODES = ['appearing', 'vanishing', 'walking', 'falling', 'held'];
  const IDLE_TICK = 33;
  let last = performance.now();
  let rafId = 0, timerId = 0, inFrame = false, paused = false;
  const needsFast = () =>
    FAST_MODES.includes(S.mode) || !!S.turn || parts.length > 0 || S.sx !== 1 || S.sy !== 1 || S.ang !== 0 || S.angV !== 0;

  function frame(t) {
    rafId = 0;
    if (paused || S.mode === 'hidden') return;
    inFrame = true;
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    update(dt); render(); applyTransforms(); layoutUI();
    inFrame = false;
    if (paused || S.mode === 'hidden') return;
    if (needsFast()) rafId = requestAnimationFrame(frame);
    else timerId = setTimeout(() => { timerId = 0; frame(performance.now()); }, IDLE_TICK);
  }
  function wake() {                                     // (re)start the loop now; safe to call any time
    if (paused || inFrame || S.mode === 'hidden' || rafId) return;
    if (timerId) { clearTimeout(timerId); timerId = 0; } else last = performance.now();
    rafId = requestAnimationFrame(frame);
  }
  function setPaused(v) {
    paused = v;
    if (v) { cancelAnimationFrame(rafId); clearTimeout(timerId); rafId = timerId = 0; } else wake();
  }

  // ═════════════════════════ pointer interaction ═════════════════════════
  let ignoring = true;
  function setIgnore(v) { if (v !== ignoring) { ignoring = v; window.mm.setIgnoreMouse(v); } }
  function hitBuddy(px, py) {
    if (!ready || S.mode === 'hidden' || S.mode === 'vanishing' || S.mode === 'appearing') return false;
    const m = SP[S.anim], sc = BASE * S.size;
    const gy = groundY() - S.airY;
    const cy = gy - (m.h - m.discTop - m.discH / 2) * sc * S.sy;
    const rr = (m.discH / 2) * sc * 1.05;
    if (Math.hypot(px - S.x, py - cy) <= rr) return true;
    return Math.abs(px - S.x) < m.discH * sc * 0.16 && py > cy && py < gy;
  }

  let drag = null;
  let clicks = [];
  function beginHeld() {
    S.mode = 'held'; S.afterLand = null; S.vy = 0; S.vx = 0; S.onArrive = null;
    play('worry'); hideBubble(); kick(0.92, 1.1);
    wake();
  }
  function onDragMove(e) {
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) > 5) { drag.moved = true; beginHeld(); }
    if (!drag.moved) return;
    const t = now(), dt = Math.max(1, t - drag.lastT) / 1000;
    drag.vx = drag.vx * 0.6 + ((e.clientX - drag.lastX) / dt) * 0.4;
    drag.vy = drag.vy * 0.6 + ((e.clientY - drag.lastY) / dt) * 0.4;
    drag.lastX = e.clientX; drag.lastY = e.clientY; drag.lastT = t;
    const m = SP.worry, hang = (m.h - m.discTop - 12) * BASE * S.size;
    S.x = clamp(e.clientX, 40, window.innerWidth - 40);
    S.airY = Math.max(0, groundY() - e.clientY - hang);
  }
  function endDrag() {
    if (!drag) return;
    const d = drag; drag = null;
    if (!d.moved) { handleClick(); return; }
    S.mode = 'falling'; play('worry');
    S.vx = clamp(d.vx * 0.4, -700, 700);
    S.vy = clamp(-d.vy * 0.4, -500, 700);
    S.afterLand = () => { say(pick(LINES.landed)); goIdle(2500, 5000); };
    wake();
  }
  function handleClick() {
    const t = now();
    clicks = clicks.filter((c) => t - c < 2500); clicks.push(t);
    if (clicks.length >= 5) { clicks = []; goWorry(2200); sfx('alarm'); say(pick(LINES.annoyed)); return; }
    if (STABLE.includes(S.mode) || S.mode === 'worry') { goWave(); say(pick(LINES.click)); sfx('pop'); }
  }

  window.addEventListener('mousemove', (e) => {
    if (drag) { onDragMove(e); return; }
    const overUI = !!(e.target.closest && e.target.closest('#bubble,#sign'));
    setIgnore(!(overUI || hitBuddy(e.clientX, e.clientY)));
  });
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest && e.target.closest('#bubble')) { hideBubble(); return; }
    if (e.target.closest && e.target.closest('#sign')) { window.mm.action('openPanel', focusInfo.active ? 'focus' : 'todo'); return; }
    if (hitBuddy(e.clientX, e.clientY)) {
      drag = { sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, lastT: now(), vx: 0, vy: 0, moved: false };
    }
  });
  window.addEventListener('mouseup', endDrag);
  window.addEventListener('contextmenu', (e) => { e.preventDefault(); if (hitBuddy(e.clientX, e.clientY)) window.mm.contextMenu(); });
  window.addEventListener('dblclick', (e) => { if (hitBuddy(e.clientX, e.clientY)) window.mm.action('openPanel'); });

  // ═════════════════════════ reactions to the outside world ═════════════════════════
  const cooled = (key, ms) => { const t = Date.now(); if (t - (cool[key] || 0) < ms) return false; cool[key] = t; return true; };
  const chatty = () => !!(st && st.settings.chatty) && !S.quiet;

  function sayHi() {
    withStable(() => { goWave(); say(pick(LINES.greet)); sfx('pop'); });
  }

  function onApp(ev) {
    const wasQuiet = S.quiet;
    S.quiet = ev.category === 'meeting';
    if (S.quiet) { if (!wasQuiet && S.mode !== 'hidden') withStable(() => say('Shh... meeting time. I will keep quiet.', 3000)); return; }
    if (S.mode === 'hidden') return;
    if (ev.category === 'distract' && S.focusing) {
      if (cooled('distract', 45000)) withStable(() => { goWorry(2600); sfx('alarm'); say(pick(LINES.distract)); });
      return;
    }
    if (!chatty() || S.focusing) return;
    if (['code', 'write', 'music'].includes(ev.category) && cooled(ev.category, 15 * 60000)) {
      withStable(() => say(pick(LINES[ev.category])));
    }
  }

  function badgeTalk(list, delay = 0) {
    (list || []).forEach((b, i) => setTimeout(() => { if (S.mode !== 'hidden') { sfx('ding'); say(`New badge: ${b.name}!`, 4000); burst(); } }, delay + i * 4500));
  }

  function onEvent(ev) {
    switch (ev.type) {
      case 'focus-start':
        S.focusing = true; focusInfo.active = true; focusInfo.total = ev.minutes * 60000; focusInfo.left = focusInfo.total; renderSign();
        if (S.mode === 'hidden') break;
        withStable(() => { goWave(); say(Math.random() < 0.5 ? `Focus time! ${ev.minutes} minutes on the clock.` : `${pick(LINES.focusGo)} ${ev.minutes} minutes.`, 4200); sfx('tick'); });
        break;
      case 'focus-done': {
        S.focusing = false; focusInfo.active = false; renderSign();
        const celebrate = () => {
          sfx('ding'); burst();
          const extra = ev.levelUp ? ` Level ${ev.levelUp}!` : '';
          say(`Ding! ${ev.minutes} minutes done. +${ev.gain} aura!${extra}`, 5200);
          goWave();
        };
        if (S.mode === 'hidden') appear(null, celebrate); else withStable(celebrate);
        badgeTalk(ev.newBadges, 5600);
        break;
      }
      case 'focus-cancel':
        S.focusing = false; focusInfo.active = false; renderSign();
        withStable(() => { goWorry(2200); say(pick(LINES.cancel)); });
        break;
      case 'break': {
        const act = () => {
          const target = window.innerWidth / 2 + rand(-140, 140);
          goWalk(target, true, () => { goWave(); sfx('ding'); say(pick(LINES.breakMsg), 12000); });
        };
        if (S.mode === 'hidden') appear(null, () => { sfx('ding'); say(pick(LINES.breakMsg), 12000); }); else withStable(act);
        break;
      }
      case 'todo-done':
        if (S.mode !== 'hidden' && cooled('todo', 4000)) withStable(() => { goWave(); say(pick(LINES.todo), 2600); });
        break;
      case 'badges': badgeTalk(ev.newBadges, 0); break;
      case 'app': onApp(ev); break;
      case 'app-error':
        withStable(() => say('I could not peek at your apps, so I will stop trying. You can turn app awareness back on in Settings.', 9000));
        break;
      default: break;
    }
  }

  // ── battery (Chromium exposes it; desktops simply report "charging") ──
  function watchBattery() {
    if (!navigator.getBattery) return;
    navigator.getBattery().then((b) => {
      let warned = { low: false, crit: false };
      const check = () => {
        const pct = Math.round(b.level * 100);
        if (b.charging) { warned = { low: false, crit: false }; return; }
        if (pct <= 10 && !warned.crit) {
          warned.crit = true; warned.low = true;
          const go = () => { goWorry(7000); sfx('alarm'); say(`Uh-oh! Only ${pct}% power left. Find a charger, quick!`, 8000); };
          if (S.mode === 'hidden') appear(null, go); else withStable(go);
        } else if (pct <= 20 && !warned.low) {
          warned.low = true;
          const go = () => { goWorry(5000); say(`Power is running low (${pct}%). Time for a charger!`, 6000); };
          if (S.mode === 'hidden') appear(null, go); else withStable(go);
        }
      };
      b.addEventListener('levelchange', check);
      b.addEventListener('chargingchange', () => {
        if (b.charging) { sfx('ding'); if (S.mode !== 'hidden') withStable(() => say('Ahh, juiced up again!', 3000)); }
        check();
      });
      check();
    }).catch(() => {});
  }

  // idle chatter every few minutes
  setInterval(() => {
    if (S.mode === 'idle' && chatty() && !S.focusing && cooled('chat', 4 * 60000) && Math.random() < 0.6) say(pick(LINES.chat));
  }, 60000);

  // ═════════════════════════ app state ═════════════════════════
  function applyState(s) {
    const prevPixel = pixelOn();
    st = s;
    S.size = clamp(Number(s.settings.size) || 1, 0.7, 1.4);
    if (s.focus && s.focus.active) {
      S.focusing = true; focusInfo.active = true; focusInfo.total = s.focus.total * 60000;
      focusInfo.left = Math.max(0, s.focus.end - Date.now());
    } else { S.focusing = false; focusInfo.active = false; }
    if (prevPixel !== pixelOn()) parts.length = 0;
    stage.classList.toggle('pixel', pixelOn());
    L.stale = true; UI.sBottom = UI.bBottom = NaN;      // size / style may have changed
    renderSign();
    wake();
  }

  // ═════════════════════════ boot ═════════════════════════
  Promise.all(loads).then(async () => {
    applyState(await window.mm.getState());
    ready = true;
    window.mm.on('state:update', applyState);
    window.mm.on('focus:tick', (p) => { focusInfo.active = true; focusInfo.left = p.left; focusInfo.total = p.total; S.focusing = true; renderSign(); });
    window.mm.on('buddy:event', onEvent);
    window.mm.on('buddy:cmd', (c) => {
      if (c.cmd === 'summon') { if (S.mode === 'hidden') appear(); else sayHi(); }
      else if (c.cmd === 'dismiss') dismiss();
      else if (c.cmd === 'hi') { if (S.mode === 'hidden') appear(); else sayHi(); }
      else if (c.cmd === 'pause') setPaused(true);
      else if (c.cmd === 'resume') setPaused(false);
    });
    watchBattery();
    if (st.settings.autoAppear) setTimeout(() => appear(), 700);
    wake();
  });
})();
