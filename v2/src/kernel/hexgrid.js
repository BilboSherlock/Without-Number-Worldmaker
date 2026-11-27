/**
 * The unified planetary hex grid.
 *
 * An icosahedron whose twenty faces each carry a triangular lattice; the lattice points are the centres of hexagonal cells
 * (twelve of them, at the icosahedron's corners, are pentagons). Level L divides each face edge into n = 2^L parts, giving
 * 10·4^L + 2 cells. Every centre of level L is also a centre of level L+1, so one address scheme runs from the whole planet
 * (level 0, about 7,000 km on an Earth-sized world) down to about a metre (level 23).
 *
 * An address is (level, face, i, j), written `H07-03-045-012`. Points are mapped to cells gnomonically: exact, closed-form
 * both ways, and the same arithmetic the map shader runs. The grid only *references* the surface: terrain, rivers and
 * objects are continuous (see ../surface/) and are never snapped to it.
 */
import { MinHeap } from './heap.js';
import { clamp, DEG, TAU, norm3 } from './math.js';

export const MAX_LEVEL = 24;

/* ---------- the icosahedron ---------- */

const crossv = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dotv = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Unit vector of (lat, lon) in radians: y is the north pole. */
export const llToVec = (lat, lon) => { const c = Math.cos(lat); return [c * Math.cos(lon), Math.sin(lat), c * Math.sin(lon)]; };
export const vecToLl = (x, y, z) => [Math.asin(clamp(y / Math.hypot(x, y, z), -1, 1)), Math.atan2(z, x)];

export const VERTICES = (() => {
  const out = [[0, 1, 0]], lat = Math.atan(0.5);
  for (let k = 0; k < 5; k++) out.push(llToVec(lat, k * 72 * DEG - Math.PI));
  for (let k = 0; k < 5; k++) out.push(llToVec(-lat, (k * 72 + 36) * DEG - Math.PI));
  out.push([0, -1, 0]);
  return out;
})();

export const FACES = (() => {
  const f = [];
  for (let k = 0; k < 5; k++) {
    const u = 1 + k, u1 = 1 + ((k + 1) % 5), l = 6 + k, l1 = 6 + ((k + 1) % 5);
    f.push([0, u, u1], [u, l, u1], [u1, l, l1], [11, l1, l]);
  }
  // wind every face counter-clockwise as seen from outside
  return f.map(([a, b, c]) => (dotv(crossv(VERTICES[a], VERTICES[b]), VERTICES[c]) > 0 ? [a, b, c] : [a, c, b]));
})();

/** Face centres, and the rows of each face's inverse corner matrix (point → barycentric weights). */
export const FACE_CENTRE = new Float64Array(60);
export const FACE_INV = new Float64Array(180);
FACES.forEach((face, f) => {
  const [a, b, c] = face.map((v) => VERTICES[v]);
  const m = norm3([a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]]);
  FACE_CENTRE.set(m, f * 3);
  const det = dotv(a, crossv(b, c));
  const rows = [crossv(b, c), crossv(c, a), crossv(a, b)];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) FACE_INV[f * 9 + r * 3 + k] = rows[r][k] / det;
});

const VERTEX_FACES = VERTICES.map((_, v) => FACES.map((f, i) => (f.includes(v) ? i : -1)).filter((i) => i >= 0));
const edgeKey = (a, b) => (a < b ? a * 12 + b : b * 12 + a);
const EDGE_FACES = new Map();
FACES.forEach((f, i) => { for (let k = 0; k < 3; k++) { const key = edgeKey(f[k], f[(k + 1) % 3]); (EDGE_FACES.get(key) ?? EDGE_FACES.set(key, []).get(key)).push(i); } });

/** Which face holds the direction (x, y, z). */
export function faceOf(x, y, z) {
  let best = 0, bd = -Infinity;
  for (let f = 0; f < 20; f++) {
    const d = x * FACE_CENTRE[f * 3] + y * FACE_CENTRE[f * 3 + 1] + z * FACE_CENTRE[f * 3 + 2];
    if (d > bd) { bd = d; best = f; }
  }
  return best;
}

/* ---------- addresses (any level) ---------- */

/** Round fractional lattice weights (summing to n) to the containing hex. */
function roundHex(a, b, c, n) {
  let ra = Math.round(a), rb = Math.round(b), rc = Math.round(c);
  const da = Math.abs(ra - a), db = Math.abs(rb - b), dc = Math.abs(rc - c);
  if (da > db && da > dc) ra = n - rb - rc; else if (db > dc) rb = n - ra - rc; else rc = n - ra - rb;
  ra = clamp(ra, 0, n); rb = clamp(rb, 0, n - ra);
  return [ra, rb, n - ra - rb];
}

/** The canonical address of a lattice point: cells on face edges and corners belong to their lowest-numbered face. */
export function canonical(level, face, i, j) {
  const n = 2 ** level, k = n - i - j;
  if (i > 0 && j > 0 && k > 0) return { level, face, i, j };
  const verts = FACES[face], w = [k, i, j];
  const held = [0, 1, 2].filter((s) => w[s] > 0);
  const list = held.length === 1 ? VERTEX_FACES[verts[held[0]]] : EDGE_FACES.get(edgeKey(verts[held[0]], verts[held[1]]));
  const to = list[0];
  if (to === face) return { level, face, i, j };
  const wt = [0, 0, 0];
  for (const s of held) wt[FACES[to].indexOf(verts[s])] = w[s];
  return { level, face: to, i: wt[1], j: wt[2] };
}

/** The cell of `level` containing the direction (x, y, z). */
export function addressOf(level, x, y, z) {
  const f = faceOf(x, y, z), n = 2 ** level, o = f * 9, M = FACE_INV;
  const a = M[o] * x + M[o + 1] * y + M[o + 2] * z, b = M[o + 3] * x + M[o + 4] * y + M[o + 5] * z, c = M[o + 6] * x + M[o + 7] * y + M[o + 8] * z;
  const s = n / (a + b + c);
  const r = roundHex(a * s, b * s, c * s, n);
  return canonical(level, f, r[1], r[2]);
}

/** Direction of a (possibly fractional) lattice position on a face. */
export function latticeVec(level, face, i, j) {
  const n = 2 ** level, [va, vb, vc] = FACES[face], A = VERTICES[va], B = VERTICES[vb], C = VERTICES[vc], k = n - i - j;
  return norm3([A[0] * k + B[0] * i + C[0] * j, A[1] * k + B[1] * i + C[1] * j, A[2] * k + B[2] * i + C[2] * j]);
}

export const addressVec = (a) => latticeVec(a.level, a.face, a.i, a.j);

const STEPS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

/** East and north unit vectors at a point. */
export function tangentFrame(v) {
  const h = Math.hypot(v[0], v[2]);
  const east = h < 1e-9 ? [0, 0, 1] : [-v[2] / h, 0, v[0] / h];
  return { east, north: crossv(east, v) };
}

/** The neighbouring cells of an address, counter-clockwise from east: six, or five at a pentagon. */
export function neighboursOf(a) {
  const n = 2 ** a.level, k = n - a.i - a.j;
  if (a.i > 1 && a.j > 1 && k > 1) return STEPS.map(([di, dj]) => ({ level: a.level, face: a.face, i: a.i + di, j: a.j + dj }));
  // near a face edge: look from every face that shares this cell
  const views = [[a.face, a.i, a.j]];
  if (a.i === 0 || a.j === 0 || k === 0) {
    const verts = FACES[a.face], w = [k, a.i, a.j], held = [0, 1, 2].filter((s) => w[s] > 0);
    const list = held.length === 1 ? VERTEX_FACES[verts[held[0]]] : EDGE_FACES.get(edgeKey(verts[held[0]], verts[held[1]]));
    for (const to of list) {
      if (to === a.face) continue;
      const wt = [0, 0, 0];
      for (const s of held) wt[FACES[to].indexOf(verts[s])] = w[s];
      views.push([to, wt[1], wt[2]]);
    }
  }
  const out = new Map();
  for (const [face, i, j] of views) {
    for (const [di, dj] of STEPS) {
      const p = i + di, q = j + dj;
      if (p < 0 || q < 0 || p + q > n) continue;
      const c = canonical(a.level, face, p, q);
      out.set(`${c.face},${c.i},${c.j}`, c);
    }
  }
  const centre = addressVec(a), { east, north } = tangentFrame(centre);
  const angle = (c) => { const v = addressVec(c), d = [v[0] - centre[0], v[1] - centre[1], v[2] - centre[2]]; return (Math.atan2(dotv(d, north), dotv(d, east)) + TAU) % TAU; };
  return [...out.values()].map((c) => [angle(c), c]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
}

/** Corner directions of a cell, in order round it. */
export function cornersOf(a) {
  const c = addressVec(a), ring = neighboursOf(a).map(addressVec), m = ring.length;
  const ordered = orderRing(c, ring);
  return ordered.map((p, k) => { const q = ordered[(k + 1) % m]; return norm3([c[0] + p[0] + q[0], c[1] + p[1] + q[1], c[2] + p[2] + q[2]]); });
}

function orderRing(c, ring) {
  const { east, north } = tangentFrame(c);
  const angle = (v) => Math.atan2((v[0] - c[0]) * north[0] + (v[1] - c[1]) * north[1] + (v[2] - c[2]) * north[2], (v[0] - c[0]) * east[0] + (v[1] - c[1]) * east[1] + (v[2] - c[2]) * east[2]);
  return ring.map((v) => [angle(v), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
}

/** The cell of a coarser level that contains this cell's centre. */
export function parentOf(a, level = a.level - 1) {
  if (level >= a.level) return a;
  const f = 2 ** (a.level - level), n = 2 ** level;
  const r = roundHex((2 ** a.level - a.i - a.j) / f, a.i / f, a.j / f, n);
  return canonical(level, a.face, r[1], r[2]);
}

/** The cells one level finer whose parent is this cell. */
export function childrenOf(a) {
  const centre = canonical(a.level + 1, a.face, a.i * 2, a.j * 2);
  return [centre, ...neighboursOf(centre).filter((c) => { const p = parentOf(c); return p.face === a.face && p.i === a.i && p.j === a.j; })];
}

const pad = (v, w) => String(v).padStart(w, '0');
export function formatAddress(a) {
  const w = String(2 ** a.level).length;
  return `H${pad(a.level, 2)}-${pad(a.face, 2)}-${pad(a.i, w)}-${pad(a.j, w)}`;
}

export function parseAddress(text) {
  const m = /^\s*H(\d{1,2})-(\d{1,2})-(\d+)-(\d+)\s*$/i.exec(String(text));
  if (!m) return null;
  const [level, face, i, j] = m.slice(1).map(Number);
  if (level > MAX_LEVEL || face > 19 || i + j > 2 ** level) return null;
  return canonical(level, face, i, j);
}

/** Typical centre-to-centre distance at a level, km. */
export const spacingKm = (level, radiusKm = 6371) => (radiusKm * 1.1071487) / 2 ** level;
/** The finest level whose cells are still at least `km` apart. */
export const levelForKm = (km, radiusKm = 6371) => clamp(Math.floor(Math.log2((radiusKm * 1.1071487) / Math.max(km, 1e-6))), 0, MAX_LEVEL);

/* ---------- the simulation grid (one level, held in arrays) ---------- */

export class HexSphereGrid {
  /**
   * @param {number} level  subdivision level (10·4^level + 2 cells)
   * @param {number} radiusKm
   */
  constructor(level, radiusKm = 6371) {
    const n = 1 << level, N = 10 * n * n + 2, row = n + 1;
    this.level = level; this.n = n; this.N = N; this.R = radiusKm; this.K = 6;
    this.spacing = spacingKm(level, radiusKm);
    this.step = this.spacing / radiusKm; // radians between neighbouring centres
    this.lat = new Float32Array(N); this.lon = new Float32Array(N);
    this.x = new Float32Array(N); this.y = new Float32Array(N); this.z = new Float32Array(N);
    this.area = new Float32Array(N);
    this.nbr = new Int32Array(N * 6).fill(-1);
    this.nd = new Float32Array(N * 6); // km to each neighbour
    this.ne = new Float32Array(N * 6); this.nn = new Float32Array(N * 6); // unit direction to it: east, north
    this.face = new Uint8Array(N); this.ci = new Int32Array(N); this.cj = new Int32Array(N);
    /** (face, i, j) → cell, 20 blocks of (n+1)²; also the layout of the map renderer's textures. */
    this.atlas = new Int32Array(20 * row * row).fill(-1);

    const vx = new Float64Array(N), vy = new Float64Array(N), vz = new Float64Array(N);
    const edgeBase = new Map();
    let next = 12;
    for (const key of EDGE_FACES.keys()) { edgeBase.set(key, next); next += n - 1; }
    const seen = new Uint8Array(N);
    const pos = [0, 0, 0];
    for (let f = 0; f < 20; f++) {
      const verts = FACES[f], [A, B, C] = verts.map((v) => VERTICES[v]);
      for (let i = 0; i <= n; i++) {
        for (let j = 0; i + j <= n; j++) {
          const k = n - i - j;
          let id;
          if (i > 0 && j > 0 && k > 0) id = next++;
          else if (i === 0 && j === 0) id = verts[0];
          else if (j === 0 && k === 0) id = verts[1];
          else if (i === 0 && k === 0) id = verts[2];
          else {
            const [va, wb, vb] = j === 0 ? [verts[0], i, verts[1]] : i === 0 ? [verts[0], j, verts[2]] : [verts[1], j, verts[2]];
            const along = va < vb ? wb : n - wb;
            id = edgeBase.get(edgeKey(va, vb)) + along - 1;
          }
          this.atlas[f * row * row + j * row + i] = id;
          if (seen[id]) continue;
          seen[id] = 1;
          for (let d = 0; d < 3; d++) pos[d] = A[d] * k + B[d] * i + C[d] * j;
          const l = Math.hypot(pos[0], pos[1], pos[2]);
          vx[id] = pos[0] / l; vy[id] = pos[1] / l; vz[id] = pos[2] / l;
          this.face[id] = f; this.ci[id] = i; this.cj[id] = j;
        }
      }
    }
    for (let c = 0; c < N; c++) {
      this.x[c] = vx[c]; this.y[c] = vy[c]; this.z[c] = vz[c];
      this.lat[c] = Math.asin(clamp(vy[c], -1, 1)); this.lon[c] = Math.atan2(vz[c], vx[c]);
    }
    const count = new Uint8Array(N), nbr = this.nbr;
    const link = (a, b) => {
      const o = a * 6;
      for (let k = 0; k < count[a]; k++) if (nbr[o + k] === b) return;
      nbr[o + count[a]++] = b;
    };
    for (let f = 0; f < 20; f++) {
      const o = f * row * row, at = this.atlas;
      for (let i = 0; i <= n; i++) {
        for (let j = 0; i + j <= n; j++) {
          const c = at[o + j * row + i];
          for (const [di, dj] of STEPS) {
            const p = i + di, q = j + dj;
            if (p >= 0 && q >= 0 && p + q <= n) link(c, at[o + q * row + p]);
          }
        }
      }
    }
    // order each ring counter-clockwise from east, then measure it
    const ang = new Float64Array(6), ids = new Int32Array(6);
    let total = 0;
    for (let c = 0; c < N; c++) {
      const x = vx[c], y = vy[c], z = vz[c], h = Math.hypot(x, z);
      const ex = h < 1e-9 ? 0 : -z / h, ez = h < 1e-9 ? 1 : x / h;
      const nx = -ez * y, ny = ez * x - ex * z, nz = ex * y; // east × up
      const m = count[c], o = c * 6;
      for (let k = 0; k < m; k++) {
        const j = nbr[o + k], dx = vx[j] - x, dy = vy[j] - y, dz = vz[j] - z;
        const a = Math.atan2(dx * nx + dy * ny + dz * nz, dx * ex + dz * ez), key = a < 0 ? a + TAU : a;
        let p = k;
        while (p > 0 && ang[p - 1] > key) { ang[p] = ang[p - 1]; ids[p] = ids[p - 1]; p--; }
        ang[p] = key; ids[p] = j;
      }
      for (let k = 0; k < m; k++) {
        const j = ids[k];
        nbr[o + k] = j;
        this.nd[o + k] = radiusKm * Math.acos(clamp(x * vx[j] + y * vy[j] + z * vz[j], -1, 1));
        this.ne[o + k] = Math.cos(ang[k]); this.nn[o + k] = Math.sin(ang[k]);
      }
      // solid angle of the cell: the fan of spherical triangles (centre, corner, corner)
      let omega = 0, px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
      const corner = (k) => {
        const a = ids[k % m], b = ids[(k + 1) % m];
        const sx = x + vx[a] + vx[b], sy = y + vy[a] + vy[b], sz = z + vz[a] + vz[b], l = Math.hypot(sx, sy, sz);
        qx = sx / l; qy = sy / l; qz = sz / l;
      };
      corner(m - 1); px = qx; py = qy; pz = qz;
      for (let k = 0; k < m; k++) {
        corner(k);
        const triple = x * (py * qz - pz * qy) + y * (pz * qx - px * qz) + z * (px * qy - py * qx);
        omega += 2 * Math.atan2(triple, 1 + x * px + y * py + z * pz + px * qx + py * qy + pz * qz + qx * x + qy * y + qz * z);
        px = qx; py = qy; pz = qz;
      }
      this.area[c] = Math.abs(omega) * radiusKm * radiusKm;
      total += this.area[c];
    }
    this.totalArea = total;
  }

  /**
   * The grid as plain data, for copying to a worker, which is far cheaper than building it again.
   * @param {boolean} [links] also the distance and direction to each neighbour, which only the simulation uses
   */
  share(links = false) {
    const out = { ...this };
    if (!links) { delete out.nd; delete out.ne; delete out.nn; }
    return out;
  }

  /** A grid from what `share` gave. */
  static restore(data) { return Object.assign(Object.create(HexSphereGrid.prototype), data); }

  /** Cell containing the direction (x, y, z). */
  cellAt(x, y, z) {
    const f = faceOf(x, y, z), n = this.n, o = f * 9, M = FACE_INV;
    const a = M[o] * x + M[o + 1] * y + M[o + 2] * z, b = M[o + 3] * x + M[o + 4] * y + M[o + 5] * z, c = M[o + 6] * x + M[o + 7] * y + M[o + 8] * z;
    const s = n / (a + b + c), r = roundHex(a * s, b * s, c * s, n);
    return this.atlas[f * (n + 1) * (n + 1) + r[2] * (n + 1) + r[1]];
  }

  /** Cell containing (lat, lon) in radians. */
  cellOf(lat, lon) {
    const cl = Math.cos(lat);
    return this.cellAt(cl * Math.cos(lon), Math.sin(lat), cl * Math.sin(lon));
  }

  cellOfVec(v) { return this.cellAt(v[0], v[1], v[2]); }

  /**
   * The three cell centres round a direction and their barycentric weights (continuous across the whole sphere).
   * @param {{c: Int32Array|number[], w: Float64Array|number[]}} out reused to avoid allocation
   */
  stencil(x, y, z, out = { c: [0, 0, 0], w: [0, 0, 0] }) {
    const f = faceOf(x, y, z), n = this.n, o = f * 9, M = FACE_INV, row = n + 1;
    const a = M[o] * x + M[o + 1] * y + M[o + 2] * z, b = M[o + 3] * x + M[o + 4] * y + M[o + 5] * z, c = M[o + 6] * x + M[o + 7] * y + M[o + 8] * z;
    const s = n / (a + b + c);
    const u = clamp(b * s, 0, n), v = clamp(c * s, 0, n - u);
    let i = Math.min(Math.floor(u), n - 1), j = Math.min(Math.floor(v), n - 1 - i);
    if (j < 0) j = 0;
    const fu = u - i, fv = v - j, base = f * row * row, at = this.atlas;
    if (fu + fv <= 1 || i + j >= n - 1) {
      out.c[0] = at[base + j * row + i]; out.c[1] = at[base + j * row + i + 1]; out.c[2] = at[base + (j + 1) * row + i];
      const w1 = clamp(fu, 0, 1), w2 = clamp(fv, 0, 1 - w1);
      out.w[0] = 1 - w1 - w2; out.w[1] = w1; out.w[2] = w2;
    } else {
      out.c[0] = at[base + (j + 1) * row + i + 1]; out.c[1] = at[base + (j + 1) * row + i]; out.c[2] = at[base + j * row + i + 1];
      out.w[0] = fu + fv - 1; out.w[1] = 1 - fu; out.w[2] = 1 - fv;
    }
    return out;
  }

  /** Interpolated value of a per-cell field at (lat, lon) in radians. */
  sample(field, lat, lon) {
    const v = llToVec(lat, lon), s = this.stencil(v[0], v[1], v[2]);
    return field[s.c[0]] * s.w[0] + field[s.c[1]] * s.w[1] + field[s.c[2]] * s.w[2];
  }

  /** The address of a cell. */
  addressOfCell(c) { return { level: this.level, face: this.face[c], i: this.ci[c], j: this.cj[c] }; }

  /** The cell an address of this level (or finer or coarser) falls in. */
  cellOfAddress(a) { const v = addressVec(a); return this.cellAt(v[0], v[1], v[2]); }

  label(c) { return formatAddress(this.addressOfCell(c)); }

  /** The existing neighbours of `c`. */
  neighbours(c) {
    const out = [];
    for (let k = 0; k < 6; k++) { const j = this.nbr[c * 6 + k]; if (j >= 0) out.push(j); }
    return out;
  }

  /** Great-circle distance between two cells, km. */
  gc(a, b) {
    const d = this.x[a] * this.x[b] + this.y[a] * this.y[b] + this.z[a] * this.z[b];
    return this.R * Math.acos(clamp(d, -1, 1));
  }

  /** Great-circle distance from a cell to a unit vector, km. */
  gcVec(a, v) {
    return this.R * Math.acos(clamp(this.x[a] * v[0] + this.y[a] * v[1] + this.z[a] * v[2], -1, 1));
  }

  /** Visit the neighbours of `c` that exist. */
  eachNeighbour(c, fn) {
    for (let k = 0; k < 6; k++) {
      const j = this.nbr[c * 6 + k];
      if (j >= 0) fn(j, k, this.nd[c * 6 + k]);
    }
  }

  /**
   * Multi-source Dijkstra over the grid.
   * @param {ArrayLike<number>} sources cell indices
   * @param {object} [o]
   * @param {(from:number,to:number,km:number)=>number} [o.cost] edge cost (default km); return Infinity to block
   * @param {number} [o.max] stop expanding past this cost
   * @returns {{dist: Float64Array, src: Int32Array, prev: Int32Array}}
   */
  distance(sources, o = {}) {
    const { N } = this;
    const dist = new Float64Array(N).fill(Infinity), src = new Int32Array(N).fill(-1), prev = new Int32Array(N).fill(-1);
    const heap = new MinHeap(4096), max = o.max ?? Infinity, cost = o.cost;
    for (let s = 0; s < sources.length; s++) {
      const c = sources[s];
      if (dist[c] === 0) continue;
      dist[c] = 0; src[c] = s; heap.push(0, c);
    }
    while (heap.length) {
      const c = heap.pop(), d = heap.lastKey;
      if (d > dist[c]) continue;
      for (let k = 0; k < 6; k++) {
        const j = this.nbr[c * 6 + k];
        if (j < 0) continue;
        const km = this.nd[c * 6 + k];
        const w = cost ? cost(c, j, km) : km;
        const nd = d + w;
        if (nd < dist[j] && nd <= max) { dist[j] = nd; src[j] = src[c]; prev[j] = c; heap.push(nd, j); }
      }
    }
    return { dist, src, prev };
  }

  /** Cells along the cheapest path to `to` using the `prev` table of a `distance` run (source first). */
  pathFrom(prev, to) {
    const path = [];
    for (let c = to; c >= 0; c = prev[c]) path.push(c);
    return path.reverse();
  }

  /**
   * Label connected regions of cells passing `test`.
   * @returns {{label: Int32Array, regions: {id:number, cells:number[], area:number}[]}}
   */
  components(test) {
    const { N } = this, label = new Int32Array(N).fill(-1), regions = [];
    const stack = [];
    for (let s = 0; s < N; s++) {
      if (label[s] >= 0 || !test(s)) continue;
      const id = regions.length, cells = [];
      let area = 0;
      label[s] = id; stack.push(s);
      while (stack.length) {
        const c = stack.pop();
        cells.push(c); area += this.area[c];
        for (let k = 0; k < 6; k++) {
          const j = this.nbr[c * 6 + k];
          if (j >= 0 && label[j] < 0 && test(j)) { label[j] = id; stack.push(j); }
        }
      }
      regions.push({ id, cells, area });
    }
    return { label, regions };
  }

  /** Area-weighted mean of a field over cells selected by `test` (or all). */
  mean(field, test) {
    let s = 0, a = 0;
    for (let c = 0; c < this.N; c++) if (!test || test(c)) { s += field[c] * this.area[c]; a += this.area[c]; }
    return a ? s / a : 0;
  }

  /** Area-weighted quantile (0..1) of a field. */
  quantile(field, q) {
    const idx = Array.from({ length: this.N }, (_, i) => i).sort((a, b) => field[a] - field[b]);
    let acc = 0; const target = q * this.totalArea;
    for (const c of idx) { acc += this.area[c]; if (acc >= target) return field[c]; }
    return field[idx[idx.length - 1]];
  }

  /** One pass of smoothing: each cell becomes the weighted mean of itself and its neighbours. */
  blur(field, passes = 1, weightSelf = 1) {
    let src = Float32Array.from(field), dst = new Float32Array(this.N);
    for (let p = 0; p < passes; p++) {
      for (let c = 0; c < this.N; c++) {
        let s = src[c] * weightSelf, w = weightSelf;
        for (let k = 0; k < 6; k++) { const j = this.nbr[c * 6 + k]; if (j >= 0) { s += src[j]; w++; } }
        dst[c] = s / w;
      }
      [src, dst] = [dst, src];
    }
    return src;
  }
}

/** Degrees helpers for display. */
export const latDeg = (rad) => rad / DEG;
export function fmtLatLon(lat, lon) {
  const la = Math.abs(lat / DEG).toFixed(2), lo = Math.abs(lon / DEG).toFixed(2);
  return `${la}°${lat >= 0 ? 'N' : 'S'} ${lo}°${lon >= 0 ? 'E' : 'W'}`;
}
