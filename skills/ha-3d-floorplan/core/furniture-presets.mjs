/**
 * 37 款原创 MIT 参数化暖极简家具、全屋定制柜体与家电三维网格预设（纯 JS 零外部依赖）。
 *
 * 标准局部朝向 (`rot_deg = 0`):
 *   - 家具背面靠北 (`-Z`, `-depth/2`)；
 *   - 家具正面（柜门、坐垫、床尾、电视屏幕、空调出风口）朝南 (`+Z`, `+depth/2`)；
 *   - 可选 `mirror: true` 沿局部 `X -> -X` 镜像并翻转三角面绕序以保持朝外法线。
 */

export class MeshAccumulator {
  constructor() {
    /** @type {Map<string, { positions: number[], normals: number[], facades: number[], indices: number[] }>} */
    this.buckets = new Map();
    /** @type {number} 外立面索引 (0..15)，室内/地面/家具为 -1 */
    this.currentFacade = -1;
  }

  bucket(materialKey) {
    let b = this.buckets.get(materialKey);
    if (!b) {
      b = { positions: [], normals: [], facades: [], indices: [] };
      this.buckets.set(materialKey, b);
    }
    return b;
  }

  pushVertex(materialKey, px, py, pz, nx, ny, nz, facadeOverride = undefined) {
    const b = this.bucket(materialKey);
    b.positions.push(px, py, pz);
    b.normals.push(nx, ny, nz);
    b.facades.push(facadeOverride !== undefined ? facadeOverride : this.currentFacade);
  }

  addBox(materialKey, cx, cy, cz, sx, sy, sz, transform = null) {
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const faces = [
      { n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
      { n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
      { n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
      { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
      { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
      { n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] }
    ];

    const b = this.bucket(materialKey);
    const mirrored = Boolean(transform?.mirror);
    for (const face of faces) {
      const base = b.positions.length / 3;
      const tn = transformNormal(face.n, transform);
      for (const [vx, vy, vz] of face.v) {
        const tp = transformPoint([cx + vx, cy + vy, cz + vz], transform);
        b.positions.push(tp[0], tp[1], tp[2]);
        b.normals.push(tn[0], tn[1], tn[2]);
        b.facades.push(this.currentFacade);
      }
      if (mirrored) {
        b.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      } else {
        b.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  }

  addCylinder(materialKey, cx, y0, y1, cz, rBottom, rTop = rBottom, segs = 12, transform = null) {
    const b = this.bucket(materialKey);
    const mirrored = Boolean(transform?.mirror);
    const tau = Math.PI * 2;
    const h = y1 - y0;
    const slopeY = (rBottom - rTop) / Math.max(1e-5, h);

    const sideBase = b.positions.length / 3;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * tau;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nl = Math.hypot(1, slopeY);
      const tn = transformNormal([ca / nl, slopeY / nl, sa / nl], transform);
      const pBot = transformPoint([cx + rBottom * ca, y0, cz + rBottom * sa], transform);
      const pTop = transformPoint([cx + rTop * ca, y1, cz + rTop * sa], transform);
      b.positions.push(pBot[0], pBot[1], pBot[2], pTop[0], pTop[1], pTop[2]);
      b.normals.push(tn[0], tn[1], tn[2], tn[0], tn[1], tn[2]);
      b.facades.push(this.currentFacade, this.currentFacade);
    }
    for (let i = 0; i < segs; i++) {
      const k = sideBase + i * 2;
      if (mirrored) {
        b.indices.push(k, k + 3, k + 1, k, k + 2, k + 3);
      } else {
        b.indices.push(k, k + 1, k + 3, k, k + 3, k + 2);
      }
    }

    if (rTop > 1e-4) {
      const topCenterIdx = b.positions.length / 3;
      const nUp = transformNormal([0, 1, 0], transform);
      const cTop = transformPoint([cx, y1, cz], transform);
      b.positions.push(cTop[0], cTop[1], cTop[2]);
      b.normals.push(nUp[0], nUp[1], nUp[2]);
      b.facades.push(this.currentFacade);
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * tau;
        const p = transformPoint([cx + rTop * Math.cos(a), y1, cz + rTop * Math.sin(a)], transform);
        b.positions.push(p[0], p[1], p[2]);
        b.normals.push(nUp[0], nUp[1], nUp[2]);
        b.facades.push(this.currentFacade);
      }
      for (let i = 0; i < segs; i++) {
        if (mirrored) {
          b.indices.push(topCenterIdx, topCenterIdx + 1 + i, topCenterIdx + 1 + i + 1);
        } else {
          b.indices.push(topCenterIdx, topCenterIdx + 1 + i + 1, topCenterIdx + 1 + i);
        }
      }
    }

    if (rBottom > 1e-4) {
      const botCenterIdx = b.positions.length / 3;
      const nDown = transformNormal([0, -1, 0], transform);
      const cBot = transformPoint([cx, y0, cz], transform);
      b.positions.push(cBot[0], cBot[1], cBot[2]);
      b.normals.push(nDown[0], nDown[1], nDown[2]);
      b.facades.push(this.currentFacade);
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * tau;
        const p = transformPoint([cx + rBottom * Math.cos(a), y0, cz + rBottom * Math.sin(a)], transform);
        b.positions.push(p[0], p[1], p[2]);
        b.normals.push(nDown[0], nDown[1], nDown[2]);
        b.facades.push(this.currentFacade);
      }
      for (let i = 0; i < segs; i++) {
        if (mirrored) {
          b.indices.push(botCenterIdx, botCenterIdx + 1 + i + 1, botCenterIdx + 1 + i);
        } else {
          b.indices.push(botCenterIdx, botCenterIdx + 1 + i, botCenterIdx + 1 + i + 1);
        }
      }
    }
  }

  addQuad(materialKey, p0, p1, p2, p3, transform = null, doubleSided = false) {
    const rawPts = transform?.mirror
      ? [
          transformPoint(p0, transform),
          transformPoint(p3, transform),
          transformPoint(p2, transform),
          transformPoint(p1, transform)
        ]
      : [
          transformPoint(p0, transform),
          transformPoint(p1, transform),
          transformPoint(p2, transform),
          transformPoint(p3, transform)
        ];
    const [tp0, tp1, tp2, tp3] = rawPts;
    const ux = tp1[0] - tp0[0];
    const uy = tp1[1] - tp0[1];
    const uz = tp1[2] - tp0[2];
    const vx = tp2[0] - tp0[0];
    const vy = tp2[1] - tp0[1];
    const vz = tp2[2] - tp0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;

    const b = this.bucket(materialKey);
    const base = b.positions.length / 3;
    for (const pt of [tp0, tp1, tp2, tp3]) {
      b.positions.push(pt[0], pt[1], pt[2]);
      b.normals.push(nx, ny, nz);
      b.facades.push(this.currentFacade);
    }
    b.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);

    if (doubleSided) {
      const rBase = b.positions.length / 3;
      for (const pt of [tp0, tp3, tp2, tp1]) {
        b.positions.push(pt[0], pt[1], pt[2]);
        b.normals.push(-nx, -ny, -nz);
        b.facades.push(this.currentFacade);
      }
      b.indices.push(rBase, rBase + 1, rBase + 2, rBase, rBase + 2, rBase + 3);
    }
  }
}

export function createPlacementTransform(x, yElev, z, rotDeg = 0, mirror = false) {
  const rad = (rotDeg * Math.PI) / 180;
  return {
    tx: x,
    ty: yElev,
    tz: z,
    cos: Math.cos(rad),
    sin: Math.sin(rad),
    mirror: Boolean(mirror)
  };
}

function transformPoint([lx, ly, lz], t) {
  if (!t) return [lx, ly, lz];
  const mx = t.mirror ? -lx : lx;
  return [
    t.tx + mx * t.cos - lz * t.sin,
    t.ty + ly,
    t.tz + mx * t.sin + lz * t.cos
  ];
}

function transformNormal([nx, ny, nz], t) {
  if (!t) return [nx, ny, nz];
  const mnx = t.mirror ? -nx : nx;
  return [mnx * t.cos - nz * t.sin, ny, mnx * t.sin + nz * t.cos];
}

function addFourLegs(acc, mat, w, d, legY0, legY1, rBot, rTop, insetX = 0.08, insetZ = 0.08, tf = null) {
  const xOff = Math.max(0.04, w * 0.5 - insetX);
  const zOff = Math.max(0.04, d * 0.5 - insetZ);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      acc.addCylinder(mat, sx * xOff, legY0, legY1, sz * zOff, rBot, rTop, 8, tf);
    }
  }
}

export function buildFurniturePreset(acc, item) {
  const { preset, x, y, elevation = 0, rot_deg = 0, width: w, depth: d, height: h, mirror = false } = item;
  const tf = createPlacementTransform(x, elevation, y, rot_deg, Boolean(mirror));

  switch (preset) {
    case 'sofa_3seat': {
      addFourLegs(acc, 'furn_walnut', w, d, 0, 0.1, 0.02, 0.028, 0.12, 0.12, tf);
      acc.addBox('furn_walnut', 0, 0.125, 0, w - 0.04, 0.05, d - 0.04, tf);
      acc.addBox('furn_linen', 0, 0.23, 0.03, w - 0.24, 0.16, d - 0.14, tf);
      const seatW = (w - 0.28) / 3;
      for (let i = 0; i < 3; i++) {
        const cx = (-1 + i) * (seatW + 0.015);
        acc.addBox('furn_linen_light', cx, 0.36, 0.05, seatW - 0.015, 0.12, d - 0.22, tf);
        acc.addBox('furn_linen_light', cx, 0.61, -d * 0.5 + 0.21, seatW - 0.02, 0.36, 0.16, tf);
      }
      acc.addBox('furn_linen', 0, 0.49, -d * 0.5 + 0.08, w - 0.04, 0.66, 0.14, tf);
      acc.addBox('furn_linen', -w * 0.5 + 0.08, 0.39, 0.02, 0.14, 0.48, d - 0.08, tf);
      acc.addBox('furn_linen', w * 0.5 - 0.08, 0.39, 0.02, 0.14, 0.48, d - 0.08, tf);
      acc.addBox('furn_terracotta', -w * 0.5 + 0.26, 0.52, -0.04, 0.26, 0.24, 0.12, tf);
      acc.addBox('furn_sage', w * 0.5 - 0.26, 0.52, -0.04, 0.26, 0.24, 0.12, tf);
      break;
    }

    case 'sofa_l_shape': {
      const mainD = Math.min(0.94, d * 0.58);
      const chaiseW = Math.min(0.96, w * 0.36);
      const zBack = -d * 0.5;
      acc.addBox('furn_walnut', 0, 0.09, zBack + mainD * 0.5, w - 0.04, 0.05, mainD - 0.04, tf);
      acc.addBox('furn_linen', 0, 0.24, zBack + mainD * 0.5, w - 0.06, 0.24, mainD - 0.06, tf);
      acc.addBox('furn_linen_light', -chaiseW * 0.5, 0.39, zBack + mainD * 0.5 + 0.05, w - chaiseW - 0.2, 0.11, mainD - 0.22, tf);
      acc.addBox('furn_linen', 0, 0.54, zBack + 0.08, w - 0.04, 0.56, 0.15, tf);
      acc.addBox('furn_linen', -w * 0.5 + 0.08, 0.4, zBack + mainD * 0.5, 0.15, 0.46, mainD - 0.04, tf);
      const cx = w * 0.5 - chaiseW * 0.5;
      acc.addBox('furn_walnut', cx, 0.09, 0, chaiseW - 0.04, 0.05, d - 0.06, tf);
      acc.addBox('furn_linen', cx, 0.24, 0, chaiseW - 0.06, 0.24, d - 0.08, tf);
      acc.addBox('furn_linen_light', cx - 0.03, 0.39, 0.06, chaiseW - 0.16, 0.11, d - 0.24, tf);
      acc.addBox('furn_linen', w * 0.5 - 0.07, 0.4, -0.08, 0.14, 0.46, d * 0.72, tf);
      addFourLegs(acc, 'furn_walnut', w, d, 0, 0.07, 0.022, 0.028, 0.14, 0.14, tf);
      break;
    }

    case 'coffee_table': {
      addFourLegs(acc, 'furn_walnut', w, d, 0, h - 0.04, 0.018, 0.028, 0.1, 0.1, tf);
      acc.addBox('furn_oak', 0, h - 0.022, 0, w, 0.044, d, tf);
      acc.addBox('furn_walnut', 0, h * 0.38, 0, w * 0.82, 0.022, d * 0.76, tf);
      break;
    }

    case 'tv_cabinet': {
      addFourLegs(acc, 'furn_walnut', w, d, 0, 0.1, 0.016, 0.022, 0.12, 0.08, tf);
      acc.addBox('furn_walnut', 0, 0.27, 0, w, h - 0.13, d, tf);
      acc.addBox('furn_ceramic', 0, h - 0.015, 0, w + 0.01, 0.03, d + 0.01, tf);
      const drawers = 4;
      const dw = (w - 0.08) / drawers;
      for (let i = 0; i < drawers; i++) {
        const dx = (-1.5 + i) * dw;
        acc.addBox('furn_oak', dx, 0.27, d * 0.5 + 0.008, dw - 0.02, h - 0.19, 0.016, tf);
      }
      break;
    }

    case 'dining_table_4':
    case 'dining_table_6': {
      addFourLegs(acc, 'furn_oak', w, d, 0, h - 0.04, 0.022, 0.034, 0.1, 0.1, tf);
      acc.addBox('furn_walnut', 0, h - 0.07, 0, w - 0.18, 0.06, d - 0.18, tf);
      acc.addBox('furn_oak', 0, h - 0.022, 0, w, 0.044, d, tf);
      break;
    }

    case 'bed_double':
    case 'bed_single': {
      addFourLegs(acc, 'furn_walnut', w, d, 0, 0.12, 0.025, 0.032, 0.1, 0.1, tf);
      acc.addBox('furn_walnut', 0, 0.2, 0.04, w, 0.16, d - 0.08, tf);
      acc.addBox('furn_walnut', 0, h * 0.52, -d * 0.5 + 0.045, w + 0.04, h, 0.08, tf);
      acc.addBox('furn_linen', 0, h * 0.58, -d * 0.5 + 0.095, w - 0.08, h * 0.62, 0.05, tf);
      acc.addBox('furn_ceramic', 0, 0.37, 0.06, w - 0.08, 0.18, d - 0.18, tf);
      acc.addBox('furn_oatmeal', 0, 0.43, 0.24, w - 0.04, 0.11, d * 0.64, tf);
      acc.addBox('furn_linen_light', 0, 0.485, -0.06, w - 0.05, 0.035, 0.22, tf);
      if (preset === 'bed_double') {
        acc.addBox('furn_ceramic', -w * 0.23, 0.51, -d * 0.5 + 0.28, w * 0.36, 0.1, 0.32, tf);
        acc.addBox('furn_ceramic', w * 0.23, 0.51, -d * 0.5 + 0.28, w * 0.36, 0.1, 0.32, tf);
      } else {
        acc.addBox('furn_ceramic', 0, 0.51, -d * 0.5 + 0.28, w * 0.58, 0.1, 0.32, tf);
      }
      break;
    }

    case 'nightstand': {
      addFourLegs(acc, 'furn_walnut', w, d, 0, 0.1, 0.014, 0.02, 0.06, 0.06, tf);
      acc.addBox('furn_oak', 0, 0.1 + (h - 0.1) * 0.5, 0, w, h - 0.1, d, tf);
      acc.addBox('furn_walnut', 0, h * 0.68, d * 0.5 + 0.008, 0.12, 0.02, 0.02, tf);
      acc.addBox('furn_walnut', 0, h * 0.38, d * 0.5 + 0.008, 0.12, 0.02, 0.02, tf);
      break;
    }

    case 'wardrobe': {
      acc.addBox('furn_cabinet_ivory', 0, h * 0.5, 0, w, h, d, tf);
      acc.addBox('furn_oak', 0, h - 0.02, 0, w + 0.006, 0.04, d + 0.006, tf);
      const doors = Math.max(2, Math.round(w / 0.5));
      const dw = (w - 0.04) / doors;
      for (let i = 0; i < doors; i++) {
        const dx = (-0.5 * (doors - 1) + i) * dw;
        acc.addBox('furn_ceramic', dx, h * 0.5, d * 0.5 + 0.008, dw - 0.016, h - 0.1, 0.016, tf);
        if (i % 2 === 0) {
          acc.addBox('furn_walnut', dx + dw * 0.4, h * 0.48, d * 0.5 + 0.02, 0.018, 0.48, 0.018, tf);
        }
      }
      break;
    }

    case 'desk': {
      addFourLegs(acc, 'furn_walnut', w, d, 0, h - 0.036, 0.02, 0.026, 0.08, 0.08, tf);
      acc.addBox('furn_oak', 0, h - 0.02, 0, w, 0.04, d, tf);
      acc.addBox('furn_cabinet_ivory', w * 0.5 - 0.21, h * 0.52, 0, 0.34, h * 0.56, d - 0.1, tf);
      break;
    }

    case 'chair': {
      const seatH = 0.45;
      addFourLegs(acc, 'furn_walnut', w, d, 0, seatH - 0.03, 0.015, 0.022, 0.06, 0.06, tf);
      acc.addBox('furn_linen_light', 0, seatH, 0.02, w - 0.02, 0.06, d - 0.04, tf);
      acc.addBox('furn_oak', 0, seatH + (h - seatH) * 0.55, -d * 0.5 + 0.045, w - 0.04, (h - seatH) * 0.72, 0.045, tf);
      break;
    }

    case 'kitchen_counter': {
      acc.addBox('furn_cabinet_ivory', 0, (h - 0.04) * 0.5, -0.02, w - 0.02, h - 0.04, d - 0.04, tf);
      acc.addBox('furn_stone', 0, h - 0.022, 0, w, 0.044, d, tf);
      acc.addBox('furn_metal', -w * 0.24, h + 0.004, 0.02, Math.min(0.56, w * 0.34), 0.01, d * 0.62, tf);
      acc.addCylinder('furn_metal', -w * 0.24, h, h + 0.18, -d * 0.22, 0.014, 0.014, 8, tf);
      acc.addCylinder('furn_charcoal', w * 0.22 - 0.12, h, h + 0.012, 0.02, 0.095, 0.095, 12, tf);
      acc.addCylinder('furn_charcoal', w * 0.22 + 0.12, h, h + 0.012, 0.02, 0.085, 0.085, 12, tf);
      break;
    }

    case 'fridge': {
      acc.addBox('furn_metal', 0, h * 0.5, 0, w, h, d, tf);
      const upperH = h * 0.6;
      const lowerH = h * 0.36;
      acc.addBox('furn_cabinet_ivory', -w * 0.25 - 0.004, h - upperH * 0.5 - 0.02, d * 0.5 + 0.01, w * 0.48, upperH, 0.02, tf);
      acc.addBox('furn_cabinet_ivory', w * 0.25 + 0.004, h - upperH * 0.5 - 0.02, d * 0.5 + 0.01, w * 0.48, upperH, 0.02, tf);
      acc.addBox('furn_cabinet_ivory', 0, lowerH * 0.5 + 0.02, d * 0.5 + 0.01, w * 0.97, lowerH, 0.02, tf);
      break;
    }

    case 'washer': {
      acc.addBox('furn_ceramic', 0, h * 0.5, 0, w, h, d, tf);
      acc.addBox('furn_stone', 0, h - 0.015, 0, w + 0.008, 0.03, d + 0.008, tf);
      acc.addBox('furn_charcoal', 0, h * 0.46, d * 0.5 + 0.012, w * 0.56, w * 0.56, 0.024, tf);
      acc.addBox('furn_metal', 0, h * 0.86, d * 0.5 + 0.008, w * 0.88, 0.08, 0.016, tf);
      break;
    }

    case 'vanity': {
      acc.addBox('furn_oak', 0, h * 0.54, 0, w, h * 0.56, d - 0.02, tf);
      acc.addBox('furn_ceramic', 0, h - 0.04, 0, w + 0.02, 0.08, d + 0.01, tf);
      acc.addCylinder('furn_ceramic', 0, h, h + 0.07, 0.02, Math.min(0.2, d * 0.36), Math.min(0.23, d * 0.41), 14, tf);
      acc.addCylinder('furn_metal', 0, h, h + 0.16, -d * 0.28, 0.014, 0.014, 8, tf);
      break;
    }

    case 'toilet': {
      acc.addCylinder('furn_ceramic', 0, 0, 0.39, 0.09, Math.min(w, d) * 0.4, Math.min(w, d) * 0.46, 14, tf);
      acc.addBox('furn_ceramic', 0, 0.405, 0.07, w * 0.92, 0.035, d * 0.72, tf);
      acc.addBox('furn_ceramic', 0, h * 0.52, -d * 0.5 + 0.11, w * 0.94, h * 0.92, 0.2, tf);
      break;
    }

    case 'shower_glass': {
      acc.addBox('furn_stone', 0, 0.025, d * 0.5 - 0.03, w, 0.05, 0.06, tf);
      acc.addBox('furn_stone', w * 0.5 - 0.03, 0.025, 0, 0.06, 0.05, d, tf);
      acc.addBox('furn_charcoal', 0, h - 0.015, d * 0.5 - 0.02, w, 0.03, 0.03, tf);
      acc.addBox('furn_charcoal', w * 0.5 - 0.02, h * 0.5, d * 0.5 - 0.02, 0.03, h, 0.03, tf);
      acc.addBox('window_glass', 0, h * 0.5, d * 0.5 - 0.02, w - 0.03, h - 0.06, 0.014, tf);
      break;
    }

    case 'rug_rect': {
      acc.addBox('furn_oatmeal', 0, 0.006, 0, w, 0.012, d, tf);
      acc.addBox('furn_linen_light', 0, 0.013, 0, w - 0.12, 0.004, d - 0.12, tf);
      break;
    }

    case 'shoe_cabinet': {
      const botGap = 0.16;
      const lowerH = 0.76;
      const nicheH = 0.44;
      const upperY0 = botGap + lowerH + nicheH;
      const upperH = Math.max(0.4, h - upperY0);
      acc.addBox('furn_walnut', 0, h * 0.5 + botGap * 0.5, -d * 0.5 + 0.02, w - 0.02, h - botGap, 0.03, tf);
      acc.addBox('furn_cabinet_ivory', 0, botGap + lowerH * 0.5, 0, w, lowerH, d, tf);
      acc.addBox('furn_oak', 0, botGap + lowerH + 0.016, 0.005, w - 0.01, 0.032, d, tf);
      acc.addBox('furn_cabinet_ivory', -w * 0.5 + 0.02, botGap + lowerH + nicheH * 0.5, 0, 0.04, nicheH, d, tf);
      acc.addBox('furn_cabinet_ivory', w * 0.5 - 0.02, botGap + lowerH + nicheH * 0.5, 0, 0.04, nicheH, d, tf);
      acc.addBox('furn_cabinet_ivory', 0, upperY0 + upperH * 0.5, 0, w, upperH, d, tf);
      const doors = Math.max(2, Math.round(w / 0.44));
      const dw = (w - 0.04) / doors;
      for (let i = 0; i < doors; i++) {
        const dx = (-0.5 * (doors - 1) + i) * dw;
        acc.addBox('furn_ceramic', dx, botGap + lowerH * 0.5, d * 0.5 + 0.008, dw - 0.014, lowerH - 0.04, 0.014, tf);
        acc.addBox('furn_ceramic', dx, upperY0 + upperH * 0.5, d * 0.5 + 0.008, dw - 0.014, upperH - 0.04, 0.014, tf);
      }
      break;
    }

    case 'sideboard_cabinet': {
      const baseH = 0.86;
      const nicheH = 0.54;
      const topY0 = baseH + nicheH;
      const topH = Math.max(0.45, h - topY0);
      acc.addBox('furn_walnut', 0, h * 0.5, -d * 0.5 + 0.02, w - 0.02, h, 0.03, tf);
      acc.addBox('furn_cabinet_ivory', 0, baseH * 0.5, 0, w, baseH - 0.03, d, tf);
      acc.addBox('furn_stone', 0, baseH, 0.006, w + 0.01, 0.034, d + 0.01, tf);
      const upD = d * 0.76;
      const upZ = -d * 0.5 + upD * 0.5;
      acc.addBox('furn_oak', 0, topY0 + topH * 0.5, upZ, w, topH, upD, tf);
      acc.addBox('window_glass', 0, topY0 + topH * 0.5, upZ + upD * 0.5 + 0.006, w - 0.08, topH - 0.08, 0.012, tf);
      const doors = Math.max(2, Math.round(w / 0.45));
      const dw = (w - 0.04) / doors;
      for (let i = 0; i < doors; i++) {
        const dx = (-0.5 * (doors - 1) + i) * dw;
        acc.addBox('furn_ceramic', dx, baseH * 0.48, d * 0.5 + 0.008, dw - 0.016, baseH - 0.1, 0.014, tf);
      }
      break;
    }

    case 'tv_wall_cabinet': {
      acc.addBox('furn_cabinet_ivory', 0, h * 0.5, -d * 0.5 + 0.03, w, h, 0.06, tf);
      acc.addBox('furn_walnut', -w * 0.08, 0.28, 0.03, w * 0.8, 0.26, d - 0.06, tf);
      acc.addBox('furn_ceramic', -w * 0.08, 0.42, 0.03, w * 0.8 + 0.01, 0.024, d - 0.05, tf);
      const colW = Math.min(0.52, w * 0.2);
      acc.addBox('furn_oak', w * 0.5 - colW * 0.5, h * 0.5, 0, colW, h, d, tf);
      const tvW = Math.min(1.48, w * 0.54);
      const tvH = tvW * 0.56;
      acc.addBox('furn_charcoal', -w * 0.08, 1.18, -d * 0.5 + 0.085, tvW, tvH, 0.035, tf);
      break;
    }

    case 'wardrobe_full': {
      acc.addBox('furn_cabinet_ivory', 0, h * 0.5, 0, w, h, d, tf);
      const doors = Math.max(2, Math.round(w / 0.46));
      const dw = (w - 0.03) / doors;
      for (let i = 0; i < doors; i++) {
        const dx = (-0.5 * (doors - 1) + i) * dw;
        acc.addBox('furn_ceramic', dx, h * 0.5, d * 0.5 + 0.008, dw - 0.012, h - 0.05, 0.016, tf);
        if (i % 2 === 0) {
          acc.addBox('furn_walnut', dx + dw * 0.42, h * 0.46, d * 0.5 + 0.019, 0.016, 0.92, 0.014, tf);
        }
      }
      break;
    }

    case 'wardrobe_sliding': {
      acc.addBox('furn_cabinet_ivory', 0, h * 0.5, 0, w, h, d, tf);
      const panelW = w * 0.52;
      acc.addBox('furn_ceramic', -w * 0.23, h * 0.5, d * 0.5 - 0.01, panelW, h - 0.08, 0.022, tf);
      acc.addBox('furn_oak', -w * 0.23, h * 0.48, d * 0.5 + 0.004, panelW - 0.02, 0.16, 0.01, tf);
      acc.addBox('furn_linen_light', w * 0.23, h * 0.5, d * 0.5 + 0.016, panelW, h - 0.08, 0.022, tf);
      acc.addBox('furn_oak', w * 0.23, h * 0.48, d * 0.5 + 0.03, panelW - 0.02, 0.16, 0.01, tf);
      break;
    }

    case 'kitchen_l_counter': {
      const wingD = Math.min(0.62, d * 0.45);
      const wingW = Math.min(0.62, w * 0.36);
      const zMain = -d * 0.5 + wingD * 0.5;
      acc.addBox('furn_cabinet_ivory', 0, (h - 0.04) * 0.5, zMain, w, h - 0.04, wingD - 0.03, tf);
      acc.addBox('furn_stone', 0, h - 0.022, zMain, w, 0.044, wingD, tf);

      const retLen = Math.max(0.2, d - wingD);
      const xRet = -w * 0.5 + wingW * 0.5;
      const zRet = zMain + wingD * 0.5 + retLen * 0.5;
      acc.addBox('furn_cabinet_ivory', xRet, (h - 0.04) * 0.5, zRet, wingW - 0.03, h - 0.04, retLen, tf);
      acc.addBox('furn_stone', xRet, h - 0.022, zRet, wingW, 0.044, retLen, tf);

      acc.addBox('furn_metal', xRet, h + 0.004, zRet, wingW * 0.65, 0.01, Math.min(0.52, retLen * 0.65), tf);
      acc.addCylinder('furn_metal', xRet - wingW * 0.22, h, h + 0.17, zRet, 0.013, 0.013, 8, tf);
      acc.addCylinder('furn_charcoal', w * 0.16 - 0.11, h, h + 0.012, zMain, 0.09, 0.09, 12, tf);
      acc.addCylinder('furn_charcoal', w * 0.16 + 0.11, h, h + 0.012, zMain, 0.082, 0.082, 12, tf);
      break;
    }

    case 'kitchen_wall_cabinet': {
      acc.addBox('furn_cabinet_ivory', 0, h * 0.5, 0, w, h, d, tf);
      const doors = Math.max(2, Math.round(w / 0.45));
      const dw = (w - 0.03) / doors;
      for (let i = 0; i < doors; i++) {
        const dx = (-0.5 * (doors - 1) + i) * dw;
        acc.addBox('furn_ceramic', dx, h * 0.5, d * 0.5 + 0.008, dw - 0.014, h - 0.03, 0.015, tf);
      }
      acc.addBox('luminaire_diffuser', 0, 0.006, 0.04, w * 0.86, 0.012, 0.03, tf);
      break;
    }

    case 'kitchen_island': {
      acc.addBox('furn_oak', 0, (h - 0.045) * 0.5, -0.06, w - 0.1, h - 0.045, d - 0.18, tf);
      acc.addBox('furn_stone', 0, h - 0.022, 0, w, 0.045, d, tf);
      break;
    }

    case 'study_bookcase': {
      const lowerH = 0.72;
      acc.addBox('furn_walnut', 0, h * 0.5, -d * 0.5 + 0.018, w, h, 0.032, tf);
      acc.addBox('furn_oak', -w * 0.5 + 0.018, h * 0.5, 0, 0.036, h, d, tf);
      acc.addBox('furn_oak', w * 0.5 - 0.018, h * 0.5, 0, 0.036, h, d, tf);
      acc.addBox('furn_cabinet_ivory', 0, lowerH * 0.5, 0.01, w - 0.04, lowerH, d - 0.02, tf);

      const shelves = 4;
      const spanH = h - lowerH;
      for (let s = 0; s <= shelves; s++) {
        const sy = lowerH + (spanH * s) / shelves;
        acc.addBox('furn_oak', 0, sy, 0, w - 0.02, 0.026, d, tf);
        if (s < shelves) {
          const bookMat = s % 2 === 0 ? 'furn_terracotta' : 'furn_sage';
          const bx = (s % 2 === 0 ? -1 : 1) * (w * 0.22);
          acc.addBox(bookMat, bx, sy + 0.12, 0.01, Math.min(0.28, w * 0.22), 0.21, d * 0.65, tf);
          acc.addBox('furn_linen_light', -bx * 0.6, sy + 0.1, 0.01, Math.min(0.22, w * 0.18), 0.18, d * 0.62, tf);
        }
      }
      break;
    }

    case 'bay_window_cushion': {
      acc.addBox('furn_oatmeal', 0, 0.03, 0, w - 0.04, 0.06, d - 0.04, tf);
      const tW = Math.min(0.52, w * 0.32);
      const tD = Math.min(0.38, d * 0.62);
      acc.addBox('furn_oak', 0, 0.21, 0.02, tW, 0.03, tD, tf);
      acc.addBox('furn_walnut', -tW * 0.38, 0.125, 0.02, 0.03, 0.14, tD * 0.78, tf);
      acc.addBox('furn_walnut', tW * 0.38, 0.125, 0.02, 0.03, 0.14, tD * 0.78, tf);
      acc.addBox('furn_linen_light', -w * 0.32, 0.085, 0.02, Math.min(0.4, w * 0.22), 0.05, tD * 0.85, tf);
      break;
    }

    case 'curtain_pelmet': {
      acc.addBox('pelmet_ivory', 0, h * 0.5, d * 0.5 - 0.02, w, h, 0.036, tf);
      acc.addBox('pelmet_ivory', 0, h - 0.018, 0, w, 0.036, d, tf);
      break;
    }

    case 'ac_wall_unit': {
      acc.addBox('furn_ceramic', 0, h * 0.54, -0.01, w, h * 0.88, d * 0.92, tf);
      acc.addBox('furn_cabinet_ivory', 0, h * 0.52, d * 0.45, w - 0.02, h * 0.72, 0.03, tf);
      acc.addBox('furn_charcoal', 0, h * 0.14, d * 0.36, w * 0.86, 0.024, 0.035, tf);
      acc.addBox('furn_metal', w * 0.34, h * 0.46, d * 0.47, 0.07, 0.018, 0.008, tf);
      break;
    }

    case 'ac_floor_unit': {
      const r = Math.min(w, d) * 0.46;
      acc.addCylinder('furn_metal', 0, 0, 0.05, 0, r * 1.02, r, 16, tf);
      acc.addCylinder('furn_ceramic', 0, 0.05, h, 0, r, r * 0.94, 18, tf);
      acc.addBox('furn_charcoal', 0, h * 0.56, r * 0.93, 0.065, h * 0.54, 0.03, tf);
      acc.addBox('furn_metal', 0, h * 0.88, r * 0.92, 0.075, 0.075, 0.024, tf);
      break;
    }

    case 'washer_dryer_tower': {
      const unitH = (h - 0.05) * 0.5;
      acc.addBox('furn_ceramic', 0, unitH * 0.5, 0, w, unitH, d, tf);
      acc.addCylinder('furn_charcoal', 0, unitH * 0.46 - 0.01, unitH * 0.46 + 0.01, d * 0.5, 0.18, 0.18, 12, tf);
      acc.addBox('furn_charcoal', 0, unitH * 0.46, d * 0.5 + 0.01, w * 0.52, w * 0.52, 0.022, tf);
      acc.addBox('furn_oak', 0, unitH + 0.025, 0.01, w + 0.01, 0.045, d + 0.01, tf);
      const topY0 = unitH + 0.05;
      acc.addBox('furn_cabinet_ivory', 0, topY0 + unitH * 0.5, 0, w, unitH, d, tf);
      acc.addBox('furn_charcoal', 0, topY0 + unitH * 0.48, d * 0.5 + 0.01, w * 0.52, w * 0.52, 0.022, tf);
      acc.addBox('furn_metal', 0, topY0 + unitH * 0.86, d * 0.5 + 0.008, w * 0.86, 0.07, 0.014, tf);
      break;
    }

    case 'kitchen_u_counter': {
      const wingD = Math.min(0.58, d * 0.38);
      const wingW = Math.min(0.56, w * 0.28);
      const zMain = -d * 0.5 + wingD * 0.5;
      acc.addBox('furn_cabinet_ivory', 0, (h - 0.04) * 0.5, zMain, w, h - 0.04, wingD - 0.03, tf);
      acc.addBox('furn_stone', 0, h - 0.022, zMain, w, 0.044, wingD, tf);

      const retLen = Math.max(0.24, d - wingD);
      const zRet = zMain + wingD * 0.5 + retLen * 0.5;
      const xLeft = -w * 0.5 + wingW * 0.5;
      const xRight = w * 0.5 - wingW * 0.5;
      acc.addBox('furn_cabinet_ivory', xLeft, (h - 0.04) * 0.5, zRet, wingW - 0.03, h - 0.04, retLen, tf);
      acc.addBox('furn_stone', xLeft, h - 0.022, zRet, wingW, 0.044, retLen, tf);

      const rightLen = retLen * 0.88;
      const zRight = zMain + wingD * 0.5 + rightLen * 0.5;
      acc.addBox('furn_cabinet_ivory', xRight, (h - 0.04) * 0.5, zRight, wingW - 0.03, h - 0.04, rightLen, tf);
      acc.addBox('furn_stone', xRight, h - 0.022, zRight, wingW, 0.044, rightLen, tf);

      acc.addBox('furn_metal', 0, h + 0.004, zMain, Math.min(0.58, (w - wingW * 2) * 0.65), 0.01, wingD * 0.64, tf);
      acc.addCylinder('furn_metal', 0, h, h + 0.18, zMain - wingD * 0.24, 0.013, 0.013, 8, tf);
      acc.addCylinder('furn_charcoal', xLeft, h, h + 0.012, zRet - Math.min(0.14, retLen * 0.2), 0.088, 0.088, 12, tf);
      acc.addCylinder('furn_charcoal', xLeft, h, h + 0.012, zRet + Math.min(0.14, retLen * 0.2), 0.08, 0.08, 12, tf);
      break;
    }

    case 'entry_bench': {
      addFourLegs(acc, 'furn_walnut', w, d, 0, h - 0.08, 0.016, 0.024, 0.07, 0.06, tf);
      acc.addBox('furn_walnut', 0, 0.13, 0, w - 0.1, 0.022, d - 0.08, tf);
      acc.addBox('furn_oak', 0, h - 0.095, 0, w - 0.02, 0.045, d - 0.02, tf);
      acc.addBox('furn_linen_light', 0, h - 0.036, 0, w, 0.072, d, tf);
      break;
    }

    case 'water_heater_wall': {
      acc.addBox('furn_ceramic', 0, h * 0.55, 0, w, h * 0.88, d, tf);
      acc.addBox('furn_charcoal', 0, h * 0.34, d * 0.5 + 0.008, w * 0.42, 0.09, 0.014, tf);
      acc.addCylinder('furn_metal', 0, h * 0.99, h + 0.22, -0.02, 0.036, 0.036, 10, tf);
      acc.addCylinder('furn_metal', -w * 0.22, 0, h * 0.12, -0.02, 0.013, 0.013, 8, tf);
      acc.addCylinder('furn_terracotta', w * 0.22, 0, h * 0.12, -0.02, 0.013, 0.013, 8, tf);
      break;
    }

    case 'plant_potted': {
      const potR = Math.min(w, d) * 0.34;
      const potH = Math.min(0.32, h * 0.34);
      acc.addCylinder('furn_terracotta', 0, 0, potH, 0, potR * 0.76, potR, 14, tf);
      acc.addCylinder('furn_walnut', 0, potH * 0.88, potH * 0.94, 0, 0.001, potR * 0.92, 12, tf);

      const leafCount = 9;
      for (let i = 0; i < leafCount; i++) {
        const angle = i * 2.39996 + 0.4;
        const rise = i / (leafCount - 1);
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        const px = -sa;
        const pz = ca;
        const stemTop = potH + (h - potH) * (0.42 + 0.48 * rise);
        const reach = potR * (0.95 + 0.85 * (1 - rise * 0.4));
        const bw = 0.052 * (1 - 0.2 * rise);

        acc.addCylinder('furn_foliage', ca * 0.02, potH * 0.9, stemTop * 0.78, sa * 0.02, 0.008, 0.006, 5, tf);

        const pBase = [ca * 0.04, stemTop * 0.74, sa * 0.04];
        const pMidL = [ca * reach * 0.52 + px * bw, stemTop * 0.98, sa * reach * 0.52 + pz * bw];
        const pTip = [ca * reach, stemTop * 0.86, sa * reach];
        const pMidR = [ca * reach * 0.52 - px * bw, stemTop * 0.98, sa * reach * 0.52 - pz * bw];
        acc.addQuad('furn_foliage', pBase, pMidL, pTip, pMidR, tf, true);
      }
      break;
    }

    default:
      throw new Error(`Unsupported furniture preset: "${String(preset)}"`);
  }
}
