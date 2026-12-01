'use strict';
(() => {
  const SP = window.SPRITES;
  const $ = (s) => document.querySelector(s);
  const view = $('#view');
  const TABS = ['mm', 'focus', 'todo', 'timeline', 'settings'];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');

  let st = null;
  let tab = 'mm';
  let focusLeft = 0;
  let pickMinutes = 25;
  let mascotTimer = 0;
  let loomTimer = 0, loomScroll = 0;      // temporal loom animation + remembered horizontal scroll
  let mascotImg = null;                        // decoded once, reused on every re-render
  let readySent = false;

  // ───────── helpers ─────────
  const act = (name, payload) => window.mm.action(name, payload);
  const mmss = (ms) => { const s = Math.ceil(ms / 1000); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
  const head = (title, extra = '') => `<div class="hd"><h3>${title}</h3>${extra}</div>`;
  const toggle = (key, label) =>
    `<div class="row toggle ${st.settings[key] ? 'on' : ''}" data-set="${key}" data-val="${!st.settings[key]}"><span>${label}</span><span class="sw">${st.settings[key] ? 'ON' : 'OFF'}</span></div>`;
  const seg = (key, opts, cur) =>
    `<div class="seg">${opts.map(([val, lab]) => `<button class="chip ${val === cur ? 'on' : ''}" data-set="${key}" data-val="${val}">${lab}</button>`).join('')}</div>`;

  // ───────── views ─────────
  function viewMM() {
    const lvl = st.level, pct = st.levelProgress;
    return `
      ${head('Miss Minutes')}
      <div class="mm">
        <div class="frame"><canvas id="mascot"></canvas></div>
        <div class="stack">
          <div class="row"><span>Aura</span><b>${st.aura}</b></div>
          <div class="row"><span>Level</span><b>${lvl}</b></div>
          <div><div class="bar"><i style="width:${pct}%"></i></div><div class="cap">${pct} / 100 aura to level ${lvl + 1}</div></div>
          <div class="row"><span>Streak</span><b>${st.streak} day${st.streak === 1 ? '' : 's'}</b></div>
          <div class="row"><span>Best streak</span><b>${st.bestStreak} day${st.bestStreak === 1 ? '' : 's'}</b></div>
        </div>
      </div>
      <div class="actions">
        <button class="btn" data-act="summon">Summon</button>
        <button class="btn" data-act="hi">Say hi</button>
        <button class="btn" data-act="dismiss">Time-door out</button>
      </div>`;
  }

  function viewFocus() {
    const active = st.focus && st.focus.active;
    const timer = active
      ? `<div class="big" id="timer">${mmss(focusLeft)}</div>
         <div class="ctl"><button class="btn warn" data-act="cancelFocus">Cancel session</button></div>`
      : `<div class="big" id="timer">${pad(pickMinutes)}:00</div>
         <div class="ctl">
           <div class="seg">${[15, 25, 45, 60].map((m) => `<button class="chip ${m === pickMinutes ? 'on' : ''}" data-pick="${m}">${m}m</button>`).join('')}</div>
           <button class="btn primary" data-act="startFocus">Start focus</button>
         </div>`;
    const tile = (label, value) => `<div class="tile"><small>${label}</small><b>${value}</b></div>`;
    const badges = st.badgeDefs.map((b) => {
      const got = st.badges.includes(b.id);
      return `<div class="badge ${got ? '' : 'locked'}"><b>${esc(b.name)}</b><span>${esc(b.desc)}</span></div>`;
    }).join('');
    return `
      ${head('Chronomonitr')}
      <div class="timer">${timer}</div>
      <div class="tiles">
        ${tile('Sessions', st.focusSessions)}${tile('Minutes', st.focusMinutes)}${tile('Badges', `${st.badges.length}/${st.badgeDefs.length}`)}
      </div>
      ${head('Badges')}
      <div class="badges">${badges}</div>`;
  }

  function viewTodo() {
    const open = st.todos.filter((t) => !t.done).length;
    const hasDone = st.todos.some((t) => t.done);
    const list = st.todos.length
      ? st.todos.map((t) => `<div class="todo ${t.done ? 'done' : ''}"><div class="box" data-toggle="${t.id}">${t.done ? '×' : ''}</div><div class="txt">${esc(t.text)}</div><div class="x" data-remove="${t.id}" title="Remove">×</div></div>`).join('')
      : '<div class="dim" style="padding:10px 0">Nothing on the timeline yet. Add a task above.</div>';
    return `
      ${head(`Time door · ${open} open`, hasDone ? '<button class="btn sm" data-act="clearDone">Clear done</button>' : '')}
      <input id="todoIn" type="text" maxlength="120" placeholder="Add a task, press Enter" autocomplete="off">
      <div class="todos">${list}</div>`;
  }

  function viewSettings() {
    const s = st.settings;
    return `
      ${head('Settings', '<button class="btn warn sm" data-act="quit">Quit</button>')}
      <div class="stack">
        <div class="row"><span>Break every</span>${seg('breakMinutes', [[0, 'Off'], [30, '30m'], [45, '45m'], [60, '60m'], [90, '90m']], s.breakMinutes)}</div>
        <div class="row"><span>Size</span>${seg('size', [[0.8, 'S'], [1, 'M'], [1.2, 'L'], [1.4, 'XL']], s.size)}</div>
        ${toggle('pixelStyle', 'TVA pixel style')}
        ${toggle('sound', 'Sound')}
        ${toggle('todoSign', 'To-do sign')}
        ${toggle('chatty', 'Chatty')}
        ${toggle('appAwareness', 'App awareness' + (st.appAwarenessOk ? '' : ' (unavailable)'))}
        ${toggle('autoAppear', 'Appear on launch')}
        ${toggle('openAtLogin', 'Launch at login')}
      </div>`;
  }

  // ───────── temporal loom (timeline) ─────────
  // Ported from the EVA web app: a living white "sacred timeline" with one orange branch per task
  // (dashed + faded once done) and an event log underneath.
  const LOCS = ['Phong Nha, Vietnam', 'Lisbon, Portugal', 'Vormir', 'Thorton, USA', 'Cookeville, USA', 'Asgard', 'TVA Headquarters', 'The Citadel at the End of Time'];
  const hashId = (id) => { let h = 2166136261; for (const ch of String(id)) { h = Math.imul(h ^ ch.charCodeAt(0), 16777619); } return h >>> 0; };
  const createdAt = (id) => { const n = parseInt(String(id).slice(0, 8), 36); return n > 1.5e12 && n < 4e12 ? new Date(n) : null; };
  const LOOM_GAP = 112;                                   // horizontal spacing between branches

  function viewTimeline() {
    const rows = st.todos.map((t) => {
      const h = hashId(t.id), d = createdAt(t.id);
      const ev = `#${String(h % 1e6).padStart(6, '0')}:${String(h % 1000).padStart(3, '0')}`;
      const date = d ? `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}` : `-${10 + (h % 12)}.${pad(1 + (h % 28))}.${1400 + (h % 500)}`;
      const time = d ? `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : `${pad(h % 24)}:${pad((h >> 3) % 60)}:${pad((h >> 6) % 60)}`;
      return `<tr class="${t.done ? 'done' : ''}" title="${esc(t.text)}"><td>${t.done ? '◇' : '◆'} ${ev}</td><td>${date}</td><td>${time}</td><td>${esc(LOCS[h % LOCS.length])}</td></tr>`;
    }).join('');
    return `
      ${head('Temporal loom', '<span class="tag">◆ Sacred timeline monitor</span>')}
      <div class="loomwrap">
        <div class="loom" id="loom"><div id="loomIn"><canvas id="loomCv"></canvas></div></div>
        <i class="red top"></i><i class="red bot"></i><span class="warnline">Avoid redline proximity</span>
      </div>
      <div class="log">
        <table>
          <thead><tr><th>Event</th><th>Date</th><th>Time</th><th>Location</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="4" class="none">[ Timeline secure. No events found. ]</td></tr>'}</tbody>
        </table>
      </div>`;
  }

  function stopLoom() { clearTimeout(loomTimer); loomTimer = 0; }
  function startLoom() {
    stopLoom();
    const sc = $('#loom'), inn = $('#loomIn'), cv = $('#loomCv');
    if (!sc || !cv) return;
    const W = sc.clientWidth, H = sc.clientHeight, dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cv.style.width = `${W}px`; cv.style.height = `${H}px`;
    inn.style.width = `${Math.max(W, st.todos.length * LOOM_GAP + 240)}px`;       // canvas is sticky; this just makes room to scroll
    sc.scrollLeft = loomScroll;
    sc.addEventListener('scroll', () => { loomScroll = sc.scrollLeft; }, { passive: true });
    sc.addEventListener('wheel', (e) => {                      // mouse wheel scrolls the timeline sideways
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { sc.scrollLeft += e.deltaY; e.preventDefault(); }
    }, { passive: false });
    const c = cv.getContext('2d');
    const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const Y = H / 2;
    const waveY = (x, p) => Y + Math.sin(x / 90 - p * 2.5) * 14 + Math.sin(x / 240 - p * 0.8) * 8;

    const draw = () => {
      loomTimer = setTimeout(draw, still ? 500 : 33);
      if (document.hidden) return;
      const p = still ? 0 : performance.now() / 2200, sx = sc.scrollLeft;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);
      c.strokeStyle = 'rgba(255,102,0,.09)'; c.lineWidth = 1; c.beginPath();      // faint vertical grid, moves with the scroll
      for (let gx = -(sx % 48); gx < W; gx += 48) { c.moveTo(gx + .5, 0); c.lineTo(gx + .5, H); }
      c.stroke();
      c.translate(-sx, 0);

      c.lineCap = 'round'; c.font = '700 9px Menlo, monospace'; if ('letterSpacing' in c) c.letterSpacing = '1px';
      st.todos.forEach((t, i) => {                                              // branches: one per task
        const x0 = 70 + i * LOOM_GAP;
        if (x0 > sx + W || x0 + 260 < sx) return;
        const y0 = waveY(x0, p), dir = i % 2 === 0 ? -1 : 1, seed = hashId(t.id) % 1000;
        const x1 = x0 + 72 + (seed % 40), y1 = Y + dir * (46 + ((seed * 7) % 30));
        const swX = Math.sin(p * 1.5 + seed) * 12, swY = Math.cos(p * 1.2 + seed) * 10;     // kelp-like sway
        const path = new Path2D();
        path.moveTo(x0, y0);
        path.bezierCurveTo(x0 + (x1 - x0) * .4 + swX, y0 + swY, x1 - (x1 - x0) * .2 - swX, y1 - dir * 14 + swY, x1, y1);
        c.globalAlpha = t.done ? .4 : 1;
        c.setLineDash(t.done ? [4, 4] : []);
        c.strokeStyle = 'rgba(255,102,0,.22)'; c.lineWidth = 7; c.stroke(path);                // glow
        c.strokeStyle = '#ff6600'; c.lineWidth = 2; c.stroke(path);
        c.setLineDash([]);
        c.fillStyle = 'rgba(255,102,0,.3)'; c.beginPath(); c.arc(x1, y1, 6, 0, 6.2832); c.fill();
        c.fillStyle = '#ff6600'; c.beginPath(); c.arc(x1, y1, 3, 0, 6.2832); c.fill();
        c.fillText(t.text.slice(0, 20).toUpperCase(), x1 + 10, y1 + 3);
        c.globalAlpha = 1;
      });

      const line = new Path2D();                                                // the sacred timeline, on top
      for (let x = sx; x <= sx + W + 8; x += 6) { if (x === sx) line.moveTo(x, waveY(x, p)); else line.lineTo(x, waveY(x, p)); }
      c.strokeStyle = 'rgba(255,255,255,.2)'; c.lineWidth = 9; c.stroke(line);
      c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 4; c.stroke(line);
      c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke(line);
    };
    draw();
  }

  // ───────── pixel mascot preview ─────────
  // Redraws only when the sprite frame changes (~14 fps) and not at all while the panel is hidden.
  function startMascot() {
    clearTimeout(mascotTimer);
    const cv = $('#mascot');
    if (!cv) return;
    if (!mascotImg) { mascotImg = new Image(); mascotImg.src = '../assets/sprites/hips.png'; }
    const img = mascotImg, m = SP.hips, sc = 0.5, ps = 3;
    cv.width = Math.round(m.w * sc); cv.height = Math.round(m.h * sc);
    cv.style.width = `${cv.width}px`; cv.style.height = `${cv.height}px`;   // never stretched by the layout
    const c = cv.getContext('2d');
    const t0 = performance.now();
    let lastIdx = -1;
    const loop = () => {
      if (!document.body.contains(cv)) return;
      if (!document.hidden && img.complete && img.naturalWidth) {
        const idx = Math.floor((performance.now() - t0) / m.dur) % m.n;
        if (idx !== lastIdx) {
          lastIdx = idx;
          const pc = window.MMPixel.frame(img, m, idx, sc, ps);
          c.clearRect(0, 0, cv.width, cv.height);
          c.imageSmoothingEnabled = false;
          c.drawImage(pc, 0, 0, pc.width * ps, pc.height * ps);
        }
      }
      mascotTimer = setTimeout(loop, m.dur / 2);
    };
    loop();
  }

  // ───────── render ─────────
  function render() {
    if (!st) return;
    const inp = $('#todoIn');
    const keep = inp ? { v: inp.value, f: document.activeElement === inp } : null;
    document.querySelectorAll('.item').forEach((i) => i.classList.toggle('sel', i.dataset.tab === tab));
    view.innerHTML = { mm: viewMM, focus: viewFocus, todo: viewTodo, timeline: viewTimeline, settings: viewSettings }[tab]();
    if (tab === 'mm') startMascot(); else clearTimeout(mascotTimer);
    if (tab === 'timeline') startLoom(); else stopLoom();
    if (tab === 'todo') {
      const n = $('#todoIn');
      if (n) { if (keep) n.value = keep.v; if (!keep || keep.f) n.focus(); }
    }
  }
  function setTab(t) { if (TABS.includes(t)) { tab = t; render(); } }

  // ───────── events ─────────
  document.querySelector('#menu').addEventListener('click', (e) => {
    const it = e.target.closest('.item'); if (it) setTab(it.dataset.tab);
  });
  $('#close').addEventListener('click', () => act('closePanel'));

  view.addEventListener('click', (e) => {
    const t = e.target;
    const a = t.closest('[data-act]');
    if (a) {
      const name = a.dataset.act;
      if (name === 'startFocus') act('startFocus', pickMinutes); else act(name);
      return;
    }
    const pickEl = t.closest('[data-pick]');
    if (pickEl) { pickMinutes = Number(pickEl.dataset.pick); act('setSetting', ['focusMinutes', pickMinutes]); render(); return; }
    const set = t.closest('[data-set]');
    if (set) {
      const raw = set.dataset.val;
      const val = raw === 'true' ? true : raw === 'false' ? false : Number(raw);
      act('setSetting', [set.dataset.set, val]);
      return;
    }
    const tg = t.closest('[data-toggle]'); if (tg) { act('toggleTodo', tg.dataset.toggle); return; }
    const rm = t.closest('[data-remove]'); if (rm) { act('removeTodo', rm.dataset.remove); }
  });
  view.addEventListener('keydown', (e) => {
    if (e.target.id === 'todoIn' && e.key === 'Enter') {
      const v = e.target.value.trim();
      if (v) { act('addTodo', v); e.target.value = ''; }
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { act('closePanel'); return; }
    if (e.target && e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowDown') setTab(TABS[(TABS.indexOf(tab) + 1) % TABS.length]);
    if (e.key === 'ArrowUp') setTab(TABS[(TABS.indexOf(tab) + TABS.length - 1) % TABS.length]);
  });

  // footer clock: DD.MM.YYYY and live time
  function tickClock() {
    if (document.hidden) return;
    const d = new Date();
    $('#date').textContent = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
    $('#clock').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  tickClock(); setInterval(tickClock, 1000);
  document.addEventListener('visibilitychange', tickClock);

  // ───────── wiring ─────────
  window.mm.getState().then((s) => {
    st = s; pickMinutes = s.settings.focusMinutes; render();
    if (!readySent) { readySent = true; act('panelReady'); }      // tells main it can reveal the window (no blank flash)
  });
  window.mm.on('state:update', (s) => {
    st = s;
    if (s.focus && s.focus.active) focusLeft = Math.max(0, s.focus.end - Date.now());
    render();
  });
  window.mm.on('focus:tick', (p) => {
    focusLeft = p.left;
    const t = $('#timer'); if (t && st && st.focus && st.focus.active) t.textContent = mmss(p.left);
  });
  window.mm.on('buddy:cmd', (c) => { if (c.cmd === 'tab') setTab(c.tab); });
})();
