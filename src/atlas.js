// Procedural 16x16 pixel-art texture atlas. Everything is painted at runtime so the
// project ships no copyrighted Minecraft assets and loads instantly.

import * as THREE from 'three';
import { TEXTURE_NAMES, WOOL_HEX, WOOL_COLORS } from '../shared/constants.js';
import { hashString, mulberry32 } from '../shared/noise.js';

export const TILE = 16;
export const GRID = 16;
export const ATLAS_SIZE = TILE * GRID;

const STONE = ['#7c7c7c', '#828282', '#777777', '#878787', '#737373', '#7f7f7f'];
const DIRT = ['#866043', '#7b563b', '#8f6848', '#775237', '#936c4a', '#815c40'];
const GRASS = ['#5e9e36', '#6aab3f', '#56922f', '#73b246', '#4f8a2d', '#65a43a'];
const SAND = ['#dbcf96', '#d3c589', '#e5dba7', '#cfc184', '#dfd49d'];

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}
function shade(hex, mult) {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(r * mult, g * mult, b * mult);
}
function mix(hexA, hexB, t) {
  const a = hexToRgb(hexA), b = hexToRgb(hexB);
  return rgbToHex(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}

function px(ctx, x, y, color, w = 1, h = 1) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function noisy(ctx, rng, palette, weight = null) {
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      let c;
      if (weight) {
        const r = rng();
        let acc = 0;
        c = palette[palette.length - 1];
        for (let i = 0; i < palette.length; i++) {
          acc += weight[i];
          if (r <= acc) { c = palette[i]; break; }
        }
      } else {
        c = palette[Math.floor(rng() * palette.length)];
      }
      px(ctx, x, y, c);
    }
  }
}

function stoneBase(ctx, rng) {
  noisy(ctx, rng, STONE, [0.22, 0.22, 0.2, 0.17, 0.1, 0.09]);
  for (let i = 0; i < 7; i++) {
    const x = Math.floor(rng() * 14), y = Math.floor(rng() * 16), len = 1 + Math.floor(rng() * 3);
    px(ctx, x, y, rng() < 0.5 ? '#6e6e6e' : '#919191', len, 1);
  }
}

function dirtTile(ctx, rng) {
  noisy(ctx, rng, DIRT, [0.24, 0.22, 0.2, 0.16, 0.12, 0.06]);
  for (let i = 0; i < 5; i++) {
    const x = Math.floor(rng() * 15), y = Math.floor(rng() * 15);
    px(ctx, x, y, rng() < 0.5 ? '#9a7250' : '#6b4a32', 1 + Math.floor(rng() * 2), 1 + Math.floor(rng() * 2));
  }
}

function cobbleTile(ctx, rng, mossy = false) {
  px(ctx, 0, 0, '#5e5e5e', 16, 16);
  const bands = 4;
  const rows = [
    [5, 6, 5], [4, 7, 5], [6, 5, 5], [5, 5, 6],
  ];
  const grays = ['#8c8c8c', '#7e7e7e', '#989898', '#737373', '#858585', '#696969'];
  for (let b = 0; b < bands; b++) {
    const y0 = b * 4;
    let x = b % 2 === 0 ? 0 : -2;
    let idx = 0;
    while (x < 16) {
      const w = rows[b][idx % 3];
      const base = pick(rng, grays);
      const x1 = x + 1, x2 = Math.min(15, x + w - 1);
      for (let yy = y0 + 1; yy <= Math.min(15, y0 + 3); yy++) {
        for (let xx = Math.max(0, x1); xx <= x2; xx++) {
          let c = base;
          const r = rng();
          if (r < 0.18) c = shade(base, 0.91);
          else if (r > 0.82) c = shade(base, 1.09);
          px(ctx, xx, yy, c);
        }
      }
      if (x >= 0) px(ctx, x, y0 + 1, '#5a5a5a', 1, 3);
      if (x2 < 15) px(ctx, x2 + 1, y0 + 1, '#555555', 1, 3);
      if (y0 + 4 < 15) px(ctx, Math.max(0, x), y0 + 4, '#555555', Math.max(1, Math.min(16 - Math.max(0, x), w)), 1);
      x += w;
      idx++;
    }
  }
  // subtle highlight lines
  for (let i = 0; i < 10; i++) {
    const x = Math.floor(rng() * 16), y = Math.floor(rng() * 15);
    if (ctx.fillStyle !== '#5e5e5e') px(ctx, x, y, '#a4a4a4');
  }
  if (mossy) {
    for (let i = 0; i < 46; i++) {
      const x = Math.floor(rng() * 16), y = Math.floor(rng() * 16);
      px(ctx, x, y, pick(rng, ['#4e7b33', '#5d8e3c', '#426b2a', '#6da046']));
    }
    for (let i = 0; i < 8; i++) {
      const x = Math.floor(rng() * 14), y = Math.floor(rng() * 14);
      px(ctx, x, y, '#5d8e3c', 2, 2);
    }
  }
}

function planksTile(ctx, rng) {
  const tones = ['#a8834f', '#9f7a48', '#b08a56', '#997443'];
  for (let row = 0; row < 4; row++) {
    const base = tones[row % tones.length];
    for (let y = row * 4; y < row * 4 + 4; y++) {
      for (let x = 0; x < 16; x++) {
        let c = base;
        const r = rng();
        if (r < 0.16) c = shade(base, 0.9);
        else if (r < 0.28) c = shade(base, 1.08);
        px(ctx, x, y, c);
      }
    }
    px(ctx, 0, row * 4 + 3, '#6f5230', 16, 1);
    px(ctx, 0, row * 4, '#c09a65', 16, 1);
    const joint = row % 2 === 0 ? 5 + Math.floor(rng() * 3) : 10 + Math.floor(rng() * 3);
    px(ctx, joint, row * 4, '#6f5230', 1, 3);
    for (let i = 0; i < 3; i++) px(ctx, Math.floor(rng() * 13), row * 4 + 1 + Math.floor(rng() * 2), '#876538', 2 + Math.floor(rng() * 2), 1);
  }
}

function logSide(ctx, rng) {
  const cols = ['#6b4f2f', '#755733', '#5f4528', '#7e5e38', '#654a2c'];
  for (let x = 0; x < 16; x++) {
    const base = cols[Math.floor(rng() * cols.length)];
    for (let y = 0; y < 16; y++) {
      let c = base;
      if (rng() < 0.3) c = shade(base, rng() < 0.5 ? 0.84 : 1.1);
      px(ctx, x, y, c);
    }
  }
  const cracks = [1, 4, 7, 10, 13];
  for (const cx of cracks) {
    let y = Math.floor(rng() * 4);
    while (y < 16) {
      const len = 2 + Math.floor(rng() * 4);
      for (let i = 0; i < len && y + i < 16; i++) px(ctx, cx + (rng() < 0.15 ? 1 : 0), y + i, '#4c361f');
      y += len + 1 + Math.floor(rng() * 2);
    }
  }
  for (let i = 0; i < 7; i++) px(ctx, Math.floor(rng() * 15), Math.floor(rng() * 15), '#94734a', 1, 1 + Math.floor(rng() * 3));
}

function logTop(ctx, rng) {
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const border = x === 0 || y === 0 || x === 15 || y === 15;
      if (border) { px(ctx, x, y, pick(rng, ['#5c4328', '#6b4f2f', '#755733'])); continue; }
      const dx = x - 7.5, dy = y - 7.5;
      const d = Math.sqrt(dx * dx + dy * dy);
      const ring = Math.floor(d + 0.3) % 2;
      let c = ring === 0 ? '#b28c56' : '#987343';
      if (d < 1.2) c = '#7f5f38';
      if (rng() < 0.16) c = shade(c, 0.93);
      px(ctx, x, y, c);
    }
  }
}

function leavesTile(ctx, rng) {
  const greens = ['#3f7e28', '#4b902f', '#357023', '#58a03b', '#2e641d', '#63ab43'];
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const r = rng();
      if (r < 0.16) continue; // transparent hole
      px(ctx, x, y, pick(rng, greens));
    }
  }
  for (let i = 0; i < 16; i++) {
    const x = Math.floor(rng() * 15), y = Math.floor(rng() * 15);
    if (rng() < 0.6) px(ctx, x, y, pick(rng, ['#70b84c', '#2a5c1a']));
  }
}

function sandTile(ctx, rng) {
  noisy(ctx, rng, SAND, [0.28, 0.2, 0.17, 0.2, 0.15]);
  for (let i = 0; i < 6; i++) px(ctx, Math.floor(rng() * 15), Math.floor(rng() * 16), '#c6b678', 2, 1);
}

function gravelTile(ctx, rng) {
  const p = ['#8b8783', '#797572', '#9d9994', '#696561', '#aaa59f', '#726e6a'];
  noisy(ctx, rng, p, [0.22, 0.2, 0.17, 0.14, 0.1, 0.17]);
  for (let i = 0; i < 11; i++) {
    const x = Math.floor(rng() * 14), y = Math.floor(rng() * 14);
    const c = pick(rng, p);
    px(ctx, x, y, shade(c, 1.12), 2, 1);
    px(ctx, x + 1, y + 1, shade(c, 0.82), 2, 1);
    px(ctx, x, y + 2, shade(c, 0.72), 1, 1);
  }
}

function oreTile(ctx, rng, palette, count = 6) {
  stoneBase(ctx, rng);
  // little specks of darker/lighter rock
  for (let i = 0; i < count; i++) {
    const cx = 2 + Math.floor(rng() * 11), cy = 2 + Math.floor(rng() * 11);
    const [hi, base, light, dark] = palette;
    px(ctx, cx, cy, base, 2, 2);
    px(ctx, cx + 1, cy, light, 1, 1);
    px(ctx, cx, cy + 2, dark, 2, 1);
    if (rng() < 0.6) px(ctx, cx + 2, cy + 1, base, 1, 2);
    if (rng() < 0.4) px(ctx, cx - 1, cy + 1, hi, 1, 1);
  }
  for (let i = 0; i < 5; i++) px(ctx, Math.floor(rng() * 16), Math.floor(rng() * 16), palette[2]);
}

function woolTile(ctx, rng, color) {
  const base = WOOL_HEX[color];
  const cols = [base, shade(base, 0.94), shade(base, 1.06), shade(base, 0.88)];
  noisy(ctx, rng, cols, [0.46, 0.22, 0.2, 0.12]);
  for (let y = 0; y < 16; y += 4) {
    for (let x = 0; x < 16; x++) {
      if (rng() < 0.5) px(ctx, x, y + 1, shade(base, 0.9));
      if (rng() < 0.35) px(ctx, (x + 2) % 16, y + 3, shade(base, 1.08));
    }
  }
}

function metalBlock(ctx, rng, dark, base, light, shine, border) {
  px(ctx, 0, 0, border, 16, 16);
  px(ctx, 1, 1, base, 14, 14);
  px(ctx, 1, 1, light, 14, 2);
  px(ctx, 1, 1, light, 2, 14);
  px(ctx, 1, 13, dark, 14, 2);
  px(ctx, 13, 1, dark, 2, 14);
  px(ctx, 3, 3, base, 10, 10);
  px(ctx, 3, 3, dark, 10, 1);
  px(ctx, 3, 3, dark, 1, 10);
  px(ctx, 3, 12, light, 10, 1);
  px(ctx, 12, 3, light, 1, 10);
  for (let i = 0; i < 5; i++) px(ctx, 5 + i, 5 + i, shine, 2, 2);
  for (let i = 0; i < 4; i++) px(ctx, 10 - i, 5 + i, mix(base, light, 0.4), 2, 1);
}

function furnaceFront(ctx, rng, lit) {
  stoneBase(ctx, rng);
  px(ctx, 0, 0, '#5a5a5a', 16, 1);
  px(ctx, 0, 15, '#5a5a5a', 16, 1);
  px(ctx, 0, 0, '#5a5a5a', 1, 16);
  px(ctx, 15, 0, '#5a5a5a', 1, 16);
  px(ctx, 1, 1, '#989898', 14, 1);
  // upper vents
  px(ctx, 3, 3, '#4b4b4b', 10, 1);
  px(ctx, 4, 4, '#666666', 8, 1);
  // firebox arch
  px(ctx, 3, 7, '#3b3b3b', 10, 2);
  px(ctx, 2, 8, '#3b3b3b', 12, 2);
  px(ctx, 2, 9, '#171717', 12, 6);
  px(ctx, 1, 9, '#4c4c4c', 1, 6);
  px(ctx, 14, 9, '#4c4c4c', 1, 6);
  if (lit) {
    const fire = ['#ffce3a', '#ff9f1f', '#ff6b1a', '#ffe878', '#d94312'];
    for (let y = 9; y < 15; y++) for (let x = 3; x < 13; x++) {
      if (rng() < (y < 11 ? 0.45 : 0.85)) px(ctx, x, y, pick(rng, fire));
    }
    px(ctx, 5, 11, '#fff3a6', 2, 3);
    px(ctx, 9, 10, '#ffe878', 2, 3);
  } else {
    for (let y = 11; y < 15; y++) for (let x = 3; x < 13; x++) {
      if (rng() < 0.35) px(ctx, x, y, '#242424');
    }
  }
  px(ctx, 5, 9, '#3a3a3a', 1, 6);
  px(ctx, 10, 9, '#3a3a3a', 1, 6);
  px(ctx, 3, 11, '#4a4a4a', 10, 1);
}

function furnaceSide(ctx, rng) {
  stoneBase(ctx, rng);
  px(ctx, 0, 0, '#5b5b5b', 16, 1);
  px(ctx, 0, 7, '#5b5b5b', 16, 1);
  px(ctx, 0, 15, '#5b5b5b', 16, 1);
  px(ctx, 0, 1, '#979797', 16, 1);
  px(ctx, 0, 8, '#979797', 16, 1);
  px(ctx, 7, 1, '#5b5b5b', 1, 6);
  px(ctx, 3, 8, '#5b5b5b', 1, 7);
  px(ctx, 12, 8, '#5b5b5b', 1, 7);
}

function brickTile(ctx, rng) {
  px(ctx, 0, 0, '#b5ad9f', 16, 16);
  const cols = ['#9c4c3b', '#a65342', '#924435', '#a04f3e'];
  for (let row = 0; row < 4; row++) {
    const y = row * 4;
    const offset = row % 2 === 0 ? 0 : 4;
    for (let bx = -4; bx < 16; bx += 8) {
      const x0 = bx + offset;
      const base = pick(rng, cols);
      for (let yy = y; yy < y + 3; yy++) {
        for (let xx = x0; xx < x0 + 7; xx++) {
          if (xx < 0 || xx > 15) continue;
          if (xx === x0 || yy === y) { px(ctx, xx, yy, shade(base, 1.14)); continue; }
          px(ctx, xx, yy, rng() < 0.2 ? shade(base, 0.9) : base);
        }
      }
    }
  }
}

function bookshelfTile(ctx, rng) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, '#3d2b1a');
  const bookCols = ['#8c2b2b', '#2f558c', '#3d7a3a', '#a58a32', '#6f3c86', '#2e7b7b', '#a85a2b', '#b9b0a2'];
  for (let shelf = 0; shelf < 2; shelf++) {
    const y0 = shelf === 0 ? 1 : 8;
    let x = 1;
    while (x < 15) {
      const w = 1 + Math.floor(rng() * 2);
      const h = 5 + Math.floor(rng() * 2);
      const c = pick(rng, bookCols);
      if (x + w <= 15) {
        px(ctx, x, y0 + (6 - h), c, w, h);
        px(ctx, x, y0 + (6 - h), shade(c, 1.25), w, 1);
        px(ctx, x, y0 + 5, shade(c, 0.72), w, 1);
      }
      x += w + (rng() < 0.3 ? 1 : 0);
    }
  }
  for (let x = 0; x < 16; x++) {
    px(ctx, x, 0, '#a8834f');
    px(ctx, x, 7, '#8f6d3f');
    px(ctx, x, 15, '#8f6d3f');
  }
  px(ctx, 0, 0, '#6f5230', 16, 1);
  px(ctx, 0, 7, '#6f5230', 16, 1);
  px(ctx, 0, 15, '#6f5230', 16, 1);
  px(ctx, 0, 0, '#6f5230', 1, 16);
  px(ctx, 15, 0, '#6f5230', 1, 16);
}

function craftingTableTop(ctx, rng) {
  planksTile(ctx, rng);
  px(ctx, 0, 0, '#5b3f20', 16, 1);
  px(ctx, 0, 15, '#5b3f20', 16, 1);
  px(ctx, 0, 0, '#5b3f20', 1, 16);
  px(ctx, 15, 0, '#5b3f20', 1, 16);
  px(ctx, 4, 1, '#60431f', 1, 14);
  px(ctx, 11, 1, '#60431f', 1, 14);
  px(ctx, 1, 4, '#60431f', 14, 1);
  px(ctx, 1, 11, '#60431f', 14, 1);
  // tiny tool pattern
  px(ctx, 2, 2, '#d4d0c8', 2, 1); px(ctx, 2, 2, '#6a4a24', 1, 2);
  px(ctx, 7, 6, '#8a8a8a', 3, 1); px(ctx, 8, 7, '#6a4a24', 1, 3);
  px(ctx, 12, 2, '#b8894f', 2, 2);
}

function craftingTableSide(ctx, rng) {
  planksTile(ctx, rng);
  px(ctx, 0, 0, '#5b3f20', 16, 1);
  px(ctx, 0, 15, '#5b3f20', 16, 1);
  px(ctx, 0, 0, '#5b3f20', 1, 16);
  px(ctx, 15, 0, '#5b3f20', 1, 16);
  px(ctx, 0, 5, '#60431f', 16, 1);
  // saw hanging
  px(ctx, 3, 7, '#c9c9c9', 4, 1);
  px(ctx, 4, 8, '#b0b0b0', 3, 1);
  px(ctx, 5, 9, '#8a8a8a', 1, 2);
  px(ctx, 6, 10, '#6a4a24', 1, 3);
  // hammer
  px(ctx, 10, 7, '#989898', 3, 2);
  px(ctx, 11, 9, '#6a4a24', 1, 4);
  px(ctx, 9, 13, '#5b3f20', 2, 1);
}

function chest(ctx, rng, top) {
  if (top) {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, ['#a9783c', '#a07036', '#b58445', '#9a6b32']));
    px(ctx, 0, 0, '#5a3a1c', 16, 1); px(ctx, 0, 15, '#5a3a1c', 16, 1);
    px(ctx, 0, 0, '#5a3a1c', 1, 16); px(ctx, 15, 0, '#5a3a1c', 1, 16);
    px(ctx, 2, 2, '#8c602d', 12, 1); px(ctx, 2, 2, '#8c602d', 1, 11);
    px(ctx, 2, 13, '#c69455', 12, 1); px(ctx, 13, 2, '#c69455', 1, 11);
    for (let i = 0; i < 8; i++) px(ctx, 3 + Math.floor(rng() * 10), 4 + Math.floor(rng() * 8), '#8f642f', 2, 1);
  } else {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, ['#a9783c', '#a07036', '#b58445', '#9a6b32']));
    px(ctx, 0, 0, '#5a3a1c', 16, 1); px(ctx, 0, 15, '#5a3a1c', 16, 1);
    px(ctx, 0, 0, '#5a3a1c', 1, 16); px(ctx, 15, 0, '#5a3a1c', 1, 16);
    px(ctx, 0, 4, '#3d2711', 16, 1);
    px(ctx, 0, 5, '#5a3a1c', 16, 1);
    px(ctx, 2, 1, '#c69455', 12, 1);
    px(ctx, 1, 7, '#6f4a22', 14, 7);
    px(ctx, 2, 8, '#a9783c', 12, 5);
    px(ctx, 6, 5, '#5a3a1c', 4, 5);
    px(ctx, 7, 6, '#e3c345', 2, 3);
    px(ctx, 7, 6, '#fff08a', 1, 1);
  }
}

function jukeboxSide(ctx, rng) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, ['#5b3d23', '#644428', '#53361e', '#6c4a2c']));
  px(ctx, 0, 0, '#2e1d0e', 16, 1); px(ctx, 0, 15, '#2e1d0e', 16, 1);
  px(ctx, 0, 0, '#2e1d0e', 1, 16); px(ctx, 15, 0, '#2e1d0e', 1, 16);
  px(ctx, 2, 2, '#3a2614', 12, 1); px(ctx, 2, 13, '#3a2614', 12, 1);
  px(ctx, 2, 2, '#3a2614', 1, 12); px(ctx, 13, 2, '#3a2614', 1, 12);
  px(ctx, 6, 6, '#c79a45', 4, 4);
  px(ctx, 7, 7, '#e8c661', 2, 2);
  px(ctx, 4, 7, '#8a6531', 2, 2); px(ctx, 10, 7, '#8a6531', 2, 2);
}

function jukeboxTop(ctx, rng) {
  px(ctx, 0, 0, '#2e1d0e', 16, 16);
  for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) {
    const d = Math.hypot(x - 7.5, y - 7.5);
    let c = '#3b2c20';
    if (d < 6) c = Math.floor(d) % 2 === 0 ? '#1c1715' : '#2d2623';
    if (d < 1.8) c = '#c46b2c';
    if (d < 0.8) c = '#1a1412';
    px(ctx, x, y, c);
  }
  px(ctx, 1, 1, '#5b3d23', 14, 1);
}

function tntLabel(ctx) {
  // "TNT" in 3x5 pixel letters on a white band
  px(ctx, 0, 4, '#e8e4d8', 16, 8);
  px(ctx, 0, 4, '#f5f1e6', 16, 1);
  px(ctx, 0, 11, '#b8b3a6', 16, 1);
  const B = '#161616';
  // T
  px(ctx, 2, 6, B, 3, 1); px(ctx, 3, 7, B, 1, 3);
  // N
  px(ctx, 6, 6, B, 1, 4); px(ctx, 7, 7, B, 1, 1); px(ctx, 8, 8, B, 1, 1); px(ctx, 9, 6, B, 1, 4);
  // T
  px(ctx, 11, 6, B, 3, 1); px(ctx, 12, 7, B, 1, 3);
}

function tntSide(ctx, rng) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, ['#c83327', '#bd2e22', '#d23b2e', '#b62a20']));
  px(ctx, 0, 0, '#8e2118', 16, 1); px(ctx, 0, 15, '#8e2118', 16, 1);
  px(ctx, 0, 1, '#e25748', 16, 1);
  for (let x = 0; x < 16; x += 4) px(ctx, x, 0, '#a8271d', 1, 16);
  tntLabel(ctx);
}

function tntTop(ctx, rng) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, ['#c83327', '#bd2e22', '#d23b2e', '#b62a20']));
  px(ctx, 0, 0, '#8e2118', 16, 1); px(ctx, 0, 15, '#8e2118', 16, 1); px(ctx, 0, 0, '#8e2118', 1, 16); px(ctx, 15, 0, '#8e2118', 1, 16);
  // concentric square fuse pattern
  px(ctx, 3, 3, '#2a2420', 10, 1); px(ctx, 3, 12, '#2a2420', 10, 1); px(ctx, 3, 3, '#2a2420', 1, 10); px(ctx, 12, 3, '#2a2420', 1, 10);
  px(ctx, 5, 5, '#e8e4d8', 6, 6);
  px(ctx, 7, 6, '#3a3128', 2, 4);
  px(ctx, 8, 5, '#6d6152', 1, 2);
}

function tntBottom(ctx, rng) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, ['#9a281e', '#8f231a', '#a52d22', '#842018']));
  px(ctx, 0, 0, '#6d1912', 16, 1); px(ctx, 0, 15, '#6d1912', 16, 1); px(ctx, 0, 0, '#6d1912', 1, 16); px(ctx, 15, 0, '#6d1912', 1, 16);
  px(ctx, 3, 3, '#6d1912', 10, 1); px(ctx, 3, 12, '#6d1912', 10, 1); px(ctx, 3, 3, '#6d1912', 1, 10); px(ctx, 12, 3, '#6d1912', 1, 10);
}

function pumpkinBase(ctx, rng) {
  const cols = ['#d9791f', '#cf6f18', '#e4882c', '#c36414'];
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, cols));
  [2, 7, 12].forEach((x) => { px(ctx, x, 0, '#a04e0f', 1, 16); px(ctx, x + 1, 0, '#ed9a3c', 1, 16); });
  px(ctx, 0, 0, '#a04e0f', 16, 1); px(ctx, 0, 15, '#7e3a0a', 16, 1);
  px(ctx, 0, 0, '#a04e0f', 1, 16); px(ctx, 15, 0, '#a04e0f', 1, 16);
}

function pumpkinFace(ctx, rng, lit) {
  pumpkinBase(ctx, rng);
  const dark = lit ? '#ffe066' : '#3a1c06';
  const glow = lit ? '#fff5b0' : '#2a1304';
  // eyes (triangles)
  for (let i = 0; i < 3; i++) {
    px(ctx, 3 + i, 5 + i, dark, 3 - i * 0 + 1, 1);
    px(ctx, 10 + i, 5 + i, dark, 3 - i * 0 + 1, 1);
  }
  px(ctx, 3, 4, dark, 3, 2); px(ctx, 10, 4, dark, 3, 2);
  px(ctx, 4, 5, glow, 2, 1); px(ctx, 11, 5, glow, 2, 1);
  // nose
  px(ctx, 7, 8, dark, 2, 2);
  px(ctx, 7, 8, glow, 1, 1);
  // jagged mouth
  px(ctx, 3, 11, dark, 10, 2);
  px(ctx, 4, 10, dark, 2, 1); px(ctx, 7, 10, dark, 2, 1); px(ctx, 10, 10, dark, 2, 1);
  px(ctx, 5, 13, dark, 2, 1); px(ctx, 9, 13, dark, 2, 1);
  px(ctx, 5, 11, glow, 1, 1); px(ctx, 10, 11, glow, 1, 1);
}

function cakeTop(ctx, rng) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, ['#f1ece2', '#f7f3ea', '#e8e1d4', '#fbf8f1']));
  px(ctx, 0, 0, '#d9cfc0', 16, 1); px(ctx, 0, 15, '#cdbfae', 16, 1); px(ctx, 0, 0, '#d9cfc0', 1, 16); px(ctx, 15, 0, '#c3b5a4', 1, 16);
  const berries = [[3, 3], [11, 4], [6, 10], [12, 11], [4, 12]];
  for (const [x, y] of berries) {
    px(ctx, x, y, '#c92c2c', 2, 2);
    px(ctx, x, y, '#f0605a', 1, 1);
    px(ctx, x + 1, y + 1, '#8f1b1b', 1, 1);
  }
  for (let i = 0; i < 7; i++) px(ctx, 2 + Math.floor(rng() * 12), 2 + Math.floor(rng() * 12), '#e2d5c4', 2, 1);
}

function cakeSide(ctx, rng) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, ['#b9814f', '#ad7746', '#c38b58', '#a56e40']));
  for (let x = 0; x < 16; x++) {
    px(ctx, x, 0, '#f6f1e8'); px(ctx, x, 1, '#f1ece2'); px(ctx, x, 2, '#e9e2d6');
    const drip = (x * 7 + 3) % 5 === 0 ? 3 : (x * 3) % 4 === 0 ? 1 : 0;
    for (let d = 0; d <= drip; d++) px(ctx, x, 3 + d, '#f1ece2');
  }
  for (let x = 0; x < 16; x++) if (rng() < 0.35) px(ctx, x, 8 + Math.floor(rng() * 3), '#8e5c34');
  px(ctx, 0, 15, '#7f512e', 16, 1);
}

function glowstone(ctx, rng) {
  noisy(ctx, rng, ['#8f6b2d', '#6f5324', '#a37b35', '#60461d'], [0.4, 0.25, 0.2, 0.15]);
  for (let i = 0; i < 15; i++) {
    const x = 1 + Math.floor(rng() * 13), y = 1 + Math.floor(rng() * 13);
    const c = pick(rng, ['#ffd94a', '#ffe878', '#f5b62e', '#fff2a8']);
    px(ctx, x, y, c, 2, 2);
    if (rng() < 0.5) px(ctx, x + 1, y + 1, '#fff2a8', 1, 1);
    px(ctx, x, y + 2, '#c48f2d', 2, 1);
  }
}

function plasma(ctx, rng, colors) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const c = colors[(Math.floor(x / 3) + Math.floor(y / 3) + Math.floor(rng() * 2)) % colors.length];
    px(ctx, x, y, c);
  }
  for (let i = 0; i < 8; i++) px(ctx, Math.floor(rng() * 15), Math.floor(rng() * 16), colors[colors.length - 1], 2 + Math.floor(rng() * 2), 1);
}

function netherrack(ctx, rng) {
  noisy(ctx, rng, ['#6f2b2b', '#7c3434', '#5b2222', '#873b39', '#652828'], [0.25, 0.25, 0.2, 0.15, 0.15]);
  for (let i = 0; i < 8; i++) {
    const x = Math.floor(rng() * 14), y = Math.floor(rng() * 16);
    px(ctx, x, y, '#4b1b1c', 2 + Math.floor(rng() * 3), 1);
    px(ctx, x + 1, y + 1, '#9a4a44', 1, 1);
  }
}

function soulSand(ctx, rng) {
  noisy(ctx, rng, ['#5b4136', '#4c352c', '#674b3e', '#533a30'], [0.3, 0.25, 0.25, 0.2]);
  const faces = [[3, 3], [10, 8], [6, 11]];
  for (const [x, y] of faces) {
    px(ctx, x - 1, y - 1, '#3c2922', 4, 4);
    px(ctx, x, y, '#2d1e18', 1, 1); px(ctx, x + 2, y, '#2d1e18', 1, 1);
    px(ctx, x + 1, y + 2, '#2d1e18', 1, 1);
  }
}

function iceTile(ctx, rng) {
  noisy(ctx, rng, ['#9ed3f2', '#a9daf6', '#93caec', '#b4e1f8'], [0.3, 0.25, 0.25, 0.2]);
  for (let i = 0; i < 4; i++) {
    px(ctx, 2 + i * 3, 2 + i * 2, '#e2f6ff', 2 + (i % 2), 1);
    px(ctx, 1 + i * 3, 11 - i, '#7cb8de', 3, 1);
  }
  px(ctx, 0, 0, '#d4effc', 16, 1);
  px(ctx, 12, 4, '#eafaff', 1, 7);
}

function cactusSide(ctx, rng) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, ['#3f7a2e', '#478733', '#387026', '#4c8d37']));
  for (const x of [0, 4, 8, 12, 15]) {
    for (let y = 0; y < 16; y++) px(ctx, x, y, '#2f6322');
    for (let y = 0; y < 16; y++) if ((y + x) % 3 === 0) px(ctx, Math.min(15, x + 1), y, '#5a9c41');
  }
  for (let i = 0; i < 9; i++) {
    const x = 1 + Math.floor(rng() * 13), y = Math.floor(rng() * 16);
    px(ctx, x, y, '#d7dfa1', 1, 1);
    if (x + 1 < 16) px(ctx, x + 1, y, '#223f1b', 1, 1);
  }
  px(ctx, 0, 0, '#2a571e', 16, 1); px(ctx, 0, 15, '#2a571e', 16, 1);
}

function cactusTop(ctx, rng) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const edge = x === 0 || y === 0 || x === 15 || y === 15;
    const inner = x === 3 || y === 3 || x === 12 || y === 12;
    px(ctx, x, y, edge ? '#2f6322' : inner ? '#2c5c20' : pick(rng, ['#4c8d37', '#559a3f', '#448233']));
  }
  px(ctx, 6, 6, '#7bb55b', 4, 4);
  px(ctx, 7, 7, '#93c76d', 2, 2);
  for (const [x, y] of [[2, 5], [5, 2], [13, 6], [6, 13], [10, 10]]) px(ctx, x, y, '#d7dfa1');
}

function clayTile(ctx, rng) {
  noisy(ctx, rng, ['#9ca4b0', '#959da9', '#a4acb7', '#8f98a4'], [0.3, 0.25, 0.25, 0.2]);
  for (let i = 0; i < 7; i++) {
    const x = Math.floor(rng() * 13), y = Math.floor(rng() * 14);
    px(ctx, x, y, '#aab2bd', 3, 1);
    px(ctx, x + 1, y + 2, '#858e9a', 2, 1);
  }
}

function woolColorTile(ctx, rng, color) { woolTile(ctx, rng, color); }

function slabTile(ctx, rng) {
  stoneBase(ctx, rng);
  px(ctx, 0, 0, '#9a9a9a', 16, 1);
  px(ctx, 0, 1, '#858585', 16, 1);
  px(ctx, 0, 7, '#5f5f5f', 16, 1);
  px(ctx, 0, 8, '#919191', 16, 1);
  px(ctx, 0, 15, '#5c5c5c', 16, 1);
  px(ctx, 0, 0, '#6a6a6a', 1, 16); px(ctx, 15, 0, '#6a6a6a', 1, 16);
}

function farmlandTile(ctx, rng) {
  noisy(ctx, rng, ['#5b3d25', '#523620', '#66452b', '#4b301c'], [0.32, 0.25, 0.25, 0.18]);
  for (const y of [2, 6, 10, 14]) {
    px(ctx, 0, y, '#3d2818', 16, 1);
    px(ctx, 0, y + 1, '#76512f', 16, 1);
  }
  for (let i = 0; i < 10; i++) px(ctx, Math.floor(rng() * 14), Math.floor(rng() * 16), '#7e5834', 2, 1);
}

function crossPlant(ctx, rng, kind) {
  const stem = '#4b7e2c', stemDark = '#355e1e', stemLight = '#66a03c';
  if (kind === 'dandelion') {
    for (let y = 7; y < 16; y++) px(ctx, 7, y, y % 2 ? stem : stemLight, 2, 1);
    px(ctx, 5, 12, stem, 3, 1); px(ctx, 8, 11, stemLight, 3, 1);
    px(ctx, 6, 3, '#f6d93a', 4, 3); px(ctx, 5, 4, '#f6d93a', 6, 1);
    px(ctx, 7, 2, '#ffe96b', 2, 1); px(ctx, 8, 4, '#d8a51c', 1, 2); px(ctx, 6, 5, '#ffe96b', 2, 1);
    px(ctx, 6, 3, '#fff59a', 1, 1);
  } else if (kind === 'rose') {
    for (let y = 7; y < 16; y++) px(ctx, 7, y, y % 2 ? stem : stemLight, 2, 1);
    px(ctx, 5, 11, stem, 3, 1); px(ctx, 8, 12, stem, 3, 1); px(ctx, 4, 10, stemLight, 2, 1);
    px(ctx, 6, 3, '#c72525', 4, 4); px(ctx, 5, 4, '#d93434', 6, 2); px(ctx, 7, 2, '#e34a4a', 2, 1);
    px(ctx, 7, 4, '#7f1414', 2, 2); px(ctx, 8, 3, '#ff6a6a', 1, 1);
  } else if (kind === 'brown_mushroom' || kind === 'red_mushroom') {
    const cap = kind === 'red_mushroom' ? '#c62b26' : '#8a5a35';
    for (let y = 10; y < 16; y++) px(ctx, 7, y, '#d5c7a8', 2, 1);
    px(ctx, 6, 10, '#bfae8d', 1, 6);
    px(ctx, 4, 6, cap, 8, 3); px(ctx, 3, 7, cap, 10, 2); px(ctx, 5, 5, cap, 6, 1);
    px(ctx, 5, 5, shade(cap, 1.25), 5, 1); px(ctx, 3, 8, shade(cap, 0.75), 10, 1);
    if (kind === 'red_mushroom') {
      for (const [x, y] of [[5, 7], [9, 6], [8, 8], [11, 7], [6, 8]]) px(ctx, x, y, '#f2e7db', 1, 1);
    } else {
      px(ctx, 6, 6, '#a9774e', 2, 1); px(ctx, 9, 8, '#6e4527', 2, 1);
    }
  } else if (kind === 'sapling') {
    for (let y = 8; y < 16; y++) px(ctx, 7, y, '#6b4b2b', 2, 1);
    px(ctx, 5, 7, '#5c90d2' && '#5a9a3a', 6, 4); px(ctx, 4, 8, '#3f7c2a', 8, 3); px(ctx, 6, 5, '#4f9436', 4, 2);
    px(ctx, 7, 4, '#63ad47', 2, 2); px(ctx, 5, 9, '#2f6620', 2, 1); px(ctx, 9, 7, '#6fba52', 2, 1);
    px(ctx, 3, 9, '#3b7327', 2, 2); px(ctx, 11, 8, '#447f2d', 2, 2);
  } else if (kind === 'tall_grass') {
    const blades = [[3, 8], [5, 5], [7, 3], [9, 6], [11, 4], [12, 9], [6, 10], [10, 11]];
    for (const [x, top] of blades) {
      for (let y = top; y < 16; y++) {
        const c = (x + y) % 3 === 0 ? stemDark : (x + y) % 3 === 1 ? stem : stemLight;
        px(ctx, x + (y < top + 2 && x % 2 === 0 ? 1 : 0), y, c);
      }
    }
  } else if (kind === 'dead_bush') {
    const b = '#7b5a35', d = '#5a3f22', l = '#96734a';
    const branches = [[7, 14], [7, 12], [7, 10], [7, 8], [7, 6], [6, 11], [5, 9], [4, 8], [8, 12], [9, 10], [10, 8], [11, 7], [8, 7], [9, 5], [6, 5], [5, 4]];
    for (const [x, y] of branches) px(ctx, x, y, (x + y) % 2 ? b : l);
    px(ctx, 7, 14, d, 1, 2); px(ctx, 5, 9, d, 2, 1); px(ctx, 10, 8, d, 2, 1);
  }
}

function tilePainter(name, ctx, rng) {
  switch (name) {
    case 'stone': stoneBase(ctx, rng); break;
    case 'dirt': dirtTile(ctx, rng); break;
    case 'grass_top': noisy(ctx, rng, GRASS, [0.24, 0.23, 0.2, 0.15, 0.1, 0.08]); for (let i = 0; i < 5; i++) px(ctx, Math.floor(rng() * 15), Math.floor(rng() * 16), '#7cbd4f', 2, 1); break;
    case 'grass_side': {
      dirtTile(ctx, rng);
      for (let x = 0; x < 16; x++) {
        const depth = 2 + ((x * 5 + Math.floor(rng() * 2)) % 3);
        for (let y = 0; y < depth; y++) px(ctx, x, y, pick(rng, GRASS));
        px(ctx, x, depth, pick(rng, ['#4f8a2d', '#579531', '#3f7824']));
      }
      break;
    }
    case 'cobblestone': cobbleTile(ctx, rng, false); break;
    case 'mossy_cobblestone': cobbleTile(ctx, rng, true); break;
    case 'planks': planksTile(ctx, rng); break;
    case 'bedrock': noisy(ctx, rng, ['#2a2a2a', '#383838', '#444444', '#1f1f1f', '#555555'], [0.24, 0.24, 0.18, 0.2, 0.14]); for (let i = 0; i < 8; i++) px(ctx, Math.floor(rng() * 14), Math.floor(rng() * 14), pick(rng, ['#4f4f4f', '#171717', '#606060']), 2, 2); break;
    case 'water': noisy(ctx, rng, ['#3271d2', '#3a7ddd', '#2b65c1', '#4287e6'], [0.3, 0.25, 0.25, 0.2]); for (let i = 0; i < 7; i++) px(ctx, Math.floor(rng() * 10), Math.floor(rng() * 16), '#63a0f2', 4 + Math.floor(rng() * 3), 1); for (let i = 0; i < 5; i++) px(ctx, Math.floor(rng() * 12), Math.floor(rng() * 16), '#2458ad', 3, 1); break;
    case 'lava': noisy(ctx, rng, ['#d9541e', '#c94016', '#e86625', '#b23311'], [0.3, 0.25, 0.25, 0.2]); for (let i = 0; i < 8; i++) { const x = Math.floor(rng() * 12), y = Math.floor(rng() * 14); px(ctx, x, y, pick(rng, ['#f7c338', '#ffd95a', '#f08a24']), 2 + Math.floor(rng() * 3), 2); px(ctx, x + 1, y, '#fff09a', 1, 1); } break;
    case 'sand': sandTile(ctx, rng); break;
    case 'gravel': gravelTile(ctx, rng); break;
    case 'log_side': logSide(ctx, rng); break;
    case 'log_top': logTop(ctx, rng); break;
    case 'leaves': leavesTile(ctx, rng); break;
    case 'sponge': noisy(ctx, rng, ['#c6b236', '#bfa92f', '#cdb941', '#b59f2a'], [0.3, 0.25, 0.25, 0.2]); for (let i = 0; i < 12; i++) { const x = 1 + Math.floor(rng() * 12), y = 1 + Math.floor(rng() * 12); px(ctx, x, y, '#9a8423', 2, 2); px(ctx, x, y, '#7e6b1a', 1, 1); } break;
    case 'glass': {
      for (let i = 0; i < 16; i++) {
        px(ctx, i, 0, '#d9f4f6'); px(ctx, i, 15, '#a7d2d6');
        px(ctx, 0, i, '#c9ebee'); px(ctx, 15, i, '#a7d2d6');
      }
      px(ctx, 2, 2, '#f2ffff', 1, 1); px(ctx, 3, 3, '#f2ffff', 1, 1); px(ctx, 4, 4, '#d9f4f6', 1, 1);
      px(ctx, 11, 11, '#e8ffff', 2, 1); px(ctx, 12, 12, '#bfe4e7', 1, 1);
      px(ctx, 2, 13, '#bfe4e7', 2, 1); px(ctx, 13, 2, '#bfe4e7', 1, 2);
      break;
    }
    case 'sandstone_top': noisy(ctx, rng, ['#e1d59f', '#d9cc94', '#e7dcaa', '#d4c68d'], [0.3, 0.25, 0.25, 0.2]); for (let i = 0; i < 4; i++) px(ctx, Math.floor(rng() * 12), Math.floor(rng() * 14), '#cfc186', 3, 1); break;
    case 'sandstone_side': {
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(ctx, x, y, pick(rng, ['#d8cb92', '#d1c389', '#dfd39d', '#cbbc82']));
      px(ctx, 0, 0, '#efe5b6', 16, 2); px(ctx, 0, 2, '#e2d6a1', 16, 1);
      px(ctx, 0, 3, '#b8a974', 16, 1); px(ctx, 0, 4, '#d4c68d', 16, 1);
      px(ctx, 0, 12, '#c1b37d', 16, 1); px(ctx, 0, 13, '#b3a46e', 16, 1); px(ctx, 0, 14, '#d8cb92', 16, 1); px(ctx, 0, 15, '#b9aa74', 16, 1);
      for (let i = 0; i < 6; i++) px(ctx, Math.floor(rng() * 14), 5 + Math.floor(rng() * 6), '#c3b47d', 2, 1);
      break;
    }
    case 'sandstone_bottom': noisy(ctx, rng, ['#cfc188', '#c5b67d', '#d6c992', '#bdae76'], [0.3, 0.25, 0.25, 0.2]); break;
    case 'gold_block': metalBlock(ctx, rng, '#c99d1d', '#f2cd37', '#ffe873', '#fff6b0', '#8c6a0f'); break;
    case 'iron_block': metalBlock(ctx, rng, '#a9a9a9', '#d6d6d6', '#efefef', '#ffffff', '#6e6e6e'); break;
    case 'diamond_block': metalBlock(ctx, rng, '#33afa7', '#5ce1d5', '#9cf5ed', '#e0fffc', '#1f7f7a'); break;
    case 'stone_slab': slabTile(ctx, rng); break;
    case 'bricks': brickTile(ctx, rng); break;
    case 'tnt_side': tntSide(ctx, rng); break;
    case 'tnt_top': tntTop(ctx, rng); break;
    case 'tnt_bottom': tntBottom(ctx, rng); break;
    case 'bookshelf': bookshelfTile(ctx, rng); break;
    case 'obsidian': noisy(ctx, rng, ['#120e1d', '#1a142b', '#241b3b', '#0c0914', '#2d2148'], [0.28, 0.24, 0.2, 0.16, 0.12]); for (let i = 0; i < 8; i++) px(ctx, Math.floor(rng() * 14), Math.floor(rng() * 16), pick(rng, ['#3a2a5e', '#4a3875', '#281d46']), 2, 1); break;
    case 'torch': {
      for (let y = 6; y < 16; y++) { px(ctx, 7, y, '#7f5a32'); px(ctx, 8, y, '#5f4224'); }
      px(ctx, 6, 3, '#ffd75a', 4, 3); px(ctx, 7, 2, '#fff2a0', 2, 1); px(ctx, 5, 4, '#f0a12c', 1, 2); px(ctx, 10, 4, '#f0a12c', 1, 2); px(ctx, 7, 4, '#fff7c2', 2, 2); px(ctx, 6, 6, '#d97a1c', 4, 1);
      px(ctx, 7, 6, '#5f4224', 2, 1);
      break;
    }
    case 'chest_top': chest(ctx, rng, true); break;
    case 'chest_side': chest(ctx, rng, false); break;
    case 'crafting_table_top': craftingTableTop(ctx, rng); break;
    case 'crafting_table_side': craftingTableSide(ctx, rng); break;
    case 'farmland': farmlandTile(ctx, rng); break;
    case 'furnace_top': stoneBase(ctx, rng); px(ctx, 0, 0, '#5a5a5a', 16, 1); px(ctx, 0, 15, '#5a5a5a', 16, 1); px(ctx, 0, 0, '#5a5a5a', 1, 16); px(ctx, 15, 0, '#5a5a5a', 1, 16); px(ctx, 3, 3, '#595959', 10, 10); px(ctx, 4, 4, '#6f6f6f', 8, 8); px(ctx, 6, 6, '#4e4e4e', 4, 4); px(ctx, 7, 7, '#8a8a8a', 2, 2); break;
    case 'furnace_side': furnaceSide(ctx, rng); break;
    case 'furnace_front': furnaceFront(ctx, rng, false); break;
    case 'lit_furnace_front': furnaceFront(ctx, rng, true); break;
    case 'ladder': {
      for (let y = 0; y < 16; y++) { px(ctx, 2, y, '#8b6a3e'); px(ctx, 3, y, '#6d502c'); px(ctx, 12, y, '#8b6a3e'); px(ctx, 13, y, '#6d502c'); }
      for (const y of [2, 7, 12]) { px(ctx, 2, y, '#a07d4d', 12, 2); px(ctx, 2, y + 1, '#6d502c', 12, 1); }
      break;
    }
    case 'rail': {
      for (let y = 0; y < 16; y++) { px(ctx, 5, y, '#a9a9a9'); px(ctx, 6, y, '#6e6e6e'); px(ctx, 10, y, '#a9a9a9'); px(ctx, 11, y, '#6e6e6e'); }
      for (const x of [2, 6, 10, 14]) { px(ctx, x, 2, '#8b6a3e', 2, 12); px(ctx, x + 1, 2, '#5f4527', 1, 12); }
      for (const y of [3, 8, 13]) { px(ctx, 0, y, '#9a7745', 16, 2); px(ctx, 0, y + 1, '#5f4527', 16, 1); }
      break;
    }
    case 'snow': noisy(ctx, rng, ['#f3fafc', '#e9f4f8', '#fbfeff', '#deebf1'], [0.35, 0.25, 0.22, 0.18]); for (let i = 0; i < 5; i++) px(ctx, Math.floor(rng() * 13), Math.floor(rng() * 14), '#d3e5ee', 3, 1); break;
    case 'ice': iceTile(ctx, rng); break;
    case 'cactus_side': cactusSide(ctx, rng); break;
    case 'cactus_top': cactusTop(ctx, rng); break;
    case 'clay': clayTile(ctx, rng); break;
    case 'sugar_cane': {
      for (const x of [4, 9]) {
        for (let y = 0; y < 16; y++) { px(ctx, x, y, '#6fb244'); px(ctx, x + 1, y, '#8bc95a'); px(ctx, x + 2, y, '#4c8a2f'); }
        for (const y of [3, 8, 13]) { px(ctx, x, y, '#3e7527', 3, 1); px(ctx, x, y + 1, '#a3d66d', 3, 1); }
      }
      px(ctx, 1, 5, '#5e9e3a', 3, 1); px(ctx, 7, 10, '#4c8a2f', 2, 2); px(ctx, 12, 4, '#7abd4f', 3, 1); px(ctx, 12, 9, '#5e9e3a', 2, 1);
      break;
    }
    case 'jukebox_side': jukeboxSide(ctx, rng); break;
    case 'jukebox_top': jukeboxTop(ctx, rng); break;
    case 'pumpkin_side': pumpkinBase(ctx, rng); break;
    case 'pumpkin_top': {
      pumpkinBase(ctx, rng);
      px(ctx, 7, 5, '#5c4a22', 2, 5); px(ctx, 6, 5, '#75602f', 1, 4); px(ctx, 9, 6, '#423318', 1, 3);
      px(ctx, 4, 3, '#e89a3c', 2, 1); px(ctx, 11, 11, '#a04e0f', 2, 1);
      break;
    }
    case 'pumpkin_front': pumpkinFace(ctx, rng, false); break;
    case 'jack_o_lantern': pumpkinFace(ctx, rng, true); break;
    case 'netherrack': netherrack(ctx, rng); break;
    case 'soul_sand': soulSand(ctx, rng); break;
    case 'glowstone': glowstone(ctx, rng); break;
    case 'portal': {
      const cols = ['#5b1aa5', '#7a2bd0', '#3f0f7d', '#9b4bef', '#26074f'];
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        if (rng() < 0.13) continue;
        const c = cols[(Math.floor(y / 3) + Math.floor(x / 4) + Math.floor(rng() * 2)) % cols.length];
        px(ctx, x, y, c);
      }
      for (let i = 0; i < 8; i++) px(ctx, Math.floor(rng() * 13), Math.floor(rng() * 15), '#c58cff', 2, 1);
      break;
    }
    case 'cake_top': cakeTop(ctx, rng); break;
    case 'cake_side': cakeSide(ctx, rng); break;
    case 'melon_side': {
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const stripe = Math.sin(x * 0.9) > 0.35;
        let c = stripe ? '#4e7d22' : pick(rng, ['#79a83a', '#86b646', '#6f9d33']);
        if (x === 0 || x === 15 || y === 0 || y === 15) c = '#365c17';
        px(ctx, x, y, c);
      }
      for (let i = 0; i < 8; i++) px(ctx, Math.floor(rng() * 15), Math.floor(rng() * 15), '#9bc657', 1, 2);
      break;
    }
    case 'melon_top': {
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const d = Math.hypot(x - 7.5, y - 7.5);
        let c = Math.floor(Math.atan2(y - 7.5, x - 7.5) * 2.5) % 2 === 0 ? '#6f9d33' : '#84b443';
        if (d > 7) c = '#365c17';
        if (d < 1.5) c = '#4e7d22';
        px(ctx, x, y, c);
      }
      break;
    }
    case 'coal_ore': oreTile(ctx, rng, ['#5a5a5a', '#2c2c2c', '#484848', '#171717'], 6); break;
    case 'iron_ore': oreTile(ctx, rng, ['#e6c9b2', '#d0a486', '#efd8c5', '#9f7861'], 6); break;
    case 'gold_ore': oreTile(ctx, rng, ['#fff48a', '#f0cf3a', '#ffe35e', '#b58d1f'], 6); break;
    case 'diamond_ore': oreTile(ctx, rng, ['#b8fff8', '#52e0d2', '#81f0e5', '#219a91'], 5); break;
    case 'lapis_ore': oreTile(ctx, rng, ['#5b82ea', '#2d55c5', '#466fdc', '#1a347f'], 6); break;
    case 'redstone_ore': oreTile(ctx, rng, ['#ff6d62', '#cf2e26', '#ef4b41', '#821611'], 5); break;
    case 'dandelion': crossPlant(ctx, rng, 'dandelion'); break;
    case 'rose': crossPlant(ctx, rng, 'rose'); break;
    case 'brown_mushroom': crossPlant(ctx, rng, 'brown_mushroom'); break;
    case 'red_mushroom': crossPlant(ctx, rng, 'red_mushroom'); break;
    case 'sapling': crossPlant(ctx, rng, 'sapling'); break;
    case 'tall_grass': crossPlant(ctx, rng, 'tall_grass'); break;
    case 'dead_bush': crossPlant(ctx, rng, 'dead_bush'); break;
    default:
      if (name.startsWith('wool_')) woolColorTile(ctx, rng, name.slice(5));
      else { px(ctx, 0, 0, '#ff00ff', 16, 16); }
  }
}

export class Atlas {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = ATLAS_SIZE;
    this.canvas.height = ATLAS_SIZE;
    this.ctx = this.canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.index = new Map();
    TEXTURE_NAMES.forEach((name, i) => {
      if (this.index.has(name)) return;
      this.index.set(name, i);
      const tx = (i % GRID) * TILE;
      const ty = Math.floor(i / GRID) * TILE;
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.rect(tx, ty, TILE, TILE);
      this.ctx.clip();
      this.ctx.translate(tx, ty);
      const rng = mulberry32(hashString(name) ^ 0x5eed1234);
      tilePainter(name, this.ctx, rng);
      this.ctx.restore();
    });
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.needsUpdate = true;
    this._tileCanvases = new Map();
    this._uvCache = new Map();
  }

  getUV(name) {
    let uv = this._uvCache.get(name);
    if (uv) return uv;
    let idx = this.index.get(name);
    if (idx === undefined) idx = 0;
    const tx = idx % GRID;
    const ty = Math.floor(idx / GRID);
    const inset = 0.02 / ATLAS_SIZE;
    uv = {
      u0: (tx * TILE) / ATLAS_SIZE + inset,
      u1: ((tx + 1) * TILE) / ATLAS_SIZE - inset,
      vTop: 1 - (ty * TILE) / ATLAS_SIZE - inset,
      vBottom: 1 - ((ty + 1) * TILE) / ATLAS_SIZE + inset,
    };
    this._uvCache.set(name, uv);
    return uv;
  }

  /** Returns a crisp 16x16 canvas of a tile (used for icons & UI). */
  getTileCanvas(name) {
    let c = this._tileCanvases.get(name);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = TILE;
    c.height = TILE;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    let idx = this.index.get(name);
    if (idx === undefined) idx = 0;
    const tx = (idx % GRID) * TILE;
    const ty = Math.floor(idx / GRID) * TILE;
    g.drawImage(this.canvas, tx, ty, TILE, TILE, 0, 0, TILE, TILE);
    this._tileCanvases.set(name, c);
    return c;
  }

  makeDirtBackground(scale = 4, size = 64) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    const dirt = this.getTileCanvas('dirt');
    for (let y = 0; y < size; y += TILE) for (let x = 0; x < size; x += TILE) g.drawImage(dirt, x, y);
    // darken a touch like classic menu backgrounds
    g.fillStyle = 'rgba(20,14,10,0.32)';
    g.fillRect(0, 0, size, size);
    // scale up with pixelated look
    const out = document.createElement('canvas');
    out.width = size * scale / 4;
    out.height = size * scale / 4;
    const og = out.getContext('2d');
    og.imageSmoothingEnabled = false;
    og.drawImage(c, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  }
}
