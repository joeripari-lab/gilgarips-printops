// =====================================================================================
// Gilgarips PrintOps — Render Studio
// Batch-renders STL / 3MF / OBJ files (or ZIPs of them) into Etsy-ready images:
//   • "45° render": clean studio shot on a light backdrop (3/4 view, soft shadow)
//   • "Hero image": branded cover with title, DIGITAL DOWNLOAD badge, file info, studio name
// Rendering happens in this window with three.js (WebGL), so no extra Python packages.
// =====================================================================================

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';
const SETTINGS_KEY = 'printops.renderStudio.v1';
const MODEL_EXT_RE = /\.(stl|3mf|obj)$/i;

const SIZE_PRESETS = {
    '3000x2250': { w: 3000, h: 2250, label: '3000 × 2250 (4:3, Etsy recommended)' },
    '2000x2000': { w: 2000, h: 2000, label: '2000 × 2000 (1:1 square)' },
    '2000x1500': { w: 2000, h: 1500, label: '2000 × 1500 (4:3, smaller files)' },
};

const COLOR_PRESETS = [
    { name: 'Studio Gray', hex: '#9aa4b1' },
    { name: 'Print White', hex: '#e9e7e2' },
    { name: 'Clay', hex: '#c58b68' },
    { name: 'Charcoal', hex: '#454b55' },
    { name: 'Bone', hex: '#d8ccb0' },
    { name: 'Emerald', hex: '#2fae7d' },
];

const DEFAULT_SETTINGS = {
    size: '3000x2250',
    azimuth: 45,
    elevation: 30,
    color: '#9aa4b1',
    upAxis: 'z',
    makeRender: true,
    makeHero: true,
    digitalBadge: 'DIGITAL DOWNLOAD',
    physicalBadge: 'HANDMADE 3D PRINT',
    studioName: '',
    watermark: false,
    combineLoose: false,
};

let THREE = null;
let renderer = null;
let logoImage = null;
let jobSeq = 0;

const state = {
    jobs: [],
    running: false,
    settings: loadSettings(),
};

// ------------------------------------------------------------------ settings

function loadSettings() {
    try {
        return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')) };
    } catch (e) {
        return { ...DEFAULT_SETTINGS };
    }
}

function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (e) { }
}

function studioName() {
    const fromSettings = (state.settings.studioName || '').trim();
    if (fromSettings) return fromSettings;
    try {
        // appSettings is a global `let` in index.html's classic script.
        // eslint-disable-next-line no-undef
        return (appSettings && appSettings.slip_config && appSettings.slip_config.studio_name) || 'Gilgarips 3D Studio';
    } catch (e) {
        return 'Gilgarips 3D Studio';
    }
}

// ------------------------------------------------------------------ categories & hero themes

const CATEGORIES = ['TTRPG', 'Gothic', 'Misc'];
// Fallbacks mirror backend DEFAULT_HERO_THEMES; the live values come from settings.json (appSettings.hero_themes).
const FALLBACK_THEMES = {
    TTRPG: { bg_top: '#0b1220', bg_bottom: '#1e293b', accent: '#10b981' },
    Gothic: { bg_top: '#0a0e2a', bg_bottom: '#191970', accent: '#5c6bc0' },
    Misc: { bg_top: '#1c1917', bg_bottom: '#292524', accent: '#d97706' },
};
const THEME_FIELDS = [['bg_top', 'Background top'], ['bg_bottom', 'Background bottom'], ['accent', 'Accent']];

function appSettingsSafe() {
    // eslint-disable-next-line no-undef
    try { return (typeof appSettings !== 'undefined' && appSettings) || {}; } catch (e) { return {}; }
}

function heroTheme(category) {
    const key = CATEGORIES.includes(category) ? category : 'Misc';
    const saved = (appSettingsSafe().hero_themes || {})[key] || {};
    return { ...FALLBACK_THEMES[key], ...saved };
}

function guessCat(name) {
    // eslint-disable-next-line no-undef
    try { if (typeof guessCategory === 'function') return guessCategory(name); } catch (e) { }
    return 'Misc';
}

// Etsy titles are long — use the first phrase ("Gothic Dripping Picture Frame – Ornate…" → "Gothic Dripping Picture Frame").
function shortTitle(name) {
    const first = String(name || '').split(/\s+[–—|]\s+|\s+-\s+|:\s+|,\s+/)[0].trim();
    return first.replace(/^3D Printed\s+/i, '').trim() || String(name || 'Model');
}

// ------------------------------------------------------------------ helpers

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function prettyTitle(filename) {
    const base = String(filename || 'Model').split(/[\\/]/).pop().replace(/\.(stl|3mf|obj|zip)$/i, '');
    const words = base.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!words) return 'Model';
    return words.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

function slugify(s) {
    return String(s || 'model').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'model';
}

function extOf(name) {
    const m = String(name || '').match(/\.([a-z0-9]+)$/i);
    return m ? m[1].toLowerCase() : '';
}

async function loadThree() {
    if (!THREE) THREE = await import(THREE_URL);
    return THREE;
}

function loadLogo() {
    if (logoImage) return Promise.resolve(logoImage);
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => { logoImage = img; resolve(img); };
        img.onerror = () => resolve(null);
        img.src = '/assets/logo.png';
    });
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

// ------------------------------------------------------------------ parsers (return Float32Array of triangle soup)

function parseSTL(buffer) {
    const bytes = buffer.byteLength;
    const dv = new DataView(buffer);
    const triCount = bytes >= 84 ? dv.getUint32(80, true) : 0;
    const exactBinary = bytes >= 84 && 84 + triCount * 50 === bytes;

    let looksAscii = false;
    if (!exactBinary) {
        const head = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(bytes, 1024)));
        looksAscii = /^\s*solid/i.test(head) && /facet/i.test(head);
    }

    if (exactBinary || (!looksAscii && triCount > 0 && 84 + triCount * 50 <= bytes)) {
        const pos = new Float32Array(triCount * 9);
        let o = 84;
        for (let i = 0; i < triCount; i++) {
            o += 12; // skip normal
            const base = i * 9;
            for (let j = 0; j < 9; j++) {
                pos[base + j] = dv.getFloat32(o, true);
                o += 4;
            }
            o += 2; // attribute byte count
        }
        return pos;
    }

    const text = new TextDecoder().decode(buffer);
    const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
    const out = [];
    let m;
    while ((m = re.exec(text))) out.push(+m[1], +m[2], +m[3]);
    out.length -= out.length % 9;
    if (out.length < 9) throw new Error('Unrecognized or empty STL file');
    return new Float32Array(out);
}

function parseOBJ(buffer) {
    const text = new TextDecoder().decode(buffer);
    const verts = [];
    const out = [];
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
        if (line.startsWith('v ')) {
            const p = line.trim().split(/\s+/);
            verts.push(+p[1], +p[2], +p[3]);
        } else if (line.startsWith('f ')) {
            const idx = line.trim().split(/\s+/).slice(1).map((tok) => {
                let i = parseInt(tok.split('/')[0], 10);
                if (i < 0) i = verts.length / 3 + i; else i -= 1;
                return i;
            });
            for (let k = 1; k + 1 < idx.length; k++) {
                for (const vi of [idx[0], idx[k], idx[k + 1]]) {
                    out.push(verts[vi * 3], verts[vi * 3 + 1], verts[vi * 3 + 2]);
                }
            }
        }
    }
    if (out.length < 9) throw new Error('OBJ file has no faces');
    return new Float32Array(out);
}

// 3MF: 4x3 row-vector matrices "m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32"
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function parseTransform(str) {
    if (!str) return IDENTITY.slice();
    const n = str.trim().split(/\s+/).map(Number);
    return n.length === 12 && n.every(Number.isFinite) ? n : IDENTITY.slice();
}

// Returns C such that apply(C, p) === apply(B, apply(A, p))
function mulTransform(A, B) {
    const C = new Array(12);
    for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 3; c++) {
            let v = 0;
            for (let k = 0; k < 3; k++) v += A[r * 3 + k] * B[k * 3 + c];
            if (r === 3) v += B[9 + c];
            C[r * 3 + c] = v;
        }
    }
    return C;
}

function localAttr(el, local) {
    if (!el || !el.attributes) return null;
    for (const a of el.attributes) {
        if (a.localName === local) return a.value;
    }
    return null;
}

function childrenByLocal(el, local) {
    return Array.from(el.children).filter((c) => c.localName === local);
}

async function parse3MF(buffer) {
    // eslint-disable-next-line no-undef
    const zip = await JSZip.loadAsync(buffer);
    const allPaths = Object.keys(zip.files);
    const findFile = (p) => {
        const key = String(p || '').replace(/^\/+/, '');
        return zip.file(key) || zip.file(allPaths.find((k) => k.toLowerCase() === key.toLowerCase()) || '\0');
    };

    let mainPath = null;
    const rels = zip.file('_rels/.rels');
    if (rels) {
        const t = await rels.async('string');
        const m = t.match(/Target="([^"]+\.model)"/i);
        if (m) mainPath = m[1].replace(/^\/+/, '');
    }
    if (!mainPath || !findFile(mainPath)) {
        mainPath = allPaths.find((p) => /3dmodel\.model$/i.test(p)) || allPaths.find((p) => /\.model$/i.test(p));
    }
    if (!mainPath) throw new Error('No 3D model found inside 3MF');

    const docs = new Map();
    async function loadDoc(path) {
        const key = String(path).replace(/^\/+/, '').toLowerCase();
        if (docs.has(key)) return docs.get(key);
        const f = findFile(path);
        if (!f) { docs.set(key, null); return null; }
        const xml = new DOMParser().parseFromString(await f.async('string'), 'application/xml');
        const doc = { objects: new Map(), build: [] };
        for (const obj of xml.getElementsByTagNameNS('*', 'object')) {
            const entry = { mesh: null, components: [] };
            const meshEl = childrenByLocal(obj, 'mesh')[0];
            if (meshEl) {
                const vEl = childrenByLocal(meshEl, 'vertices')[0];
                const tEl = childrenByLocal(meshEl, 'triangles')[0];
                if (vEl && tEl) {
                    const vs = vEl.getElementsByTagNameNS('*', 'vertex');
                    const V = new Float32Array(vs.length * 3);
                    for (let i = 0; i < vs.length; i++) {
                        V[i * 3] = +vs[i].getAttribute('x');
                        V[i * 3 + 1] = +vs[i].getAttribute('y');
                        V[i * 3 + 2] = +vs[i].getAttribute('z');
                    }
                    const ts = tEl.getElementsByTagNameNS('*', 'triangle');
                    const I = new Uint32Array(ts.length * 3);
                    for (let i = 0; i < ts.length; i++) {
                        I[i * 3] = +ts[i].getAttribute('v1');
                        I[i * 3 + 1] = +ts[i].getAttribute('v2');
                        I[i * 3 + 2] = +ts[i].getAttribute('v3');
                    }
                    entry.mesh = { V, I };
                }
            }
            const compsEl = childrenByLocal(obj, 'components')[0];
            if (compsEl) {
                for (const c of childrenByLocal(compsEl, 'component')) {
                    entry.components.push({
                        objectid: c.getAttribute('objectid'),
                        path: localAttr(c, 'path'),
                        transform: parseTransform(c.getAttribute('transform')),
                    });
                }
            }
            doc.objects.set(obj.getAttribute('id'), entry);
        }
        for (const item of xml.getElementsByTagNameNS('*', 'item')) {
            doc.build.push({
                objectid: item.getAttribute('objectid'),
                path: localAttr(item, 'path'),
                transform: parseTransform(item.getAttribute('transform')),
            });
        }
        docs.set(key, doc);
        return doc;
    }

    const chunks = [];
    async function emit(doc, objectid, M, depth) {
        if (!doc || depth > 10) return;
        const obj = doc.objects.get(objectid);
        if (!obj) return;
        if (obj.mesh) {
            const { V, I } = obj.mesh;
            const out = new Float32Array(I.length * 3);
            for (let i = 0; i < I.length; i++) {
                const vi = I[i] * 3;
                const x = V[vi], y = V[vi + 1], z = V[vi + 2];
                out[i * 3] = x * M[0] + y * M[3] + z * M[6] + M[9];
                out[i * 3 + 1] = x * M[1] + y * M[4] + z * M[7] + M[10];
                out[i * 3 + 2] = x * M[2] + y * M[5] + z * M[8] + M[11];
            }
            chunks.push(out);
        }
        for (const c of obj.components) {
            const cdoc = c.path ? await loadDoc(c.path) : doc;
            await emit(cdoc, c.objectid, mulTransform(c.transform, M), depth + 1);
        }
    }

    const main = await loadDoc(mainPath);
    if (main.build.length) {
        for (const item of main.build) {
            const idoc = item.path ? await loadDoc(item.path) : main;
            await emit(idoc, item.objectid, item.transform, 0);
        }
    } else {
        for (const id of main.objects.keys()) await emit(main, id, IDENTITY, 0);
    }

    const total = chunks.reduce((n, c) => n + c.length, 0);
    if (total < 9) throw new Error('3MF contains no mesh geometry');
    const pos = new Float32Array(total);
    let off = 0;
    for (const c of chunks) { pos.set(c, off); off += c.length; }
    return pos;
}

async function parseModel(name, buffer) {
    const ext = extOf(name);
    if (ext === 'stl') return parseSTL(buffer);
    if (ext === '3mf') return parse3MF(buffer);
    if (ext === 'obj') return parseOBJ(buffer);
    throw new Error(`Unsupported file type: .${ext}`);
}

// ------------------------------------------------------------------ job sources

async function expandZip(file, depth = 0) {
    // eslint-disable-next-line no-undef
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const parts = [];
    for (const [path, entry] of Object.entries(zip.files)) {
        if (entry.dir || /(^|\/)__MACOSX\//.test(path) || /(^|\/)\._/.test(path)) continue;
        if (MODEL_EXT_RE.test(path)) {
            parts.push({ name: path.split('/').pop(), load: () => entry.async('arraybuffer') });
        } else if (/\.zip$/i.test(path) && depth < 2) {
            const blob = await entry.async('blob');
            const nested = await expandZip(new File([blob], path.split('/').pop()), depth + 1);
            parts.push(...nested);
        }
    }
    return parts;
}

function newJob(title, parts, origin, extra = {}) {
    const job = {
        id: ++jobSeq,
        kind: 'model', // 'model' (3D files) | 'photo' (existing image → hero only)
        title: prettyTitle(title),
        parts,
        origin, // { kind: 'dropped' } | { kind: 'unprinted', creator, model_name } | { kind: 'product', slug }
        category: guessCat(title),
        productType: origin.kind === 'product' ? 'physical' : 'digital',
        subtitle: '', // blank = automatic
        material: '',
        fileInfo: '',
        image: null, // photo jobs: { url } or { file }
        photoFit: 'contain',
        status: 'queued',
        error: '',
        renderBlob: null,
        heroBlob: null,
        renderUrl: '',
        heroUrl: '',
        saved: '',
    };
    return Object.assign(job, extra);
}

function newPhotoJob(title, image, origin, extra = {}) {
    return newJob(title, [], origin, { kind: 'photo', image, productType: 'physical', ...extra });
}

const isRenderable = (job) => job.kind === 'photo' ? !!job.image : job.parts.length > 0;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i;

async function addDroppedFiles(fileList) {
    const files = Array.from(fileList || []);
    const loose = [];
    for (const f of files) {
        if (/\.zip$/i.test(f.name)) {
            try {
                const parts = await expandZip(f);
                if (parts.length) state.jobs.push(newJob(f.name, parts, { kind: 'dropped' }));
            } catch (e) {
                const job = newJob(f.name, [], { kind: 'dropped' });
                job.status = 'error';
                job.error = 'Could not open ZIP: ' + e.message;
                state.jobs.push(job);
            }
        } else if (MODEL_EXT_RE.test(f.name)) {
            loose.push(f);
        } else if (IMAGE_EXT_RE.test(f.name) || /^image\//.test(f.type)) {
            state.jobs.push(newPhotoJob(prettyTitle(f.name.replace(IMAGE_EXT_RE, '')), { file: f }, { kind: 'dropped' }));
        }
    }
    if (loose.length) {
        const toPart = (f) => ({ name: f.name, load: () => f.arrayBuffer() });
        if (state.settings.combineLoose && loose.length > 1) {
            state.jobs.push(newJob(loose[0].name, loose.map(toPart), { kind: 'dropped' }));
        } else {
            for (const f of loose) state.jobs.push(newJob(f.name, [toPart(f)], { kind: 'dropped' }));
        }
    }
    renderJobList();
}

function remotePart(params, relPath) {
    const qs = new URLSearchParams({ ...params, path: relPath });
    return {
        name: relPath.split('/').pop(),
        load: async () => {
            const res = await fetch(`/api/models/file?${qs.toString()}`);
            if (!res.ok) throw new Error(`Could not read ${relPath} (${res.status})`);
            return res.arrayBuffer();
        },
    };
}

// ------------------------------------------------------------------ rendering

function ensureRenderer(w, h) {
    if (!renderer) {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        renderer.setPixelRatio(1);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.05;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.setClearColor(0x000000, 0);
    }
    renderer.setSize(w, h, false);
    return renderer;
}

// Smooth shading across gentle curves while keeping sharp edges crisp (crease-angle normals).
// Faces sharing a vertex are averaged only when their normals are within `creaseDeg` of each other.
function creasedNormals(pos, creaseDeg = 35) {
    const faceCount = pos.length / 9;
    const fn = new Float32Array(faceCount * 3);
    for (let f = 0; f < faceCount; f++) {
        const o = f * 9;
        const ax = pos[o + 3] - pos[o], ay = pos[o + 4] - pos[o + 1], az = pos[o + 5] - pos[o + 2];
        const bx = pos[o + 6] - pos[o], by = pos[o + 7] - pos[o + 1], bz = pos[o + 8] - pos[o + 2];
        fn[f * 3] = ay * bz - az * by;
        fn[f * 3 + 1] = az * bx - ax * bz;
        fn[f * 3 + 2] = ax * by - ay * bx; // area-weighted (not normalized)
    }
    const unit = new Float32Array(faceCount * 3);
    for (let f = 0; f < faceCount; f++) {
        const x = fn[f * 3], y = fn[f * 3 + 1], z = fn[f * 3 + 2];
        const len = Math.hypot(x, y, z) || 1;
        unit[f * 3] = x / len; unit[f * 3 + 1] = y / len; unit[f * 3 + 2] = z / len;
    }
    const q = 1e4;
    const keyOf = (i) => `${Math.round(pos[i] * q)},${Math.round(pos[i + 1] * q)},${Math.round(pos[i + 2] * q)}`;
    const shared = new Map();
    for (let c = 0; c < faceCount * 3; c++) {
        const k = keyOf(c * 3);
        const list = shared.get(k);
        if (list) list.push(c / 3 | 0); else shared.set(k, [c / 3 | 0]);
    }
    const cosLimit = Math.cos(THREE.MathUtils.degToRad(creaseDeg));
    const normals = new Float32Array(pos.length);
    for (let c = 0; c < faceCount * 3; c++) {
        const f = c / 3 | 0;
        const ux = unit[f * 3], uy = unit[f * 3 + 1], uz = unit[f * 3 + 2];
        let sx = 0, sy = 0, sz = 0;
        for (const g of shared.get(keyOf(c * 3))) {
            if (ux * unit[g * 3] + uy * unit[g * 3 + 1] + uz * unit[g * 3 + 2] >= cosLimit) {
                sx += fn[g * 3]; sy += fn[g * 3 + 1]; sz += fn[g * 3 + 2];
            }
        }
        const len = Math.hypot(sx, sy, sz);
        if (len > 0) { normals[c * 3] = sx / len; normals[c * 3 + 1] = sy / len; normals[c * 3 + 2] = sz / len; }
        else { normals[c * 3] = ux; normals[c * 3 + 1] = uy; normals[c * 3 + 2] = uz; }
    }
    return normals;
}

const SMOOTH_SHADING_MAX_TRIANGLES = 3_000_000;

function buildPartGeometry(positions, upAxis) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    if (upAxis === 'z') g.rotateX(-Math.PI / 2); // printer Z-up → three.js Y-up (front of the plate faces the camera)
    g.computeBoundingBox();
    const b = g.boundingBox;
    g.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    const arr = g.attributes.position.array;
    if (arr.length / 9 <= SMOOTH_SHADING_MAX_TRIANGLES) {
        g.setAttribute('normal', new THREE.BufferAttribute(creasedNormals(arr), 3));
    } else {
        g.computeVertexNormals(); // very large meshes: flat facets are fine at that density
    }
    g.computeBoundingBox();
    return g;
}

// Lays multiple parts out on the ground in rows so they don't overlap.
function arrangeParts(geoms) {
    if (geoms.length === 1) return [{ x: 0, z: 0 }];
    const dims = geoms.map((g) => {
        const s = new THREE.Vector3();
        g.boundingBox.getSize(s);
        return { w: s.x, d: s.z, h: s.y };
    });
    const maxDim = Math.max(...dims.map((d) => Math.max(d.w, d.d)));
    const gap = maxDim * 0.22;
    const area = dims.reduce((a, d) => a + (d.w + gap) * (d.d + gap), 0);
    const rowWidth = Math.max(Math.sqrt(area) * 1.35, Math.max(...dims.map((d) => d.w)));

    // Rows fill from the front toward the back, so place short parts first (front row)
    // and tall parts last — tall parts in front would hide everything behind them.
    const order = dims.map((d, i) => i).sort((a, b) => dims[a].h - dims[b].h);
    const placed = new Array(geoms.length);
    let x = 0, z = 0, rowDepth = 0;
    for (const i of order) {
        const d = dims[i];
        if (x > 0 && x + d.w > rowWidth) {
            x = 0;
            z -= rowDepth + gap;
            rowDepth = 0;
        }
        placed[i] = { x: x + d.w / 2, z: z - d.d / 2 };
        x += d.w + gap;
        rowDepth = Math.max(rowDepth, d.d);
    }
    // center the whole layout
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    placed.forEach((p, i) => {
        minX = Math.min(minX, p.x - dims[i].w / 2); maxX = Math.max(maxX, p.x + dims[i].w / 2);
        minZ = Math.min(minZ, p.z - dims[i].d / 2); maxZ = Math.max(maxZ, p.z + dims[i].d / 2);
    });
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    return placed.map((p) => ({ x: p.x - cx, z: p.z - cz }));
}

function samplePoints(meshes, maxPoints = 40000) {
    const pts = [];
    const total = meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0);
    const stride = Math.max(1, Math.floor(total / maxPoints));
    const v = new THREE.Vector3();
    for (const m of meshes) {
        const pos = m.geometry.attributes.position;
        m.updateMatrixWorld();
        for (let i = 0; i < pos.count; i += stride) {
            v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
            pts.push(v.clone());
        }
    }
    return pts;
}

// Points the camera from (azimuth, elevation) and fits the projected model to `fill` of the frame.
function fitCamera(camera, points, center, radius, azDeg, elDeg, fill) {
    const az = THREE.MathUtils.degToRad(azDeg);
    const el = THREE.MathUtils.degToRad(Math.min(89, Math.max(-10, elDeg)));
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
    const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
    const target = center.clone();
    let dist = radius / Math.sin(halfFov);
    const v = new THREE.Vector3();
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();

    for (let iter = 0; iter < 8; iter++) {
        camera.position.copy(target).addScaledVector(dir, dist);
        camera.near = Math.max(dist - radius * 3, dist / 1000);
        camera.far = dist + radius * 6;
        camera.lookAt(target);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();

        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const p of points) {
            v.copy(p).project(camera);
            if (v.x < minX) minX = v.x; if (v.x > maxX) maxX = v.x;
            if (v.y < minY) minY = v.y; if (v.y > maxY) maxY = v.y;
        }
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        const ext = Math.max((maxX - minX) / 2, (maxY - minY) / 2);
        const halfH = dist * Math.tan(halfFov);
        const halfW = halfH * camera.aspect;
        right.setFromMatrixColumn(camera.matrixWorld, 0);
        up.setFromMatrixColumn(camera.matrixWorld, 1);
        target.addScaledVector(right, cx * halfW).addScaledVector(up, cy * halfH);
        if (ext > 0) dist *= ext / fill;
    }
    camera.position.copy(target).addScaledVector(dir, dist);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
}

// Renders the job's model to a transparent canvas (model + soft contact shadow).
async function renderModelLayer(job, W, H) {
    const s = state.settings;
    const geoms = [];
    for (const part of job.parts) {
        const buf = await part.load();
        const positions = await parseModel(part.name, buf);
        geoms.push(buildPartGeometry(positions, s.upAxis));
        await nextFrame();
    }
    if (!geoms.length) throw new Error('No STL / 3MF / OBJ files found');

    const scene = new THREE.Scene();
    const material = new THREE.MeshStandardMaterial({ color: new THREE.Color(s.color), roughness: 0.55, metalness: 0.0 });
    const meshes = [];
    const layout = arrangeParts(geoms);
    geoms.forEach((g, i) => {
        const m = new THREE.Mesh(g, material);
        m.position.set(layout[i].x, 0, layout[i].z);
        m.castShadow = true;
        m.receiveShadow = true;
        scene.add(m);
        meshes.push(m);
    });

    const box = new THREE.Box3();
    meshes.forEach((m) => box.expandByObject(m));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const R = sphere.radius || 1;
    const C = sphere.center;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x8e959e, 1.25));
    // Key light from the front-left: the camera sits front-right, so the shadow falls
    // off to the side where it is visible and grounds the model.
    const key = new THREE.DirectionalLight(0xffffff, 2.7);
    key.position.set(C.x - R * 1.3, C.y + R * 3.6, C.z + R * 1.0);
    key.target.position.copy(C);
    key.castShadow = true;
    key.shadow.mapSize.set(4096, 4096);
    const sc = key.shadow.camera;
    sc.left = -R * 4; sc.right = R * 4; sc.top = R * 4; sc.bottom = -R * 4;
    sc.near = R * 0.05; sc.far = R * 12;
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = R * 0.003;
    key.shadow.radius = 6;
    scene.add(key, key.target);

    const fill = new THREE.DirectionalLight(0xe4ecff, 0.65);
    fill.position.set(C.x + R * 2.6, C.y + R * 1.0, C.z + R * 1.6);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 1.3);
    rim.position.set(C.x + R * 0.8, C.y + R * 2.0, C.z - R * 2.8);
    scene.add(rim);

    const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(R * 30, R * 30).rotateX(-Math.PI / 2),
        new THREE.ShadowMaterial({ opacity: 0.2 }),
    );
    ground.position.y = box.min.y;
    ground.receiveShadow = true;
    scene.add(ground);

    const camera = new THREE.PerspectiveCamera(24, W / H, 0.1, 1000);
    fitCamera(camera, samplePoints(meshes), C, R, s.azimuth, s.elevation, 0.9);

    const r = ensureRenderer(W, H);
    r.render(scene, camera);

    const layer = document.createElement('canvas');
    layer.width = W;
    layer.height = H;
    layer.getContext('2d').drawImage(r.domElement, 0, 0);

    geoms.forEach((g) => g.dispose());
    material.dispose();
    ground.geometry.dispose();
    ground.material.dispose();
    key.shadow.map?.dispose();
    return layer;
}

// Bounding box of visible pixels (model + shadow), measured on a downscaled copy for speed.
function alphaBounds(canvas) {
    const scale = Math.min(1, 700 / Math.max(canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * scale));
    const h = Math.max(1, Math.round(canvas.height * scale));
    const small = document.createElement('canvas');
    small.width = w;
    small.height = h;
    const ctx = small.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (data[(y * w + x) * 4 + 3] > 10) {
                if (x < minX) minX = x; if (x > maxX) maxX = x;
                if (y < minY) minY = y; if (y > maxY) maxY = y;
            }
        }
    }
    if (maxX < 0) return { x: 0, y: 0, w: canvas.width, h: canvas.height };
    const pad = 2;
    const x0 = Math.max(0, (minX - pad) / scale), y0 = Math.max(0, (minY - pad) / scale);
    const x1 = Math.min(canvas.width, (maxX + 1 + pad) / scale), y1 = Math.min(canvas.height, (maxY + 1 + pad) / scale);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function drawFitted(ctx, src, crop, box) {
    const scale = Math.min(box.w / crop.w, box.h / crop.h);
    const dw = crop.w * scale, dh = crop.h * scale;
    const dx = box.x + (box.w - dw) / 2;
    const dy = box.y + (box.h - dh) / 2;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, crop.x, crop.y, crop.w, crop.h, dx, dy, dw, dh);
}

const FONT = '"Segoe UI", Inter, system-ui, -apple-system, sans-serif';

function composeRender(layer, crop, W, H) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(W / 2, H * 0.42, 0, W / 2, H * 0.42, Math.hypot(W, H) * 0.6);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.55, '#f3f5f7');
    g.addColorStop(1, '#dfe4ea');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // ≥8% margin keeps the model inside Etsy's 5:4 thumbnail crop
    const mx = W * 0.09, my = H * 0.09;
    drawFitted(ctx, layer, crop, { x: mx, y: my, w: W - mx * 2, h: H - my * 2 });

    if (state.settings.watermark) {
        const size = Math.round(H * 0.026);
        ctx.font = `600 ${size}px ${FONT}`;
        ctx.fillStyle = 'rgba(30, 41, 59, 0.45)';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(studioName(), W - W * 0.04, H - H * 0.035);
    }
    return c;
}

function wrapLines(ctx, text, maxWidth) {
    const words = String(text).split(/ +/).filter(Boolean); // non-breaking spaces keep phrases together
    const lines = [];
    let line = '';
    for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width <= maxWidth || !line) {
            line = test;
        } else {
            lines.push(line);
            line = w;
        }
    }
    if (line) lines.push(line);
    return lines;
}

function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

function hexToRgba(hex, a) {
    const h = String(hex || '#10b981').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function autoFilesLine(job) {
    const exts = [...new Set(job.parts.map((p) => extOf(p.name).toUpperCase()).filter(Boolean))];
    const plural = job.parts.length > 1 || exts.length > 1;
    let line = `${exts.join(' + ') || 'STL'} FILE${plural ? 'S' : ''}`;
    const NBSP = String.fromCharCode(160); // keeps "4 PARTS" from wrapping apart
    if (job.parts.length > 1) line += ` •${NBSP}${job.parts.length}${NBSP}PARTS`;
    return line;
}

function autoSubtitle(job) {
    if (job.productType === 'digital') {
        if (job.parts.length) return autoFilesLine(job);
        return job.fileInfo || 'STL FILES';
    }
    return job.material || '';
}

function badgeText(job) {
    const s = state.settings;
    return (job.productType === 'digital' ? s.digitalBadge : s.physicalBadge) || '';
}

// Real photos keep their own background, so they sit in a rounded card with a soft shadow.
function drawPhotoCard(ctx, img, box, fit, accent, unit) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const inset = unit * 0.015;
    const area = { x: box.x + inset, y: box.y + inset, w: box.w - inset * 2, h: box.h - inset * 2 };
    let cw, ch;
    if (fit === 'cover') { cw = area.w; ch = area.h; } else {
        const sc = Math.min(area.w / iw, area.h / ih);
        cw = iw * sc; ch = ih * sc;
    }
    const cx = area.x + (area.w - cw) / 2, cy = area.y + (area.h - ch) / 2;
    const r = unit * 0.028;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = unit * 0.07;
    ctx.shadowOffsetY = unit * 0.025;
    roundRect(ctx, cx, cy, cw, ch, r);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundRect(ctx, cx, cy, cw, ch, r);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (fit === 'cover') {
        const sc = Math.max(cw / iw, ch / ih);
        const sw = cw / sc, sh = ch / sc;
        ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, cx, cy, cw, ch);
    } else {
        ctx.drawImage(img, cx, cy, cw, ch);
    }
    ctx.restore();

    ctx.save();
    roundRect(ctx, cx, cy, cw, ch, r);
    ctx.lineWidth = Math.max(2, unit * 0.005);
    ctx.strokeStyle = hexToRgba(accent, 0.9);
    ctx.stroke();
    ctx.restore();
}

// drawSubject(ctx, box, accent, unit) paints the model render or the photo card into the right-hand area.
function composeHero(drawSubject, W, H, job, logo) {
    const theme = heroTheme(job.category);
    const accent = theme.accent;
    const dark = true;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, theme.bg_top);
    bg.addColorStop(1, theme.bg_bottom);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const landscape = W / H > 1.15;
    const textBox = landscape
        ? { x: W * 0.07, y: H * 0.1, w: W * 0.36, h: H * 0.8 }
        : { x: W * 0.08, y: H * 0.07, w: W * 0.84, h: H * 0.3 };
    const modelBox = landscape
        ? { x: W * 0.43, y: H * 0.08, w: W * 0.52, h: H * 0.84 }
        : { x: W * 0.1, y: H * 0.36, w: W * 0.8, h: H * 0.58 };

    // accent glow behind the model
    const gx = modelBox.x + modelBox.w / 2, gy = modelBox.y + modelBox.h / 2;
    const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(modelBox.w, modelBox.h) * 0.62);
    glow.addColorStop(0, hexToRgba(accent, dark ? 0.32 : 0.22));
    glow.addColorStop(1, hexToRgba(accent, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    drawSubject(ctx, modelBox, accent, Math.min(W, H));

    const textColor = dark ? '#f8fafc' : '#0f172a';
    const mutedColor = dark ? 'rgba(226, 232, 240, 0.72)' : 'rgba(51, 65, 85, 0.85)';
    const unit = Math.min(W, H);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    let y = textBox.y + (landscape ? textBox.h * 0.08 : 0);

    // badge
    const badge = badgeText(job).trim().toUpperCase();
    if (badge) {
        const bSize = Math.round(unit * 0.034);
        ctx.font = `800 ${bSize}px ${FONT}`;
        const padX = bSize * 0.8, padY = bSize * 0.5;
        const bw = Math.min(ctx.measureText(badge).width + padX * 2, textBox.w);
        const bh = bSize + padY * 2;
        ctx.fillStyle = accent;
        roundRect(ctx, textBox.x, y, bw, bh, bh / 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(badge, textBox.x + padX, y + padY + bSize * 0.02, textBox.w - padX * 2);
        y += bh + unit * 0.04;
    }

    // title (shrinks to fit 3 lines)
    const title = (job.title || 'Model').trim();
    let tSize = Math.round(unit * (landscape ? 0.092 : 0.08));
    let lines;
    const maxLines = landscape ? 4 : 2;
    for (; tSize > unit * 0.035; tSize = Math.round(tSize * 0.92)) {
        ctx.font = `800 ${tSize}px ${FONT}`;
        lines = wrapLines(ctx, title, textBox.w);
        if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= textBox.w)) break;
    }
    ctx.fillStyle = textColor;
    for (const l of lines) {
        ctx.fillText(l, textBox.x, y, textBox.w);
        y += tSize * 1.08;
    }

    // accent rule
    y += unit * 0.02;
    ctx.fillStyle = accent;
    roundRect(ctx, textBox.x, y, unit * 0.12, unit * 0.012, unit * 0.006);
    ctx.fill();
    y += unit * 0.045;

    // subtitle (files for digital, material for physical)
    const filesLine = ((job.subtitle || '').trim() || autoSubtitle(job)).toUpperCase();
    const fSize = Math.round(unit * 0.036);
    ctx.font = `700 ${fSize}px ${FONT}`;
    ctx.fillStyle = mutedColor;
    for (const l of wrapLines(ctx, filesLine, textBox.w)) {
        ctx.fillText(l, textBox.x, y, textBox.w);
        y += fSize * 1.3;
    }

    // studio signature
    const sig = studioName();
    const sSize = Math.round(unit * 0.03);
    const logoSize = Math.round(unit * 0.075);
    const sigY = landscape ? textBox.y + textBox.h - logoSize : H - H * 0.05 - logoSize;
    let sx = landscape ? textBox.x : W * 0.06;
    if (logo) {
        ctx.save();
        roundRect(ctx, sx, sigY, logoSize, logoSize, logoSize * 0.22);
        ctx.clip();
        ctx.drawImage(logo, sx, sigY, logoSize, logoSize);
        ctx.restore();
        sx += logoSize + unit * 0.02;
    }
    ctx.font = `700 ${sSize}px ${FONT}`;
    ctx.fillStyle = textColor;
    ctx.textBaseline = 'middle';
    ctx.fillText(sig, sx, sigY + logoSize / 2, landscape ? textBox.w - (sx - textBox.x) : W * 0.6);
    return c;
}

const toJpeg = (canvas) => new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode JPEG'))), 'image/jpeg', 0.92);
});

function loadJobImage(job) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const src = job.image.file ? URL.createObjectURL(job.image.file) : job.image.url;
        img.onload = () => { if (job.image.file) URL.revokeObjectURL(src); resolve(img); };
        img.onerror = () => reject(new Error('Could not load the image'));
        img.src = src;
    });
}

async function renderJob(job) {
    const preset = SIZE_PRESETS[state.settings.size] || SIZE_PRESETS['3000x2250'];
    const { w: W, h: H } = preset;

    if (job.renderUrl) URL.revokeObjectURL(job.renderUrl);
    if (job.heroUrl) URL.revokeObjectURL(job.heroUrl);
    job.renderBlob = job.heroBlob = null;
    job.renderUrl = job.heroUrl = '';

    if (job.kind === 'photo') {
        const img = await loadJobImage(job);
        const logo = await loadLogo();
        const draw = (ctx, box, accent, unit) => drawPhotoCard(ctx, img, box, job.photoFit, accent, unit);
        job.heroBlob = await toJpeg(composeHero(draw, W, H, job, logo));
        job.heroUrl = URL.createObjectURL(job.heroBlob);
        return;
    }

    const layer = await renderModelLayer(job, W, H);
    const crop = alphaBounds(layer);

    if (state.settings.makeRender) {
        job.renderBlob = await toJpeg(composeRender(layer, crop, W, H));
        job.renderUrl = URL.createObjectURL(job.renderBlob);
    }
    if (state.settings.makeHero) {
        const logo = await loadLogo();
        job.heroBlob = await toJpeg(composeHero((ctx, box) => drawFitted(ctx, layer, crop, box), W, H, job, logo));
        job.heroUrl = URL.createObjectURL(job.heroBlob);
    }
}

async function renderAll(onlyIds = null) {
    if (state.running) return;
    const s = state.settings;
    const todo = state.jobs.filter((j) => (onlyIds ? onlyIds.includes(j.id) : j.status !== 'done') && isRenderable(j));
    if (!todo.length) return;
    const hasModels = todo.some((j) => j.kind === 'model');
    if (hasModels && !s.makeRender && !s.makeHero) {
        alert('Turn on at least one output (45° render or hero image).');
        return;
    }

    state.running = true;
    updateFooter();
    try {
        if (hasModels) {
            setProgress('Loading 3D engine…');
            await loadThree();
        }
    } catch (e) {
        state.running = false;
        setProgress('');
        updateFooter();
        alert('Could not load the 3D engine (three.js). Render Studio needs an internet connection the first time.\n\n' + e.message);
        return;
    }

    let n = 0;
    for (const job of todo) {
        n += 1;
        job.status = 'rendering';
        job.error = '';
        job.saved = '';
        setProgress(`Rendering ${n} of ${todo.length}: ${job.title}`);
        renderJobList();
        await nextFrame();
        try {
            await renderJob(job);
            job.status = 'done';
        } catch (e) {
            console.error('Render failed', job.title, e);
            job.status = 'error';
            job.error = e.message || String(e);
        }
        renderJobList();
        await nextFrame();
    }
    state.running = false;
    const failed = todo.filter((j) => j.status === 'error').length;
    setProgress(`Finished ${todo.length - failed} of ${todo.length}${failed ? ` • ${failed} failed` : ''}`);
    updateFooter();
}

// ------------------------------------------------------------------ saving

function outputFiles(job) {
    const slug = slugify(job.title);
    const files = [];
    if (job.heroBlob) files.push({ name: `${slug}-${job.category.toLowerCase()}-hero.jpg`, blob: job.heroBlob, role: 'hero' });
    if (job.renderBlob) files.push({ name: `${slug}-render-45.jpg`, blob: job.renderBlob, role: 'render' });
    return { slug, files };
}

async function exportAllToFolder() {
    const done = state.jobs.filter((j) => j.status === 'done');
    if (!done.length) return;
    const fd = new FormData();
    const rel = [];
    for (const job of done) {
        const { slug, files } = outputFiles(job);
        for (const f of files) {
            fd.append('files', f.blob, f.name);
            rel.push(`${slug}/${f.name}`);
        }
    }
    fd.append('relative_paths', JSON.stringify(rel));
    setProgress('Choose a folder in the dialog…');
    try {
        const res = await fetch('/api/renders/export', { method: 'POST', body: fd });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
        const data = await res.json();
        setProgress(data.selected ? `Saved ${data.written.length} images to ${data.folder}` : 'Export cancelled');
    } catch (e) {
        setProgress('');
        alert('Could not save renders: ' + e.message);
    }
}

async function saveJobToSource(job) {
    const { files } = outputFiles(job);
    if (!files.length) return;
    const fd = new FormData();
    let url;
    if (job.origin.kind === 'unprinted') {
        files.forEach((f) => fd.append('files', f.blob, f.name));
        fd.append('creator', job.origin.creator);
        fd.append('model_name', job.origin.model_name);
        url = '/api/renders/unprinted';
    } else if (job.origin.kind === 'product') {
        // hero first so it becomes the listing's lead photo when the folder is empty
        files.forEach((f) => fd.append('files', f.blob, f.name));
        url = `/api/products/${encodeURIComponent(job.origin.slug)}/photos`;
    } else {
        return;
    }
    const res = await fetch(url, { method: 'POST', body: fd });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
    const data = await res.json();
    job.saved = job.origin.kind === 'unprinted' ? 'Saved to model’s renders/ folder' : 'Added to product photos';
    // keep the main app in sync
    try {
        // eslint-disable-next-line no-undef
        if (data.unprinted && typeof unprintedStls !== 'undefined') { unprintedStls = data.unprinted; renderUnprintedStls(); }
        // eslint-disable-next-line no-undef
        if (data.catalog && typeof catalog !== 'undefined') { catalog = data.catalog; renderCatalog(); }
    } catch (e) { /* main app globals unavailable */ }
}

async function saveAllToSources() {
    const targets = state.jobs.filter((j) => j.status === 'done' && j.origin.kind !== 'dropped' && !j.saved);
    let ok = 0;
    for (const job of targets) {
        try {
            await saveJobToSource(job);
            ok += 1;
        } catch (e) {
            job.error = 'Save failed: ' + e.message;
        }
        renderJobList();
    }
    setProgress(`Saved renders for ${ok} of ${targets.length} model${targets.length === 1 ? '' : 's'}`);
}

// ------------------------------------------------------------------ UI

function ensureModal() {
    if (document.getElementById('renderStudioModal')) return;
    const s = state.settings;
    const sizeOptions = Object.entries(SIZE_PRESETS).map(([k, v]) => `<option value="${k}" ${s.size === k ? 'selected' : ''}>${v.label}</option>`).join('');
    const swatches = COLOR_PRESETS.map((c) => `<button type="button" data-color="${c.hex}" title="${c.name}" class="rs-swatch w-6 h-6 rounded-full border-2 border-slate-700" style="background:${c.hex}"></button>`).join('');

    const html = `
    <div id="renderStudioModal" class="hidden fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div class="bg-slate-900 border border-slate-800 rounded-2xl max-w-6xl w-full shadow-2xl max-h-[94vh] flex flex-col">
        <div class="flex justify-between items-start border-b border-slate-800 p-5">
          <div>
            <h3 class="text-lg font-bold text-white flex items-center gap-2">🎨 Render Studio</h3>
            <p class="text-xs text-slate-400 mt-0.5">Batch 45° renders + hero images from STL / 3MF / OBJ / ZIP, sized for Etsy listings.</p>
          </div>
          <button id="rsClose" class="text-slate-400 hover:text-white text-xl leading-none px-2">✕</button>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 p-5 overflow-y-auto">
          <div class="lg:col-span-4 space-y-4 text-xs">
            <div class="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
              <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Camera & Output</div>
              <label class="block"><span class="text-slate-400">Image size</span>
                <select id="rsSize" class="mt-1 w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-white">${sizeOptions}</select></label>
              <div class="grid grid-cols-2 gap-2">
                <label class="block"><span class="text-slate-400">Turn (°)</span>
                  <input id="rsAz" type="number" step="5" value="${s.azimuth}" class="mt-1 w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-white font-mono"></label>
                <label class="block"><span class="text-slate-400">Height (°)</span>
                  <input id="rsEl" type="number" step="5" value="${s.elevation}" class="mt-1 w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-white font-mono"></label>
              </div>
              <label class="block"><span class="text-slate-400">Model "up" axis</span>
                <select id="rsUp" class="mt-1 w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-white">
                  <option value="z" ${s.upAxis === 'z' ? 'selected' : ''}>Z-up (slicer / print orientation)</option>
                  <option value="y" ${s.upAxis === 'y' ? 'selected' : ''}>Y-up (some OBJ exports)</option>
                </select></label>
              <div><span class="text-slate-400">Model color</span>
                <div class="flex items-center gap-2 mt-1.5 flex-wrap">${swatches}
                  <input id="rsColor" type="color" value="${s.color}" class="w-8 h-6 bg-transparent border-0 p-0 cursor-pointer" title="Custom color"></div></div>
              <div class="flex flex-col gap-1.5 pt-1">
                <label class="flex items-center gap-2"><input id="rsMakeRender" type="checkbox" ${s.makeRender ? 'checked' : ''}> <span class="text-slate-200">45° studio render (light backdrop)</span></label>
                <label class="flex items-center gap-2"><input id="rsMakeHero" type="checkbox" ${s.makeHero ? 'checked' : ''}> <span class="text-slate-200">Hero image (title + badge)</span></label>
                <label class="flex items-center gap-2"><input id="rsWatermark" type="checkbox" ${s.watermark ? 'checked' : ''}> <span class="text-slate-300">Small studio name on 45° render</span></label>
                <label class="flex items-center gap-2"><input id="rsCombine" type="checkbox" ${s.combineLoose ? 'checked' : ''}> <span class="text-slate-300">Combine dropped loose files into one model</span></label>
              </div>
            </div>

            <div class="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
              <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Hero Image</div>
              <div class="space-y-1.5">
                <div class="text-slate-400">Category colors <span class="text-slate-500">(saved to settings.json)</span></div>
                <div class="grid grid-cols-[auto_1fr_1fr_1fr] gap-x-2 gap-y-1.5 items-center">
                  <span></span><span class="text-[10px] text-slate-500">BG top</span><span class="text-[10px] text-slate-500">BG bottom</span><span class="text-[10px] text-slate-500">Accent</span>
                  ${CATEGORIES.map((cat) => `<span class="text-slate-200 font-semibold">${cat}</span>` + THEME_FIELDS.map(([f, label]) =>
                      `<input type="color" data-theme-cat="${cat}" data-theme-field="${f}" title="${cat} — ${label}" value="${heroTheme(cat)[f]}" class="w-full h-7 bg-slate-900 border border-slate-700 rounded cursor-pointer">`).join('')).join('')}
                </div>
                <div id="rsThemeSaved" class="text-[10px] text-slate-500 h-3"></div>
              </div>
              <div class="grid grid-cols-2 gap-2">
                <label class="block"><span class="text-slate-400">Digital badge</span>
                  <input id="rsDigitalBadge" type="text" value="${esc(s.digitalBadge)}" class="mt-1 w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-white"></label>
                <label class="block"><span class="text-slate-400">Physical badge</span>
                  <input id="rsPhysicalBadge" type="text" value="${esc(s.physicalBadge)}" class="mt-1 w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-white"></label>
              </div>
              <label class="block"><span class="text-slate-400">Studio name <span class="text-slate-500">(blank = slip config)</span></span>
                <input id="rsStudio" type="text" value="${esc(s.studioName)}" placeholder="${esc(studioName())}" class="mt-1 w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-white"></label>
            </div>
          </div>

          <div class="lg:col-span-8 space-y-3">
            <label id="rsDrop" class="block border-2 border-dashed border-slate-700 hover:border-emerald-500 rounded-xl p-5 text-center cursor-pointer transition bg-slate-950/50">
              <input id="rsFileInput" type="file" multiple accept=".stl,.3mf,.obj,.zip,.jpg,.jpeg,.png,.webp" class="hidden">
              <div class="text-2xl">📦</div>
              <div class="text-sm font-semibold text-slate-200 mt-1">Drop STL / 3MF / OBJ / ZIP files — or photos (JPG / PNG / WebP) for a hero</div>
              <div class="text-[11px] text-slate-500 mt-0.5">Each ZIP becomes one model (parts laid out together). Use 🎨 on library models or catalog rows to render files already on disk.</div>
            </label>
            <div class="flex items-center gap-2">
              <button id="rsPickPhoto" class="text-xs bg-fuchsia-600/20 hover:bg-fuchsia-600/40 text-fuchsia-300 px-3 py-1.5 rounded-xl border border-fuchsia-500/40 font-semibold">🖼️ Hero from an existing photo…</button>
              <span class="text-[11px] text-slate-500">Catalog product photos or library renders</span>
            </div>
            <div id="rsPicker" class="hidden bg-slate-950/80 border border-fuchsia-500/30 rounded-xl p-3 space-y-2">
              <div class="flex items-center gap-2">
                <input id="rsPickerSearch" type="text" placeholder="Filter by name…" class="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white">
                <button id="rsPickerClose" class="text-xs text-slate-400 hover:text-white px-2">Done</button>
              </div>
              <div id="rsPickerList" class="max-h-80 overflow-y-auto space-y-3 pr-1"></div>
            </div>
            <div class="flex items-center justify-between text-xs">
              <span id="rsCount" class="text-slate-400 font-mono"></span>
              <button id="rsClear" class="text-slate-400 hover:text-rose-300">Clear list</button>
            </div>
            <div id="rsJobs" class="grid grid-cols-1 md:grid-cols-2 gap-3"></div>
          </div>
        </div>

        <div class="border-t border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
          <span id="rsProgress" class="text-xs text-slate-400 font-mono"></span>
          <div class="flex flex-wrap items-center gap-2">
            <button id="rsSaveSources" class="text-xs bg-amber-600/20 hover:bg-amber-600/40 text-amber-300 px-3 py-1.5 rounded-xl border border-amber-500/40 font-semibold disabled:opacity-40" title="Save into each library model's renders/ folder or each catalog product's photos">💾 Save to Model / Product Folders</button>
            <button id="rsExport" class="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-xl border border-slate-700 font-semibold disabled:opacity-40">📁 Save All to Folder…</button>
            <button id="rsRender" class="text-xs bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-1.5 rounded-xl font-semibold disabled:opacity-40">▶ Render All</button>
          </div>
        </div>
      </div>
    </div>`;
    document.body.insertAdjacentHTML('beforeend', html);
    wireModal();
}

function wireModal() {
    const $ = (id) => document.getElementById(id);
    const s = state.settings;
    const bind = (id, key, parse = (v) => v, evt = 'change') => {
        $(id).addEventListener(evt, (e) => {
            const el = e.target;
            s[key] = el.type === 'checkbox' ? el.checked : parse(el.value);
            saveSettings();
            if (key === 'combineLoose') return;
            markStale();
        });
    };
    bind('rsSize', 'size');
    bind('rsAz', 'azimuth', (v) => Number(v) || 0);
    bind('rsEl', 'elevation', (v) => Number(v) || 0);
    bind('rsUp', 'upAxis');
    bind('rsColor', 'color', (v) => v, 'input');
    bind('rsMakeRender', 'makeRender');
    bind('rsMakeHero', 'makeHero');
    bind('rsWatermark', 'watermark');
    bind('rsCombine', 'combineLoose');
    bind('rsDigitalBadge', 'digitalBadge', (v) => v, 'input');
    bind('rsPhysicalBadge', 'physicalBadge', (v) => v, 'input');
    document.querySelectorAll('#renderStudioModal [data-theme-cat]').forEach((el) => {
        el.addEventListener('change', () => saveThemeColor(el.dataset.themeCat, el.dataset.themeField, el.value));
    });
    $('rsPickPhoto').addEventListener('click', () => {
        $('rsPicker').classList.toggle('hidden');
        renderPicker();
    });
    $('rsPickerClose').addEventListener('click', () => $('rsPicker').classList.add('hidden'));
    $('rsPickerSearch').addEventListener('input', () => renderPicker());
    $('rsPickerList').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-pick]');
        if (!btn) return;
        addPickedPhoto(JSON.parse(btn.dataset.pick));
        btn.classList.add('ring-2', 'ring-fuchsia-400');
    });
    bind('rsStudio', 'studioName', (v) => v, 'input');
    document.querySelectorAll('#renderStudioModal .rs-swatch').forEach((btn) => {
        btn.addEventListener('click', () => {
            s.color = btn.dataset.color;
            $('rsColor').value = s.color;
            saveSettings();
            markStale();
            highlightSwatch();
        });
    });
    highlightSwatch();

    $('rsClose').addEventListener('click', close);
    $('rsFileInput').addEventListener('change', async (e) => {
        await addDroppedFiles(e.target.files);
        e.target.value = '';
    });
    const drop = $('rsDrop');
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('border-emerald-500'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('border-emerald-500'));
    drop.addEventListener('drop', (e) => {
        e.preventDefault();
        drop.classList.remove('border-emerald-500');
        // copy synchronously before any await (DataTransfer is cleared after the event)
        const files = Array.from(e.dataTransfer?.files || []);
        addDroppedFiles(files);
    });
    $('rsClear').addEventListener('click', () => {
        if (state.running) return;
        state.jobs.forEach(revokeJob);
        state.jobs = [];
        setProgress('');
        renderJobList();
    });
    $('rsRender').addEventListener('click', () => renderAll());
    $('rsExport').addEventListener('click', exportAllToFolder);
    $('rsSaveSources').addEventListener('click', saveAllToSources);

    const onJobField = (e) => {
        const el = e.target;
        const id = Number(el.dataset.jobId);
        const field = el.dataset.field;
        const job = state.jobs.find((j) => j.id === id);
        if (!job || !field) return;
        job[field] = el.value;
        if (job.status === 'done') { job.status = 'stale'; updateJobBadge(job); updateFooter(); }
        if (field === 'productType' || field === 'category') {
            const sub = document.querySelector(`[data-job-id="${id}"][data-field="subtitle"]`);
            if (sub) sub.placeholder = `Auto: ${autoSubtitle(job) || '(none)'}`;
            const card = document.querySelector(`[data-card-for="${id}"]`);
            if (card) card.style.borderLeftColor = heroTheme(job.category).accent;
        }
    };
    $('rsJobs').addEventListener('input', onJobField);
    $('rsJobs').addEventListener('change', onJobField);
    $('rsJobs').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        const job = state.jobs.find((j) => j.id === id);
        if (!job) return;
        if (btn.dataset.action === 'remove' && !state.running) {
            revokeJob(job);
            state.jobs = state.jobs.filter((j) => j.id !== id);
            renderJobList();
        } else if (btn.dataset.action === 'rerender') {
            renderAll([id]);
        }
    });
}

function highlightSwatch() {
    document.querySelectorAll('#renderStudioModal .rs-swatch').forEach((b) => {
        const on = b.dataset.color.toLowerCase() === String(state.settings.color).toLowerCase();
        b.classList.toggle('ring-2', on);
        b.classList.toggle('ring-emerald-400', on);
    });
}

function markStale() {
    let changed = false;
    state.jobs.forEach((j) => { if (j.status === 'done') { j.status = 'stale'; changed = true; } });
    if (changed) renderJobList();
}

function revokeJob(job) {
    if (job.renderUrl) URL.revokeObjectURL(job.renderUrl);
    if (job.heroUrl) URL.revokeObjectURL(job.heroUrl);
}

function setProgress(text) {
    const el = document.getElementById('rsProgress');
    if (el) el.textContent = text;
}

const STATUS_BADGE = {
    queued: ['Queued', 'bg-slate-800 text-slate-300 border-slate-700'],
    rendering: ['Rendering…', 'bg-indigo-950 text-indigo-300 border-indigo-800'],
    done: ['Done', 'bg-emerald-950 text-emerald-300 border-emerald-800'],
    stale: ['Settings changed', 'bg-amber-950 text-amber-300 border-amber-800'],
    error: ['Failed', 'bg-rose-950 text-rose-300 border-rose-800'],
};

function badgeHtml(job) {
    const [label, cls] = STATUS_BADGE[job.status] || STATUS_BADGE.queued;
    return `<span data-badge-for="${job.id}" class="text-[10px] px-1.5 py-0.5 rounded border ${cls}">${label}</span>`;
}

function updateJobBadge(job) {
    const el = document.querySelector(`[data-badge-for="${job.id}"]`);
    if (el) el.outerHTML = badgeHtml(job);
}

function originLabel(job) {
    if (job.origin.kind === 'unprinted') return `📐 ${esc(job.origin.creator)} / ${esc(job.origin.model_name)}`;
    if (job.origin.kind === 'product') return `🏷️ Catalog: ${esc(job.origin.slug)}`;
    return '📦 Dropped files';
}

function renderJobList() {
    const list = document.getElementById('rsJobs');
    if (!list) return;
    const count = document.getElementById('rsCount');
    if (count) count.textContent = state.jobs.length ? `${state.jobs.length} job${state.jobs.length === 1 ? '' : 's'} queued` : '';
    if (!state.jobs.length) {
        list.innerHTML = `<div class="col-span-full py-8 text-center text-xs text-slate-500 bg-slate-950/40 rounded-xl border border-slate-800/60">No models yet — drop files above.</div>`;
        updateFooter();
        return;
    }
    list.innerHTML = state.jobs.map((job) => {
        const previews = [job.heroUrl, job.renderUrl].filter(Boolean)
            .map((u) => `<a href="${u}" target="_blank" class="block flex-1"><img src="${u}" class="w-full aspect-[4/3] object-contain rounded-lg border border-slate-700 bg-slate-950"></a>`).join('');
        const partsText = job.kind === 'photo' ? '🖼️ Photo hero'
            : (job.parts.length === 1 ? esc(job.parts[0].name) : `${job.parts.length} parts`);
        const sel = 'bg-slate-900 border border-slate-700 rounded-lg px-1.5 py-1 text-[11px] text-white';
        const opt = (v, cur, label = v) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
        return `
        <div data-card-for="${job.id}" class="bg-slate-950/80 border border-slate-800 border-l-4 rounded-xl p-3 space-y-2" style="border-left-color:${heroTheme(job.category).accent}">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] text-slate-500 truncate">${originLabel(job)}</span>
            ${badgeHtml(job)}
          </div>
          <input data-job-id="${job.id}" data-field="title" value="${esc(job.title)}" class="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-sm font-semibold text-white" title="Title shown on the hero image">
          <div class="grid ${job.kind === 'photo' ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5">
            <select data-job-id="${job.id}" data-field="category" class="${sel}" title="Category (hero colors)">${CATEGORIES.map((c) => opt(c, job.category)).join('')}</select>
            <select data-job-id="${job.id}" data-field="productType" class="${sel}" title="Badge">${opt('digital', job.productType, 'Digital')}${opt('physical', job.productType, 'Physical')}</select>
            ${job.kind === 'photo' ? `<select data-job-id="${job.id}" data-field="photoFit" class="${sel}" title="Photo framing">${opt('contain', job.photoFit, 'Whole photo')}${opt('cover', job.photoFit, 'Fill card')}</select>` : ''}
          </div>
          <input data-job-id="${job.id}" data-field="subtitle" value="${esc(job.subtitle)}" placeholder="Auto: ${esc(autoSubtitle(job) || '(none)')}" class="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-white" title="Line under the title (blank = automatic)">
          <div class="text-[10px] text-slate-500 font-mono truncate" title="${esc(job.parts.map((p) => p.name).join(', '))}">${partsText}</div>
          ${previews ? `<div class="flex gap-2">${previews}</div>` : ''}
          ${job.error ? `<div class="text-[11px] text-rose-300">${esc(job.error)}</div>` : ''}
          ${job.saved ? `<div class="text-[11px] text-emerald-300">✓ ${esc(job.saved)}</div>` : ''}
          <div class="flex justify-end gap-1.5">
            <button data-action="rerender" data-id="${job.id}" class="text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200 px-2 py-0.5 rounded border border-slate-700" ${state.running || !isRenderable(job) ? 'disabled' : ''}>↻ Render</button>
            <button data-action="remove" data-id="${job.id}" class="text-[11px] text-rose-400 hover:text-rose-300 bg-rose-950/40 px-2 py-0.5 rounded border border-rose-900/50">✕</button>
          </div>
        </div>`;
    }).join('');
    updateFooter();
}

function updateFooter() {
    const $ = (id) => document.getElementById(id);
    if (!$('rsRender')) return;
    const done = state.jobs.filter((j) => j.status === 'done');
    const pending = state.jobs.filter((j) => j.status !== 'done' && isRenderable(j));
    $('rsRender').disabled = state.running || !pending.length;
    $('rsRender').textContent = state.running ? 'Rendering…' : (pending.length ? `▶ Render ${pending.length}` : '▶ Render All');
    $('rsExport').disabled = state.running || !done.length;
    $('rsSaveSources').disabled = state.running || !done.some((j) => j.origin.kind !== 'dropped' && !j.saved);
}

function open() {
    ensureModal();
    document.getElementById('renderStudioModal').classList.remove('hidden');
    renderJobList();
    loadThree().catch(() => { }); // warm up the engine in the background
}

function close() {
    document.getElementById('renderStudioModal')?.classList.add('hidden');
}

// ------------------------------------------------------------------ category colors & photo picker

let themeSaveTimer = null;
function saveThemeColor(cat, field, value) {
    const settings = appSettingsSafe();
    settings.hero_themes = settings.hero_themes || {};
    settings.hero_themes[cat] = { ...heroTheme(cat), [field]: value };
    markStale();
    renderJobList();
    // eslint-disable-next-line no-undef
    try { renderCatalog(); } catch (e) { /* catalog chips use the accent */ }
    clearTimeout(themeSaveTimer);
    themeSaveTimer = setTimeout(async () => {
        const note = document.getElementById('rsThemeSaved');
        try {
            const res = await fetch('/api/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(settings),
            });
            if (!res.ok) throw new Error(res.statusText);
            if (note) note.textContent = '✓ Colors saved';
        } catch (e) {
            if (note) note.textContent = 'Could not save colors: ' + e.message;
        }
    }, 400);
}

function catalogList() {
    // eslint-disable-next-line no-undef
    try { return (typeof catalog !== 'undefined' && catalog) || []; } catch (e) { return []; }
}

function libraryList() {
    // eslint-disable-next-line no-undef
    try { return (typeof unprintedStls !== 'undefined' && unprintedStls) || []; } catch (e) { return []; }
}

function libraryRenderUrl(m, name) {
    return `/media/unprinted/${encodeURIComponent(m.creator)}/${encodeURIComponent(m.model_name)}/renders/${encodeURIComponent(name)}`;
}

function productJobExtras(item) {
    // eslint-disable-next-line no-undef
    const cat = (typeof itemCategory === 'function') ? itemCategory(item) : guessCat(item.name);
    return { category: cat, material: item.materialType || '', productType: 'physical' };
}

let pickerSlug = null;
function renderPicker() {
    const list = document.getElementById('rsPickerList');
    if (!list) return;
    const q = (document.getElementById('rsPickerSearch')?.value || '').trim().toLowerCase();
    const groups = [];
    for (const item of catalogList()) {
        if (!(item.photos || []).length) continue;
        if (pickerSlug && item.slug !== pickerSlug) continue;
        if (q && !item.name.toLowerCase().includes(q)) continue;
        groups.push({
            label: `🏷️ ${item.name}`,
            photos: item.photos.map((url) => ({ url, pick: { source: 'product', slug: item.slug, url } })),
        });
    }
    for (const m of libraryList()) {
        if (!(m.renders || []).length || pickerSlug) continue;
        if (q && !`${m.creator} ${m.model_name}`.toLowerCase().includes(q)) continue;
        groups.push({
            label: `📐 ${m.creator} / ${m.model_name}`,
            photos: m.renders.map((name) => ({ url: libraryRenderUrl(m, name), pick: { source: 'unprinted', creator: m.creator, model_name: m.model_name, url: libraryRenderUrl(m, name) } })),
        });
    }
    const showAll = pickerSlug ? `<button id="rsPickerAll" class="text-[11px] text-fuchsia-300 hover:text-white underline">Show photos from all items</button>` : '';
    if (!groups.length) {
        list.innerHTML = '<div class="text-xs text-slate-500 py-4 text-center">No photos found. Add product photos (📷) or render library models first.</div>' + showAll;
    } else {
        list.innerHTML = groups.map((g) => `
        <div>
          <div class="text-[11px] text-slate-300 font-semibold truncate mb-1" title="${esc(g.label)}">${esc(g.label)}</div>
          <div class="flex flex-wrap gap-1.5">
            ${g.photos.map((ph) => `<button data-pick="${esc(JSON.stringify(ph.pick))}" title="Use this photo" class="w-20 h-16 rounded-lg overflow-hidden border border-slate-700 hover:border-fuchsia-400 bg-slate-900">
                <img loading="lazy" src="${esc(ph.url)}" class="w-full h-full object-cover"></button>`).join('')}
          </div>
        </div>`).join('') + showAll;
    }
    document.getElementById('rsPickerAll')?.addEventListener('click', () => { pickerSlug = null; renderPicker(); });
}

function addPickedPhoto(pick) {
    if (pick.source === 'product') {
        const item = catalogList().find((i) => i.slug === pick.slug) || { name: pick.slug };
        const job = newPhotoJob(item.name, { url: pick.url }, { kind: 'product', slug: pick.slug }, productJobExtras(item));
        job.title = shortTitle(item.name);
        state.jobs.push(job);
    } else {
        const m = libraryList().find((x) => x.creator === pick.creator && x.model_name === pick.model_name) || {};
        const NBSP = String.fromCharCode(160);
        const job = newPhotoJob(pick.model_name, { url: pick.url }, { kind: 'unprinted', creator: pick.creator, model_name: pick.model_name }, {
            productType: 'digital',
            fileInfo: m.stl_count > 1 ? `STL FILES •${NBSP}${m.stl_count}${NBSP}PARTS` : 'STL FILE',
        });
        state.jobs.push(job);
    }
    renderJobList();
    setProgress('Photo added — click Render to build the hero');
}

function openPhotoPickerForProduct(slug) {
    open();
    pickerSlug = slug || null;
    document.getElementById('rsPicker').classList.remove('hidden');
    renderPicker();
}

function openForUnprinted(creator, modelName, relFiles) {
    const files = (relFiles || []).filter((f) => MODEL_EXT_RE.test(f));
    open();
    if (!files.length) {
        alert('This model folder has no STL / 3MF / OBJ files to render.');
        return;
    }
    const params = { source: 'unprinted', creator, model_name: modelName };
    state.jobs.push(newJob(modelName, files.map((f) => remotePart(params, f)), { kind: 'unprinted', creator, model_name: modelName }));
    renderJobList();
}

function openForProduct(slug, name, relFiles) {
    const files = (relFiles || []).filter((f) => MODEL_EXT_RE.test(f));
    open();
    if (!files.length) {
        const item = catalogList().find((i) => i.slug === slug);
        if (item && (item.photos || []).length) {
            openPhotoPickerForProduct(slug);
            setProgress('No STL files on this item — pick one of its photos for the hero');
        } else {
            alert('This catalog item has no STL / 3MF / OBJ files or photos yet. Add some with the 📐 or 📷 buttons first.');
        }
        return;
    }
    const params = { source: 'product', slug };
    const item = catalogList().find((i) => i.slug === slug) || { name };
    const job = newJob(name || slug, files.map((f) => remotePart(params, f)), { kind: 'product', slug }, productJobExtras(item));
    job.title = shortTitle(name || job.title);
    state.jobs.push(job);
    renderJobList();
}

function queueAllUnprinted(models) {
    open();
    let added = 0;
    for (const m of models || []) {
        const files = (m.stl_files || []).filter((f) => MODEL_EXT_RE.test(f));
        if (!files.length) continue;
        const params = { source: 'unprinted', creator: m.creator, model_name: m.model_name };
        state.jobs.push(newJob(m.model_name, files.map((f) => remotePart(params, f)), { kind: 'unprinted', creator: m.creator, model_name: m.model_name }));
        added += 1;
    }
    renderJobList();
    setProgress(`Queued ${added} library model${added === 1 ? '' : 's'}`);
}

window.RenderStudio = { open, close, openForUnprinted, openForProduct, openPhotoPickerForProduct, queueAllUnprinted, renderAll, _state: state };
