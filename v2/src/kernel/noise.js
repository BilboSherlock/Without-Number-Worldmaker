/**
 * 3D simplex noise (Gustavson), seeded, with fractal helpers. Sampling a unit-sphere position gives seamless planets.
 *
 * Noise is the innermost loop of the generator and of drawing the ground, so the gradient of every permutation entry is
 * looked up once, at construction, into flat typed arrays.
 */

const GRAD = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1],
  [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];
const F3 = 1 / 3;
const G3 = 1 / 6;

export class Noise {
  /** @param {import('./rng.js').Rng} rng */
  constructor(rng) {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      [p[i], p[j]] = [p[j], p[i]];
    }
    this.perm = new Uint8Array(512);
    this.gx = new Float64Array(512); this.gy = new Float64Array(512); this.gz = new Float64Array(512);
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
      const g = GRAD[this.perm[i] % 12];
      this.gx[i] = g[0]; this.gy[i] = g[1]; this.gz[i] = g[2];
    }
  }

  /** Raw simplex noise in about [-1, 1]. */
  noise(xin, yin, zin) {
    const { perm, gx, gy, gz } = this;
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s), j = Math.floor(yin + s), k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const x0 = xin - (i - t), y0 = yin - (j - t), z0 = zin - (k - t);
    // the second and third corners of the simplex: which way round the cube the point's own corner is walked
    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
      else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
    else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
    else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    const x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2 * G3, y2 = y0 - j2 + 2 * G3, z2 = z0 - k2 + 2 * G3;
    const x3 = x0 - 1 + 3 * G3, y3 = y0 - 1 + 3 * G3, z3 = z0 - 1 + 3 * G3;
    const ii = i & 255, jj = j & 255, kk = k & 255;
    let n = 0;
    let c = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (c > 0) {
      const g = ii + perm[jj + perm[kk]];
      c *= c; n += c * c * (gx[g] * x0 + gy[g] * y0 + gz[g] * z0);
    }
    c = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (c > 0) {
      const g = ii + i1 + perm[jj + j1 + perm[kk + k1]];
      c *= c; n += c * c * (gx[g] * x1 + gy[g] * y1 + gz[g] * z1);
    }
    c = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (c > 0) {
      const g = ii + i2 + perm[jj + j2 + perm[kk + k2]];
      c *= c; n += c * c * (gx[g] * x2 + gy[g] * y2 + gz[g] * z2);
    }
    c = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (c > 0) {
      const g = ii + 1 + perm[jj + 1 + perm[kk + 1]];
      c *= c; n += c * c * (gx[g] * x3 + gy[g] * y3 + gz[g] * z3);
    }
    return 32 * n;
  }

  /**
   * Three independent noise values at one point, for the price of little more than one: the same simplex, read with three
   * sets of gradients. Each is about [-1, 1].
   *
   * Unlike noise(), whose wider falloff leaves tiny steps where one simplex gives way to the next, this is continuous: it
   * bends the ground by kilometres, where such a step would be a tear tens of metres wide.
   * @param {number[]} out receives the three
   */
  noise3(xin, yin, zin, out) {
    const { perm, gx, gy, gz } = this;
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s), j = Math.floor(yin + s), k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const x0 = xin - (i - t), y0 = yin - (j - t), z0 = zin - (k - t);
    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
      else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
    else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
    else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    const ii = i & 255, jj = j & 255, kk = k & 255;
    let a = 0, b = 0, d = 0;
    for (let q = 0; q < 4; q++) {
      const ci = q === 0 ? 0 : q === 1 ? i1 : q === 2 ? i2 : 1, cj = q === 0 ? 0 : q === 1 ? j1 : q === 2 ? j2 : 1, ck = q === 0 ? 0 : q === 1 ? k1 : q === 2 ? k2 : 1;
      const x = x0 - ci + q * G3, y = y0 - cj + q * G3, z = z0 - ck + q * G3;
      let c = 0.5 - x * x - y * y - z * z;
      if (c <= 0) continue;
      c *= c; c *= c;
      const h = perm[ii + ci + perm[jj + cj + perm[kk + ck]]], g = ii + ci + perm[jj + cj + perm[kk + ck]];
      const g2 = (h + 89) & 511, g3 = (h + 197) & 511;
      a += c * (gx[g] * x + gy[g] * y + gz[g] * z);
      b += c * (gx[g2] * x + gy[g2] * y + gz[g2] * z);
      d += c * (gx[g3] * x + gy[g3] * y + gz[g3] * z);
    }
    out[0] = 83 * a; out[1] = 83 * b; out[2] = 83 * d; // as strong as noise()
    return out;
  }

  /** Fractal Brownian motion, roughly [-1, 1]. */
  fbm(x, y, z, octaves = 4, lacunarity = 2, gain = 0.5) {
    let amp = 1, freq = 1, total = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      total += amp * this.noise(x * freq, y * freq, z * freq);
      norm += amp; amp *= gain; freq *= lacunarity;
    }
    return total / norm;
  }

  /** Ridged multifractal, [0, 1]: sharp crests, used for mountain belts. */
  ridged(x, y, z, octaves = 4, lacunarity = 2, gain = 0.5) {
    let amp = 1, freq = 1, total = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      const v = 1 - Math.abs(this.noise(x * freq, y * freq, z * freq));
      total += amp * v * v;
      norm += amp; amp *= gain; freq *= lacunarity;
    }
    return total / norm;
  }
}
