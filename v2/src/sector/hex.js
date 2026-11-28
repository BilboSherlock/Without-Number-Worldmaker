/** SWN sector hex geometry: 8 columns × 10 rows, odd-q offset (odd columns shoved down), hexes named CCRR. */

export const COLS = 8;
export const ROWS = 10;

export const hexId = (col, row) => `${String(col).padStart(2, '0')}${String(row).padStart(2, '0')}`;

/** Parse a four-digit hex ("0306"); spreadsheets drop leading zeros so 1–3 digits are padded. Returns '' when invalid. */
export function parseHex(v) {
  let h = String(v ?? '').trim();
  if (/^\d{1,4}$/.test(h)) h = h.padStart(4, '0');
  return /^\d{4}$/.test(h) ? h : '';
}

export const hexCol = (id) => parseInt(id.slice(0, 2), 10);
export const hexRow = (id) => parseInt(id.slice(2, 4), 10);

function cube(col, row) {
  const x = col, z = row - (col - (col & 1)) / 2;
  return [x, -x - z, z];
}

/** Hex distance in jumps between two {col,row} positions. */
export function hexDistance(a, b) {
  const A = cube(a.col, a.row), B = cube(b.col, b.row);
  return Math.max(Math.abs(A[0] - B[0]), Math.abs(A[1] - B[1]), Math.abs(A[2] - B[2]));
}

/** Pixel centre of a hex (pointy-top is not SWN's; the sector map uses flat-top, odd columns lowered). */
export function hexCentre(col, row, size) {
  const w = size * 2, h = Math.sqrt(3) * size;
  return { x: size + col * w * 0.75, y: h / 2 + row * h + (col & 1 ? h / 2 : 0) };
}

/** Which hex contains pixel (x, y)? Returns {col,row} or null outside the sector. */
export function hexAt(x, y, size) {
  const best = { d: Infinity, col: -1, row: -1 };
  const approxCol = Math.round((x - size) / (size * 1.5));
  for (let col = Math.max(0, approxCol - 1); col <= Math.min(COLS - 1, approxCol + 1); col++) {
    const h = Math.sqrt(3) * size;
    const approxRow = Math.round((y - h / 2 - (col & 1 ? h / 2 : 0)) / h);
    for (let row = Math.max(0, approxRow - 1); row <= Math.min(ROWS - 1, approxRow + 1); row++) {
      const c = hexCentre(col, row, size), d = (c.x - x) ** 2 + (c.y - y) ** 2;
      if (d < best.d) { best.d = d; best.col = col; best.row = row; }
    }
  }
  return best.d <= size * size ? { col: best.col, row: best.row } : null;
}

/** Corner points of a flat-top hex. */
export function hexCorners(cx, cy, size) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    pts.push([cx + size * Math.cos(a), cy + size * Math.sin(a)]);
  }
  return pts;
}

/** Sector canvas extent for a given hex size. */
export function sectorExtent(size) {
  const h = Math.sqrt(3) * size;
  return { width: size * 2 + (COLS - 1) * size * 1.5, height: h * ROWS + h / 2 };
}
