// Application entry point: boots the procedural asset pipeline, UI, renderer,
// game controller and the main animation loop.

import '@fontsource/press-start-2p/latin-400.css';
import '@fontsource/silkscreen/latin-400.css';
import '@fontsource/silkscreen/latin-700.css';
import '@fontsource/vt323/latin-400.css';
import './style.css';

import { Atlas } from './atlas.js';
import { IconFactory } from './icons.js';
import { AudioEngine } from './audio.js';
import { Renderer } from './renderer.js';
import { UI } from './ui.js';
import { Game } from './game.js';
import { loadSettings, loadPlayerName } from './save.js';

const root = document.getElementById('ui-root');
const canvas = document.getElementById('game-canvas');

function bootSplash(text, error = false) {
  if (!root) return;
  root.innerHTML = `
    <div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:14px;background:#1b140e;color:#f4ecd8;font-family:'VT323','Courier New',monospace;text-align:center;padding:24px;z-index:9999">
      <div style="font-family:'Press Start 2P','Silkscreen',monospace;font-size:clamp(20px,5vw,44px);color:#ffe66d;text-shadow:3px 3px 0 #3a2a1c;letter-spacing:2px">MC2WEB</div>
      <div style="font-size:22px;line-height:1.35;max-width:560px;${error ? 'color:#ff9b8f' : 'color:#c9bfa8'}">${String(text)}</div>
    </div>`;
}

function fatal(message, err) {
  if (err) console.error('[MC2Web]', err);
  bootSplash(message, true);
}

async function waitForFonts(timeoutMs = 2500) {
  try {
    if (!document.fonts || !document.fonts.ready) return;
    await Promise.race([
      document.fonts.ready,
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch { /* fonts are optional */ }
}

async function boot() {
  bootSplash('Assembling procedural textures&hellip;');
  await new Promise((resolve) => requestAnimationFrame(() => resolve()));
  await waitForFonts();

  let atlas, icons, audio, ui, renderer, game;
  try {
    atlas = new Atlas();
  } catch (err) {
    fatal('Failed to generate procedural textures. Please use a modern browser.', err);
    return;
  }

  try {
    icons = new IconFactory(atlas);
    audio = new AudioEngine();
    const settings = loadSettings();
    if (typeof audio.setVolume === 'function') audio.setVolume((Number(settings.volume) || 0) / 100);

    ui = new UI(root, { atlas, icons, audio });
    renderer = new Renderer(canvas, atlas, icons);
    renderer.resize();
  } catch (err) {
    fatal('WebGL could not be initialized in this browser. Please enable hardware acceleration or try another browser.', err);
    return;
  }

  try {
    const settings = loadSettings();
    const playerName = loadPlayerName();
    game = new Game({ ui, renderer, audio, settings, playerName });
    if (ui.playerName !== game.playerName) {
      ui.playerName = game.playerName;
    }
  } catch (err) {
    fatal('Failed to start the game controller. See the console for details.', err);
    return;
  }

  window.addEventListener('resize', () => {
    try { renderer.resize(); } catch { /* ignore */ }
  });

  const unlockAudio = () => {
    try { audio.unlock(); } catch { /* ignore */ }
  };
  window.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { capture: true });

  window.addEventListener('pagehide', () => {
    try { game.onPageHide(); } catch { /* ignore */ }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      try { game.onPageHide(); } catch { /* ignore */ }
    }
  });

  // Expose for debugging, automated smoke tests and curious players.
  window.__mc2web = { game, renderer, ui, atlas, icons, audio };

  let last = performance.now();
  let errorCount = 0;
  let lastErrorLog = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    try {
      game.update(dt);
    } catch (err) {
      errorCount++;
      const t = performance.now();
      if (errorCount <= 3 || t - lastErrorLog > 5000) {
        lastErrorLog = t;
        console.error('[MC2Web] frame error', err);
      }
    }
  }

  try {
    game.enterTitle();
  } catch (err) {
    fatal('Failed to open the title screen. See the console for details.', err);
    return;
  }
  requestAnimationFrame(frame);
}

boot().catch((err) => fatal('Unexpected startup error. See the console for details.', err));
