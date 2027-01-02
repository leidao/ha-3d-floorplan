/**
 * 512x512 RGBA DataTexture Heightfield + Room Index Rasterizer & 128x128 Room Soft-Light Pool.
 * Zero magic coordinates: everything derives from scene.extras.ha3dHome (uBounds, uMaxHeight, rooms[]).
 *   - R channel: normalized occluder height y / uMaxHeight (0..255)
 *   - G channel: room polygon index ID (1..MAX_ROOMS, 0 = outside)
 *   - B channel: 3x3 smoothed height helper
 *   - A channel: 255
 */
import {
  Box3,
  Vector3,
  DataTexture,
  RGBAFormat,
  UnsignedByteType,
  NearestFilter,
  LinearFilter,
  ClampToEdgeWrapping
} from 'three';

export const MAX_ROOMS = 32;

// Strict whitelist of architectural structure & grounded furniture occluders for heightfield baking.
// Explicitly excludes BuildingLuminaires, BuildingGlazing, BuildingWindows, CurtainPreviews, glass, lights, and ceiling trim.
export const ALLOWED_OCCLUDER_GROUPS = new Set([
  'BuildingFloors',
  'BuildingWalls',
  'BuildingBaseboards',
  'BuildingDoors',
  'BuildingFurniture'
]);

export const FORBIDDEN_OCCLUDER_GROUPS = new Set([
  'BuildingLuminaires',
  'BuildingWindows',
  'BuildingGlazing',
  'CurtainPreviews'
]);

export const ALLOWED_OCCLUDER_OH_KINDS = new Set([
  'floor_wood',
  'floor_walnut_wood',
  'floor_tile',
  'floor_stone',
  'rug',
  'wall',
  'wall_cap',
  'baseboard',
  'door',
  'walnut',
  'oak',
  'linen',
  'linen_light',
  'oatmeal',
  'cabinet',
  'ceramic',
  'stone',
  'terracotta',
  'sage',
  'foliage',
  'metal',
  'charcoal'
]);

const EXTERNAL_SKIP_KEYWORD_RE =
  /glass|glazing|luminaire|lamp|bulb|strip|spotlight|downlight|sconce|pendant|chandelier|curtain|blind|pelmet|cove|ceiling|roof|shadow/i;

const COLOR_TINT_ADJACENT_WORDS = new Set([
  'wood',
  'oak',
  'walnut',
  'linen',
  'fabric',
  'cotton',
  'grey',
  'gray',
  'beige',
  'stone',
  'tile',
  'marble',
  'plank'
]);

function isExternalNonOccluderName(rawName) {
  if (!rawName) return false;
  const str = String(rawName);
  if (EXTERNAL_SKIP_KEYWORD_RE.test(str)) return true;

  // Tokenize CamelCase, snake_case, kebab-case, and trailing digits to detect standalone `light` / `light_fixture`
  // without falsely skipping color-tint material names like `light_oak` or `furn_linen_light`
  const tokens = str
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/([a-zA-Z])(\d)/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === 'light' || tokens[i] === 'lights') {
      const prev = i > 0 ? tokens[i - 1] : '';
      const next = i + 1 < tokens.length ? tokens[i + 1] : '';
      if (!COLOR_TINT_ADJACENT_WORDS.has(prev) && !COLOR_TINT_ADJACENT_WORDS.has(next)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Determine whether a mesh is eligible to cast heightfield contact occlusion:
 *   Layer 1 (compiled models with `ohKind`): exact `ohKind` whitelist (100% passes `furn_linen_light`, zero name guessing).
 *   Layer 2 (external `.glb` without `ohKind`): full luminaire/glass/curtain name filter across mesh, ancestors & material.
 */
export function isHeightfieldOccluderMesh(obj, hasStandardGroups = true) {
  if (!obj || !obj.isMesh || !obj.geometry || !obj.visible) return false;
  const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
  if (mat?.transparent) return false;

  let inAllowedGroup = false;
  const ancestorNames = [];
  let cur = obj;
  while (cur) {
    const nm = cur.name || '';
    if (FORBIDDEN_OCCLUDER_GROUPS.has(nm)) return false;
    if (ALLOWED_OCCLUDER_GROUPS.has(nm)) inAllowedGroup = true;
    if (nm) ancestorNames.push(nm);
    cur = cur.parent;
  }

  // Layer 1: Known `ohKind` from ha-3d-floorplan compiler -> strict ohKind whitelist without name regex guessing
  const ohKind = mat?.userData?.ohKind || obj?.userData?.ohKind || null;
  if (ohKind) {
    const normalizedKind = String(ohKind).toLowerCase();
    const isAllowedKind =
      ALLOWED_OCCLUDER_OH_KINDS.has(normalizedKind) ||
      normalizedKind.startsWith('floor_') ||
      normalizedKind.startsWith('furn_');
    if (!isAllowedKind) return false;
    return hasStandardGroups ? inAllowedGroup : true;
  }

  // Layer 2: External .glb without `ohKind` -> filter mesh name, parent node names, and material name
  const matName = String(mat?.name || '');
  if (isExternalNonOccluderName(matName)) return false;
  for (const nm of ancestorNames) {
    if (isExternalNonOccluderName(nm)) return false;
  }

  if (hasStandardGroups) {
    return inAllowedGroup;
  }

  return true;
}

/**
 * Sample baked world height (in meters) at (worldX, worldZ) from a baked fieldInfo object.
 */
export function sampleBakedHeightAt(fieldInfo, worldX, worldZ) {
  if (!fieldInfo?.texture?.image?.data) return 0;
  const n = fieldInfo.resolution;
  const u = (worldX - fieldInfo.boundsLower.x) / fieldInfo.boundsSize.x;
  const v = (worldZ - fieldInfo.boundsLower.z) / fieldInfo.boundsSize.z;
  const px = Math.min(n - 1, Math.max(0, Math.floor(u * n)));
  const pz = Math.min(n - 1, Math.max(0, Math.floor(v * n)));
  const rByte = fieldInfo.texture.image.data[(pz * n + px) * 4];
  return (rByte / 255) * fieldInfo.maxHeight;
}

export function pointInPolyXZ(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    const hit = (zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

/**
 * Rasterize the RGBA heightfield (R) + room ID (G) DataTexture once on model load,
 * or instantly hydrate from a cached `Uint8Array` (`n * n * 4` RGBA or `n * n` R-height buffer).
 *
 * @param {import('three').Object3D} root
 * @param {object} metadata
 * @param {number | { resolution?: number, cachedUint8Array?: Uint8Array | null }} [resolution=512]
 * @param {Uint8Array | { cachedUint8Array?: Uint8Array | null, cachedData?: Uint8Array | null } | null} [cachedOrOpts=null]
 */
export function bakeFieldDataTexture(root, metadata, resolution = 512, cachedOrOpts = null) {
  let n = 512;
  let cachedBytes = null;

  if (typeof resolution === 'object' && resolution !== null) {
    if (Number.isFinite(resolution.resolution) && resolution.resolution >= 8) {
      n = Math.round(resolution.resolution);
    }
    cachedBytes = resolution.cachedUint8Array || resolution.cachedData || null;
  } else {
    if (Number.isFinite(resolution) && resolution >= 8) {
      n = Math.round(resolution);
    }
    if (cachedOrOpts instanceof Uint8Array) {
      cachedBytes = cachedOrOpts;
    } else if (cachedOrOpts && typeof cachedOrOpts === 'object') {
      cachedBytes = cachedOrOpts.cachedUint8Array || cachedOrOpts.cachedData || null;
    }
  }

  const rooms = Array.isArray(metadata?.rooms) ? metadata.rooms.slice(0, MAX_ROOMS) : [];

  // Derive bounds with 0.5m padding around model/rooms
  const box = root ? new Box3().setFromObject(root) : new Box3();
  let minX = box.isEmpty() ? Infinity : box.min.x;
  let minZ = box.isEmpty() ? Infinity : box.min.z;
  let maxX = box.isEmpty() ? -Infinity : box.max.x;
  let maxZ = box.isEmpty() ? -Infinity : box.max.z;
  let rawMaxY = box.isEmpty() ? 2.8 : Math.max(2.0, box.max.y);

  if (metadata?.bounds?.min && metadata?.bounds?.max) {
    minX = Math.min(minX, metadata.bounds.min[0]);
    minZ = Math.min(minZ, metadata.bounds.min[2]);
    maxX = Math.max(maxX, metadata.bounds.max[0]);
    maxZ = Math.max(maxZ, metadata.bounds.max[2]);
  }
  for (const r of rooms) {
    for (const [rx, rz] of r.polygon || []) {
      if (rx < minX) minX = rx;
      if (rz < minZ) minZ = rz;
      if (rx > maxX) maxX = rx;
      if (rz > maxZ) maxZ = rz;
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || minX > maxX) {
    minX = -1;
    maxX = 15;
  }
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ) || minZ > maxZ) {
    minZ = -1;
    maxZ = 15;
  }

  const pad = Number.isFinite(metadata?.fieldPadding) ? metadata.fieldPadding : 0.5;
  const lowerX = Number.isFinite(metadata?.fieldOrigin?.[0]) ? metadata.fieldOrigin[0] : minX - pad;
  const lowerZ = Number.isFinite(metadata?.fieldOrigin?.[1]) ? metadata.fieldOrigin[1] : minZ - pad;
  const spanX = Number.isFinite(metadata?.fieldSpan?.[0])
    ? metadata.fieldSpan[0]
    : Math.max(1.0, maxX - minX + pad * 2);
  const spanZ = Number.isFinite(metadata?.fieldSpan?.[1])
    ? metadata.fieldSpan[1]
    : Math.max(1.0, maxZ - minZ + pad * 2);

  // Leave ~13.8% headroom above wall top so wall caps don't saturate 255 (2.8 * 1.138392857 = 3.1875)
  const baseWallH = Number.isFinite(metadata?.maxHeight) ? metadata.maxHeight : rawMaxY;
  const uMaxHeight = Number.isFinite(metadata?.heightScaleMax)
    ? metadata.heightScaleMax
    : Math.max(2.5, baseWallH * 1.138392857);

  let rgba;
  let usedCache = false;

  if (cachedBytes instanceof Uint8Array && cachedBytes.length === n * n * 4) {
    // Fast path 1: Full pre-baked RGBA height + room-ID buffer reused directly from IndexedDB
    rgba = new Uint8Array(cachedBytes);
    usedCache = true;
  } else {
    let heightBuf;
    if (cachedBytes instanceof Uint8Array && cachedBytes.length === n * n) {
      // Fast path 2: Pre-baked single-channel height buffer reused without triangle traversal
      heightBuf = cachedBytes;
      usedCache = true;
    } else {
      heightBuf = new Uint8Array(n * n);
      const vertex = new Vector3();

      let hasStandardGroups = false;
      if (root && typeof root.traverse === 'function') {
        root.traverse((obj) => {
          if (ALLOWED_OCCLUDER_GROUPS.has(obj.name) || FORBIDDEN_OCCLUDER_GROUPS.has(obj.name)) {
            hasStandardGroups = true;
          }
        });

        root.updateMatrixWorld(true);
        root.traverse((obj) => {
          if (!isHeightfieldOccluderMesh(obj, hasStandardGroups)) return;

          const pos = obj.geometry.attributes.position;
          const idx = obj.geometry.index;
          if (!pos) return;

          const v = new Float32Array(3 * pos.count);
          for (let j = 0; j < pos.count; j++) {
            vertex.fromBufferAttribute(pos, j).applyMatrix4(obj.matrixWorld);
            v[3 * j] = ((vertex.x - lowerX) / spanX) * n - 0.5;
            v[3 * j + 1] = ((vertex.z - lowerZ) / spanZ) * n - 0.5;
            v[3 * j + 2] = (vertex.y / uMaxHeight) * 255;
          }

          const len = idx ? idx.count : pos.count;
          for (let j = 0; j < len; j += 3) {
            const a = 3 * (idx ? idx.getX(j) : j);
            const b = 3 * (idx ? idx.getX(j + 1) : j + 1);
            const c = 3 * (idx ? idx.getX(j + 2) : j + 2);
            const ax = v[a], az = v[a + 1], ay = v[a + 2];
            const bx = v[b], bz = v[b + 1];
            const cx = v[c], cz = v[c + 1];
            const x1 = bx - ax, z1 = bz - az;
            const x2 = cx - ax, z2 = cz - az;
            const det = x1 * z2 - z1 * x2;
            if (Math.abs(det) < 0.0001) continue;

            const minPx = Math.max(0, Math.ceil(Math.min(ax, bx, cx)));
            const maxPx = Math.min(n - 1, Math.floor(Math.max(ax, bx, cx)));
            const minPz = Math.max(0, Math.ceil(Math.min(az, bz, cz)));
            const maxPz = Math.min(n - 1, Math.floor(Math.max(az, bz, cz)));

            for (let pz = minPz; pz <= maxPz; pz++) {
              for (let px = minPx; px <= maxPx; px++) {
                const u = ((px - ax) * z2 - (pz - az) * x2) / det;
                const t = ((pz - az) * x1 - (px - ax) * z1) / det;
                if (u < -0.0001 || t < -0.0001 || u + t > 1.0001) continue;
                const yVal = ay + (v[b + 2] - ay) * u + (v[c + 2] - ay) * t;
                if (yVal > 0) {
                  const clamped = Math.min(255, Math.max(0, Math.round(yVal)));
                  const slot = pz * n + px;
                  if (clamped > heightBuf[slot]) heightBuf[slot] = clamped;
                }
              }
            }
          }
        });
      }
    }

    rgba = new Uint8Array(n * n * 4);
    // Fill RGBA: R = height, G = roomId (1..rooms.length), B = height, A = 255
    for (let pz = 0; pz < n; pz++) {
      const wz = lowerZ + ((pz + 0.5) / n) * spanZ;
      for (let px = 0; px < n; px++) {
        const wx = lowerX + ((px + 0.5) / n) * spanX;
        let roomId = 0;
        for (let r = 0; r < rooms.length; r++) {
          if (pointInPolyXZ(wx, wz, rooms[r].polygon)) {
            roomId = r + 1;
            break;
          }
        }
        const slot = pz * n + px;
        const base4 = slot * 4;
        rgba[base4] = heightBuf[slot];
        rgba[base4 + 1] = roomId;
        rgba[base4 + 2] = heightBuf[slot];
        rgba[base4 + 3] = 255;
      }
    }
  }

  const texture = new DataTexture(rgba, n, n, RGBAFormat, UnsignedByteType);
  // NearestFilter guarantees G channel roomId never interpolates into bogus intermediate room IDs!
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;

  return {
    texture,
    data: rgba,
    cached: usedCache,
    resolution: n,
    boundsLower: new Vector3(lowerX, 0, lowerZ),
    boundsSize: new Vector3(spanX, uMaxHeight, spanZ),
    maxHeight: uMaxHeight,
    rooms
  };
}

/**
 * Build per-room indirect bounce array (clamped to 0.31) + 128x128 soft light pool texture,
 * strictly isolated by room walls (only crossing declared openPassages).
 */
export function createRoomLightingField(fieldInfo, metadata, spotEntries, stripEntries) {
  const rooms = fieldInfo.rooms;
  const roomCount = Math.max(1, rooms.length);
  const roomColors = Array.from({ length: roomCount }, () => new Vector3(0, 0, 0));
  const roomIndexById = new Map(rooms.map((r, i) => [r.id, i]));

  const N = 128;
  const pixels = N * N;
  const glowBytes = new Uint8Array(pixels * 4);
  const energy = new Float32Array(pixels * 3);
  const glowTexture = new DataTexture(glowBytes, N, N, RGBAFormat, UnsignedByteType);
  glowTexture.minFilter = LinearFilter;
  glowTexture.magFilter = LinearFilter;
  glowTexture.wrapS = ClampToEdgeWrapping;
  glowTexture.wrapT = ClampToEdgeWrapping;
  glowTexture.needsUpdate = true;

  // Room geometric stats
  const roomStats = rooms.map((r) => {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    let area2 = 0;
    const poly = r.polygon || [];
    for (let i = 0; i < poly.length; i++) {
      const [x0, z0] = poly[i];
      const [x1, z1] = poly[(i + 1) % poly.length];
      area2 += x0 * z1 - z0 * x1;
      if (x0 < minX) minX = x0;
      if (z0 < minZ) minZ = z0;
      if (x0 > maxX) maxX = x0;
      if (z0 > maxZ) maxZ = z0;
    }
    return {
      id: r.id,
      area: Math.max(0.5, Math.abs(area2) * 0.5),
      wide: Math.max(0.8, maxX - minX),
      deep: Math.max(0.8, maxZ - minZ),
      poly
    };
  });

  // Open passages neighbor map (for balcony/archway soft threshold continuity while solid walls stay 100% opaque)
  const openMap = new Map(rooms.map((_, i) => [i, []]));
  for (const pair of metadata?.openPassages || []) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const ia = roomIndexById.get(pair[0]);
    const ib = roomIndexById.get(pair[1]);
    if (ia !== undefined && ib !== undefined && ia !== ib) {
      openMap.get(ia).push(ib);
      openMap.get(ib).push(ia);
    }
  }

  // Partition 128x128 texels by room index using the 512x512 G channel
  const roomTexels = Array.from({ length: rooms.length }, () => []);
  const fieldData = fieldInfo.texture.image.data;
  const fn = fieldInfo.resolution;
  for (let j = 0; j < pixels; j++) {
    const u = ((j % N) + 0.5) / N;
    const v = (Math.floor(j / N) + 0.5) / N;
    const fx = Math.min(fn - 1, Math.floor(u * fn));
    const fz = Math.min(fn - 1, Math.floor(v * fn));
    const rId = fieldData[(fz * fn + fx) * 4 + 1] - 1;
    if (rId >= 0 && rId < rooms.length) {
      roomTexels[rId].push(j);
    }
  }

  const weights = [];
  const lower = fieldInfo.boundsLower;
  const size = fieldInfo.boundsSize;

  function resolveRoomIdx(cfg) {
    if (cfg.roomId && roomIndexById.has(cfg.roomId)) {
      return roomIndexById.get(cfg.roomId);
    }
    const tx = cfg.span ? (cfg.span[0] + cfg.span[2]) * 0.5 : (cfg.target?.[0] ?? cfg.position?.[0] ?? 0);
    const tz = cfg.span ? (cfg.span[1] + cfg.span[3]) * 0.5 : (cfg.target?.[2] ?? cfg.position?.[2] ?? 0);
    return roomStats.findIndex((rs) => pointInPolyXZ(tx, tz, rs.poly));
  }

  function registerSource(cfg, sampleFn) {
    const rIdx = resolveRoomIdx(cfg);
    if (rIdx < 0 || rIdx >= roomStats.length) return;
    const { wide, deep, area } = roomStats[rIdx];
    const isStrip = Boolean(cfg.span);
    const cx = isStrip ? (cfg.span[0] + cfg.span[2]) * 0.5 : (cfg.target?.[0] ?? cfg.position[0]);
    const cz = isStrip ? (cfg.span[1] + cfg.span[3]) * 0.5 : (cfg.target?.[2] ?? cfg.position[2]);

    const isMain = cfg.kind === 'ceiling' || String(cfg.profile || '').endsWith('-main');
    const offAxis = (cfg.position?.[1] ?? 2.5) * Math.tan(cfg.angle ?? 0.72);
    let rx = Math.max(0.7, 0.78 * offAxis);
    let rz = rx;
    let gain = 0.34;
    let poolBounce = 0.04;

    if (isMain) {
      const scale = Math.sqrt(area / (wide * deep));
      rx = Math.max(1.08, 0.62 * wide * scale);
      rz = Math.max(1.12, 0.62 * deep * scale);
      gain = 0.86;
      poolBounce = 0.34;
    } else if (cfg.kind === 'lamp') {
      rx = 1.45;
      rz = 1.45;
      gain = 0.62;
      poolBounce = 0.08;
    }

    const candidateTexels = [...roomTexels[rIdx]];
    for (const nb of openMap.get(rIdx) || []) {
      candidateTexels.push(...roomTexels[nb]);
    }

    const indices = [];
    const factors = [];
    for (const j of candidateTexels) {
      const px = lower.x + ((j % N) + 0.5) * (size.x / N);
      const pz = lower.z + (Math.floor(j / N) + 0.5) * (size.z / N);
      const inOwnRoom = pointInPolyXZ(px, pz, roomStats[rIdx].poly);
      let k = 0;

      if (isStrip) {
        const [x0, z0, x1, z1] = cfg.span;
        const wSpan = Math.abs(x1 - x0);
        const dSpan = Math.abs(z1 - z0);
        const dx = Math.max(0, Math.abs(px - cx) - wSpan * 0.48);
        const dz = Math.max(0, Math.abs(pz - cz) - dSpan * 0.48);
        const spread = Math.min(1.48, 0.85 + 0.135 * Math.sqrt(Math.max(0.1, wSpan * dSpan)));
        k = 0.84 * Math.exp(-(dx * dx + dz * dz) / (spread * spread));
      } else {
        const d = ((px - cx) / rx) ** 2 + ((pz - cz) / rz) ** 2;
        k = (inOwnRoom ? poolBounce : poolBounce * 0.25) + gain * Math.exp(-d);
      }

      if (!inOwnRoom) {
        k *= 0.42; // Gentle threshold spill across open archway / glass sliding door only
      }

      if (k > 0.003) {
        indices.push(3 * j);
        factors.push(k);
      }
    }

    weights.push({
      roomIdx: rIdx,
      cfg,
      sample: sampleFn,
      indices: Uint16Array.from(indices),
      factors: Float32Array.from(factors)
    });
  }

  for (const s of spotEntries) {
    registerSource(s.config, () => [s.strength, s.light.color]);
  }
  for (const st of stripEntries) {
    registerSource(st.config, () => [st.level, st.color]);
  }

  const prev = new Float32Array(weights.length * 3);
  const tmpColor = new Vector3();

  function update() {
    // 1. Update per-room indirect bounce vector (clamped to 0.31 peak to prevent over-saturation)
    for (const c of roomColors) c.setScalar(0);

    for (const s of spotEntries) {
      if (!(s.strength > 0)) continue;
      const rIdx = resolveRoomIdx(s.config);
      if (rIdx < 0) continue;
      tmpColor.set(s.light.color.r, s.light.color.g, s.light.color.b);
      if (s.config.bounce && typeof s.config.bounce === 'object') {
        for (const [rName, weight] of Object.entries(s.config.bounce)) {
          const targetIdx = rooms.findIndex((rm) => rm.id === rName || rm.name === rName);
          if (targetIdx >= 0 && Number.isFinite(weight)) {
            roomColors[targetIdx].addScaledVector(tmpColor, weight * s.strength);
          }
        }
      } else {
        const bFactor = Number.isFinite(s.config.bounce) ? s.config.bounce * 0.22 : 0.18;
        roomColors[rIdx].addScaledVector(tmpColor, bFactor * s.strength);
      }
    }

    for (const st of stripEntries) {
      if (!(st.level > 0)) continue;
      const rIdx = resolveRoomIdx(st.config);
      if (rIdx >= 0) {
        tmpColor.set(st.color.r, st.color.g, st.color.b);
        const bFactor = Number.isFinite(st.config.bounce) ? st.config.bounce * 0.18 : 0.15;
        roomColors[rIdx].addScaledVector(tmpColor, bFactor * st.level);
      }
    }

    for (const rc of roomColors) {
      const peak = Math.max(rc.x, rc.y, rc.z);
      if (peak > 0.31) {
        rc.multiplyScalar(0.31 / peak);
      }
    }

    // 2. Incremental update of 128x128 roomGlow texture
    let changed = false;
    for (let i = 0; i < weights.length; i++) {
      const { indices, factors, sample } = weights[i];
      const [v, col] = sample();
      const off = 3 * i;
      const r = Math.fround(v * col.r);
      const g = Math.fround(v * col.g);
      const b = Math.fround(v * col.b);
      const dr = r - prev[off];
      const dg = g - prev[off + 1];
      const db = b - prev[off + 2];
      if (!dr && !dg && !db) continue;
      prev[off] = r;
      prev[off + 1] = g;
      prev[off + 2] = b;
      changed = true;
      for (let k = 0; k < indices.length; k++) {
        const j = indices[k];
        const w = factors[k];
        energy[j] += dr * w;
        energy[j + 1] += dg * w;
        energy[j + 2] += db * w;
      }
    }

    if (changed) {
      for (let j = 0, t = 0; j < energy.length; j += 3, t += 4) {
        const peak = Math.max(0, energy[j], energy[j + 1], energy[j + 2]);
        const scale = 127.5 / (1 + 0.42 * peak);
        glowBytes[t] = Math.min(255, Math.max(0, Math.round(scale * energy[j])));
        glowBytes[t + 1] = Math.min(255, Math.max(0, Math.round(scale * energy[j + 1])));
        glowBytes[t + 2] = Math.min(255, Math.max(0, Math.round(scale * energy[j + 2])));
        glowBytes[t + 3] = 255;
      }
      glowTexture.needsUpdate = true;
    }

    return changed;
  }

  return {
    roomCount,
    roomColors,
    glowTexture,
    sourceCount: weights.length,
    update,
    dispose() {
      glowTexture.dispose();
    }
  };
}
