/**
 * Zero-dependency deterministic glTF 2.0 Binary (.glb) compiler for ha-3d-floorplan.
 * Generates clean indexed triangle meshes (floors, cutaway walls, lintels, sills,
 * baseboards, doors, windows, 20 parametric furniture presets, luminaire diffusers)
 * and embeds complete runtime lighting metadata in scene.extras.ha3dHome.
 */
import crypto from 'node:crypto';
import {
  triangulatePolygon,
  polygonLabelPoint,
  pointInPolygon,
  dist2D
} from './geometry-2d.mjs';
import {
  MeshAccumulator,
  buildFurniturePreset,
  createPlacementTransform
} from './furniture-presets.mjs';

function srgbChannelToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function hexToLinearRgba(hex, alpha = 1.0) {
  const clean = String(hex).replace('#', '');
  const n = Number.parseInt(clean, 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  return [
    Number(srgbChannelToLinear(r).toFixed(6)),
    Number(srgbChannelToLinear(g).toFixed(6)),
    Number(srgbChannelToLinear(b).toFixed(6)),
    alpha
  ];
}

function buildMaterialDefs(wallColorHex) {
  return {
    floor_wood: { hex: '#c4ab8d', roughness: 0.78, metalness: 0.0, ohKind: 'floor_wood' },
    floor_walnut_wood: { hex: '#946d4c', roughness: 0.74, metalness: 0.0, ohKind: 'floor_walnut_wood' },
    floor_tile: { hex: '#dfd6c9', roughness: 0.68, metalness: 0.0, ohKind: 'floor_tile' },
    floor_stone: { hex: '#d3cabf', roughness: 0.84, metalness: 0.0, ohKind: 'floor_stone' },
    floor_rug: { hex: '#dac8b0', roughness: 0.95, metalness: 0.0, ohKind: 'rug' },
    wall_plaster: { hex: wallColorHex || '#f6ecdf', roughness: 0.92, metalness: 0.0, ohKind: 'wall' },
    wall_cut_cap: { hex: '#cbbda9', roughness: 0.94, metalness: 0.0, ohKind: 'wall_cap' },
    baseboard_wood: { hex: '#cbb396', roughness: 0.8, metalness: 0.0, ohKind: 'baseboard' },
    door_wood: { hex: '#cfb699', roughness: 0.76, metalness: 0.0, ohKind: 'door' },
    window_frame: { hex: '#766b60', roughness: 0.58, metalness: 0.14, ohKind: 'frame' },
    window_glass: { hex: '#edf5f7', alpha: 0.24, roughness: 0.15, metalness: 0.0, alphaMode: 'BLEND', doubleSided: true, ohKind: 'glass' },
    furn_walnut: { hex: '#785035', roughness: 0.74, metalness: 0.0, ohKind: 'walnut' },
    furn_oak: { hex: '#c69d72', roughness: 0.76, metalness: 0.0, ohKind: 'oak' },
    furn_linen: { hex: '#dfd1be', roughness: 0.92, metalness: 0.0, ohKind: 'linen' },
    furn_linen_light: { hex: '#eee4d5', roughness: 0.92, metalness: 0.0, ohKind: 'linen_light' },
    furn_oatmeal: { hex: '#e6d9c6', roughness: 0.94, metalness: 0.0, ohKind: 'oatmeal' },
    furn_cabinet_ivory: { hex: '#f2eae0', roughness: 0.8, metalness: 0.0, ohKind: 'cabinet' },
    furn_ceramic: { hex: '#faf5ed', roughness: 0.52, metalness: 0.0, ohKind: 'ceramic' },
    furn_stone: { hex: '#dfd8ce', roughness: 0.7, metalness: 0.0, ohKind: 'stone' },
    furn_terracotta: { hex: '#c58564', roughness: 0.88, metalness: 0.0, ohKind: 'terracotta' },
    furn_sage: { hex: '#94a694', roughness: 0.9, metalness: 0.0, ohKind: 'sage' },
    furn_foliage: { hex: '#638252', roughness: 0.88, metalness: 0.0, doubleSided: true, ohKind: 'foliage' },
    furn_metal: { hex: '#bbb4ab', roughness: 0.42, metalness: 0.35, ohKind: 'metal' },
    furn_charcoal: { hex: '#49433d', roughness: 0.65, metalness: 0.12, ohKind: 'charcoal' },
    luminaire_diffuser: { hex: '#fff8ec', roughness: 0.45, metalness: 0.0, ohKind: 'luminaire' }
  };
}

/** Add an oriented wall slab along segment axis from t0..t1, height y0..y1, thickness centered at normalOffset. */
function addOrientedSlab(acc, sideMat, topMat, seg, t0, t1, y0, y1, thickness, normalOffset = 0) {
  const len = t1 - t0;
  if (len <= 1e-4 || y1 - y0 <= 1e-4) return;
  const tm = (t0 + t1) * 0.5;
  const cx = seg.p0[0] + seg.dir[0] * tm + seg.normal[0] * normalOffset;
  const cz = seg.p0[1] + seg.dir[1] * tm + seg.normal[1] * normalOffset;
  // Local box X along seg.dir, local Z along seg.normal:
  // Since seg.normal = [dir.y, -dir.x], rotating local (+X=[1,0], +Z=[0,1]) to (dir, -normal)
  // Using transformPoint: x' = lx*cos - lz*sin, z' = lx*sin + lz*cos
  // Set cos = dir[0], sin = dir[1] => +X maps to [dir[0], dir[1]], +Z maps to [-dir[1], dir[0]] = -seg.normal!
  const tf = {
    tx: cx,
    ty: 0,
    tz: cz,
    cos: seg.dir[0],
    sin: seg.dir[1]
  };
  const hx = len * 0.5;
  const hz = thickness * 0.5;

  // Four vertical faces + bottom face use sideMat; top face uses topMat
  acc.addQuad(sideMat, [hx, y0, hz], [hx, y0, -hz], [hx, y1, -hz], [hx, y1, hz], tf);
  acc.addQuad(sideMat, [-hx, y0, -hz], [-hx, y0, hz], [-hx, y1, hz], [-hx, y1, -hz], tf);
  acc.addQuad(sideMat, [-hx, y0, hz], [hx, y0, hz], [hx, y1, hz], [-hx, y1, hz], tf);
  acc.addQuad(sideMat, [hx, y0, -hz], [-hx, y0, -hz], [-hx, y1, -hz], [hx, y1, -hz], tf);
  acc.addQuad(sideMat, [-hx, y0, -hz], [hx, y0, -hz], [hx, y0, hz], [-hx, y0, hz], tf);
  acc.addQuad(topMat, [-hx, y1, hz], [hx, y1, hz], [hx, y1, -hz], [-hx, y1, -hz], tf);
}

/** Build floor slab mesh for all rooms (supporting concave L-shapes and raised bay platforms). */
function buildFloorsGroup(rooms) {
  const acc = new MeshAccumulator();
  const baseBottom = -0.08;

  for (const room of rooms) {
    const matKey = `floor_${room.floor_finish || 'wood'}`;
    const poly = room.polygon;
    const tris = triangulatePolygon(poly);
    const yTop = room.sill_height || 0;
    const b = acc.bucket(matKey);

    // Top horizontal floor surface (normal = [0, 1, 0])
    // In (X=east, Z=south), poly has positive signedArea2D (e.g. [0,0]->[4,0]->[4,3]->[0,3]).
    // Triangle (p0, p2, p1) has (p2-p0) x (p1-p0) pointing to +Y!
    const topBase = b.positions.length / 3;
    for (const [x, z] of poly) {
      b.positions.push(x, yTop, z);
      b.normals.push(0, 1, 0);
    }
    for (const [i0, i1, i2] of tris) {
      b.indices.push(topBase + i0, topBase + i2, topBase + i1);
    }

    // Bottom horizontal surface (normal = [0, -1, 0])
    const botBase = b.positions.length / 3;
    for (const [x, z] of poly) {
      b.positions.push(x, baseBottom, z);
      b.normals.push(0, -1, 0);
    }
    for (const [i0, i1, i2] of tris) {
      b.indices.push(botBase + i0, botBase + i1, botBase + i2);
    }

    // Side skirt edges (especially visible for raised bay windows & outer perimeter)
    const skirtMat = yTop > 0.05 ? 'wall_plaster' : matKey;
    for (let i = 0; i < poly.length; i++) {
      const [x0, z0] = poly[i];
      const [x1, z1] = poly[(i + 1) % poly.length];
      acc.addQuad(
        skirtMat,
        [x0, baseBottom, z0],
        [x0, yTop, z0],
        [x1, yTop, z1],
        [x1, baseBottom, z1]
      );
    }
  }
  return acc;
}

/** Build cutaway walls, lintels, window sills, baseboards, and door/window joinery. */
function buildWallsAndOpeningsGroups(norm) {
  const wallsAcc = new MeshAccumulator();
  const openingsAcc = new MeshAccumulator();

  const wallH = norm.wall.height;
  const bbH = norm.wall.baseboard_height;
  const roomById = new Map(norm.rooms.map((r) => [r.id, r]));

  const openingsBySeg = new Map();
  for (const op of norm.openings) {
    const list = openingsBySeg.get(op.segmentId) || [];
    list.push(op);
    openingsBySeg.set(op.segmentId, list);
  }

  for (const seg of norm.wallSegments) {
    const ops = (openingsBySeg.get(seg.id) || []).slice().sort((a, b) => a.offset - b.offset);
    const thick = seg.thickness;
    // Corner mitre extension so perpendicular exterior/interior walls close cleanly without corner notches
    const padStart = seg.kind === 'exterior' ? thick * 0.5 : thick * 0.45;
    const padEnd = seg.kind === 'exterior' ? thick * 0.5 : thick * 0.45;

    let cursor = -padStart;
    for (const op of ops) {
      const oStart = Math.max(0, op.offset);
      const oEnd = Math.min(seg.length, op.offset + op.width);

      // Solid full-height wall before opening
      if (oStart > cursor + 0.005) {
        addOrientedSlab(wallsAcc, 'wall_plaster', 'wall_cut_cap', seg, cursor, oStart, 0, wallH, thick, 0);
        addBaseboardsForSpan(wallsAcc, seg, Math.max(0, cursor), oStart, bbH, roomById);
      }

      // Lintel wall above opening [top..wallH]
      const opTop = op.sill + op.height;
      if (wallH - opTop > 0.02) {
        addOrientedSlab(wallsAcc, 'wall_plaster', 'wall_cut_cap', seg, oStart, oEnd, opTop, wallH, thick, 0);
      }

      // Sill wall below window [0..sill]
      if (op.sill > 0.02) {
        addOrientedSlab(wallsAcc, 'wall_plaster', 'furn_stone', seg, oStart, oEnd, 0, op.sill, thick, 0);
        if (op.sill > bbH + 0.02) {
          addBaseboardsForSpan(wallsAcc, seg, oStart, oEnd, bbH, roomById);
        }
      }

      // Build opening joinery (door frame + leaf, sliding glass door, or window frame + glass)
      buildOpeningJoinery(openingsAcc, seg, op, oStart, oEnd);

      cursor = Math.max(cursor, oEnd);
    }

    // Solid full-height wall after last opening
    const finalEnd = seg.length + padEnd;
    if (finalEnd > cursor + 0.005) {
      addOrientedSlab(wallsAcc, 'wall_plaster', 'wall_cut_cap', seg, cursor, finalEnd, 0, wallH, thick, 0);
      if (seg.length > Math.max(0, cursor) + 0.01) {
        addBaseboardsForSpan(wallsAcc, seg, Math.max(0, cursor), seg.length, bbH, roomById);
      }
    }
  }

  return { wallsAcc, openingsAcc };
}

function addBaseboardsForSpan(acc, seg, t0, t1, bbH, roomById) {
  if (bbH <= 0.005 || t1 - t0 <= 0.04) return;
  const bbThick = 0.014;
  const halfWall = seg.thickness * 0.5;

  // Side A (-seg.normal faces into roomA)
  const roomA = roomById.get(seg.roomA);
  const yBaseA = roomA?.sill_height || 0;
  if (yBaseA < 0.05 && roomA?.type !== 'bath') {
    addOrientedSlab(acc, 'baseboard_wood', 'baseboard_wood', seg, t0, t1, yBaseA, yBaseA + bbH, bbThick, -(halfWall + bbThick * 0.45));
  }

  // Side B (+seg.normal faces into roomB for interior walls)
  if (seg.kind === 'interior') {
    const roomB = roomById.get(seg.roomB);
    const yBaseB = roomB?.sill_height || 0;
    if (yBaseB < 0.05 && roomB?.type !== 'bath') {
      addOrientedSlab(acc, 'baseboard_wood', 'baseboard_wood', seg, t0, t1, yBaseB, yBaseB + bbH, bbThick, halfWall + bbThick * 0.45);
    }
  }
}

function buildOpeningJoinery(acc, seg, op, t0, t1) {
  if (op.type === 'open') return; // Clean archway without joinery

  const width = t1 - t0;
  if (width <= 0.08) return;
  const frameT = 0.04;
  const jambDepth = seg.thickness + 0.016;
  const y0 = op.sill;
  const y1 = op.sill + op.height;

  if (op.type === 'window' || op.type === 'bay_window' || op.type === 'french_window') {
    // Window outer frame
    addOrientedSlab(acc, 'window_frame', 'window_frame', seg, t0, t0 + frameT, y0, y1, seg.thickness * 0.55, 0);
    addOrientedSlab(acc, 'window_frame', 'window_frame', seg, t1 - frameT, t1, y0, y1, seg.thickness * 0.55, 0);
    addOrientedSlab(acc, 'window_frame', 'window_frame', seg, t0, t1, y1 - frameT, y1, seg.thickness * 0.55, 0);
    addOrientedSlab(acc, 'window_frame', 'window_frame', seg, t0, t1, y0, y0 + frameT, seg.thickness * 0.55, 0);

    // Center mullion(s) for wide windows
    const panes = Math.max(1, Math.round(width / 1.05));
    for (let p = 1; p < panes; p++) {
      const tm = t0 + (width * p) / panes;
      addOrientedSlab(acc, 'window_frame', 'window_frame', seg, tm - 0.016, tm + 0.016, y0 + frameT, y1 - frameT, 0.036, 0);
    }

    // Translucent glass pane
    addOrientedSlab(acc, 'window_glass', 'window_glass', seg, t0 + frameT, t1 - frameT, y0 + frameT, y1 - frameT, 0.016, 0);
  } else if (op.type === 'sliding') {
    // Dual overlapping narrow-bezel glass sliding doors
    addOrientedSlab(acc, 'window_frame', 'window_frame', seg, t0, t0 + 0.035, y0, y1, jambDepth, 0);
    addOrientedSlab(acc, 'window_frame', 'window_frame', seg, t1 - 0.035, t1, y0, y1, jambDepth, 0);
    addOrientedSlab(acc, 'window_frame', 'window_frame', seg, t0, t1, y1 - 0.035, y1, jambDepth, 0);

    const mid = (t0 + t1) * 0.5;
    // Left panel slightly closed, right panel slightly slid open for visual readability
    const pA0 = t0 + 0.03;
    const pA1 = mid + 0.03;
    const pB0 = mid - 0.18;
    const pB1 = t1 - 0.21;
    for (const [s0, s1, nOff] of [[pA0, pA1, -0.022], [pB0, pB1, 0.022]]) {
      if (s1 - s0 <= 0.1) continue;
      addOrientedSlab(acc, 'window_frame', 'window_frame', seg, s0, s0 + 0.028, y0, y1 - 0.035, 0.028, nOff);
      addOrientedSlab(acc, 'window_frame', 'window_frame', seg, s1 - 0.028, s1, y0, y1 - 0.035, 0.028, nOff);
      addOrientedSlab(acc, 'window_glass', 'window_glass', seg, s0 + 0.028, s1 - 0.028, y0 + 0.02, y1 - 0.05, 0.012, nOff);
    }
  } else {
    // Swinging wooden door: jambs + ajar leaf (26 deg open into op.swingsInto room)
    addOrientedSlab(acc, 'door_wood', 'door_wood', seg, t0, t0 + frameT, y0, y1, jambDepth, 0);
    addOrientedSlab(acc, 'door_wood', 'door_wood', seg, t1 - frameT, t1, y0, y1, jambDepth, 0);
    addOrientedSlab(acc, 'door_wood', 'door_wood', seg, t0, t1, y1 - frameT, y1, jambDepth, 0);

    const leafW = Math.max(0.2, width - frameT * 2);
    const leafH = Math.max(0.4, op.height - frameT - 0.01);
    const rightHinge =
      typeof op.hingeAtEnd === 'boolean' ? op.hingeAtEnd : String(op.swing || '').includes('right');
    const swingNormalSign =
      typeof op.swingNormalSign === 'number'
        ? op.swingNormalSign
        : String(op.swing || '').startsWith('out')
          ? 1
          : -1;
    const hingeT = rightHinge ? t1 - frameT : t0 + frameT;
    const hx = seg.p0[0] + seg.dir[0] * hingeT;
    const hz = seg.p0[1] + seg.dir[1] * hingeT;

    const closedDir = rightHinge ? [-seg.dir[0], -seg.dir[1]] : [seg.dir[0], seg.dir[1]];
    const intoDir = [seg.normal[0] * swingNormalSign, seg.normal[1] * swingNormalSign];
    const ajarRad = 0.46;
    const cos = closedDir[0] * Math.cos(ajarRad) + intoDir[0] * Math.sin(ajarRad);
    const sin = closedDir[1] * Math.cos(ajarRad) + intoDir[1] * Math.sin(ajarRad);

    const tf = {
      tx: hx + cos * (leafW * 0.5),
      ty: y0,
      tz: hz + sin * (leafW * 0.5),
      cos,
      sin
    };
    acc.addBox('door_wood', 0, leafH * 0.5, 0, leafW, leafH, 0.042, tf);
    // Minimalist lever handle on latch side (+leafW * 0.38 from center, since hinge is always at -leafW * 0.5)
    acc.addBox('furn_metal', leafW * 0.38, Math.min(1.0, leafH * 0.5), 0, 0.11, 0.022, 0.09, tf);
  }
}

/** Build subtle physical luminaire fixtures so ceiling lights/strips look grounded in 3D. */
function buildLuminairesGroup(lights) {
  const acc = new MeshAccumulator();
  for (const l of lights) {
    const [x, y, z] = l.position;
    if (l.kind === 'strip' && Array.isArray(l.span)) {
      const [x0, z0, x1, z1] = l.span;
      const sx = Math.max(0.05, Math.abs(x1 - x0));
      const sz = Math.max(0.05, Math.abs(z1 - z0));
      acc.addBox('luminaire_diffuser', (x0 + x1) * 0.5, y, (z0 + z1) * 0.5, sx, 0.024, sz);
    } else if (l.kind === 'spot') {
      acc.addCylinder('furn_ceramic', x, y - 0.018, y + 0.01, z, 0.055, 0.055, 10);
      acc.addCylinder('luminaire_diffuser', x, y - 0.02, y - 0.015, z, 0.038, 0.038, 10);
    } else if (l.kind === 'lamp') {
      const tf = createPlacementTransform(x, 0, z, 0);
      acc.addCylinder('furn_walnut', 0, 0, 0.025, 0, 0.16, 0.15, 12, tf);
      acc.addCylinder('furn_metal', 0, 0.025, Math.max(0.4, y - 0.18), 0, 0.014, 0.014, 8, tf);
      acc.addCylinder('luminaire_diffuser', 0, Math.max(0.35, y - 0.22), y + 0.04, 0, 0.19, 0.13, 14, tf);
    } else {
      // Minimalist flush ceiling drum luminaire
      acc.addCylinder('furn_cabinet_ivory', x, y - 0.035, y + 0.015, z, 0.24, 0.25, 16);
      acc.addCylinder('luminaire_diffuser', x, y - 0.042, y - 0.032, z, 0.22, 0.22, 16);
    }
  }
  return acc;
}

/** Construct scene.extras.ha3dHome metadata from normalized floorplan. */
export function buildHa3dHomeMetadata(norm) {
  const roomIndexById = new Map();
  const roomsMeta = norm.rooms.map((r, i) => {
    const idx1 = i + 1;
    roomIndexById.set(r.id, idx1);
    const [cx, cz] = polygonLabelPoint(r.polygon);
    return {
      id: r.id,
      index: idx1,
      name: r.name,
      type: r.type,
      polygon: r.polygon,
      center: [Number(cx.toFixed(3)), Number((r.sill_height || 0).toFixed(3)), Number(cz.toFixed(3))],
      area: r.area,
      sillHeight: r.sill_height || 0
    };
  });

  // Open light-transmitting passages (open archways, glass sliding doors, bay window openings)
  const openPairsSet = new Set();
  const openNeighbors = new Map(norm.rooms.map((r) => [r.id, new Set()]));
  const addPassage = (a, b) => {
    if (!a || !b || a === 'outside' || b === 'outside' || a === b) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    openPairsSet.add(key);
    openNeighbors.get(a)?.add(b);
    openNeighbors.get(b)?.add(a);
  };

  for (const op of norm.openings) {
    if ((op.type === 'open' || op.type === 'sliding') && Array.isArray(op.between)) {
      addPassage(op.between[0], op.between[1]);
    }
  }
  const roomById = new Map(norm.rooms.map((r) => [r.id, r]));
  for (const seg of norm.wallSegments) {
    if (seg.kind === 'interior') {
      const rA = roomById.get(seg.roomA);
      const rB = roomById.get(seg.roomB);
      if (rA?.type === 'bay' || rB?.type === 'bay') {
        addPassage(seg.roomA, seg.roomB);
      }
    }
  }

  const openPassages = [...openPairsSet].map((k) => k.split('|'));
  const segById = new Map(norm.wallSegments.map((s) => [s.id, s]));

  // Curtains metadata with inward normal pointing into room
  const curtainsMeta = norm.curtains.map((c) => {
    const room = roomById.get(c.room);
    const dx = c.end[0] - c.start[0];
    const dz = c.end[1] - c.start[1];
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    // Choose normal perpendicular to curtain rail that points inside the room
    const n1 = [-tz, tx];
    const n2 = [tz, -tx];
    const mid = [(c.start[0] + c.end[0]) * 0.5, (c.start[1] + c.end[1]) * 0.5];
    let inward = n1;
    if (room) {
      const probe1 = [mid[0] + n1[0] * 0.25, mid[1] + n1[1] * 0.25];
      if (!pointInPolygon(probe1, room.polygon, 0.02)) {
        inward = n2;
      }
    }
    return {
      id: c.id,
      name: c.name,
      roomId: c.room,
      roomIndex: roomIndexById.get(c.room) || 0,
      windowId: c.window_id || null,
      start: c.start,
      end: c.end,
      inwardNormal: [Number(inward[0].toFixed(5)), Number(inward[1].toFixed(5))],
      bottom: c.bottom,
      top: c.top,
      mode: c.mode,
      color: c.color,
      openFraction: c.open_fraction
    };
  });

  // Windows metadata for daylight aperture shader
  const windowsMeta = [];
  for (const op of norm.openings) {
    if (op.type !== 'window' && op.type !== 'bay_window' && op.type !== 'french_window') continue;
    const seg = segById.get(op.segmentId);
    if (!seg) continue;

    const midT = op.offset + op.width * 0.5;
    const cx = seg.p0[0] + seg.dir[0] * midT;
    const cz = seg.p0[1] + seg.dir[1] * midT;
    const cy = op.sill + op.height * 0.5;

    // Pair with explicit or nearest curtain
    let linkedCurtain = curtainsMeta.find((c) => c.windowId === op.id);
    if (!linkedCurtain) {
      let bestDist = 0.95;
      for (const c of curtainsMeta) {
        const cmx = (c.start[0] + c.end[0]) * 0.5;
        const cmz = (c.start[1] + c.end[1]) * 0.5;
        const d = dist2D([cx, cz], [cmx, cmz]);
        if (d < bestDist) {
          bestDist = d;
          linkedCurtain = c;
        }
      }
    }

    // Recipient rooms: own room + any main room directly connected to a balcony or bay window
    const ownIdx = roomIndexById.get(op.room) || 0;
    const recipients = new Set([ownIdx]);
    const hostRoom = roomById.get(op.room);
    if (hostRoom && (hostRoom.type === 'balcony' || hostRoom.type === 'bay')) {
      for (const nbId of openNeighbors.get(op.room) || []) {
        const nbIdx = roomIndexById.get(nbId);
        if (nbIdx) recipients.add(nbIdx);
        // If connected curtain sits on the balcony threshold inside the main room, link it too!
        if (!linkedCurtain) {
          const nbCurtain = curtainsMeta.find((c) => c.roomId === nbId);
          if (nbCurtain) linkedCurtain = nbCurtain;
        }
      }
    }

    windowsMeta.push({
      id: op.id,
      roomId: op.room,
      roomIndex: ownIdx,
      recipientRoomIndices: [...recipients].filter((v) => v > 0),
      type: op.type,
      center: [Number(cx.toFixed(4)), Number(cy.toFixed(4)), Number(cz.toFixed(4))],
      outwardNormal: [Number(seg.normal[0].toFixed(5)), 0, Number(seg.normal[1].toFixed(5))],
      tangent: [Number(seg.dir[0].toFixed(5)), 0, Number(seg.dir[1].toFixed(5))],
      width: Number(op.width.toFixed(4)),
      sill: Number(op.sill.toFixed(4)),
      top: Number((op.sill + op.height).toFixed(4)),
      curtainId: linkedCurtain ? linkedCurtain.id : null
    });
  }

  const lightsMeta = norm.lights.map((l) => ({
    id: l.id,
    name: l.name,
    roomId: l.room,
    roomIndex: roomIndexById.get(l.room) || 0,
    kind: l.kind,
    position: l.position,
    target: l.target,
    span: l.span,
    kelvin: l.kelvin,
    intensity: l.intensity,
    range: l.range,
    angle: l.angle,
    bounce: l.bounce
  }));

  const extPad = (norm.wall.exterior_thickness || 0.24) * 0.5;
  const minX = Number((norm.bounds.minX - extPad).toFixed(4));
  const minZ = Number((norm.bounds.minY - extPad).toFixed(4));
  const maxX = Number((norm.bounds.maxX + extPad).toFixed(4));
  const maxZ = Number((norm.bounds.maxY + extPad).toFixed(4));
  const maxH = Number(norm.wall.height.toFixed(4));

  return {
    schemaVersion: '1.0',
    title: norm.meta.title,
    bounds: {
      min: [minX, 0, minZ],
      max: [maxX, maxH, maxZ],
      paddedMin: [Number((minX - 0.5).toFixed(4)), 0, Number((minZ - 0.5).toFixed(4))],
      paddedMax: [Number((maxX + 0.5).toFixed(4)), maxH, Number((maxZ + 0.5).toFixed(4))]
    },
    maxHeight: maxH,
    cutHeight: Number(norm.wall.cut_height.toFixed(4)),
    northDeg: norm.north_deg,
    transform: {
      units: 'm',
      axes: 'X=East,Y=Up,Z=South'
    },
    rooms: roomsMeta,
    openPassages,
    windows: windowsMeta,
    curtains: curtainsMeta,
    lights: lightsMeta
  };
}

/**
 * Compile normalized floorplan into a deterministic glTF 2.0 binary (.glb) Buffer + content hash.
 * @param {object} norm - validationResult.normalized
 * @returns {{ buffer: Buffer, hash8: string, metadata: object, stats: object }}
 */
export function compileNormalizedToGlb(norm) {
  const matDefs = buildMaterialDefs(norm.wall.color);
  const floorsAcc = buildFloorsGroup(norm.rooms);
  const { wallsAcc, openingsAcc } = buildWallsAndOpeningsGroups(norm);
  const furnitureAcc = new MeshAccumulator();
  for (const item of norm.furniture) {
    buildFurniturePreset(furnitureAcc, item);
  }
  const luminairesAcc = buildLuminairesGroup(norm.lights);

  const groups = [
    { name: 'BuildingFloors', acc: floorsAcc },
    { name: 'BuildingWalls', acc: wallsAcc },
    { name: 'BuildingOpenings', acc: openingsAcc },
    { name: 'BuildingFurniture', acc: furnitureAcc },
    { name: 'BuildingLuminaires', acc: luminairesAcc }
  ];

  // Collect used material keys deterministically
  const usedMatKeys = [];
  const matIndexByKey = new Map();
  for (const g of groups) {
    for (const [matKey, b] of g.acc.buckets.entries()) {
      if (b.indices.length > 0 && !matIndexByKey.has(matKey)) {
        matIndexByKey.set(matKey, usedMatKeys.length);
        usedMatKeys.push(matKey);
      }
    }
  }

  const gltfMaterials = usedMatKeys.map((key) => {
    const def = Object.hasOwn(matDefs, key) ? matDefs[key] : matDefs.furn_linen;
    const mat = {
      name: key,
      pbrMetallicRoughness: {
        baseColorFactor: hexToLinearRgba(def.hex, def.alpha ?? 1.0),
        metallicFactor: def.metalness ?? 0.0,
        roughnessFactor: def.roughness ?? 0.85
      },
      extras: {
        ohKind: def.ohKind || key
      }
    };
    if (def.alphaMode) mat.alphaMode = def.alphaMode;
    if (def.doubleSided) mat.doubleSided = true;
    return mat;
  });

  const bufferChunks = [];
  let byteCursor = 0;
  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];
  const rootChildNodeIndices = [];

  let totalVertices = 0;
  let totalTriangles = 0;

  function appendAlignedBuffer(rawBuf, target) {
    const pad = (4 - (rawBuf.length % 4)) % 4;
    const aligned = pad > 0 ? Buffer.concat([rawBuf, Buffer.alloc(pad, 0)]) : rawBuf;
    const viewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: byteCursor,
      byteLength: rawBuf.length,
      ...(target ? { target } : {})
    });
    bufferChunks.push(aligned);
    byteCursor += aligned.length;
    return viewIndex;
  }

  for (const group of groups) {
    const childNodeIndices = [];

    for (const [matKey, bucket] of group.acc.buckets.entries()) {
      if (bucket.indices.length === 0) continue;
      const vCount = bucket.positions.length / 3;
      totalVertices += vCount;
      totalTriangles += bucket.indices.length / 3;

      // Compute exact VEC3 min/max required by glTF 2.0 specification & assert strictly finite floats
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      const posF32 = new Float32Array(bucket.positions.length);
      for (let i = 0; i < bucket.positions.length; i += 3) {
        const rx = bucket.positions[i];
        const ry = bucket.positions[i + 1];
        const rz = bucket.positions[i + 2];
        if (!Number.isFinite(rx) || !Number.isFinite(ry) || !Number.isFinite(rz)) {
          throw new Error(
            `Invalid non-finite POSITION vertex [${rx}, ${ry}, ${rz}] in ${group.name}_${matKey} at vertex ${i / 3}`
          );
        }
        const px = Math.fround(rx);
        const py = Math.fround(ry);
        const pz = Math.fround(rz);
        if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
          throw new Error(
            `Float32 overflow in POSITION vertex [${px}, ${py}, ${pz}] in ${group.name}_${matKey} at vertex ${i / 3}`
          );
        }
        posF32[i] = px;
        posF32[i + 1] = py;
        posF32[i + 2] = pz;
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (pz < minZ) minZ = pz;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
        if (pz > maxZ) maxZ = pz;
      }

      const normF32 = new Float32Array(bucket.normals.length);
      for (let i = 0; i < bucket.normals.length; i++) {
        const rn = bucket.normals[i];
        if (!Number.isFinite(rn)) {
          throw new Error(
            `Invalid non-finite NORMAL component (${rn}) in ${group.name}_${matKey} at index ${i}`
          );
        }
        const fn = Math.fround(rn);
        if (!Number.isFinite(fn)) {
          throw new Error(
            `Float32 overflow in NORMAL component (${fn}) in ${group.name}_${matKey} at index ${i}`
          );
        }
        normF32[i] = fn;
      }

      const useU32 = vCount > 65535;
      const idxArr = useU32 ? new Uint32Array(bucket.indices) : new Uint16Array(bucket.indices);

      const posView = appendAlignedBuffer(Buffer.from(posF32.buffer, posF32.byteOffset, posF32.byteLength), 34962);
      const normView = appendAlignedBuffer(Buffer.from(normF32.buffer, normF32.byteOffset, normF32.byteLength), 34962);
      const idxView = appendAlignedBuffer(Buffer.from(idxArr.buffer, idxArr.byteOffset, idxArr.byteLength), 34963);

      const posAcc = accessors.length;
      accessors.push({
        bufferView: posView,
        componentType: 5126, // FLOAT
        count: vCount,
        type: 'VEC3',
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ]
      });

      const normAcc = accessors.length;
      accessors.push({
        bufferView: normView,
        componentType: 5126, // FLOAT
        count: vCount,
        type: 'VEC3'
      });

      const idxAcc = accessors.length;
      accessors.push({
        bufferView: idxView,
        componentType: useU32 ? 5125 : 5123, // UNSIGNED_INT or UNSIGNED_SHORT
        count: idxArr.length,
        type: 'SCALAR'
      });

      const meshIndex = meshes.length;
      const ohKind = Object.hasOwn(matDefs, matKey) ? matDefs[matKey].ohKind : matKey;
      meshes.push({
        name: `${group.name}_${matKey}`,
        primitives: [
          {
            attributes: {
              POSITION: posAcc,
              NORMAL: normAcc
            },
            indices: idxAcc,
            material: matIndexByKey.get(matKey),
            mode: 4 // TRIANGLES
          }
        ],
        extras: { ohKind }
      });

      const nodeIndex = nodes.length;
      nodes.push({
        name: `${group.name}_${matKey}`,
        mesh: meshIndex,
        extras: { ohKind }
      });
      childNodeIndices.push(nodeIndex);
    }

    if (childNodeIndices.length > 0) {
      const groupNodeIndex = nodes.length;
      nodes.push({
        name: group.name,
        children: childNodeIndices
      });
      rootChildNodeIndices.push(groupNodeIndex);
    }
  }

  const binBuffer = Buffer.concat(bufferChunks);
  const binPad = (4 - (binBuffer.length % 4)) % 4;
  const binChunkData = binPad > 0 ? Buffer.concat([binBuffer, Buffer.alloc(binPad, 0x00)]) : binBuffer;

  const metadata = buildHa3dHomeMetadata(norm);

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'ha-3d-floorplan-compiler/1.0.0'
    },
    scene: 0,
    scenes: [
      {
        name: 'HA3DHomeScene',
        nodes: rootChildNodeIndices,
        extras: {
          ha3dHome: metadata
        }
      }
    ],
    nodes,
    meshes,
    materials: gltfMaterials,
    accessors,
    bufferViews,
    buffers: [
      {
        byteLength: binChunkData.length
      }
    ]
  };

  const jsonBytes = Buffer.from(JSON.stringify(gltfJson), 'utf8');
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jsonChunkData = jsonPad > 0
    ? Buffer.concat([jsonBytes, Buffer.alloc(jsonPad, 0x20)]) // Pad JSON chunk with ASCII space 0x20
    : jsonBytes;

  const totalByteLength = 12 + 8 + jsonChunkData.length + 8 + binChunkData.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF' magic
  header.writeUInt32LE(2, 4);          // version 2
  header.writeUInt32LE(totalByteLength, 8);

  const jsonChunkHeader = Buffer.alloc(8);
  jsonChunkHeader.writeUInt32LE(jsonChunkData.length, 0);
  jsonChunkHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binChunkHeader = Buffer.alloc(8);
  binChunkHeader.writeUInt32LE(binChunkData.length, 0);
  binChunkHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  const glbBuffer = Buffer.concat([
    header,
    jsonChunkHeader,
    jsonChunkData,
    binChunkHeader,
    binChunkData
  ]);

  const hash8 = crypto.createHash('sha256').update(glbBuffer).digest('hex').slice(0, 8);

  return {
    buffer: glbBuffer,
    hash8,
    metadata,
    stats: {
      byteLength: glbBuffer.length,
      vertices: totalVertices,
      triangles: totalTriangles,
      materials: gltfMaterials.length
    }
  };
}
