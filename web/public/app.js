// The office scene and its panels. Everything shown comes from /api/status, refreshed every minute.
// The agents' places (desks, project tables, colours) are computed from that status: nothing here names an agent.
// ?demo=meeting | handoff forces one of the animations, to look at it without waiting.
import * as THREE from '/vendor/three/build/three.module.js';
import { OrbitControls } from '/vendor/three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from '/vendor/three/examples/jsm/renderers/CSS2DRenderer.js';
import { GLTFLoader } from '/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from '/vendor/three/examples/jsm/utils/SkeletonUtils.js';

const REFRESH_MS = 60_000;
const HANDOFF_SHOWN_MS = 5 * 60_000; // how long the GitHub character stays with a follower
const MEETING_SHOWN_MS = 10 * 60_000; // how long everyone stays in the meeting room after the summary
const WALK_SPEED = 2.8;
const DEMO = new URLSearchParams(location.search).get('demo');
const PORTRAIT = innerWidth / innerHeight < 0.8;

const STATUS_TEXT = { running: 'شغّال', done: 'خلّص', attention: 'بده انتباه', error: 'خطأ', disabled: 'معطّل', idle: 'بانتظار أول تشغيل' };
const ANSWER_TEXT = { yes: 'موافق', no: 'لا', later: 'مؤجّل' };
const NOTE_KIND = { reminder: 'ذكّرني', todo: 'مهمة إلي', order: 'أمر سريع' };
// Colours by role, then by order: the manager, GitHub and the monitor have their own; each project
// takes the next one of PROJECT_COLORS. Filled by seatAgents().
const COLORS = {};
const ROLE_COLORS = {
  manager: 0x1b2740, github: 0x6a4fc9, monitor: 0xb8923c,
  // The optional marketing and design team (fixed ids).
  marketing: 0xcf3f7c, writer: 0xe07a9d, social: 0x9b59c9, analyst: 0x2f9bb5, design: 0x5a4fb0, designer: 0xe2a13a, editor: 0x4f6fd8,
};
const PROJECT_COLORS = [0x17917f, 0xd9742b, 0x3577d8, 0xc04f7c];
const OTHER_COLOR = 0x6f7a92;
// Everyone is the same mannequin in their own colour. To try another figure: put a .glb with its
// own idle and walk clips in web/public/models/, add it here, and pick it in figureOf.
const FIGURES = {
  xbot: { file: 'Xbot.glb', height: 1.8, clips: { idle: 'idle', walk: 'walk', sad: 'sad_pose' } },
};
const figureOf = () => 'xbot';

// Floor plan in metres (x to the right, z towards the viewer). Two corridors cross in the middle
// and every room opens onto one of them through a door with its name over it:
//   back left   management (small) and the meeting room
//   back right  the design room (an empty hall until the design team exists) and the lounge
//   front left  programming (large; an empty hall until the programming department exists): GitHub and one shared table per project
//   front right the marketing room (an empty hall until the marketing team exists)
// `empty` rooms are floor and walls only: no sign, no furniture. An `optional` room is furnished,
// signed and given its view button by furnishRoom() when its first agent appears.
const X0 = -22, X1 = 22, Z0 = -14, Z1 = 14, HALL = 1.2;
const ROOMS = {
  management: { name: 'الإدارة', x0: X0, x1: -13, z0: Z0, z1: -HALL, door: [-18.4, -16.6], carpet: 0x3b4a5a },
  meeting: { name: 'غرفة الاجتماعات', x0: -13, x1: -HALL, z0: Z0, z1: -HALL, door: [-8, -6.2], carpet: 0xc9c2b4 },
  design: { empty: true, optional: true, name: 'التصميم', x0: HALL, x1: 15, z0: Z0, z1: -HALL, door: [7, 8.8], carpet: 0x4a4560 },
  lounge: { name: 'الاستراحة', x0: 15, x1: X1, z0: Z0, z1: -HALL, door: [17.6, 19.4], carpet: 0xd9cfbb },
  dev: { empty: true, optional: true, name: 'البرمجة', x0: X0, x1: -HALL, z0: HALL, z1: Z1, door: [-12.6, -10.8], carpet: 0x41564f },
  marketing: { empty: true, optional: true, name: 'التسويق', x0: HALL, x1: X1, z0: HALL, z1: Z1, door: [10.6, 12.4], carpet: 0x7a5560 },
};
// Desks by agent id: [x, z, size] (management desks are smaller). Filled by seatAgents(): the manager
// and the monitor sit in management, GitHub at the head desk of programming.
const DESKS = {};
const DESK_SPOTS = {
  manager: [-17.5, -9.6, 0.95], monitor: [-19.7, -4.9, 0.8], github: [-6, 8.4, 1],
  // Marketing (front right) and design (back right), where the source office seats the same roles.
  marketing: [13.6, 4.6, 1], writer: [5.6, 9.8, 1], social: [10.6, 9.8, 1], analyst: [15.6, 9.8, 1],
  design: [8.1, -6.1, 1], designer: [5.2, -9.2, 1], editor: [11, -9.2, 1],
};
const DEVICES = {
  manager: 'silver', monitor: 'monitor', github: 'dual',
  marketing: 'silver', writer: 'laptop', social: 'tablet', analyst: 'dual', design: 'wide', designer: 'tablet', editor: 'wide',
};
const HEAD_TITLES = { manager: 'المدير العام', github: 'مدير البرمجة', marketing: 'مدير التسويق', design: 'مدير التصميم' };
// A project's shared table, by agent id: [x, z]. The first three stand against the left wall, the
// fourth against the corridor wall; each has its project's name on the wall behind it. Any further
// project agent waits in the lounge. Filled by seatAgents().
const TABLES = {};
const TABLE_SLOTS = [
  { at: [-18.3, 4], wall: 'left' }, { at: [-18.3, 8], wall: 'left' }, { at: [-18.3, 12], wall: 'left' },
  { at: [-6.8, 4.1], wall: 'north' },
];
const TABLE_RUGS = [0x35584c, 0x39456f, 0x5a4a3a, 0x4a4560];
const WALL_BANDS = [0x2c4a2e, 0x2a3570, 0x6a3b2a, 0x3a3560];
const SEAT_GAP = 1.55;
// The project's agent on the far side; two empty chairs face it.
const tableSeats = ([x, z]) => [
  { at: [x, z - 1.3], face: [x, z] },
  ...[-0.5, 0.5].map((k) => ({ at: [x + k * SEAT_GAP, z + 1.3], face: [x + k * SEAT_GAP, z] })),
];
const SPARE_SPOTS = [[17, -5], [18.6, -5], [20.2, -5], [17, -3.4]]; // an agent with no desk left waits in the lounge
const TABLE = [-7.1, -8];
const MEETING_HEAD = [TABLE[0] - 4.9, TABLE[1]];
const MEETING_SEATS = [
  ...[-3.6, -2.4, -1.2, 0, 1.2, 2.4, 3.6].map((dx) => [TABLE[0] + dx, TABLE[1] + 1.45]),
  ...[-3.6, -2.4, -1.2, 0, 1.2, 2.4, 3.6].map((dx) => [TABLE[0] + dx, TABLE[1] - 1.45]),
  [TABLE[0] + 4.9, TABLE[1]],
];
const VIEWS = [
  { id: 'overview', label: 'نظرة عامة' },
  { id: 'top', label: 'من فوق', pos: [0, 58, 0.6], target: [0, 0, 0.4] },
  ...['dev', 'marketing', 'design', 'management', 'meeting', 'lounge'].map((id) => {
    const r = ROOMS[id], cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2, span = Math.max(r.x1 - r.x0, r.z1 - r.z0);
    return { id, optional: Boolean(r.optional), label: r.name, pos: [cx + span * 0.62, span * 0.5 + 2, cz + span * 0.72], target: [cx, 0.6, cz] };
  }),
];

// ---------- scene ----------
const host = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); // the page's own backdrop shows behind the office
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
// Phones and tablets get a lighter picture: fewer pixels and a smaller shadow map.
const LIGHT = matchMedia('(pointer: coarse)').matches;
renderer.setPixelRatio(Math.min(devicePixelRatio, LIGHT ? 1.5 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
host.appendChild(renderer.domElement);

const labels = new CSS2DRenderer();
// The label layer places its children from the left edge, so it must not inherit the page's RTL.
Object.assign(labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none', direction: 'ltr' });
host.appendChild(labels.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 500);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2.05;
controls.minDistance = 3;
controls.maxDistance = 200;

const sky = new THREE.HemisphereLight(0xffffff, 0xb7b2a8, 2.1);
scene.add(sky);
const bulbs = []; // the hanging lamps: brighter at night
const sun = new THREE.DirectionalLight(0xfff3e0, 2.3);
sun.position.set(18, 32, 22);
sun.castShadow = true;
sun.shadow.mapSize.set(LIGHT ? 1024 : 2048, LIGHT ? 1024 : 2048);
sun.shadow.radius = 6;
sun.shadow.bias = -0.0004;
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 28, bottom: -28, far: 100 });
scene.add(sun);

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...extra });
// Polished concrete in large tiles, drawn once on a canvas and tiled over the floor.
function concrete() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#dcd9d2';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 1400; i++) { // a fine grain, so the floor is not flat paint
    const v = 205 + ((i * 37) % 30);
    g.fillStyle = `rgba(${v}, ${v - 2}, ${v - 6}, .5)`;
    g.fillRect((i * 97) % 512, (i * 211) % 512, 2 + (i % 3), 2 + ((i * 7) % 3));
  }
  g.strokeStyle = 'rgba(120, 116, 108, .35)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, 510, 510);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set((X1 - X0) / 2.2, (Z1 - Z0) / 2.2);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
// A wall screen that shows live figures: a title and a few lines, redrawn when the status changes.
const boards = {};
function board(key, w, h) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = Math.round(512 * (h / w));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, toneMapped: false }));
  boards[key] = (title, lines) => {
    const g = c.getContext('2d');
    g.fillStyle = '#0f1728'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#c9a35a'; g.fillRect(0, 0, c.width, 8);
    g.direction = 'rtl'; g.textAlign = 'right'; g.textBaseline = 'top';
    g.fillStyle = '#e9dcc0'; g.font = '800 44px Tajawal, sans-serif'; g.fillText(title, c.width - 26, 28, c.width - 52);
    g.font = '500 34px Tajawal, sans-serif';
    lines.forEach(([text, colour], i) => { g.fillStyle = colour || '#ffffff'; g.fillText(text, c.width - 26, 96 + i * 50, c.width - 52); });
    t.needsUpdate = true;
  };
  boards[key]('…', []);
  return mesh;
}

// A room name as part of the building: white letters on a navy plate, drawn on a canvas.
function plate(text, width, height = 0.5) {
  const c = document.createElement('canvas');
  c.width = Math.round(256 * (width / height));
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#16223b';
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#c9a35a';
  g.lineWidth = 10;
  g.strokeRect(9, 9, c.width - 18, c.height - 18);
  g.fillStyle = '#ffffff';
  g.font = '800 132px Tajawal, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.direction = 'rtl';
  g.fillText(text, c.width / 2, c.height / 2 + 8, c.width - 60);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: t, toneMapped: false }));
}
// The plate is readable from both sides; `turn` is its rotation about the vertical axis.
function sign(text, x, y, z, width, turn = 0, height = 0.5) {
  for (const flip of [0, Math.PI]) {
    const p = plate(text, width, height);
    p.position.set(x + Math.sin(turn + flip) * 0.012, y, z + Math.cos(turn + flip) * 0.012);
    p.rotation.y = turn + flip;
    scene.add(p);
  }
}

const M = {
  floor: new THREE.MeshStandardMaterial({ map: concrete(), roughness: 0.35, metalness: 0.03 }),
  hall: mat(0xc7c2b8, { roughness: 0.5 }), wall: mat(0xf7f5f0), wainscot: mat(0x1b2740, { roughness: 0.6 }),
  brass: mat(0xc9a35a, { roughness: 0.3, metalness: 0.75 }), oak: mat(0xcbab84, { roughness: 0.55 }),
  frame: mat(0x20252e, { roughness: 0.5 }), glass: mat(0xd6e8f8, { emissive: 0xc4dcf5, emissiveIntensity: 0.7, roughness: 0.2 }),
  deskTop: mat(0xfbfaf7, { roughness: 0.25 }), dark: mat(0x1f232c, { roughness: 0.5 }), chair: mat(0x2b3140, { roughness: 0.75 }),
  table: mat(0xb9966c, { roughness: 0.4 }), pot: mat(0xf1ece0, { roughness: 0.4 }), leaf: mat(0x4a9467), lamp: mat(0xc9a35a, { roughness: 0.3, metalness: 0.75 }),
  sofa: mat(0x5c7a80, { roughness: 0.95 }), cushion: mat(0xd9b99a, { roughness: 0.95 }),
  partition: mat(0xe3eef8, { transparent: true, opacity: 0.24, roughness: 0.1 }), screen: mat(0x101827, { emissive: 0x2f6fe0, emissiveIntensity: 0.55 }),
};
function box(w, h, d, material, x, y, z, parent = scene) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
const flat = (w, d, material, x, z, y = 0.012) => { const m = box(w, 0.024, d, material, x, y, z); m.castShadow = false; return m; };

// What cannot be walked through. Everything solid on the floor registers itself here, and the
// figures find their own way around it (see findPath).
const obstacles = [];
const block = (x0, x1, z0, z1) => obstacles.push([Math.min(x0, x1), Math.max(x0, x1), Math.min(z0, z1), Math.max(z0, z1)]);

function rug(x0, x1, z0, z1, color) {
  flat(x1 - x0, z1 - z0, mat(color, { roughness: 1 }), (x0 + x1) / 2, (z0 + z1) / 2, 0.03);
}
function plant(x, z, s = 1) {
  box(0.42 * s, 0.5 * s, 0.42 * s, M.pot, x, 0.25 * s, z);
  for (const [dx, dy, dz, r] of [[0, 1.0, 0, 0.42], [0.2, 0.8, 0.1, 0.3], [-0.2, 0.85, -0.1, 0.32], [0.05, 1.3, -0.05, 0.25]]) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(r * s, 10, 8), M.leaf);
    leaf.position.set(x + dx * s, dy * s, z + dz * s);
    leaf.castShadow = true;
    scene.add(leaf);
  }
  block(x - 0.3, x + 0.3, z - 0.3, z + 0.3);
}
function windowsAlong(axis, fixed, from, to, y = 1.6) {
  for (let p = from; p + 2.4 <= to; p += 3.1) {
    const c = p + 1.2;
    if (axis === 'x') { box(2.5, 1.7, 0.06, M.frame, c, y, fixed); box(1.12, 1.52, 0.08, M.glass, c - 0.6, y, fixed + 0.01); box(1.12, 1.52, 0.08, M.glass, c + 0.6, y, fixed + 0.01); }
    else { box(0.06, 1.7, 2.5, M.frame, fixed, y, c); box(0.08, 1.52, 1.12, M.glass, fixed + 0.01, y, c - 0.6); box(0.08, 1.52, 1.12, M.glass, fixed + 0.01, y, c + 0.6); }
  }
}
// A glass partition on a navy base with a brass rail, along x (at a z) or along z (at an x).
// `gaps` are the door openings as [from, to] along its length.
function partition(axis, at, from, to, gaps = [], h = 1.5) {
  const cuts = [from, ...gaps.flat(), to];
  for (let i = 0; i < cuts.length; i += 2) {
    const a = cuts[i], b = cuts[i + 1], len = b - a, mid = (a + b) / 2;
    if (len <= 0.05) continue;
    if (axis === 'x') { box(len, 0.32, 0.14, M.wainscot, mid, 0.16, at); box(len, h - 0.32, 0.06, M.partition, mid, 0.32 + (h - 0.32) / 2, at).castShadow = false; box(len, 0.05, 0.1, M.brass, mid, h, at); block(a, b, at - 0.1, at + 0.1); }
    else { box(0.14, 0.32, len, M.wainscot, at, 0.16, mid); box(0.06, h - 0.32, len, M.partition, at, 0.32 + (h - 0.32) / 2, mid).castShadow = false; box(0.1, 0.05, len, M.brass, at, h, mid); block(at - 0.1, at + 0.1, a, b); }
  }
}
// A doorway on a wall along x: two posts and a beam that carries the room's name.
function doorway(name, z, [from, to]) {
  const mid = (from + to) / 2, w = Math.max(to - from + 0.5, name.length * 0.34 + 0.9);
  for (const x of [from - 0.08, to + 0.08]) { box(0.14, 2.75, 0.2, M.wainscot, x, 1.375, z); block(x - 0.1, x + 0.1, z - 0.12, z + 0.12); }
  doorHeader(name, w, mid, z);
}
function doorHeader(name, w, mid, z) {
  box(w, 0.62, 0.16, M.wainscot, mid, 2.5, z);
  box(w + 0.08, 0.04, 0.2, M.brass, mid, 2.83, z);
  for (const s of [-1, 1]) sign(name, mid, 2.5, z + s * 0.09, w - 0.2, s > 0 ? 0 : Math.PI, 0.5);
}
function lampAt(x, z) {
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), mat(0xfff3d6, { emissive: 0xffdf9a, emissiveIntensity: 1.3 }));
  bulb.position.set(x, 2.95, z);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.16, 18, 1, true), M.dark);
  cap.position.set(x, 3.1, z);
  scene.add(bulb, cap);
  bulbs.push(bulb);
}
// An office chair whose back is on its -z side; `turn` rotates it about the vertical axis.
function chair(x, z, turn = 0) {
  const g = new THREE.Group();
  box(0.5, 0.09, 0.5, M.chair, 0, 0.5, 0, g);
  const back = box(0.48, 0.58, 0.07, M.chair, 0, 0.86, -0.25, g); back.rotation.x = -0.1;
  box(0.06, 0.4, 0.06, M.dark, 0, 0.26, 0, g);
  for (let i = 0; i < 5; i++) { const leg = box(0.05, 0.04, 0.3, M.dark, Math.sin(i * 1.257) * 0.15, 0.04, Math.cos(i * 1.257) * 0.15, g); leg.rotation.y = i * 1.257; }
  for (const dx of [-0.28, 0.28]) box(0.05, 0.05, 0.32, M.dark, dx, 0.7, -0.02, g);
  g.position.set(x, 0, z);
  g.rotation.y = turn;
  scene.add(g);
}
function sofa(x, z, w = 2.6, turn = 0) {
  const g = new THREE.Group();
  box(w, 0.42, 0.95, M.sofa, 0, 0.3, 0, g); box(w, 0.52, 0.25, M.sofa, 0, 0.72, -0.38, g);
  for (const s of [-1, 1]) { box(0.22, 0.6, 0.95, M.sofa, s * (w / 2 - 0.11), 0.42, 0, g); box(0.5, 0.36, 0.14, M.cushion, s * (w / 2 - 0.6), 0.72, -0.2, g).rotation.x = -0.25; }
  g.position.set(x, 0, z); g.rotation.y = turn; scene.add(g);
  const half = Math.abs(Math.sin(turn)) > 0.5 ? [0.5, w / 2] : [w / 2, 0.5];
  block(x - half[0], x + half[0], z - half[1], z + half[1]);
}
function picture(x, y, z, w, h, color, axis = 'x') {
  if (axis === 'x') { box(w + 0.12, h + 0.12, 0.05, M.dark, x, y, z); box(w, h, 0.02, mat(color, { roughness: 0.9 }), x, y, z + 0.03); }
  else { box(0.05, h + 0.12, w + 0.12, M.dark, x, y, z); box(0.02, h, w, mat(color, { roughness: 0.9 }), x + 0.03, y, z); }
}
function shelf(x, z, w = 2.4) {
  box(w, 1.9, 0.38, M.oak, x, 0.95, z);
  for (let r = 0; r < 4; r++) {
    box(w - 0.16, 0.36, 0.04, M.dark, x, 0.3 + r * 0.44, z + 0.19).castShadow = false;
    for (let b = 0; b < 7; b++) box(0.1 + (b % 3) * 0.03, 0.26 + ((b + r) % 3) * 0.03, 0.2, mat([0x8a5560, 0x41564f, 0xc9a35a, 0x3b4a5a, 0xd9cfbb][(b + r) % 5]), x - w / 2 + 0.3 + b * 0.3, 0.27 + r * 0.44, z + 0.14).castShadow = false;
  }
  block(x - w / 2, x + w / 2, z - 0.25, z + 0.25);
}
// The computer on a desk, in one of several shapes. Returns the part that lights up while its
// owner works. (x, z) is where the user stands side of the desk centre; `y` is the desk top.
const SILVER = mat(0xc9ced6, { roughness: 0.35, metalness: 0.6 });
function device(kind, x, y, z, glow = 0x4c9aff) {
  const lit = (w, h, px, py, pz, tilt = 0) => { const m = box(w, h, 0.02, mat(0x242a33, { emissive: glow, emissiveIntensity: 0 }), px, py, pz); m.rotation.x = tilt; return m; };
  if (kind === 'silver') { // a wide silver laptop
    box(0.62, 0.02, 0.4, SILVER, x, y + 0.02, z - 0.08); box(0.64, 0.4, 0.015, SILVER, x, y + 0.2, z + 0.15).rotation.x = 0.22;
    return lit(0.58, 0.34, x, y + 0.2, z + 0.138, 0.22);
  }
  if (kind === 'monitor') { // a monitor on a stand, with a keyboard
    box(0.3, 0.02, 0.2, M.dark, x, y + 0.01, z + 0.22); box(0.05, 0.3, 0.05, M.dark, x, y + 0.16, z + 0.24);
    box(0.5, 0.02, 0.16, SILVER, x, y + 0.02, z - 0.12); box(0.86, 0.5, 0.03, M.dark, x, y + 0.5, z + 0.22);
    return lit(0.8, 0.44, x, y + 0.5, z + 0.2);
  }
  if (kind === 'dual') { // two monitors side by side
    for (const dx of [-0.46, 0.46]) { box(0.05, 0.28, 0.05, M.dark, x + dx, y + 0.14, z + 0.26); box(0.78, 0.46, 0.03, M.dark, x + dx, y + 0.48, z + 0.24).rotation.y = -dx * 0.5; }
    box(0.5, 0.02, 0.16, M.dark, x, y + 0.02, z - 0.12);
    const m = lit(0.72, 0.4, x - 0.46, y + 0.48, z + 0.222); m.rotation.y = 0.23;
    const n = box(0.72, 0.4, 0.02, m.material, x + 0.46, y + 0.48, z + 0.222); n.rotation.y = -0.23;
    return m;
  }
  if (kind === 'wide') { // one very wide screen
    box(0.4, 0.02, 0.22, SILVER, x, y + 0.01, z + 0.22); box(0.06, 0.26, 0.06, SILVER, x, y + 0.14, z + 0.24);
    box(1.3, 0.42, 0.03, M.dark, x, y + 0.46, z + 0.22); box(0.5, 0.02, 0.16, SILVER, x, y + 0.02, z - 0.12);
    return lit(1.24, 0.36, x, y + 0.46, z + 0.2);
  }
  if (kind === 'tablet') { // a tablet on a stand, a pen beside it
    box(0.3, 0.02, 0.2, SILVER, x, y + 0.01, z + 0.1); box(0.46, 0.34, 0.02, SILVER, x, y + 0.2, z + 0.12).rotation.x = 0.4;
    box(0.02, 0.02, 0.2, mat(0xf2efe8), x + 0.38, y + 0.02, z - 0.1);
    return lit(0.42, 0.3, x, y + 0.2, z + 0.108, 0.4);
  }
  if (kind === 'mini') { // a small dark laptop
    box(0.4, 0.02, 0.28, M.dark, x, y + 0.02, z - 0.06); return lit(0.4, 0.27, x, y + 0.16, z + 0.1, 0.25);
  }
  box(0.5, 0.02, 0.34, M.dark, x, y + 0.02, z - 0.08); // a plain dark laptop
  return lit(0.5, 0.32, x, y + 0.18, z + 0.1, 0.22);
}
const SEAT_DEVICES = ['silver', 'laptop', 'mini', 'tablet', 'silver'];

// A shared table: one seat on the far side for the project's agent, two chairs facing it.
function sharedTable(id) {
  const [x, z] = TABLES[id].at, w = SEAT_GAP * 2 + 0.6, d = 1.5;
  box(w, 0.08, d, M.deskTop, x, 0.82, z);
  for (const dx of [-1, 1]) { box(0.1, 0.78, d - 0.3, M.oak, x + dx * (w / 2 - 0.5), 0.39, z); }
  box(w - 1.2, 0.08, 0.1, M.oak, x, 0.6, z);
  tableSeats([x, z]).forEach((seat, i) => {
    // Each seat has its own kind of computer, turned to face whoever stands there.
    const side = Math.sign(seat.at[1] - z), before = scene.children.length;
    device(SEAT_DEVICES[i % SEAT_DEVICES.length], seat.at[0], 0.855, z - 0.4, COLORS[id]);
    if (side > 0) for (const part of scene.children.slice(before)) { part.position.z = 2 * z - part.position.z; part.rotation.x *= -1; part.rotation.y *= -1; }
    chair(seat.at[0], seat.at[1], side > 0 ? Math.PI : 0);
  });
  box(0.9, 0.05, 0.3, M.oak, x, 0.9, z); // a tray of plants down the middle
  for (const dx of [-0.3, 0, 0.3]) { const s = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), M.leaf); s.position.set(x + dx, 1.02, z); scene.add(s); }
  block(x - w / 2, x + w / 2, z - d / 2, z + d / 2);
  const t = TABLES[id];
  rug(x - 2.6, x + 2.6, z - 1.95, z + 1.95, TABLE_RUGS[t.index % TABLE_RUGS.length]);
}

// A project's wall: a panel behind its table with the project's name (text only, no picture). On the
// outer side wall it is full height and carries a live board; on the corridor wall (the fourth
// table) it sits above the glass partition, low enough not to hide the rooms behind it.
function projectWall(id, name) {
  const t = TABLES[id], [x, z] = t.at, left = t.wall === 'left';
  const band = mat(WALL_BANDS[t.index % WALL_BANDS.length]);
  // Places a flat part on the wall: `along` the wall from the table's centre, at height y, `out` of the wall.
  const put = (mesh, along, y, out) => {
    if (left) { mesh.position.set(X0 + 0.03 + out, y, z + along); mesh.rotation.y = Math.PI / 2; } else { mesh.position.set(x + along, y, HALL + 0.17 + out); }
    scene.add(mesh);
  };
  const panel = (w, h, y, material, out) => { const m = new THREE.Mesh(left ? new THREE.BoxGeometry(0.06, h, w) : new THREE.BoxGeometry(w, h, 0.06), material); m.position.set(...(left ? [X0 + 0.03 + out, y, z] : [x, y, HALL + 0.17 + out])); scene.add(m); return m; };
  const h = left ? 2.9 : 1.4, mid = left ? 1.75 : 2.25;
  panel(3.8, h, mid, mat(0xf4efe4, { roughness: 0.9 }), 0).castShadow = false;
  panel(3.8, 0.22, mid - h / 2 + 0.11, band, 0.01); panel(3.8, 0.1, mid + h / 2 - 0.05, band, 0.01);
  put(plate(name, 3.2, 0.5), 0, 2.3, 0.07);
  if (!left) return;
  panel(1.8, 1.0, 1.3, M.dark, 0.05); // the project's live board under its name
  put(board(`dev-${id}`, 1.7, 0.9), 0, 1.3, 0.09);
}

function buildOffice() {
  flat(X1 - X0 + 0.6, Z1 - Z0 + 0.6, M.floor, 0, 0, -0.012).receiveShadow = true;
  box(X1 - X0 + 0.6, 0.3, Z1 - Z0 + 0.6, mat(0xb9b4aa), 0, -0.17, 0).castShadow = false;
  // The two corridors: a slightly darker run with a brass line along each edge.
  flat(X1 - X0, HALL * 2 - 0.3, M.hall, 0, 0); flat(HALL * 2 - 0.3, Z1 - Z0, M.hall, 0, 0);
  for (const s of [-1, 1]) { flat(X1 - X0, 0.05, M.brass, 0, s * (HALL - 0.2), 0.02); flat(0.05, Z1 - Z0, M.brass, s * (HALL - 0.2), 0, 0.02); }
  const inlay = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.03, 40), M.wainscot); inlay.position.y = 0.02; scene.add(inlay);
  const ringIn = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.035, 8, 48), M.brass); ringIn.rotation.x = Math.PI / 2; ringIn.position.y = 0.04; scene.add(ringIn);

  // Outer walls (back and left): tall enough to carry the rooms' names above the windows.
  box(X1 - X0 + 0.6, 3.5, 0.3, M.wall, 0, 1.75, Z0 - 0.15); box(0.3, 3.5, Z1 - Z0 + 0.6, M.wall, X0 - 0.15, 1.75, 0);
  box(X1 - X0, 0.5, 0.05, M.wainscot, 0, 0.25, Z0 + 0.02); box(0.05, 0.5, Z1 - Z0, M.wainscot, X0 + 0.02, 0.25, 0);
  box(X1 - X0 + 0.9, 0.08, 0.5, M.brass, 0, 3.52, Z0 - 0.15); box(0.5, 0.08, Z1 - Z0 + 0.9, M.brass, X0 - 0.15, 3.52, 0);
  windowsAlong('x', Z0 + 0.02, X0 + 0.8, -HALL - 0.2); windowsAlong('x', Z0 + 0.02, HALL + 0.6, X1 - 0.2);
  windowsAlong('z', X0 + 0.02, Z0 + 0.8, -HALL - 0.4); // the front half of this wall carries the projects' walls instead

  for (const [id, r] of Object.entries(ROOMS)) {
    const cx = (r.x0 + r.x1) / 2, back = r.z1 < 0;
    flat(r.x1 - r.x0 - 0.3, r.z1 - r.z0 - 0.3, mat(r.carpet, { roughness: 1 }), cx, (r.z0 + r.z1) / 2);
    const wallZ = back ? r.z1 : r.z0; // the wall on the main corridor, with the door
    partition('x', wallZ, r.x0, r.x1, [r.door]);
    const before = scene.children.length;
    doorway(r.empty ? '' : r.name, wallZ, r.door);
    // The blank header of an optional room is taken away when the room is signed (furnishRoom).
    if (r.optional) r.blank = scene.children.slice(before).filter((m) => m.position.y > 2.4 && Math.abs(m.position.z - wallZ) < 0.15);
    if (r.x1 < X1) partition('z', r.x1, r.z0, r.z1); // its right side (a neighbour or the cross corridor)
    if (r.x0 === HALL) partition('z', r.x0, r.z0, r.z1);
    // Back rooms also carry their name on the outer wall, above the windows.
    if (back && !r.empty) for (const s of [0]) { const w = Math.min(6, r.name.length * 0.42 + 1.2); box(w + 0.2, 0.74, 0.06, M.wainscot, cx + s, 3.05, Z0 + 0.04); sign(r.name, cx, 3.05, Z0 + 0.08, w, 0, 0.6); }
    lampAt(cx - (r.x1 - r.x0) / 4, (r.z0 + r.z1) / 2); lampAt(cx + (r.x1 - r.x0) / 4, (r.z0 + r.z1) / 2);
  }
  // Management: two small desks (built with their owners), books, two armchairs, pictures.
  rug(-20, -15, -11.6, -7.4, 0xcfc6b4);
  shelf(-17.5, Z0 + 0.45, 3.2);
  picture(X0 + 0.06, 1.9, -9.8, 1.5, 1, 0xb08a45, 'z'); picture(X0 + 0.06, 1.9, -7.6, 1, 1, 0x41564f, 'z');
  sofa(-14.3, -10.8, 1.3, -Math.PI / 2); plant(-21.2, -13.1, 1.1); plant(-13.8, -13.1, 0.9); plant(-21.2, -2, 0.9);

  // Meeting room.
  rug(TABLE[0] - 5.5, TABLE[0] + 5.5, TABLE[1] - 2.4, TABLE[1] + 2.4, 0xa9a08f);
  box(8.6, 0.1, 1.6, M.table, TABLE[0], 0.78, TABLE[1]);
  for (const dx of [-3.2, 0, 3.2]) box(0.5, 0.78, 0.5, M.dark, TABLE[0] + dx, 0.39, TABLE[1]);
  block(TABLE[0] - 4.3, TABLE[0] + 4.3, TABLE[1] - 0.8, TABLE[1] + 0.8);
  for (const [x, z] of [...MEETING_SEATS, MEETING_HEAD]) chair(x, z, z > TABLE[1] ? Math.PI : z < TABLE[1] ? 0 : x > TABLE[0] ? -Math.PI / 2 : Math.PI / 2);
  box(3.4, 1.5, 0.1, M.dark, TABLE[0], 1.55, Z0 + 0.25); { const b = board('office', 3.2, 1.3); b.position.set(TABLE[0], 1.55, Z0 + 0.31); scene.add(b); }
  plant(-12.2, -13.1, 1); plant(-2, -13.1, 1); plant(-2, -2.1, 0.9);

  // Lounge: a coffee counter, a sofa, armchairs.
  rug(15.8, 21.2, -8.6, -3.2, 0xbfb29a);
  box(3.6, 1.05, 0.7, M.oak, 18.5, 0.52, Z0 + 0.7); box(3.8, 0.06, 0.8, M.deskTop, 18.5, 1.08, Z0 + 0.7); block(16.6, 20.4, Z0, Z0 + 1.1);
  box(0.4, 0.5, 0.35, M.dark, 17.4, 1.36, Z0 + 0.7); for (let i = 0; i < 3; i++) box(0.12, 0.14, 0.12, M.pot, 18.6 + i * 0.3, 1.18, Z0 + 0.75);
  for (const x of [17.4, 18.5, 19.6]) { box(0.36, 0.06, 0.36, M.chair, x, 0.78, Z0 + 1.7); box(0.06, 0.76, 0.06, M.dark, x, 0.38, Z0 + 1.7); }
  sofa(18.5, -7.9, 2.8, 0); sofa(16.5, -5.6, 1.2, Math.PI / 2); sofa(20.6, -5.6, 1.2, -Math.PI / 2);
  const coffee = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.07, 32), M.table);
  coffee.position.set(18.5, 0.42, -5.6); coffee.castShadow = true; scene.add(coffee); box(0.12, 0.42, 0.12, M.dark, 18.5, 0.21, -5.6); block(17.9, 19.1, -6.2, -5);
  plant(21.3, -13.1, 1.2); plant(15.7, -2.1, 0.9); plant(21.3, -2.1, 1.1);

  plant(0, Z0 + 0.6, 1.2); // where the cross corridor meets the back wall
}

// The optional rooms, furnished and signed once, when their first agent appears (programming, and the marketing and
// design team of §11). Until then they stay the plain empty halls: no sign, no props, no view button.
// The head's and the other desks are built with their owners (buildCharacter).
function furnishRoom(id) {
  const r = ROOMS[id];
  if (!r?.optional || r.built) return;
  r.built = true;
  r.empty = false;
  const cx = (r.x0 + r.x1) / 2, back = r.z1 < 0, wallZ = back ? r.z1 : r.z0;
  const [from, to] = r.door, mid = (from + to) / 2;
  for (const m of r.blank || []) scene.remove(m);
  doorHeader(r.name, Math.max(to - from + 0.5, r.name.length * 0.34 + 0.9), mid, wallZ);
  if (back) { const w = Math.min(6, r.name.length * 0.42 + 1.2); box(w + 0.2, 0.74, 0.06, M.wainscot, cx, 3.05, Z0 + 0.04); sign(r.name, cx, 3.05, Z0 + 0.08, w, 0, 0.6); }
  if (id === 'marketing') {
    // The head and three desks, a low table with two sofas for the team, a campaign board of colour cards.
    rug(3.2, 17.9, 7.6, 12.2, 0x65444e); rug(15.2, 20.2, 2.6, 7, 0xd9cfbb);
    box(5.4, 1.9, 0.1, M.dark, 6.2, 1.25, HALL + 0.45);
    [0xe8589b, 0xf5a524, 0x4c9aff, 0x3ecf8e, 0xffffff, 0xf0506e, 0xb8923c, 0x9b59c9].forEach((c, i) => box(1.05, 0.7, 0.04, mat(c), 4.4 + (i % 4) * 1.2, 1.65 - Math.floor(i / 4) * 0.85, HALL + 0.52));
    block(3.4, 9, HALL, HALL + 0.6);
    box(3, 0.08, 1.2, M.table, 9.4, 0.46, 5.2); block(7.9, 10.9, 4.6, 5.8); sofa(9.4, 3.7, 2.6, 0); sofa(9.4, 6.7, 2.6, Math.PI);
    sofa(18.6, 4.4, 2.2, Math.PI); // a lounge corner where the source has a second head's desk
    plant(21.2, 2.2, 1.1); plant(21.2, 13.1, 1.2); plant(2, 13.1, 1.1); plant(13.6, 2.2, 0.9);
  } else if (id === 'dev') {
    // GitHub's desk is built with its owner; a whiteboard corner and the servers take the rest. The
    // project tables and their walls are built when their agents appear (seatAgents).
  rug(-8.4, -3.6, 6.6, 9.8, 0x4a4560);
  box(3.4, 1.5, 0.08, M.deskTop, -12.5, 1.45, HALL + 0.4); box(3.6, 1.7, 0.05, M.dark, -12.5, 1.45, HALL + 0.36); block(-14.4, -10.6, HALL, HALL + 0.5); // whiteboard on the corridor wall
  for (const [dx, c] of [[-1.1, 0xcf3f7c], [-0.2, 0x2563d8], [0.7, 0x178a5c]]) box(0.7, 0.04, 0.02, mat(c), -12.5 + dx, 1.6 + dx * 0.15, HALL + 0.45);
  for (let i = 0; i < 2; i++) { // server racks
    box(0.8, 2, 0.9, M.dark, -2.1, 1, 11.2 + i * 1.1); block(-2.6, -1.6, 10.7 + i * 1.1, 11.7 + i * 1.1);
    for (let r = 0; r < 6; r++) box(0.02, 0.05, 0.6, mat(0x101827, { emissive: [0x3ecf8e, 0x4c9aff][(r + i) % 2], emissiveIntensity: 1.2 }), -2.51, 0.4 + r * 0.28, 11.2 + i * 1.1).castShadow = false;
  }
  sofa(-6.8, 10.6, 2.6, 0); sofa(-6.8, 13, 2.6, Math.PI); box(1.6, 0.08, 0.8, M.table, -6.8, 0.42, 11.8); block(-7.6, -6, 11.4, 12.2);
  plant(-9.6, 2.1, 1); plant(-2, 2.2, 0.9); plant(-10, 13.1, 1.2); plant(-2, 13.3, 1);
  } else {
    // A wall of screens with the team's board under it, a sketching table with swatches, a camera on a tripod, a ring light.
    rug(2.6, 13.6, -11.4, -6.6, 0x39344d);
    box(5.2, 1.7, 0.1, M.dark, 8.1, 1.55, Z0 + 0.25);
    for (let i = 0; i < 3; i++) box(1.55, 0.75, 0.02, mat(0x101827, { emissive: [0xe2a13a, 0x4f6fd8, 0xcf3f7c][i], emissiveIntensity: 0.55 }), 6.45 + i * 1.65, 1.95, Z0 + 0.31);
    { const b = board('design-room', 4.8, 0.62); b.position.set(8.1, 1.13, Z0 + 0.31); scene.add(b); drawBoards(); }
    box(2.2, 0.06, 1.3, M.deskTop, 4, 0.95, -4.4).rotation.x = -0.12; box(0.1, 0.9, 0.1, M.oak, 3.1, 0.45, -4.4); box(0.1, 0.9, 0.1, M.oak, 4.9, 0.45, -4.4); block(2.9, 5.1, -5.05, -3.75);
    [0xe2a13a, 0xcf3f7c, 0x4f6fd8, 0x17917f, 0xf6f1e6].forEach((c, i) => box(0.34, 0.02, 0.34, mat(c), 3.3 + i * 0.36, 1.0, -4.4));
    for (const [dx, dz] of [[-0.35, 0.3], [0.35, 0.3], [0, -0.4]]) box(0.04, 1.4, 0.04, M.dark, 12.6 + dx * 0.6, 0.7, -4.6 + dz * 0.6).rotation.z = dx * 0.25;
    box(0.34, 0.24, 0.3, M.dark, 12.6, 1.5, -4.6); block(12.2, 13, -5, -4.2);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.05, 10, 28), mat(0xfff3d6, { emissive: 0xffe2a8, emissiveIntensity: 1.5 }));
    ring.position.set(13.9, 1.7, -6.6); ring.rotation.y = -0.9; scene.add(ring); box(0.05, 1.3, 0.05, M.dark, 13.9, 0.65, -6.6); block(13.6, 14.2, -6.9, -6.3);
    sofa(8.6, -3, 2.6, Math.PI); plant(2, -13.1, 1); plant(14.2, -13.1, 1); plant(14.2, -2.1, 0.9);
  }
  addViewButton(VIEWS.find((v) => v.id === id));
  buildGrid();
}

// A desk: white top on oak legs, a computer whose screen lights up while its owner works, a lamp, and
// its owner's own kind of computer. `s` scales it (management's desks are smaller).
function buildDesk(id, [x, z, s = 1]) {
  const w = 2.1 * s, d = 1.0 * s;
  box(w, 0.07, d, M.deskTop, x, 0.84, z);
  box(w - 0.3, 0.5, 0.05, M.oak, x, 0.5, z + d / 2 - 0.08);
  if (HEAD_TITLES[id]) { // a head's title is on the front of the desk, not over the person
    const p = plate(HEAD_TITLES[id], w - 0.5, 0.34);
    p.position.set(x, 0.52, z + d / 2 - 0.05);
    scene.add(p);
  }
  for (const dx of [-1, 1]) box(0.08, 0.8, d - 0.1, M.oak, x + dx * (w / 2 - 0.08), 0.4, z);
  const lid = device(DEVICES[id] || 'laptop', x, 0.875, z, COLORS[id] ?? 0x4c9aff);
  if (!['dual', 'wide'].includes(DEVICES[id])) { // big screens leave no room for the lamp and the plant
    box(0.12, 0.03, 0.12, M.dark, x + w / 2 - 0.3, 0.89, z + 0.2);
    const arm = box(0.025, 0.5, 0.025, M.lamp, x + w / 2 - 0.3, 1.12, z + 0.15); arm.rotation.x = -0.35;
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.18, 14), M.lamp);
    shade.position.set(x + w / 2 - 0.3, 1.38, z + 0.02); shade.rotation.x = -0.9; shade.castShadow = true; scene.add(shade);
    box(0.12, 0.14, 0.12, M.pot, x - w / 2 + 0.25, 0.94, z + 0.22);
    const sprout = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), M.leaf);
    sprout.position.set(x - w / 2 + 0.25, 1.1, z + 0.22); scene.add(sprout);
  }
  chair(x, z - d / 2 - 0.6, 0);
  block(x - w / 2, x + w / 2, z - d / 2, z + d / 2);
  return lid;
}

// ---------- finding a way ----------
// The floor as a grid of half-metre cells; a cell is closed when it is too near an obstacle.
// A figure walks the shortest open way (A*), then the way is straightened where nothing is between.
const CELL = 0.5, COLS = Math.round((X1 - X0) / CELL), ROWS = Math.round((Z1 - Z0) / CELL), CLEAR = 0.3;
let closed = null;
function buildGrid() {
  closed = new Uint8Array(COLS * ROWS);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const x = X0 + (c + 0.5) * CELL, z = Z0 + (r + 0.5) * CELL;
    if (obstacles.some(([a, b, d, e]) => x > a - CLEAR && x < b + CLEAR && z > d - CLEAR && z < e + CLEAR)) closed[r * COLS + c] = 1;
  }
}
const cellOf = ([x, z]) => [Math.min(COLS - 1, Math.max(0, Math.floor((x - X0) / CELL))), Math.min(ROWS - 1, Math.max(0, Math.floor((z - Z0) / CELL)))];
const centre = (c, r) => [X0 + (c + 0.5) * CELL, Z0 + (r + 0.5) * CELL];
// Open in a straight line? The ends themselves may stand right against furniture (a seat, a desk).
function clearLine(a, b) {
  const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.2);
  for (let i = 1; i < steps; i++) {
    const p = [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps];
    const [c, r] = cellOf(p);
    if (closed[r * COLS + c] && Math.hypot(p[0] - a[0], p[1] - a[1]) > 0.75 && Math.hypot(p[0] - b[0], p[1] - b[1]) > 0.75) return false;
  }
  return true;
}
function findPath(from, to) {
  if (clearLine(from, to)) return [to];
  const [sc, sr] = cellOf(from), [gc, gr] = cellOf(to);
  const start = sr * COLS + sc, goal = gr * COLS + gc;
  const g = new Float32Array(COLS * ROWS).fill(Infinity), came = new Int32Array(COLS * ROWS).fill(-1), done = new Uint8Array(COLS * ROWS);
  const open = [start];
  g[start] = 0;
  const h = (i) => Math.hypot((i % COLS) - gc, Math.floor(i / COLS) - gr);
  while (open.length) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (g[open[i]] + h(open[i]) < g[open[best]] + h(open[best])) best = i;
    const cur = open.splice(best, 1)[0];
    if (cur === goal) break;
    if (done[cur]) continue;
    done[cur] = 1;
    const c = cur % COLS, r = Math.floor(cur / COLS);
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nc = c + dc, nr = r + dr, n = nr * COLS + nc;
      if (nc < 0 || nr < 0 || nc >= COLS || nr >= ROWS || done[n]) continue;
      // The start and the goal cells count as open, and so do cells right beside them.
      const near = (Math.abs(nc - gc) <= 1 && Math.abs(nr - gr) <= 1) || (Math.abs(nc - sc) <= 1 && Math.abs(nr - sr) <= 1);
      if (closed[n] && !near) continue;
      if (dc && dr && !near && (closed[r * COLS + nc] || closed[nr * COLS + c])) continue; // no cutting corners
      const cost = g[cur] + (dc && dr ? 1.414 : 1);
      if (cost < g[n]) { g[n] = cost; came[n] = cur; open.push(n); }
    }
  }
  if (came[goal] === -1) return [to]; // no way found: walk straight rather than stand still
  const cells = [];
  for (let i = goal; i !== start && i !== -1; i = came[i]) cells.push(centre(i % COLS, Math.floor(i / COLS)));
  const points = [...cells.reverse().slice(0, -1), to];
  const way = [];
  let at = from;
  while (points.length) {
    let far = 0;
    for (let i = points.length - 1; i > 0; i--) if (clearLine(at, points[i])) { far = i; break; }
    at = points[far];
    way.push(at);
    points.splice(0, far + 1);
  }
  return way;
}

// ---------- characters ----------
const characters = new Map(); // agents by id
const models = {}; // kind → { scene, clips, names, scale } once loaded

function buildFigure(key, onClick, kind = 'xbot') {
  const model = models[kind] || models.xbot;
  const group = new THREE.Group();
  const c = { key, agent: { id: key, status: 'idle', alerts: [] }, group, mixer: null, actions: {}, current: null, materials: [], path: [], goal: null, arrived: true, face: null, facing: 0 };
  if (model) {
    const figure = cloneSkinned(model.scene);
    figure.scale.setScalar(model.scale);
    figure.position.y = model.lift * model.scale;
    c.figure = figure;
    c.baseY = figure.position.y;
    c.bones = {};
    figure.traverse((o) => { if (o.isBone) c.bones[o.name.replace(/^mixamorig:?/, '')] = o; });
    if (model.def.turned) figure.rotation.y = Math.PI;
    figure.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.frustumCulled = false;
      o.material = o.material.clone();
      o.material.transparent = true;
      // Which parts take the agent's colour: the mannequin's surface, the robot's main shell.
      o.userData.surface = !/Joints/.test(o.material.name);
      c.materials.push(o);
    });
    group.add(figure);
    c.mixer = new THREE.AnimationMixer(figure);
    for (const [role, clip] of Object.entries(model.clips)) c.actions[role] = c.mixer.clipAction(clip);
  }
  // What a tap hits: the figure's own mesh moves with its bones, a plain capsule does not.
  const pick = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.1, 4, 8), new THREE.MeshBasicMaterial());
  pick.position.y = 0.95;
  pick.visible = false;
  pick.userData.onClick = onClick;
  group.add(pick);
  c.pick = pick;

  const badge = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), new THREE.MeshBasicMaterial({ color: 0xf0506e }));
  badge.position.y = 2.55;
  badge.visible = false;
  group.add(badge);
  c.badge = badge;

  const tagEl = document.createElement('div');
  tagEl.className = 'tag';
  tagEl.innerHTML = '<i></i><b></b><span></span>';
  tagEl.addEventListener('click', onClick);
  const tag = new CSS2DObject(tagEl);
  tag.position.y = 2.2;
  c.tagY = tag.position.y;
  group.add(tag);
  c.el = tagEl;
  c.tag = tag;
  scene.add(group);
  characters.set(key, c);
  return c;
}

function tint(c, color, faded) {
  for (const mesh of c.materials) {
    mesh.material.color.set(faded ? 0x9aa3b2 : mesh.userData.surface ? color : 0x262b36);
    mesh.material.opacity = faded ? 0.45 : 1;
  }
}

// Where each agent sits, from the status alone: the manager and the monitor at their management
// desks, GitHub at the head desk of programming, each project's agent at the next shared table
// (agents beyond the fourth table wait in the lounge). Places are given once and kept, so an agent
// never changes seat when the list refreshes; a colour goes with each place.
function seatAgents(agents) {
  for (const a of agents) {
    if (DESKS[a.id] || TABLES[a.id] || COLORS[a.id]) continue;
    if (DESK_SPOTS[a.id]) { DESKS[a.id] = DESK_SPOTS[a.id]; COLORS[a.id] = ROLE_COLORS[a.id]; continue; }
    if (!a.project) continue;
    const index = Object.keys(TABLES).length, slot = TABLE_SLOTS[index];
    COLORS[a.id] = PROJECT_COLORS[index % PROJECT_COLORS.length];
    if (slot) TABLES[a.id] = { ...slot, index, name: status.projects.find((p) => p.id === a.project)?.name || a.name };
  }
}

function buildCharacter(agent) {
  const c = buildFigure(agent.id, () => openAgent(agent.id), figureOf(agent.room));
  c.agent = agent;
  const desk = DESKS[agent.id], table = TABLES[agent.id];
  furnishRoom(agent.room);
  if (desk) {
    const d = (desk[2] ?? 1) / 2; // at the desk when working, a step back when not
    c.home = { work: [desk[0], desk[1] - d - 0.6], rest: [desk[0], desk[1] - d - 0.6], stand: [desk[0] + 0.9, desk[1] - d - 0.7], face: null, seat: true };
    c.lid = buildDesk(agent.id, desk);
    buildGrid();
  } else if (table) {
    const seat = tableSeats(table.at)[0];
    c.home = { work: seat.at, rest: seat.at, stand: [seat.at[0] + 1.1, seat.at[1] - 0.5], face: seat.face, seat: true };
    sharedTable(agent.id);
    projectWall(agent.id, table.name);
    buildGrid();
  } else {
    const spare = SPARE_SPOTS[[...characters.keys()].filter((id) => !DESKS[id] && !TABLES[id]).length % SPARE_SPOTS.length];
    c.home = { work: spare, rest: spare, stand: spare, face: null, seat: false };
  }
  c.group.position.set(c.home.rest[0], 0, c.home.rest[1]);
  return c;
}

function play(c, name) {
  const next = c.actions[name] || c.actions.idle;
  if (!next || c.current === next) return;
  next.reset().fadeIn(0.25).play();
  if (c.current) c.current.fadeOut(0.25);
  c.current = next;
}

// `seat` says the place is a chair: the figure sits down when it gets there.
function walkTo(c, [x, z], face = null, seat = false) {
  const key = `${x},${z}`;
  c.face = face;
  c.seatWanted = seat;
  if (c.goal === key) return;
  c.goal = key;
  c.arrived = false;
  c.path = findPath([c.group.position.x, c.group.position.z], [x, z]);
}

// Where everyone should be, from the status alone.
function plan(now) {
  const byId = Object.fromEntries(status.agents.map((a) => [a.id, a]));
  const manager = byId.manager;
  const meetingOn = DEMO === 'meeting' || (manager && (manager.status === 'running'
    || (manager.last_run_finished && now - Date.parse(manager.last_run_finished) < MEETING_SHOWN_MS)));
  const handoff = byId.github?.handoff;
  const handoffTo = DEMO === 'handoff' ? status.agents.filter((a) => a.project).slice(0, 2).map((a) => a.id)
    : handoff && now - Date.parse(handoff.at) < HANDOFF_SHOWN_MS ? handoff.to : [];

  let seat = 0;
  for (const c of characters.values()) {
    const a = byId[c.key];
    if (!a) continue;
    c.agent = a;
    const beside = (other) => [other.home.work[0] + 1.25, other.home.work[1] - 0.55];
    // A lead whose team is working stands with the first member still busy.
    const busy = !meetingOn && a.team.length && a.status !== 'running'
      ? status.notes.find((n) => n.from === a.id && !n.system && !n.done_at && characters.has(n.agent)) : null;
    if (a.status === 'disabled') walkTo(c, c.home.rest, c.home.face, c.home.seat);
    else if (meetingOn) walkTo(c, a.id === 'manager' ? MEETING_HEAD : MEETING_SEATS[seat++ % MEETING_SEATS.length], TABLE, true);
    else if (a.id === 'github' && handoffTo.length && a.status !== 'running') {
      // Visits each follower that got an update in turn, twelve seconds each.
      const target = characters.get(handoffTo[Math.floor(now / 12_000) % handoffTo.length]);
      if (target) walkTo(c, beside(target), target.home.work);
    } else if (busy) walkTo(c, beside(characters.get(busy.agent)), characters.get(busy.agent).home.work);
    // Something for the owner, or a failed run: on its feet beside the desk (waving, or head down).
    else if (a.status === 'attention' || a.status === 'error') walkTo(c, c.home.stand, null, false);
    else walkTo(c, c.home.work, c.home.face, c.home.seat);
  }
}

// Body language on top of the mannequin's own idle and walk clips. Each bone is turned about an
// axis given in the figure's own frame (x = across, y = up, z = the way it faces), so the pose
// does not depend on how the model's bones happen to be oriented.
const ACROSS = new THREE.Vector3(1, 0, 0), UPWARD = new THREE.Vector3(0, 1, 0), AHEAD = new THREE.Vector3(0, 0, 1);
const _axis = new THREE.Vector3(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
function bend(c, name, axis, angle) {
  const bone = c.bones?.[name];
  if (!bone || Math.abs(angle) < 0.001) return;
  _axis.copy(axis).applyQuaternion(c.group.quaternion);
  _q.setFromAxisAngle(_axis, angle);
  bone.parent.getWorldQuaternion(_pq);
  bone.quaternion.premultiply(_pq).premultiply(_q).premultiply(_pq.invert());
}
const ease = (now, goal, dt, speed = 5) => now + (goal - now) * Math.min(1, dt * speed);

function pose(c, dt, t) {
  const a = c.agent, still = !c.path.length;
  c.sit = ease(c.sit || 0, still && c.seatWanted ? 1 : 0, dt, 4);
  c.type = ease(c.type || 0, still && c.seatWanted && a.status === 'running' ? 1 : 0, dt);
  c.wave = ease(c.wave || 0, still && !c.seatWanted && a.status === 'attention' ? 1 : 0, dt, 3);
  const s = c.sit, phase = c.group.position.x * 1.7;
  if (c.figure) c.figure.position.y = c.baseY - 0.4 * s; // down onto the chair
  c.tag.position.y = (c.tagY ?? 2.2) - 0.42 * s;
  if (!c.bones) return;
  // Seated: thighs forward, shins down, a slight lean towards the desk.
  for (const side of ['Left', 'Right']) { bend(c, `${side}UpLeg`, ACROSS, -1.42 * s); bend(c, `${side}Leg`, ACROSS, 1.5 * s); }
  bend(c, 'Spine', ACROSS, (0.1 + 0.07 * c.type) * s);
  // Hands: on the keys and moving while it works, resting on the lap otherwise.
  const keys = (k) => Math.sin(t * 11 + k + phase) * 0.07 * c.type;
  bend(c, 'LeftArm', ACROSS, -(0.28 + 0.34 * c.type) * s); bend(c, 'LeftForeArm', ACROSS, -(0.62 + 0.42 * c.type) * s + keys(0));
  bend(c, 'RightArm', ACROSS, -(0.28 + 0.34 * c.type) * s); bend(c, 'RightForeArm', ACROSS, -(0.62 + 0.42 * c.type) * s + keys(2.1));
  // A look around now and then when it is not typing; eyes on the screen when it is.
  bend(c, 'Head', UPWARD, Math.sin(t * 0.45 + phase) * 0.3 * s * (1 - c.type));
  bend(c, 'Head', ACROSS, 0.16 * c.type * s);
  // Standing with something for the owner: one arm up, waving.
  bend(c, 'RightArm', AHEAD, -2.3 * c.wave); bend(c, 'RightForeArm', AHEAD, (-0.35 + Math.sin(t * 7) * 0.4) * c.wave);
}

// True when everyone is where they are going and seated: the meeting picture waits for this.
window.officeSettled = () => characters.size > 0 && [...characters.values()].every((c) => !c.path.length && (!c.seatWanted || (c.sit || 0) > 0.95));

function animate(dt, t) {
  for (const c of characters.values()) {
    const p = c.group.position;
    const next = c.path[0];
    if (next) {
      const dx = next[0] - p.x, dz = next[1] - p.z, dist = Math.hypot(dx, dz), step = WALK_SPEED * dt;
      if ((c.sit || 0) > 0.25) { /* still getting up */ } else if (dist <= step) { p.x = next[0]; p.z = next[1]; c.path.shift(); } else {
        p.x += (dx / dist) * step; p.z += (dz / dist) * step;
        c.facing = Math.atan2(dx, dz);
      }
      // It stands up first, then walks.
      if ((c.sit || 0) < 0.25) { play(c, 'walk'); if (c.current) c.current.timeScale = 1.55; }
    } else {
      c.arrived = true;
      c.facing = c.face ? Math.atan2(c.face[0] - p.x, c.face[1] - p.z) : 0; // 0 = towards the viewer
      play(c, c.agent.status === 'error' && !c.seatWanted ? 'sad' : 'idle');
      if (c.current) c.current.timeScale = 1;
    }
    let turn = c.facing - c.group.rotation.y;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    c.group.rotation.y += turn * Math.min(1, dt * 9);
    if (c.mixer) c.mixer.update(dt);
    pose(c, dt, t);
    const working = c.agent.status === 'running' && c.arrived;
    if (c.lid) c.lid.material.emissiveIntensity = working ? 1.1 + Math.sin(t * 7) * 0.3 : 0.04;
    if (c.badge.visible) c.badge.scale.setScalar(1 + Math.sin(t * 5) * 0.18);
  }
}

// ---------- day and night ----------
// After sunset in the office's time zone the windows go dark, the daylight drops and the lamps
// carry the room.
function daylight() {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: status?.timezone || 'Asia/Gaza' }).format(new Date()));
  const night = DEMO === 'night' || (DEMO !== 'day' && (hour >= 18 || hour < 6));
  document.body.classList.toggle('night', night);
  sky.intensity = night ? 1.2 : 2.1;
  sky.color.set(night ? 0xbfcaf0 : 0xffffff);
  sun.intensity = night ? 0.6 : 2.3;
  sun.color.set(night ? 0x9fb4ff : 0xfff3e0);
  M.glass.color.set(night ? 0x1a2740 : 0xd6e8f8);
  M.glass.emissive.set(night ? 0x24345a : 0xc4dcf5);
  M.glass.emissiveIntensity = night ? 0.5 : 0.7;
  for (const b of bulbs) b.material.emissiveIntensity = night ? 3.2 : 1.3;
  renderer.toneMappingExposure = night ? 1.25 : 1.0;
}

// What the wall screens say.
function drawBoards() {
  const urgent = status.alerts.filter((a) => a.level === 'urgent').length;
  boards.office?.('المكتب الآن', [
    [`${status.agents.filter((a) => a.status === 'running').length} شغّالين · ${status.agents.filter((a) => a.enabled).length} بالفريق`],
    [`تنبيهات عاجلة: ${urgent}`, urgent ? '#ff8fa3' : '#9be7c0'],
    [`قرارات مستنياك: ${openDecisions().length}`, '#ffd28a'],
    [`استهلاك اليوم: $${(status.usage.today_usd ?? 0).toFixed(2)}`],
  ]);
  const team = status.agents.filter((a) => a.room === 'design');
  boards['design-room']?.('مكتب التصميم', [
    [`${team.filter((a) => a.status === 'running').length} شغّالين من ${team.length}`],
    [`ملفات الفريق: ${(team.find((a) => a.id === 'design')?.files || []).length}`, '#9be7c0'],
  ]);
  for (const id of Object.keys(TABLES)) {
    const a = agentById(id);
    if (!a) continue;
    boards[`dev-${id}`]?.(statusText(a), [[a.schedule || ''], [a.last_run_finished ? `آخر تشغيل ${ago(a.last_run_finished)}` : 'لم يشتغل بعد', '#9bc4ff'], [`ملفات: ${(a.files || []).length}`, '#9be7c0']]);
  }
}

// ---------- camera views ----------
let flight = null;

// The whole floor in view, whatever the screen's shape, clear of the top bar and the buttons.
function overview() {
  const dir = new THREE.Vector3(...(PORTRAIT ? [1.0, 2.1, 0.3] : [0.85, 1.15, 1.3])).normalize();
  const target = new THREE.Vector3(0, 0, 0.3);
  const probe = camera.clone();
  const top = 1 - (document.querySelector('.topbar').getBoundingClientRect().bottom / host.clientHeight) * 2 - 0.05;
  const bottom = -1 + ((document.getElementById('views').offsetHeight + 40) / host.clientHeight) * 2;
  for (let dist = 20; dist < 170; dist += 1.5) {
    probe.position.copy(target).addScaledVector(dir, dist);
    probe.lookAt(target);
    probe.updateMatrixWorld();
    let fits = true;
    for (const x of [X0 - 0.4, X1 + 0.4]) for (const z of [Z0 - 0.4, Z1 + 0.4]) for (const y of [0, 3]) {
      const v = new THREE.Vector3(x, y, z).project(probe);
      if (Math.abs(v.x) > 0.96 || v.y > top || v.y < bottom) fits = false;
    }
    if (fits) break;
  }
  return { pos: probe.position.clone(), target };
}

function flyTo(id, instant = false) {
  const view = VIEWS.find((v) => v.id === id);
  const to = view.pos ? { pos: new THREE.Vector3(...view.pos), target: new THREE.Vector3(...view.target) } : overview();
  for (const b of document.querySelectorAll('.views button')) b.classList.toggle('on', b.dataset.view === id);
  if (instant) { camera.position.copy(to.pos); controls.target.copy(to.target); return; }
  flight = { fromPos: camera.position.clone(), fromTarget: controls.target.clone(), ...to, t: 0 };
}
controls.addEventListener('start', () => { flight = null; });

// The buttons of the optional rooms are added by furnishRoom(), in the order of VIEWS.
function addViewButton(view) {
  const b = document.createElement('button');
  Object.assign(b, { type: 'button', textContent: view.label });
  b.dataset.view = view.id;
  b.addEventListener('click', () => flyTo(view.id));
  const bar = document.getElementById('views'), at = VIEWS.indexOf(view);
  const later = [...bar.children].find((x) => VIEWS.findIndex((v) => v.id === x.dataset.view) > at);
  bar.insertBefore(b, later || null);
}
for (const view of VIEWS) if (!view.optional) addViewButton(view);

// ---------- status → screen ----------
let status = null;
let panel = null; // { kind: 'agent', id } | { kind: 'admin' }

function ago(iso) {
  if (!iso) return '';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return 'الآن';
  if (m < 60) return `قبل ${m} د`;
  if (m < 48 * 60) return `قبل ${Math.round(m / 60)} س`;
  return `قبل ${Math.round(m / 1440)} يوم`;
}
const openDecisions = (agentId) => status.decisions.filter((d) => !d.answer && (!agentId || d.agent === agentId));
const agentById = (id) => status.agents.find((a) => a.id === id);
const managerName = () => agentById('manager')?.person || 'المدير';
// An on-demand agent that has not worked yet is simply ready.
const statusText = (a) => (a.on_demand && a.status === 'idle' ? 'جاهز' : STATUS_TEXT[a.status] || a.status);

function render(force = false) {
  // An agent that left the office (a removed project) leaves its table and wall in the scene:
  // the page starts over rather than keep furniture nobody uses.
  if ([...characters.keys()].some((key) => !status.agents.some((a) => a.id === key))) return location.reload();
  seatAgents(status.agents);
  for (const a of status.agents) {
    const c = characters.get(a.id) || buildCharacter(a);
    c.agent = a;
    const count = a.alerts.length + openDecisions(a.id).length;
    c.el.className = `tag ${a.status}${count ? ' alerted' : ''}${a.on_demand && a.status === 'idle' ? ' ready' : ''}`;
    c.el.dataset.count = count;
    c.el.title = `${a.name} · ${statusText(a)}`;
    c.el.children[1].textContent = a.person;
    c.el.children[2].textContent = a.name;
    c.badge.visible = a.alerts.length > 0;
    tint(c, COLORS[a.id] ?? OTHER_COLOR, a.status === 'disabled');
  }
  const strip = document.getElementById('alerts');
  strip.replaceChildren(...status.alerts.map((alert) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `alert-chip ${alert.level}`;
    const text = document.createElement('span');
    text.textContent = alert.title;
    chip.append(text);
    chip.addEventListener('click', () => openAgent(alert.agent));
    return chip;
  }));
  const waiting = openDecisions().length;
  const admin = document.getElementById('admin');
  admin.dataset.count = waiting || '';
  admin.classList.toggle('has-count', waiting > 0);
  document.getElementById('updated').textContent = `آخر تحديث ${new Date(status.generated_at).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit', timeZone: status.timezone })}`;
  plan(Date.now());
  daylight();
  drawBoards();
  renderOrg();
  if (panel) fillPanel(false, force);
  clearTimeout(render.soon);
  if (status.notes.some((n) => n.kind === 'order' && !n.done_at && agentById(n.agent)?.enabled)) render.soon = setTimeout(refresh, 5000);
}

async function api(path, body) {
  const res = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 401) location.href = '/login.html';
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${path}: ${res.status}`);
  return data;
}

function toast(text) {
  const node = document.getElementById('toast');
  node.textContent = text;
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { node.hidden = true; }, 3500);
}

// A change made on the page: send it, then draw the status the server answers with.
async function change(path, body, button) {
  if (button) button.disabled = true;
  try {
    status = await api(path, body);
    render(true); // the owner's own change is always drawn, even over a half-typed field
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  } finally {
    if (button) button.disabled = false;
  }
}

async function refresh() {
  try {
    status = await api('/api/status');
    render();
  } catch (err) {
    document.getElementById('updated').textContent = 'تعذّر التحديث';
    console.error(err);
  }
}

// ---------- the org chart ----------
// The same team as a tree: the owner, the manager, then each department and its people, with a
// status dot on everyone. A light second view of the office (and the lighter one on a phone);
// the 3D scene stops rendering while it is shown.
const DEPARTMENTS = [
  ['البرمجة', (a) => a.room.startsWith('dev')],
  ['التسويق', (a) => a.room === 'marketing'],
  ['التصميم', (a) => a.room === 'design'],
  ['الإدارة', (a) => a.room === 'desk' && a.id !== 'manager'],
];
let orgMode = localStorage.getItem('office-view') === 'org';

function orgCard(a, big = false) {
  const count = a.alerts.length + openDecisions(a.id).length;
  const card = el('button', { type: 'button', className: `org-card ${a.status}${big ? ' big' : ''}${a.on_demand && a.status === 'idle' ? ' ready' : ''}` },
    el('span', { className: 'org-avatar', textContent: a.person.replace(/^ال/, '')[0] }),
    el('span', { className: 'org-who' }, el('b', { textContent: a.person }), el('small', { textContent: a.name })),
    el('i', { title: statusText(a) }),
    count ? el('em', { textContent: String(count) }) : '');
  card.querySelector('.org-avatar').style.background = a.status === 'disabled' ? '#8a94a8' : `#${(COLORS[a.id] ?? 0xb08a45).toString(16).padStart(6, '0')}`;
  card.addEventListener('click', () => openAgent(a.id));
  const extra = [statusText(a), a.files?.length ? `${a.files.length} ملف` : ''].filter(Boolean).join(' · ');
  const boss = a.lead ? agentById(a.lead) : null;
  return el('div', { className: `org-node${a.team.length ? ' lead' : ''}` }, card, el('p', { textContent: [extra, boss ? `مديره: ${boss.person}` : ''].filter(Boolean).join(' · ') }));
}

function renderOrg() {
  const box = document.getElementById('org');
  if (!orgMode || !status) return;
  const manager = agentById('manager');
  box.replaceChildren(
    el('div', { className: 'org-top' }, el('div', { className: 'org-owner' }, el('b', { textContent: status.owner_name }), el('small', { textContent: 'صاحب المكتب' })),
      manager ? orgCard(manager, true) : ''),
    el('div', { className: 'org-depts' }, ...DEPARTMENTS.filter(([name, belongs]) => status.agents.some(belongs) || ['الإدارة'].includes(name)).map(([name, belongs]) => {
      // The head of the department (it has a team and no boss inside it) leads the list.
      const all = status.agents.filter(belongs), isHead = (a) => a.team.length && !all.some((b) => b.id === a.lead);
      const people = [...all.filter(isHead), ...all.filter((a) => !isHead(a) && a.team.length), ...all.filter((a) => !a.team.length)];
      return el('section', { className: 'org-dept' }, el('h3', { textContent: name }), ...people.map((a) => orgCard(a)));
    })));
}

function setMode(next) {
  orgMode = next;
  localStorage.setItem('office-view', next ? 'org' : 'office');
  document.body.classList.toggle('org-mode', next);
  document.getElementById('org').hidden = !next;
  document.getElementById('mode').textContent = next ? 'المكتب' : 'الهيكل';
  renderer.setAnimationLoop(next ? null : frame);
  if (next) renderOrg();
}
document.getElementById('mode').addEventListener('click', () => setMode(!orgMode));

// ---------- panels ----------
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
};
const esc = (s) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// Small Markdown renderer. The text is escaped first: reports quote text that came from outside.
function markdown(source) {
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  const out = [];
  let list = null, table = false;
  const close = () => { if (list) out.push(`</${list}>`); if (table) out.push('</table>'); list = null; table = false; };
  for (const raw of source.split('\n')) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)/))) { close(); out.push(`<h${Math.min(m[1].length, 3)}>${inline(m[2])}</h${Math.min(m[1].length, 3)}>`); }
    else if ((m = line.match(/^\s*([-*]|\d+\.)\s+(.*)/))) {
      const kind = /\d/.test(m[1]) ? 'ol' : 'ul';
      if (list !== kind) { close(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline(m[2])}</li>`);
    } else if (/^\s*\|.*\|\s*$/.test(line)) {
      if (/^[\s|:-]+$/.test(line)) continue;
      if (!table) { close(); out.push('<table>'); table = true; }
      out.push(`<tr>${line.trim().slice(1, -1).split('|').map((cell) => `<td>${inline(cell.trim())}</td>`).join('')}</tr>`);
    } else if (/^\s*>/.test(line)) { close(); out.push(`<blockquote>${inline(line.replace(/^\s*>\s?/, ''))}</blockquote>`); }
    else if (!line.trim()) close();
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return out.join('\n');
}

// Model, on/off and "run now" for one agent. `compact` is the one-line form of the management list.
// The model choices are strength tiers, so they mean the same on every engine.
const TIER_LABEL = { '': 'افتراضي المحرّك', opus: 'الأقوى', sonnet: 'المتوسط', haiku: 'الأخف' };
const engineLabel = (id) => (status.engines || []).find((e) => e.id === id)?.label || id;

function agentControls(a, compact = false) {
  const select = el('select', { disabled: a.id === 'monitor' },
    ...status.models.map((m) => el('option', { value: m.id, textContent: TIER_LABEL[m.id] ?? m.label, selected: m.id === a.model })));
  const engines = status.engines || [];
  const engineSelect = el('select', {},
    el('option', { value: '', textContent: `حسب المكتب (${engineLabel(status.engine || 'claude')})`, selected: !a.engine_choice }),
    ...engines.map((e) => el('option', { value: e.id, textContent: e.label, selected: e.id === a.engine_choice })));
  engineSelect.addEventListener('change', () => change('/api/agent', { id: a.id, engine: engineSelect.value }, engineSelect).then((ok) => ok && toast(`${a.person}: المحرّك الجديد من التشغيل القادم`)));
  select.addEventListener('change', () => change('/api/agent', { id: a.id, model: select.value }, select).then((ok) => ok && toast(`${a.person}: الموديل الجديد من التشغيل القادم`)));
  const on = el('input', { type: 'checkbox', checked: a.enabled, disabled: Boolean(a.locked) });
  on.addEventListener('change', () => change('/api/agent', { id: a.id, enabled: on.checked }, on));
  const run = el('button', { type: 'button', className: 'ghost', textContent: 'شغّله هلأ', disabled: !a.enabled || a.status === 'running' });
  run.addEventListener('click', () => change('/api/agent/run', { id: a.id }, run).then((ok) => { if (ok) { toast(`${a.person} بيبدأ خلال ثواني`); setTimeout(refresh, 4000); } }));
  const toggle = el('label', { className: 'switch', title: a.locked || '' }, on, el('span', { textContent: a.locked ? 'مقفل' : a.enabled ? 'شغّال بمواعيده' : 'موقوف' }));
  if (compact) return el('div', { className: 'controls' }, toggle, select, run);
  return el('div', { className: 'settings' },
    el('div', { className: 'setting' }, el('b', { textContent: 'الحالة' }), toggle,
      el('small', { textContent: a.locked || `موعده: ${a.schedule}. لما توقفه ما بيشتغل ولا بيستهلك.` })),
    el('div', { className: 'setting' }, el('b', { textContent: 'الموديل' }), select,
      el('small', { textContent: a.id === 'monitor' ? 'المراقب بيحسب أرقام بس وما بيستخدم أي موديل.' : 'الأقوى أدق وأغلى، والأخف أسرع وأرخص. التغيير بيتطبّق من التشغيل الجاي.' })),
    engines.length && a.id !== 'monitor' ? el('div', { className: 'setting' }, el('b', { textContent: 'المحرّك' }), engineSelect,
      el('small', { textContent: 'أي حساب يشغّل هذا الموظف. Claude وChatGPT وGemini لكلٍّ اشتراكه وأداته على جهازك.' })) : '',
    el('div', { className: 'setting' }, el('b', { textContent: 'تشغيل يدوي' }), run,
      el('small', { textContent: 'بيعمل تقريره هلأ بدل ما تستنى موعده.' })));
}

function decisionCard(d, withAgent) {
  const who = agentById(d.agent);
  const card = el('div', { className: `decision${d.answer ? ' answered' : ''}` },
    d.apply ? el('small', { className: 'perm', textContent: 'تغيير صلاحية: بيتطبّق فوراً إذا وافقت' }) : '',
    el('strong', { textContent: d.question }),
    el('span', { textContent: [withAgent && who ? `${who.person} · ` : '', d.context, d.context ? ' · ' : '', ago(d.asked_at)].join('') }));
  if (d.answer) {
    card.append(el('em', { textContent: `قرارك: ${ANSWER_TEXT[d.answer]}${d.note ? ` — ${d.note}` : ''}` }));
    return card;
  }
  const note = el('input', { type: 'text', placeholder: 'ملاحظة (اختياري)', maxLength: 500 });
  const row = el('div', { className: 'row' });
  for (const [answer, label, cls] of [['yes', 'موافق', 'yes'], ['no', 'لا', 'no'], ['later', 'أجّل', 'ghost']]) {
    const b = el('button', { type: 'button', className: cls, textContent: label });
    b.addEventListener('click', () => change('/api/decision', { key: d.key, answer, note: note.value }, b));
    row.append(b);
  }
  card.append(note, row);
  return card;
}

function alertCard(alert) {
  const row = el('div', { className: 'row' });
  if (alert.url) row.append(el('a', { href: alert.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'فتح على GitHub' }));
  const dismiss = el('button', { type: 'button', className: 'ghost', textContent: 'تم، أخفِه' });
  dismiss.addEventListener('click', () => change('/api/alerts/dismiss', { key: alert.key }, dismiss));
  row.append(dismiss);
  return el('div', { className: `panel-alert ${alert.level}` }, el('strong', { textContent: alert.title }), el('span', { textContent: `${alert.detail} · ${ago(alert.first_seen)}` }), row);
}

const when = (iso) => new Date(iso).toLocaleString('ar', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: status.timezone });

// Quick note: a reminder (optionally at a time), a to-do of the owner's, or an order to an agent.
// In an agent's panel the note is for that agent; in the management panel the agent is chosen.
function noteComposer(agentId) {
  const kinds = [
    ['reminder', 'ذكّرني', `تذكير إلك إنت. إذا حطيت وقت بيطلعلك تنبيه بوقته، و${managerName()} بيذكره باجتماع الصبح.`, 'مثلاً: أرد على العميل بخصوص العرض'],
    ['todo', 'مهمة عليّ', 'شغلة لازم تعملها إنت. بتضل بالقائمة لحد ما تكبس ✓.', 'مثلاً: أراجع الـPR قبل الخميس'],
  ];
  let kind = noteComposer.last || 'reminder';
  const hint = el('p', { className: 'hint-line' });
  const text = el('textarea', { rows: 2, maxLength: 600 });
  const at = el('input', { type: 'datetime-local' });
  const atRow = el('label', { className: 'field' }, el('span', { textContent: 'متى؟ (اختياري)' }), at);
  const target = agentId ? null : el('select', {}, el('option', { value: '', textContent: 'عام' }),
    ...status.agents.filter((a) => a.id !== 'monitor').map((a) => el('option', { value: a.id, textContent: `${a.person} — ${a.name}` })));
  const targetRow = target ? el('label', { className: 'field' }, el('span', { textContent: 'بخصوص مين؟ (اختياري)' }), target) : '';
  const save = el('button', { type: 'button', className: 'primary' });
  const tabs = el('div', { className: 'seg' }, ...kinds.map(([id, label]) => {
    const b = el('button', { type: 'button', textContent: label });
    b.dataset.kind = id;
    b.addEventListener('click', () => { kind = noteComposer.last = id; draw(); });
    return b;
  }));
  function draw() {
    const [, label, help, example] = kinds.find((k) => k[0] === kind);
    for (const b of tabs.children) b.classList.toggle('on', b.dataset.kind === kind);
    hint.textContent = help;
    text.placeholder = example;
    atRow.hidden = kind !== 'reminder';
    save.textContent = 'سجّل';
  }
  draw();
  save.addEventListener('click', async () => {
    const body = { agent: agentId || target.value, kind, text: text.value, remind_at: kind === 'reminder' && at.value ? new Date(at.value).toISOString() : null };
    if (await change('/api/note', body, save)) toast('انسجّلت');
  });
  return el('div', { className: 'composer' }, tabs, hint, text, atRow, targetRow, el('div', { className: 'controls' }, save));
}

function noteRow(n, withAgent) {
  const who = agentById(n.agent);
  const bits = [NOTE_KIND[n.kind], withAgent && who ? who.person : '', n.remind_at ? `موعده ${when(n.remind_at)}` : '', ago(n.created_at)];
  if (n.done_at) bits.push(n.done_by === 'owner' ? 'خلصت' : `نفّذه ${agentById(n.done_by)?.person || n.done_by}`);
  const done = el('button', { type: 'button', className: 'ghost tick', textContent: '✓', title: 'خلصت', disabled: Boolean(n.done_at) });
  done.addEventListener('click', () => change('/api/note/done', { id: n.id }, done));
  const remove = el('button', { type: 'button', className: 'ghost tick', textContent: '✕', title: 'حذف' });
  remove.addEventListener('click', () => change('/api/note/delete', { id: n.id }, remove));
  return el('div', { className: `note-row ${n.kind}${n.done_at ? ' finished' : ''}` },
    el('div', {}, el('strong', { textContent: n.text }), el('span', { textContent: bits.filter(Boolean).join(' · ') })), done, remove);
}

function notesSection(agentId) {
  const mine = status.notes.filter((n) => n.kind !== 'order' && (agentId ? n.agent === agentId : true));
  const open = mine.filter((n) => !n.done_at);
  const who = agentId ? agentById(agentId).person : '';
  const done = mine.filter((n) => n.done_at).slice(0, 3);
  return section(agentId ? `ملاحظاتك بخصوص ${who}` : `ملاحظاتي (${open.length})`,
    noteComposer(agentId),
    open.length ? el('h3', { textContent: `المفتوح (${open.length})` }) : '', ...open.map((n) => noteRow(n, !agentId)),
    done.length ? el('h3', { textContent: 'خلص مؤخراً' }) : '', ...done.map((n) => noteRow(n, !agentId)));
}

// Talking to an agent: each message is an order it answers in a short run of its own; the answer
// appears under the message. While an answer is awaited the page checks every few seconds.
function chatSection(a) {
  const thread = status.notes.filter((n) => n.agent === a.id && n.kind === 'order').slice(0, 12).reverse();
  const list = el('div', { className: 'chat' }, ...thread.flatMap((n) => {
    if (n.system) return [el('p', { className: 'steps', textContent: 'وصلت نتائج الفريق' }), ...(n.reply ? [(() => { const b = el('div', { className: 'bubble them' }, el('b', { textContent: a.person }), el('div', {}), el('span', { textContent: ago(n.done_at) })); b.children[1].innerHTML = markdown(n.reply); return b; })()] : [el('div', { className: 'bubble them waiting' }, el('b', { textContent: a.person }), el('p', { textContent: 'براجع شغل الفريق…' }))])];
    const mine = el('div', { className: `bubble me${n.from ? ' lead' : ''}` }, n.from ? el('b', { textContent: `${agentById(n.from)?.person || n.from} كلّفت` }) : '', el('p', { textContent: n.text }), el('span', { textContent: ago(n.created_at) }));
    let answer;
    if (n.reply) {
      answer = el('div', { className: 'bubble them' }, el('b', { textContent: a.person }), el('div', {}), el('span', { textContent: ago(n.done_at) }));
      answer.children[1].innerHTML = markdown(n.reply);
    } else if (n.done_at) {
      answer = el('div', { className: 'bubble them' }, el('b', { textContent: a.person }), el('p', { textContent: 'الرد موجود بتقريري (تبويب التقرير).' }));
    } else {
      answer = el('div', { className: 'bubble them waiting' }, el('b', { textContent: a.person }),
        el('p', { textContent: !a.enabled ? 'أنا موقوف. فعّلني من الإعدادات وبرد عليك.' : a.status === 'running' ? 'بشتغل على طلبك…' : 'وصلني طلبك، ببدأ خلال ثواني…' }));
    }
    return [mine, answer];
  }));
  if (!thread.length) list.append(el('p', { className: 'empty', textContent: `اكتب لـ${a.person} أي سؤال أو طلب. الرد بيطلع هون خلال دقيقة تقريباً.` }));
  const text = el('textarea', { rows: 2, maxLength: 600, placeholder: `اكتب لـ${a.person}… (مثلاً: وين وصلنا؟ شو الواقف؟ عدّل الخطة)` });
  const send = el('button', { type: 'button', className: 'primary', textContent: 'ابعت' });
  const submit = async () => { if (text.value.trim() && await change('/api/note', { agent: a.id, kind: 'order', text: text.value }, send)) { const box = document.querySelector('.panel-scroll'); box.scrollTop = box.scrollHeight; } };
  send.addEventListener('click', submit);
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
  return el('div', { className: 'chat-wrap' },
    el('p', { className: 'hint-line', textContent: `${a.person} بيرد حسب آخر تقرير عنده وملفاته. ما بينفّذ شي برّا المكتب: بيجاوب، بيلخّص، وبيعدّل خططه.` }),
    list, el('div', { className: 'chat-input' }, text, send));
}

// The agent's workspace: plans and drafts as files. Opening one shows it in the panel body,
// where the owner can edit it.
function filesSection(a) {
  const add = el('button', { type: 'button', className: 'ghost', textContent: 'ملف جديد' });
  add.addEventListener('click', () => editFile(a, { path: 'plans/', content: '' }, true));
  return section(`خطط وملفات ${a.person} (${a.files.length})`,
    ...a.files.map((f) => {
      const open = el('button', { type: 'button', className: 'file', title: f.path }, el('strong', { textContent: f.path }), el('span', { textContent: `${ago(f.modified)} · ${Math.max(1, Math.round(f.size / 1024))}KB` }));
      open.addEventListener('click', () => showFile(a, f.path));
      return open;
    }),
    a.files.length ? '' : el('p', { className: 'empty', textContent: 'لا ملفات بعد.' }),
    el('div', { className: 'controls' }, add));
}

async function showFile(a, filePath) {
  const body = document.getElementById('panel-body');
  const file = await api(`/api/file?agent=${encodeURIComponent(a.id)}&path=${encodeURIComponent(filePath)}`);
  const edit = el('button', { type: 'button', className: 'ghost', textContent: 'تعديل' });
  edit.addEventListener('click', () => editFile(a, file, false));
  const back = el('button', { type: 'button', className: 'ghost', textContent: 'رجوع للتقرير' });
  back.addEventListener('click', () => fillPanel(true));
  const remove = el('button', { type: 'button', className: 'no', textContent: 'حذف' });
  remove.addEventListener('click', async () => { if (confirm(`حذف ${file.path}؟`) && await change('/api/file/delete', { agent: a.id, path: file.path }, remove)) fillPanel(true); });
  const shelve = el('button', { type: 'button', className: 'ghost', textContent: 'أرشفة', title: 'بيختفي من مساحة الوكيل وبيضل محفوظ بمجلد الأرشيف' });
  shelve.addEventListener('click', async () => { if (await change('/api/file/archive', { agent: a.id, path: file.path }, shelve)) { toast('تأرشف الملف'); fillPanel(true); } });
  const text = el('div', {});
  text.innerHTML = markdown(file.content);
  body.replaceChildren(el('div', { className: 'file-bar' }, el('strong', { textContent: file.path }), edit, shelve, remove, back), text);
  document.querySelector('.panel-scroll').scrollTop = body.offsetTop - 8;
}

function editFile(a, file, isNew) {
  const body = document.getElementById('panel-body');
  const name = el('input', { type: 'text', value: file.path, disabled: !isNew, placeholder: 'plans/name.md', dir: 'ltr' });
  const area = el('textarea', { className: 'editor', value: file.content, dir: 'auto', spellcheck: false });
  const save = el('button', { type: 'button', className: 'primary', textContent: 'حفظ' });
  save.addEventListener('click', async () => {
    if (await change('/api/file', { agent: a.id, path: name.value.trim(), content: area.value }, save)) { toast('انحفظ الملف'); showFile(a, name.value.trim()); }
  });
  const cancel = el('button', { type: 'button', className: 'ghost', textContent: 'إلغاء' });
  cancel.addEventListener('click', () => (isNew ? fillPanel(true) : showFile(a, file.path)));
  body.replaceChildren(el('div', { className: 'file-bar' }, name, save, cancel), area);
  document.querySelector('.panel-scroll').scrollTop = body.offsetTop - 8;
  (isNew ? name : area).focus();
}

// The agent's own notebook, read when the section is opened.
function notebookSection(a) {
  const body = el('div', { className: 'notebook' }, el('p', { className: 'empty', textContent: '…' }));
  api(`/api/notebook?agent=${encodeURIComponent(a.id)}`).then((data) => {
    body.innerHTML = data.notebook ? markdown(data.notebook) : '<p class="empty">الدفتر فاضي: بيبلّش يكتب فيه من تشغيله الجاي.</p>';
  });
  return body;
}

const section = (title, ...children) => el('section', {}, el('h3', { textContent: title }), ...children);

async function fillPanel(withReport, force = false) {
  const top = document.getElementById('panel-top');
  const body = document.getElementById('panel-body');
  // Do not redraw under the owner's fingers: not while a field is being edited, not while he reads the notebook.
  if (!withReport && !force && ((top.contains(document.activeElement) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) || [...top.querySelectorAll('.composer textarea, .chat-input textarea, .decision input')].some((i) => i.value))) return;

  if (panel.kind === 'admin') {
    setAvatar('⚙', 0xb08a45);
    document.getElementById('panel-title').textContent = 'الإدارة';
    document.getElementById('panel-meta').textContent = 'كل ما يخص إدارة المكتب، مقسّم بتبويبات';
    const open = openDecisions();
    const answered = status.decisions.filter((d) => d.answer).slice(0, 5);
    const u = status.usage;
    const budget = el('input', { type: 'number', min: '0', step: '0.5', placeholder: 'بدون حد', value: u.daily_budget_usd ?? '' });
    const save = el('button', { type: 'button', className: 'ghost', textContent: 'حفظ' });
    save.addEventListener('click', () => change('/api/budget', { usd: budget.value === '' ? null : Number(budget.value) }, save).then((ok) => ok && toast('انحفظ الحد اليومي')));
    const runsCap = el('input', { type: 'number', min: '1', step: '1', placeholder: 'بدون حد', value: status.daily_runs ?? '' });
    const saveRuns = el('button', { type: 'button', className: 'ghost', textContent: 'حفظ' });
    saveRuns.addEventListener('click', () => change('/api/budget', { runs: runsCap.value === '' ? null : Number(runsCap.value) }, saveRuns).then((ok) => ok && toast('انحفظ حد التشغيلات اليومي')));
    const byEngine = Object.entries(u.by_engine_today || {});
    const monitor = el('button', { type: 'button', className: 'ghost', textContent: 'تقرير المراقب' });
    monitor.addEventListener('click', () => openAgent('monitor'));
    const tabs = [['now', `المطلوب منك${open.length ? ` (${open.length})` : ''}`], ['agents', 'الوكلاء والاستهلاك'], ['office', 'المكتب'], ['access', 'الأمان'], ['log', 'السجل']];
    if (!tabs.some(([id]) => id === panel.tab)) panel.tab = 'now';
    const bar = el('div', { className: 'tabs' }, ...tabs.map(([id, label]) => {
      const b = el('button', { type: 'button', className: id === panel.tab ? 'on' : '', textContent: label });
      b.addEventListener('click', () => { panel.tab = id; fillPanel(true, true); });
      return b;
    }));
    const pages = {
      // What waits for him: questions and his own reminders.
      now: () => [
        section(`قرارات تنتظرك (${open.length})`, ...(open.length ? open.map((d) => decisionCard(d, true)) : [el('p', { className: 'empty', textContent: 'لا قرارات مفتوحة.' })])),
        notesSection(null),
      ],
      agents: () => [
        section('الاستهلاك',
        el('p', { className: 'usage', textContent: `المكتب اليوم $${(u.today_usd ?? 0).toFixed(2)} · آخر 7 أيام $${(u.week_usd ?? 0).toFixed(2)}${u.today_runs != null ? ` · ${u.today_runs} تشغيل${status.daily_runs ? ` من ${status.daily_runs}` : ''}` : ''}` }),
        byEngine.length > 1 ? el('p', { className: 'hint-line', textContent: byEngine.map(([id, e]) => `${engineLabel(id)}: ${e.runs} تشغيل · ${Number(e.tokens || 0).toLocaleString('en')} توكن · ${e.priced_runs ? `$${(e.usd ?? 0).toFixed(2)}` : 'بلا سعر'}`).join(' — ') }) : '',
        el('div', { className: 'controls' }, el('span', { textContent: 'الحد اليومي ($)' }), budget, save, monitor),
        status.engines ? el('div', { className: 'controls' }, el('span', { textContent: 'حد التشغيلات اليومي' }), runsCap, saveRuns) : '',
        status.engines ? el('p', { className: 'hint-line', textContent: 'يوقف التشغيلات المجدولة لباقي اليوم عند بلوغه؛ يفيد مع اشتراكات ChatGPT وGemini التي لا تُحسب بالدولار. ما تطلبه بنفسك يبقى يعمل.' }) : ''),
        section('الوكلاء', ...status.agents.map((a) => el('div', { className: 'agent-row' },
        el('div', { className: 'agent-name' }, el('b', { textContent: a.person }), el('span', { textContent: ` ${a.name} · ${statusText(a)}` }),
          a.engine && status.engine && a.engine !== status.engine ? el('em', { className: 'engine-tag', textContent: engineLabel(a.engine) }) : '',
          el('small', { textContent: `${a.schedule}${u.by_agent_today?.[a.id] ? ` · اليوم $${u.by_agent_today[a.id].usd.toFixed(2)}` : ''}` })),
        agentControls(a, true)))),
      ],
      // What every agent reads, and what was put away.
      office: () => [prioritiesSection(), companySection(), archiveSection()],
      access: () => [
        passwordSection(),
      ],
      log: () => [
        answered.length ? section('آخر قراراتك', ...answered.map((d) => decisionCard(d, true))) : '',
        section('سجل التغييرات', ...(status.changes.length ? status.changes.slice(0, 40).map(changeRow) : [el('p', { className: 'empty', textContent: 'ما في تغييرات مسجّلة بعد.' })])),
      ],
    };
    top.replaceChildren(bar, ...pages[panel.tab]());
    body.replaceChildren();
    return;
  }

  const a = agentById(panel.id);
  if (!a) return;
  setAvatar(a.person.replace(/^ال/, '')[0], a.status === 'disabled' ? 0x8a94a8 : COLORS[a.id] ?? 0xb08a45);
  document.getElementById('panel-title').textContent = `${a.person} — ${a.name}`;
  const meta = [`${statusText(a)} · ${a.schedule}${a.last_run_finished ? ` · آخر تشغيل ${ago(a.last_run_finished)}` : ''}`];
  if (a.error) meta.push(`الخطأ: ${a.error}`);
  if (a.locked) meta.push(a.locked);
  document.getElementById('panel-meta').innerText = meta.join('\n');

  const mine = status.decisions.filter((d) => d.agent === a.id);
  const myNotes = status.notes.filter((n) => n.agent === a.id && n.kind !== 'order' && !n.done_at);
  const tabs = a.id === 'monitor'
    ? [['report', 'التقرير'], ['settings', 'الإعدادات']]
    : [['report', 'التقرير'], ['chat', 'محادثة'], ['notes', `ملاحظاتي${myNotes.length ? ` (${myNotes.length})` : ''}`], ['files', `الخطط (${a.files.length})`],
      ['settings', 'الإعدادات']];
  if (!tabs.some(([id]) => id === panel.tab)) panel.tab = 'report';
  const bar = el('div', { className: 'tabs' }, ...tabs.map(([id, label]) => {
    const b = el('button', { type: 'button', textContent: label, className: id === panel.tab ? 'on' : '' });
    b.addEventListener('click', () => { panel.tab = id; fillPanel(true, true); });
    return b;
  }));

  // What waits for the owner stays above the tabs, whichever tab is open.
  const waiting = [...mine.filter((d) => !d.answer).map((d) => decisionCard(d, false)), ...status.alerts.filter((x) => x.agent === a.id).map(alertCard)];
  let content = [];
  if (panel.tab === 'report') {
    content = [a.summary ? el('p', { className: 'lead', textContent: a.summary }) : ''];
  } else if (panel.tab === 'chat') {
    content = [chatSection(a)];
  } else if (panel.tab === 'notes') {
    content = [notesSection(a.id)];
  } else if (panel.tab === 'files') {
    content = [el('p', { className: 'hint-line', textContent: `خطط ومسودات ${a.person}. هو بيكتبها وبيعدّلها، وإنت بتقدر تفتح أي ملف وتعدّله؛ تعديلك هو المعتمد.` }), filesSection(a)];
  } else {
    const note = el('textarea', { rows: 3, maxLength: 1000, placeholder: 'مثلاً: ركّز هالشهر على الإطلاق، واكتب تقاريرك أقصر.', value: a.note });
    const saveNote = el('button', { type: 'button', className: 'ghost', textContent: 'حفظ التوجيه' });
    saveNote.addEventListener('click', () => change('/api/agent', { id: a.id, note: note.value }, saveNote).then((ok) => ok && toast('انحفظ التوجيه')));
    const changes = status.changes.filter((c) => c.agent === a.id).slice(0, 12);
    const readsPick = el('select', { disabled: a.permissions.reads === 'other' },
      ...[['none', 'ما بيقرأ ملفات مشاريع'], ...status.projects.map((p) => [p.id, `بيقرأ نسخة مشروع ${p.name}`]), ...(a.permissions.reads === 'other' ? [['other', 'بيقرأ مجلده الخاص']] : [])].map(([v, t]) => el('option', { value: v, textContent: t, selected: v === a.permissions.reads })));
    readsPick.addEventListener('change', () => change('/api/agent', { id: a.id, reads: readsPick.value }, readsPick).then((ok) => { if (ok) { toast('تغيّرت صلاحية القراءة من التشغيل القادم'); fillPanel(true, true); } }));
    const webPick = el('input', { type: 'checkbox', checked: a.permissions.web });
    webPick.addEventListener('change', () => change('/api/agent', { id: a.id, web: webPick.checked }, webPick).then((ok) => ok && toast(webPick.checked ? 'صار يقدر يبحث عالإنترنت' : 'وقف بحث الإنترنت')));
    const name = (id) => agentById(id)?.person || id;
    const reach = [
      'ملفاته: مساحته الخاصة بس',
      a.lead ? `مديره: ${name(a.lead)}` : '', a.team.length ? `فريقه (بيقدر يكلّفهم): ${a.team.map(name).join('، ')}` : '',
      `أدواته: ${a.access.tools.length ? a.access.tools.join('، ') : 'ولا أداة (تحليل وكتابة بس)'}`,
      'ممنوع دايماً: push، merge، نشر، إرسال، أو أي أمر على السيرفر.',
    ].filter(Boolean);
    const brief = el('textarea', { className: 'editor', dir: 'auto', maxLength: 20000, value: '…', disabled: true });
    const saveBrief = el('button', { type: 'button', className: 'primary', textContent: 'حفظ التكليف', disabled: true });
    if (a.id !== 'monitor') api(`/api/instructions?agent=${encodeURIComponent(a.id)}`).then((d) => { brief.value = d.text; brief.disabled = false; saveBrief.disabled = false; });
    saveBrief.addEventListener('click', () => change('/api/instructions', { agent: a.id, text: brief.value }, saveBrief).then((ok) => ok && toast(`انحفظ تكليف ${a.person}، وبيمشي عليه من التشغيل القادم`)));
    content = [
      agentControls(a),
      a.id === 'monitor' ? '' : section('الصلاحيات', el('p', { className: 'hint-line', textContent: 'بتغيّرها إنت من هون مباشرة، وبتتطبّق من التشغيل القادم.' }),
        el('div', { className: 'setting' }, el('b', { textContent: 'قراءة ملفات المشاريع' }), readsPick, el('small', { textContent: 'نسخة للقراءة فقط من كود المشروع، مش المشروع نفسه.' })),
        el('div', { className: 'setting' }, el('b', { textContent: 'بحث الإنترنت' }), el('label', { className: 'switch' }, webPick, el('span', { textContent: 'مسموح' })), el('small', { textContent: 'بيقرأ نتائج بحث عامة. بيزيد التكلفة شوي.' })),
        el('ul', { className: 'reach' }, ...reach.map((t) => el('li', { textContent: t })))),      a.id === 'monitor' ? '' : section('التكليف (البرومبت)', el('p', { className: 'hint-line', textContent: `التعليمات الثابتة اللي بتعرّف ${a.person} بشغله. أي تعديل بينحفظ وبيمشي عليه من التشغيل القادم، والنسخة القديمة بتضل بالنسخ اليومي.` }), brief, el('div', { className: 'controls' }, saveBrief)),
      a.id === 'monitor' ? '' : section('توجيه دائم', el('p', { className: 'hint-line', textContent: `تعليمة ثابتة بيقرأها ${a.person} بكل تشغيل، لحد ما تغيّرها. (للطلب لمرة وحدة استخدم تبويب «محادثة».)` }), el('div', { className: 'note' }, note, saveNote)),
      a.id === 'monitor' ? '' : section('الدفتر', el('p', { className: 'hint-line', textContent: `ذاكرة ${a.person} بين الأيام: بيكتبها لحاله آخر كل تشغيل.` }), notebookSection(a)),
      section('شو تغيّر هون', ...(changes.length ? changes.map(changeRow) : [el('p', { className: 'empty', textContent: 'ما في تغييرات مسجّلة بعد.' })])),
      mine.filter((d) => d.answer).length ? section('قراراتك السابقة', ...mine.filter((d) => d.answer).slice(0, 5).map((d) => decisionCard(d, false))) : '',
    ];
  }
  top.replaceChildren(...waiting, bar, ...content);

  if (!withReport) return;
  if (panel.tab !== 'report') { body.replaceChildren(); return; }
  body.innerHTML = '<p class="empty">…</p>';
  const report = await api(`/api/report?agent=${encodeURIComponent(a.id)}${panel.report ? `&file=${encodeURIComponent(panel.report)}` : ''}`);
  if (panel?.id !== a.id || panel.tab !== 'report') return;
  body.innerHTML = report.markdown ? markdown(report.markdown)
    : `<p class="empty">${a.status === 'disabled' ? 'هذا الوكيل معطّل، ولا تقرير له بعد.' : 'لا يوجد تقرير بعد.'}</p>`;
  // The record of this agent's earlier reports.
  if (report.earlier.length > 1) {
    const stamp = (f) => { const m = f.match(/(\d{4}-\d{2}-\d{2})\/[a-z0-9]+-(\d{2})(\d{2})\.md$/); return `${m[1]} · ${m[2]}:${m[3]}`; };
    const pick = el('select', { ariaLabel: 'تقارير سابقة' }, ...report.earlier.map((f) => el('option', { value: f, textContent: stamp(f), selected: f === report.file })));
    pick.addEventListener('change', () => { panel.report = pick.value; fillPanel(true, true); });
    body.prepend(el('label', { className: 'field record' }, el('span', { textContent: `السجل (${report.earlier.length})` }), pick));
  }
}

function companySection() {
  const text = el('textarea', { className: 'editor small', value: status.company, dir: 'auto', maxLength: 8000 });
  const save = el('button', { type: 'button', className: 'primary', textContent: 'حفظ' });
  save.addEventListener('click', () => change('/api/company', { text: text.value }, save).then((ok) => ok && toast('انحفظت ذاكرة الشركة')));
  return section('ذاكرة الشركة', el('p', { className: 'hint-line', textContent: 'صفحة وحدة بيقرأها كل وكيل بكل تشغيل: مين إنت، مشاريعك، وتفضيلاتك الثابتة. اكتب المعلومة هون مرة بدل ما تكررها لكل واحد.' }), text, el('div', { className: 'controls' }, save));
}

function prioritiesSection() {
  const text = el('textarea', { className: 'editor small', value: status.priorities || '', dir: 'auto', maxLength: 2500, placeholder: `فاضية: ${managerName()} بيكتبها لما تعطيه توجيه، أو اكتبها إنت هون.` });
  const save = el('button', { type: 'button', className: 'primary', textContent: 'حفظ' });
  save.addEventListener('click', () => change('/api/priorities', { text: text.value }, save).then((ok) => ok && toast('انحفظت الأولويات')));
  return section('أولويات المكتب هالأسبوع', el('p', { className: 'hint-line', textContent: `لوحة وحدة بيكتبها ${managerName()} من توجيهك وبيقرأها كل وكيل قبل ما يخطط، عشان الكل يمشي بنفس الاتجاه. بتقدر تعدّلها بإيدك.` }), text, el('div', { className: 'controls' }, save));
}

function archiveSection() {
  const items = status.archive || [];
  if (!items.length) return section('الأرشيف', el('p', { className: 'empty', textContent: 'الأرشيف فاضي.' }));
  const all = el('button', { type: 'button', className: 'primary', textContent: `رجّع الكل (${items.length})` });
  all.addEventListener('click', async () => { if (confirm(`ترجّع كل الملفات المؤرشفة (${items.length}) لمكانها؟`) && await change('/api/archive/restore', { all: true }, all)) { toast('رجعت الملفات لمكانها'); fillPanel(true, true); } });
  const rows = items.map((f) => {
    const back = el('button', { type: 'button', className: 'ghost', textContent: 'رجّعه' });
    back.addEventListener('click', async () => { if (await change('/api/archive/restore', { root: f.root, day: f.day, path: f.path }, back)) { toast('رجع الملف لمكانه'); fillPanel(true, true); } });
    return el('div', { className: 'file' }, el('div', {}, el('strong', { textContent: f.path }), el('span', { textContent: `${f.where} · تأرشف ${f.day}` })), back);
  });
  return section('الأرشيف', el('p', { className: 'hint-line', textContent: 'كل اللي تأرشف محفوظ هون وما بيشوفه أي وكيل. رجّع ملف معيّن أو الكل، وبيرجع لمكانه الأصلي.' }), el('div', { className: 'controls' }, all), ...rows);
}

function passwordSection() {
  const current = el('input', { type: 'password', autocomplete: 'current-password' });
  const next = el('input', { type: 'password', autocomplete: 'new-password', minLength: 12 });
  const save = el('button', { type: 'button', className: 'primary', textContent: 'غيّر كلمة السر' });
  save.addEventListener('click', async () => { if (await change('/api/password', { current: current.value, next: next.value }, save)) toast('تغيّرت كلمة السر. باقي الأجهزة انعملها خروج.'); });
  const box = section('كلمة السر',
    el('p', { className: 'hint-line', textContent: status.password_is_initial ? 'لسا على الكلمة الأولى المولّدة. غيّرها لكلمة سر خاصة فيك.' : 'كلمة سر الموقع. 12 حرف أو أكثر.' }),
    el('div', { className: 'composer' }, el('label', { className: 'field' }, el('span', { textContent: 'الحالية' }), current), el('label', { className: 'field' }, el('span', { textContent: 'الجديدة (12 حرف أو أكثر)' }), next), el('div', { className: 'controls' }, save)));
  box.id = 'password-section';
  return box;
}

// One line of the change record: who, what, when.
function changeRow(c) {
  const who = c.by === 'owner' ? 'إنت' : agentById(c.by)?.person || c.by;
  const about = c.by === 'owner' && c.agent ? agentById(c.agent)?.person : '';
  return el('div', { className: `change${c.by === 'owner' ? ' mine' : ''}` }, el('strong', { textContent: c.text }), el('span', { textContent: [who, about ? `← ${about}` : '', ago(c.at)].filter(Boolean).join(' · ') }));
}

function setAvatar(letter, color) {
  const node = document.getElementById('panel-avatar');
  node.textContent = letter;
  node.style.background = `#${color.toString(16).padStart(6, '0')}`;
}

function showPanel(next) {
  panel = next;
  const node = document.getElementById('panel');
  node.hidden = false;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  fillPanel(true).then(() => { node.querySelector('.panel-scroll').scrollTop = 0; });
}
function openAgent(id, tab) { showPanel({ kind: 'agent', id, tab: tab || (agentById(id)?.on_demand ? 'chat' : 'report') }); }
document.getElementById('admin').addEventListener('click', () => showPanel({ kind: 'admin' }));
document.getElementById('panel-close').addEventListener('click', () => { panel = null; document.getElementById('panel').hidden = true; });
document.getElementById('legend-toggle').addEventListener('click', () => document.getElementById('legend').classList.toggle('open'));
document.getElementById('logout').addEventListener('click', async () => { await fetch('/api/logout', { method: 'POST' }); location.href = '/login.html'; });

// A tap that did not drag opens the character under it.
const raycaster = new THREE.Raycaster();
let down = null;
renderer.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  const rect = renderer.domElement.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), camera);
  const hit = raycaster.intersectObjects([...characters.values()].map((c) => c.pick), false)[0];
  if (hit) hit.object.userData.onClick();
});

// ---------- sizing and loop ----------
function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  renderer.setSize(w, h);
  labels.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

await document.fonts.load('800 64px Tajawal').catch(() => {}); // the wall signs are drawn with it
buildOffice();
buildGrid();
// The figures load together (a file shared by two kinds is fetched once); one that fails falls back
// to the mannequin, and with none at all the office still works (labels and taps remain).
const loaded = {};
await Promise.all([...new Set(Object.values(FIGURES).map((d) => d.file))].map(async (file) => {
  try {
    loaded[file] = await new GLTFLoader().loadAsync(`/models/${file}`);
  } catch (err) {
    console.error(`figure ${file} did not load`, err);
  }
}));
for (const [kind, def] of Object.entries(FIGURES)) {
  const gltf = loaded[def.file];
  if (!gltf) continue;
  // Height from the skeleton itself (head to feet), whatever units the model was made in.
  gltf.scene.updateMatrixWorld(true);
  let lo = Infinity, hi = -Infinity;
  const at = new THREE.Vector3();
  gltf.scene.traverse((o) => { if (o.isBone) { o.getWorldPosition(at); lo = Math.min(lo, at.y); hi = Math.max(hi, at.y); } });
  models[kind] = {
    kind, def, scene: gltf.scene, scale: def.height / ((hi - lo) || 1), lift: -lo,
    clips: Object.fromEntries(Object.entries(def.clips).map(([role, name]) => [role, gltf.animations.find((c) => c.name === name)]).filter(([, c]) => c)),
  };
}
resize();
await refresh();
flyTo('overview', true);
setInterval(refresh, REFRESH_MS);
setInterval(() => status && plan(Date.now()), 2000);

const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.5); // slow devices keep real time; a long pause does not teleport
  animate(dt, clock.elapsedTime);
  if (flight) {
    flight.t = Math.min(1, flight.t + dt / 0.9);
    const k = flight.t * flight.t * (3 - 2 * flight.t);
    camera.position.lerpVectors(flight.fromPos, flight.pos, k);
    controls.target.lerpVectors(flight.fromTarget, flight.target, k);
    if (flight.t === 1) flight = null;
  }
  controls.update();
  renderer.render(scene, camera);
  labels.render(scene, camera);
}
setMode(orgMode);
