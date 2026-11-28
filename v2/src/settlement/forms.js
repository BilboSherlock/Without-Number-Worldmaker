/**
 * The shape of one building on one plot. A form works in the plot's own frame: `u` runs along the street front from 0 to
 * `W`, `v` runs inward from the front line to `D`. It gives parts (main range, wing, rear range, outbuilding, tower,
 * chimney, tank…), each with the roof it carries, and the yard: gardens, courts, stock, trees.
 *
 * Parts: {u, v, w, h, round?, role, roof, storeys?}. Yard: {kind, u, v, w, h} or {kind:'tree', u, v, r}.
 * `roof` is 'gable' | 'hip' | 'flat' | 'dome' | 'cone' | 'saw' | 'none'; a gable runs along the part's longer side unless
 * `ridge` says 'u' or 'v'.
 */

/** @typedef {{W:number, D:number, back:number, rng:import('../kernel/rng.js').Rng, type:object, storeys:number, roof:string, wealth:number, tl:number, templePlan:string}} Plot */

class Build {
  /** @param {Plot} plot */
  constructor(plot) { Object.assign(this, plot); this.parts = []; this.yard = []; }

  between(lo, hi) { return lo + this.rng.next() * (hi - lo); }

  /** A part, trimmed to the plot; a sliver is left out. */
  part(u, v, w, h, role = 'main', more = {}) {
    const u0 = Math.max(0, u), v0 = Math.max(0, v), u1 = Math.min(this.W, u + w), v1 = Math.min(this.D, v + h);
    if (u1 - u0 < 1.2 || v1 - v0 < 1.2) return null;
    const p = { u: u0, v: v0, w: u1 - u0, h: v1 - v0, role, roof: this.roof, ...more };
    this.parts.push(p);
    return p;
  }

  /** A round part of diameter `d` centred at (u, v). */
  round(u, v, d, role = 'tower', more = {}) {
    const r = Math.min(d / 2, u, this.W - u, v, this.D - v);
    if (r < 0.7) return null;
    const p = { u: u - r, v: v - r, w: r * 2, h: r * 2, round: true, role, roof: 'cone', ...more };
    this.parts.push(p);
    return p;
  }

  ground(kind, u, v, w, h) {
    const u0 = Math.max(0, u), v0 = Math.max(0, v), u1 = Math.min(this.W, u + w), v1 = Math.min(this.D, v + h);
    if (u1 - u0 > 0.8 && v1 - v0 > 0.8) this.yard.push({ kind, u: u0, v: v0, w: u1 - u0, h: v1 - v0 });
  }

  /** Trees scattered over a piece of garden, clear of the parts. */
  trees(u, v, w, h, n) {
    for (let k = 0; k < n; k++) {
      const x = u + this.rng.next() * w, y = v + this.rng.next() * h, r = this.between(1, 2.4);
      if (x - r < 0 || y - r < 0 || x + r > this.W || y + r > this.D) continue;
      if (this.parts.some((p) => x > p.u - r && x < p.u + p.w + r && y > p.v - r && y < p.v + p.h + r)) continue;
      this.yard.push({ kind: 'tree', u: x, v: y, r });
    }
  }

  /** The room left behind `v`, as garden or yard. */
  behind(v, kind = 'garden', trees = 0) {
    if (this.D - v < 1.5) return;
    this.ground(kind, 0, v, this.W, this.D - v);
    if (trees) this.trees(0, v + 1, this.W, this.D - v - 1, trees);
  }

  get span() { const [lo, hi] = this.type.span ?? [this.W * 0.7, this.W - 1]; return Math.min(this.W - 0.6, this.between(lo, hi)); }
  get deep() { const [lo, hi] = Array.isArray(this.type.depth) ? this.type.depth : [this.D * 0.35, this.D * 0.55]; return Math.min(this.D - this.back - 0.3, this.between(lo, hi)); }
}

const FORMS = {
  range(b) {
    const w = b.span, d = b.deep, u = (b.W - w) * b.between(0.2, 0.8);
    b.part(u, b.back, w, d);
    if (b.D - b.back - d > 7 && b.rng.chance(0.5)) b.part(b.rng.chance(0.5) ? 0.4 : b.W - 3.4, b.D - 3.4, 3, 3, 'shed', { storeys: 1 });
    b.behind(b.back + d, 'yard', b.rng.int(0, 2));
  },
  round(b) {
    const d = Math.min(b.span, b.D - b.back - 0.5), u = b.W / 2, v = b.back + d / 2;
    b.round(u, v, d, 'main', { roof: 'cone' });
    if (b.D - v - d / 2 > 6 && b.rng.chance(0.4)) b.round(b.rng.chance(0.5) ? 2.2 : b.W - 2.2, b.D - 2.4, 3.6, 'shed', { storeys: 1 });
    b.behind(v + d / 2, 'yard', 1);
  },
  longhouse(b) {
    const w = b.span, d = b.deep, u = b.rng.chance(0.5) ? 1 : b.W - w - 1;
    b.part(u, b.back, w, d * 0.68, 'main', { ridge: 'v' });
    b.part(u, b.back + d * 0.68, w, d * 0.32, 'byre', { ridge: 'v', storeys: 1 });
    b.ground('yard', u > b.W / 2 ? 0 : u + w, b.back, b.W - w - 1, d);
    b.behind(b.back + d, 'garden', 1);
  },
  cottage(b) {
    const w = b.span, d = b.deep, u = (b.W - w) * b.between(0.15, 0.85);
    b.part(u, b.back, w, d, 'main', { ridge: 'u' });
    let end = b.back + d;
    if (b.rng.chance(0.4)) { const ww = w * b.between(0.35, 0.55), wd = b.between(2.4, 3.8); if (b.part(b.rng.chance(0.5) ? u : u + w - ww, end, ww, wd, 'rear', { storeys: 1 })) end += wd; }
    if (b.D - end > 6) b.part(b.rng.chance(0.5) ? 0.3 : b.W - 3.1, b.D - b.between(3.2, 4), 2.8, 2.8, 'shed', { storeys: 1 });
    b.behind(end, 'garden', b.rng.int(0, 3));
  },
  farm(b) {
    const { W, D, back } = b, hw = Math.min(W * 0.5, b.between(9, 14)), hd = b.between(5.5, 7.5), left = b.rng.chance(0.5);
    b.part(left ? 0.8 : W - hw - 0.8, back, hw, hd, 'main', { ridge: 'u' });
    const barnW = b.between(6.5, 8.5), barnD = Math.min(D * 0.45, b.between(11, 18));
    b.part(left ? W - barnW - 0.6 : 0.6, back + hd + 3, barnW, barnD, 'barn', { ridge: 'v', storeys: 1 });
    const byreW = Math.min(W * 0.55, b.between(10, 18)), byreV = back + hd + 3 + barnD + 1;
    b.part(left ? 0.6 : W - byreW - 0.6, byreV, byreW, b.between(4.5, 6), 'byre', { ridge: 'u', storeys: 1 });
    b.ground('yard', 0, back + hd, W, barnD + 4);
    const orchard = byreV + 7;
    if (D - orchard > 5) { b.ground('garden', 0, orchard, W, D - orchard); b.trees(1, orchard + 1, W - 2, D - orchard - 2, 8); }
  },
  burgage(b) {
    const { W, D, back, type } = b, d = b.deep, trade = type.use !== 'Residential';
    b.part(0, back, W, d, 'main', { ridge: 'u' });
    let v = back + d;
    // the plot runs back: a wing along one side, a yard, and sheds at the far end
    const left = b.rng.chance(0.5);
    if (D - v > 6 && b.rng.chance(trade ? 0.8 : 0.65)) {
      const ww = Math.min(W - 1.2, Math.max(2.6, W * b.between(0.4, 0.6))), wd = Math.min(D - v - 3, b.between(4, 9));
      b.part(left ? 0 : W - ww, v, ww, wd, 'wing', { ridge: 'v', storeys: Math.max(1, b.storeys - 1) });
      b.ground('yard', left ? ww : 0, v, W - ww, wd);
      v += wd;
    }
    if (D - v > 6.5) {
      const sd = b.between(3, trade ? 6 : 4.5), sw = trade ? W - b.between(0, 1.2) : W * b.between(0.45, 0.8);
      b.part(left ? W - sw : 0, D - sd, sw, sd, trade ? 'workshed' : 'shed', { storeys: 1, roof: b.roof === 'flat' ? 'flat' : 'gable' });
      if (type.id === 'bakery') b.round(left ? 1.6 : W - 1.6, D - sd - 1.8, 2.6, 'oven', { storeys: 1, roof: 'dome' });
      b.ground('yard', 0, v, W, 3);
      b.ground('garden', 0, v + 3, W, D - sd - v - 3);
      b.trees(0.5, v + 3, W - 1, D - sd - v - 4, 1);
    } else b.behind(v, 'yard');
  },
  terrace(b) {
    const { W, D, back } = b, d = b.deep, left = b.rng.chance(0.5);
    if (back > 1) b.ground('garden', 0, 0, W, back);
    b.part(0, back, W, d, 'main', { ridge: 'u' });
    let v = back + d;
    if (D - v > 5) { const ww = W * 0.55; b.part(left ? 0 : W - ww, v, ww, Math.min(3.8, D - v - 3), 'rear', { storeys: Math.max(1, b.storeys - 1) }); b.ground('yard', 0, v, W, 4); v += 4; }
    if (D - v > 4) { b.part(left ? W - 2.2 : 0, D - 2.4, 2.2, 2.4, 'shed', { storeys: 1 }); b.behind(v, 'garden', b.rng.chance(0.25) ? 1 : 0); }
  },
  tenement(b) {
    const { W, D, back } = b, d = b.deep;
    b.part(0, back, W, d, 'main', { ridge: 'u' });
    let v = back + d;
    if (D - v > 12) {
      const rd = Math.min(b.between(7, 9), D - v - 5), side = b.between(3.5, 5);
      b.part(0, D - rd, W, rd, 'rear', { ridge: 'u' });
      if (W > 12) b.part(b.rng.chance(0.5) ? 0 : W - side, v, side, D - rd - v, 'wing', { ridge: 'v' });
      b.ground('court', 0, v, W, D - rd - v);
    } else b.behind(v, 'court');
  },
  court(b) {
    const { W, D, back } = b, d = Math.min(D - back, Math.max(9, W * b.between(0.9, 1.4))), front = Math.min(4.8, d * 0.34), side = Math.min(4.2, W * 0.28);
    b.part(0, back, W, front, 'main', { ridge: 'u' });
    if (d - front > 3) {
      b.part(0, back + front, side, d - front, 'wing', { ridge: 'v' });
      if (W > 10) b.part(W - side, back + front, side, d - front, 'wing', { ridge: 'v', storeys: 1 });
      if (d - front > 8) { b.part(side, back + d - front * 0.8, W - 2 * side, front * 0.8, 'rear', { ridge: 'u', storeys: 1 }); }
      b.ground('court', side, back + front, W - 2 * side, d - front);
      b.trees(side + 0.5, back + front + 1, W - 2 * side - 1, d - front - 3, 1);
    }
    b.behind(back + d, 'garden', 2);
  },
  villa(b) {
    const { W, D, back } = b, w = b.span, d = b.deep, u = (W - w) / 2;
    b.ground('garden', 0, 0, W, back);
    b.trees(0, 1, u + 2, back - 1, 2); b.trees(W - u - 2, 1, u + 2, back - 1, 2);
    b.ground('paving', W / 2 - 1.5, 0, 3, back);
    b.part(u, back, w, d, 'main', { ridge: 'u' });
    const wing = Math.min(w * 0.3, b.between(4.5, 6.5)), long = Math.min(D - back - d - 6, b.between(5, 10)), two = b.wealth > 0.65 && w > 14;
    if (long > 3) {
      b.part(u, back + d, wing, long, 'wing', { ridge: 'v' });
      if (two) { b.part(u + w - wing, back + d, wing, long, 'wing', { ridge: 'v' }); b.ground('court', u + wing, back + d, w - 2 * wing, long); }
    }
    const v = back + d + Math.max(0, long);
    if (D - v > 8) b.part(b.rng.chance(0.5) ? 1 : W - 8, D - 5.5, 7, 4.8, 'stable', { storeys: 1 });
    b.ground('garden', 0, v, W, D - v);
    b.trees(1, v + 1, W - 2, D - v - 2, 7);
  },
  semi(b) {
    const { W, D, back, tl } = b, w = Math.max(4.5, W - b.between(2.4, 3.6)), d = b.deep, left = b.rng.chance(0.5), u = left ? 0 : W - w;
    b.ground('garden', 0, 0, W, back);
    b.part(u, back, w, d, 'main', { ridge: 'u' });
    if (b.rng.chance(0.4) && D - back - d > 6) b.part(left ? 0 : W - w * 0.5, back + d, w * 0.5, b.between(2.5, 4), 'rear', { storeys: 1 });
    const side = W - w;
    if (side > 2.2) { b.ground('paving', left ? w : 0, 0, side, back + d * 0.6); if (tl >= 3 && b.rng.chance(0.5)) b.part(left ? W - Math.min(side, 3) : 0, back + 1.5, Math.min(side, 3), 5.5, 'garage', { storeys: 1, roof: 'flat' }); }
    b.behind(back + d, 'garden', b.rng.int(0, 3));
  },
  suburban(b) {
    const { W, D, back, tl } = b, w = Math.min(b.span, W - 4.2), d = b.deep, left = b.rng.chance(0.5), u = left ? 1 : W - w - 1;
    b.ground('garden', 0, 0, W, back);
    b.part(u, back, w, d, 'main', { ridge: 'u' });
    const gu = left ? u + w : u - 3.2;
    if (tl >= 3 && b.rng.chance(0.75)) { b.part(gu, back + 0.8, 3.2, 6, 'garage', { storeys: 1, roof: b.rng.chance(0.5) ? 'flat' : 'gable' }); b.ground('paving', gu, 0, 3.2, back + 0.8); }
    if (b.rng.chance(0.35)) b.part(u + w * b.between(0.2, 0.5), back + d, w * 0.4, b.between(2.5, 4), 'rear', { storeys: 1, roof: 'flat' });
    if (D - back - d > 9 && b.rng.chance(0.4)) b.part(left ? W - 3.6 : 0.6, D - 3.6, 3, 3, 'shed', { storeys: 1 });
    b.behind(back + d, 'garden', b.rng.int(1, 4));
    b.trees(0, 0.5, W, back - 1, 1);
  },
  slab(b) {
    const { W, D, back } = b, w = Math.min(W - 1.5, b.between(26, 48)), d = Math.min(b.deep, D - back), u = (W - w) / 2;
    b.ground('paving', 0, 0, W, back);
    b.part(u, back, w, d, 'main', { ridge: 'u' });
    if (D - back - 2 * d > 12) { b.part(u, D - d - 1, w, d, 'main', { ridge: 'u' }); b.ground('paving', 0, back + d, W, 6); b.ground('garden', 0, back + d + 6, W, D - 2 * d - back - 7); b.trees(0, back + d + 7, W, D - 2 * d - back - 9, 4); }
    else b.behind(back + d, 'paving', 0);
  },
  perimeter(b) {
    const { W, D, back } = b, t = Math.min(12, D * 0.3, W * 0.28), d = D - back;
    b.part(0, back, W, t, 'main', { ridge: 'u' });
    b.part(0, back + t, t, d - t, 'wing', { ridge: 'v' });
    b.part(W - t, back + t, t, d - t, 'wing', { ridge: 'v' });
    if (d > 2.6 * t) b.part(t, D - t, W - 2 * t, t, 'rear', { ridge: 'u' });
    b.ground('garden', t, back + t, W - 2 * t, d - 2 * t);
    b.trees(t + 1, back + t + 1, W - 2 * t - 2, d - 2 * t - 2, 5);
  },
  tower(b) {
    const { W, D } = b, s = Math.min(W - 4, D - 4, b.between(20, 30)), u = (W - s) / 2, v = (D - s) / 2;
    b.ground('paving', 0, 0, W, D);
    if (b.rng.chance(0.35)) b.round(W / 2, D / 2, s, 'main', { roof: 'flat' });
    else b.part(u, v, s, s, 'main', { roof: 'flat' });
    b.trees(0, 0, W, D, 4);
  },
  module(b) {
    const { W, D, back } = b, d = Math.min(W - 1, D - back - 1, b.between(7, 11)), n = Math.max(1, Math.min(3, Math.floor((D - back) / (d + 2.5))));
    b.ground('paving', 0, 0, W, D);
    for (let k = 0; k < n; k++) {
      const v = back + k * (d + 2.5);
      if (b.rng.chance(0.6)) b.round(W / 2, v + d / 2, d, k ? 'rear' : 'main', { roof: 'dome' });
      else b.part((W - d) / 2, v, d, d * 0.85, k ? 'rear' : 'main', { roof: 'dome' });
      if (k) b.part(W / 2 - 0.9, v - 2.6, 1.8, 2.7, 'link', { roof: 'flat', storeys: 1 });
    }
  },
  works(b) {
    const { W, D, back, type, rng } = b, w = Math.min(W - 0.8, b.between(W * 0.7, W)), d = Math.min(D - back - 1, Math.max(6, D * b.between(0.45, 0.62))), u = rng.chance(0.5) ? 0.4 : W - w - 0.4;
    if (back > 2) b.ground('paving', 0, 0, W, back);
    b.part(u, back, w, d, 'main', { ridge: w > d ? 'u' : 'v' });
    for (let k = 0; k < (type.chimneys ?? 0) && b.tl <= 3; k++) b.round(u + 1.4 + k * 2.6, back + d + 1.3, 2, 'chimney', { roof: 'flat', storeys: b.storeys + 2 });
    const v = back + d + (type.chimneys ? 2.8 : 0), kind = type.yard ?? 'yard';
    if (D - v > 5) {
      b.ground(kind, 0, v, W, D - v);
      if (rng.chance(0.55)) b.part(rng.chance(0.5) ? 0 : W - w * 0.4, D - 4, w * 0.4, 4, 'shed', { storeys: 1 });
    }
  },
  hall(b) {
    const { W, D, back } = b;
    b.ground('paving', 0, 0, W, back);
    b.part(1, back, W - 2, D - back - 1, 'main', { roof: 'flat' });
  },
  inn(b) {
    const { W, D, back } = b, front = Math.min(8.5, D * 0.3), side = Math.min(6.5, W * 0.3), left = b.rng.chance(0.5);
    b.part(0, back, W, front, 'main', { ridge: 'u' });
    b.part(left ? 0 : W - side, back + front, side, D - back - front - 6, 'wing', { ridge: 'v' });
    b.part(0, D - 5.5, W, 5.5, 'stable', { ridge: 'u', storeys: 1 });
    b.ground('yard', left ? side : 0, back + front, W - side, D - back - front - 5.5);
  },
  shrine(b) {
    const { W, D, back } = b, s = Math.min(W - 1.5, D - back - 1, b.between(3.5, 6));
    b.ground('garden', 0, 0, W, D);
    b.ground('paving', W / 2 - 0.8, 0, 1.6, back);
    if (b.rng.chance(0.3)) b.round(W / 2, back + s / 2, s, 'main'); else b.part((W - s) / 2, back, s, s, 'main', { roof: 'hip' });
    b.trees(0.5, back + s, W - 1, D - back - s, 2);
  },
  temple(b) {
    const { W, D, back, templePlan: plan, rng } = b, h = D - back, cx = W / 2;
    if (plan === 'domed') {
      const s = Math.min(W - 4, h * 0.55), v = D - s - 1;
      b.ground('court', 0, back, W, v - back);
      b.part(cx - s / 2, v, s, s, 'main', { roof: 'dome' });
      b.part(0, back, W, 3.2, 'range', { roof: 'flat', storeys: 1 });
      b.round(2.4, v + 2.4, 4.2, 'tower', { storeys: b.storeys + 4 });
      if (W > 26) b.round(W - 2.4, v + 2.4, 4.2, 'tower', { storeys: b.storeys + 4 });
      return;
    }
    b.ground('grave', 0, 0, W, D);
    b.ground('paving', cx - 2, 0, 4, back);
    if (plan === 'round') {
      const d = Math.min(W - 3, h - 8);
      b.round(cx, back + 6 + d / 2, d, 'main', { roof: 'dome' });
      b.part(cx - d * 0.25, back, d * 0.5, 7.5, 'porch', { ridge: 'v' });
    } else if (plan === 'tiered') {
      const s = Math.min(W * 0.6, h * 0.45);
      b.part(cx - s / 2, back, s, s, 'main', { roof: 'hip' });
      const t = Math.min(W * 0.34, h * 0.28);
      b.part(cx - t / 2, D - t - 1, t, t, 'tower', { roof: 'hip', storeys: b.storeys + 3 });
    } else if (plan === 'court') {
      const t = 4;
      b.ground('court', t, back + t, W - 2 * t, h - 2 * t);
      b.part(0, back, W, t, 'range', { ridge: 'u', storeys: 1 });
      b.part(0, back + t, t, h - t, 'wing', { ridge: 'v', storeys: 1 });
      b.part(W - t, back + t, t, h - t, 'wing', { ridge: 'v', storeys: 1 });
      const s = Math.min(W * 0.45, h * 0.32);
      b.part(cx - s / 2, D - s - 1, s, s, 'main', { roof: 'hip' });
    } else {
      // a nave with aisles, crossing arms, an apse and a tower at the west door
      const nave = Math.min(W * 0.36, 16), tower = Math.min(nave * 0.75, 9), apse = nave * 0.8, len = h - tower - apse * 0.55 - 1;
      b.part(cx - tower / 2, back, tower, tower, 'tower', { roof: 'cone', storeys: b.storeys + 3 });
      b.part(cx - nave / 2, back + tower, nave, len, 'main', { ridge: 'v' });
      if (len > 18 && W > nave * 1.7) {
        b.part(cx - nave * 0.85, back + tower + 2, nave * 0.36, len * 0.55, 'aisle', { ridge: 'v', storeys: 1 });
        b.part(cx + nave * 0.49, back + tower + 2, nave * 0.36, len * 0.55, 'aisle', { ridge: 'v', storeys: 1 });
        const arm = Math.min(W - 2, nave * 2.3);
        b.part(cx - arm / 2, back + tower + len * 0.64, arm, nave * 0.62, 'transept', { ridge: 'u' });
      }
      b.round(cx, back + tower + len, apse, 'apse', { roof: 'cone' });
    }
    if (rng.chance(0.5)) b.part(0.5, D - 6, 5, 5, 'house', { storeys: 1 });
    b.trees(0, 0, W, D, 5);
  },
  cloister(b) {
    const { W, D, back } = b, s = Math.min(W, D - back), t = Math.min(8, s * 0.18), u = (W - s) / 2;
    b.ground('garden', 0, 0, W, D);
    b.part(u, back, s, t * 1.4, 'main', { ridge: 'u' });
    b.round(u + s - t * 0.7, back + t * 0.7, t * 1.3, 'apse');
    b.part(u, back + t * 1.4, t, s - t * 2.4, 'wing', { ridge: 'v' });
    b.part(u + s - t, back + t * 1.4, t, s - t * 2.4, 'wing', { ridge: 'v' });
    b.part(u, back + s - t, s, t, 'rear', { ridge: 'u' });
    b.ground('court', u + t, back + t * 1.4, s - 2 * t, s - t * 2.4);
    b.trees(0, 0, W, D, 6);
  },
  civic(b) {
    const { W, D, back } = b, w = W - 2, d = Math.min(D - back - 4, Math.max(8, D * 0.45)), t = Math.min(9, w * 0.22);
    b.ground('paving', 0, 0, W, back);
    b.part(1, back, w, d, 'main', { ridge: 'u' });
    b.part(W / 2 - w * 0.15, Math.max(0, back - 2.4), w * 0.3, 2.4, 'porch', { roof: 'gable', ridge: 'v', storeys: 1 });
    if (D - back - d > 8) { b.part(1, back + d, t, D - back - d - 1, 'wing', { ridge: 'v' }); b.part(W - 1 - t, back + d, t, D - back - d - 1, 'wing', { ridge: 'v' }); b.ground('court', 1 + t, back + d, w - 2 * t, D - back - d - 1); }
    if (b.type.id === 'hall' && w > 22) b.part(W / 2 - 3, back + 1, 6, 6, 'tower', { roof: 'cone', storeys: b.storeys + 2 });
  },
  office(b) {
    const { W, D, back, storeys } = b;
    b.ground('paving', 0, 0, W, D);
    if (storeys >= 8) { const s = Math.min(W - 3, D - back - 3, 32); b.part((W - s) / 2, back + 1, s, s, 'main', { roof: 'flat' }); if (D - back - s > 12) b.part(1, D - 9, W - 2, 8, 'rear', { roof: 'flat', storeys: 2 }); }
    else b.part(0, back, W, Math.min(D - back, 16), 'main', { ridge: 'u' });
  },
  school(b) {
    const { W, D, back } = b, t = Math.min(9.5, W * 0.3);
    b.ground('play', 0, 0, W, D);
    b.part(1, back, W - 2, t, 'main', { ridge: 'u' });
    b.part(1, back + t, t, Math.min(D - back - t - 2, D * 0.45), 'wing', { ridge: 'v' });
    if (W > 34) b.part(W - 1 - t, back + t, t, Math.min(D - back - t - 2, D * 0.45), 'wing', { ridge: 'v' });
    b.trees(0, D - 6, W, 5, 4);
  },
  hblock(b) {
    const { W, D, back } = b, t = Math.min(13, W * 0.24), d = D - back - 1;
    b.ground('garden', 0, 0, W, D);
    b.ground('paving', t, 0, W - 2 * t, back + d * 0.35);
    b.part(1, back, t, d, 'wing', { ridge: 'v' });
    b.part(W - 1 - t, back, t, d, 'wing', { ridge: 'v' });
    b.part(1 + t, back + d * 0.4, W - 2 - 2 * t, Math.min(14, d * 0.26), 'main', { ridge: 'u' });
    b.trees(0, D - 5, W, 4, 5);
  },
  baths(b) {
    const { W, D, back } = b, d = Math.min(W - 2, (D - back) * 0.55);
    b.part(0.5, back, W - 1, Math.max(5, D - back - d - 1), 'main', { ridge: 'u' });
    b.round(W / 2, D - d / 2 - 0.5, d, 'main', { roof: 'dome' });
  },
  arena(b) {
    const { W, D, back } = b, d = Math.min(W - 1, D - back - 1);
    b.ground('paving', 0, 0, W, D);
    b.round(W / 2, back + d / 2, d, 'arena', { roof: 'none' });
    b.ground('court', W / 2 - d * 0.27, back + d * 0.23, d * 0.54, d * 0.54);
  },
  watch(b) {
    const { W, D, back } = b, s = Math.min(6.5, W - 2, D - back - 2);
    b.part((W - s) / 2, back, s, s, 'tower', { roof: b.tl <= 2 ? 'cone' : 'flat', storeys: b.storeys + 1 });
    if (D - back - s > 6) { b.part(0.5, back + s + 1, W - 1, Math.min(7, D - back - s - 2), 'main', { ridge: 'u', storeys: 1 }); }
    b.behind(back + s + 8, 'yard');
  },
  parade(b) {
    const { W, D, back } = b, t = Math.min(9, W * 0.2);
    b.ground('yard', 0, 0, W, D);
    b.part(0.5, back, t, D - back - 1, 'main', { ridge: 'v' });
    b.part(W - 0.5 - t, back, t, D - back - 1, 'main', { ridge: 'v' });
    b.part(t + 3, D - t - 0.5, W - 2 * t - 6, t, 'rear', { ridge: 'u' });
    if (W > 40) b.part(W / 2 - 5, back, 10, 6, 'house', { ridge: 'u' });
  },
  keep(b) {
    const { W, D, back } = b, s = Math.min(W, D - back) - 1, u = (W - s) / 2, v = back + 0.5, t = 5.6, wall = 1.8;
    b.ground('yard', u, v, s, s);
    b.part(u + t / 2, v + t / 2 - wall / 2, s - t, wall, 'curtain', { roof: 'flat', storeys: 2 });
    b.part(u + t / 2, v + s - t / 2 - wall / 2, s - t, wall, 'curtain', { roof: 'flat', storeys: 2 });
    b.part(u + t / 2 - wall / 2, v + t / 2, wall, s - t, 'curtain', { roof: 'flat', storeys: 2 });
    b.part(u + s - t / 2 - wall / 2, v + t / 2, wall, s - t, 'curtain', { roof: 'flat', storeys: 2 });
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) b.round(u + t / 2 + x * (s - t), v + t / 2 + y * (s - t), t, 'tower', { storeys: b.storeys });
    const k = s * 0.36;
    b.part(u + s / 2 - k / 2, v + s * 0.52, k, k, 'main', { roof: 'hip', storeys: b.storeys + 1 });
  },
  well(b) {
    b.ground('paving', 0, 0, b.W, b.D);
    b.round(b.W / 2, b.D / 2, Math.min(2.6, b.W - 0.8, b.D - 0.8), 'main', { roof: 'cone', storeys: 1 });
  },
  tanks(b) {
    const { W, D, back, rng } = b, d = Math.min(W * 0.4, (D - back) * 0.42);
    b.ground('paving', 0, 0, W, D);
    for (const [x, y] of [[0.27, 0.28], [0.73, 0.28], [0.27, 0.72], [0.73, 0.72]]) if (rng.chance(0.8)) b.round(W * x, back + (D - back) * y, d, 'tank', { roof: 'flat', storeys: 1 });
    b.part(W / 2 - 4, back, 8, 6, 'main', { ridge: 'u', storeys: 1 });
  },
  granary(b) {
    const { W, D, back } = b;
    b.ground('yard', 0, 0, W, D);
    if (b.tl >= 3) { const d = Math.min((W - 2) / 2, 8); for (let k = 0; k < 2; k++) b.round(1 + d / 2 + k * d, back + d / 2, d, 'main', { roof: 'dome' }); b.part(1, back + d + 2, W - 2, Math.min(9, D - back - d - 3), 'shed', { storeys: 1 }); }
    else b.part(1, back, W - 2, Math.min(D - back - 1, W * 1.1), 'main', { ridge: 'v' });
  },
  mill(b) {
    const { W, D, back } = b, w = Math.min(W - 4, 11), d = Math.min((D - back) * 0.5, 13);
    b.ground(b.type.yard ?? 'yard', 0, 0, W, D);
    b.part((W - w) / 2, back, w, d, 'main', { ridge: 'v' });
    b.part((W + w) / 2, back + d * 0.25, 1.6, d * 0.5, 'wheel', { roof: 'none', storeys: 1 });
    if (D - back - d > 8) b.part(1, back + d + 2, W - 2, Math.min(7, D - back - d - 3), 'shed', { storeys: 1 });
  },
  windmill(b) {
    const d = Math.min(8, b.W - 4, b.D - 4);
    b.ground('yard', 0, 0, b.W, b.D);
    b.round(b.W / 2, b.D / 2, d, 'main', { roof: 'cone' });
    b.yard.push({ kind: 'sails', u: b.W / 2, v: b.D / 2, r: d * 0.95 });
  },
  plant(b) {
    const { W, D, back, rng, type } = b, w = W * 0.62, d = (D - back) * 0.5;
    b.ground('yard', 0, 0, W, D);
    b.part(1, back, w, d, 'main', { ridge: 'u' });
    b.part(w + 3, back, W - w - 4, d * 0.6, 'wing', { roof: 'flat' });
    for (let k = 0; k < (type.chimneys ?? 1); k++) b.round(w + 5 + k * 4.5, back + d * 0.82, 3.4, 'chimney', { roof: 'flat', storeys: b.storeys + 4 });
    for (let k = 0; k < 3; k++) if (rng.chance(0.7)) b.round(W * (0.2 + 0.3 * k), D - (D - back - d) * 0.45, Math.min(9, (D - back - d) * 0.6), 'tank', { roof: 'flat', storeys: 1 });
  },
  factory(b) {
    const { W, D, back, tl, type } = b, office = Math.min(8, (D - back) * 0.18), d = (D - back - office) * 0.68;
    b.ground('yard', 0, 0, W, D);
    b.part(1, back, Math.min(W * 0.55, 24), office, 'office', { ridge: 'u', storeys: Math.min(3, b.storeys + 1) });
    b.part(1, back + office, W - 2, d, 'main', { roof: tl >= 2 ? 'saw' : 'gable', ridge: 'u' });
    for (let k = 0; k < (type.chimneys ?? 1) && tl <= 3; k++) b.round(W - 3.5 - k * 5, back + office + d + 2.8, 3.6, 'chimney', { roof: 'flat', storeys: b.storeys + 5 });
    if (D - back - office - d > 8) b.part(1, D - 7, W * 0.5, 6, 'shed', { storeys: 1 });
  },
  mine(b) {
    const { W, D, back, rng } = b;
    b.ground('spoil', 0, 0, W, D);
    b.part(W * 0.18, back + 4, 7, 7, 'headframe', { roof: 'none', storeys: 5 });
    b.part(W * 0.18 + 10, back + 3, 12, 9, 'main', { ridge: 'u' });
    b.part(W * 0.55, back + (D - back) * 0.45, W * 0.38, 9, 'shed', { ridge: 'u', storeys: 1 });
    if (rng.chance(0.6)) b.part(2, D - 11, 14, 8, 'shed', { ridge: 'u', storeys: 1 });
  },
  pens(b) {
    const { W, D, back } = b, nx = Math.max(1, Math.round(W / 11)), ny = Math.max(1, Math.round((D - back - 8) / 12));
    b.part(1, back, Math.min(W - 2, 12), 6, 'main', { ridge: 'u', storeys: 1 });
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) b.ground('pen', (i * W) / nx + 0.4, back + 8 + (j * (D - back - 8)) / ny + 0.4, W / nx - 0.8, (D - back - 8) / ny - 0.8);
  },
  scrap(b) {
    const { W, D, back } = b;
    b.ground('scrap', 0, 0, W, D);
    b.part(1, back, Math.min(14, W - 2), 8, 'main', { ridge: 'u', storeys: 1 });
  },
  mast(b) {
    b.ground('yard', 0, 0, b.W, b.D);
    b.part(1, b.back, 5, 4, 'main', { storeys: 1 });
    b.round(b.W * 0.62, b.D * 0.62, 2.4, 'mast', { roof: 'flat', storeys: 12 });
  },
  ruin(b) {
    const { W, D, rng } = b;
    b.ground('scrap', 0, 0, W, D);
    for (let k = 0; k < 6; k++) {
      const long = b.between(5, 14), flat = rng.chance(0.5);
      b.part(b.between(1, W - 6), b.between(1, D - 6), flat ? long : 1.6, flat ? 1.6 : long, k ? 'wall' : 'main', { roof: 'none', storeys: 1 });
    }
    b.round(b.between(5, W - 5), b.between(5, D - 5), 7, 'tower', { roof: 'none', storeys: 2 });
  },
};

/**
 * Build a type on a plot.
 * @param {Plot} plot
 * @returns {{parts:object[], yard:object[]}}
 */
export function shape(plot) {
  const b = new Build(plot);
  FORMS[plot.type.form](b);
  return { parts: b.parts, yard: b.yard };
}

export const FORM_NAMES = Object.keys(FORMS);
