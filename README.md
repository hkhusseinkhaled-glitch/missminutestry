# Miss Minutes Buddy (Windows + Mac)

A desktop buddy that walks along the bottom of your screen (on top of the Windows taskbar), built from the
Miss Minutes animation frames in the Loki template. For personal use.

## For the person receiving it (Windows 10 / 11)
1. Double-click **Miss-Minutes-Buddy-Setup-1.0.0.exe**. It installs for your user only (no admin needed),
   adds a desktop shortcut and starts her straight away.
   *(Or run **Miss-Minutes-Buddy-Portable-1.0.0.exe**: no install, just runs.)*
2. Windows may show **"Windows protected your PC"** because the app is not code-signed.
   Click **More info → Run anyway**. This only happens the first time.
3. She appears; look for her icon in the system tray (bottom-right, maybe under the ^ arrow).
   Left-click it = Chronomonitor, right-click = menu. Quit is in that menu.

## For you (making the .exe once)
Pick ONE:
- **GitHub (easiest, correct icon):** put this folder in a GitHub repo → *Actions* tab → *Build Windows app* →
  *Run workflow*. After ~3 min download the **Miss-Minutes-Buddy-Windows** artifact. Send the `.exe` inside.
- **On any Windows PC with Node.js:** double-click `build-windows.bat`. Output is in `dist\`.
- **On your Mac:** `./build-windows-from-mac.sh`. Works without Wine, but the .exe file icon stays the
  default Electron one (the app window/tray still show Miss Minutes).

Run from source: `npm install` then `npm start`.

## What she does
| | |
|---|---|
| **Appear / vanish** | Cartoon iris wipe with an orange ring, clock-tick burst and sparkle stars, squash-and-stretch pop. In *TVA pixel style* she uses a Chronomonitor block-dissolve instead. Tray → "Time-door out / Summon". |
| **Moving** | Walks (the real walk cycle, with ease-in/out and a quick turn-around squeeze), waves, puts her hands on her hips (no jumping). Hurries (trot) when she has something urgent. |
| **Pick her up** | Drag her: she dangles worriedly, swings like a pendulum, then falls, bounces and squashes on landing. Click = wave. Poke her 5× fast and she gets cross. Double-click = Chronomonitor. Right-click = menu. |
| **Focus mode** | Start from the Chronomonitor or tray. A "FOCUS mm:ss" sign floats over her head. She scolds you if a distracting app (Discord, Netflix…) comes to the front. Finishing awards **aura**, keeps a **streak**, unlocks **badges**. |
| **Break reminders** | Every 30/45/60/90 min (off available). She trots to mid-screen and tells you to stretch. Being away from the keyboard 5+ min counts as a break. |
| **To-do sign** | Tasks from the TIME DOOR tab show on a sign above her head (top 3 + "N more"). |
| **App awareness** | Reads the frontmost app (code / writing / music / meeting / distracting). Goes quiet in Zoom/Teams/FaceTime. On Windows this uses a small hidden PowerShell helper (no permission prompt); on macOS it asks for *Automation* permission the first time. |
| **Battery** | Worried at ≤20%, alarmed at ≤10%, relieved when plugged in. |

## Chronomonitor panel
TVA logo plate (assets/tva-logo.png), fixed-proportion Miss Minutes preview, equal-width action row, segmented
controls for settings. Styled after your TVA screen: **MISS MINUTES** (status, aura, summon/dismiss) ·
**CHRONOMONITR** (focus timer, stats, badges) · **TIME DOOR** (to-do list) · **SETTINGS**.
Arrow keys switch tabs, Esc closes.

## Tuning
`renderer/overlay.js` top: `WALK_SPEED` (if her feet slide, nudge it), `BASE` (size),
`LINES` (everything she says, incl. series catchphrases like "Hey y'all!" and "For all time. Always."). Size also in Settings (S/M/L/XL).
Progress is stored in `%APPDATA%\\Miss Minutes Buddy\\state.json` on Windows and `~/Library/Application Support/Miss Minutes Buddy/state.json` on Mac.

## Performance notes
- **Repaints only when the picture changes.** Walking is a CSS transform on the container, so the canvas
  redraws at the sprite's own ~14 fps instead of every display frame (~70% fewer draws).
- **60 fps only while something moves** (walk, drag, fall, entrance, spring, particles). Standing / waving
  tick at ~30 Hz; hidden or screen-locked/asleep = no timers at all.
- **No layout thrash:** the speech bubble and sign are measured once per message and moved with `translate`.
- **Pixel style:** frames are quantised once and cached per sheet; the glow is a CSS `drop-shadow` instead of a
  per-frame canvas `shadowBlur`.
- **Memory:** sprite sheets are held as `ImageBitmap`s (one decoded copy); the dissolve scratch layer exists only
  during entrances; the Chronomonitor window is created on first open and destroyed 60 s after you close it.
- **Background work:** the app-awareness poll (`osascript` on Mac, one persistent PowerShell on Windows) runs only while she is visible or a focus session is
  active (and polls once when she appears); hidden panels get no IPC; state is flushed on quit.

## Timeline tab (Temporal Loom)
Ported from the EVA web app. Every to-do becomes a branch off a living white "sacred timeline"
(done tasks turn dashed and fade); the event log below shows each task's real creation date/time with a
TVA location. Mouse wheel scrolls the timeline sideways. It only animates while the tab is open and the
panel is visible (~30 fps, static with "reduce motion").
