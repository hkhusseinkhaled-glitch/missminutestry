'use strict';
const {
  app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, Notification, powerMonitor,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile, spawn } = require('child_process');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
if (IS_WIN) app.setAppUserModelId('com.local.missminutesbuddy');   // needed for Windows notifications + taskbar identity

// ───────────────────────── state ─────────────────────────
const DEFAULTS = {
  todos: [],
  aura: 0,
  streak: 0,
  bestStreak: 0,
  lastFocusDay: null,
  focusSessions: 0,
  focusMinutes: 0,
  todosDone: 0,
  badges: [],
  settings: {
    breakMinutes: 45,   // 0 = off
    focusMinutes: 25,
    sound: true,
    appAwareness: true,
    pixelStyle: false,  // TVA Chronomonitor look + pixel-dissolve entrances
    size: 1,
    todoSign: true,
    chatty: true,
    autoAppear: true,
    openAtLogin: false,
  },
};

const BADGES = [
  { id: 'first-tick',      name: 'First Tick',      desc: 'Finish your first focus session',       test: (s) => s.focusSessions >= 1 },
  { id: 'on-the-clock',    name: 'On the Clock',    desc: '3-day focus streak',                    test: (s) => s.streak >= 3 },
  { id: 'sacred-timeline', name: 'Sacred Timeline', desc: '7-day focus streak',                    test: (s) => s.streak >= 7 },
  { id: 'time-keeper',     name: 'Time Keeper',     desc: 'Earn 500 aura',                         test: (s) => s.aura >= 500 },
  { id: 'tidy-timeline',   name: 'Tidy Timeline',   desc: 'Complete 10 tasks',                     test: (s) => s.todosDone >= 10 },
  { id: 'night-shift',     name: 'Night Shift',     desc: 'Finish a focus session after 10 PM',    test: (s, ctx) => !!(ctx && ctx.late) },
];

let state = JSON.parse(JSON.stringify(DEFAULTS));
let overlay = null;
let panel = null;
let tray = null;
let quitting = false;
let buddyVisible = false;
let focus = null;            // { end, total, interval }
let lastBreak = Date.now();
let lastApp = '';
let appErrors = 0;
let appDisabled = false;
let appTimer = null;
let appPolling = false;
let locked = false;
let panelTimer = null;       // closes the idle panel window to give its memory back
let panelWantsShow = false;

const statePath = () => path.join(app.getPath('userData'), 'state.json');

function loadState() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(statePath(), 'utf8')); } catch (_) { /* first run */ }
  state = {
    ...JSON.parse(JSON.stringify(DEFAULTS)),
    ...saved,
    settings: { ...DEFAULTS.settings, ...(saved.settings || {}) },
  };
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { fs.writeFileSync(statePath(), JSON.stringify(state, null, 2)); } catch (e) { console.error('save failed', e); }
  }, 300);
}

function flushSave() {
  if (!saveTimer) return;
  clearTimeout(saveTimer); saveTimer = null;
  try { fs.writeFileSync(statePath(), JSON.stringify(state, null, 2)); } catch (e) { console.error('save failed', e); }
}

function publicState() {
  return {
    ...state,
    level: Math.floor(state.aura / 100) + 1,
    levelProgress: state.aura % 100,
    focus: focus ? { active: true, end: focus.end, total: focus.total } : { active: false },
    badgeDefs: BADGES.map(({ id, name, desc }) => ({ id, name, desc })),
    appAwarenessOk: !appDisabled,
  };
}

function broadcast(channel, payload) {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send(channel, payload);
  // A hidden panel is refreshed when it is shown again, so don't wake its renderer for nothing.
  if (panel && !panel.isDestroyed() && panel.isVisible()) panel.webContents.send(channel, payload);
}
const sendBuddy = (ev) => { if (overlay && !overlay.isDestroyed()) overlay.webContents.send('buddy:event', ev); };
const sendOverlayCmd = (cmd) => { if (overlay && !overlay.isDestroyed()) overlay.webContents.send('buddy:cmd', { cmd }); };

function pushState() {
  broadcast('state:update', publicState());
  rebuildTray();
}

// ───────────────────────── helpers ─────────────────────────
const ymd = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function checkBadges(ctx) {
  const earned = [];
  for (const b of BADGES) {
    if (!state.badges.includes(b.id) && b.test(state, ctx)) {
      state.badges.push(b.id);
      earned.push({ id: b.id, name: b.name });
    }
  }
  return earned;
}

// ───────────────────────── focus mode ─────────────────────────
function startFocus(mins) {
  if (focus) return;
  mins = Math.min(180, Math.max(1, Math.round(Number(mins) || state.settings.focusMinutes)));
  focus = { end: Date.now() + mins * 60000, total: mins, interval: setInterval(tickFocus, 1000) };
  sendBuddy({ type: 'focus-start', minutes: mins });
  pushState();
  tickFocus();
}

function tickFocus() {
  if (!focus) return;
  const left = Math.max(0, focus.end - Date.now());
  broadcast('focus:tick', { left, total: focus.total * 60000 });
  if (left <= 0) finishFocus();
}

function finishFocus() {
  const total = focus.total;
  clearInterval(focus.interval);
  focus = null;

  const gain = total + 10; // 1 aura per minute + completion bonus
  const levelBefore = Math.floor(state.aura / 100) + 1;
  state.aura += gain;
  state.focusSessions += 1;
  state.focusMinutes += total;

  const today = ymd();
  if (state.lastFocusDay !== today) {
    const y = new Date(); y.setDate(y.getDate() - 1);
    state.streak = state.lastFocusDay === ymd(y) ? state.streak + 1 : 1;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    state.lastFocusDay = today;
  }
  const newBadges = checkBadges({ late: new Date().getHours() >= 22 });
  const levelAfter = Math.floor(state.aura / 100) + 1;
  lastBreak = Date.now();
  save();

  sendBuddy({ type: 'focus-done', minutes: total, gain, newBadges, levelUp: levelAfter > levelBefore ? levelAfter : 0, streak: state.streak });
  pushState();
  if (!buddyVisible && Notification.isSupported()) {
    new Notification({ title: 'Focus complete', body: `+${gain} aura. Time for a stretch!`, silent: true }).show();
  }
}

function cancelFocus() {
  if (!focus) return;
  clearInterval(focus.interval);
  focus = null;
  sendBuddy({ type: 'focus-cancel' });
  pushState();
}

// ───────────────────────── break reminders ─────────────────────────
function startBreakTimer() {
  setInterval(() => {
    const m = state.settings.breakMinutes;
    if (!m || focus) return;
    // If you've been away from the keyboard, that already counts as a break.
    if (powerMonitor.getSystemIdleTime() > 300) { lastBreak = Date.now(); return; }
    if (Date.now() - lastBreak >= m * 60000) {
      lastBreak = Date.now();
      sendBuddy({ type: 'break', minutes: m });
    }
  }, 20000);
}

// ───────────────────────── app awareness (macOS) ─────────────────────────
const CATS = [
  ['meeting',  /\b(zoom|teams|ms-teams|facetime|webex|skype)\b|google meet/i],
  ['code',     /xcode|visual studio|devenv|\bcode\b|cursor|terminal|windowsterminal|powershell|\bcmd\b|iterm|warp|ghostty|pycharm|idea64|intellij|webstorm|studio64|android studio|sublime|\bzed\b|nova|docker|postman|github desktop/i],
  ['music',    /spotify|\bmusic\b|podcasts|tidal|deezer|itunes|vlc|musicbee/i],
  ['distract', /discord|messages|whatsapp|telegram|twitter|instagram|tiktok|netflix|\btv\b|youtube|reddit|steam|epic ?games|facebook|messenger|snapchat|twitch/i],
  ['write',    /\bpages\b|\bword\b|winword|notion|obsidian|\bbear\b|\bnotes\b|notepad|onenote|typora|ulysses|scrivener/i],
];
const categorize = (name) => (CATS.find(([, re]) => re.test(name)) || ['other'])[0];

function reportApp(raw) {
  // raw is "name" on macOS and "name|window title" on Windows
  const [name, ...rest] = String(raw).trim().split('|');
  const title = rest.join('|');
  const key = `${name}|${title}`;
  if (!name || key === lastApp) return;
  lastApp = key;
  sendBuddy({ type: 'app', name, category: categorize(`${name} ${title}`) });
}

function appFailed() {
  appErrors += 1;
  if (appErrors >= 3 && !appDisabled) {
    appDisabled = true;
    stopAppAwareness();
    sendBuddy({ type: 'app-error' });
    pushState();
  }
}

// ── Windows: one long-lived PowerShell that answers "what is in front?" each time we poke it.
// (Spawning a fresh PowerShell every 5 s would cost ~0.5 s of CPU each time.)
const WIN_HELPER = `
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Runtime.InteropServices;
public class MMFG {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
}
"@
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Write-Output 'ready'
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($l -eq $null) { break }
  try {
    $h = [MMFG]::GetForegroundWindow()
    $pid2 = 0
    [void][MMFG]::GetWindowThreadProcessId($h, [ref]$pid2)
    $sb = New-Object Text.StringBuilder 256
    [void][MMFG]::GetWindowText($h, $sb, 256)
    $n = (Get-Process -Id $pid2 -ErrorAction Stop).ProcessName
    Write-Output ($n + '|' + $sb.ToString().Replace("|", " "))
  } catch { Write-Output '' }
}
`;
let winProc = null, winBuf = '', winPending = false, winReady = false, winTimer = null;

function winReset() {
  clearTimeout(winTimer); winTimer = null;
  winProc = null; winReady = false; winPending = false; appPolling = false; winBuf = '';
}

function startWinHelper() {
  if (winProc) return;
  const encoded = Buffer.from(WIN_HELPER, 'utf16le').toString('base64');
  const proc = spawn('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  winProc = proc;
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    if (winProc !== proc) return;
    winBuf += chunk;
    let i;
    while ((i = winBuf.indexOf('\n')) >= 0) {
      const line = winBuf.slice(0, i).replace(/\r$/, ''); winBuf = winBuf.slice(i + 1);
      if (line === 'ready') { winReady = true; continue; }
      clearTimeout(winTimer); winTimer = null;
      winPending = false; appPolling = false;
      if (line) { appErrors = 0; reportApp(line); }
    }
  });
  proc.on('error', () => { if (winProc !== proc) return; winReset(); appFailed(); });
  proc.on('exit', () => {
    if (winProc !== proc) return;               // an old helper we already replaced or stopped
    const wasUp = winReady;
    winReset();
    if (!wasUp) appFailed();                    // never got going (PowerShell blocked / missing)
  });
}
function stopWinHelper() {
  const proc = winProc;
  if (!proc) return;
  winReset();                                   // detach first so its exit event is ignored
  try { proc.stdin.end(); proc.kill(); } catch (_) { /* already gone */ }
}

function pollApp() {
  if (appPolling) return;
  if (IS_WIN) {
    startWinHelper();
    if (!winProc || !winReady) return;           // first answer arrives once the helper has started
    appPolling = true; winPending = true;
    try { winProc.stdin.write('\n'); } catch (_) { appPolling = false; winPending = false; return; }
    // If it never answers, don't stay stuck.
    clearTimeout(winTimer);
    winTimer = setTimeout(() => { winTimer = null; if (winPending) { winPending = false; appPolling = false; appFailed(); } }, 4000);
    return;
  }
  appPolling = true;
  execFile(
    'osascript',
    ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'],
    { timeout: 3000 },
    (err, out) => {
      appPolling = false;
      if (err) { appFailed(); return; }
      appErrors = 0;
      reportApp(out);
    },
  );
}
// Each poll costs a little, so only poll while she is on screen or a focus session is running,
// and never while the screen is locked. When she (re)appears we poll once straight away.
function startAppAwareness() {
  stopAppAwareness();
  if (!(IS_MAC || IS_WIN) || !state.settings.appAwareness) return;
  appDisabled = false; appErrors = 0;
  if (IS_WIN) startWinHelper();
  appTimer = setInterval(() => { if (!locked && (buddyVisible || focus)) pollApp(); }, 5000);
}
function stopAppAwareness() { if (appTimer) clearInterval(appTimer); appTimer = null; if (IS_WIN) stopWinHelper(); }

// ───────────────────────── actions from the UI ─────────────────────────
const SETTING_RULES = {
  breakMinutes: (v) => [0, 30, 45, 60, 90].includes(v),
  focusMinutes: (v) => Number.isFinite(v) && v >= 1 && v <= 180,
  size:         (v) => Number.isFinite(v) && v >= 0.7 && v <= 1.4,
  sound: (v) => typeof v === 'boolean',
  appAwareness: (v) => typeof v === 'boolean',
  pixelStyle: (v) => typeof v === 'boolean',
  todoSign: (v) => typeof v === 'boolean',
  chatty: (v) => typeof v === 'boolean',
  autoAppear: (v) => typeof v === 'boolean',
  openAtLogin: (v) => typeof v === 'boolean',
};

function handleAction(name, p) {
  switch (name) {
    case 'addTodo': {
      const text = String(p || '').trim().slice(0, 120);
      if (!text) return;
      state.todos.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text, done: false, rewarded: false });
      break;
    }
    case 'toggleTodo': {
      const t = state.todos.find((x) => x.id === p);
      if (!t) return;
      t.done = !t.done;
      if (t.done && !t.rewarded) { t.rewarded = true; state.todosDone += 1; state.aura += 2; }
      const nb = checkBadges();
      if (nb.length) sendBuddy({ type: 'badges', newBadges: nb });
      if (t.done) sendBuddy({ type: 'todo-done' });
      break;
    }
    case 'removeTodo': state.todos = state.todos.filter((x) => x.id !== p); break;
    case 'clearDone':  state.todos = state.todos.filter((x) => !x.done); break;
    case 'setSetting': {
      const [k, v] = Array.isArray(p) ? p : [];
      if (!(k in SETTING_RULES) || !SETTING_RULES[k](v)) return;
      state.settings[k] = v;
      if (k === 'openAtLogin') app.setLoginItemSettings({ openAtLogin: v, path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath });
      if (k === 'appAwareness') startAppAwareness();
      if (k === 'breakMinutes') lastBreak = Date.now();
      break;
    }
    case 'startFocus':  startFocus(p); return;
    case 'cancelFocus': cancelFocus(); return;
    case 'summon':      sendOverlayCmd('summon'); return;
    case 'dismiss':     sendOverlayCmd('dismiss'); return;
    case 'hi':          sendOverlayCmd('hi'); return;
    case 'openPanel':   showPanel(p); return;
    case 'closePanel':  hidePanel(); return;
    case 'panelReady':  revealPanel(); return;
    case 'quit':        app.quit(); return;
    default: return;
  }
  save();
  pushState();
}

// ───────────────────────── windows ─────────────────────────
function createOverlay() {
  const wa = screen.getPrimaryDisplay().workArea;
  overlay = new BrowserWindow({
    x: wa.x, y: wa.y, width: wa.width, height: wa.height,
    transparent: true, frame: false, hasShadow: false, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, alwaysOnTop: true, enableLargerThanScreen: true,
    backgroundColor: '#00000000',
    type: IS_MAC ? 'panel' : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  overlay.on('closed', () => { overlay = null; });

  let refitTimer = null;
  const refit = () => {                                    // display events come in bursts: coalesce them
    clearTimeout(refitTimer);
    refitTimer = setTimeout(() => {
      if (!overlay || overlay.isDestroyed()) return;
      overlay.setBounds(screen.getPrimaryDisplay().workArea);
    }, 150);
  };
  screen.on('display-metrics-changed', refit);
  screen.on('display-added', refit);
  screen.on('display-removed', refit);
}

// The panel is created on first use and destroyed again a minute after it is closed:
// a hidden Chromium renderer plus its decoded sprite sheet is easily 100+ MB for a window you rarely open.
function createPanel(tab) {
  panel = new BrowserWindow({
    width: 820, height: 500, show: false, frame: false, transparent: true, resizable: false,
    hasShadow: false, backgroundColor: '#00000000', skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required',
      sandbox: true,
      spellcheck: false,
    },
  });
  panel.setAlwaysOnTop(true, 'screen-saver', 1);
  panel.loadFile(path.join(__dirname, 'renderer', 'panel.html'));
  panel.webContents.once('did-finish-load', () => {
    if (typeof tab === 'string' && panel && !panel.isDestroyed()) panel.webContents.send('buddy:cmd', { cmd: 'tab', tab });
  });
  panel.on('close', (e) => { if (!quitting) { e.preventDefault(); hidePanel(); } });
  panel.on('closed', () => { panel = null; });
  setTimeout(revealPanel, 1200);                             // fallback if the page never reports ready
}

function revealPanel() {
  if (!panelWantsShow || !panel || panel.isDestroyed()) return;
  panelWantsShow = false;
  panel.center();
  panel.show();
  panel.focus();
}

function showPanel(tab) {
  clearTimeout(panelTimer);
  panelWantsShow = true;
  if (!panel || panel.isDestroyed()) { createPanel(tab); return; }   // revealed when the page says it is ready
  if (typeof tab === 'string') panel.webContents.send('buddy:cmd', { cmd: 'tab', tab });
  panel.webContents.send('state:update', publicState());             // it missed updates while hidden
  revealPanel();
}

function hidePanel() {
  if (!panel || panel.isDestroyed()) return;
  panelWantsShow = false;
  panel.hide();
  clearTimeout(panelTimer);
  panelTimer = setTimeout(() => { if (panel && !panel.isDestroyed() && !panel.isVisible()) panel.destroy(); }, 60000);
}

// ───────────────────────── tray + menus ─────────────────────────
function menuTemplate(forOverlay) {
  const s = state.settings;
  const t = [
    { label: 'Open Chronomonitor', click: () => showPanel() },
    { type: 'separator' },
    buddyVisible
      ? { label: 'Time-door out (dismiss)', click: () => sendOverlayCmd('dismiss') }
      : { label: 'Summon Miss Minutes', click: () => sendOverlayCmd('summon') },
    { label: 'Say hi', click: () => sendOverlayCmd('hi') },
    { type: 'separator' },
    focus
      ? { label: 'Cancel focus session', click: cancelFocus }
      : { label: `Start focus (${s.focusMinutes} min)`, click: () => startFocus(s.focusMinutes) },
  ];
  if (!forOverlay) {
    t.push(
      { label: 'Break reminders', submenu: [0, 30, 45, 60, 90].map((m) => ({
        label: m ? `Every ${m} min` : 'Off', type: 'radio', checked: s.breakMinutes === m,
        click: () => handleAction('setSetting', ['breakMinutes', m]),
      })) },
      { label: 'TVA pixel style', type: 'checkbox', checked: s.pixelStyle, click: (mi) => handleAction('setSetting', ['pixelStyle', mi.checked]) },
      { label: 'Sound', type: 'checkbox', checked: s.sound, click: (mi) => handleAction('setSetting', ['sound', mi.checked]) },
      { label: 'Launch at login', type: 'checkbox', checked: s.openAtLogin, click: (mi) => handleAction('setSetting', ['openAtLogin', mi.checked]) },
    );
  }
  t.push({ type: 'separator' }, { label: 'Quit Miss Minutes', click: () => app.quit() });
  return t;
}

function rebuildTray() {
  if (tray) tray.setContextMenu(Menu.buildFromTemplate(menuTemplate(false)));
}

function createTray() {
  // macOS uses the black "template" glyph; Windows needs a coloured icon (a black one vanishes on a dark taskbar).
  const img = IS_WIN
    ? nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 32, height: 32 })
    : nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')).resize({ width: 20, height: 20 });
  tray = new Tray(img);
  tray.setToolTip('Miss Minutes');
  if (IS_WIN) tray.on('click', () => showPanel());     // left-click opens the Chronomonitor, right-click the menu
  rebuildTray();
}

// ───────────────────────── IPC ─────────────────────────
function wireIpc() {
  ipcMain.handle('state:get', () => publicState());
  ipcMain.on('state:action', (_e, name, payload) => handleAction(name, payload));
  ipcMain.on('overlay:ignore', (_e, ignore) => {
    if (overlay && !overlay.isDestroyed()) overlay.setIgnoreMouseEvents(!!ignore, { forward: true });
  });
  ipcMain.on('overlay:visible', (_e, v) => {
    buddyVisible = !!v; rebuildTray();
    if (buddyVisible && appTimer && !locked) { lastApp = ''; pollApp(); }   // learn what is in front right now
  });
  ipcMain.on('overlay:context', () => {
    if (overlay && !overlay.isDestroyed()) Menu.buildFromTemplate(menuTemplate(true)).popup({ window: overlay });
  });
}

// ───────────────────────── boot ─────────────────────────
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showPanel());
  app.on('before-quit', () => { quitting = true; flushSave(); if (IS_WIN) stopWinHelper(); });
  app.on('window-all-closed', () => { /* menu-bar app: keep running */ });

  app.whenReady().then(() => {
    if (IS_MAC && app.dock) app.dock.hide();
    loadState();
    wireIpc();
    createOverlay();
    createTray();
    startBreakTimer();
    startAppAwareness();
    // Sleep / lock: stop animating and polling until the user is back.
    const away = () => { locked = true; sendOverlayCmd('pause'); };
    const back = () => { locked = false; sendOverlayCmd('resume'); };
    powerMonitor.on('lock-screen', away); powerMonitor.on('suspend', away);
    powerMonitor.on('unlock-screen', back); powerMonitor.on('resume', back);
  });
}
