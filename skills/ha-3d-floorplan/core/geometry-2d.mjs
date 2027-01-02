/**
 * 纯 JS 二维计算几何工具（零外部依赖，浏览器与服务端通用）。
 * 坐标系约定：
 *   2D 平面: X = 向东 (+右), Y = 向南 (+下), 单位 = 米 (m)。
 *   3D glTF: X = plan.x, Y = 高度 (+上), Z = plan.y。
 */

export const EPS = 1e-6;

/** 将米制坐标吸附到 5cm (0.05m) 网格，避免 -0。 */
export function snap5cm(v) {
  const s = Math.round(v * 20) / 20;
  return Object.is(s, -0) ? 0 : Number(s.toFixed(4));
}

/** 将 [x, y] 点吸附到 5cm 网格。 */
export function snapPoint5cm([x, y]) {
  return [snap5cm(x), snap5cm(y)];
}

/** 二维点欧氏距离。 */
export function dist2D(a, b) {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/**
 * 2D 有向面积 (x 向右, y 向下):
 * > 0 对应屏幕顺时针 / 标准正绕序（如 [0,0] -> [w,0] -> [w,d] -> [0,d]）。
 */
export function signedArea2D(poly) {
  let sum = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % n];
    sum += x1 * y2 - x2 * y1;
  }
  return sum * 0.5;
}

export function polygonArea2D(poly) {
  return Math.abs(signedArea2D(poly));
}

/** 清理容差范围内的连续重复顶点。 */
export function cleanPolygonVertices(poly, tol = 1e-4) {
  if (!Array.isArray(poly)) return [];
  const out = [];
  for (const pt of poly) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const p = [Number(pt[0]), Number(pt[1])];
    if (!out.length || dist2D(out[out.length - 1], p) > tol) {
      out.push(p);
    }
  }
  if (out.length > 1 && dist2D(out[0], out[out.length - 1]) <= tol) {
    out.pop();
  }
  return out;
}

/** 确保正有向面积绕序 (signedArea2D > 0)。 */
export function ensureCCW(poly) {
  const cleaned = cleanPolygonVertices(poly);
  if (cleaned.length < 3) return cleaned;
  return signedArea2D(cleaned) < 0 ? [...cleaned].reverse() : cleaned;
}

/** 计算二维点集包围盒。 */
export function computeBounds2D(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY
  };
}

/** 点 P 到线段 AB 的最短距离、投影系数 t in [0,1] 与最近点。 */
export function pointToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= EPS * EPS) {
    return { dist: dist2D(p, a), t: 0, closest: [a[0], a[1]] };
  }
  const rawT = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const closest = [a[0] + t * dx, a[1] + t * dy];
  return { dist: dist2D(p, closest), t, rawT, closest };
}

/** 点在多边形内判定（含 boundaryTol 边界容差）。 */
export function pointInPolygon(pt, poly, boundaryTol = 1e-4) {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if (pointToSegment(pt, a, b).dist <= boundaryTol) {
      return true;
    }
  }
  let inside = false;
  const [px, py] = pt;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function cross2D(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function onSegmentStrict(p, a, b, tol = 1e-5) {
  return (
    pointToSegment(p, a, b).dist <= tol &&
    dist2D(p, a) > tol &&
    dist2D(p, b) > tol
  );
}

/** 检查两条二维线段 AB 与 CD 是否相交。 */
export function segmentsIntersect(a, b, c, d, allowSharedEndpoints = false) {
  const tol = 1e-5;
  if (allowSharedEndpoints) {
    const shared =
      dist2D(a, c) <= tol ||
      dist2D(a, d) <= tol ||
      dist2D(b, c) <= tol ||
      dist2D(b, d) <= tol;
    if (shared) {
      const abLen = dist2D(a, b);
      const cdLen = dist2D(c, d);
      if (abLen <= tol || cdLen <= tol) return true;
      if (dist2D(a, c) > tol && dist2D(a, d) > tol && pointToSegment(a, c, d).dist <= tol) return true;
      if (dist2D(b, c) > tol && dist2D(b, d) > tol && pointToSegment(b, c, d).dist <= tol) return true;
      if (dist2D(c, a) > tol && dist2D(c, b) > tol && pointToSegment(c, a, b).dist <= tol) return true;
      if (dist2D(d, a) > tol && dist2D(d, b) > tol && pointToSegment(d, a, b).dist <= tol) return true;
      return false;
    }
  }

  const d1 = cross2D(c, d, a);
  const d2 = cross2D(c, d, b);
  const d3 = cross2D(a, b, c);
  const d4 = cross2D(a, b, d);

  if (
    ((d1 > tol && d2 < -tol) || (d1 < -tol && d2 > tol)) &&
    ((d3 > tol && d4 < -tol) || (d3 < -tol && d4 > tol))
  ) {
    return true;
  }

  if (
    onSegmentStrict(a, c, d, tol) ||
    onSegmentStrict(b, c, d, tol) ||
    onSegmentStrict(c, a, b, tol) ||
    onSegmentStrict(d, a, b, tol)
  ) {
    return true;
  }

  if (
    dist2D(a, c) <= tol ||
    dist2D(a, d) <= tol ||
    dist2D(b, c) <= tol ||
    dist2D(b, d) <= tol
  ) {
    return !allowSharedEndpoints;
  }

  return false;
}

/** 检测多边形环是否存在自相交。 */
export function hasSelfIntersection(poly) {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      const c = poly[j];
      const d = poly[(j + 1) % n];
      const adjacent = j === i + 1 || (i === 0 && j === n - 1);
      if (segmentsIntersect(a, b, c, d, adjacent)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 耳切法三角剖分（支持任意凸/凹简单多边形，如 L 型客餐厅）。
 */
export function triangulatePolygon(poly) {
  const n = poly.length;
  if (n < 3) return [];
  if (n === 3) return [[0, 1, 2]];

  const ccw = signedArea2D(poly) >= 0;
  const indices = Array.from({ length: n }, (_, i) => (ccw ? i : n - 1 - i));
  const triangles = [];

  function pointInTriangle(p, a, b, c) {
    const c1 = cross2D(a, b, p);
    const c2 = cross2D(b, c, p);
    const c3 = cross2D(c, a, p);
    return c1 >= -1e-6 && c2 >= -1e-6 && c3 >= -1e-6;
  }

  let guard = 0;
  const maxIter = n * n * 2 + 16;
  while (indices.length > 3 && guard++ < maxIter) {
    let earFound = false;
    const m = indices.length;
    for (let i = 0; i < m; i++) {
      const prevIdx = indices[(i - 1 + m) % m];
      const currIdx = indices[i];
      const nextIdx = indices[(i + 1) % m];
      const a = poly[prevIdx];
      const b = poly[currIdx];
      const c = poly[nextIdx];

      if (cross2D(a, b, c) <= 1e-7) {
        continue;
      }

      let containsOther = false;
      for (let j = 0; j < m; j++) {
        const testIdx = indices[j];
        if (testIdx === prevIdx || testIdx === currIdx || testIdx === nextIdx) continue;
        const p = poly[testIdx];
        if (dist2D(p, a) <= 1e-5 || dist2D(p, b) <= 1e-5 || dist2D(p, c) <= 1e-5) continue;
        if (pointInTriangle(p, a, b, c)) {
          containsOther = true;
          break;
        }
      }

      if (!containsOther) {
        triangles.push([prevIdx, currIdx, nextIdx]);
        indices.splice(i, 1);
        earFound = true;
        break;
      }
    }

    if (!earFound) {
      triangles.push([indices[0], indices[1], indices[2]]);
      indices.splice(1, 1);
    }
  }

  if (indices.length === 3) {
    triangles.push([indices[0], indices[1], indices[2]]);
  }
  return triangles;
}

/** Sutherland-Hodgman 凸多边形裁剪。 */
function clipConvexPolygon(subject, clip) {
  let output = subject;
  const m = clip.length;
  for (let i = 0; i < m; i++) {
    const input = output;
    output = [];
    if (input.length === 0) break;
    const edgeA = clip[i];
    const edgeB = clip[(i + 1) % m];

    const isInside = (p) => cross2D(edgeA, edgeB, p) >= -1e-7;
    const intersectLine = (s, e) => {
      const dx1 = e[0] - s[0];
      const dy1 = e[1] - s[1];
      const dx2 = edgeB[0] - edgeA[0];
      const dy2 = edgeB[1] - edgeA[1];
      const denom = dx1 * dy2 - dy1 * dx2;
      if (Math.abs(denom) <= 1e-10) return e;
      const t = ((edgeA[0] - s[0]) * dy2 - (edgeA[1] - s[1]) * dx2) / denom;
      return [s[0] + t * dx1, s[1] + t * dy1];
    };

    let s = input[input.length - 1];
    for (const e of input) {
      if (isInside(e)) {
        if (!isInside(s)) {
          output.push(intersectLine(s, e));
        }
        output.push(e);
      } else if (isInside(s)) {
        output.push(intersectLine(s, e));
      }
      s = e;
    }
  }
  return output;
}

/** 计算两个简单多边形（凸或凹）的精确交集面积。 */
export function polygonsIntersectionArea(polyA, polyB) {
  const bA = computeBounds2D(polyA);
  const bB = computeBounds2D(polyB);
  if (
    bA.maxX <= bB.minX + 1e-4 ||
    bB.maxX <= bA.minX + 1e-4 ||
    bA.maxY <= bB.minY + 1e-4 ||
    bB.maxY <= bA.minY + 1e-4
  ) {
    return 0;
  }

  const ccwA = ensureCCW(polyA);
  const ccwB = ensureCCW(polyB);
  const trisA = triangulatePolygon(ccwA);
  const trisB = triangulatePolygon(ccwB);

  let total = 0;
  for (const [a0, a1, a2] of trisA) {
    const tA = [ccwA[a0], ccwA[a1], ccwA[a2]];
    if (polygonArea2D(tA) <= 1e-7) continue;
    for (const [b0, b1, b2] of trisB) {
      const tB = [ccwB[b0], ccwB[b1], ccwB[b2]];
      if (polygonArea2D(tB) <= 1e-7) continue;
      const clipped = clipConvexPolygon(tA, tB);
      if (clipped.length >= 3) {
        total += polygonArea2D(clipped);
      }
    }
  }
  return total;
}

/** 求保证落在多边形内部的视觉中心点（支持细窄 L/U 型凹多边形）。 */
export function polygonInteriorPoint(poly) {
  const ccw = ensureCCW(poly);
  const n = ccw.length;
  if (n === 0) return [0, 0];
  if (n < 3) return [ccw[0][0], ccw[0][1]];

  const candidates = [];

  const b = computeBounds2D(ccw);
  const uniqueYs = [...new Set(ccw.map((p) => Number(p[1].toFixed(5))))].sort((u, v) => u - v);
  const scanYs = [];
  for (let i = 0; i + 1 < uniqueYs.length; i++) {
    if (uniqueYs[i + 1] - uniqueYs[i] > 1e-4) {
      scanYs.push((uniqueYs[i] + uniqueYs[i + 1]) * 0.5);
    }
  }
  if (b.height > 1e-4) {
    for (let k = 1; k <= 15; k++) {
      scanYs.push(b.minY + (b.height * k) / 16);
    }
  }

  for (const y of scanYs) {
    const xs = [];
    for (let i = 0; i < n; i++) {
      const a = ccw[i];
      const c = ccw[(i + 1) % n];
      if ((a[1] <= y && c[1] > y) || (c[1] <= y && a[1] > y)) {
        const t = (y - a[1]) / (c[1] - a[1]);
        xs.push(a[0] + t * (c[0] - a[0]));
      }
    }
    xs.sort((u, v) => u - v);
    for (let m = 0; m + 1 < xs.length; m += 2) {
      const x0 = xs[m];
      const x1 = xs[m + 1];
      if (x1 - x0 > 1e-4) {
        candidates.push([(x0 + x1) * 0.5, y]);
        candidates.push([x0 * 0.75 + x1 * 0.25, y]);
        candidates.push([x0 * 0.25 + x1 * 0.75, y]);
      }
    }
  }

  const uniqueXs = [...new Set(ccw.map((p) => Number(p[0].toFixed(5))))].sort((u, v) => u - v);
  const scanXs = [];
  for (let i = 0; i + 1 < uniqueXs.length; i++) {
    if (uniqueXs[i + 1] - uniqueXs[i] > 1e-4) {
      scanXs.push((uniqueXs[i] + uniqueXs[i + 1]) * 0.5);
    }
  }
  if (b.width > 1e-4) {
    for (let k = 1; k <= 15; k++) {
      scanXs.push(b.minX + (b.width * k) / 16);
    }
  }

  for (const x of scanXs) {
    const ys = [];
    for (let i = 0; i < n; i++) {
      const a = ccw[i];
      const c = ccw[(i + 1) % n];
      if ((a[0] <= x && c[0] > x) || (c[0] <= x && a[0] > x)) {
        const t = (x - a[0]) / (c[0] - a[0]);
        ys.push(a[1] + t * (c[1] - a[1]));
      }
    }
    ys.sort((u, v) => u - v);
    for (let m = 0; m + 1 < ys.length; m += 2) {
      const y0 = ys[m];
      const y1 = ys[m + 1];
      if (y1 - y0 > 1e-4) {
        candidates.push([x, (y0 + y1) * 0.5]);
      }
    }
  }

  const tris = triangulatePolygon(ccw);
  for (const [i0, i1, i2] of tris) {
    candidates.push([
      (ccw[i0][0] + ccw[i1][0] + ccw[i2][0]) / 3,
      (ccw[i0][1] + ccw[i1][1] + ccw[i2][1]) / 3
    ]);
  }

  let best = null;
  let bestDist = -1;
  for (const pt of candidates) {
    const d = minBoundaryDist(pt, ccw);
    if (d <= 1e-5) continue;
    if (!pointInPolygon(pt, ccw, 0)) continue;
    if (d > bestDist + 1e-6) {
      bestDist = d;
      best = pt;
    }
  }

  if (!best) {
    return [ccw[0][0], ccw[0][1]];
  }
  const rounded = [Number(best[0].toFixed(3)), Number(best[1].toFixed(3))];
  if (minBoundaryDist(rounded, ccw) > 1e-4 && pointInPolygon(rounded, ccw, 0)) {
    return rounded;
  }
  return best;
}

/** 求多边形名称标签显示中心点。 */
export function polygonLabelPoint(poly) {
  const n = poly.length;
  if (n === 0) return [0, 0];
  let cx = 0;
  let cy = 0;
  let area6 = 0;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % n];
    const f = x0 * y1 - x1 * y0;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
    area6 += f;
  }
  if (Math.abs(area6) > 1e-6) {
    const centroid = [cx / (3 * area6), cy / (3 * area6)];
    if (pointInPolygon(centroid, poly, -0.05) && minBoundaryDist(centroid, poly) > 0.15) {
      return centroid;
    }
  }

  return polygonInteriorPoint(poly);
}

export function minBoundaryDist(pt, poly) {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const d = pointToSegment(pt, poly[i], poly[(i + 1) % poly.length]).dist;
    if (d < minD) minD = d;
  }
  return minD;
}

/** 标准正绕序多边形边 P0 -> P1 的朝外单位法向量。 */
export function edgeOutwardNormal(p0, p1) {
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const len = Math.hypot(dx, dy) || 1;
  return [dy / len, -dx / len];
}

/**
 * 共享内墙自然阅读正方向（消除 rooms[] 顺序依赖）：
 *   - 水平墙 (|dy| <= 1e-4): 西 -> 东 (dx >= 0)
 *   - 竖直或斜墙 (|dy| > 1e-4): 北 -> 南 (dy > 0)
 */
export function isCanonicalWallDir(dir) {
  if (Math.abs(dir[1]) <= 1e-4) {
    return dir[0] >= 0;
  }
  return dir[1] > 0;
}

/** 从房间多边形列表提取共享内墙段与独立外墙段。 */
export function extractWallSegments(rooms, wallConfig = {}) {
  const extThick = wallConfig.exterior_thickness ?? 0.24;
  const intThick = wallConfig.interior_thickness ?? 0.12;
  const collinearDistTol = 0.035;
  const parallelDotTol = 0.9985;

  const rawEdges = [];
  rooms.forEach((room, roomIdx) => {
    const poly = room.polygon;
    for (let e = 0; e < poly.length; e++) {
      const p0 = poly[e];
      const p1 = poly[(e + 1) % poly.length];
      const len = dist2D(p0, p1);
      if (len <= 1e-4) continue;
      const dir = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len];
      const outward = edgeOutwardNormal(p0, p1);
      rawEdges.push({
        roomId: room.id,
        roomIdx,
        edgeIdx: e,
        p0,
        p1,
        len,
        dir,
        outward,
        sharedIntervals: []
      });
    }
  });

  const segments = [];

  for (let i = 0; i < rawEdges.length; i++) {
    const ea = rawEdges[i];
    for (let j = i + 1; j < rawEdges.length; j++) {
      const eb = rawEdges[j];
      if (ea.roomId === eb.roomId) continue;

      const dot = ea.dir[0] * eb.dir[0] + ea.dir[1] * eb.dir[1];
      if (Math.abs(dot) < parallelDotTol) continue;

      const vx = eb.p0[0] - ea.p0[0];
      const vy = eb.p0[1] - ea.p0[1];
      const perpDist = Math.abs(vx * ea.outward[0] + vy * ea.outward[1]);
      if (perpDist > collinearDistTol) continue;

      const tB0 = vx * ea.dir[0] + vy * ea.dir[1];
      const tB1 = (eb.p1[0] - ea.p0[0]) * ea.dir[0] + (eb.p1[1] - ea.p0[1]) * ea.dir[1];
      const lo = Math.max(0, Math.min(tB0, tB1));
      const hi = Math.min(ea.len, Math.max(tB0, tB1));
      if (hi - lo <= 0.04) continue;

      const s0 = [ea.p0[0] + ea.dir[0] * lo, ea.p0[1] + ea.dir[1] * lo];
      const s1 = [ea.p0[0] + ea.dir[0] * hi, ea.p0[1] + ea.dir[1] * hi];

      const offB0 = (s0[0] - eb.p0[0]) * eb.dir[0] + (s0[1] - eb.p0[1]) * eb.dir[1];
      const offB1 = (s1[0] - eb.p0[0]) * eb.dir[0] + (s1[1] - eb.p0[1]) * eb.dir[1];
      const loB = Math.max(0, Math.min(offB0, offB1));
      const hiB = Math.min(eb.len, Math.max(offB0, offB1));

      ea.sharedIntervals.push([lo, hi, eb.roomId]);
      eb.sharedIntervals.push([loB, hiB, ea.roomId]);

      if (isCanonicalWallDir(ea.dir)) {
        segments.push({
          id: '',
          kind: 'interior',
          thickness: intThick,
          p0: s0,
          p1: s1,
          length: hi - lo,
          dir: ea.dir,
          normal: ea.outward,
          roomA: ea.roomId,
          edgeA: ea.edgeIdx,
          edgeStartInA: lo,
          roomB: eb.roomId,
          edgeB: eb.edgeIdx,
          edgeStartInB: loB
        });
      } else {
        const sb0 = [eb.p0[0] + eb.dir[0] * loB, eb.p0[1] + eb.dir[1] * loB];
        const sb1 = [eb.p0[0] + eb.dir[0] * hiB, eb.p0[1] + eb.dir[1] * hiB];
        segments.push({
          id: '',
          kind: 'interior',
          thickness: intThick,
          p0: sb0,
          p1: sb1,
          length: hiB - loB,
          dir: eb.dir,
          normal: eb.outward,
          roomA: eb.roomId,
          edgeA: eb.edgeIdx,
          edgeStartInA: loB,
          roomB: ea.roomId,
          edgeB: ea.edgeIdx,
          edgeStartInB: lo
        });
      }
    }
  }

  segments.sort(
    (a, b) =>
      a.p0[1] - b.p0[1] ||
      a.p0[0] - b.p0[0] ||
      a.p1[1] - b.p1[1] ||
      a.p1[0] - b.p1[0]
  );
  segments.forEach((seg, idx) => {
    seg.id = `wall_int_${idx}`;
  });

  for (const ea of rawEdges) {
    const merged = mergeIntervals(ea.sharedIntervals.map(([a, b]) => [a, b]));
    let cursor = 0;
    const freeIntervals = [];
    for (const [a, b] of merged) {
      if (a - cursor > 0.04) {
        freeIntervals.push([cursor, a]);
      }
      cursor = Math.max(cursor, b);
    }
    if (ea.len - cursor > 0.04) {
      freeIntervals.push([cursor, ea.len]);
    }

    for (const [lo, hi] of freeIntervals) {
      const s0 = [ea.p0[0] + ea.dir[0] * lo, ea.p0[1] + ea.dir[1] * lo];
      const s1 = [ea.p0[0] + ea.dir[0] * hi, ea.p0[1] + ea.dir[1] * hi];
      segments.push({
        id: `wall_ext_${segments.length}`,
        kind: 'exterior',
        thickness: extThick,
        p0: s0,
        p1: s1,
        length: hi - lo,
        dir: ea.dir,
        normal: ea.outward,
        roomA: ea.roomId,
        edgeA: ea.edgeIdx,
        edgeStartInA: lo,
        roomB: 'outside',
        edgeB: -1,
        edgeStartInB: 0
      });
    }
  }

  return { rawEdges, segments };
}

function mergeIntervals(intervals) {
  if (!intervals.length) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const out = [sorted[0].slice()];
  for (let i = 1; i < sorted.length; i++) {
    const prev = out[out.length - 1];
    const curr = sorted[i];
    if (curr[0] <= prev[1] + 1e-3) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      out.push(curr.slice());
    }
  }
  return out;
}

/** 检测平行相邻房间外边之间的近似缝隙并给出对齐目标顶点。 */
export function findNearWallGaps(rooms, minGap = 0.035, maxGap = 0.3) {
  const gaps = [];
  for (let i = 0; i < rooms.length; i++) {
    const rA = rooms[i];
    const pA = rA.polygon;
    for (let j = i + 1; j < rooms.length; j++) {
      const rB = rooms[j];
      const pB = rB.polygon;

      for (let ea = 0; ea < pA.length; ea++) {
        const a0 = pA[ea];
        const a1 = pA[(ea + 1) % pA.length];
        const lenA = dist2D(a0, a1);
        if (lenA <= 0.1) continue;
        const dirA = [(a1[0] - a0[0]) / lenA, (a1[1] - a0[1]) / lenA];
        const outA = edgeOutwardNormal(a0, a1);

        for (let eb = 0; eb < pB.length; eb++) {
          const b0 = pB[eb];
          const b1 = pB[(eb + 1) % pB.length];
          const lenB = dist2D(b0, b1);
          if (lenB <= 0.1) continue;
          const outB = edgeOutwardNormal(b0, b1);

          const normalDot = outA[0] * outB[0] + outA[1] * outB[1];
          if (normalDot > -0.995) continue;

          const signedGap = (b0[0] - a0[0]) * outA[0] + (b0[1] - a0[1]) * outA[1];
          const absGap = Math.abs(signedGap);
          if (absGap <= minGap || absGap >= maxGap) continue;

          const t0 = (b0[0] - a0[0]) * dirA[0] + (b0[1] - a0[1]) * dirA[1];
          const t1 = (b1[0] - a0[0]) * dirA[0] + (b1[1] - a0[1]) * dirA[1];
          const overlap = Math.min(lenA, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
          if (overlap < 0.25) continue;

          const alignedB0 = snapPoint5cm([
            b0[0] - signedGap * outA[0],
            b0[1] - signedGap * outA[1]
          ]);
          const alignedB1 = snapPoint5cm([
            b1[0] - signedGap * outA[0],
            b1[1] - signedGap * outA[1]
          ]);

          gaps.push({
            roomAIndex: i,
            roomAId: rA.id,
            edgeA: ea,
            roomBIndex: j,
            roomBId: rB.id,
            edgeB: eb,
            gap: Number(absGap.toFixed(3)),
            fromVertices: [b0, b1],
            targetVertices: [alignedB0, alignedB1]
          });
        }
      }
    }
  }
  return gaps;
}

/** 计算家具二维有向包围盒 (4 个角点，obb[3]->obb[2] 为 +Z 正面边)。 */
export function furnitureOBB2D(x, y, width, depth, rotDeg = 0) {
  const rad = (rotDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const local = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd]
  ];
  return local.map(([lx, ly]) => [x + lx * c - ly * s, y + lx * s + ly * c]);
}
