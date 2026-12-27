// Generates inventory/block icons, item pixel art and HUD sprites at runtime.

import { BLOCKS, ITEMS, getItemDef, ARMOR_TIER_COLORS, WOOL_HEX } from '../shared/constants.js';
import { hashString, mulberry32 } from '../shared/noise.js';

const TIER_COLORS = {
  wooden: ['#b38a58', '#8f6a3d', '#d4ad7b'],
  stone: ['#a3a3a3', '#7c7c7c', '#c9c9c9'],
  iron: ['#e2e2e2', '#b4b4b4', '#ffffff'],
  golden: ['#f6d53d', '#c59d1a', '#fff09a'],
  diamond: ['#5be8dc', '#2fb5ad', '#b2fff8'],
  leather: ['#a7683e', '#7f4a29', '#c88a5b'],
};

function p(ctx, x, y, c, w = 1, h = 1) {
  ctx.fillStyle = c;
  ctx.fillRect(x, y, w, h);
}

function line(ctx, x0, y0, x1, y1, c, thick = 1) {
  let dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
  let dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let guard = 0; guard < 64; guard++) {
    p(ctx, x0, y0, c, thick, thick);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

function blob(ctx, cx, cy, r, colors, rng = Math.random) {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
    if (dx * dx + dy * dy <= r * r) {
      const t = (dx + dy) / (r * 2);
      const c = t < -0.25 ? colors[0] : t > 0.25 ? colors[1] : colors[2] || colors[0];
      p(ctx, x, y, c);
    }
  }
}

function itemArt(ctx, def) {
  const key = def.key;
  const tier = key.split('_')[0];
  const tc = TIER_COLORS[tier] || TIER_COLORS.iron;

  if (key.endsWith('_sword')) {
    // diagonal blade
    const blade = tc;
    for (let i = 0; i < 9; i++) {
      const x = 5 + i, y = 10 - i;
      p(ctx, x, y, blade[1]);
      p(ctx, x + 1, y, blade[0]);
      p(ctx, x, y + 1, blade[2]);
      if (i === 0) { p(ctx, x + 1, y, blade[1]); p(ctx, x, y + 1, blade[1]); }
    }
    p(ctx, 13, 2, blade[2], 2, 1); p(ctx, 14, 1, '#ffffff', 1, 1); p(ctx, 13, 3, blade[0], 1, 1);
    // guard + grip
    p(ctx, 3, 10, '#6a4a25', 1, 3); p(ctx, 4, 11, '#8b6a3c'); p(ctx, 5, 11, '#5a3c1d'); p(ctx, 6, 12, '#6a4a25'); p(ctx, 7, 11, '#5a3c1d');
    p(ctx, 2, 12, '#4e341a', 2, 2); p(ctx, 1, 14, '#3c2813');
    return;
  }
  if (key.endsWith('_pickaxe')) {
    line(ctx, 3, 13, 10, 6, '#8c6a3c', 2);
    line(ctx, 4, 12, 10, 6, '#b08b55', 1);
    // pickup head arc
    const pts = [[5, 3], [6, 2], [7, 2], [8, 2], [9, 2], [10, 1], [11, 2], [12, 3], [13, 4], [13, 5], [13, 6], [13, 7], [12, 7], [12, 6], [12, 5], [12, 4], [11, 3], [10, 2], [9, 3], [8, 3], [7, 3], [6, 3], [5, 4]];
    for (const [x, y] of pts) p(ctx, x, y, tc[0]);
    for (let i = 0; i < 5; i++) p(ctx, 6 + i, 2 + (i > 1 ? 0 : 0), tc[2]);
    p(ctx, 12, 5, tc[1], 1, 3); p(ctx, 5, 4, tc[1], 1, 1);
    return;
  }
  if (key.endsWith('_axe')) {
    line(ctx, 3, 13, 10, 6, '#8c6a3c', 2);
    line(ctx, 4, 12, 10, 6, '#b08b55', 1);
    // axe blade on right side of top
    const shape = [[10, 2], [11, 2], [12, 3], [13, 4], [13, 5], [12, 6], [11, 7], [11, 6], [10, 5], [10, 4], [10, 3], [9, 3], [9, 2], [8, 2], [7, 2], [8, 1], [9, 1]];
    for (const [x, y] of shape) p(ctx, x, y, tc[0]);
    p(ctx, 12, 3, tc[2], 1, 1); p(ctx, 13, 4, tc[2], 1, 2); p(ctx, 11, 2, tc[2], 1, 1); p(ctx, 11, 6, tc[1], 1, 1); p(ctx, 10, 5, tc[1], 1, 1);
    return;
  }
  if (key.endsWith('_shovel')) {
    line(ctx, 3, 13, 9, 7, '#8c6a3c', 2);
    line(ctx, 4, 12, 9, 7, '#b08b55', 1);
    for (let y = 2; y <= 7; y++) for (let x = 8; x <= 13; x++) {
      if ((x === 8 && y === 7) || (x === 13 && y === 2)) continue;
      const c = x + y <= 15 ? tc[2] : x + y >= 18 ? tc[1] : tc[0];
      p(ctx, x, y, c);
    }
    p(ctx, 10, 4, tc[2], 2, 2);
    return;
  }

  // Armor
  if (def.armor) {
    const t = tc;
    const slot = def.armor.slot;
    if (slot === 'head') {
      for (let x = 3; x <= 12; x++) p(ctx, x, 3, t[0]);
      for (let x = 2; x <= 13; x++) { p(ctx, x, 4, t[0]); p(ctx, x, 5, t[0]); }
      p(ctx, 2, 6, t[0], 3, 4); p(ctx, 11, 6, t[0], 3, 4);
      p(ctx, 5, 6, t[1], 6, 1); p(ctx, 6, 7, '#20150f', 4, 2);
      p(ctx, 4, 4, t[2], 3, 1); p(ctx, 11, 4, t[1], 2, 1);
      p(ctx, 2, 6, t[1], 1, 4); p(ctx, 13, 6, t[1], 1, 4);
    } else if (slot === 'chest') {
      for (let x = 2; x <= 13; x++) { p(ctx, x, 3, t[0]); p(ctx, x, 4, t[0]); }
      p(ctx, 1, 3, t[1], 2, 2); p(ctx, 13, 3, t[1], 2, 2);
      for (let y = 5; y <= 12; y++) { p(ctx, 4, y, t[0], 8, 1); }
      p(ctx, 2, 5, t[1], 2, 4); p(ctx, 12, 5, t[1], 2, 4);
      p(ctx, 7, 5, t[1], 2, 7); p(ctx, 4, 4, t[2], 4, 1); p(ctx, 9, 4, t[2], 2, 1);
      p(ctx, 4, 12, t[1], 8, 1);
    } else if (slot === 'legs') {
      p(ctx, 3, 2, t[0], 10, 2); p(ctx, 3, 4, t[2], 10, 1);
      for (let y = 5; y <= 14; y++) { p(ctx, 3, y, t[0], 4, 1); p(ctx, 9, y, t[0], 4, 1); }
      p(ctx, 3, 5, t[1], 1, 9); p(ctx, 12, 5, t[1], 1, 9); p(ctx, 6, 5, t[1], 1, 9); p(ctx, 9, 5, t[1], 1, 9);
      p(ctx, 3, 14, t[1], 4, 1); p(ctx, 9, 14, t[1], 4, 1);
    } else {
      p(ctx, 2, 8, t[0], 5, 6); p(ctx, 9, 8, t[0], 5, 6);
      p(ctx, 2, 8, t[2], 5, 1); p(ctx, 9, 8, t[2], 5, 1);
      p(ctx, 2, 13, t[1], 5, 1); p(ctx, 9, 13, t[1], 5, 1);
      p(ctx, 2, 10, t[1], 5, 1); p(ctx, 9, 10, t[1], 5, 1);
      p(ctx, 3, 6, t[0], 4, 2); p(ctx, 9, 6, t[0], 4, 2); p(ctx, 3, 6, t[2], 4, 1); p(ctx, 9, 6, t[2], 4, 1);
    }
    return;
  }

  switch (key) {
    case 'stick': line(ctx, 4, 12, 10, 5, '#8c6a3c', 2); line(ctx, 5, 11, 10, 5, '#b08b55', 1); p(ctx, 3, 13, '#6a4a25'); p(ctx, 11, 4, '#d0aa78'); break;
    case 'coal': blob(ctx, 8, 8, 5.2, ['#3c3c3c', '#111111', '#292929']); p(ctx, 6, 5, '#565656', 2, 1); p(ctx, 9, 9, '#050505', 2, 2); p(ctx, 4, 9, '#222', 2, 1); break;
    case 'charcoal': blob(ctx, 8, 8, 5, ['#2c2723', '#0e0c0a', '#1c1815']); p(ctx, 6, 5, '#4a423b', 2, 1); p(ctx, 9, 9, '#000', 2, 2); break;
    case 'diamond': {
      const pts = [[5, 3], [6, 3], [7, 3], [8, 3], [9, 3], [10, 3], [4, 4], [11, 4], [3, 5], [12, 5], [3, 6], [12, 6], [4, 7], [11, 7], [5, 8], [10, 8], [6, 9], [9, 9], [7, 10], [8, 10], [6, 4], [7, 4], [8, 4], [9, 4], [5, 5], [6, 5], [10, 5], [11, 5], [4, 6], [5, 6], [11, 6], [10, 6], [5, 7], [6, 7], [10, 7], [9, 7], [6, 8], [7, 8], [9, 8], [8, 8], [7, 9], [8, 9]];
      for (const [x, y] of pts) p(ctx, x, y, '#2fb5ad');
      p(ctx, 6, 4, '#5be8dc', 4, 2); p(ctx, 5, 5, '#b2fff8', 2, 1); p(ctx, 9, 6, '#1d8d87', 2, 1); p(ctx, 6, 7, '#5be8dc', 2, 2); p(ctx, 7, 9, '#16706c');
      break;
    }
    case 'lapis_lazuli': blob(ctx, 8, 8, 4.6, ['#4f7dea', '#1d3fa0', '#2f57cb']); p(ctx, 5, 5, '#8db1ff', 2, 2); p(ctx, 9, 9, '#142c73', 2, 2); p(ctx, 10, 5, '#3f69d8', 1, 2); break;
    case 'iron_ingot': case 'gold_ingot': {
      const c = key === 'iron_ingot' ? ['#f2f2f2', '#bdbdbd', '#d9d9d9', '#888888'] : ['#fff08a', '#c69c18', '#f2cc32', '#9a7610'];
      for (let x = 3; x <= 12; x++) { p(ctx, x, 5, c[0]); p(ctx, x, 6, c[2]); p(ctx, x, 7, c[2]); p(ctx, x, 8, c[1]); p(ctx, x, 9, c[1]); }
      p(ctx, 4, 4, c[0], 8, 1); p(ctx, 3, 5, c[0], 1, 4); p(ctx, 12, 5, c[0], 1, 4); p(ctx, 13, 6, c[1], 1, 3);
      p(ctx, 3, 9, c[3], 10, 1); p(ctx, 5, 7, c[0], 5, 1); p(ctx, 4, 10, c[3], 9, 1);
      break;
    }
    case 'apple': {
      blob(ctx, 8, 9, 5, ['#e8423e', '#9c171a', '#cf292a']);
      p(ctx, 4, 6, '#f25a52', 2, 2); p(ctx, 10, 11, '#841114', 2, 2); p(ctx, 7, 3, '#5a3a1d', 1, 3); p(ctx, 8, 3, '#4b7d2b', 2, 1); p(ctx, 10, 2, '#68a63d', 2, 1);
      break;
    }
    case 'bread': {
      for (let x = 3; x <= 12; x++) for (let y = 5; y <= 10; y++) {
        const edge = (x === 3 || x === 12) && (y === 5 || y === 10);
        if (edge) continue;
        p(ctx, x, y, y <= 6 ? '#e8bd72' : y >= 9 ? '#9d6a2e' : '#c8914a');
      }
      line(ctx, 5, 8, 7, 6, '#9d6a2e', 1); line(ctx, 8, 8, 10, 6, '#9d6a2e', 1); line(ctx, 11, 8, 12, 7, '#9d6a2e', 1);
      break;
    }
    case 'porkchop': case 'cooked_porkchop': {
      const raw = key === 'porkchop';
      const c = raw ? ['#f2a5a0', '#c96a6c', '#e88b87', '#f7c1bc'] : ['#b97845', '#7f4821', '#a26134', '#d59a62'];
      blob(ctx, 8.5, 7.5, 4.8, [c[0], c[1], c[2]]);
      p(ctx, 4, 6, c[3], 2, 1); p(ctx, 10, 9, c[1], 2, 2);
      // fat edge + bone
      p(ctx, 5, 11, '#f2d6c2', 4, 2); p(ctx, 4, 12, '#d7b59e', 2, 2); p(ctx, 8, 12, '#f7e6d6', 2, 1);
      p(ctx, 12, 5, c[3], 2, 2);
      break;
    }
    case 'rotten_flesh': blob(ctx, 8, 8, 4.8, ['#7b8a3a', '#3f4a1e', '#5e6e2c']); p(ctx, 6, 5, '#a0ad55', 2, 1); p(ctx, 9, 9, '#2e3616', 2, 2); p(ctx, 4, 10, '#6f5a35', 2, 1); break;
    case 'melon_slice': {
      for (let y = 4; y <= 12; y++) {
        const half = Math.floor((y - 4) * 0.55);
        for (let x = 8 - half - 1; x <= 8 + half + 1; x++) {
          const edge = x === 8 - half - 1 || x === 8 + half + 1 || y === 12;
          p(ctx, x, y, edge ? '#3f7a24' : '#e6504a');
        }
      }
      for (const [x, y] of [[7, 7], [9, 8], [7, 10], [8, 5]]) p(ctx, x, y, '#2a2116');
      p(ctx, 8, 12, '#8bb33f', 2, 1);
      break;
    }
    case 'wheat': {
      for (let i = 0; i < 4; i++) {
        const bx = 4 + i * 2;
        for (let y = 3; y < 15; y++) {
          const sway = Math.floor((15 - y) / 6);
          p(ctx, bx + sway, y, y < 9 ? (i % 2 ? '#d7a52f' : '#e8c34c') : '#7d8f32');
        }
        p(ctx, 3 + i * 2 + 1, 4, '#f5dd7a', 1, 2);
      }
      p(ctx, 6, 11, '#a47a22', 5, 1);
      break;
    }
    case 'seeds': for (const [x, y] of [[5, 7], [8, 5], [10, 9], [7, 11], [11, 12], [4, 10], [6, 5]]) p(ctx, x, y, y % 2 ? '#82913a' : '#5f6d28', 1, 1); break;
    case 'bucket': case 'water_bucket': case 'lava_bucket': {
      for (let x = 3; x <= 12; x++) { p(ctx, x, 5, '#c9c9c9'); p(ctx, x, 6, '#dcdcdc'); }
      for (let y = 7; y <= 12; y++) {
        const inset = Math.floor((y - 7) / 3);
        for (let x = 3 + inset; x <= 12 - inset; x++) p(ctx, x, y, x <= 4 ? '#efefef' : x >= 11 - inset ? '#8f8f8f' : '#b8b8b8');
      }
      p(ctx, 4, 6, '#f6f6f6', 2, 1); p(ctx, 10, 6, '#8f8f8f', 1, 1);
      // handle arc
      for (const [x, y] of [[3, 4], [4, 3], [5, 2], [6, 2], [7, 2], [8, 2], [9, 2], [10, 2], [11, 3], [12, 4]]) p(ctx, x, y, '#6f6f6f');
      if (key !== 'bucket') {
        const c = key === 'water_bucket' ? ['#3f84ee', '#2e65c9', '#7bb2ff'] : ['#ffb42e', '#e85b18', '#ffe36b'];
        for (let x = 5; x <= 10; x++) { p(ctx, x, 5, c[0]); p(ctx, x, 6, c[1]); }
        p(ctx, 6, 5, c[2], 2, 1); p(ctx, 9, 6, c[1], 2, 1);
      }
      break;
    }
    case 'flint': blob(ctx, 8, 8, 4.4, ['#4c4c50', '#1c1c20', '#303034']); p(ctx, 6, 5, '#88888f', 2, 2); p(ctx, 10, 9, '#111', 2, 1); break;
    case 'flint_and_steel': {
      // steel striker C-shape
      for (const [x, y] of [[4, 3], [5, 2], [6, 2], [7, 3], [7, 4], [4, 4], [3, 5], [3, 6], [3, 7], [3, 8], [4, 9], [5, 10], [6, 10], [7, 9]]) p(ctx, x, y, '#bdbdbd');
      p(ctx, 4, 3, '#f2f2f2', 2, 1); p(ctx, 3, 6, '#e8e8e8', 1, 2);
      blob(ctx, 10, 10, 3, ['#55555a', '#1f1f24', '#35353b']); p(ctx, 10, 8, '#7e7e86', 1, 1);
      break;
    }
    case 'bow': {
      const arc = [[4, 2], [3, 3], [2, 4], [2, 5], [2, 6], [2, 7], [2, 8], [2, 9], [3, 10], [4, 11], [5, 12], [6, 13]];
      for (const [x, y] of arc) p(ctx, x, y, '#8b693c', 2, 1);
      for (const [x, y] of [[3, 3], [2, 5], [2, 7], [3, 10], [5, 12]]) p(ctx, x + 1, y, '#5f4624');
      // string
      line(ctx, 5, 3, 7, 12, '#d8d8d8', 1);
      line(ctx, 7, 4, 8, 11, '#eeeeee', 1);
      p(ctx, 4, 2, '#e8e8e8'); p(ctx, 6, 13, '#e8e8e8');
      break;
    }
    case 'arrow': {
      line(ctx, 3, 13, 11, 4, '#9b7a4a', 2); line(ctx, 4, 12, 11, 4, '#c2a36d', 1);
      // head
      p(ctx, 11, 2, '#d0d0d0', 2, 1); p(ctx, 13, 2, '#f2f2f2', 1, 2); p(ctx, 12, 3, '#a0a0a0', 1, 2); p(ctx, 11, 4, '#6e6e6e'); p(ctx, 13, 4, '#9a9a9a');
      // fletching
      p(ctx, 2, 13, '#f0f0f0', 2, 2); p(ctx, 1, 12, '#ffffff', 2, 2); p(ctx, 2, 11, '#d8d8d8', 1, 2); p(ctx, 4, 14, '#cccccc', 2, 1);
      break;
    }
    case 'string': {
      const pts = [[11, 2], [10, 2], [9, 3], [9, 4], [10, 5], [11, 6], [11, 7], [10, 8], [8, 9], [6, 9], [5, 10], [4, 11], [4, 12], [5, 13], [6, 13], [6, 12]];
      for (const [x, y] of pts) p(ctx, x, y, '#ececec');
      for (const [x, y] of [[10, 3], [10, 6], [9, 10], [5, 11]]) p(ctx, x, y, '#bdbdbd');
      break;
    }
    case 'feather': {
      for (let i = 0; i < 10; i++) {
        const x = 3 + i, y = 13 - i;
        p(ctx, x, y, '#f2f2f2', 2, 2);
        if (i > 1 && i < 8) { p(ctx, x - 1, y + 1, '#d0d0d0'); p(ctx, x + 2, y - 1, '#cccccc'); }
      }
      line(ctx, 2, 14, 5, 11, '#b8b8b8', 1);
      p(ctx, 11, 3, '#ffffff', 2, 1);
      break;
    }
    case 'gunpowder': blob(ctx, 8, 9, 4.6, ['#8a8a8a', '#4a4a4a', '#696969']); for (const [x, y] of [[6, 5], [9, 4], [11, 8], [5, 9], [8, 11], [10, 12]]) p(ctx, x, y, '#b0b0b0'); p(ctx, 5, 12, '#3a3a3a', 3, 1); break;
    case 'leather': {
      for (let y = 4; y <= 12; y++) for (let x = 4; x <= 12; x++) {
        if ((x === 4 || x === 12) && (y < 6 || y > 10)) continue;
        p(ctx, x, y, y < 7 ? '#b5774b' : y > 10 ? '#754423' : '#965a33');
      }
      p(ctx, 3, 6, '#a86a40', 2, 4); p(ctx, 11, 6, '#a86a40', 2, 4); p(ctx, 6, 3, '#c08558', 2, 2); p(ctx, 9, 3, '#c08558', 2, 2); p(ctx, 6, 12, '#8a522e', 4, 1);
      break;
    }
    case 'bone': line(ctx, 4, 11, 11, 4, '#eeeadf', 2); line(ctx, 5, 11, 11, 5, '#c9c3b3', 1); p(ctx, 2, 11, '#f5f2e8', 2, 2); p(ctx, 3, 13, '#ded9cc', 2, 1); p(ctx, 11, 2, '#f5f2e8', 2, 2); p(ctx, 12, 3, '#ded9cc', 2, 2); break;
    case 'clay_ball': blob(ctx, 7.5, 8.5, 4.2, ['#aab2bf', '#7d8694', '#939ca9']); p(ctx, 5, 6, '#c9d0da', 2, 2); p(ctx, 9, 10, '#6f7886', 2, 2); blob(ctx, 11, 11, 2, ['#aab2bf', '#7d8694', '#939ca9']); break;
    case 'brick': {
      for (let y = 5; y <= 10; y++) for (let x = 3; x <= 12; x++) p(ctx, x, y, y === 5 ? '#c76b56' : y >= 9 ? '#854131' : '#a04d3b');
      p(ctx, 3, 5, '#d9846d', 3, 1); p(ctx, 11, 10, '#6e3427', 2, 1); p(ctx, 6, 7, '#b65a45', 3, 1);
      break;
    }
    case 'paper': {
      for (let y = 3; y <= 12; y++) for (let x = 4; x <= 11; x++) {
        if ((x === 4 && y === 12) || (x === 11 && y === 3)) continue;
        p(ctx, x, y, y === 3 ? '#ffffff' : y === 12 ? '#c9c9c0' : '#ecece3');
      }
      for (const y of [6, 8, 10]) p(ctx, 6, y, '#b8b8ad', 4, 1);
      p(ctx, 9, 3, '#ffffff', 2, 1); break;
    }
    case 'book': {
      for (let y = 3; y <= 12; y++) for (let x = 4; x <= 12; x++) p(ctx, x, y, y === 3 ? '#a86c42' : y >= 11 ? '#5f3a20' : '#7f4d2c');
      p(ctx, 11, 4, '#efe6cf', 2, 8); p(ctx, 9, 4, '#b08e5e', 1, 8); p(ctx, 5, 5, '#b07c52', 3, 1); p(ctx, 5, 11, '#a86c42', 3, 1);
      p(ctx, 4, 3, '#8a562f', 8, 1);
      break;
    }
    case 'sugar': for (let i = 0; i < 22; i++) { const x = 4 + Math.floor(Math.random() * 8), y = 6 + Math.floor(Math.random() * 7); p(ctx, x, y, i % 3 ? '#f7f7f7' : '#d2d2d2'); } p(ctx, 5, 12, '#b8b8b8', 7, 1); break;
    case 'egg': blob(ctx, 8, 8.5, 4.8, ['#f1e4c6', '#bcae8f', '#dccdae']); p(ctx, 6, 5, '#fff8e8', 2, 2); p(ctx, 9, 10, '#a89a7e', 2, 2); break;
    default: blob(ctx, 8, 8, 4.5, ['#bfbfbf', '#666666', '#999999']); break;
  }
}

const HEART_ROWS = [
  '.XX...XX.',
  'XXXXXXXXX',
  'XXXXXXXXX',
  'XXXXXXXXX',
  '.XXXXXXX.',
  '..XXXXX..',
  '...XXX...',
  '....X....',
  '.........',
];

function hudCanvas(rows, palette, size = 9) {
  const c = document.createElement('canvas');
  const scale = 3;
  c.width = size * scale;
  c.height = size * scale;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y].length; x++) {
      const ch = rows[y][x];
      if (ch === '.') continue;
      g.fillStyle = palette[ch] || palette.X;
      g.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  return c.toDataURL('image/png');
}

function heartRowsEmpty() {
  return HEART_ROWS.map((row) => row.replace(/X/g, (_, idx) => 'O'));
}

function heartRowsHalf() {
  return HEART_ROWS.map((row) => row.split('').map((ch, x) => (ch === 'X' ? (x <= 4 ? 'X' : 'O') : ch)).join(''));
}

const FOOD_ROWS = [
  '.....MMMM',
  '...MMMMLM',
  '..MMLLMMMM',
  '..MLLMMMMD',
  '.MMMMMMMMD',
  '.MMMMMMDD.',
  '..DDDDDD..',
  '.BB.......',
  'B.........',
];
// The drumstick is drawn pointing up-right; rotate visually via row layout above.
const FOOD_EMPTY = FOOD_ROWS.map((row) => row.replace(/[ML]/g, 'O').replace(/[MD]/g, 'Q'));

const BUBBLE_ROWS = [
  '..BBBBB..',
  '.BWWBBBB.',
  'BWWBBBBBB',
  'BWBBBBBBB',
  'BBBBBBBBB',
  'BBBBBBBBB',
  'BBBBBBBBB',
  '.BBBBBBB.',
  '..BBBBB..',
];
const BUBBLE_POP_ROWS = [
  '.........',
  '.B.....B.',
  '..B...B..',
  '...B.B...',
  '....B....',
  '...B.B...',
  '..B...B..',
  '.B.....B.',
  '.........',
];

export class IconFactory {
  constructor(atlas) {
    this.atlas = atlas;
    this.cache = new Map();
    this._built = new Map();
    this._pix = new Map();
  }

  _tilePixels(name) {
    let px = this._pix.get(name);
    if (px) return px;
    const tile = this.atlas.getTileCanvas(name);
    px = tile.getContext('2d').getImageData(0, 0, 16, 16).data;
    this._pix.set(name, px);
    return px;
  }

  _flatBlockIcon(def) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    const tile = this.atlas.getTileCanvas(def.faceTile('side'));
    const s = def.render === 'torch' ? 40 : 48;
    const off = (64 - s) / 2;
    if (def.render === 'torch') {
      // draw torch larger, bottom-aligned-ish
      g.drawImage(tile, 12, 4, 40, 56);
    } else {
      g.drawImage(tile, off, off, s, s);
    }
    return { canvas: c, url: c.toDataURL('image/png') };
  }

  _isoBlockIcon(def) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    const img = g.createImageData(64, 64);
    const data = img.data;
    const topP = this._tilePixels(def.faceTile('top'));
    const sideP = this._tilePixels(def.faceTile('side'));
    const faces = [
      { ox: 32, oy: 2, ax: 29.5, ay: 15.5, bx: -29.5, by: 15.5, pix: topP, shade: 1.0 },   // top
      { ox: 2.5, oy: 17.5, ax: 29.5, ay: 15.5, bx: 0, by: 28, pix: sideP, shade: 0.82 },  // left
      { ox: 32, oy: 33, ax: 29.5, ay: -15.5, bx: 0, by: 28, pix: sideP, shade: 0.6 },     // right
    ];
    for (let py = 0; py < 64; py++) {
      for (let px = 0; px < 64; px++) {
        const sx = px + 0.5, sy = py + 0.5;
        for (let fi = 0; fi < faces.length; fi++) {
          const f = faces[fi];
          const rx = sx - f.ox, ry = sy - f.oy;
          const det = f.ax * f.by - f.ay * f.bx;
          const u = (rx * f.by - ry * f.bx) / det;
          const v = (f.ax * ry - f.ay * rx) / det;
          if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
          const tx = Math.min(15, Math.floor(u * 16));
          const ty = Math.min(15, Math.floor(v * 16));
          const si = (ty * 16 + tx) * 4;
          const a = f.pix[si + 3];
          if (a < 60) continue;
          const di = (py * 64 + px) * 4;
          // darken transparent-ish pixels in cutout icons for readability
          data[di] = Math.min(255, f.pix[si] * f.shade);
          data[di + 1] = Math.min(255, f.pix[si + 1] * f.shade);
          data[di + 2] = Math.min(255, f.pix[si + 2] * f.shade);
          data[di + 3] = 255;
          break;
        }
      }
    }
    g.putImageData(img, 0, 0);
    return { canvas: c, url: c.toDataURL('image/png') };
  }

  blockIcon(blockId) {
    const def = BLOCKS[blockId];
    if (!def) return '';
    if (def.render === 'cross' || def.render === 'torch') return this._flatBlockIcon(def);
    return this._isoBlockIcon(def);
  }

  itemIcon(itemId) {
    const def = getItemDef(itemId);
    if (!def) return null;
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    const rng = mulberry32(hashString(def.key + itemId) ^ 0x1c0f);
    const oldRandom = Math.random;
    Math.random = rng;
    g.save();
    g.scale(4, 4);
    try { itemArt(g, def); } finally { g.restore(); Math.random = oldRandom; }
    return { canvas: c, url: c.toDataURL('image/png') };
  }

  _build(itemId) {
    if (this._built.has(itemId)) return this._built.get(itemId);
    if (!getItemDef(itemId)) return null;
    const res = itemId < 256 ? this.blockIcon(itemId) : this.itemIcon(itemId);
    this._built.set(itemId, res);
    return res;
  }

  get(itemId) {
    const res = this._build(itemId);
    return res ? res.url : '';
  }

  /** Returns the raw canvas for an item icon (used by first-person held item). */
  getCanvas(itemId) {
    const res = this._build(itemId);
    return res ? res.canvas : null;
  }

  hud(kind) {
    const key = `hud:${kind}`;
    if (this.cache.has(key)) return this.cache.get(key);
    let url = '';
    const red = { X: '#d82828', O: '#3d0b0b', W: '#ff7b6e' };
    if (kind === 'heart') {
      url = hudCanvas(HEART_ROWS, red);
      // highlight
      const hc = document.createElement('canvas'); hc.width = 27; hc.height = 27;
      const hg = hc.getContext('2d'); hg.imageSmoothingEnabled = false;
      hg.fillStyle = red.X; HEART_ROWS.forEach((row, y) => [...row].forEach((ch, x) => { if (ch === 'X') hg.fillRect(x * 3, y * 3, 3, 3); }));
      hg.fillStyle = '#ff9a8f'; hg.fillRect(6, 6, 4, 4); hg.fillStyle = '#ff6b5e'; hg.fillRect(3, 9, 3, 4); hg.fillRect(6, 15, 4, 3);
      url = hc.toDataURL('image/png');
    } else if (kind === 'heart_empty') {
      url = hudCanvas(heartRowsEmpty(), { O: '#3d0b0b' });
      const hc = document.createElement('canvas'); hc.width = 27; hc.height = 27;
      const hg = hc.getContext('2d'); hg.imageSmoothingEnabled = false;
      HEART_ROWS.forEach((row, y) => [...row].forEach((ch, x) => {
        if (ch !== 'X') return;
        hg.fillStyle = '#3b0b0b'; hg.fillRect(x * 3, y * 3, 3, 3);
        if (x > 1 && x < 7 && y > 1 && y < 6) { hg.fillStyle = '#2a0707'; hg.fillRect(x * 3 + 1, y * 3 + 1, 1, 1); }
      }));
      hg.fillStyle = '#4c1111'; hg.fillRect(6, 6, 3, 3);
      url = hc.toDataURL('image/png');
    } else if (kind === 'heart_half') {
      const hc = document.createElement('canvas'); hc.width = 27; hc.height = 27;
      const hg = hc.getContext('2d'); hg.imageSmoothingEnabled = false;
      HEART_ROWS.forEach((row, y) => [...row].forEach((ch, x) => {
        if (ch !== 'X') return;
        const left = x <= 3;
        hg.fillStyle = left ? '#d82828' : '#3b0b0b';
        hg.fillRect(x * 3, y * 3, 3, 3);
      }));
      hg.fillStyle = '#ff9a8f'; hg.fillRect(6, 6, 4, 4); hg.fillStyle = '#ff6b5e'; hg.fillRect(3, 9, 3, 4);
      url = hc.toDataURL('image/png');
    } else if (kind === 'food' || kind === 'food_half' || kind === 'food_empty') {
      const rows = kind === 'food_empty' ? FOOD_EMPTY : FOOD_ROWS;
      const palette = {
        M: '#b56b34', L: '#dc9a59', D: '#7c431c', B: '#efe6d2',
        O: kind === 'food_half' ? '#6c3d1e' : '#3d2414', Q: '#2a180d',
      };
      // For half hunger we simply draw a half-transparent overlay on the right side.
      const full = hudCanvas(FOOD_ROWS, { M: '#b56b34', L: '#dc9a59', D: '#7c431c', B: '#efe6d2' });
      if (kind === 'food') url = full;
      else {
        const hc = document.createElement('canvas'); hc.width = 27; hc.height = 27;
        const hg = hc.getContext('2d'); hg.imageSmoothingEnabled = false;
        FOOD_ROWS.forEach((row, y) => [...row].forEach((ch, x) => {
          if (ch === '.') return;
          const empty = kind === 'food_empty' || x > 4;
          hg.fillStyle = ch === 'B' && !empty ? '#efe6d2' : empty ? '#3d2414' : ch === 'M' ? '#b56b34' : ch === 'L' ? '#dc9a59' : '#7c431c';
          hg.fillRect(x * 3, y * 3, 3, 3);
        }));
        url = hc.toDataURL('image/png');
      }
    } else if (kind === 'bubble') {
      url = hudCanvas(BUBBLE_ROWS, { B: '#4a9fe8', W: '#dff4ff' });
    } else if (kind === 'bubble_pop') {
      url = hudCanvas(BUBBLE_POP_ROWS, { B: '#8ec9f5' });
    }
    this.cache.set(key, url);
    return url;
  }
}
