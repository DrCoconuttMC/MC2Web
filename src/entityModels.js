// Blocky entity models rendered with flat-colour Lambert materials.
// All models have their origin at the feet and face local +Z.

import * as THREE from 'three';
import { hashString, mulberry32 } from '../shared/noise.js';

const lambert = (color) => new THREE.MeshLambertMaterial({ color });

function addBox(parent, w, h, d, material, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function addDecal(parent, w, h, color, x, y, zFront) {
  const m = new THREE.MeshBasicMaterial({ color });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  mesh.position.set(x, y, zFront);
  parent.add(mesh);
  return mesh;
}

function makeLeg(parent, w, h, d, material, x, y, z, meshes) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  addBox(g, w, h, d, material, 0, -h / 2, 0);
  parent.add(g);
  meshes.push(g);
  return g;
}

function collectMaterials(group) {
  const mats = [];
  group.traverse((o) => {
    if (o.isMesh && o.material && o.material.isMeshLambertMaterial) mats.push(o.material);
  });
  return mats;
}

export function makeNameTag(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 64);
  // translucent plate
  ctx.fillStyle = 'rgba(0,0,0,0.42)';
  const w = Math.min(240, ctx.measureText(text).width + 150);
  ctx.fillRect((256 - w) / 2, 14, w, 36);
  ctx.font = 'bold 28px "VT323", "Silkscreen", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(text, 128, 33);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.5, 0.375, 1);
  return sprite;
}

const SKIN_TONES = ['#c99a72', '#d6a783', '#b07a54', '#e0b58f', '#8d5a3c'];
const SHIRTS = ['#2f9c95', '#3a72c4', '#b04a3a', '#d2a52c', '#7a4cb0', '#3d9c4a', '#c46a9c', '#4b5c78', '#c9762b'];
const PANTS = ['#3d4d8c', '#4a3b7c', '#5a4635', '#2f4f4f', '#4b4b56', '#6b3a3a'];

export function playerAppearance(name) {
  const h = hashString(String(name || 'Player'));
  return {
    skin: SKIN_TONES[h % SKIN_TONES.length],
    shirt: SHIRTS[(h >>> 4) % SHIRTS.length],
    pants: PANTS[(h >>> 8) % PANTS.length],
    hair: ['#2e1c11', '#4f2f18', '#1c1714', '#7a5325', '#b08a4a'][(h >>> 12) % 5],
    eye: ['#3a5db0', '#3b7a45', '#5b3a2a'][(h >>> 16) % 3],
  };
}

export function createPlayerModel(name) {
  const app = playerAppearance(name);
  const group = new THREE.Group();
  const skinMat = lambert(app.skin);
  const shirtMat = lambert(app.shirt);
  const pantsMat = lambert(app.pants);
  const hairMat = lambert(app.hair);
  const shoeMat = lambert('#3a3a3a');

  // legs (pivot at hips, y=0.72)
  const legL = makeLeg(group, 0.24, 0.72, 0.26, pantsMat, -0.125, 0.72, 0, []);
  const legR = makeLeg(group, 0.24, 0.72, 0.26, pantsMat, 0.125, 0.72, 0, []);
  addBox(legL, 0.25, 0.12, 0.27, shoeMat, 0, -0.66, 0.01);
  addBox(legR, 0.25, 0.12, 0.27, shoeMat, 0, -0.66, 0.01);

  // torso
  addBox(group, 0.5, 0.68, 0.28, shirtMat, 0, 1.06, 0);
  // arms (pivot at shoulders, y=1.38)
  const armL = makeLeg(group, 0.2, 0.68, 0.22, shirtMat, -0.355, 1.38, 0, []);
  const armR = makeLeg(group, 0.2, 0.68, 0.22, shirtMat, 0.355, 1.38, 0, []);
  addBox(armL, 0.21, 0.22, 0.23, skinMat, 0, -0.58, 0);
  addBox(armR, 0.21, 0.22, 0.23, skinMat, 0, -0.58, 0);
  // sleeves
  addBox(armL, 0.21, 0.13, 0.23, shirtMat, 0, -0.49, 0);
  addBox(armR, 0.21, 0.13, 0.23, shirtMat, 0, -0.49, 0);

  // head
  const head = new THREE.Group();
  head.position.set(0, 1.66, 0);
  group.add(head);
  addBox(head, 0.5, 0.5, 0.5, skinMat, 0, 0, 0);
  // hair cap and back/sides
  addBox(head, 0.53, 0.14, 0.53, hairMat, 0, 0.2, 0);
  addBox(head, 0.53, 0.32, 0.12, hairMat, 0, 0.06, -0.215);
  addBox(head, 0.09, 0.28, 0.53, hairMat, -0.225, 0.06, 0);
  addBox(head, 0.09, 0.28, 0.53, hairMat, 0.225, 0.06, 0);
  // face
  const front = 0.256;
  addDecal(head, 0.12, 0.11, '#f5f5f5', -0.115, 0.025, front);
  addDecal(head, 0.12, 0.11, '#f5f5f5', 0.115, 0.025, front);
  addDecal(head, 0.065, 0.085, app.eye, -0.095, 0.02, front + 0.002);
  addDecal(head, 0.065, 0.085, app.eye, 0.095, 0.02, front + 0.002);
  addDecal(head, 0.08, 0.09, app.skin, -0.11, -0.11, front + 0.002);
  addDecal(head, 0.08, 0.09, app.skin, 0.11, -0.11, front + 0.002);
  addDecal(head, 0.18, 0.045, '#6a3a32', 0, -0.15, front);
  addDecal(head, 0.07, 0.06, '#9a5a4a', 0, 0.0, front + 0.003);

  group.userData = {
    kind: 'player', name, legL, legR, armL, armR, head,
    materials: collectMaterials(group), phase: 0, height: 1.98,
  };
  group.add(makeNameTag(name).translateY(2.3));
  const tag = group.children[group.children.length - 1];
  tag.position.set(0, 2.32, 0);
  group.userData.nameTag = tag;
  return group;
}

function mottledMat(base, darker, lighter, rng) {
  // Use vertex colours on cloned boxes? Simpler: base colour plus additional decal boxes.
  void rng;
  return lambert(base);
}

export function createMobModel(type) {
  const group = new THREE.Group();
  const rng = mulberry32(hashString(type) ^ 0x51ee9);
  const mats = [];
  const lm = (c) => { const m = lambert(c); mats.push(m); return m; };
  if (type === 'chicken') mats.push(lm('#8b8b8b'));

  let legs = [];
  let arms = [];
  let head = null;
  let body = null;
  let dimensions = { width: 0.8, height: 1.0 };

  const rnd = () => rng();

  if (type === 'pig') {
    const skin = lm('#e8a0a0');
    const snout = lm('#d17f7f');
    const hoof = lm('#bf7a7a');
    body = new THREE.Group();
    group.add(body);
    addBox(body, 0.66, 0.52, 0.92, skin, 0, 0.61, -0.04);
    head = new THREE.Group();
    head.position.set(0, 0.73, 0.55);
    body.add(head);
    addBox(head, 0.5, 0.48, 0.48, skin, 0, 0, 0);
    addBox(head, 0.24, 0.16, 0.1, snout, 0, -0.08, 0.27);
    addDecal(head, 0.055, 0.07, '#5a3030', -0.06, -0.07, 0.326);
    addDecal(head, 0.055, 0.07, '#5a3030', 0.06, -0.07, 0.326);
    addDecal(head, 0.09, 0.09, '#ffffff', -0.14, 0.07, 0.242);
    addDecal(head, 0.09, 0.09, '#ffffff', 0.14, 0.07, 0.242);
    addDecal(head, 0.05, 0.06, '#1b1b1b', -0.125, 0.065, 0.244);
    addDecal(head, 0.05, 0.06, '#1b1b1b', 0.155, 0.065, 0.244);
    addBox(head, 0.12, 0.14, 0.08, skin, -0.2, 0.22, 0.05);
    addBox(head, 0.12, 0.14, 0.08, skin, 0.2, 0.22, 0.05);
    for (const [x, z] of [[-0.22, 0.27], [0.22, 0.27], [-0.22, -0.34], [0.22, -0.34]]) {
      const leg = makeLeg(group, 0.22, 0.42, 0.22, skin, x, 0.44, z, []);
      addBox(leg, 0.23, 0.08, 0.23, hoof, 0, -0.38, 0);
      legs.push(leg);
    }
    // curly tail
    addBox(body, 0.08, 0.08, 0.1, skin, 0, 0.74, -0.54);
    dimensions = { width: 0.9, height: 1.0 };
  } else if (type === 'cow') {
    const hide = lm('#4a3324');
    const white = lm('#e9e4d8');
    const horn = lm('#c9c0a8');
    const snout = lm('#b99d8c');
    body = new THREE.Group();
    group.add(body);
    addBox(body, 0.74, 0.68, 1.02, hide, 0, 0.89, -0.03);
    addBox(body, 0.75, 0.34, 0.32, white, 0, 1.02, -0.12);
    addBox(body, 0.4, 0.3, 0.5, white, -0.31, 0.86, 0.18);
    addBox(body, 0.36, 0.26, 0.4, hide, 0.33, 0.75, -0.26);
    head = new THREE.Group();
    head.position.set(0, 1.0, 0.63);
    body.add(head);
    addBox(head, 0.52, 0.5, 0.5, hide, 0, 0, 0);
    addBox(head, 0.22, 0.42, 0.06, white, 0, 0.02, 0.24);
    addBox(head, 0.38, 0.22, 0.16, snout, 0, -0.2, 0.26);
    addDecal(head, 0.07, 0.06, '#3d2b20', -0.08, -0.2, 0.342);
    addDecal(head, 0.07, 0.06, '#3d2b20', 0.08, -0.2, 0.342);
    addDecal(head, 0.09, 0.09, '#f4f4f4', -0.16, 0.08, 0.252);
    addDecal(head, 0.09, 0.09, '#f4f4f4', 0.16, 0.08, 0.252);
    addDecal(head, 0.05, 0.06, '#151515', -0.15, 0.075, 0.254);
    addDecal(head, 0.05, 0.06, '#151515', 0.17, 0.075, 0.254);
    addBox(head, 0.08, 0.22, 0.08, horn, -0.28, 0.28, 0.02);
    addBox(head, 0.08, 0.22, 0.08, horn, 0.28, 0.28, 0.02);
    addBox(head, 0.26, 0.1, 0.14, hide, -0.32, 0.17, -0.02);
    addBox(head, 0.26, 0.1, 0.14, hide, 0.32, 0.17, -0.02);
    for (const [x, z] of [[-0.25, 0.32], [0.25, 0.32], [-0.25, -0.38], [0.25, -0.38]]) {
      const leg = makeLeg(group, 0.23, 0.58, 0.23, hide, x, 0.6, z, []);
      addBox(leg, 0.24, 0.14, 0.24, white, 0, -0.51, 0);
      legs.push(leg);
    }
    addBox(body, 0.28, 0.12, 0.35, lm('#d89a9a'), 0, 0.51, -0.25);
    dimensions = { width: 0.9, height: 1.45 };
  } else if (type === 'sheep') {
    const wool = lm('#eceae2');
    const skin = lm('#d4bfae');
    const foot = lm('#8f7968');
    body = new THREE.Group();
    group.add(body);
    addBox(body, 0.76, 0.66, 0.96, wool, 0, 0.87, -0.03);
    // fluffy tufts
    addBox(body, 0.5, 0.22, 0.65, wool, 0, 1.24, -0.05);
    addBox(body, 0.8, 0.42, 0.5, wool, 0, 0.98, 0.22);
    addBox(body, 0.7, 0.38, 0.4, wool, 0, 0.95, -0.38);
    head = new THREE.Group();
    head.position.set(0, 0.95, 0.6);
    body.add(head);
    addBox(head, 0.42, 0.44, 0.44, skin, 0, 0, 0);
    addBox(head, 0.48, 0.22, 0.42, wool, 0, 0.24, -0.03);
    addBox(head, 0.48, 0.28, 0.17, wool, 0, 0.14, -0.18);
    addDecal(head, 0.08, 0.08, '#f5f5f5', -0.12, 0.03, 0.222);
    addDecal(head, 0.08, 0.08, '#f5f5f5', 0.12, 0.03, 0.222);
    addDecal(head, 0.045, 0.055, '#1b1b1b', -0.11, 0.025, 0.224);
    addDecal(head, 0.045, 0.055, '#1b1b1b', 0.13, 0.025, 0.224);
    addDecal(head, 0.1, 0.04, '#a58379', 0, -0.12, 0.222);
    addBox(head, 0.24, 0.1, 0.12, skin, -0.31, 0.12, -0.02);
    addBox(head, 0.24, 0.1, 0.12, skin, 0.31, 0.12, -0.02);
    for (const [x, z] of [[-0.24, 0.32], [0.24, 0.32], [-0.24, -0.36], [0.24, -0.36]]) {
      const leg = makeLeg(group, 0.2, 0.56, 0.2, skin, x, 0.58, z, []);
      addBox(leg, 0.21, 0.12, 0.21, foot, 0, -0.5, 0);
      legs.push(leg);
    }
    dimensions = { width: 0.95, height: 1.35 };
  } else if (type === 'chicken') {
    const feather = lm('#f1f1ee');
    const wing = lm('#dcdcd6');
    const beak = lm('#e6a12a');
    const wattle = lm('#c83232');
    body = new THREE.Group();
    group.add(body);
    addBox(body, 0.36, 0.34, 0.46, feather, 0, 0.44, 0);
    const wingL = addBox(body, 0.08, 0.24, 0.36, wing, -0.21, 0.45, -0.02);
    const wingR = addBox(body, 0.08, 0.24, 0.36, wing, 0.21, 0.45, -0.02);
    arms = [wingL, wingR];
    head = new THREE.Group();
    head.position.set(0, 0.72, 0.18);
    body.add(head);
    addBox(head, 0.26, 0.3, 0.26, feather, 0, 0, 0);
    addBox(head, 0.14, 0.08, 0.14, beak, 0, -0.02, 0.2);
    addBox(head, 0.08, 0.1, 0.06, wattle, 0, -0.13, 0.17);
    addDecal(head, 0.055, 0.055, '#1b1b1b', -0.08, 0.06, 0.132);
    addDecal(head, 0.055, 0.055, '#1b1b1b', 0.08, 0.06, 0.132);
    addBox(body, 0.16, 0.16, 0.2, feather, -0.12, 0.54, -0.28).rotation.x = -0.5;
    addBox(body, 0.16, 0.16, 0.2, feather, 0.08, 0.56, -0.28).rotation.x = -0.5;
    for (const [x, z] of [[-0.1, 0.05], [0.1, 0.05], [-0.1, -0.06], [0.1, -0.06]]) {
      const leg = makeLeg(group, 0.06, 0.28, 0.06, beak, x, 0.28, z, []);
      addBox(leg, 0.14, 0.04, 0.16, beak, 0, -0.26, 0.03);
      legs.push(leg);
    }
    dimensions = { width: 0.55, height: 0.75 };
  } else if (type === 'zombie' || type === 'skeleton') {
    const isSk = type === 'skeleton';
    const skin = lm(isSk ? '#d8d4c8' : '#4e7a3d');
    const shirt = lm(isSk ? '#c8c4b8' : '#2c7c78');
    const pants = lm(isSk ? '#bdb9ad' : '#3b3e86');
    const dark = lm(isSk ? '#3a3732' : '#2d4925');
    const thin = isSk ? 0.62 : 1.0;
    // legs
    for (const side of [-1, 1]) {
      const leg = makeLeg(group, 0.23 * (isSk ? 0.7 : 1), 0.72, 0.24, pants, side * 0.125, 0.72, 0, []);
      addBox(leg, 0.24 * (isSk ? 0.7 : 1), 0.1, 0.26, dark, 0, -0.67, 0.01);
      legs.push(leg);
    }
    // torso
    body = new THREE.Group();
    group.add(body);
    addBox(body, 0.48 * thin, 0.68, 0.26 * (isSk ? 0.7 : 1), shirt, 0, 1.06, 0);
    if (isSk) {
      for (const y of [0.86, 1.0, 1.14]) addBox(body, 0.4, 0.045, 0.2, dark, 0, y, 0.01);
    } else {
      addBox(body, 0.5, 0.18, 0.28, pants, 0, 0.77, 0);
      addBox(body, 0.09, 0.55, 0.02, dark, 0.07, 1.13, 0.135).rotation.z = 0.25;
    }
    // head
    head = new THREE.Group();
    head.position.set(0, 1.65, 0);
    body.add(head);
    addBox(head, 0.5, 0.5, 0.5, skin, 0, 0, 0);
    if (!isSk) {
      addBox(head, 0.52, 0.14, 0.52, dark, 0, 0.2, 0);
      addBox(head, 0.52, 0.26, 0.1, dark, 0, 0.06, -0.23);
      addDecal(head, 0.14, 0.1, '#132a12', -0.12, 0.01, 0.252);
      addDecal(head, 0.14, 0.1, '#132a12', 0.12, 0.01, 0.252);
      addDecal(head, 0.2, 0.06, '#223f1e', 0, -0.14, 0.252);
    } else {
      addDecal(head, 0.15, 0.14, '#151515', -0.12, 0.02, 0.252);
      addDecal(head, 0.15, 0.14, '#151515', 0.12, 0.02, 0.252);
      addDecal(head, 0.06, 0.05, '#6c6a64', 0, -0.09, 0.253);
      addDecal(head, 0.2, 0.035, '#4a4842', 0, -0.18, 0.253);
      for (let i = 0; i < 4; i++) addDecal(head, 0.28, 0.025, '#706d65', 0, -0.16 + i * 0.07, 0.253);
    }
    // zombie arms stretched forward; skeleton arms forward too
    for (const side of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(side * (isSk ? 0.27 : 0.35), 1.37, 0);
      const mesh = addBox(arm, 0.2 * (isSk ? 0.65 : 1), 0.68, 0.2 * (isSk ? 0.65 : 1), skin, 0, -0.28, 0);
      if (!isSk) {
        addBox(arm, 0.21, 0.22, 0.21, shirt, 0, -0.08, 0);
      }
      arm.rotation.x = -Math.PI / 2 + (side < 0 ? 0.08 : -0.05);
      group.add(arm);
      arms.push(arm);
      void mesh;
    }
    dimensions = { width: 0.65, height: 2.0 };
  } else if (type === 'creeper') {
    const green = lm('#53a84a');
    const greenDark = lm('#3e8c39');
    const greenLight = lm('#6cc160');
    const black = lm('#0c170b');
    for (const [x, z] of [[-0.16, 0.16], [0.16, 0.16], [-0.16, -0.16], [0.16, -0.16]]) {
      const leg = makeLeg(group, 0.24, 0.35, 0.28, greenDark, x, 0.35, z, []);
      addBox(leg, 0.25, 0.1, 0.29, green, 0, -0.3, 0);
      legs.push(leg);
    }
    body = new THREE.Group();
    group.add(body);
    addBox(body, 0.5, 0.74, 0.34, green, 0, 0.72, 0);
    // mottled spots (tiny thin boxes on faces)
    const spots = [[0.12, 0.88, 0.172, greenLight], [-0.12, 0.62, 0.172, greenDark], [0.18, 0.55, 0.172, greenLight], [-0.14, 0.85, -0.172, greenDark], [0.26, 0.78, 0.03, greenLight], [-0.26, 0.64, -0.06, greenDark]];
    for (const [x, y, z, m] of spots) addBox(body, 0.13, 0.13, 0.012, m, x, y, z);
    head = new THREE.Group();
    head.position.set(0, 1.37, 0);
    body.add(head);
    addBox(head, 0.52, 0.52, 0.5, green, 0, 0, 0);
    addDecal(head, 0.13, 0.13, black, -0.13, 0.07, 0.252);
    addDecal(head, 0.13, 0.13, black, 0.13, 0.07, 0.252);
    addDecal(head, 0.13, 0.2, black, 0, -0.05, 0.251);
    addDecal(head, 0.13, 0.13, black, -0.13, -0.14, 0.251);
    addDecal(head, 0.13, 0.13, black, 0.13, -0.14, 0.251);
    addDecal(head, 0.13, 0.08, black, -0.13, -0.21, 0.251);
    addDecal(head, 0.13, 0.08, black, 0.13, -0.21, 0.251);
    addBox(head, 0.14, 0.12, 0.52, greenLight, 0.1, 0.27, 0);
    addBox(head, 0.14, 0.1, 0.52, greenDark, -0.11, 0.27, 0);
    body.scale.set(1, 1, 1);
    dimensions = { width: 0.65, height: 1.72 };
  } else if (type === 'spider') {
    const dark = lm('#2c2226');
    const brown = lm('#3c2b2c');
    const red = lm('#c42121');
    body = new THREE.Group();
    group.add(body);
    addBox(body, 0.82, 0.58, 0.92, dark, 0, 0.52, -0.27);
    addBox(body, 0.6, 0.46, 0.52, brown, 0, 0.48, 0.28);
    addBox(body, 0.12, 0.14, 0.6, lm('#20181b'), 0, 0.8, -0.26);
    head = new THREE.Group();
    head.position.set(0, 0.47, 0.54);
    body.add(head);
    addBox(head, 0.46, 0.42, 0.42, brown, 0, 0, 0);
    for (const [x, y] of [[-0.13, 0.08], [0.13, 0.08], [-0.07, 0.01], [0.07, 0.01], [-0.17, 0.01], [0.17, 0.01], [-0.06, 0.15], [0.06, 0.15]]) {
      addDecal(head, 0.06, 0.06, red, x, y, 0.212);
    }
    addDecal(head, 0.18, 0.08, '#171012', 0, -0.13, 0.212);
    const legMats = [dark, brown];
    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const leg = new THREE.Group();
        leg.position.set(side * 0.28, 0.42, 0.28 - i * 0.19);
        const m = legMats[i % 2];
        const upper = addBox(leg, 0.55, 0.1, 0.1, m, side * 0.26, 0.1, 0);
        upper.rotation.z = side * 0.5;
        const lower = addBox(leg, 0.1, 0.55, 0.1, m, side * 0.5, -0.12, 0);
        lower.rotation.z = -side * 0.18;
        group.add(leg);
        legs.push(leg);
      }
    }
    dimensions = { width: 1.3, height: 0.9 };
  } else {
    // fallback blob
    const m = lm('#bb88cc');
    addBox(group, 0.6, 0.8, 0.6, m, 0, 0.4, 0);
    dimensions = { width: 0.6, height: 0.8 };
  }

  group.userData = {
    kind: 'mob', type, legs, arms, head, body, materials: mats,
    dimensions, phase: rnd() * Math.PI * 2, hurtFlash: 0, fusePulse: 0,
  };
  return group;
}

/** Animate limbs. `speed01` roughly 0..1, `fuse` 0..1 for creepers. */
export function animateModel(group, dt, speed01, state = 'idle', fuse = 0) {
  const ud = group.userData;
  const moving = speed01 > 0.08;
  if (moving) ud.phase += dt * (4.5 + speed01 * 8);
  const swing = moving ? Math.sin(ud.phase) * 0.65 * Math.min(1, speed01 + 0.25) : 0;
  if (ud.kind === 'player') {
    ud.legL.rotation.x = swing;
    ud.legR.rotation.x = -swing;
    ud.armL.rotation.x = -swing * 0.85;
    ud.armR.rotation.x = swing * 0.85;
    ud.head.rotation.y = Math.sin(ud.phase * 0.35) * 0.04;
    return;
  }
  if (ud.type === 'zombie' || ud.type === 'skeleton') {
    for (let i = 0; i < ud.legs.length; i++) ud.legs[i].rotation.x = (i === 0 ? 1 : -1) * swing;
    for (let i = 0; i < ud.arms.length; i++) {
      const base = -Math.PI / 2 + (i === 0 ? 0.08 : -0.05);
      ud.arms[i].rotation.x = base + Math.sin(ud.phase + i) * 0.08;
    }
    if (ud.head) ud.head.rotation.z = Math.sin(ud.phase * 0.5) * 0.04;
    return;
  }
  if (ud.type === 'spider') {
    for (let i = 0; i < ud.legs.length; i++) {
      ud.legs[i].rotation.y = Math.sin(ud.phase + i * 1.6) * (moving ? 0.35 : 0.05);
    }
    return;
  }
  if (ud.type === 'chicken') {
    for (let i = 0; i < ud.legs.length; i++) ud.legs[i].rotation.x = (i % 2 ? 1 : -1) * swing * 1.1;
    for (let i = 0; i < ud.arms.length; i++) ud.arms[i].rotation.z = Math.sin(ud.phase + i) * (moving ? 0.25 : 0.05) * (i ? -1 : 1);
    if (ud.head) ud.head.position.y = 0.72 + (moving ? Math.abs(Math.sin(ud.phase)) * 0.025 : 0);
    return;
  }
  // quadrupeds
  const order = [0, 1, 1, 0];
  for (let i = 0; i < ud.legs.length; i++) {
    const sign = i === 0 || i === 3 ? 1 : -1;
    ud.legs[i].rotation.x = sign * swing;
  }
  void order;
  if (ud.type === 'creeper') {
    const pulse = state === 'fuse' ? 1 + Math.sin(performance.now() * 0.03) * 0.06 + fuse * 0.12 : 1;
    group.scale.setScalar(pulse);
  }
  if (ud.head && ud.type !== 'creeper') {
    const targetYaw = state === 'chase' ? 0 : Math.sin(ud.phase * 0.22) * 0.18;
    ud.head.rotation.y += (targetYaw - ud.head.rotation.y) * Math.min(1, dt * 5);
  }
}

export function setModelHurt(group, amount) {
  const ud = group.userData;
  for (const m of ud.materials || []) {
    if (!m.emissive) continue;
    m.emissive.setRGB(amount * 0.65, 0, 0);
  }
}

export function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.isMesh) {
      o.geometry?.dispose?.();
      if (Array.isArray(o.material)) o.material.forEach((m) => { m.map?.dispose?.(); m.dispose?.(); });
      else if (o.material && !o.material.userData?.shared) {
        o.material.map?.dispose?.();
        o.material.dispose?.();
      }
    }
    if (o.isSprite) {
      o.material?.map?.dispose?.();
      o.material?.dispose?.();
    }
  });
}
