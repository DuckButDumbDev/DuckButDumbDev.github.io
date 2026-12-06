// RetroDuck web host: starts .NET (WebAssembly), hands raylib the canvas, and runs one game frame per animation frame.
import { dotnet } from './_framework/dotnet.js';

const canvas = document.getElementById('canvas');
const kbd = document.getElementById('kbd');
const fill = document.getElementById('fill');
const msg = document.getElementById('msg');
const loading = document.getElementById('loading');

// ---- taps work as clicks: the first finger is forwarded to the canvas as the mouse (menus, hotbar, buttons).
// raylib already tracks every finger for the thumbstick / camera; this only adds the mouse button.
let mouseTouch = null;
let gameFrame = null;   // set once the game is running
function sendMouse(type, t) {
  canvas.dispatchEvent(new MouseEvent(type, { clientX: t.clientX, clientY: t.clientY, button: 0, buttons: type === 'mouseup' ? 0 : 1, bubbles: true }));
}
canvas.addEventListener('touchstart', e => {
  if (mouseTouch === null && e.changedTouches.length) {
    const t = e.changedTouches[0];
    mouseTouch = t.identifier;
    sendMouse('mousemove', t); sendMouse('mousedown', t);
    // let the game see the press straight away, so even a very quick tap registers as press + release
    if (gameFrame) { try { gameFrame(); } catch (err) { console.error(err); } }
  }
  e.preventDefault();
}, { passive: false, capture: true });
canvas.addEventListener('touchmove', e => {
  for (const t of e.changedTouches) if (t.identifier === mouseTouch) sendMouse('mousemove', t);
  e.preventDefault();
}, { passive: false, capture: true });
const endTouch = e => {
  for (const t of e.changedTouches) if (t.identifier === mouseTouch) {
    sendMouse('mouseup', t); mouseTouch = null;
    // iPad only opens the keyboard if a text box is focused during the tap itself, so run the frame that handles
    // this tap right now: if it opens chat (or another text box), setKeyboard() focuses #kbd while it still counts
    if (gameFrame && !keyboardOn) { try { gameFrame(); } catch (err) { console.error(err); } }
  }
  if (keyboardOn && document.activeElement !== kbd) kbd.focus({ preventScroll: true });
  e.preventDefault();
};
canvas.addEventListener('touchend', endTouch, { passive: false, capture: true });
canvas.addEventListener('touchcancel', endTouch, { passive: false, capture: true });

// ---- functions the game calls
let keyboardOn = false;
const imports = {
  loadSettings: () => localStorage.getItem('retroduck-settings'),
  saveSettings: json => { try { localStorage.setItem('retroduck-settings', json); } catch (e) { } },
  isTouch: () => (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window,
  viewWidth: () => Math.round(window.innerWidth),
  viewHeight: () => Math.round(window.innerHeight),
  // the on-screen keyboard: focusing a (nearly invisible) text box brings it up on iPad/phones;
  // typed keys still reach the game because key events bubble up to the window, where raylib listens
  setKeyboard: on => {
    keyboardOn = on;
    if (on) { kbd.value = ''; kbd.focus({ preventScroll: true }); }
    else { kbd.blur(); canvas.focus({ preventScroll: true }); }
  },
  loaded: () => { loading.style.display = 'none'; },
};
kbd.addEventListener('input', () => { if (kbd.value.length > 20) kbd.value = ''; });

// Browsers (Safari on iPad especially) keep sound off until the player touches the page: wake it on any tap or key.
const unlockAudio = () => {
  try { for (const d of (window.miniaudio?.devices ?? [])) if (d?.webaudio?.state === 'suspended') d.webaudio.resume(); } catch { }
};
for (const e of ['touchend', 'pointerup', 'mousedown', 'keydown']) window.addEventListener(e, unlockAudio, true);

try {
  const { setModuleImports, getAssemblyExports, getConfig, runMain } = await dotnet
    .withDiagnosticTracing(false)
    .withEnvironmentVariable('RETRODUCK_PROFILE', new URLSearchParams(location.search).has('profile') ? '1' : '0')   // ?profile logs frame times
    .create();
  setModuleImports('main.js', imports);
  const Module = dotnet.instance.Module;
  Module.canvas = canvas;     // raylib draws here
  // the game's textures, sounds, fonts and scripts: one zip, cached by the browser after the first visit.
  // It's stored in pieces under 25 MB (content.zip.1, .2, … listed in content.parts) so the site can be
  // uploaded through GitHub's website, which refuses bigger files; a plain content.zip works too.
  msg.textContent = 'Downloading the game files…';
  let files = ['content.zip'], total = 0;
  try {
    const list = await fetch('content.parts');
    if (list.ok) {
      const info = JSON.parse(await list.text());
      files = info.parts; total = info.size;
    }
  } catch { }
  const parts = []; let got = 0;
  for (const name of files) {
    const res = await fetch(name);
    if (!res.ok) throw new Error(name + ': HTTP ' + res.status);
    if (files.length === 1) total = +res.headers.get('Content-Length') || 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      if (total) fill.style.width = Math.round(100 * got / total) + '%';
    }
  }
  const zip = new Uint8Array(got); let off = 0;
  for (const p of parts) { zip.set(p, off); off += p.length; }
  Module.FS.writeFile('/content.zip', zip);
  const config = getConfig();
  const exports = await getAssemblyExports(config.mainAssemblyName);
  msg.textContent = 'Starting…';
  await runMain(config.mainAssemblyName, []);
  // window.rdStats: average milliseconds the game spends per frame (type rdStats in the browser console)
  const stats = window.rdStats = { ms: 0, frames: 0 };
  gameFrame = () => exports.RetroDuck.Web.WebApp.UpdateFrame();
  const frame = () => {
    const t0 = performance.now();
    gameFrame();
    stats.ms = stats.ms * 0.95 + (performance.now() - t0) * 0.05; stats.frames++;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
} catch (err) {
  msg.textContent = 'RetroDuck could not start: ' + err;
  console.error(err);
}
