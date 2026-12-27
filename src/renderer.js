// Three.js world renderer: chunk streaming, day/night sky, weather, block
// entities, particles, held item overlay and a title-screen panorama mode.

import * as THREE from 'three';
import { buildChunkMesh } from './mesher.js';
import {
  BLOCK_BY_ID, BLOCK_BY_NAME, MOB_DEFS, getItemDef, WORLD_HEIGHT,
} from '../shared/constants.js';
import { SOLID_BY_ID } from '../shared/world.js';
import { hashString, mulberry32 } from '../shared/noise.js';
import {
  createPlayerModel, createMobModel, animateModel, setModelHurt, disposeObject,
} from './entityModels.js';

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const SKY_FRAG = `
uniform vec3 topColor;
uniform vec3 horizonColor;
uniform vec3 bottomColor;
varying vec3 vDir;
void main() {
  float h = normalize(vDir).y;
  vec3 col = mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.55));
  col = mix(col, bottomColor, clamp(-h * 3.5, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

const MIX = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
const sRGB = (hex) => {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
};
function mix3(a, b, t, out = [0, 0, 0]) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

const COL = {
  dayTop: sRGB('#3f7fd6'), dayHorizon: sRGB('#b4d8ff'), dayBottom: sRGB('#86aee0'),
  nightTop: sRGB('#040714'), nightHorizon: sRGB('#0c1328'), nightBottom: sRGB('#070b16'),
  sunset: sRGB('#ff8a4a'), sunsetTop: sRGB('#4a4f9a'),
  rainTop: sRGB('#4b5566'), rainHorizon: sRGB('#8a96a6'), rainBottom: sRGB('#5c6675'),
  underwaterTop: sRGB('#1c4f8f'), underwaterHorizon: sRGB('#2a6bb0'), underwaterBottom: sRGB('#143c72'),
  lavaTop: sRGB('#d64a10'), lavaHorizon: sRGB('#ff8a2a'), lavaBottom: sRGB('#b2380a'),
  flash: sRGB('#eef3ff'),
  nightTint: [0.26, 0.31, 0.46], dayTint: [1, 1, 1], sunsetTint: [1.0, 0.80, 0.64],
};

function makeCloudTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const rng = mulberry32(0xc10d5);
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(255,255,255,0.92)';
  for (let i = 0; i < 46; i++) {
    const x = Math.floor(rng() * 120);
    const y = Math.floor(rng() * 120);
    const w = 8 + Math.floor(rng() * 26);
    const h = 5 + Math.floor(rng() * 13);
    // Draw wrapped so the texture tiles cleanly.
    for (const ox of [0, -128, 128]) for (const oy of [0, -128, 128]) {
      if (x + w + ox < 0 || x + ox > 128 || y + h + oy < 0 || y + oy > 128) continue;
      g.fillRect(x + ox, y + oy, w, h);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSunTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,250,210,1)');
  grd.addColorStop(0.35, 'rgba(255,235,150,0.85)');
  grd.addColorStop(0.55, 'rgba(255,210,100,0.28)');
  grd.addColorStop(1, 'rgba(255,190,80,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#fffbe2';
  g.fillRect(22, 22, 20, 20);
  g.fillStyle = '#fff2a0';
  g.fillRect(18, 26, 28, 12);
  g.fillRect(26, 18, 12, 28);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

function makeMoonTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 8, 32, 32, 32);
  grd.addColorStop(0, 'rgba(210,225,255,0.55)');
  grd.addColorStop(1, 'rgba(160,190,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#dfe6f7';
  g.fillRect(19, 19, 26, 26);
  g.fillStyle = '#b9c3dc';
  const craters = [[23, 23, 6, 5], [36, 27, 5, 6], [26, 36, 7, 5], [38, 38, 4, 4]];
  for (const [x, y, w, h] of craters) g.fillRect(x, y, w, h);
  g.fillStyle = '#eef3ff';
  g.fillRect(21, 20, 22, 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

function makeTntProto() {
  const g = new THREE.Group();
  const red = new THREE.MeshLambertMaterial({ color: 0xb63a2c });
  const white = new THREE.MeshLambertMaterial({ color: 0xe8e4d8 });
  const dark = new THREE.MeshLambertMaterial({ color: 0x2a2a2a });
  for (const m of [red, white, dark]) m.userData.tntBase = m.color.clone();
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.94, 0.94), red);
  box.position.y = 0.5;
  g.add(box);
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.955, 0.3, 0.955), white);
  band.position.y = 0.5;
  g.add(band);
  // Crude TNT lettering drawn as three dark tiles per visible side.
  for (const side of [1, -1]) {
    for (let i = 0; i < 3; i++) {
      const tile = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.02), dark);
      tile.position.set(-0.24 + i * 0.24, 0.5, side * 0.478);
      g.add(tile);
      const tile2 = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.2, 0.16), dark);
      tile2.position.set(side * 0.478, 0.5, -0.24 + i * 0.24);
      g.add(tile2);
    }
  }
  return g;
}

function makeArrowProto() {
  const g = new THREE.Group();
  const wood = new THREE.MeshBasicMaterial({ color: 0x8a6238 });
  const tip = new THREE.MeshBasicMaterial({ color: 0xb9c0c8 });
  const feather = new THREE.MeshBasicMaterial({ color: 0xece8de });
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.62), wood);
  g.add(shaft);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.14), tip);
  head.position.z = 0.36;
  g.add(head);
  const f1 = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.02, 0.16), feather);
  f1.position.z = -0.3;
  g.add(f1);
  const f2 = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.13, 0.16), feather);
  f2.position.z = -0.3;
  g.add(f2);
  return g;
}

export class Renderer {
  constructor(canvas, atlas, icons) {
    this.canvas = canvas;
    this.atlas = atlas;
    this.icons = icons;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;
    this.renderer.sortObjects = true;

    this.scene = new THREE.Scene();
    this.fog = new THREE.Fog(0xb4d8ff, 40, 100);
    this.scene.fog = this.fog;
    this.camera = new THREE.PerspectiveCamera(75, 1, 0.06, 900);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x6b7486, 1.4);
    this.scene.add(this.hemi);
    this.sunLight = new THREE.DirectionalLight(0xfff2dd, 1.4);
    this.scene.add(this.sunLight);
    this.sunLight.target = this.camera;

    // Overlay scene for the first-person hand/held item.
    this.overlayScene = new THREE.Scene();
    this.overlayCamera = new THREE.PerspectiveCamera(75, 1, 0.02, 10);
    this.overlayScene.add(this.overlayCamera);
    this.handRoot = new THREE.Group();
    this.handRoot.position.set(0.38, -0.32, -0.62);
    this.overlayCamera.add(this.handRoot);
    this.itemRoot = new THREE.Group();
    this.handRoot.add(this.itemRoot);
    this.armMat = new THREE.MeshBasicMaterial({ color: 0xc99a72 });
    this.armMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.66), this.armMat);
    this.armMesh.position.set(0.12, -0.1, 0.22);
    this.armMesh.rotation.set(-0.2, 0.28, 0.1);
    this.handRoot.add(this.armMesh);

    this._heldCache = new Map();
    this._heldMats = [];
    this._heldId = null;
    this._heldHasItem = false;
    this.swingTime = 0;
    this.swingDuration = 0.26;
    this.equip = 1;
    this.bobPhase = 0;
    this.bobAmount = 0;
    this.heldTint = [1, 1, 1];

    // Shared chunk materials.
    this.blockMat = new THREE.MeshBasicMaterial({ map: atlas.texture, vertexColors: true });
    this.cutoutMat = new THREE.MeshBasicMaterial({ map: atlas.texture, vertexColors: true, alphaTest: 0.5 });
    this.waterMat = new THREE.MeshBasicMaterial({
      map: atlas.texture, vertexColors: true, transparent: true, opacity: 0.72,
      depthWrite: false, side: THREE.DoubleSide,
    });

    this.chunks = new Map();
    this.dirtyChunks = new Set();
    this.world = null;

    // Camera/game state.
    this.cam = { x: 0, y: 80, z: 0, yaw: 0, pitch: 0, eye: 0 };
    this.env = { time: 1000, day: 1, weather: 'clear', underwater: false, inLava: false };
    this.mode = 'panorama';
    this.fov = 75;
    this.radius = 6;
    this.panoYaw = 0;
    this.shake = 0;
    this.flash = 0;
    this.lightningTimer = 6;
    this.onLightning = null;
    this.onCreeperFuse = null;
    this.worldTime = 1000;
    this._skyCols = { top: [0, 0, 0], horizon: [0, 0, 0], bottom: [0, 0, 0] };
    this._tmpCol = new THREE.Color();
    this._tmpA = [0, 0, 0];
    this._tmpB = [0, 0, 0];
    this._tmpC = [0, 0, 0];

    this._setupSky();
    this._setupParticles();
    this._setupEntities();
    this._setupSelection();
    this._setupRain();

    this.otherPlayers = new Map();
    this.mobViews = new Map();
    this.projectileViews = new Map();
    this.tntViews = new Map();
    this.localPlayerId = null;

    this._blockColors = new Map();
    this._lastFrame = performance.now();
    this.resize();
  }

  // -------------------------------------------------------------------------
  // Setup helpers
  // -------------------------------------------------------------------------

  _setupSky() {
    this.skyUniforms = {
      topColor: { value: new THREE.Color(0x3f7fd6) },
      horizonColor: { value: new THREE.Color(0xb4d8ff) },
      bottomColor: { value: new THREE.Color(0x86aee0) },
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(480, 24, 14), skyMat);
    this.skyDome.renderOrder = -20;
    this.skyDome.frustumCulled = false;
    this.scene.add(this.skyDome);

    this.sunMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(95, 95),
      new THREE.MeshBasicMaterial({ map: makeSunTexture(), transparent: true, depthWrite: false, fog: false }),
    );
    this.sunMesh.renderOrder = -15;
    this.scene.add(this.sunMesh);

    this.moonMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(62, 62),
      new THREE.MeshBasicMaterial({ map: makeMoonTexture(), transparent: true, depthWrite: false, fog: false }),
    );
    this.moonMesh.renderOrder = -15;
    this.scene.add(this.moonMesh);

    // Stars
    const starCount = 520;
    const pos = new Float32Array(starCount * 3);
    const rng = mulberry32(0x57a25);
    for (let i = 0; i < starCount; i++) {
      const a = rng() * Math.PI * 2;
      const y = rng() * 0.92 + 0.06;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      pos[i * 3] = Math.cos(a) * r * 440;
      pos[i * 3 + 1] = y * 440;
      pos[i * 3 + 2] = Math.sin(a) * r * 440;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xffffff, size: 2.1, sizeAttenuation: false, transparent: true,
      opacity: 0, depthWrite: false, fog: false,
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -14;
    this.scene.add(this.stars);

    // Clouds
    this.cloudTex = makeCloudTexture();
    this.cloudMat = new THREE.MeshBasicMaterial({
      map: this.cloudTex, transparent: true, opacity: 0.72, depthWrite: false,
      side: THREE.DoubleSide, fog: false, color: 0xffffff,
    });
    this.clouds = new THREE.Mesh(new THREE.PlaneGeometry(1100, 1100), this.cloudMat);
    this.clouds.rotation.x = -Math.PI / 2;
    this.clouds.position.y = 137;
    this.clouds.renderOrder = -12;
    this.clouds.frustumCulled = false;
    this.scene.add(this.clouds);
    this.cloudScroll = 0;
  }

  _setupParticles() {
    this.maxParticles = 700;
    this.particles = [];
    this._pPos = new Float32Array(this.maxParticles * 3);
    this._pCol = new Float32Array(this.maxParticles * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this._pPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this._pCol, 3).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.particlePoints = new THREE.Points(g, new THREE.PointsMaterial({
      size: 0.14, sizeAttenuation: true, vertexColors: true, transparent: true,
      opacity: 0.95, depthWrite: false, fog: false,
    }));
    this.particlePoints.frustumCulled = false;
    this.particlePoints.renderOrder = 6;
    this.scene.add(this.particlePoints);
  }

  _setupEntities() {
    this.tntProto = makeTntProto();
    this.arrowProto = makeArrowProto();
  }

  _setupSelection() {
    const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004));
    this.highlight = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({
      color: 0x000000, transparent: true, opacity: 0.6, depthTest: true,
    }));
    this.highlight.visible = false;
    this.scene.add(this.highlight);
    const bEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.985, 0.985, 0.985));
    this.breakBox = new THREE.LineSegments(bEdges, new THREE.LineBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.6,
    }));
    this.breakBox.visible = false;
    this.scene.add(this.breakBox);
  }

  _setupRain() {
    const count = 520;
    this.rainCount = count;
    const pos = new Float32Array(count * 2 * 3);
    this._rainData = new Float32Array(count * 4);
    const rng = mulberry32(0x7a1f);
    for (let i = 0; i < count; i++) {
      const x = (rng() - 0.5) * 34;
      const y = rng() * 26 - 6;
      const z = (rng() - 0.5) * 34;
      const speed = 17 + rng() * 9;
      const len = 0.5 + rng() * 0.45;
      this._rainData[i * 4] = x;
      this._rainData[i * 4 + 1] = y;
      this._rainData[i * 4 + 2] = z;
      this._rainData[i * 4 + 3] = speed;
      pos[i * 6] = x; pos[i * 6 + 1] = y; pos[i * 6 + 2] = z;
      pos[i * 6 + 3] = x - 0.05; pos[i * 6 + 4] = y - len; pos[i * 6 + 5] = z + 0.04;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.rainGeo = geo;
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xa9c8ff, transparent: true, opacity: 0.5, depthWrite: false, fog: false,
    });
    this.rainLines = new THREE.LineSegments(geo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    this.rainLines.renderOrder = 5;
    this.scene.add(this.rainLines);
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.width = w; this.height = h;
    this.renderer.setSize(w, h, false);
    const asp = w / Math.max(1, h);
    this.camera.aspect = asp;
    this.camera.updateProjectionMatrix();
    this.overlayCamera.aspect = asp;
    this.overlayCamera.updateProjectionMatrix();
  }

  setFov(fov) {
    this.fov = Math.max(50, Math.min(120, Number(fov) || 75));
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
    this.overlayCamera.fov = this.fov;
    this.overlayCamera.updateProjectionMatrix();
  }

  setLocalPlayerId(id) {
    this.localPlayerId = id;
  }

  // -------------------------------------------------------------------------
  // World / chunks
  // -------------------------------------------------------------------------

  setWorld(world) {
    this.world = world;
    this.clearChunks();
  }

  clearChunks() {
    for (const chunk of this.chunks.values()) {
      for (const m of chunk.meshes) {
        this.scene.remove(m);
        m.geometry?.dispose?.();
      }
      this.scene.remove(chunk.group);
    }
    this.chunks.clear();
    this.dirtyChunks.clear();
  }

  _buildChunk(cx, cz) {
    if (!this.world) return;
    const key = `${cx},${cz}`;
    let chunk = this.chunks.get(key);
    if (chunk) {
      for (const m of chunk.meshes) {
        chunk.group.remove(m);
        m.geometry?.dispose?.();
      }
      chunk.meshes.length = 0;
    } else {
      const group = new THREE.Group();
      group.matrixAutoUpdate = false;
      this.scene.add(group);
      chunk = { cx, cz, group, meshes: [] };
      this.chunks.set(key, chunk);
    }
    const geos = buildChunkMesh(this.world, cx, cz, this.atlas);
    if (geos.solid) {
      const m = new THREE.Mesh(geos.solid, this.blockMat);
      m.matrixAutoUpdate = false;
      chunk.group.add(m);
      chunk.meshes.push(m);
    }
    if (geos.cutout) {
      const m = new THREE.Mesh(geos.cutout, this.cutoutMat);
      m.matrixAutoUpdate = false;
      chunk.group.add(m);
      chunk.meshes.push(m);
    }
    if (geos.water) {
      const m = new THREE.Mesh(geos.water, this.waterMat);
      m.matrixAutoUpdate = false;
      m.renderOrder = 2;
      chunk.group.add(m);
      chunk.meshes.push(m);
    }
  }

  markDirty(x, y, z) {
    const cx = x >> 4, cz = z >> 4;
    this.dirtyChunks.add(`${cx},${cz}`);
    if ((x & 15) === 0) this.dirtyChunks.add(`${cx - 1},${cz}`);
    if ((x & 15) === 15) this.dirtyChunks.add(`${cx + 1},${cz}`);
    if ((z & 15) === 0) this.dirtyChunks.add(`${cx},${cz - 1}`);
    if ((z & 15) === 15) this.dirtyChunks.add(`${cx},${cz + 1}`);
    if ((x & 15) === 0 && (z & 15) === 0) this.dirtyChunks.add(`${cx - 1},${cz - 1}`);
    if ((x & 15) === 15 && (z & 15) === 0) this.dirtyChunks.add(`${cx + 1},${cz - 1}`);
    if ((x & 15) === 0 && (z & 15) === 15) this.dirtyChunks.add(`${cx - 1},${cz + 1}`);
    if ((x & 15) === 15 && (z & 15) === 15) this.dirtyChunks.add(`${cx + 1},${cz + 1}`);
  }

  _wantedChunks(px, pz, radius) {
    const pcx = Math.floor(px) >> 4;
    const pcz = Math.floor(pz) >> 4;
    const r = Math.ceil(radius);
    const out = [];
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dz * dz > (radius + 0.4) * (radius + 0.4)) continue;
        const cx = pcx + dx, cz = pcz + dz;
        if (this.chunks.has(`${cx},${cz}`)) continue;
        out.push({ cx, cz, d: dx * dx + dz * dz });
      }
    }
    out.sort((a, b) => a.d - b.d);
    return out;
  }

  updateChunks(px, pz, radius, maxBuild = 1, budgetMs = 7) {
    if (!this.world) return 0;
    const pcx = Math.floor(px) >> 4;
    const pcz = Math.floor(pz) >> 4;
    const keep = Math.ceil(radius) + 2;
    for (const [key, chunk] of this.chunks) {
      if (Math.abs(chunk.cx - pcx) > keep || Math.abs(chunk.cz - pcz) > keep) {
        for (const m of chunk.meshes) {
          chunk.group.remove(m);
          m.geometry?.dispose?.();
        }
        this.scene.remove(chunk.group);
        this.chunks.delete(key);
        this.dirtyChunks.delete(key);
      }
    }
    const t0 = performance.now();
    let built = 0;
    if (this.dirtyChunks.size) {
      let n = 0;
      for (const key of [...this.dirtyChunks]) {
        this.dirtyChunks.delete(key);
        if (!this.chunks.has(key)) continue;
        const [cx, cz] = key.split(',').map(Number);
        this._buildChunk(cx, cz);
        built++;
        if (++n >= 4 || performance.now() - t0 > budgetMs * 1.6) break;
      }
    }
    const wanted = this._wantedChunks(px, pz, radius);
    for (const w of wanted) {
      if (built >= maxBuild && maxBuild > 0) break;
      if (performance.now() - t0 > budgetMs && built > 0) break;
      this._buildChunk(w.cx, w.cz);
      built++;
    }
    return wanted.length;
  }

  /** Build all chunks around a position while reporting progress. */
  async preloadArea(world, px, pz, radius, onProgress = null, isCancelled = null) {
    this.setWorld(world);
    const wanted = this._wantedChunks(px, pz, radius);
    const total = wanted.length;
    let done = 0;
    onProgress?.(0, total);
    let frameStart = performance.now();
    for (let i = 0; i < wanted.length; i++) {
      if (isCancelled?.()) return false;
      const w = wanted[i];
      this._buildChunk(w.cx, w.cz);
      done++;
      if (performance.now() - frameStart > 24) {
        onProgress?.(done, total);
        await new Promise((r) => requestAnimationFrame(r));
        frameStart = performance.now();
        if (isCancelled?.()) return false;
      }
    }
    onProgress?.(total, total);
    return true;
  }

  // -------------------------------------------------------------------------
  // Sky / weather / camera
  // -------------------------------------------------------------------------

  setCamera(x, y, z, yaw, pitch, eye = 1.62) {
    this.cam.x = x; this.cam.y = y; this.cam.z = z;
    this.cam.yaw = yaw; this.cam.pitch = pitch; this.cam.eye = eye;
  }

  setEnv(env) {
    Object.assign(this.env, env);
  }

  addShake(amount) {
    this.shake = Math.max(this.shake, Math.min(1.6, amount));
  }

  addFlash(amount) {
    this.flash = Math.max(this.flash, amount);
  }

  _updateSkyAndLighting(dt) {
    const t = this.worldTime;
    const a = (t / 24000) * Math.PI * 2;
    const sunH = Math.sin(a);
    const daylight = smooth(-0.16, 0.2, sunH);
    const night = 1 - daylight;
    const twilight = Math.max(0, 1 - Math.abs(sunH) / 0.32);
    const weather = this.env.weather || 'clear';
    const rainy = weather === 'rain' || weather === 'thunder';
    const thunder = weather === 'thunder';

    const top = this._tmpA, horizon = this._tmpB, bottom = this._tmpC;
    mix3(COL.nightTop, COL.dayTop, daylight, top);
    mix3(COL.nightHorizon, COL.dayHorizon, daylight, horizon);
    mix3(COL.nightBottom, COL.dayBottom, daylight, bottom);
    // Warm twilight band near the horizon.
    if (twilight > 0.01 && sunH > -0.25) {
      mix3(top, COL.sunsetTop, twilight * 0.38, top);
      mix3(horizon, COL.sunset, twilight * 0.72, horizon);
      mix3(bottom, COL.sunset, twilight * 0.25, bottom);
    }
    if (rainy) {
      const k = thunder ? 0.26 : 0.36;
      mix3(top, COL.rainTop, k, top);
      mix3(horizon, COL.rainHorizon, k, horizon);
      mix3(bottom, COL.rainBottom, k, bottom);
    }
    // Rain darkens the daylight.
    const rainDim = rainy ? (thunder ? 0.62 : 0.78) : 1;
    if (this.env.underwater || this.env.inLava) {
      if (this.env.inLava) {
        mix3(COL.lavaTop, COL.lavaHorizon, daylight, top);
        mix3(COL.lavaHorizon, COL.lavaHorizon, daylight, horizon);
        mix3(COL.lavaBottom, COL.lavaBottom, daylight, bottom);
      } else {
        mix3(COL.underwaterTop, COL.underwaterTop, 1, top);
        horizon[0] = COL.underwaterHorizon[0]; horizon[1] = COL.underwaterHorizon[1]; horizon[2] = COL.underwaterHorizon[2];
        bottom[0] = COL.underwaterBottom[0]; bottom[1] = COL.underwaterBottom[1]; bottom[2] = COL.underwaterBottom[2];
        const k = 0.65 + 0.35 * daylight;
        top[0] *= k; top[1] *= k; top[2] *= k;
        horizon[0] *= k; horizon[1] *= k; horizon[2] *= k;
      }
    }
    if (this.flash > 0.01) {
      const f = Math.min(1, this.flash);
      mix3(top, COL.flash, f * 0.72, top);
      mix3(horizon, COL.flash, f * 0.8, horizon);
      mix3(bottom, COL.flash, f * 0.5, bottom);
    }

    this.skyUniforms.topColor.value.setRGB(top[0], top[1], top[2], THREE.SRGBColorSpace);
    this.skyUniforms.horizonColor.value.setRGB(horizon[0], horizon[1], horizon[2], THREE.SRGBColorSpace);
    this.skyUniforms.bottomColor.value.setRGB(bottom[0], bottom[1], bottom[2], THREE.SRGBColorSpace);

    // Fog
    const renderRadius = this.mode === 'panorama' ? Math.max(4, this.radius) : this.radius;
    let fogFar = Math.max(60, renderRadius * 16 * 0.95);
    let fogNear = fogFar * 0.42;
    if (rainy) { fogFar *= thunder ? 0.68 : 0.82; fogNear *= 0.7; }
    if (this.env.inLava) { fogNear = 0.2; fogFar = 5; }
    else if (this.env.underwater) { fogNear = 0.3; fogFar = 24; }
    this.fog.near = fogNear;
    this.fog.far = fogFar;
    let fr = horizon[0], fg = horizon[1], fb = horizon[2];
    if (!this.env.underwater && !this.env.inLava) {
      // Fog is a touch brighter/cooler than the sky horizon.
      mix3(horizon, top, 0.15, this._tmpA);
      fr = this._tmpA[0]; fg = this._tmpA[1]; fb = this._tmpA[2];
    }
    this.fog.color.setRGB(fr, fg, fb, THREE.SRGBColorSpace);

    // Block / entity tint
    const tint = [0, 0, 0];
    mix3(COL.nightTint, COL.dayTint, daylight, tint);
    if (twilight > 0.01 && sunH > -0.1) {
      mix3(tint, COL.sunsetTint, tint[0] * twilight * 0.32, tint);
    }
    const lightMul = (0.55 + 0.45 * daylight) * rainDim;
    if (this.env.underwater && !this.env.inLava) { tint[0] *= 0.55; tint[1] *= 0.8; tint[2] *= 1.05; }
    if (this.env.inLava) { tint[0] = 1.1; tint[1] = 0.45; tint[2] = 0.18; }
    if (this.flash > 0.01) {
      const f = Math.min(0.8, this.flash * 0.8);
      tint[0] = MIX(tint[0], 1.15, f); tint[1] = MIX(tint[1], 1.15, f); tint[2] = MIX(tint[2], 1.15, f);
    }
    this._tmpCol.setRGB(
      clamp01(tint[0] * lightMul), clamp01(tint[1] * lightMul), clamp01(tint[2] * lightMul),
      THREE.SRGBColorSpace,
    );
    this.blockMat.color.copy(this._tmpCol);
    this.cutoutMat.color.copy(this._tmpCol);
    this.waterMat.color.copy(this._tmpCol);

    // Daylight for held item (slightly brighter than world tint so it stays readable).
    this.heldTint[0] = Math.max(0.42, tint[0] * lightMul);
    this.heldTint[1] = Math.max(0.42, tint[1] * lightMul);
    this.heldTint[2] = Math.max(0.42, tint[2] * lightMul);

    // Lights for entity models.
    this.hemi.intensity = (0.45 + 1.25 * daylight) * rainDim;
    this.hemi.color.setRGB(MIX(0.55, 1, daylight), MIX(0.65, 1, daylight), MIX(1, 1, daylight));
    this.hemi.groundColor.setRGB(0.25 + 0.2 * daylight, 0.26 + 0.22 * daylight, 0.3 + 0.25 * daylight);
    const sunDir = new THREE.Vector3(Math.cos(a) * 0.75, Math.sin(a), 0.38).normalize();
    this.sunLight.intensity = 1.7 * daylight * rainDim + 0.06;
    this.sunLight.position.set(this.cam.x + sunDir.x * 30, this.cam.y + sunDir.y * 30, this.cam.z + sunDir.z * 30);

    // Follow the camera.
    const camX = this.camera.position.x, camY = this.camera.position.y, camZ = this.camera.position.z;
    this.skyDome.position.set(camX, camY, camZ);
    this.stars.position.set(camX, camY, camZ);
    this.starMat.opacity = night * 0.95;
    this.sunMesh.position.set(camX + sunDir.x * 430, camY + sunDir.y * 430, camZ + sunDir.z * 430);
    this.sunMesh.lookAt(camX, camY, camZ);
    this.sunMesh.visible = sunDir.y > -0.25;
    this.sunMesh.material.opacity = rainy ? 0.35 : 1;
    this.sunMesh.material.transparent = rainy;
    this.moonMesh.position.set(camX - sunDir.x * 430, camY - sunDir.y * 430, camZ - sunDir.z * 430);
    this.moonMesh.lookAt(camX, camY, camZ);
    this.moonMesh.visible = sunDir.y < 0.25;
    this.moonMesh.material.opacity = rainy ? 0.3 : 1;
    this.moonMesh.material.transparent = rainy;

    // Clouds drift.
    this.cloudScroll += dt * 0.0035;
    this.cloudTex.offset.x = this.cloudScroll;
    this.clouds.position.set(camX, 138, camZ);
    this.cloudMat.color.setRGB(
      MIX(0.16, 1, daylight) * (rainy ? 0.55 : 1),
      MIX(0.18, 1, daylight) * (rainy ? 0.57 : 1),
      MIX(0.26, 1, daylight) * (rainy ? 0.62 : 1),
      THREE.SRGBColorSpace,
    );
    this.cloudMat.opacity = rainy ? 0.9 : 0.72;

    // Thunderstorm lightning.
    if (thunder && this.mode !== 'panorama') {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = 5 + Math.random() * 14;
        this.flash = 1;
        this.onLightning?.();
      }
    }
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 3.6);
  }

  _updateRain(dt) {
    const weather = this.env.weather || 'clear';
    const active = (weather === 'rain' || weather === 'thunder') && !this.env.underwater && !this.env.inLava && this.mode !== 'panorama';
    this.rainLines.visible = active;
    if (!active) return;
    this.rainLines.position.set(this.cam.x, this.cam.y + 2, this.cam.z);
    const arr = this.rainGeo.attributes.position.array;
    const d = this._rainData;
    const count = weather === 'thunder' ? this.rainCount : Math.floor(this.rainCount * 0.65);
    this.rainGeo.setDrawRange(0, count * 2);
    for (let i = 0; i < count; i++) {
      let y = d[i * 4 + 1] - d[i * 4 + 3] * dt;
      if (y < -12) {
        y += 26;
        d[i * 4] = (Math.random() - 0.5) * 34;
        d[i * 4 + 2] = (Math.random() - 0.5) * 34;
      }
      d[i * 4 + 1] = y;
      const x = d[i * 4], z = d[i * 4 + 2];
      const len = 0.55 + d[i * 4 + 3] * 0.03;
      arr[i * 6] = x; arr[i * 6 + 1] = y; arr[i * 6 + 2] = z;
      arr[i * 6 + 3] = x - 0.08; arr[i * 6 + 4] = y - len; arr[i * 6 + 5] = z + 0.05;
    }
    this.rainGeo.attributes.position.needsUpdate = true;
    this.rainMat.opacity = weather === 'thunder' ? 0.58 : 0.42;
  }

  // -------------------------------------------------------------------------
  // Entities
  // -------------------------------------------------------------------------

  clearEntities() {
    for (const p of this.otherPlayers.values()) {
      this.scene.remove(p.model);
      disposeObject(p.model);
    }
    this.otherPlayers.clear();
    for (const m of this.mobViews.values()) {
      this.scene.remove(m.model);
      disposeObject(m.model);
    }
    this.mobViews.clear();
    for (const p of this.projectileViews.values()) this.scene.remove(p.group);
    this.projectileViews.clear();
    for (const t of this.tntViews.values()) {
      this.scene.remove(t.group);
      t.group.traverse((o) => { if (o.isMesh && o.material?._tntOwned) o.material.dispose?.(); });
    }
    this.tntViews.clear();
    this.particles.length = 0;
    this.particlePoints.geometry.setDrawRange(0, 0);
    this.highlight.visible = false;
    this.breakBox.visible = false;
    this.flash = 0;
    this.shake = 0;
    this.rainLines.visible = false;
  }

  upsertOtherPlayer(p) {
    if (!p || p.id == null || p.id === this.localPlayerId) return;
    let view = this.otherPlayers.get(p.id);
    if (!view) {
      const model = createPlayerModel(p.name);
      model.position.set(p.x, p.y, p.z);
      model.rotation.y = (p.yaw || 0) + Math.PI;
      this.scene.add(model);
      view = {
        id: p.id, name: p.name, model,
        x: p.x, y: p.y, z: p.z,
        tx: p.x, ty: p.y, tz: p.z,
        yaw: (p.yaw || 0), tyaw: (p.yaw || 0),
        speed: 0, alive: p.alive !== false,
      };
      this.otherPlayers.set(p.id, view);
    } else {
      view.tx = p.x; view.ty = p.y; view.tz = p.z;
      if (typeof p.yaw === 'number') view.tyaw = p.yaw;
      if (typeof p.alive === 'boolean') view.alive = p.alive;
    }
  }

  moveOtherPlayer(msg) {
    const view = this.otherPlayers.get(msg.id);
    if (!view) return;
    view.tx = msg.x; view.ty = msg.y; view.tz = msg.z;
    if (typeof msg.yaw === 'number') view.tyaw = msg.yaw;
    if (typeof msg.alive === 'boolean') view.alive = msg.alive;
  }

  removeOtherPlayer(id) {
    const view = this.otherPlayers.get(id);
    if (!view) return;
    this.scene.remove(view.model);
    disposeObject(view.model);
    this.otherPlayers.delete(id);
  }

  upsertMob(m) {
    if (!m || m.id == null) return;
    let view = this.mobViews.get(m.id);
    if (!view) {
      const model = createMobModel(m.type);
      model.position.set(m.x, m.y, m.z);
      model.rotation.y = m.yaw || 0;
      this.scene.add(model);
      view = {
        id: m.id, type: m.type, model,
        x: m.x, y: m.y, z: m.z,
        tx: m.x, ty: m.y, tz: m.z,
        yaw: m.yaw || 0, tyaw: m.yaw || 0,
        hp: m.hp ?? (MOB_DEFS[m.type]?.health || 10),
        state: m.st || 'idle', fuse: m.f || 0,
        onFire: !!m.onFire, hurt: 0, speed: 0, fireTick: Math.random(),
      };
      this.mobViews.set(m.id, view);
      animateModel(model, 0.016, 0, view.state, view.fuse / 30);
    } else {
      const prevState = view.state;
      view.tx = m.x; view.ty = m.y; view.tz = m.z;
      if (typeof m.yaw === 'number') view.tyaw = m.yaw;
      if (typeof m.hp === 'number') view.hp = m.hp;
      if (m.st) view.state = m.st;
      if (typeof m.f === 'number') view.fuse = m.f;
      if (typeof m.onFire === 'boolean') view.onFire = m.onFire;
      if (view.state === 'fuse' && prevState !== 'fuse') this.onCreeperFuse?.(view.id);
      if (Math.hypot(view.x - view.tx, view.y - view.ty, view.z - view.tz) > 6) {
        view.x = view.tx; view.y = view.ty; view.z = view.tz;
      }
    }
  }

  hurtMobView(id, hp) {
    const view = this.mobViews.get(id);
    if (!view) return;
    view.hurt = 1;
    if (typeof hp === 'number') view.hp = hp;
  }

  killMobView(id, x, y, z, type) {
    const view = this.mobViews.get(id);
    if (view) {
      const px = view.x, py = view.y, pz = view.z;
      this.scene.remove(view.model);
      disposeObject(view.model);
      this.mobViews.delete(id);
      this.spawnMobDeath(px, py + (MOB_DEFS[view.type]?.height || 1) * 0.5, pz, view.type);
    } else if (x != null) {
      this.spawnMobDeath(x, y + 0.6, z, type);
    }
  }

  removeMobView(id) {
    const view = this.mobViews.get(id);
    if (!view) return;
    this.scene.remove(view.model);
    disposeObject(view.model);
    this.mobViews.delete(id);
  }

  spawnProjectile(p) {
    if (!p || p.id == null) return;
    if (this.projectileViews.has(p.id)) return;
    const group = this.arrowProto.clone(true);
    group.position.set(p.x, p.y, p.z);
    this.scene.add(group);
    this.projectileViews.set(p.id, {
      id: p.id, group, x: p.x, y: p.y, z: p.z,
      vx: p.vx || 0, vy: p.vy || 0, vz: p.vz || 0,
      sx: p.x, sy: p.y, sz: p.z, snapAge: 2,
    });
  }

  syncProjectiles(list) {
    if (!Array.isArray(list)) return;
    for (const p of list) {
      let view = this.projectileViews.get(p.id);
      if (!view) { this.spawnProjectile(p); view = this.projectileViews.get(p.id); }
      if (!view) continue;
      view.vx = p.vx ?? view.vx; view.vy = p.vy ?? view.vy; view.vz = p.vz ?? view.vz;
      view.sx = p.x; view.sy = p.y; view.sz = p.z; view.snapAge = 0;
    }
  }

  removeProjectile(id) {
    const view = this.projectileViews.get(id);
    if (!view) return;
    this.scene.remove(view.group);
    this.projectileViews.delete(id);
  }

  spawnTnt(t) {
    if (!t || t.id == null) return;
    let view = this.tntViews.get(t.id);
    if (view) {
      if (typeof t.fuse === 'number') view.fuse = t.fuse;
      if (typeof t.x === 'number') { view.x = t.x; view.y = t.y; view.z = t.z; }
      return;
    }
    const group = this.tntProto.clone(true);
    group.traverse((o) => {
      if (o.isMesh && o.material) {
        o.material = o.material.clone();
        if (!o.material.userData) o.material.userData = {};
        if (!o.material.userData.tntBase) o.material.userData.tntBase = o.material.color.clone();
        o.material._tntOwned = true;
      }
    });
    const x = t.x ?? 0, y = t.y ?? 0, z = t.z ?? 0;
    group.position.set(x, y, z);
    this.scene.add(group);
    view = { id: t.id, group, x, y, z, fuse: t.fuse ?? 55 };
    this.tntViews.set(t.id, view);
  }

  syncTnts(list) {
    if (!Array.isArray(list)) return;
    for (const t of list) {
      const view = this.tntViews.get(t.id);
      if (view && typeof t.fuse === 'number') view.fuse = t.fuse;
    }
  }

  removeTnt(id) {
    const view = this.tntViews.get(id);
    if (!view) return;
    this.scene.remove(view.group);
    view.group.traverse((o) => { if (o.isMesh && o.material?._tntOwned) o.material.dispose?.(); });
    this.tntViews.delete(id);
  }

  // -------------------------------------------------------------------------
  // Particles
  // -------------------------------------------------------------------------

  _blockParticleColor(id) {
    let col = this._blockColors.get(id);
    if (col) return col;
    const def = BLOCK_BY_ID[id];
    let rgb = [0.7, 0.7, 0.7];
    if (def) {
      try {
        const tile = this.atlas.getTileCanvas(def.faceTile('side'));
        const d = tile.getContext('2d').getImageData(0, 0, 16, 16).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 80) continue;
          r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
        }
        if (n > 0) rgb = [r / n / 255, g / n / 255, b / n / 255];
      } catch { /* ignore */ }
    }
    const c = new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
    col = [c.r, c.g, c.b];
    this._blockColors.set(id, col);
    return col;
  }

  spawnParticle(x, y, z, vx, vy, vz, life, rgb, opts = {}) {
    if (this.particles.length >= this.maxParticles) this.particles.shift();
    this.particles.push({
      x, y, z, vx, vy, vz,
      life, maxLife: life,
      r: rgb[0], g: rgb[1], b: rgb[2],
      grav: opts.grav ?? 18,
      drag: opts.drag ?? 0.6,
      size: opts.size ?? 1,
    });
  }

  spawnBlockBreak(x, y, z, id, count = 16) {
    const col = this._blockParticleColor(id);
    for (let i = 0; i < count; i++) {
      const r = 0.9 + Math.random() * 0.25;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 0.8, y + Math.random() * 0.8, z + (Math.random() - 0.5) * 0.8,
        (Math.random() - 0.5) * 3.2, Math.random() * 3.2 + 0.6, (Math.random() - 0.5) * 3.2,
        0.45 + Math.random() * 0.5,
        [Math.min(1, col[0] * r), Math.min(1, col[1] * r), Math.min(1, col[2] * r)],
      );
    }
  }

  spawnBlockHit(x, y, z, id, nx, ny, nz) {
    const col = this._blockParticleColor(id);
    for (let i = 0; i < 3; i++) {
      const r = 0.85 + Math.random() * 0.25;
      this.spawnParticle(
        x + 0.5 + nx * 0.52 + (nx ? 0 : (Math.random() - 0.5) * 0.8),
        y + 0.5 + ny * 0.52 + (ny ? 0 : (Math.random() - 0.5) * 0.8),
        z + 0.5 + nz * 0.52 + (nz ? 0 : (Math.random() - 0.5) * 0.8),
        nx * 1.5 + (Math.random() - 0.5) * 1.4,
        Math.random() * 1.6 + 0.3,
        nz * 1.5 + (Math.random() - 0.5) * 1.4,
        0.3 + Math.random() * 0.3,
        [Math.min(1, col[0] * r), Math.min(1, col[1] * r), Math.min(1, col[2] * r)],
      );
    }
  }

  spawnExplosion(x, y, z, radius = 4) {
    const n = 85;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const el = Math.random() * Math.PI - Math.PI / 2;
      const sp = (2 + Math.random() * 7) * (radius / 4);
      const smoke = Math.random() < 0.62;
      const rgb = smoke
        ? [0.32 + Math.random() * 0.22, 0.32 + Math.random() * 0.22, 0.34 + Math.random() * 0.22]
        : [1.0, 0.5 + Math.random() * 0.35, 0.12 + Math.random() * 0.15];
      this.spawnParticle(
        x + (Math.random() - 0.5) * radius * 0.8,
        y + (Math.random() - 0.5) * radius * 0.6,
        z + (Math.random() - 0.5) * radius * 0.8,
        Math.cos(a) * Math.cos(el) * sp,
        Math.sin(el) * sp + 2,
        Math.sin(a) * Math.cos(el) * sp,
        0.6 + Math.random() * 1.1,
        rgb,
        { grav: smoke ? -2.5 : 3, drag: 1.4 },
      );
    }
  }

  spawnMobDeath(x, y, z, type = 'pig') {
    const rgb = type === 'creeper' ? [0.45, 0.8, 0.4]
      : type === 'zombie' || type === 'skeleton' ? [0.75, 0.8, 0.65]
        : type === 'spider' ? [0.3, 0.24, 0.26]
          : [0.92, 0.9, 0.86];
    for (let i = 0; i < 20; i++) {
      const r = 0.8 + Math.random() * 0.3;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 0.7, y + (Math.random() - 0.5) * 0.6, z + (Math.random() - 0.5) * 0.7,
        (Math.random() - 0.5) * 2.6, Math.random() * 2.2 + 0.4, (Math.random() - 0.5) * 2.6,
        0.4 + Math.random() * 0.5,
        [Math.min(1, rgb[0] * r), Math.min(1, rgb[1] * r), Math.min(1, rgb[2] * r)],
        { grav: 5 },
      );
    }
  }

  spawnEatParticles(x, y, z, id) {
    const col = this._blockParticleColor(id);
    for (let i = 0; i < 6; i++) {
      this.spawnParticle(
        x + (Math.random() - 0.5) * 0.3, y + 1.2 + (Math.random() - 0.5) * 0.2, z + (Math.random() - 0.5) * 0.3,
        (Math.random() - 0.5) * 1.5, Math.random() * 1.4, (Math.random() - 0.5) * 1.5,
        0.35 + Math.random() * 0.25, col, { grav: 8 },
      );
    }
  }

  _updateParticles(dt) {
    const pos = this._pPos, col = this._pCol;
    let n = 0;
    const world = this.world;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.vy -= p.grav * dt;
      if (p.drag) {
        const f = Math.max(0, 1 - p.drag * dt);
        p.vx *= f; p.vz *= f;
        if (p.grav < 0) p.vy *= f;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (world && p.vy < 0) {
        const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
        if (by >= 0 && by < WORLD_HEIGHT && SOLID_BY_ID[world.getBlock(bx, by, bz)]) {
          p.y = by + 1.02;
          p.vy *= -0.25; p.vx *= 0.6; p.vz *= 0.6;
        }
      }
    }
    for (let i = 0; i < this.particles.length && n < this.maxParticles; i++) {
      const p = this.particles[i];
      const fade = Math.min(1, (p.life / p.maxLife) * 3.2);
      pos[n * 3] = p.x; pos[n * 3 + 1] = p.y; pos[n * 3 + 2] = p.z;
      col[n * 3] = p.r * fade; col[n * 3 + 1] = p.g * fade; col[n * 3 + 2] = p.b * fade;
      n++;
    }
    const geo = this.particlePoints.geometry;
    geo.setDrawRange(0, n);
    if (n > 0) {
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
    }
    this.particlePoints.material.opacity = 0.95;
  }

  // -------------------------------------------------------------------------
  // Held item overlay
  // -------------------------------------------------------------------------

  setHandSkin(color) {
    this.armMat.color.set(color || '#c99a72');
    this._handSkinHex = color || '#c99a72';
  }

  swing() {
    if (this.swingTime <= 0.06) this.swingTime = this.swingDuration;
  }

  setHeldItem(id) {
    if (id === this._heldId) return;
    this._heldId = id;
    this.equip = 0;
    if (this.itemRoot.children.length) {
      this.itemRoot.remove(this.itemRoot.children[0]);
    }
    // Find or build cached object.
    let entry = this._heldCache.get(id);
    if (!entry) {
      entry = this._buildHeldObject(id);
      this._heldCache.set(id, entry);
    }
    if (entry) {
      this.itemRoot.add(entry);
      this.itemRoot.visible = true;
    } else {
      this.itemRoot.visible = false;
    }
    this._heldHasItem = !!entry;
    this.armMesh.visible = true;
    // Empty hand: arm centered; holding item: arm pulled down/right.
    this.handRoot.position.set(
      this._heldHasItem ? 0.41 : 0.3,
      this._heldHasItem ? -0.33 : -0.34,
      this._heldHasItem ? -0.64 : -0.58,
    );
  }

  _buildHeldObject(id) {
    const def = getItemDef(id);
    if (!def || id === 0) return null;
    const group = new THREE.Group();
    const isCube = def.type === 'block' && def.render === 'cube';
    if (isCube) {
      const geo = new THREE.BoxGeometry(0.34, 0.34, 0.34);
      const uv = geo.attributes.uv;
      const pos = geo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const tiles = [def.faceTile('side'), def.faceTile('side'), def.faceTile('top'), def.faceTile('bottom'), def.faceTile('side'), def.faceTile('side')];
      const shades = [0.8, 0.8, 1.0, 0.56, 0.9, 0.78];
      for (let f = 0; f < 6; f++) {
        const uvq = this.atlas.getUV(tiles[f]);
        for (let v = 0; v < 4; v++) {
          const i = f * 4 + v;
          const ou = uv.getX(i), ov = uv.getY(i);
          uv.setXY(i, ou > 0.5 ? uvq.u1 : uvq.u0, ov > 0.5 ? uvq.vTop : uvq.vBottom);
          colors[i * 3] = shades[f]; colors[i * 3 + 1] = shades[f]; colors[i * 3 + 2] = shades[f];
        }
      }
      uv.needsUpdate = true;
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const mat = new THREE.MeshBasicMaterial({ map: this.atlas.texture, vertexColors: true, alphaTest: 0.5 });
      const mesh = new THREE.Mesh(geo, mat);
      group.add(mesh);
      group.rotation.set(0.16, -0.68, 0.06);
      this._heldMats.push({ mat, kind: 'cube' });
    } else {
      const canvas = this.icons.getCanvas(id);
      if (!canvas) return null;
      const tex = new THREE.CanvasTexture(canvas);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide });
      const geo = new THREE.PlaneGeometry(0.44, 0.44);
      const mesh = new THREE.Mesh(geo, mat);
      group.add(mesh);
      // Cross/torch blocks look nicer as flat icons; tools/items tilt inward.
      if (def.type === 'block') group.rotation.set(0.05, -0.5, 0.05);
      else group.rotation.set(0.12, -0.55, 0.1);
      group.position.set(0.01, 0.0, 0.03);
      this._heldMats.push({ mat, kind: 'flat' });
    }
    group.userData.itemId = id;
    return group;
  }

  _updateHand(dt, moving, speed01) {
    const targetBob = moving ? Math.min(1, 0.35 + speed01) : 0;
    this.bobAmount += (targetBob - this.bobAmount) * Math.min(1, dt * 8);
    if (moving) this.bobPhase += dt * (5.5 + speed01 * 6.5);
    this.equip = Math.min(1, this.equip + dt * 6);
    let swing = 0;
    if (this.swingTime > 0) {
      this.swingTime = Math.max(0, this.swingTime - dt);
      const p = 1 - this.swingTime / this.swingDuration;
      swing = Math.sin(Math.min(1, p) * Math.PI);
    }
    const bobY = Math.sin(this.bobPhase * 2) * 0.022 * this.bobAmount;
    const bobX = Math.cos(this.bobPhase) * 0.018 * this.bobAmount;
    const baseX = this._heldHasItem ? 0.41 : 0.3;
    const baseY = this._heldHasItem ? -0.33 : -0.34;
    const baseZ = this._heldHasItem ? -0.64 : -0.58;
    this.handRoot.position.set(
      baseX + bobX + swing * 0.02,
      baseY + bobY - (1 - this.equip) * (1 - this.equip) * 0.3 + swing * 0.03,
      baseZ - swing * 0.1,
    );
    this.handRoot.rotation.set(-swing * 0.85, swing * 0.25, -swing * 0.22);
    this.itemRoot.rotation.set(0, swing * 0.15, 0);
    this.armMesh.visible = true;

    // Apply daylight tint to held materials.
    const [r, g, b] = this.heldTint;
    for (const { mat, kind } of this._heldMats) {
      if (kind === 'cube') mat.color.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
      else mat.color.setRGB(Math.max(0.55, r), Math.max(0.55, g), Math.max(0.55, b), THREE.LinearSRGBColorSpace);
    }
    if (this._handSkinHex) {
      this.armMat.color.set(this._handSkinHex).multiplyScalar(Math.max(0.45, (r + g + b) / 3));
    }
  }

  // -------------------------------------------------------------------------
  // Panorama (title screen background)
  // -------------------------------------------------------------------------

  async startPanorama(world, px, py, pz, isCancelled = null) {
    this.mode = 'panorama';
    this.clearEntities();
    this.setWorld(world);
    this.panoYaw = 0.6;
    this.radius = 4;
    this.camera.fov = 72;
    this.camera.updateProjectionMatrix();
    this.cam = { x: px, y: py + 9, z: pz, yaw: 0.6, pitch: -0.12, eye: 0 };
    this.env.time = 1000; this.env.weather = 'clear';
    this.env.underwater = false; this.env.inLava = false;
    this.worldTime = 4300;
    await this.preloadArea(world, px, pz, 4, (done, total) => {
      this._panoramaProgress = total ? done / total : 1;
    }, isCancelled);
    return !isCancelled?.();
  }

  // -------------------------------------------------------------------------
  // Frame update & render
  // -------------------------------------------------------------------------

  setCameraState(state) {
    if (!state) return;
    if (state.x !== undefined) this.cam = { ...this.cam, ...state };
  }

  frame(dt) {
    dt = Math.min(0.1, Math.max(0.0001, dt));
    if (this.mode === 'panorama') {
      this.panoYaw += dt * 0.028;
      this.worldTime = 4300 + Math.sin(performance.now() * 0.00005) * 100;
      const cam = this.camera;
      cam.position.set(this.cam.x, this.cam.y, this.cam.z);
      const y = this.panoYaw;
      cam.rotation.set(-0.1 + Math.sin(performance.now() * 0.00013) * 0.015, y, 0);
      this._updateSkyAndLighting(dt);
      this.updateChunks(this.cam.x, this.cam.z, 4, 1, 5);
      this._updateParticles(dt);
      this.renderer.setClearColor(0x000000, 1);
      this.renderer.clear();
      this.renderer.render(this.scene, cam);
      return;
    }

    // Game mode: camera follows player state set via setCamera.
    const cam = this.camera;
    cam.fov = this.fov;
    cam.position.set(this.cam.x, this.cam.y + this.cam.eye, this.cam.z);
    let yaw = this.cam.yaw, pitch = this.cam.pitch;
    if (this.shake > 0.001) {
      const s = this.shake;
      yaw += (Math.random() - 0.5) * s * 0.09;
      pitch += (Math.random() - 0.5) * s * 0.09;
      cam.position.x += (Math.random() - 0.5) * s * 0.08;
      cam.position.y += (Math.random() - 0.5) * s * 0.08;
      this.shake = Math.max(0, this.shake - dt * (2.6 + this.shake * 3));
    }
    cam.rotation.set(pitch, yaw, 0);

    this._updateSkyAndLighting(dt);
    this._updateRain(dt);
    this.updateChunks(this.cam.x, this.cam.z, this.radius, 1, 6);
    this._updateOtherPlayers(dt);
    this._updateMobs(dt);
    this._updateProjectiles(dt);
    this._updateTnts(dt);
    this._updateParticles(dt);
    const moving = this._moving || false;
    this._updateHand(dt, moving, this._moveSpeed || 0);

    this.renderer.setClearColor(0x000000, 1);
    this.renderer.clear();
    this.renderer.render(this.scene, cam);
    this.renderer.clearDepth();
    this.renderer.render(this.overlayScene, this.overlayCamera);
  }

  setMoveAnimation(moving, speed01) {
    this._moving = moving;
    this._moveSpeed = speed01;
  }

  _updateOtherPlayers(dt) {
    for (const v of this.otherPlayers.values()) {
      const k = Math.min(1, dt * 12);
      const ox = v.x, oy = v.y, oz = v.z;
      v.x += (v.tx - v.x) * k;
      v.y += (v.ty - v.y) * k;
      v.z += (v.tz - v.z) * k;
      v.yaw = lerpAngle(v.yaw, v.tyaw, Math.min(1, dt * 14));
      const moved = Math.hypot(v.x - ox, v.z - oz);
      v.speed += (moved / dt - v.speed) * Math.min(1, dt * 8);
      v.model.position.set(v.x, v.y, v.z);
      v.model.rotation.y = v.yaw + Math.PI;
      const sp01 = Math.min(1, v.speed / 4.5);
      animateModel(v.model, dt, sp01, v.speed > 0.4 ? 'walk' : 'idle');
    }
  }

  _updateMobs(dt) {
    for (const v of this.mobViews.values()) {
      const k = Math.min(1, dt * 14);
      const ox = v.x, oz = v.z;
      v.x += (v.tx - v.x) * k;
      v.y += (v.ty - v.y) * k;
      v.z += (v.tz - v.z) * k;
      v.yaw = lerpAngle(v.yaw, v.tyaw, Math.min(1, dt * 10));
      const moved = Math.hypot(v.x - ox, v.z - oz);
      const inst = moved / dt;
      v.speed += (inst - v.speed) * Math.min(1, dt * 9);
      v.model.position.set(v.x, v.y, v.z);
      v.model.rotation.y = v.yaw;
      const sp01 = Math.min(1, v.speed / 3.2);
      animateModel(v.model, dt, sp01, v.state, Math.min(1, (v.fuse || 0) / 30));
      if (v.hurt > 0) {
        v.hurt = Math.max(0, v.hurt - dt * 5);
        setModelHurt(v.model, v.hurt);
      }
      const onFire = v.onFire || v.state === 'fuse';
      if ((v.onFire || v.state === 'fuse') && Math.random() < dt * 14) {
        const h = MOB_DEFS[v.type]?.height || 1.4;
        const rgb = v.state === 'fuse' ? [1, 0.9, 0.6] : [1, 0.55, 0.15];
        this.spawnParticle(
          v.x + (Math.random() - 0.5) * 0.5, v.y + Math.random() * h, v.z + (Math.random() - 0.5) * 0.5,
          (Math.random() - 0.5) * 0.5, 1.2 + Math.random(), (Math.random() - 0.5) * 0.5,
          0.35 + Math.random() * 0.3, rgb, { grav: -1.5, drag: 0.4 },
        );
      }
      void onFire;
    }
  }

  _updateProjectiles(dt) {
    for (const [id, v] of this.projectileViews) {
      v.vy -= 12 * dt;
      v.x += v.vx * dt; v.y += v.vy * dt; v.z += v.vz * dt;
      v.group.position.set(v.x, v.y, v.z);
      // Arrow model points along +Z; lookAt aims its +Z toward the direction vector.
      const len = Math.hypot(v.vx, v.vy, v.vz) || 1;
      v.group.lookAt(v.x + v.vx / len, v.y + v.vy / len, v.z + v.vz / len);
      void id;
    }
  }

  _updateTnts(dt) {
    for (const v of this.tntViews.values()) {
      v.fuse = Math.max(0, v.fuse - dt * 20);
      const pulse = 1 + Math.sin(performance.now() * (0.012 + (1 - Math.min(1, v.fuse / 55)) * 0.03)) * 0.055;
      v.group.scale.setScalar(pulse);
      const flash = (Math.floor(v.fuse / 5) % 2 === 0) ? 1 : 0.82;
      v.group.position.set(v.x, v.y, v.z);
      v.group.traverse((o) => {
        if (o.isMesh && o.material && o.material.color && o.material.userData?.tntBase) {
          const base = o.material.userData.tntBase;
          o.material.color.setRGB(base.r * flash, base.g * flash, base.b * flash);
        }
      });
    }
  }

  /** Screen-space projection helper (used for tests/debug). */
  getChunkCount() {
    return this.chunks.size;
  }

  dispose() {
    this.clearEntities();
    this.clearChunks();
    this.renderer.dispose();
  }
}
