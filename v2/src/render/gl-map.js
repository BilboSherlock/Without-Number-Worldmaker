/**
 * WebGL2 renderer for the planet map: the same per-pixel model as the CPU renderer (elevation interpolated over the hex
 * lattice, fractal relief, hillshading from the north-west, a warped nearest-hex lookup for categorical layers, ocean depth
 * colours, globe limb shading), run in a fragment shader so a full-screen redraw costs a few milliseconds.
 *
 * The grid is uploaded as an atlas: one (n+1)×(n+1) block per icosahedron face, five across and four down, holding the
 * value of the cell at each lattice point. The shader finds a pixel's face and lattice position with the same gnomonic
 * arithmetic as kernel/hexgrid.js. Elevation is an R32F texture and the layer's colours an RGBA8 one.
 * Construction throws when WebGL2 or the shader is unavailable: callers fall back to the CPU renderer.
 */
import { FACE_CENTRE, FACE_INV } from '../kernel/hexgrid.js';

const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uElev;
uniform sampler2D uCol;
uniform vec2 uRes;
uniform int uN;              // lattice divisions per face edge
uniform vec3 uFaceC[20];
uniform vec3 uFaceInv[60];
uniform vec2 uView;          // centre lon, lat (radians)
uniform vec2 uScale;         // flat: pixels per radian, east and north
uniform float uGlobeR;       // globe: radius in pixels
uniform int uGlobe;
uniform float uDetailAmp;    // metres of fractal relief
uniform float uExag;         // hillshade exaggeration
uniform float uShade;        // layer's shading strength
uniform float uPxPerCell;
uniform int uSmooth;
uniform int uOceanDim;       // ocean drawn dimmed (non-layer) instead of in the layer colours
uniform int uKind;           // 0 other, 1 satellite, 2 elevation
uniform int uWet;
out vec4 outColor;

const float PI = 3.14159265358979;

float hash(vec3 q) {
  q = fract(q * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), u.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), u.x), u.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), u.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), u.x), u.y), u.z);
}
float fractal(vec3 p) { return vnoise(p) + 0.5 * vnoise(p * 2.1 + 4.0) + 0.25 * vnoise(p * 4.3 + 8.0) - 0.875; }

vec3 oceanColor(float e) {
  vec3 c0 = vec3(0.024, 0.086, 0.18), c1 = vec3(0.055, 0.204, 0.388), c2 = vec3(0.145, 0.412, 0.639), c3 = vec3(0.345, 0.655, 0.82), c4 = vec3(0.56, 0.816, 0.9);
  if (e < -4000.0) return mix(c0, c1, clamp((e + 8000.0) / 4000.0, 0.0, 1.0));
  if (e < -1000.0) return mix(c1, c2, (e + 4000.0) / 3000.0);
  if (e < -100.0) return mix(c2, c3, (e + 1000.0) / 900.0);
  return mix(c3, c4, clamp((e + 100.0) / 100.0, 0.0, 1.0));
}

/* the face holding p, and the lattice position (towards the face's second and third corners) */
void lattice(vec3 p, out int face, out vec2 uv) {
  face = 0;
  float best = -2.0;
  for (int f = 0; f < 20; f++) { float d = dot(p, uFaceC[f]); if (d > best) { best = d; face = f; } }
  vec3 w = vec3(dot(uFaceInv[face * 3], p), dot(uFaceInv[face * 3 + 1], p), dot(uFaceInv[face * 3 + 2], p));
  float n = float(uN);
  w *= n / (w.x + w.y + w.z);
  uv.x = clamp(w.y, 0.0, n);
  uv.y = clamp(w.z, 0.0, n - uv.x);
}
ivec2 texel(int face, ivec2 c) { return ivec2((face % 5) * (uN + 1) + c.x, (face / 5) * (uN + 1) + c.y); }

/* the three cells round p and their weights */
void stencil(vec3 p, out ivec2 a, out ivec2 b, out ivec2 c, out vec3 w) {
  int face; vec2 uv;
  lattice(p, face, uv);
  int i = min(int(floor(uv.x)), uN - 1);
  int j = max(0, min(int(floor(uv.y)), uN - 1 - i));
  float fu = uv.x - float(i), fv = uv.y - float(j);
  if (fu + fv <= 1.0 || i + j >= uN - 1) {
    a = texel(face, ivec2(i, j)); b = texel(face, ivec2(i + 1, j)); c = texel(face, ivec2(i, j + 1));
    float w1 = clamp(fu, 0.0, 1.0), w2 = clamp(fv, 0.0, 1.0 - w1);
    w = vec3(1.0 - w1 - w2, w1, w2);
  } else {
    a = texel(face, ivec2(i + 1, j + 1)); b = texel(face, ivec2(i, j + 1)); c = texel(face, ivec2(i + 1, j));
    w = vec3(fu + fv - 1.0, 1.0 - fu, 1.0 - fv);
  }
}
float elevAt(vec3 p) {
  ivec2 a, b, c; vec3 w;
  stencil(p, a, b, c, w);
  return texelFetch(uElev, a, 0).r * w.x + texelFetch(uElev, b, 0).r * w.y + texelFetch(uElev, c, 0).r * w.z;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec3 space = vec3(0.031, 0.043, 0.063);
  float lat, lon, limb = 1.0;
  if (uGlobe == 0) {
    lat = uView.y - (px.y - uRes.y * 0.5) / uScale.y;
    if (lat > PI * 0.5 || lat < -PI * 0.5) { outColor = vec4(space, 0.0); return; }
    lon = uView.x + (px.x - uRes.x * 0.5) / uScale.x;
  } else {
    float x = (px.x - uRes.x * 0.5) / uGlobeR, y = -(px.y - uRes.y * 0.5) / uGlobeR, d = x * x + y * y;
    if (d > 1.0) { outColor = vec4(space, 0.0); return; }
    float z = sqrt(1.0 - d), sp = sin(uView.y), cp = cos(uView.y);
    lat = asin(clamp(z * sp + y * cp, -1.0, 1.0));
    lon = uView.x + atan(x, z * cp - y * sp);
    limb = 0.55 + 0.45 * clamp(z * 1.1, 0.0, 1.0);
  }
  vec3 p = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  vec3 east = vec3(-sin(lon), 0.0, cos(lon)), north = vec3(-sin(lat) * cos(lon), cos(lat), -sin(lat) * sin(lon));
  float hexStep = 1.1071487 / float(uN);

  ivec2 a, b, c; vec3 w;
  stencil(p, a, b, c, w);
  float e = texelFetch(uElev, a, 0).r * w.x + texelFetch(uElev, b, 0).r * w.y + texelFetch(uElev, c, 0).r * w.z;
  float gx = elevAt(normalize(p + east * hexStep * 0.5)) - elevAt(normalize(p - east * hexStep * 0.5));
  float gy = elevAt(normalize(p - north * hexStep * 0.5)) - elevAt(normalize(p + north * hexStep * 0.5));
  float freq = 1.0 / hexStep;
  if (uDetailAmp > 1.0) {
    vec3 q = p * freq * 6.0;
    float n0 = fractal(q), n1 = fractal(q + east * 0.4), n2 = fractal(q - north * 0.4);
    float amp = uDetailAmp * (e > 0.0 ? 0.6 + clamp(e / 1500.0, 0.0, 1.4) * 0.8 : 0.35);
    e += n0 * amp; gx += (n1 - n0) * amp * 2.2; gy += (n2 - n0) * amp * 2.2;
  }
  bool sea = uWet == 1 && e < 0.0;
  // colours are blended at a roughened position, so the reference hexes never show in the ground itself
  if (uPxPerCell > 2.0) {
    vec3 f = p * freq * 0.9;
    vec3 off = vec3(vnoise(f + 5.0), vnoise(f + 41.0), vnoise(f + 77.0)) - 0.5;
    vec3 fine = vec3(vnoise(f * 3.1 + 2.0), vnoise(f * 3.1 + 19.0), vnoise(f * 3.1 + 53.0)) - 0.5;
    vec3 finer = vec3(vnoise(f * 9.7), vnoise(f * 9.7 + 23.0), vnoise(f * 9.7 + 61.0)) - 0.5;
    stencil(normalize(p + hexStep * (off * 1.1 + fine * 0.5 + finer * 0.2)), a, b, c, w);
  }
  vec3 blend = texelFetch(uCol, a, 0).rgb * w.x + texelFetch(uCol, b, 0).rgb * w.y + texelFetch(uCol, c, 0).rgb * w.z;
  vec3 col;
  if (sea && uOceanDim == 1) {
    col = oceanColor(e) * 0.55;
  } else if (sea && uKind == 2) {
    col = oceanColor(e);
  } else if (sea && uKind == 1) {
    col = blend * 0.55 + oceanColor(e) * 0.45;
  } else if (uSmooth == 1) {
    col = blend;
  } else {
    vec3 q = p;
    if (uPxPerCell > 3.0) {
      vec3 f = p * freq * 1.25;
      q = normalize(p + hexStep * (vec3(vnoise(f), vnoise(f + 31.0), vnoise(f + 67.0)) - 0.5) * 0.9 + hexStep * (vec3(vnoise(f * 2.7), vnoise(f * 2.7 + 13.0), vnoise(f * 2.7 + 47.0)) - 0.5) * 0.35);
    }
    int face; vec2 uv;
    lattice(q, face, uv);
    float n = float(uN);
    vec3 h = vec3(n - uv.x - uv.y, uv.x, uv.y), r = floor(h + 0.5), d = abs(r - h);
    if (d.x > d.y && d.x > d.z) r.x = n - r.y - r.z; else if (d.y > d.z) r.y = n - r.x - r.z; else r.z = n - r.x - r.y;
    int i = int(clamp(r.y, 0.0, n));
    int j = int(clamp(r.z, 0.0, n - float(i)));
    col = texelFetch(uCol, texel(face, ivec2(i, j)), 0).rgb;
  }
  if (!sea || uOceanDim == 0) {
    float slope = uExag * 0.00022;
    float sh = clamp(1.0 + (gx * -0.6 + gy * -0.6) * slope * (sea ? 0.3 : 1.0) * uShade * 2.2, 0.55, 1.35);
    col *= sh;
  }
  col *= limb;
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

/** The atlas layout of a per-cell array with `channels` values per cell. */
function toAtlas(grid, data, Type, channels) {
  const row = grid.n + 1, width = row * 5, height = row * 4, out = new Type(width * height * channels);
  for (let f = 0; f < 20; f++) {
    const ox = (f % 5) * row, oy = ((f / 5) | 0) * row;
    for (let j = 0; j < row; j++) {
      for (let i = 0; i + j < row; i++) {
        const c = grid.atlas[f * row * row + j * row + i], t = ((oy + j) * width + ox + i) * channels;
        for (let k = 0; k < channels; k++) out[t + k] = data[c * channels + k];
      }
    }
  }
  return { out, width, height };
}

export class GLRenderer {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, alpha: true, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl; this.canvas = canvas;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`link: ${gl.getProgramInfoLog(prog)}`);
    this.prog = prog;
    this.u = Object.fromEntries(['uElev', 'uCol', 'uRes', 'uN', 'uFaceC', 'uFaceInv', 'uView', 'uScale', 'uGlobeR', 'uGlobe', 'uDetailAmp', 'uExag', 'uShade', 'uPxPerCell', 'uSmooth', 'uOceanDim', 'uKind', 'uWet'].map((n) => [n, gl.getUniformLocation(prog, n)]));
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.useProgram(prog);
    gl.uniform3fv(this.u.uFaceC, Float32Array.from(FACE_CENTRE));
    gl.uniform3fv(this.u.uFaceInv, Float32Array.from(FACE_INV));
    this.elevTex = this.#texture(); this.colTex = this.#texture();
    this.grid = null;
  }

  #texture() {
    const { gl } = this, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }

  /** Upload the world's elevation (one float per cell of `grid`). */
  setElevation(grid, elev) {
    const { gl } = this, a = toAtlas(grid, elev, Float32Array, 1);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.elevTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, a.width, a.height, 0, gl.RED, gl.FLOAT, a.out);
    this.grid = grid;
  }

  /** Upload a layer's colours (RGBA8, four bytes per cell). */
  setColors(grid, rgba) {
    const { gl } = this, a = toAtlas(grid, rgba, Uint8Array, 4);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.colTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, a.width, a.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, a.out);
  }

  clear() { const { gl } = this; gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }

  /**
   * @param {object} p {width, height, lon, lat, scale, scaleY, globeR, globe, detailAmp, exag, shade, pxPerCell, smooth, oceanDim, kind, wet}
   */
  draw(p) {
    const { gl, u } = this;
    if (!this.grid) return;
    if (gl.isContextLost()) throw new Error('the WebGL context was lost');
    gl.viewport(0, 0, p.width, p.height);
    gl.useProgram(this.prog);
    gl.uniform1i(u.uElev, 0); gl.uniform1i(u.uCol, 1);
    gl.uniform2f(u.uRes, p.width, p.height); gl.uniform1i(u.uN, this.grid.n);
    gl.uniform2f(u.uView, p.lon, p.lat); gl.uniform2f(u.uScale, p.scale, p.scaleY); gl.uniform1f(u.uGlobeR, p.globeR); gl.uniform1i(u.uGlobe, p.globe ? 1 : 0);
    gl.uniform1f(u.uDetailAmp, p.detailAmp); gl.uniform1f(u.uExag, p.exag); gl.uniform1f(u.uShade, p.shade); gl.uniform1f(u.uPxPerCell, p.pxPerCell);
    gl.uniform1i(u.uSmooth, p.smooth ? 1 : 0); gl.uniform1i(u.uOceanDim, p.oceanDim ? 1 : 0); gl.uniform1i(u.uKind, p.kind); gl.uniform1i(u.uWet, p.wet ? 1 : 0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
