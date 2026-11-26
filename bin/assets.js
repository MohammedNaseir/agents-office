'use strict';
// The figure model of the 3D office (Xbot, from the three.js examples) is not kept in this
// repository: it is fetched once, at setup, from the three.js release it belongs to, and checked
// against a known hash. OFFICE_MODEL_SRC may name a local file or another URL instead.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = path.join(__dirname, '..', 'web', 'public', 'models', 'Xbot.glb');
const SHA256 = '002f8d269de68e5dce3d25195caf390d1aa359bbfaae3fcf4c8dc78ec36c3ba5';
const SOURCE = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r170/examples/models/gltf/Xbot.glb';
const hashOf = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');
const present = () => fs.existsSync(FILE) && hashOf(fs.readFileSync(FILE)) === SHA256;

// Returns '' when the model is in place, else a short reason.
async function ensureModel() {
  if (present()) return '';
  const src = process.env.OFFICE_MODEL_SRC || SOURCE;
  let data;
  try {
    if (/^https?:\/\//.test(src)) {
      const res = await fetch(src, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) return `تعذّر تنزيل مجسّم الشخصيات (HTTP ${res.status})`;
      data = Buffer.from(await res.arrayBuffer());
    } else data = fs.readFileSync(src);
  } catch (err) { return `تعذّر تنزيل مجسّم الشخصيات (${err.message})`; }
  if (hashOf(data) !== SHA256) return 'ملف مجسّم الشخصيات الذي نزل لا يطابق المتوقع، فلم يُحفظ';
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, data);
  return '';
}

module.exports = { ensureModel, present, FILE, SOURCE };
