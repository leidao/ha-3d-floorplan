#!/usr/bin/env node
/**
 * Zero-dependency deterministic floorplan schema, shorthand expander, auto-fixer & topology validator.
 * Defends against DoS (file size > 2MB, nesting depth > 64, NUL bytes) and
 * emits structured report.json diagnostics with actionable fix hints + 3-line concise error formatting.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  snap5cm,
  snapPoint5cm,
  dist2D,
  polygonArea2D,
  cleanPolygonVertices,
  ensureCCW,
  computeBounds2D,
  pointToSegment,
  pointInPolygon,
  polygonInteriorPoint,
  minBoundaryDist,
  edgeOutwardNormal,
  isCanonicalWallDir,
  hasSelfIntersection,
  polygonsIntersectionArea,
  extractWallSegments,
  findNearWallGaps,
  furnitureOBB2D
} from './geometry-2d.mjs';

export const MAX_INPUT_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_JSON_DEPTH = 64;
export const MAX_DIAGNOSTICS = 50;

export const VALID_ROOM_TYPES = new Set([
  'living',
  'dining',
  'bedroom',
  'study',
  'kitchen',
  'bath',
  'balcony',
  'bay',
  'corridor',
  'storage'
]);

const ROOM_TYPE_ALIASES = Object.freeze({
  living_room: 'living',
  livingroom: 'living',
  hall: 'living',
  lounge: 'living',
  dining_room: 'dining',
  diningroom: 'dining',
  master_bedroom: 'bedroom',
  second_bedroom: 'bedroom',
  guest_bedroom: 'bedroom',
  kids_bedroom: 'bedroom',
  office: 'study',
  bathroom: 'bath',
  washroom: 'bath',
  restroom: 'bath',
  wc: 'bath',
  toilet: 'bath',
  hallway: 'corridor',
  entry: 'corridor',
  entryway: 'corridor',
  foyer: 'corridor',
  closet: 'storage',
  cloakroom: 'storage',
  utility: 'storage'
});

export const VALID_FLOOR_FINISHES = new Set(['wood', 'walnut_wood', 'tile', 'stone', 'rug']);

export const FURNITURE_DEFAULTS = {
  sofa_3seat: { width: 2.2, depth: 0.92, height: 0.82, ground: true },
  sofa_l_shape: { width: 2.75, depth: 1.65, height: 0.82, ground: true },
  coffee_table: { width: 1.15, depth: 0.62, height: 0.38, ground: true },
  tv_cabinet: { width: 2.0, depth: 0.42, height: 0.46, ground: true },
  dining_table_4: { width: 1.35, depth: 0.8, height: 0.75, ground: true },
  dining_table_6: { width: 1.8, depth: 0.88, height: 0.75, ground: true },
  bed_double: { width: 1.85, depth: 2.1, height: 0.98, ground: true },
  bed_single: { width: 1.25, depth: 2.05, height: 0.92, ground: true },
  nightstand: { width: 0.48, depth: 0.42, height: 0.52, ground: true },
  wardrobe: { width: 1.8, depth: 0.6, height: 2.4, ground: true },
  desk: { width: 1.3, depth: 0.62, height: 0.75, ground: true },
  chair: { width: 0.48, depth: 0.5, height: 0.82, ground: true },
  kitchen_counter: { width: 2.4, depth: 0.62, height: 0.88, ground: true },
  fridge: { width: 0.82, depth: 0.7, height: 1.82, ground: true },
  washer: { width: 0.62, depth: 0.62, height: 0.85, ground: true },
  vanity: { width: 0.9, depth: 0.52, height: 0.84, ground: true },
  toilet: { width: 0.42, depth: 0.68, height: 0.76, ground: true },
  shower_glass: { width: 1.0, depth: 0.95, height: 2.0, ground: true },
  rug_rect: { width: 2.2, depth: 1.6, height: 0.015, ground: false },
  plant_potted: { width: 0.38, depth: 0.38, height: 0.95, ground: true },
  // 17 Custom Millwork / Cabinetry & Wall/Floor Home Appliances (37 total presets)
  shoe_cabinet: { width: 1.35, depth: 0.38, height: 2.65, ground: true },
  entry_bench: { width: 1.0, depth: 0.38, height: 0.45, ground: true },
  sideboard_cabinet: { width: 1.65, depth: 0.44, height: 2.65, ground: true },
  tv_wall_cabinet: { width: 2.8, depth: 0.42, height: 2.45, ground: true },
  wardrobe_full: { width: 2.0, depth: 0.6, height: 2.68, ground: true },
  wardrobe_sliding: { width: 1.9, depth: 0.62, height: 2.55, ground: true },
  kitchen_l_counter: { width: 2.2, depth: 1.6, height: 0.88, ground: true },
  kitchen_u_counter: { width: 2.3, depth: 1.9, height: 0.88, ground: true },
  kitchen_wall_cabinet: { width: 1.8, depth: 0.35, height: 0.78, ground: false, defaultElevation: 1.55 },
  kitchen_island: { width: 1.6, depth: 0.82, height: 0.9, ground: true },
  study_bookcase: { width: 2.0, depth: 0.36, height: 2.55, ground: true },
  bay_window_cushion: { width: 2.2, depth: 0.68, height: 0.3, ground: false },
  curtain_pelmet: { width: 2.8, depth: 0.2, height: 0.16, ground: false, defaultElevation: 2.58 },
  ac_wall_unit: { width: 0.92, depth: 0.23, height: 0.3, ground: false, defaultElevation: 2.25 },
  ac_floor_unit: { width: 0.42, depth: 0.42, height: 1.78, ground: true },
  washer_dryer_tower: { width: 0.64, depth: 0.65, height: 1.72, ground: true },
  water_heater_wall: { width: 0.42, depth: 0.24, height: 0.66, ground: false, defaultElevation: 1.35 }
};

/**
 * Canonical furniture orientation maps (2D X=East, Y=South; 3D X=East, Z=South):
 *   At rot_deg = 0, back (-Z) rests against North wall, front (+Z) faces South.
 *   transformPoint([0, 0, +1]) = (-sin(rot_deg), +cos(rot_deg)):
 *     rot_deg =   0 => front faces South (+Z), back against North ("N")
 *     rot_deg = 180 => front faces North (-Z), back against South ("S")
 *     rot_deg = -90 => front faces East  (+X), back against West  ("W")
 *     rot_deg =  90 => front faces West  (-X), back against East  ("E")
 */
export const AGAINST_ROT_MAP = Object.freeze({
  N: 0,
  S: 180,
  W: -90,
  E: 90
});

export const FACING_ROT_MAP = Object.freeze({
  S: 0,
  N: 180,
  E: -90,
  W: 90
});

const OPPOSITE_CARDINAL = Object.freeze({
  N: 'S',
  S: 'N',
  E: 'W',
  W: 'E'
});

const CARDINAL_WALL_ALIASES = Object.freeze({
  n: 'N',
  north: 'N',
  s: 'S',
  south: 'S',
  e: 'E',
  east: 'E',
  w: 'W',
  west: 'W'
});

const VALID_ALIGNS = new Set(['center', 'left', 'right']);

const VALID_DOOR_SWINGS = new Set([
  'left',
  'right',
  'in',
  'out',
  'in-left',
  'in-right',
  'out-left',
  'out-right'
]);

const VALID_HINGE_SIDES = new Set(['W', 'E', 'N', 'S', 'start', 'end']);
const VALID_OPENING_TYPES = new Set(['door', 'sliding', 'open', 'window', 'bay_window', 'french_window']);
const VALID_LIGHT_KINDS = new Set(['ceiling', 'spot', 'strip', 'lamp']);

const LIGHT_KIND_CN = Object.freeze({
  ceiling: '主灯',
  spot: '射灯',
  strip: '灯带',
  lamp: '落地灯'
});

export function parseCardinalWall(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(CARDINAL_WALL_ALIASES, key) ? CARDINAL_WALL_ALIASES[key] : null;
}

function roundPt2D([x, y]) {
  return [Number(x.toFixed(3)), Number(y.toFixed(3))];
}

function cardinalFromVec2D([vx, vy]) {
  if (Math.abs(vx) >= Math.abs(vy)) {
    return vx >= 0 ? 'E' : 'W';
  }
  return vy >= 0 ? 'S' : 'N';
}

function naturalSegSortKey(seg) {
  if (Math.abs(seg.dir[1]) <= 1e-4) {
    return Math.min(seg.p0[0], seg.p1[0]);
  }
  return Math.min(seg.p0[1], seg.p1[1]);
}

/**
 * Non-recursive O(N) scan of raw JSON text/buffer for binary NUL bytes and bracket nesting depth.
 * Prevents V8 call-stack overflow or memory spikes on adversarial 5000-level nested payloads.
 */
export function precheckRawJsonInput(rawInput) {
  const buf = Buffer.isBuffer(rawInput)
    ? rawInput
    : Buffer.from(String(rawInput ?? ''), 'utf8');

  if (buf.byteLength > MAX_INPUT_BYTES) {
    return {
      ok: false,
      code: 'E_INPUT_TOO_LARGE',
      message: `输入文件大小 (${(buf.byteLength / (1024 * 1024)).toFixed(2)} MB) 超过 2MB 安全上限`,
      hint: '请移除内嵌大型 Base64 图片或压缩无关字段后重试。'
    };
  }

  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x00) {
      return {
        ok: false,
        code: 'E_BINARY_NUL',
        message: `在字节偏移 ${i} 处检测到非法二进制 NUL (0x00) 字节`,
        hint: '请确认输入为 UTF-8 纯文本 JSON 文件，而非 .glb 或其他二进制文件。'
      };
    }
  }

  const text = buf.toString('utf8');
  let inString = false;
  let escaped = false;
  let depth = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === 0x5c /* \ */) {
        escaped = true;
      } else if (ch === 0x22 /* " */) {
        inString = false;
      }
      continue;
    }

    if (ch === 0x22 /* " */) {
      inString = true;
    } else if (ch === 0x7b /* { */ || ch === 0x5b /* [ */) {
      depth++;
      if (depth > MAX_JSON_DEPTH) {
        return {
          ok: false,
          code: 'E_JSON_TOO_DEEP',
          message: `JSON 嵌套深度超过 ${MAX_JSON_DEPTH} 层安全上限 (在字符位置 ${i} 处中断)`,
          hint: 'floorplan.json 正常嵌套不超过 6 层，请检查是否存在循环生成或损坏的结构。'
        };
      }
    } else if (ch === 0x7d /* } */ || ch === 0x5d /* ] */) {
      depth = Math.max(0, depth - 1);
    }
  }

  return { ok: true, text };
}

/** Read and validate floorplan from disk path. */
export function validateFloorplanFile(filePath, options = {}) {
  const stat = fs.statSync(filePath);
  if (stat.size > MAX_INPUT_BYTES) {
    return buildEarlyFailure(
      'E_INPUT_TOO_LARGE',
      '$',
      `输入文件大小 (${(stat.size / (1024 * 1024)).toFixed(2)} MB) 超过 2MB 安全上限`,
      '请移除内嵌大型 Base64 数据，将参考户型底图保存为外部路径放入 source.image。'
    );
  }
  const raw = fs.readFileSync(filePath);
  return validateFloorplanInput(raw, options);
}

function buildEarlyFailure(code, pathStr, message, hint) {
  return {
    ok: false,
    truncated: false,
    auto_fixes: [],
    fixedDoc: null,
    summary: {
      room_count: 0,
      total_area_m2: 0,
      bounds: null
    },
    diagnostics: [
      {
        code,
        level: 'error',
        path: pathStr,
        message,
        hint
      }
    ],
    normalized: null
  };
}

const ERROR_PRIORITY_ORDER = Object.freeze({
  E_INPUT_TOO_LARGE: 1,
  E_BINARY_NUL: 1,
  E_JSON_TOO_DEEP: 1,
  E_INVALID_JSON: 1,
  E_UNSUPPORTED: 2,
  E_UNIT_SUSPECT: 2,
  E_BOUNDS_TOO_LARGE: 2,
  E_POLY_DEGENERATE: 3,
  E_POLY_SELF_INTERSECT: 3,
  E_ROOM_OVERLAP: 3,
  E_DUP_ID: 4,
  E_DOOR_NOT_SHARED: 5,
  E_OPENING_OUT_OF_EDGE: 5,
  E_OPENING_OVERLAP: 5,
  E_UNKNOWN_FURNITURE_PRESET: 6,
  E_INVALID_DIMENSION: 7,
  E_SCHEMA: 8
});

function buildActionableFixHint(diag) {
  const hint = String(diag.hint || '').trim();
  if (hint && (hint.includes('例') || hint.includes('[') || hint.includes('"'))) {
    return hint;
  }
  switch (diag.code) {
    case 'E_POLY_DEGENERATE':
      return `${hint ? hint + ' ' : ''}例: "rect": [0, 0, 4.2, 3.6]`;
    case 'E_POLY_SELF_INTERSECT':
      return '改用矩形简写免算顶点，例: "rect": [0, 0, 4.2, 3.6]';
    case 'E_OPENING_OUT_OF_EDGE':
      return '省略 offset 自动居中或改用方位简写，例: {"type":"window","room":"living","wall":"S","width":1.6}';
    case 'E_DOOR_NOT_SHARED':
      return '确保两房间相邻边坐标一致，例: {"type":"door","between":["living","bedroom"],"width":0.9}';
    case 'E_UNKNOWN_FURNITURE_PRESET':
      return '常用预设例: "sofa_3seat", "bed_double", "wardrobe_full", "dining_table_4", "desk"';
    case 'E_UNIT_SUSPECT':
      return '统一用米作单位，例: "units": "m", "rect": [0, 0, 4.2, 3.6]';
    default:
      return hint || '请对照报错路径检查字段格式（例: "rect": [0, 0, 4.2, 3.6]）。';
  }
}

/**
 * Format validation errors into weak-model-friendly 3-line concise Chinese output
 * (or full diagnostics when `full: true`).
 * Respects `reportPath` (omitting `report.json` reference when null) and `autoFix` (omitting redundant `--auto-fix` hint when already enabled).
 */
export function formatConciseErrors(diagnostics = [], opts = {}) {
  const { maxErrors = 3, full = false, reportPath = null, autoFix = false } = opts;
  const errors = diagnostics.filter((d) => d.level === 'error');
  const warns = diagnostics.filter((d) => d.level === 'warn');

  const buildFooter = (hiddenCount) => {
    const parts = [];
    if (reportPath) {
      const extraInfo = !full && hiddenCount > 0 ? `，另有 ${hiddenCount} 条错误已折叠` : '';
      parts.push(`完整诊断见 ${reportPath}${extraInfo}`);
    } else if (!full && hiddenCount > 0) {
      parts.push(`另有 ${hiddenCount} 条错误已折叠，可加 --full-errors 查看全部`);
    } else if (!full) {
      parts.push('可加 --full-errors 查看完整诊断');
    }
    if (!autoFix) {
      parts.push('可加 --auto-fix 自动修正轻微越界');
    }
    return parts.length > 0 ? `（${parts.join('；')}）` : '';
  };

  if (full) {
    const lines = [`[compile] 校验未通过 (${errors.length} 个错误, ${warns.length} 个警告):`];
    for (const d of diagnostics) {
      lines.push(`  - [${d.level.toUpperCase()}] [${d.code}] ${d.path}：${d.message} → ${buildActionableFixHint(d)}`);
    }
    const footer = buildFooter(0);
    if (footer) lines.push(footer);
    return lines.join('\n');
  }

  const prioritized = errors
    .map((d, idx) => ({
      d,
      idx,
      prio: Object.hasOwn(ERROR_PRIORITY_ORDER, d.code) ? ERROR_PRIORITY_ORDER[d.code] : 10
    }))
    .sort((a, b) => a.prio - b.prio || a.idx - b.idx)
    .slice(0, maxErrors)
    .map((x) => x.d);

  const lines = [];
  for (const d of prioritized) {
    lines.push(`[${d.code}] ${d.path}：${d.message} → ${buildActionableFixHint(d)}`);
  }
  const hiddenCount = Math.max(0, errors.length - prioritized.length);
  const footer = buildFooter(hiddenCount);
  if (footer) lines.push(footer);
  return lines.join('\n');
}

function sanitizeIdCandidate(raw, fallbackPrefix, index) {
  const base = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return base || `${fallbackPrefix}_${index}`;
}

/**
 * Pre-pass auto-heal for missing safe defaults, missing/duplicate IDs, and enum whitespace/casing.
 */
function applyPrePassAutoFixes(doc, autoFixes) {
  // 1. units, north_deg, wall safe defaults
  if (doc.units === undefined || doc.units === null || String(doc.units).trim() === '') {
    doc.units = 'm';
    autoFixes.push({
      code: 'FIX_DEFAULT_UNITS',
      path: '$.units',
      message: '补全缺失的默认单位 "units": "m"'
    });
  } else if (typeof doc.units === 'string') {
    const cleanedU = doc.units.trim().toLowerCase();
    if (['m', 'meter', 'meters', '米'].includes(cleanedU) && doc.units !== 'm') {
      const before = doc.units;
      doc.units = 'm';
      autoFixes.push({
        code: 'FIX_CLEAN_ENUM',
        path: '$.units',
        message: `单位 "${before}" 已标准化为 "m"`
      });
    }
  }

  if (doc.north_deg === undefined || doc.north_deg === null) {
    doc.north_deg = 0;
    autoFixes.push({
      code: 'FIX_DEFAULT_NORTH',
      path: '$.north_deg',
      message: '补全默认指北角 "north_deg": 0'
    });
  }

  if (doc.wall === undefined || doc.wall === null) {
    doc.wall = {
      height: 2.8,
      exterior_thickness: 0.24,
      interior_thickness: 0.12
    };
    autoFixes.push({
      code: 'FIX_DEFAULT_WALL',
      path: '$.wall',
      message: '补全默认层高与墙厚 (height=2.8m, 外墙=0.24m, 内墙=0.12m)'
    });
  } else if (typeof doc.wall === 'object' && !Array.isArray(doc.wall)) {
    if (doc.wall.height === undefined || doc.wall.height === null) doc.wall.height = 2.8;
    if (doc.wall.exterior_thickness === undefined || doc.wall.exterior_thickness === null) {
      doc.wall.exterior_thickness = 0.24;
    }
    if (doc.wall.interior_thickness === undefined || doc.wall.interior_thickness === null) {
      doc.wall.interior_thickness = 0.12;
    }
    if (typeof doc.wall.color === 'string' && doc.wall.color.trim() !== doc.wall.color) {
      doc.wall.color = doc.wall.color.trim();
    }
  }

  const usedIds = new Set();
  const ensureUniqueCleanId = (item, prefix, idx, pathStr) => {
    const hadId = typeof item.id === 'string' && item.id.trim().length > 0;
    let candidate = sanitizeIdCandidate(item.id, prefix, idx);
    if (usedIds.has(candidate)) {
      let seq = 2;
      while (usedIds.has(`${candidate}_${seq}`)) seq++;
      const prev = item.id;
      candidate = `${candidate}_${seq}`;
      item.id = candidate;
      autoFixes.push({
        code: 'FIX_DUP_ID',
        path: `${pathStr}.id`,
        message: `重复 ID "${prev}" 已自动重命名为 "${candidate}"`
      });
    } else if (!hadId) {
      item.id = candidate;
      autoFixes.push({
        code: 'FIX_MISSING_ID',
        path: `${pathStr}.id`,
        message: `自动生成缺失的元素 ID "${candidate}"`
      });
    } else if (item.id !== candidate) {
      const prev = item.id;
      item.id = candidate;
      autoFixes.push({
        code: 'FIX_CLEAN_ID',
        path: `${pathStr}.id`,
        message: `ID "${prev}" 已清洗为 "${candidate}"`
      });
    }
    usedIds.add(candidate);
  };

  if (Array.isArray(doc.rooms)) {
    doc.rooms.forEach((r, idx) => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return;
      const rPath = `$.rooms[${idx}]`;
      ensureUniqueCleanId(r, 'room', idx, rPath);
      if (typeof r.name === 'string') r.name = r.name.trim();
      if (!r.name) {
        r.name = r.id;
        autoFixes.push({
          code: 'FIX_DEFAULT_NAME',
          path: `${rPath}.name`,
          message: `补全房间名称为 "${r.name}"`
        });
      }
      if (typeof r.type === 'string') {
        const cleaned = r.type.trim().toLowerCase();
        const mapped = VALID_ROOM_TYPES.has(cleaned)
          ? cleaned
          : Object.hasOwn(ROOM_TYPE_ALIASES, cleaned)
            ? ROOM_TYPE_ALIASES[cleaned]
            : null;
        if (mapped && mapped !== r.type) {
          const prev = r.type;
          r.type = mapped;
          autoFixes.push({
            code: 'FIX_CLEAN_ENUM',
            path: `${rPath}.type`,
            message: `房间类型 "${prev}" 已标准化为 "${mapped}"`
          });
        }
      } else if (r.type === undefined || r.type === null) {
        r.type = 'living';
        autoFixes.push({
          code: 'FIX_DEFAULT_ROOM_TYPE',
          path: `${rPath}.type`,
          message: '补全默认房间类型 "living"'
        });
      }
      if (typeof r.floor_finish === 'string') {
        const cleaned = r.floor_finish.trim().toLowerCase();
        if (VALID_FLOOR_FINISHES.has(cleaned) && cleaned !== r.floor_finish) {
          const prev = r.floor_finish;
          r.floor_finish = cleaned;
          autoFixes.push({
            code: 'FIX_CLEAN_ENUM',
            path: `${rPath}.floor_finish`,
            message: `地面材质 "${prev}" 已标准化为 "${cleaned}"`
          });
        }
      }
    });
  }

  if (Array.isArray(doc.openings)) {
    doc.openings.forEach((op, idx) => {
      if (!op || typeof op !== 'object' || Array.isArray(op)) return;
      const oPath = `$.openings[${idx}]`;
      ensureUniqueCleanId(op, 'opening', idx, oPath);
      if (typeof op.type === 'string') {
        const cleaned = op.type.trim().toLowerCase();
        if (VALID_OPENING_TYPES.has(cleaned) && cleaned !== op.type) {
          const prev = op.type;
          op.type = cleaned;
          autoFixes.push({
            code: 'FIX_CLEAN_ENUM',
            path: `${oPath}.type`,
            message: `洞口类型 "${prev}" 已标准化为 "${cleaned}"`
          });
        }
      }
      if (typeof op.room === 'string') op.room = op.room.trim();
      if (Array.isArray(op.between)) {
        op.between = op.between.map((x) => (typeof x === 'string' ? x.trim() : x));
      }
      if (typeof op.align === 'string') {
        const cleaned = op.align.trim().toLowerCase();
        if (VALID_ALIGNS.has(cleaned) && cleaned !== op.align) {
          op.align = cleaned;
        }
      }
      if (typeof op.swing === 'string') {
        const cleaned = op.swing.trim().toLowerCase();
        if (VALID_DOOR_SWINGS.has(cleaned) && cleaned !== op.swing) {
          op.swing = cleaned;
        }
      }
      if (typeof op.hinge_side === 'string') {
        const trimmed = op.hinge_side.trim();
        const card = parseCardinalWall(trimmed);
        const low = trimmed.toLowerCase();
        const mapped = card || (low === 'start' || low === 'end' ? low : null);
        if (mapped && mapped !== op.hinge_side) {
          op.hinge_side = mapped;
        }
      }
    });
  }

  if (Array.isArray(doc.furniture)) {
    doc.furniture.forEach((f, idx) => {
      if (!f || typeof f !== 'object' || Array.isArray(f)) return;
      const fPath = `$.furniture[${idx}]`;
      const pfx = typeof f.preset === 'string' && f.preset.trim() ? `furn_${f.preset.trim().toLowerCase()}` : 'furn';
      ensureUniqueCleanId(f, pfx, idx, fPath);
      if (typeof f.room === 'string') f.room = f.room.trim();
      if (typeof f.preset === 'string') {
        const cleaned = f.preset.trim().toLowerCase();
        if (Object.hasOwn(FURNITURE_DEFAULTS, cleaned) && cleaned !== f.preset) {
          const prev = f.preset;
          f.preset = cleaned;
          autoFixes.push({
            code: 'FIX_CLEAN_ENUM',
            path: `${fPath}.preset`,
            message: `家具预设 "${prev}" 已标准化为 "${cleaned}"`
          });
        }
      }
      for (const dirKey of ['against', 'facing']) {
        if (typeof f[dirKey] === 'string') {
          const mapped = parseCardinalWall(f[dirKey]);
          if (mapped && mapped !== f[dirKey]) {
            const prev = f[dirKey];
            f[dirKey] = mapped;
            autoFixes.push({
              code: 'FIX_CLEAN_ENUM',
              path: `${fPath}.${dirKey}`,
              message: `家具方位 "${prev}" 已标准化为 "${mapped}"`
            });
          }
        }
      }
      if (typeof f.align === 'string') {
        const cleaned = f.align.trim().toLowerCase();
        if (VALID_ALIGNS.has(cleaned) && cleaned !== f.align) {
          f.align = cleaned;
        }
      }
    });
  }

  if (Array.isArray(doc.lights)) {
    doc.lights.forEach((l, idx) => {
      if (!l || typeof l !== 'object' || Array.isArray(l)) return;
      const lPath = `$.lights[${idx}]`;
      if (typeof l.room === 'string') l.room = l.room.trim();
      if (typeof l.kind === 'string') {
        const cleaned = l.kind.trim().toLowerCase();
        if (VALID_LIGHT_KINDS.has(cleaned) && cleaned !== l.kind) {
          const prev = l.kind;
          l.kind = cleaned;
          autoFixes.push({
            code: 'FIX_CLEAN_ENUM',
            path: `${lPath}.kind`,
            message: `灯光类型 "${prev}" 已标准化为 "${cleaned}"`
          });
        }
      } else if (l.kind === undefined || l.kind === null) {
        l.kind = 'ceiling';
        autoFixes.push({
          code: 'FIX_DEFAULT_LIGHT_KIND',
          path: `${lPath}.kind`,
          message: '补全默认灯光类型 "ceiling"'
        });
      }
      const pfx = l.room ? `light_${l.room}_${l.kind || 'main'}` : 'light';
      ensureUniqueCleanId(l, pfx, idx, lPath);
    });
  }

  if (Array.isArray(doc.curtains)) {
    doc.curtains.forEach((c, idx) => {
      if (!c || typeof c !== 'object' || Array.isArray(c)) return;
      const cPath = `$.curtains[${idx}]`;
      if (typeof c.room === 'string') c.room = c.room.trim();
      ensureUniqueCleanId(c, 'curtain', idx, cPath);
      if (typeof c.mode === 'string') {
        const cleaned = c.mode.trim().toLowerCase();
        if ((cleaned === 'single' || cleaned === 'double') && cleaned !== c.mode) {
          c.mode = cleaned;
        }
      }
    });
  }
}

function extractRawPolygonFromRoom(rawRoom) {
  if (!rawRoom || typeof rawRoom !== 'object') return null;
  if (Array.isArray(rawRoom.polygon) && rawRoom.polygon.length >= 3) {
    return rawRoom.polygon;
  }
  if (
    Array.isArray(rawRoom.rect) &&
    rawRoom.rect.length === 4 &&
    rawRoom.rect.every((v) => typeof v === 'number' && Number.isFinite(v)) &&
    rawRoom.rect[2] > 0 &&
    rawRoom.rect[3] > 0
  ) {
    const [x, y, w, d] = rawRoom.rect;
    return [
      [x, y],
      [x + w, y],
      [x + w, y + d],
      [x, y + d]
    ];
  }
  return null;
}

/**
 * Auto-snap micro-gaps (<= maxSnapGap, e.g. 0.05m) between parallel facing room edges
 * so adjacent rooms share a flush interior wall and W_NEAR_GAP disappears.
 */
function autoSnapMicroRoomGaps(normalizedRooms, doc, autoFixes, maxSnapGap = 0.055) {
  for (let pass = 0; pass < 2; pass++) {
    let anySnapped = false;
    for (let i = 0; i < normalizedRooms.length; i++) {
      const rA = normalizedRooms[i];
      const pA = rA.polygon;
      for (let j = i + 1; j < normalizedRooms.length; j++) {
        const rB = normalizedRooms[j];
        const pB = rB.polygon;

        for (let ea = 0; ea < pA.length; ea++) {
          const a0 = pA[ea];
          const a1 = pA[(ea + 1) % pA.length];
          const lenA = dist2D(a0, a1);
          if (lenA <= 0.1) continue;
          const dirA = [(a1[0] - a0[0]) / lenA, (a1[1] - a0[1]) / lenA];
          const outA = edgeOutwardNormal(a0, a1);

          for (let eb = 0; eb < pB.length; eb++) {
            const idxB0 = eb;
            const idxB1 = (eb + 1) % pB.length;
            const b0 = pB[idxB0];
            const b1 = pB[idxB1];
            const lenB = dist2D(b0, b1);
            if (lenB <= 0.1) continue;
            const outB = edgeOutwardNormal(b0, b1);

            const normalDot = outA[0] * outB[0] + outA[1] * outB[1];
            if (normalDot > -0.995) continue;

            const signedGap = (b0[0] - a0[0]) * outA[0] + (b0[1] - a0[1]) * outA[1];
            const absGap = Math.abs(signedGap);
            if (absGap <= 1e-4 || absGap > maxSnapGap) continue;

            const t0 = (b0[0] - a0[0]) * dirA[0] + (b0[1] - a0[1]) * dirA[1];
            const t1 = (b1[0] - a0[0]) * dirA[0] + (b1[1] - a0[1]) * dirA[1];
            const overlap = Math.min(lenA, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
            if (overlap < 0.25) continue;

            const nextB0 = [
              Number((b0[0] - signedGap * outA[0]).toFixed(4)),
              Number((b0[1] - signedGap * outA[1]).toFixed(4))
            ];
            const nextB1 = [
              Number((b1[0] - signedGap * outA[0]).toFixed(4)),
              Number((b1[1] - signedGap * outA[1]).toFixed(4))
            ];
            pB[idxB0] = nextB0;
            pB[idxB1] = nextB1;
            rB.area = Number(polygonArea2D(pB).toFixed(3));

            const rawRoomB = doc.rooms[rB.sourceIndex];
            if (rawRoomB && typeof rawRoomB === 'object') {
              if (Array.isArray(rawRoomB.rect) && pB.length === 4) {
                const rb = computeBounds2D(pB);
                rawRoomB.rect = [
                  Number(rb.minX.toFixed(4)),
                  Number(rb.minY.toFixed(4)),
                  Number(rb.width.toFixed(4)),
                  Number(rb.height.toFixed(4))
                ];
              } else {
                rawRoomB.polygon = pB.map((pt) => [pt[0], pt[1]]);
              }
            }

            autoFixes.push({
              code: 'FIX_ROOM_MICRO_GAP',
              path: `$.rooms[${rB.sourceIndex}]`,
              message: `房间 "${rB.id}" 与 "${rA.id}" 相邻边微缝 ${absGap.toFixed(3)}m 已自动吸附对齐`
            });
            anySnapped = true;
          }
        }
      }
    }
    if (!anySnapped) break;
  }
}

/**
 * Compute opening offset along `seg` (from `seg.p0` toward `seg.p1`) using `align`
 * ('center' | 'left' | 'right') and `offsetM`, respecting natural reading axis
 * (West->East for horizontal walls, North->South for vertical walls).
 */
function computeAlignedSegmentOffset(seg, width, align, offsetM, isDoorLike) {
  const natural = isCanonicalWallDir(seg.dir);
  const avail = Math.max(0, seg.length - width);
  const baseJamb = isDoorLike ? 0.15 : 0.2;
  const safeJamb = Math.min(baseJamb, avail * 0.5);

  let rawT;
  if (align === 'left') {
    const fromSmallEnd = safeJamb + offsetM;
    rawT = natural ? fromSmallEnd : seg.length - width - fromSmallEnd;
  } else if (align === 'right') {
    const fromLargeEnd = safeJamb + offsetM;
    rawT = natural ? seg.length - width - fromLargeEnd : fromLargeEnd;
  } else {
    // 'center'
    const shift = natural ? offsetM : -offsetM;
    rawT = avail * 0.5 + shift;
  }

  // Only clamp natural jamb rounding when offsetM === 0; let explicit extreme offset_m surface if !autoFix
  const snapped = snap5cm(rawT);
  if (Math.abs(offsetM) <= 1e-6) {
    return Number(Math.max(0, Math.min(avail, snapped)).toFixed(4));
  }
  return snapped;
}

function subtractBlockedIntervals(lo, hi, blocked) {
  if (hi < lo - 1e-6) return [];
  let free = [[lo, Math.max(lo, hi)]];
  for (const [b0, b1] of blocked) {
    if (b1 <= b0) continue;
    const next = [];
    for (const [f0, f1] of free) {
      if (b1 <= f0 + 1e-5 || b0 >= f1 - 1e-5) {
        next.push([f0, f1]);
      } else {
        if (b0 - f0 > 1e-4) next.push([f0, b0]);
        if (f1 - b1 > 1e-4) next.push([b1, f1]);
      }
    }
    free = next;
    if (free.length === 0) break;
  }
  return free;
}

/**
 * Automatically snap furniture flush against the inner wall face of `againstDir` ('N'|'S'|'E'|'W')
 * accounting for actual wall half-thickness, 1.5cm baseboard clearance, ±90° rotated world bounding box,
 * corner wall clearances, `align` ('center'|'left'|'right') + `offset_m`, and same-wall doorways.
 */
function resolveAutoAgainstPlacement({
  room,
  againstDir,
  rotDeg,
  width,
  depth,
  height,
  elevation,
  preset,
  align,
  offsetM,
  wallSegments,
  normalizedOpenings,
  placedRoomFurniture,
  extThick,
  intThick
}) {
  const poly = room.polygon;
  const n = poly.length;
  const rad = (rotDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);

  const edgeWallThickness = (edgeIndex) => {
    const segs = wallSegments.filter(
      (s) =>
        (s.roomA === room.id && s.edgeA === edgeIndex) ||
        (s.roomB === room.id && s.edgeB === edgeIndex)
    );
    if (segs.length === 0) return extThick;
    return Math.max(...segs.map((s) => s.thickness));
  };

  const candidates = [];
  for (let e = 0; e < n; e++) {
    const p0 = poly[e];
    const p1 = poly[(e + 1) % n];
    const edgeLen = dist2D(p0, p1);
    if (edgeLen <= 0.15) continue;
    const outN = edgeOutwardNormal(p0, p1);
    if (cardinalFromVec2D(outN) !== againstDir) continue;

    const rawDir = [(p1[0] - p0[0]) / edgeLen, (p1[1] - p0[1]) / edgeLen];
    const natural = isCanonicalWallDir(rawDir);
    const startPt = natural ? p0 : p1;
    const tangent = natural ? rawDir : [-rawDir[0], -rawDir[1]];
    const inward = [-outN[0], -outN[1]];

    // Exact rotated extents along tangent (along wall) and inward (perpendicular to wall)
    const alongHalf =
      (width * Math.abs(cosR * tangent[0] + sinR * tangent[1]) +
        depth * Math.abs(-sinR * tangent[0] + cosR * tangent[1])) *
      0.5;
    const perpHalf =
      (width * Math.abs(cosR * inward[0] + sinR * inward[1]) +
        depth * Math.abs(-sinR * inward[0] + cosR * inward[1])) *
      0.5;

    const segsOnEdge = wallSegments.filter(
      (s) =>
        (s.roomA === room.id && s.edgeA === e) ||
        (s.roomB === room.id && s.edgeB === e)
    );
    const maxThick = segsOnEdge.length > 0 ? Math.max(...segsOnEdge.map((s) => s.thickness)) : extThick;
    const halfWall = maxThick * 0.5;

    const prevEdge = (e - 1 + n) % n;
    const nextEdge = (e + 1) % n;
    const startAdjHalf = (natural ? edgeWallThickness(prevEdge) : edgeWallThickness(nextEdge)) * 0.5;
    const endAdjHalf = (natural ? edgeWallThickness(nextEdge) : edgeWallThickness(prevEdge)) * 0.5;
    const extraSideTrim = preset.startsWith('bed_') ? 0.04 : 0.02;

    const rawLo = startAdjHalf + extraSideTrim + alongHalf;
    const rawHi = edgeLen - endAdjHalf - extraSideTrim - alongHalf;
    const fitsLength = rawLo <= rawHi + 1e-4;
    const safeLo = fitsLength ? rawLo : edgeLen * 0.5;
    const safeHi = fitsLength ? rawHi : edgeLen * 0.5;

    let desiredT;
    if (align === 'left') {
      desiredT = safeLo + offsetM;
    } else if (align === 'right') {
      desiredT = safeHi - offsetM;
    } else {
      desiredT = (safeLo + safeHi) * 0.5 + offsetM;
    }
    desiredT = Math.max(safeLo, Math.min(safeHi, desiredT));

    // Collect blocked intervals from doorways (and windows for tall cabinets) on this wall edge
    const segIdSet = new Set(segsOnEdge.map((s) => s.id));
    const segMap = new Map(segsOnEdge.map((s) => [s.id, s]));
    const doorBlocked = [];
    const allOpeningBlocked = [];

    for (const op of normalizedOpenings) {
      if (!segIdSet.has(op.segmentId)) continue;
      const seg = segMap.get(op.segmentId);
      if (!seg) continue;
      const opP0 = [seg.p0[0] + seg.dir[0] * op.offset, seg.p0[1] + seg.dir[1] * op.offset];
      const opP1 = [
        seg.p0[0] + seg.dir[0] * (op.offset + op.width),
        seg.p0[1] + seg.dir[1] * (op.offset + op.width)
      ];
      const tA = (opP0[0] - startPt[0]) * tangent[0] + (opP0[1] - startPt[1]) * tangent[1];
      const tB = (opP1[0] - startPt[0]) * tangent[0] + (opP1[1] - startPt[1]) * tangent[1];
      const loT = Math.min(tA, tB) - 0.08 - alongHalf;
      const hiT = Math.max(tA, tB) + 0.08 + alongHalf;

      const isFloorOpening =
        op.type === 'door' || op.type === 'sliding' || op.type === 'open' || op.type === 'french_window';
      if (isFloorOpening) {
        doorBlocked.push([loT, hiT]);
        allOpeningBlocked.push([loT, hiT]);
      } else if (elevation + height > (op.sill ?? 0.9) + 0.08) {
        allOpeningBlocked.push([loT, hiT]);
      }
    }

    // Also try avoiding already-placed ground furniture on the exact same wall
    const withFurnBlocked = [...allOpeningBlocked];
    for (const prev of placedRoomFurniture) {
      const perpToEdge = (prev.x - startPt[0]) * inward[0] + (prev.y - startPt[1]) * inward[1];
      if (perpToEdge <= halfWall + perpHalf + prev.depth + 0.25) {
        const prevProj = prev.obb.map(
          (pt) => (pt[0] - startPt[0]) * tangent[0] + (pt[1] - startPt[1]) * tangent[1]
        );
        const pLo = Math.min(...prevProj) - 0.04 - alongHalf;
        const pHi = Math.max(...prevProj) + 0.04 + alongHalf;
        withFurnBlocked.push([pLo, pHi]);
      }
    }

    let freeIntervals = subtractBlockedIntervals(safeLo, safeHi, withFurnBlocked);
    let clearLevel = 3;
    if (freeIntervals.length === 0) {
      freeIntervals = subtractBlockedIntervals(safeLo, safeHi, allOpeningBlocked);
      clearLevel = 2;
    }
    if (freeIntervals.length === 0) {
      freeIntervals = subtractBlockedIntervals(safeLo, safeHi, doorBlocked);
      clearLevel = 1;
    }

    let chosenT = desiredT;
    let doorFree = freeIntervals.length > 0;
    if (doorFree) {
      let bestDist = Infinity;
      for (const [f0, f1] of freeIntervals) {
        const clamped = Math.max(f0, Math.min(f1, desiredT));
        const d = Math.abs(clamped - desiredT);
        if (d < bestDist) {
          bestDist = d;
          chosenT = clamped;
        }
      }
    } else {
      clearLevel = 0;
    }

    const clearance = preset === 'rug_rect' ? 0.005 : 0.015;
    const perpDist = halfWall + clearance + perpHalf;
    const cx = startPt[0] + tangent[0] * chosenT + inward[0] * perpDist;
    const cy = startPt[1] + tangent[1] * chosenT + inward[1] * perpDist;

    candidates.push({
      cx,
      cy,
      edgeLen,
      fitsLength,
      doorFree,
      clearLevel
    });
  }

  if (candidates.length === 0) {
    // Fallback if an unusual angled room has no edge matching againstDir: use interior point
    const [ix, iy] = polygonInteriorPoint(room.polygon);
    return { x: Number(ix.toFixed(3)), y: Number(iy.toFixed(3)) };
  }

  candidates.sort((a, b) => {
    if (a.doorFree !== b.doorFree) return a.doorFree ? -1 : 1;
    if (a.fitsLength !== b.fitsLength) return a.fitsLength ? -1 : 1;
    if (a.clearLevel !== b.clearLevel) return b.clearLevel - a.clearLevel;
    return b.edgeLen - a.edgeLen;
  });

  return {
    x: Number(candidates[0].cx.toFixed(3)),
    y: Number(candidates[0].cy.toFixed(3))
  };
}

/**
 * Place center-fallback ground furniture (omitting both `x,y` and `against`, e.g. coffee_table / dining_table)
 * near `polygonInteriorPoint` while nudging clear of already-placed ground furniture (e.g. L-sofa).
 */
function resolveCollisionFreeInteriorFurniture({
  room,
  width,
  depth,
  rotDeg,
  isGround,
  placedRoomFurniture,
  extThick
}) {
  const [ix, iy] = polygonInteriorPoint(room.polygon);
  const baseX = Number(ix.toFixed(3));
  const baseY = Number(iy.toFixed(3));
  if (!isGround || placedRoomFurniture.length === 0) {
    return { x: baseX, y: baseY };
  }

  const margin = extThick * 0.5 + 0.03;
  const isClean = (cx, cy) => {
    if (!pointInPolygon([cx, cy], room.polygon, 0)) return false;
    const obb = furnitureOBB2D(cx, cy, width, depth, rotDeg);
    if (!obb.every((pt) => pointInPolygon(pt, room.polygon, 0) && minBoundaryDist(pt, room.polygon) >= margin)) {
      return false;
    }
    for (const prev of placedRoomFurniture) {
      if (polygonsIntersectionArea(obb, prev.obb) > 0.01) return false;
    }
    return true;
  };

  if (isClean(baseX, baseY)) {
    return { x: baseX, y: baseY };
  }

  const shifts = [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1.0, -1.0];
  let best = null;
  let bestDist = Infinity;
  for (const dx of shifts) {
    for (const dy of shifts) {
      if (dx === 0 && dy === 0) continue;
      const cx = Number((baseX + dx).toFixed(3));
      const cy = Number((baseY + dy).toFixed(3));
      const d = Math.hypot(dx, dy);
      if (d < bestDist && isClean(cx, cy)) {
        bestDist = d;
        best = { x: cx, y: cy };
      }
    }
  }
  return best || { x: baseX, y: baseY };
}

/**
 * Place a standing floor lamp (`kind === 'lamp'`) omitting `position` onto an open floor spot
 * (preferring bedside / sofa-side / desk-side spots and never inside a bed or table!).
 */
function resolveAutoFloorLampPosition(room, roomGroundFurniture, extThick) {
  const [ix, iz] = polygonInteriorPoint(room.polygon);
  const margin = extThick * 0.5 + 0.22;
  const lampObbAt = (cx, cz) => furnitureOBB2D(cx, cz, 0.38, 0.38, 0);

  const isFreeSpot = (cx, cz) => {
    if (!pointInPolygon([cx, cz], room.polygon, 0)) return false;
    if (minBoundaryDist([cx, cz], room.polygon) < margin) return false;
    const lObb = lampObbAt(cx, cz);
    for (const f of roomGroundFurniture) {
      if (polygonsIntersectionArea(lObb, f.obb) > 0.002) return false;
    }
    return true;
  };

  if (roomGroundFurniture.length === 0) {
    return [Number(ix.toFixed(3)), Number(iz.toFixed(3))];
  }

  // Prefer spots adjacent to beds, sofas, or desks (authentic bedside / reading floor lamp placement)
  const anchors = roomGroundFurniture.filter(
    (f) => f.preset.startsWith('bed_') || f.preset.startsWith('sofa_') || f.preset === 'desk'
  );
  const anchorCandidates = [];
  for (const a of anchors) {
    const rad = ((a.rot_deg || 0) * Math.PI) / 180;
    const rightVec = [Math.cos(rad), Math.sin(rad)];
    const frontVec = [-Math.sin(rad), Math.cos(rad)];
    const sideDist = a.width * 0.5 + 0.34;
    const backShift = -a.depth * 0.5 + 0.36;
    for (const sgn of [1, -1]) {
      anchorCandidates.push([
        Number((a.x + rightVec[0] * sideDist * sgn + frontVec[0] * backShift).toFixed(3)),
        Number((a.y + rightVec[1] * sideDist * sgn + frontVec[1] * backShift).toFixed(3))
      ]);
      anchorCandidates.push([
        Number((a.x + rightVec[0] * sideDist * sgn).toFixed(3)),
        Number((a.y + rightVec[1] * sideDist * sgn).toFixed(3))
      ]);
    }
  }
  for (const [cx, cz] of anchorCandidates) {
    if (isFreeSpot(cx, cz)) return [cx, cz];
  }

  if (isFreeSpot(ix, iz)) {
    return [Number(ix.toFixed(3)), Number(iz.toFixed(3))];
  }

  const b = computeBounds2D(room.polygon);
  let best = [Number(ix.toFixed(3)), Number(iz.toFixed(3))];
  let bestDist = Infinity;
  for (let gx = 1; gx <= 7; gx++) {
    for (let gz = 1; gz <= 7; gz++) {
      const cx = Number((b.minX + (b.width * gx) / 8).toFixed(3));
      const cz = Number((b.minY + (b.height * gz) / 8).toFixed(3));
      if (!isFreeSpot(cx, cz)) continue;
      const d = Math.hypot(cx - ix, cz - iz);
      if (d < bestDist) {
        bestDist = d;
        best = [cx, cz];
      }
    }
  }
  return best;
}

/**
 * Push slightly protruding/wall-penetrating furniture (<= 0.45m) back inside the room's
 * safe inner-wall boundaries (gently micro-shrinking if slightly wider than a tiny room's net span).
 */
function autoFixFurnitureWallBounds({
  x,
  y,
  width,
  depth,
  rotDeg,
  preset,
  room,
  wallSegments,
  extThick
}) {
  let curX = x;
  let curY = y;
  let curW = width;
  let curD = depth;
  let changed = false;
  const notes = [];

  const clearance = preset === 'rug_rect' ? 0.005 : 0.015;
  const rad = (rotDeg * Math.PI) / 180;
  const absCos = Math.abs(Math.cos(rad));
  const absSin = Math.abs(Math.sin(rad));

  const segsOfRoom = wallSegments.filter((s) => s.roomA === room.id || s.roomB === room.id);

  // 0. If center itself drifted slightly outside room.polygon (<= 0.45m), pull inside first
  if (!pointInPolygon([curX, curY], room.polygon, 0)) {
    let bestEdge = null;
    let bestDist = Infinity;
    for (let i = 0; i < room.polygon.length; i++) {
      const a = room.polygon[i];
      const b = room.polygon[(i + 1) % room.polygon.length];
      const proj = pointToSegment([curX, curY], a, b);
      if (proj.dist < bestDist) {
        bestDist = proj.dist;
        bestEdge = { a, b, closest: proj.closest };
      }
    }
    if (bestEdge && bestDist <= 0.455) {
      const outN = edgeOutwardNormal(bestEdge.a, bestEdge.b);
      const inN = [-outN[0], -outN[1]];
      const halfSpan =
        (curW * Math.abs(Math.cos(rad) * inN[0] + Math.sin(rad) * inN[1]) +
          curD * Math.abs(-Math.sin(rad) * inN[0] + Math.cos(rad) * inN[1])) *
        0.5;
      const pull = extThick * 0.5 + clearance + halfSpan;
      curX = bestEdge.closest[0] + inN[0] * pull;
      curY = bestEdge.closest[1] + inN[1] * pull;
      changed = true;
      notes.push(`中心越界 ${bestDist.toFixed(2)}m 已拉回室内`);
    } else {
      return { changed: false, x: curX, y: curY, width: curW, depth: curD, note: '' };
    }
  }

  // 1. Check local horizontal/vertical net clear chords in case furniture is slightly oversized for a tiny room
  const measureLocalChord = (horizontal) => {
    const poly = room.polygon;
    const coords = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if (horizontal) {
        if ((a[1] <= curY && b[1] > curY) || (b[1] <= curY && a[1] > curY)) {
          const t = (curY - a[1]) / (b[1] - a[1]);
          coords.push(a[0] + t * (b[0] - a[0]));
        }
      } else if ((a[0] <= curX && b[0] > curX) || (b[0] <= curX && a[0] > curX)) {
        const t = (curX - a[0]) / (b[0] - a[0]);
        coords.push(a[1] + t * (b[1] - a[1]));
      }
    }
    coords.sort((u, v) => u - v);
    const probe = horizontal ? curX : curY;
    for (let m = 0; m + 1 < coords.length; m += 2) {
      if (probe >= coords[m] - 0.5 && probe <= coords[m + 1] + 0.5) {
        return coords[m + 1] - coords[m];
      }
    }
    return Infinity;
  };

  const chordW = measureLocalChord(true) - extThick - clearance * 2 - 0.02;
  const chordH = measureLocalChord(false) - extThick - clearance * 2 - 0.02;
  const worldSpanX = curW * absCos + curD * absSin;
  const worldSpanY = curW * absSin + curD * absCos;

  if (Number.isFinite(chordW) && chordW > 0.25 && worldSpanX > chordW && worldSpanX - chordW <= 0.455) {
    const excess = worldSpanX - chordW + 0.01;
    if (absCos >= absSin && curW - excess > 0.15) {
      curW = Number((curW - excess / Math.max(0.5, absCos)).toFixed(3));
      changed = true;
      notes.push(`宽度微缩至 ${curW}m 适配净宽`);
    } else if (curD - excess > 0.15) {
      curD = Number((curD - excess / Math.max(0.5, absSin)).toFixed(3));
      changed = true;
      notes.push(`深度微缩至 ${curD}m 适配净宽`);
    }
  }

  if (Number.isFinite(chordH) && chordH > 0.25 && worldSpanY > chordH && worldSpanY - chordH <= 0.455) {
    const excess = worldSpanY - chordH + 0.01;
    if (absSin > absCos && curW - excess > 0.15) {
      curW = Number((curW - excess / Math.max(0.5, absSin)).toFixed(3));
      changed = true;
      notes.push(`宽度微缩至 ${curW}m 适配净深`);
    } else if (curD - excess > 0.15) {
      curD = Number((curD - excess / Math.max(0.5, absCos)).toFixed(3));
      changed = true;
      notes.push(`深度微缩至 ${curD}m 适配净深`);
    }
  }

  // 2. Iteratively push back against any penetrated wall segments (<= 0.45m)
  for (let pass = 0; pass < 3; pass++) {
    let passMoved = false;
    const obb = furnitureOBB2D(curX, curY, curW, curD, rotDeg);

    for (const seg of segsOfRoom) {
      const outward = seg.roomA === room.id ? seg.normal : [-seg.normal[0], -seg.normal[1]];
      const inward = [-outward[0], -outward[1]];

      // Project OBB along segment span [0, seg.length] to ignore non-adjacent reflex walls in L-rooms
      const tVals = obb.map((c) => (c[0] - seg.p0[0]) * seg.dir[0] + (c[1] - seg.p0[1]) * seg.dir[1]);
      const tMin = Math.min(...tVals);
      const tMax = Math.max(...tVals);
      if (Math.min(seg.length + 0.12, tMax) - Math.max(-0.12, tMin) <= 0.01) continue;

      const centerInward = (curX - seg.p0[0]) * inward[0] + (curY - seg.p0[1]) * inward[1];
      const maxReach = Math.max(curW, curD) + 0.55;
      if (centerInward < -0.455 || centerInward > maxReach) continue;

      const reqClearance = seg.thickness * 0.5 + clearance;
      const minCornerInward = Math.min(
        ...obb.map((c) => (c[0] - seg.p0[0]) * inward[0] + (c[1] - seg.p0[1]) * inward[1])
      );
      const penetration = reqClearance - minCornerInward;

      if (penetration > 0.002 && penetration <= 0.455) {
        curX += inward[0] * penetration;
        curY += inward[1] * penetration;
        passMoved = true;
        changed = true;
        if (pass === 0) {
          notes.push(`穿墙/贴边越界 ${penetration.toFixed(3)}m 已向室内推回`);
        }
      }
    }
    if (!passMoved) break;
  }

  return {
    changed,
    x: Number(curX.toFixed(3)),
    y: Number(curY.toFixed(3)),
    width: curW,
    depth: curD,
    note: notes.join('；')
  };
}

/**
 * Validate raw string/Buffer or parsed object (raw string/Buffer recommended for DoS guards).
 * @param {string | Buffer | object} input
 * @param {{ autoFix?: boolean }} [options]
 */
export function validateFloorplanInput(input, options = {}) {
  const autoFix = Boolean(options?.autoFix);
  let doc;

  if (typeof input === 'string' || Buffer.isBuffer(input)) {
    const pre = precheckRawJsonInput(input);
    if (!pre.ok) {
      return buildEarlyFailure(pre.code, '$', pre.message, pre.hint);
    }
    try {
      doc = JSON.parse(pre.text);
    } catch (err) {
      return buildEarlyFailure(
        'E_INVALID_JSON',
        '$',
        `JSON 语法解析失败: ${err.message}`,
        '请检查逗号、引号与括号闭合是否符合标准 JSON 格式。'
      );
    }
  } else if (input && typeof input === 'object' && !Array.isArray(input)) {
    // Also guard programmatic object depth iteratively
    const stack = [{ val: input, depth: 1 }];
    while (stack.length) {
      const { val, depth } = stack.pop();
      if (depth > MAX_JSON_DEPTH) {
        return buildEarlyFailure(
          'E_JSON_TOO_DEEP',
          '$',
          `输入对象嵌套深度超过 ${MAX_JSON_DEPTH} 层上限`,
          '请检查输入对象是否存在深层嵌套。'
        );
      }
      if (val && typeof val === 'object') {
        const children = Array.isArray(val) ? val : Object.values(val);
        for (const child of children) {
          if (child && typeof child === 'object') {
            stack.push({ val: child, depth: depth + 1 });
          }
        }
      }
    }
    doc = structuredClone(input);
  } else {
    return buildEarlyFailure('E_SCHEMA', '$', '根节点必须是 JSON Object', '请参考 schemas/floorplan.schema.json。');
  }

  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return buildEarlyFailure('E_SCHEMA', '$', '根节点必须是 JSON Object', '请参考 schemas/floorplan.schema.json。');
  }

  const autoFixes = [];
  if (autoFix) {
    applyPrePassAutoFixes(doc, autoFixes);
  }

  const ignoreSet = new Set(Array.isArray(doc.ignore) ? doc.ignore.map(String) : []);
  const diagnostics = [];
  let truncated = false;

  function emit(code, level, pathStr, message, hint) {
    if (level === 'warn') {
      if (ignoreSet.has(code) || ignoreSet.has(`${code}@${pathStr}`)) {
        return;
      }
    }
    if (diagnostics.length >= MAX_DIAGNOSTICS) {
      truncated = true;
      return;
    }
    diagnostics.push({ code, level, path: pathStr, message, hint });
  }

  // 1. Check unsupported features (curved walls, multi-floor / split-level)
  if (Array.isArray(doc.floors) && doc.floors.length > 1) {
    emit(
      'E_UNSUPPORTED',
      'error',
      '$.floors',
      '内置 2D 编译器暂不支持多楼层/复式错层直接编译',
      '请按单层分别编译，或使用 Blender/Sweet Home 3D 导出外部 .glb 并挂载 ha3dHome 元数据。'
    );
  }
  if (doc.curves || doc.arcs || doc.split_level || (Number.isFinite(doc.level) && doc.level !== 0)) {
    emit(
      'E_UNSUPPORTED',
      'error',
      '$',
      '内置 2D 编译器暂不支持圆弧曲线墙体或错层结构',
      '圆弧墙可用多段折线逼近（每段 >= 0.25m），或直接接入外部 .glb 模型。'
    );
  }

  // 2. Units check (omitted units safely defaults to "m" for shorthand; explicit non-"m" like "mm"/"cm" flags E_UNIT_SUSPECT)
  const effectiveUnits = doc.units === undefined || doc.units === null ? 'm' : doc.units;
  if (effectiveUnits !== 'm') {
    const u = String(doc.units ?? '');
    const factor = u === 'mm' ? 1000 : u === 'cm' ? 100 : null;
    emit(
      'E_UNIT_SUSPECT',
      'error',
      '$.units',
      `单位必须为米 ("m")，当前收到: ${JSON.stringify(doc.units)}`,
      factor
        ? `请将 units 设为 "m"，并将所有坐标数值除以 ${factor}（或配置 calibration 自动缩放）。`
        : '请设置 "units": "m" 并以米为单位填写坐标。'
    );
  }

  if (!Array.isArray(doc.rooms) || doc.rooms.length === 0) {
    emit('E_SCHEMA', 'error', '$.rooms', '至少需要定义 1 个房间 (rooms[])', '例: "rooms": [{"id":"living","name":"客厅","type":"living","rect":[0,0,4.2,3.6]}]');
    return {
      ok: false,
      truncated,
      auto_fixes: autoFixes,
      fixedDoc: autoFix ? doc : null,
      summary: { room_count: 0, total_area_m2: 0, bounds: null },
      diagnostics,
      normalized: null
    };
  }

  // 3. Optional calibration uniform scaling before 5cm snapping (supports polygon or rect rooms)
  let calibScale = 1;
  if (doc.calibration && typeof doc.calibration === 'object') {
    const { room: calibRoomId, edge: calibEdge, length: targetLen } = doc.calibration;
    const targetRoom = doc.rooms.find((r) => r && r.id === calibRoomId);
    const targetPoly = extractRawPolygonFromRoom(targetRoom);
    if (!targetRoom || !targetPoly) {
      emit('E_SCHEMA', 'error', '$.calibration.room', `校准引用的房间 "${calibRoomId}" 不存在`, '请检查 calibration.room 是否与 rooms[].id 一致。');
    } else if (!Number.isInteger(calibEdge) || calibEdge < 0 || calibEdge >= targetPoly.length) {
      emit('E_SCHEMA', 'error', '$.calibration.edge', `校准边索引 ${calibEdge} 超出房间顶点范围`, `有效边索引为 0..${targetPoly.length - 1}。`);
    } else if (!Number.isFinite(targetLen) || targetLen <= 0) {
      emit('E_SCHEMA', 'error', '$.calibration.length', `校准真实长度必须为正数米`, '例如 {"room":"living","edge":0,"length":4.2}。');
    } else {
      const p0 = targetPoly[calibEdge];
      const p1 = targetPoly[(calibEdge + 1) % targetPoly.length];
      if (Array.isArray(p0) && Array.isArray(p1) && Number.isFinite(p0[0]) && Number.isFinite(p0[1]) && Number.isFinite(p1[0]) && Number.isFinite(p1[1])) {
        const rawLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        if (rawLen > 1e-6) {
          calibScale = targetLen / rawLen;
        }
      }
    }
  }

  function resolveOptionalNumber(rawVal, defaultVal, pathStr, label, min, max, opts = {}) {
    if (rawVal === undefined || rawVal === null) {
      return { valid: true, value: defaultVal, explicit: false };
    }
    if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) {
      emit(
        opts.code || 'E_INVALID_DIMENSION',
        'error',
        pathStr,
        `${label} 必须是有限数字，当前收到: ${JSON.stringify(rawVal)}`,
        opts.hint || `有效范围: ${opts.exclusiveMin ? '(' : '['}${min}, ${max}]。`
      );
      return { valid: false, value: defaultVal, explicit: true };
    }
    const scaled = opts.scale ? rawVal * opts.scale : rawVal;
    const tooSmall = opts.exclusiveMin ? scaled <= min : scaled < min;
    const tooLarge = opts.exclusiveMax ? scaled >= max : scaled > max;
    if (tooSmall || tooLarge) {
      emit(
        opts.code || 'E_INVALID_DIMENSION',
        'error',
        pathStr,
        `${label} (${Number(scaled.toFixed(4))}) 超出合理范围 ${opts.exclusiveMin ? '(' : '['}${min}, ${max}${opts.exclusiveMax ? ')' : ']'}`,
        opts.hint || `请将 ${pathStr} 设置在 ${min} ~ ${max} 之间。`
      );
      return { valid: false, value: defaultVal, explicit: true };
    }
    return { valid: true, value: scaled, explicit: true };
  }

  if (doc.wall !== undefined && doc.wall !== null && (typeof doc.wall !== 'object' || Array.isArray(doc.wall))) {
    emit('E_SCHEMA', 'error', '$.wall', 'wall 配置必须是对象', '例: "wall": {"height": 2.8}');
  }

  const wallObj = doc.wall && typeof doc.wall === 'object' && !Array.isArray(doc.wall) ? doc.wall : {};
  const wallHeight = resolveOptionalNumber(wallObj.height, 2.8, '$.wall.height', '墙体高度 wall.height', 1.8, 8.0).value;
  const cutHeight = resolveOptionalNumber(
    wallObj.cut_height,
    Math.min(wallHeight + 0.02, 2.82),
    '$.wall.cut_height',
    '剖切高度 wall.cut_height',
    1.0,
    8.5
  ).value;
  const extThick = resolveOptionalNumber(
    wallObj.exterior_thickness,
    0.24,
    '$.wall.exterior_thickness',
    '外墙厚度 wall.exterior_thickness',
    0.05,
    1.0
  ).value;
  const intThick = resolveOptionalNumber(
    wallObj.interior_thickness,
    0.12,
    '$.wall.interior_thickness',
    '内墙厚度 wall.interior_thickness',
    0.04,
    0.8
  ).value;
  let wallColor = '#f6ecdf';
  if (wallObj.color !== undefined && wallObj.color !== null) {
    if (typeof wallObj.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(wallObj.color)) {
      wallColor = wallObj.color;
    } else {
      emit('E_SCHEMA', 'error', '$.wall.color', `非法的墙体颜色值 ${JSON.stringify(wallObj.color)}`, '请使用 6 位十六进制颜色如 "#f6ecdf"。');
    }
  }
  const baseboardHeight = resolveOptionalNumber(
    wallObj.baseboard_height,
    0.075,
    '$.wall.baseboard_height',
    '踢脚线高度 wall.baseboard_height',
    0,
    0.4
  ).value;
  const northDeg = resolveOptionalNumber(
    doc.north_deg,
    0,
    '$.north_deg',
    '朝向偏移角 north_deg',
    -360,
    360
  ).value;

  // 4. Parse & validate rooms (supporting `rect: [x, y, width, depth]` shorthand; valid `polygon` takes precedence)
  const seenIds = new Map();
  function checkUniqueId(id, category, pathStr) {
    if (!id) return;
    const strId = String(id);
    if (seenIds.has(strId)) {
      emit(
        'E_DUP_ID',
        'error',
        pathStr,
        `重复的标识符 "${strId}" (已在 ${seenIds.get(strId)} 中使用)`,
        `请为每个房间、门窗、家具、灯具和窗帘分配全局唯一的 id。`
      );
    } else {
      seenIds.set(strId, `${category}:${pathStr}`);
    }
  }

  const normalizedRooms = [];
  let unitSuspectTriggered = false;

  doc.rooms.forEach((rawRoom, idx) => {
    const rPath = `$.rooms[${idx}]`;
    if (!rawRoom || typeof rawRoom !== 'object' || Array.isArray(rawRoom)) {
      emit('E_SCHEMA', 'error', rPath, '房间项必须是对象', '例: {"id":"living","name":"客厅","type":"living","rect":[0,0,4.2,3.6]}');
      return;
    }

    if (rawRoom.curves || rawRoom.arc || (Number.isFinite(rawRoom.level) && rawRoom.level !== 0)) {
      emit('E_UNSUPPORTED', 'error', rPath, `房间 "${rawRoom.id || idx}" 包含不支持的曲线或错层字段`, '请改用折线多边形或外部 .glb 模型。');
    }

    const id = typeof rawRoom.id === 'string' && rawRoom.id.trim() ? rawRoom.id.trim() : `room_${idx}`;
    checkUniqueId(id, 'room', `${rPath}.id`);

    const name = typeof rawRoom.name === 'string' && rawRoom.name.trim() ? rawRoom.name.trim() : id;
    const type = VALID_ROOM_TYPES.has(rawRoom.type) ? rawRoom.type : 'living';
    if (!VALID_ROOM_TYPES.has(rawRoom.type)) {
      emit('E_SCHEMA', 'error', `${rPath}.type`, `未知的房间类型 "${rawRoom.type}"`, `可选类型: ${[...VALID_ROOM_TYPES].join(', ')}。`);
    }

    let rawPolygon = null;
    if (Array.isArray(rawRoom.polygon) && rawRoom.polygon.length >= 3) {
      rawPolygon = rawRoom.polygon;
    } else if (rawRoom.rect !== undefined && rawRoom.rect !== null) {
      if (
        !Array.isArray(rawRoom.rect) ||
        rawRoom.rect.length !== 4 ||
        !rawRoom.rect.every((v) => typeof v === 'number' && Number.isFinite(v))
      ) {
        emit(
          'E_SCHEMA',
          'error',
          `${rPath}.rect`,
          `房间 "${name}" 的 rect 必须是 [x, y, width, depth] 4 个有限数字`,
          '例: "rect": [0, 0, 4.2, 3.6]'
        );
        return;
      }
      const [rx, ry, rw, rd] = rawRoom.rect;
      if (rw * calibScale <= 0.2 || rd * calibScale <= 0.2) {
        emit(
          'E_INVALID_DIMENSION',
          'error',
          `${rPath}.rect`,
          `房间 "${name}" 的 rect 宽高 (${rw}m × ${rd}m) 必须均大于 0.2m`,
          '例: "rect": [0, 0, 3.6, 3.2]'
        );
        return;
      }
      rawPolygon = [
        [rx, ry],
        [rx + rw, ry],
        [rx + rw, ry + rd],
        [rx, ry + rd]
      ];
    }

    if (!Array.isArray(rawPolygon) || rawPolygon.length < 3) {
      emit(
        'E_POLY_DEGENERATE',
        'error',
        `${rPath}.polygon`,
        `房间 "${name}" 缺少有效的 rect 或多边形顶点数不足 3 个`,
        '推荐用矩形简写 "rect": [0, 0, 4.2, 3.6]，或提供 >=3 个不共线顶点 [[x,y], ...]。'
      );
      return;
    }

    const scaledPts = [];
    let coordsValid = true;
    rawPolygon.forEach((pt, pIdx) => {
      if (pt && typeof pt === 'object' && !Array.isArray(pt) && ('arc' in pt || 'bulge' in pt || 'radius' in pt)) {
        emit('E_UNSUPPORTED', 'error', `${rPath}.polygon[${pIdx}]`, '暂不支持圆弧顶点定义', '请用多段折线顶点表示。');
        coordsValid = false;
        return;
      }
      if (!Array.isArray(pt) || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
        emit('E_SCHEMA', 'error', `${rPath}.polygon[${pIdx}]`, '顶点必须是 [x, y] 有限数字数组', '例如 [4.2, 3.6]。');
        coordsValid = false;
        return;
      }
      const sx = pt[0] * calibScale;
      const sy = pt[1] * calibScale;
      if (Math.abs(sx) > 100 || Math.abs(sy) > 100) {
        unitSuspectTriggered = true;
        const mmX = Number((sx / 1000).toFixed(3));
        const mmY = Number((sy / 1000).toFixed(3));
        emit(
          'E_UNIT_SUSPECT',
          'error',
          `${rPath}.polygon[${pIdx}]`,
          `坐标 [${sx}, ${sy}] 超过 100m，疑似误填了毫米 (mm) 或像素坐标`,
          `若为毫米请除以 1000 改为 [${mmX}, ${mmY}]；若为户型图图像像素，请配置 calibration 字段自动按真实边长缩放。`
        );
      }
      scaledPts.push(snapPoint5cm([sx, sy]));
    });

    if (!coordsValid) return;

    const cleaned = cleanPolygonVertices(scaledPts, 1e-4);
    if (cleaned.length < 3) {
      emit('E_POLY_DEGENERATE', 'error', `${rPath}.polygon`, `房间 "${name}" 吸附 5cm 网格后有效顶点数不足 3 个`, '请检查是否存在重复或距离小于 5cm 的退化顶点。');
      return;
    }

    // If all vertices are nearly collinear, report E_POLY_DEGENERATE before self-intersection
    const pFirst = cleaned[0];
    const pSecond = cleaned[1];
    const baseLen = dist2D(pFirst, pSecond) || 1;
    const allCollinear = cleaned.every((pt) => {
      const cross = Math.abs(
        (pSecond[0] - pFirst[0]) * (pt[1] - pFirst[1]) -
        (pSecond[1] - pFirst[1]) * (pt[0] - pFirst[0])
      );
      return cross / baseLen <= 0.02;
    });
    if (allCollinear) {
      emit('E_POLY_DEGENERATE', 'error', `${rPath}.polygon`, `房间 "${name}" 所有顶点共线退化`, '请提供能够围成二维平面的不共线顶点。');
      return;
    }

    if (hasSelfIntersection(cleaned)) {
      emit(
        'E_POLY_SELF_INTERSECT',
        'error',
        `${rPath}.polygon`,
        `房间 "${name}" 的多边形边存在自相交或折返`,
        '推荐直接改用 "rect": [x, y, 宽, 深]，或按顺时针顺序依次排列边界顶点避免沙漏状交叉。'
      );
      return;
    }

    const poly = ensureCCW(cleaned);
    const area = polygonArea2D(poly);
    if (area < 0.15) {
      emit('E_POLY_DEGENERATE', 'error', `${rPath}.polygon`, `房间 "${name}" 面积过小 (${area.toFixed(3)} m²)，多边形共线或退化`, '请检查顶点顺序与坐标数值。');
      return;
    }

    let declaredArea = null;
    if (rawRoom.declared_area !== undefined && rawRoom.declared_area !== null) {
      const daRes = resolveOptionalNumber(
        rawRoom.declared_area,
        null,
        `${rPath}.declared_area`,
        `房间 "${name}" 声明面积 declared_area`,
        0,
        5000,
        { exclusiveMin: true }
      );
      if (daRes.valid) {
        declaredArea = daRes.value;
        const diffRatio = Math.abs(area - declaredArea) / declaredArea;
        if (diffRatio > 0.08) {
          emit(
            'W_AREA_MISMATCH',
            'warn',
            `${rPath}.declared_area`,
            `房间 "${name}" 计算面积 (${area.toFixed(2)} m²) 与声明面积 (${declaredArea} m²) 偏差 ${(diffRatio * 100).toFixed(1)}% (> 8%)`,
            `请核对房间边长是否含墙厚，或使用 calibration 按已知真实开间校准整体比例。`
          );
        }
      }
    }

    const defaultFinish =
      type === 'bath' || type === 'kitchen' || type === 'balcony'
        ? 'tile'
        : 'wood';
    if (rawRoom.floor_finish !== undefined && rawRoom.floor_finish !== null && !VALID_FLOOR_FINISHES.has(rawRoom.floor_finish)) {
      emit(
        'E_SCHEMA',
        'error',
        `${rPath}.floor_finish`,
        `房间 "${name}" 的地面材质 "${String(rawRoom.floor_finish)}" 无效`,
        `可选地面材质: ${[...VALID_FLOOR_FINISHES].join(', ')}。`
      );
    }
    const floorFinish = VALID_FLOOR_FINISHES.has(rawRoom.floor_finish)
      ? rawRoom.floor_finish
      : defaultFinish;

    let sillHeight = 0;
    if (rawRoom.sill_height !== undefined && rawRoom.sill_height !== null) {
      const shRes = resolveOptionalNumber(
        rawRoom.sill_height,
        type === 'bay' ? 0.48 : 0,
        `${rPath}.sill_height`,
        `房间 "${name}" 台面高度 sill_height`,
        0,
        2.0
      );
      sillHeight = type === 'bay' ? shRes.value : 0;
    } else if (type === 'bay') {
      sillHeight = 0.48;
    }

    normalizedRooms.push({
      id,
      name,
      type,
      polygon: poly,
      area: Number(area.toFixed(3)),
      declared_area: declaredArea,
      floor_finish: floorFinish,
      sill_height: sillHeight,
      sourceIndex: idx
    });
  });

  // Auto-fix micro-gaps (<= 0.05m) between parallel adjacent room edges BEFORE extracting walls & checking near-gaps
  if (autoFix && normalizedRooms.length > 1) {
    autoSnapMicroRoomGaps(normalizedRooms, doc, autoFixes, 0.055);
  }

  const allPoints = normalizedRooms.flatMap((r) => r.polygon);
  const bounds = allPoints.length > 0
    ? computeBounds2D(allPoints)
    : { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };

  if (!unitSuspectTriggered && allPoints.length > 0 && (bounds.width > 60 || bounds.height > 60)) {
    emit(
      'E_BOUNDS_TOO_LARGE',
      'error',
      '$.rooms',
      `户型总跨度 (${bounds.width.toFixed(1)}m × ${bounds.height.toFixed(1)}m) 超过 60m 单层住宅合理上限`,
      '请检查单位是否误填厘米 (cm) 或像素坐标。'
    );
  }

  // 5. Pairwise room overlap & near-gap diagnostics
  for (let i = 0; i < normalizedRooms.length; i++) {
    for (let j = i + 1; j < normalizedRooms.length; j++) {
      const rA = normalizedRooms[i];
      const rB = normalizedRooms[j];
      const overlapArea = polygonsIntersectionArea(rA.polygon, rB.polygon);
      if (overlapArea > 0.015) {
        emit(
          'E_ROOM_OVERLAP',
          'error',
          `$.rooms[${rB.sourceIndex}].polygon`,
          `房间 "${rA.name}" (${rA.id}) 与 "${rB.name}" (${rB.id}) 发生重叠，重叠面积 ${overlapArea.toFixed(2)} m²`,
          `相邻房间应共享同一墙中心线坐标，请调整 "${rB.id}" 的坐标使其与 "${rA.id}" 贴合而不交叉。`
        );
      }
    }
  }

  const nearGaps = findNearWallGaps(normalizedRooms, 0.035, 0.30);
  for (const g of nearGaps) {
    const rB = normalizedRooms[g.roomBIndex];
    const rA = normalizedRooms[g.roomAIndex];
    emit(
      'W_NEAR_GAP',
      'warn',
      `$.rooms[${rB.sourceIndex}].polygon`,
      `房间 "${rB.name}" (${rB.id}) 边 #${g.edgeB} 与 "${rA.name}" (${rA.id}) 边 #${g.edgeA} 相距 ${g.gap}m 未完全贴合`,
      `建议将 "${rB.id}" 该边顶点从 [${g.fromVertices[0].join(', ')}], [${g.fromVertices[1].join(', ')}] 对齐为 [${g.targetVertices[0].join(', ')}], [${g.targetVertices[1].join(', ')}]。`
    );
  }

  // 6. Wall graph & Openings validation (supporting `wall: "N"|"S"|"E"|"W"`, `wall_index`, `align`, `offset_m` & `--auto-fix`)
  const roomById = new Map(normalizedRooms.map((r) => [r.id, r]));
  const { segments: wallSegments } = extractWallSegments(normalizedRooms, {
    exterior_thickness: extThick,
    interior_thickness: intThick
  });

  const normalizedOpenings = [];
  const openingsResolved = [];
  const openingsBySegment = new Map(); // seg.id -> [{ start, end, id, path }]
  const adjacency = new Map(normalizedRooms.map((r) => [r.id, new Set()]));
  let hasAnyDoorway = false;
  const entryRooms = new Set();

  // Bay windows share an open boundary with their adjacent host room automatically
  for (const seg of wallSegments) {
    if (seg.kind === 'interior') {
      const rA = roomById.get(seg.roomA);
      const rB = roomById.get(seg.roomB);
      if (rA?.type === 'bay' || rB?.type === 'bay') {
        adjacency.get(seg.roomA)?.add(seg.roomB);
        adjacency.get(seg.roomB)?.add(seg.roomA);
      }
    }
  }

  const rawOpenings = Array.isArray(doc.openings) ? doc.openings : [];
  rawOpenings.forEach((rawOp, idx) => {
    const oPath = `$.openings[${idx}]`;
    if (!rawOp || typeof rawOp !== 'object' || Array.isArray(rawOp)) {
      emit('E_SCHEMA', 'error', oPath, '洞口定义必须是对象', '例: {"type":"window","room":"living","wall":"S","width":1.6}');
      return;
    }
    const id = typeof rawOp.id === 'string' && rawOp.id.trim() ? rawOp.id.trim() : `opening_${idx}`;
    if (rawOp.id) checkUniqueId(id, 'opening', `${oPath}.id`);

    const type = rawOp.type;
    const isDoorLike = type === 'door' || type === 'sliding' || type === 'open';
    const isWindowLike = type === 'window' || type === 'bay_window' || type === 'french_window';

    if (!isDoorLike && !isWindowLike) {
      emit('E_SCHEMA', 'error', `${oPath}.type`, `未知的洞口类型 "${String(type)}"`, '支持 door, sliding, open, window, bay_window, french_window。');
      return;
    }

    if (rawOp.align !== undefined && rawOp.align !== null) {
      if (typeof rawOp.align !== 'string' || !VALID_ALIGNS.has(rawOp.align)) {
        emit('E_SCHEMA', 'error', `${oPath}.align`, `洞口 "${id}" 的 align (${JSON.stringify(rawOp.align)}) 非法`, 'align 支持 "center" | "left" | "right"。');
        return;
      }
    }

    let extraOffsetScaled = 0;
    if (rawOp.offset_m !== undefined && rawOp.offset_m !== null) {
      if (typeof rawOp.offset_m !== 'number' || !Number.isFinite(rawOp.offset_m) || (!autoFix && rawOp.offset_m < 0)) {
        emit('E_INVALID_DIMENSION', 'error', `${oPath}.offset_m`, `洞口 "${id}" 的 offset_m (${JSON.stringify(rawOp.offset_m)}) 必须是 >= 0 的数字`, '例: "offset_m": 0.2');
        return;
      }
      extraOffsetScaled = Math.max(0, rawOp.offset_m) * calibScale;
    }

    let parsedWallDir = null;
    if (rawOp.wall !== undefined && rawOp.wall !== null) {
      parsedWallDir = parseCardinalWall(rawOp.wall);
      if (!parsedWallDir) {
        emit(
          'E_SCHEMA',
          'error',
          `${oPath}.wall`,
          `洞口 "${id}" 的墙面方位 "${String(rawOp.wall)}" 非法`,
          'wall 支持 "N" | "S" | "E" | "W"（或 north/south/east/west）。'
        );
        return;
      }
    }

    const hasExplicitOffset = rawOp.offset !== undefined && rawOp.offset !== null;
    let rawOffsetScaled = 0;
    if (hasExplicitOffset) {
      if (typeof rawOp.offset !== 'number' || !Number.isFinite(rawOp.offset)) {
        emit('E_INVALID_DIMENSION', 'error', `${oPath}.offset`, `洞口 "${id}" 的 offset (${JSON.stringify(rawOp.offset)}) 必须是有限数字`, '可省略 offset 自动居中，或设置 offset >= 0。');
        return;
      }
      rawOffsetScaled = rawOp.offset * calibScale;
      if (rawOffsetScaled < 0 && !autoFix) {
        emit('E_OPENING_OUT_OF_EDGE', 'error', `${oPath}.offset`, `洞口 "${id}" 的 offset (${rawOp.offset}) 不能为负数`, '可省略 offset 自动居中，或将 offset 设为 >= 0。');
        return;
      }
    }

    const isAutoFullOpen =
      type === 'open' &&
      (rawOp.width === undefined || rawOp.width === null || rawOp.width === 'full');

    let rawWidthScaled = isWindowLike ? 1.5 : 0.9;
    if (!isAutoFullOpen && rawOp.width !== undefined && rawOp.width !== null) {
      if (typeof rawOp.width !== 'number' || !Number.isFinite(rawOp.width)) {
        emit(
          'E_INVALID_DIMENSION',
          'error',
          `${oPath}.width`,
          `洞口 "${id}" 的 width (${JSON.stringify(rawOp.width)}) 必须是有限数字（仅 type="open" 垭口支持省略或填 "full"）`,
          'width 须在 (0.1, 15] 米之间，例: "width": 0.9'
        );
        return;
      }
      rawWidthScaled = rawOp.width * calibScale;
      if (rawWidthScaled <= 0.1 || rawWidthScaled > 15) {
        emit(
          'E_INVALID_DIMENSION',
          'error',
          `${oPath}.width`,
          `洞口 "${id}" 的宽度 (${Number(rawWidthScaled.toFixed(3))}m) 无效，必须大于 0.1m 且不超过 15m`,
          '请显式填写大于 0.1m 的门窗洞口宽度（例如门 0.9m、窗 1.5m）。'
        );
        return;
      }
    }

    if (isDoorLike) {
      hasAnyDoorway = true;
      // Support single-room exterior door shorthand: { type: "door", room: "entry", wall: "N" }
      const effectiveBetween =
        Array.isArray(rawOp.between) && rawOp.between.length === 2
          ? rawOp.between
          : rawOp.between === undefined && typeof rawOp.room === 'string' && rawOp.room.trim()
            ? [rawOp.room.trim(), 'outside']
            : null;

      if (!effectiveBetween) {
        emit(
          'E_SCHEMA',
          'error',
          `${oPath}.between`,
          `门 "${id}" 必须声明 between: [roomA, roomB]（外门可用 between: [room, "outside"] 或简写 room + wall）`,
          '例: "between": ["living", "bedroom"] 或 {"type":"door","room":"living","wall":"N","width":1.0}'
        );
        return;
      }
      const [aId, bId] = effectiveBetween;
      const roomA = typeof aId === 'string' ? roomById.get(aId) : null;
      const isOutside = bId === 'outside';
      const roomB = !isOutside && typeof bId === 'string' ? roomById.get(bId) : null;

      if (!roomA || (!isOutside && !roomB)) {
        emit(
          'E_DOOR_NOT_SHARED',
          'error',
          `${oPath}.between`,
          `门 "${id}" 引用的房间不存在 (${JSON.stringify(effectiveBetween)})`,
          '请确认 between 中的房间 id 已在 rooms[] 中定义，入户门第二项填 "outside"。'
        );
        return;
      }

      let candidateSegs;
      if (isOutside) {
        candidateSegs = wallSegments.filter(
          (s) =>
            s.kind === 'exterior' &&
            s.roomA === aId &&
            (rawOp.edge === undefined || s.edgeA === rawOp.edge) &&
            (!parsedWallDir || cardinalFromVec2D(s.normal) === parsedWallDir)
        );
      } else {
        candidateSegs = wallSegments.filter(
          (s) =>
            s.kind === 'interior' &&
            ((s.roomA === aId && s.roomB === bId && (rawOp.edge === undefined || s.edgeA === rawOp.edge)) ||
             (s.roomA === bId && s.roomB === aId && (rawOp.edge === undefined || s.edgeB === rawOp.edge)))
        );
        if (parsedWallDir && candidateSegs.length > 1) {
          const dirFiltered = candidateSegs.filter((s) => {
            const outFromA = s.roomA === aId ? s.normal : [-s.normal[0], -s.normal[1]];
            return cardinalFromVec2D(outFromA) === parsedWallDir;
          });
          if (dirFiltered.length > 0) candidateSegs = dirFiltered;
        }
      }

      if (candidateSegs.length === 0) {
        emit(
          'E_DOOR_NOT_SHARED',
          'error',
          parsedWallDir && isOutside ? `${oPath}.wall` : `${oPath}.between`,
          isOutside
            ? `门 "${id}" 在房间 "${aId}"${parsedWallDir ? ` 的 ${parsedWallDir} 墙` : ''} 上找不到可用的外墙段`
            : `门 "${id}" 声明连接的 "${aId}" 与 "${bId}" 之间没有共享墙段`,
          isOutside
            ? '请检查 wall/edge 是否指向了与其他房间共享的内墙。'
            : '请先确保两个房间相邻边坐标完全贴合共线（例: 客厅东边 x=4.2，卧室西边 x=4.2）。'
        );
        return;
      }

      let seg;
      if (rawOp.wall_index !== undefined && rawOp.wall_index !== null) {
        const ordered = [...candidateSegs].sort((s1, s2) => naturalSegSortKey(s1) - naturalSegSortKey(s2));
        if (!Number.isInteger(rawOp.wall_index) || rawOp.wall_index < 0 || rawOp.wall_index >= ordered.length) {
          emit(
            'E_OPENING_OUT_OF_EDGE',
            'error',
            `${oPath}.wall_index`,
            `门 "${id}" 的 wall_index (${rawOp.wall_index}) 超出可用墙段数量 (0..${ordered.length - 1})`,
            `有效 wall_index 为 0..${ordered.length - 1}，或省略 wall_index 自动选最长墙段。`
          );
          return;
        }
        seg = ordered[rawOp.wall_index];
      } else {
        candidateSegs.sort((s1, s2) => s2.length - s1.length);
        seg = candidateSegs[0];
      }

      let width = isAutoFullOpen ? snap5cm(seg.length - (hasExplicitOffset ? snap5cm(rawOffsetScaled) : 0)) : snap5cm(rawWidthScaled);
      let offset;
      if (hasExplicitOffset) {
        offset = snap5cm(rawOffsetScaled);
      } else if (isAutoFullOpen && rawOp.align === undefined) {
        offset = 0;
        width = snap5cm(seg.length);
      } else {
        const align = rawOp.align || 'center';
        offset = computeAlignedSegmentOffset(seg, width, align, extraOffsetScaled, true);
      }

      if (autoFix && !isAutoFullOpen && seg.length >= 0.25) {
        const maxAllowedW = Number((seg.length - 0.1).toFixed(3));
        if (width > maxAllowedW && maxAllowedW > 0.12) {
          const prevW = width;
          width = maxAllowedW;
          rawOp.width = Number((width / calibScale).toFixed(3));
          autoFixes.push({
            code: 'FIX_OPENING_WIDTH',
            path: `${oPath}.width`,
            message: `门 "${id}" 宽度 ${prevW}m 超出墙段可用长度 (${seg.length.toFixed(2)}m)，已自动收窄为 ${width}m`
          });
        }
        const minOff = Number(Math.min(0.05, Math.max(0, (seg.length - width) * 0.5)).toFixed(3));
        const maxOff = Number(Math.max(minOff, seg.length - width - 0.05).toFixed(3));
        if (offset < 0.04 - 1e-6 || offset > maxOff + 1e-6) {
          const prevOff = offset;
          offset = Number(Math.min(maxOff, Math.max(minOff, offset)).toFixed(3));
          if (hasExplicitOffset) {
            rawOp.offset = Number((offset / calibScale).toFixed(3));
          }
          autoFixes.push({
            code: 'FIX_OPENING_OFFSET',
            path: `${oPath}.offset`,
            message: `门 "${id}" 偏移 ${prevOff}m 越界或门垛过窄，已自动推回安全区间 ${offset}m`
          });
        }
      }

      if (width <= 0.1) {
        emit('E_INVALID_DIMENSION', 'error', `${oPath}.width`, `洞口 "${id}" 计算后有效宽度 (${width}m) 不足 0.1m`, '请检查 offset 与 width。');
        return;
      }

      if (rawOp.sill !== undefined && rawOp.sill !== null) {
        const doorSillRes = resolveOptionalNumber(rawOp.sill, 0, `${oPath}.sill`, `门 "${id}" 门槛高度 sill`, 0, 0.5);
        if (!doorSillRes.valid) return;
      }
      const defaultDoorHeight = type === 'sliding' || type === 'open' ? Math.min(2.35, wallHeight - 0.25) : Math.min(2.1, wallHeight - 0.1);
      const doorHeightRes = resolveOptionalNumber(
        rawOp.height,
        defaultDoorHeight,
        `${oPath}.height`,
        `门 "${id}" 高度 height`,
        0.2,
        8.0
      );
      if (!doorHeightRes.valid) return;
      let height = doorHeightRes.value;
      if (autoFix && height > wallHeight - 0.05) {
        const prevH = height;
        height = Number(Math.max(0.2, wallHeight - 0.1).toFixed(3));
        rawOp.height = height;
        autoFixes.push({
          code: 'FIX_OPENING_HEIGHT',
          path: `${oPath}.height`,
          message: `门 "${id}" 高度 ${prevH}m 超出层高 ${wallHeight}m，已自动调整为 ${height}m`
        });
      }

      if (offset < -0.01 || offset + width > seg.length + 0.025 || height > wallHeight + 0.02) {
        emit(
          'E_OPENING_OUT_OF_EDGE',
          'error',
          oPath,
          `门 "${id}" 范围 [${offset.toFixed(2)}m, ${(offset + width).toFixed(2)}m] (高 ${height}m) 超出共享墙段长度 ${seg.length.toFixed(2)}m (墙高 ${wallHeight}m)`,
          `可省略 offset 自动居中，或将 offset + width 控制在 0 ~ ${seg.length.toFixed(2)}m 之间。`
        );
        return;
      }

      // Validate swing / swing_into / hinge_side deterministically (zero dependence on rooms[] order)
      if (rawOp.swing !== undefined && rawOp.swing !== null) {
        if (typeof rawOp.swing !== 'string' || !VALID_DOOR_SWINGS.has(rawOp.swing)) {
          emit(
            'E_SCHEMA',
            'error',
            `${oPath}.swing`,
            `门 "${id}" 的 swing (${JSON.stringify(rawOp.swing)}) 非法`,
            `支持: ${[...VALID_DOOR_SWINGS].join(', ')}（in-* 恒朝 between[0] "${aId}" 内开，out-* 恒朝 between[1] "${bId}" 开）。`
          );
          return;
        }
      }
      if (rawOp.swing_into !== undefined && rawOp.swing_into !== null) {
        if (rawOp.swing_into !== aId && rawOp.swing_into !== bId) {
          emit(
            'E_SCHEMA',
            'error',
            `${oPath}.swing_into`,
            `门 "${id}" 的 swing_into (${JSON.stringify(rawOp.swing_into)}) 必须是 between 中的 "${aId}" 或 "${bId}"`,
            `请将 swing_into 设为 "${aId}" 或 "${bId}"。`
          );
          return;
        }
      }
      if (rawOp.hinge_side !== undefined && rawOp.hinge_side !== null) {
        if (typeof rawOp.hinge_side !== 'string' || !VALID_HINGE_SIDES.has(rawOp.hinge_side)) {
          emit(
            'E_SCHEMA',
            'error',
            `${oPath}.hinge_side`,
            `门 "${id}" 的 hinge_side (${JSON.stringify(rawOp.hinge_side)}) 非法`,
            'hinge_side 支持 "W" | "E" | "N" | "S" | "start" | "end"。'
          );
          return;
        }
      }

      const clampedOffset = Math.max(0, offset);
      const clampedWidth = Math.min(width, seg.length - clampedOffset);
      const pStart = [
        seg.p0[0] + seg.dir[0] * clampedOffset,
        seg.p0[1] + seg.dir[1] * clampedOffset
      ];
      const pEnd = [
        seg.p0[0] + seg.dir[0] * (clampedOffset + clampedWidth),
        seg.p0[1] + seg.dir[1] * (clampedOffset + clampedWidth)
      ];
      const pMid = [(pStart[0] + pEnd[0]) * 0.5, (pStart[1] + pEnd[1]) * 0.5];

      const swingsInto =
        rawOp.swing_into !== undefined && rawOp.swing_into !== null
          ? rawOp.swing_into
          : String(rawOp.swing || '').startsWith('out')
            ? bId
            : aId;
      const swingNormalSign = swingsInto === seg.roomA ? -1 : 1;

      let hingeAtEnd = String(rawOp.swing || '').includes('right');
      if (rawOp.hinge_side !== undefined && rawOp.hinge_side !== null) {
        const hs = rawOp.hinge_side;
        const dxSpan = pEnd[0] - pStart[0];
        const dySpan = pEnd[1] - pStart[1];
        if (hs === 'start') {
          hingeAtEnd = false;
        } else if (hs === 'end') {
          hingeAtEnd = true;
        } else if (hs === 'W' || hs === 'E') {
          if (Math.abs(dxSpan) <= 1e-3) {
            emit(
              'E_SCHEMA',
              'error',
              `${oPath}.hinge_side`,
              `门 "${id}" 位于南北向竖直墙上，无法指定东西向合页 "${hs}"`,
              '竖直墙请使用 hinge_side: "N" 或 "S"。'
            );
            return;
          }
          hingeAtEnd = hs === 'W' ? pEnd[0] < pStart[0] : pEnd[0] > pStart[0];
        } else if (hs === 'N' || hs === 'S') {
          if (Math.abs(dySpan) <= 1e-3) {
            emit(
              'E_SCHEMA',
              'error',
              `${oPath}.hinge_side`,
              `门 "${id}" 位于东西向水平墙上，无法指定南北向合页 "${hs}"`,
              '水平墙请使用 hinge_side: "W" 或 "E"。'
            );
            return;
          }
          hingeAtEnd = hs === 'N' ? pEnd[1] < pStart[1] : pEnd[1] > pStart[1];
        }
      }

      recordAndCheckSegmentOverlap(seg, clampedOffset, clampedOffset + clampedWidth, id, oPath, openingsBySegment, emit);

      if (isOutside) {
        entryRooms.add(aId);
      } else {
        adjacency.get(aId)?.add(bId);
        adjacency.get(bId)?.add(aId);
      }

      const hingePt = hingeAtEnd ? pEnd : pStart;
      const intoVec = [seg.normal[0] * swingNormalSign, seg.normal[1] * swingNormalSign];

      normalizedOpenings.push({
        id,
        type,
        segmentId: seg.id,
        between: [aId, bId],
        offset: clampedOffset,
        width: clampedWidth,
        sill: 0,
        height: Math.min(height, wallHeight - 0.04),
        swing: rawOp.swing || 'in-left',
        swingsInto: type === 'door' ? swingsInto : null,
        swingNormalSign,
        hingeAtEnd
      });

      openingsResolved.push(
        type === 'door'
          ? {
              id,
              type,
              between: [aId, bId],
              span: [roundPt2D(pStart), roundPt2D(pEnd)],
              center: roundPt2D(pMid),
              width: Number(clampedWidth.toFixed(3)),
              hinge_at: roundPt2D(hingePt),
              swings_into: swingsInto,
              swing_dir: cardinalFromVec2D(intoVec)
            }
          : {
              id,
              type,
              between: [aId, bId],
              span: [roundPt2D(pStart), roundPt2D(pEnd)],
              center: roundPt2D(pMid),
              width: Number(clampedWidth.toFixed(3))
            }
      );
    } else {
      // Window-like opening (`window`, `bay_window`, `french_window`)
      let width = snap5cm(rawWidthScaled);
      if (width <= 0.1) {
        emit('E_INVALID_DIMENSION', 'error', `${oPath}.width`, `窗户 "${id}" 吸附网格后宽度 (${width}m) 无效`, 'width > 0.1m。');
        return;
      }

      const room = typeof rawOp.room === 'string' ? roomById.get(rawOp.room) : null;
      if (!room) {
        emit('E_SCHEMA', 'error', `${oPath}.room`, `窗户 "${id}" 引用的房间 "${String(rawOp.room)}" 不存在`, '请检查 room 字段是否与 rooms[].id 一致。');
        return;
      }

      let edgeIdx = rawOp.edge;
      let extSegs = [];
      let matchedSeg = null;
      let localOffset = 0;

      if (edgeIdx !== undefined && edgeIdx !== null) {
        if (!Number.isInteger(edgeIdx) || edgeIdx < 0 || edgeIdx >= room.polygon.length) {
          emit(
            'E_OPENING_OUT_OF_EDGE',
            'error',
            `${oPath}.edge`,
            `窗户 "${id}" 的边索引 ${edgeIdx} 超出房间 "${room.id}" 边数 (0..${room.polygon.length - 1})`,
            `推荐改用方位简写 "wall": "S"，或填有效边索引 0..${room.polygon.length - 1}。`
          );
          return;
        }
        extSegs = wallSegments.filter(
          (s) => s.kind === 'exterior' && s.roomA === room.id && s.edgeA === edgeIdx
        );
        if (extSegs.length === 0) {
          emit(
            'E_OPENING_OUT_OF_EDGE',
            'error',
            `${oPath}.edge`,
            `窗户 "${id}" 所在的房间 "${room.id}" 边 #${edgeIdx} 不是外墙（已被相邻房间占满）`,
            '窗户只能开设在外墙上，推荐用 "wall": "N"|"S"|"E"|"W" 自动匹配外墙。'
          );
          return;
        }

        if (hasExplicitOffset) {
          const offset = snap5cm(rawOffsetScaled);
          for (const seg of extSegs) {
            const rel = offset - seg.edgeStartInA;
            if (rel >= -0.02 && rel + width <= seg.length + 0.025) {
              matchedSeg = seg;
              localOffset = Math.max(0, rel);
              break;
            }
          }
          if (!matchedSeg && extSegs.length === 1 && offset >= -0.02 && offset + width <= extSegs[0].length + 0.025) {
            matchedSeg = extSegs[0];
            localOffset = Math.max(0, offset);
          }
          if (!matchedSeg && autoFix) {
            matchedSeg = [...extSegs].sort((a, b) => b.length - a.length)[0];
            localOffset = offset - (extSegs.length > 1 ? matchedSeg.edgeStartInA : 0);
          }
        } else {
          matchedSeg = [...extSegs].sort((a, b) => b.length - a.length)[0];
          localOffset = computeAlignedSegmentOffset(
            matchedSeg,
            width,
            rawOp.align || 'center',
            extraOffsetScaled,
            false
          );
        }
      } else if (parsedWallDir) {
        extSegs = wallSegments.filter(
          (s) =>
            s.kind === 'exterior' &&
            s.roomA === room.id &&
            cardinalFromVec2D(s.normal) === parsedWallDir
        );
        if (extSegs.length === 0) {
          emit(
            'E_OPENING_OUT_OF_EDGE',
            'error',
            `${oPath}.wall`,
            `窗户 "${id}" 所在的房间 "${room.id}" ${parsedWallDir} 侧没有可用外墙（可能为室内共享墙）`,
            '请确认窗户朝向 wall ("N"|"S"|"E"|"W") 为该房间的外墙方向。'
          );
          return;
        }

        if (rawOp.wall_index !== undefined && rawOp.wall_index !== null) {
          const ordered = [...extSegs].sort((a, b) => naturalSegSortKey(a) - naturalSegSortKey(b));
          if (!Number.isInteger(rawOp.wall_index) || rawOp.wall_index < 0 || rawOp.wall_index >= ordered.length) {
            emit(
              'E_OPENING_OUT_OF_EDGE',
              'error',
              `${oPath}.wall_index`,
              `窗户 "${id}" 的 wall_index (${rawOp.wall_index}) 超出 ${parsedWallDir} 侧外墙段数 (0..${ordered.length - 1})`,
              `有效 wall_index 为 0..${ordered.length - 1}，或省略 wall_index 自动选最长外墙段。`
            );
            return;
          }
          matchedSeg = ordered[rawOp.wall_index];
        } else {
          matchedSeg = [...extSegs].sort((a, b) => {
            const fitA = a.length >= width - 0.02 ? 1 : 0;
            const fitB = b.length >= width - 0.02 ? 1 : 0;
            if (fitA !== fitB) return fitB - fitA;
            return b.length - a.length;
          })[0];
        }
        edgeIdx = matchedSeg.edgeA;

        if (hasExplicitOffset) {
          const offset = snap5cm(rawOffsetScaled);
          if (offset >= -0.02 && offset + width <= matchedSeg.length + 0.025) {
            localOffset = Math.max(0, offset);
          } else if (autoFix) {
            localOffset = offset;
          } else {
            matchedSeg = null;
          }
        } else {
          localOffset = computeAlignedSegmentOffset(
            matchedSeg,
            width,
            rawOp.align || 'center',
            extraOffsetScaled,
            false
          );
        }
      } else {
        emit(
          'E_SCHEMA',
          'error',
          `${oPath}.wall`,
          `窗户 "${id}" 需要指定墙面方位 wall ("N"|"S"|"E"|"W") 或边索引 edge`,
          '例: {"type":"window","room":"living","wall":"S","width":1.6}'
        );
        return;
      }

      if (autoFix && matchedSeg && matchedSeg.length >= 0.25) {
        const maxAllowedW = Number((matchedSeg.length - 0.1).toFixed(3));
        if (width > maxAllowedW && maxAllowedW > 0.12) {
          const prevW = width;
          width = maxAllowedW;
          rawOp.width = Number((width / calibScale).toFixed(3));
          autoFixes.push({
            code: 'FIX_OPENING_WIDTH',
            path: `${oPath}.width`,
            message: `窗户 "${id}" 宽度 ${prevW}m 超出外墙段 (${matchedSeg.length.toFixed(2)}m)，已自动收窄为 ${width}m`
          });
        }
        const minOff = Number(Math.min(0.05, Math.max(0, (matchedSeg.length - width) * 0.5)).toFixed(3));
        const maxOff = Number(Math.max(minOff, matchedSeg.length - width - 0.05).toFixed(3));
        if (localOffset < 0.04 - 1e-6 || localOffset > maxOff + 1e-6) {
          const prevOff = localOffset;
          localOffset = Number(Math.min(maxOff, Math.max(minOff, localOffset)).toFixed(3));
          if (hasExplicitOffset) {
            rawOp.offset = Number(
              ((rawOp.edge !== undefined ? matchedSeg.edgeStartInA + localOffset : localOffset) / calibScale).toFixed(3)
            );
          }
          autoFixes.push({
            code: 'FIX_OPENING_OFFSET',
            path: `${oPath}.offset`,
            message: `窗户 "${id}" 偏移 ${Number(prevOff.toFixed(3))}m 越界或距墙角过近，已自动推回安全区间 ${localOffset}m`
          });
        }
      }

      const defaultSill = type === 'french_window' ? 0.05 : type === 'bay_window' ? Math.max(0.48, room.sill_height || 0.5) : 0.9;
      const sillRes = resolveOptionalNumber(
        rawOp.sill,
        defaultSill,
        `${oPath}.sill`,
        `窗户 "${id}" 窗台高 sill`,
        0,
        Math.max(0.2, wallHeight - 0.1)
      );
      if (!sillRes.valid) return;
      const sill = sillRes.value;

      const defaultHeight = type === 'french_window' ? Math.min(2.3, wallHeight - sill - 0.2) : 1.3;
      const winHeightRes = resolveOptionalNumber(
        rawOp.height,
        defaultHeight,
        `${oPath}.height`,
        `窗户 "${id}" 高度 height`,
        0.15,
        8.0
      );
      if (!winHeightRes.valid) return;
      let height = winHeightRes.value;
      if (autoFix && sill + height > wallHeight - 0.04) {
        const prevH = height;
        height = Number(Math.max(0.2, wallHeight - sill - 0.08).toFixed(3));
        rawOp.height = height;
        autoFixes.push({
          code: 'FIX_OPENING_HEIGHT',
          path: `${oPath}.height`,
          message: `窗户 "${id}" 顶高 (${(sill + prevH).toFixed(2)}m) 超出层高 ${wallHeight}m，已自动调整窗高为 ${height}m`
        });
      }

      const p0 = room.polygon[edgeIdx];
      const p1 = room.polygon[(edgeIdx + 1) % room.polygon.length];
      const fullEdgeLen = dist2D(p0, p1);
      const displayOff = hasExplicitOffset ? snap5cm(rawOffsetScaled) : localOffset;

      if (!matchedSeg || localOffset < -0.01 || localOffset + width > matchedSeg.length + 0.025 || sill < 0 || sill + height > wallHeight + 0.02) {
        emit(
          'E_OPENING_OUT_OF_EDGE',
          'error',
          oPath,
          `窗户 "${id}" 范围 [${displayOff.toFixed(2)}m, ${(displayOff + width).toFixed(2)}m] (窗台 ${sill}m + 高 ${height}m) 超出外墙边可用范围 (边长 ${fullEdgeLen.toFixed(2)}m, 墙高 ${wallHeight}m)`,
          `可省略 offset 自动居中（例: {"type":"window","room":"${room.id}","wall":"${parsedWallDir || 'S'}","width":1.5}），或加 --auto-fix 自动钳制。`
        );
        return;
      }

      const clampedWidth = Math.min(width, matchedSeg.length - localOffset);
      recordAndCheckSegmentOverlap(matchedSeg, localOffset, localOffset + clampedWidth, id, oPath, openingsBySegment, emit);

      const wStart = [
        matchedSeg.p0[0] + matchedSeg.dir[0] * localOffset,
        matchedSeg.p0[1] + matchedSeg.dir[1] * localOffset
      ];
      const wEnd = [
        matchedSeg.p0[0] + matchedSeg.dir[0] * (localOffset + clampedWidth),
        matchedSeg.p0[1] + matchedSeg.dir[1] * (localOffset + clampedWidth)
      ];
      const wMid = [(wStart[0] + wEnd[0]) * 0.5, (wStart[1] + wEnd[1]) * 0.5];

      normalizedOpenings.push({
        id,
        type,
        segmentId: matchedSeg.id,
        room: room.id,
        edge: edgeIdx,
        offset: localOffset,
        edgeOffset: matchedSeg.edgeStartInA + localOffset,
        width: clampedWidth,
        sill,
        height: Math.min(height, wallHeight - sill - 0.04)
      });

      openingsResolved.push({
        id,
        type,
        room: room.id,
        edge: edgeIdx,
        span: [roundPt2D(wStart), roundPt2D(wEnd)],
        center: roundPt2D(wMid),
        width: Number(clampedWidth.toFixed(3)),
        facing: cardinalFromVec2D(matchedSeg.normal)
      });
    }
  });

  // 7. Reachability BFS check (W_UNREACHABLE)
  if (normalizedRooms.length > 1 && hasAnyDoorway) {
    let startRoomId = [...entryRooms][0];
    if (!startRoomId) {
      const living = normalizedRooms.find((r) => r.type === 'living');
      startRoomId = living
        ? living.id
        : [...normalizedRooms].sort((a, b) => b.area - a.area)[0].id;
    }
    const visited = new Set([startRoomId]);
    const queue = [startRoomId];
    while (queue.length) {
      const cur = queue.shift();
      for (const next of adjacency.get(cur) || []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    for (const r of normalizedRooms) {
      if (!visited.has(r.id)) {
        emit(
          'W_UNREACHABLE',
          'warn',
          `$.rooms[${r.sourceIndex}]`,
          `房间 "${r.name}" (${r.id}) 未通过任何门或垭口与主空间连通`,
          `请在 openings[] 中补充连接 "${r.id}" 与相邻房间的 door / sliding / open。`
        );
      }
    }
  }

  // 8. Furniture validation + auto-against inner-wall flush snapping + interior center placement + `--auto-fix` pushback
  const normalizedFurniture = [];
  const rawFurniture = Array.isArray(doc.furniture) ? doc.furniture : [];

  rawFurniture.forEach((rawF, idx) => {
    const fPath = `$.furniture[${idx}]`;
    if (!rawF || typeof rawF !== 'object' || Array.isArray(rawF)) {
      emit('E_SCHEMA', 'error', fPath, '家具项必须是对象', '例: {"preset":"wardrobe_full","room":"master","against":"E"}');
      return;
    }
    const id = typeof rawF.id === 'string' && rawF.id.trim() ? rawF.id.trim() : `furn_${idx}`;
    if (rawF.id) checkUniqueId(id, 'furniture', `${fPath}.id`);

    const preset = rawF.preset;
    if (typeof preset !== 'string' || !Object.hasOwn(FURNITURE_DEFAULTS, preset)) {
      const samplePresets = Object.keys(FURNITURE_DEFAULTS).slice(0, 12).join(', ');
      emit(
        'E_UNKNOWN_FURNITURE_PRESET',
        'error',
        `${fPath}.preset`,
        `未知的家具预设 "${String(preset)}"`,
        `合法预设共 ${Object.keys(FURNITURE_DEFAULTS).length} 款，例如: ${samplePresets} 等。`
      );
      return;
    }
    const def = FURNITURE_DEFAULTS[preset];

    const room = typeof rawF.room === 'string' ? roomById.get(rawF.room) : null;
    if (!room) {
      emit('E_SCHEMA', 'error', `${fPath}.room`, `家具 "${id}" 引用的房间 "${String(rawF.room)}" 不存在`, '请检查 room 字段是否与 rooms[].id 一致。');
      return;
    }

    if (rawF.against !== undefined && rawF.against !== null) {
      if (typeof rawF.against !== 'string' || !Object.hasOwn(AGAINST_ROT_MAP, rawF.against)) {
        emit(
          'E_SCHEMA',
          'error',
          `${fPath}.against`,
          `家具 "${id}" 的背靠墙向 against (${JSON.stringify(rawF.against)}) 非法`,
          'against（背靠哪面墙）仅允许 "N" | "S" | "E" | "W"。'
        );
        return;
      }
    }

    if (rawF.facing !== undefined && rawF.facing !== null) {
      if (typeof rawF.facing !== 'string' || !Object.hasOwn(FACING_ROT_MAP, rawF.facing)) {
        emit(
          'E_SCHEMA',
          'error',
          `${fPath}.facing`,
          `家具 "${id}" 的正面朝向 facing (${JSON.stringify(rawF.facing)}) 非法`,
          'facing（正面朝哪边）仅允许 "N" | "S" | "E" | "W"。'
        );
        return;
      }
    }

    if (
      rawF.against !== undefined &&
      rawF.against !== null &&
      rawF.facing !== undefined &&
      rawF.facing !== null &&
      AGAINST_ROT_MAP[rawF.against] !== FACING_ROT_MAP[rawF.facing]
    ) {
      emit(
        'E_SCHEMA',
        'error',
        `${fPath}.facing`,
        `家具 "${id}" 同时声明的 against="${rawF.against}" 与 facing="${rawF.facing}" 方向冲突`,
        '背靠北墙 (against="N") 对应面朝南 (facing="S")，两者二选一填写即可。'
      );
      return;
    }

    if (rawF.align !== undefined && rawF.align !== null) {
      if (typeof rawF.align !== 'string' || !VALID_ALIGNS.has(rawF.align)) {
        emit(
          'E_SCHEMA',
          'error',
          `${fPath}.align`,
          `家具 "${id}" 的贴墙对齐方式 align (${JSON.stringify(rawF.align)}) 非法`,
          'align 支持 "center" | "left" | "right"。'
        );
        return;
      }
    }

    let furnOffsetM = 0;
    if (rawF.offset_m !== undefined && rawF.offset_m !== null) {
      if (typeof rawF.offset_m !== 'number' || !Number.isFinite(rawF.offset_m)) {
        emit(
          'E_INVALID_DIMENSION',
          'error',
          `${fPath}.offset_m`,
          `家具 "${id}" 的 offset_m (${JSON.stringify(rawF.offset_m)}) 必须是有限数字`,
          '例: "offset_m": 0.3'
        );
        return;
      }
      furnOffsetM = rawF.offset_m * calibScale;
    }

    if (rawF.mirror !== undefined && rawF.mirror !== null && typeof rawF.mirror !== 'boolean') {
      emit('E_SCHEMA', 'error', `${fPath}.mirror`, `家具 "${id}" 的 mirror 字段必须是布尔值 true 或 false`, '');
      return;
    }

    if (rawF.rot_deg !== undefined && rawF.rot_deg !== null) {
      if (typeof rawF.rot_deg !== 'number' || !Number.isFinite(rawF.rot_deg)) {
        emit(
          'E_SCHEMA',
          'error',
          `${fPath}.rot_deg`,
          `家具 "${id}" 的旋转角 rot_deg (${JSON.stringify(rawF.rot_deg)}) 必须是有限数字`,
          '例如 0（朝南）, 180（朝北）, -90（朝东）, 90（朝西）。'
        );
        return;
      }
    }

    const hasExplicitX = rawF.x !== undefined && rawF.x !== null;
    const hasExplicitY = rawF.y !== undefined && rawF.y !== null;
    if (hasExplicitX && (typeof rawF.x !== 'number' || !Number.isFinite(rawF.x))) {
      emit('E_SCHEMA', 'error', `${fPath}.x`, `家具 "${id}" 的 x 坐标 (${JSON.stringify(rawF.x)}) 必须是有限数字`, '可直接省略 x, y 改用 "against": "N"|"S"|"E"|"W" 自动贴墙。');
      return;
    }
    if (hasExplicitY && (typeof rawF.y !== 'number' || !Number.isFinite(rawF.y))) {
      emit('E_SCHEMA', 'error', `${fPath}.y`, `家具 "${id}" 的 y 坐标 (${JSON.stringify(rawF.y)}) 必须是有限数字`, '可直接省略 x, y 改用 "against": "N"|"S"|"E"|"W" 自动贴墙。');
      return;
    }
    if (hasExplicitX !== hasExplicitY) {
      emit('E_SCHEMA', 'error', fPath, `家具 "${id}" 不能只填单个 x 或 y 坐标`, '请同时省略 x, y（配合 against 自动贴墙或居中），或同时填写数字 x, y。');
      return;
    }

    const widthRes = resolveOptionalNumber(
      rawF.width,
      def.width,
      `${fPath}.width`,
      `家具 "${id}" 宽度 width`,
      0.02,
      15,
      { exclusiveMin: true }
    );
    const depthRes = resolveOptionalNumber(
      rawF.depth,
      def.depth,
      `${fPath}.depth`,
      `家具 "${id}" 深度 depth`,
      0.02,
      15,
      { exclusiveMin: true }
    );
    const heightRes = resolveOptionalNumber(
      rawF.height,
      def.height,
      `${fPath}.height`,
      `家具 "${id}" 高度 height`,
      0.02,
      15,
      { exclusiveMin: true }
    );

    const defaultElev = Number.isFinite(def.defaultElevation) ? def.defaultElevation : (room.sill_height || 0);
    let elevRes = { valid: true, value: defaultElev };
    if (rawF.elevation_m !== undefined && rawF.elevation_m !== null) {
      elevRes = resolveOptionalNumber(
        rawF.elevation_m,
        defaultElev,
        `${fPath}.elevation_m`,
        `家具 "${id}" 离地高度 elevation_m`,
        0,
        8.0
      );
    } else if (rawF.elevation !== undefined && rawF.elevation !== null) {
      elevRes = resolveOptionalNumber(
        rawF.elevation,
        defaultElev,
        `${fPath}.elevation`,
        `家具 "${id}" 离地高度 elevation`,
        0,
        8.0
      );
    }

    if (!widthRes.valid || !depthRes.valid || !heightRes.valid || !elevRes.valid) {
      return;
    }

    const rotDeg =
      rawF.rot_deg !== undefined && rawF.rot_deg !== null
        ? rawF.rot_deg
        : rawF.facing !== undefined && rawF.facing !== null
          ? FACING_ROT_MAP[rawF.facing]
          : rawF.against !== undefined && rawF.against !== null
            ? AGAINST_ROT_MAP[rawF.against]
            : 0;
    let width = widthRes.value;
    let depth = depthRes.value;
    const height = heightRes.value;
    const elevation = elevRes.value;
    const mirror = Boolean(rawF.mirror);
    const isGround = def.ground && elevation <= (room.sill_height || 0) + 0.05;

    let x;
    let y;
    if (hasExplicitX && hasExplicitY) {
      x = snap5cm(rawF.x * calibScale);
      y = snap5cm(rawF.y * calibScale);
    } else {
      const effectiveAgainst =
        rawF.against ||
        (rawF.facing ? OPPOSITE_CARDINAL[rawF.facing] : null);

      if (effectiveAgainst) {
        const placedInRoom = normalizedFurniture.filter((f) => f.room === room.id && f.ground && isGround);
        const autoPos = resolveAutoAgainstPlacement({
          room,
          againstDir: effectiveAgainst,
          rotDeg,
          width,
          depth,
          height,
          elevation,
          preset,
          align: rawF.align || 'center',
          offsetM: furnOffsetM,
          wallSegments,
          normalizedOpenings,
          placedRoomFurniture: placedInRoom,
          extThick,
          intThick
        });
        x = autoPos.x;
        y = autoPos.y;
      } else {
        // No x,y and no against -> guaranteed interior visual center (nudged clear of existing sofas/cabinets!)
        const placedInRoom = normalizedFurniture.filter((f) => f.room === room.id && f.ground);
        const freeCenter = resolveCollisionFreeInteriorFurniture({
          room,
          width,
          depth,
          rotDeg,
          isGround,
          placedRoomFurniture: placedInRoom,
          extThick
        });
        x = freeCenter.x;
        y = freeCenter.y;
      }
    }

    if (autoFix) {
      const fixRes = autoFixFurnitureWallBounds({
        x,
        y,
        width,
        depth,
        rotDeg,
        preset,
        room,
        wallSegments,
        extThick
      });
      if (fixRes.changed) {
        const prevPos = [x, y];
        x = fixRes.x;
        y = fixRes.y;
        width = fixRes.width;
        depth = fixRes.depth;
        if (hasExplicitX && hasExplicitY) {
          rawF.x = Number((x / calibScale).toFixed(3));
          rawF.y = Number((y / calibScale).toFixed(3));
        }
        if (fixRes.width !== widthRes.value) rawF.width = fixRes.width;
        if (fixRes.depth !== depthRes.value) rawF.depth = fixRes.depth;
        autoFixes.push({
          code: 'FIX_FURNITURE_BOUNDS',
          path: fPath,
          message: `家具 "${preset}" (${id}) 从 [${prevPos[0]}, ${prevPos[1]}] 自动调整至 [${x}, ${y}]（${fixRes.note}）`
        });
      }
    }

    const rad = (rotDeg * Math.PI) / 180;
    const facingVec = [-Math.sin(rad), Math.cos(rad)];

    const obb = furnitureOBB2D(x, y, width, depth, rotDeg);
    const centerInside = pointInPolygon([x, y], room.polygon, 0.08);
    const cornersInside = obb.every((pt) => pointInPolygon(pt, room.polygon, 0.14));

    if (!centerInside || !cornersInside) {
      emit(
        'W_FURNITURE_OUTSIDE',
        'warn',
        fPath,
        `家具 "${preset}" (${id}) 中心或边缘超出房间 "${room.name}" (${room.id}) 多边形边界`,
        `推荐省略 x, y 改用 "against": "N"|"S"|"E"|"W" 自动贴内壁，或加 --auto-fix 自动推回室内。`
      );
    }

    normalizedFurniture.push({
      id,
      preset,
      room: room.id,
      x,
      y,
      elevation,
      rot_deg: rotDeg,
      mirror,
      facing: cardinalFromVec2D(facingVec),
      width,
      depth,
      height,
      ground: isGround,
      obb,
      sourceIndex: idx
    });
  });

  for (let i = 0; i < normalizedFurniture.length; i++) {
    const fA = normalizedFurniture[i];
    if (!fA.ground) continue;
    for (let j = i + 1; j < normalizedFurniture.length; j++) {
      const fB = normalizedFurniture[j];
      if (!fB.ground || fA.room !== fB.room) continue;
      // Allow dining chairs tucked slightly under dining tables or desks (< 0.09 m² overlap)
      const isChairUnderTable =
        (fA.preset === 'chair' && (fB.preset.startsWith('dining_table') || fB.preset === 'desk')) ||
        (fB.preset === 'chair' && (fA.preset.startsWith('dining_table') || fA.preset === 'desk'));
      const overlap = polygonsIntersectionArea(fA.obb, fB.obb);
      const threshold = isChairUnderTable ? 0.14 : 0.035;
      if (overlap > threshold) {
        emit(
          'W_FURNITURE_COLLISION',
          'warn',
          `$.furniture[${fB.sourceIndex}]`,
          `家具 "${fA.preset}" (${fA.id}) 与 "${fB.preset}" (${fB.id}) 在房间 "${fA.room}" 内发生碰撞重叠 (${overlap.toFixed(2)} m²)`,
          '可调整 align ("left" | "center" | "right") / offset_m 或其中一件家具的位置。'
        );
      }
    }
  }

  // 9. Lights & Curtains normalization (supporting omitted `position`, 2D `[x, y]` auto-elevation, & `--auto-fix` clamping)
  const normalizedLights = [];
  const rawLights = Array.isArray(doc.lights) ? doc.lights : [];
  rawLights.forEach((rawL, idx) => {
    const lPath = `$.lights[${idx}]`;
    if (!rawL || typeof rawL !== 'object' || Array.isArray(rawL)) {
      emit('E_SCHEMA', 'error', lPath, '灯具项必须是对象', '例: {"room":"living","kind":"ceiling","name":"客厅主灯"}');
      return;
    }
    const kind = VALID_LIGHT_KINDS.has(rawL.kind) ? rawL.kind : 'ceiling';
    const rawIdCandidate =
      typeof rawL.id === 'string' && rawL.id.trim()
        ? rawL.id.trim()
        : `light_${typeof rawL.room === 'string' && rawL.room.trim() ? rawL.room.trim() : 'room'}_${kind}_${idx}`;
    let id = rawIdCandidate;
    if (!rawL.id && seenIds.has(id)) {
      let seq = 2;
      while (seenIds.has(`${id}_${seq}`)) seq++;
      id = `${id}_${seq}`;
    }
    checkUniqueId(id, 'light', `${lPath}.id`);

    const room = typeof rawL.room === 'string' ? roomById.get(rawL.room) : null;
    if (!room) {
      emit('E_SCHEMA', 'error', `${lPath}.room`, `灯具 "${id}" 引用的房间 "${String(rawL.room)}" 不存在`, '请确认 room 字段与 rooms[].id 一致。');
      return;
    }

    const defaultLightY =
      kind === 'lamp'
        ? Number(Math.min(1.45, Math.max(0.5, wallHeight - 0.1)).toFixed(3))
        : Number((wallHeight - 0.1).toFixed(3));

    let px;
    let py;
    let pz;

    if (rawL.position === undefined || rawL.position === null) {
      // Shorthand: ceiling/spot/strip auto-centers at guaranteed interior point; floor lamp picks open floor beside bed/sofa!
      if (kind === 'lamp') {
        const roomGroundFurn = normalizedFurniture.filter((f) => f.room === room.id && f.ground);
        const [lx, lz] = resolveAutoFloorLampPosition(room, roomGroundFurn, extThick);
        px = lx;
        py = defaultLightY;
        pz = lz;
      } else {
        const [ix, iz] = polygonInteriorPoint(room.polygon);
        px = Number(ix.toFixed(3));
        py = defaultLightY;
        pz = Number(iz.toFixed(3));
      }
    } else if (
      Array.isArray(rawL.position) &&
      rawL.position.length === 2 &&
      rawL.position.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      // 2D -> 3D auto-guard: weak models often write [x, y_plan] instead of [x, height, z_plan]
      px = snap5cm(rawL.position[0] * calibScale);
      py = defaultLightY;
      pz = snap5cm(rawL.position[1] * calibScale);
      if (autoFix) {
        rawL.position = [Number((px / calibScale).toFixed(3)), py, Number((pz / calibScale).toFixed(3))];
        autoFixes.push({
          code: 'FIX_LIGHT_2D_TO_3D',
          path: `${lPath}.position`,
          message: `灯具 "${id}" 二维坐标已自动补全安装高度为 [${px}, ${py}, ${pz}]`
        });
      }
    } else if (
      Array.isArray(rawL.position) &&
      rawL.position.length === 3 &&
      rawL.position.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      px = snap5cm(rawL.position[0] * calibScale);
      py = rawL.position[1];
      pz = snap5cm(rawL.position[2] * calibScale);
    } else {
      emit(
        'E_SCHEMA',
        'error',
        `${lPath}.position`,
        `灯具 "${id}" position 必须为 [x, y_height, z] 数组（或直接省略 position 自动居中）`,
        `例: 直接省略 position，或填 [2.1, ${defaultLightY}, 1.8]`
      );
      return;
    }

    if (autoFix) {
      if (py > wallHeight || py <= 0.05) {
        const prevY = py;
        py = Number((wallHeight - 0.1).toFixed(3));
        if (Array.isArray(rawL.position)) {
          rawL.position = [Number((px / calibScale).toFixed(3)), py, Number((pz / calibScale).toFixed(3))];
        }
        autoFixes.push({
          code: 'FIX_LIGHT_HEIGHT',
          path: `${lPath}.position`,
          message: `灯具 "${id}" 安装高度 ${prevY}m 越界 (层高 ${wallHeight}m)，已自动钳制为 ${py}m`
        });
      }

      if (!pointInPolygon([px, pz], room.polygon, -0.01)) {
        let bestEdge = null;
        let bestDist = Infinity;
        for (let i = 0; i < room.polygon.length; i++) {
          const a = room.polygon[i];
          const b = room.polygon[(i + 1) % room.polygon.length];
          const proj = pointToSegment([px, pz], a, b);
          if (proj.dist < bestDist) {
            bestDist = proj.dist;
            bestEdge = { a, b, closest: proj.closest };
          }
        }
        if (bestEdge && bestDist <= 0.455) {
          const prevPt = [px, pz];
          const outN = edgeOutwardNormal(bestEdge.a, bestEdge.b);
          const inN = [-outN[0], -outN[1]];
          let candPt = [
            Number((bestEdge.closest[0] + inN[0] * 0.18).toFixed(3)),
            Number((bestEdge.closest[1] + inN[1] * 0.18).toFixed(3))
          ];
          if (!pointInPolygon(candPt, room.polygon, -0.02)) {
            const [ix, iz] = polygonInteriorPoint(room.polygon);
            candPt = [Number(ix.toFixed(3)), Number(iz.toFixed(3))];
          }
          px = candPt[0];
          pz = candPt[1];
          if (Array.isArray(rawL.position)) {
            rawL.position = [Number((px / calibScale).toFixed(3)), py, Number((pz / calibScale).toFixed(3))];
          }
          autoFixes.push({
            code: 'FIX_LIGHT_PLANAR_DRIFT',
            path: `${lPath}.position`,
            message: `灯具 "${id}" 平面位置 [${prevPt[0]}, ${prevPt[1]}] 偏出房间 "${room.id}" ${bestDist.toFixed(2)}m，已自动拉回室内 [${px}, ${pz}]`
          });
        }
      }
    }

    if (py < 0 || py > 10) {
      emit('E_INVALID_DIMENSION', 'error', `${lPath}.position`, `灯具 "${id}" 安装高度 (${py}m) 超出 [0, 10] 米合理范围`, `推荐省略 position 自动居中并取默认顶高 ${defaultLightY}m。`);
      return;
    }

    let target = [px, 0, pz];
    if (rawL.target !== undefined && rawL.target !== null) {
      if (
        Array.isArray(rawL.target) &&
        rawL.target.length === 2 &&
        rawL.target.every((v) => typeof v === 'number' && Number.isFinite(v))
      ) {
        target = [snap5cm(rawL.target[0] * calibScale), 0, snap5cm(rawL.target[1] * calibScale)];
      } else if (
        Array.isArray(rawL.target) &&
        rawL.target.length === 3 &&
        rawL.target.every((v) => typeof v === 'number' && Number.isFinite(v))
      ) {
        target = [snap5cm(rawL.target[0] * calibScale), rawL.target[1], snap5cm(rawL.target[2] * calibScale)];
      } else {
        emit('E_SCHEMA', 'error', `${lPath}.target`, `灯具 "${id}" target 必须为 [x, y, z] 有限数字数组`, '');
        return;
      }
    }

    let span = null;
    if (rawL.span !== undefined && rawL.span !== null) {
      if (
        !Array.isArray(rawL.span) ||
        rawL.span.length !== 4 ||
        !rawL.span.every((v) => typeof v === 'number' && Number.isFinite(v))
      ) {
        emit('E_SCHEMA', 'error', `${lPath}.span`, `灯具 "${id}" span 必须为 [x0, z0, x1, z1] 有限数字数组`, '');
        return;
      }
      span = [
        snap5cm(rawL.span[0] * calibScale),
        snap5cm(rawL.span[1] * calibScale),
        snap5cm(rawL.span[2] * calibScale),
        snap5cm(rawL.span[3] * calibScale)
      ];
    } else if (kind === 'strip') {
      // Shorthand strip light without explicit span: build a safe hollow perimeter cove around [px, pz]
      const maxR = Math.max(0.2, minBoundaryDist([px, pz], room.polygon) - 0.18);
      const halfSpan = Number(Math.min(1.4, Math.max(0.25, maxR)).toFixed(3));
      span = [
        Number((px - halfSpan).toFixed(3)),
        Number((pz - halfSpan).toFixed(3)),
        Number((px + halfSpan).toFixed(3)),
        Number((pz + halfSpan).toFixed(3))
      ];
    }

    const kelvinRes = resolveOptionalNumber(rawL.kelvin, 3000, `${lPath}.kelvin`, `灯具 "${id}" 色温 kelvin`, 1000, 12000);
    const intensityRes = resolveOptionalNumber(rawL.intensity, 1.0, `${lPath}.intensity`, `灯具 "${id}" 亮度 intensity`, 0, 50, { exclusiveMin: true });
    const rangeRes = resolveOptionalNumber(rawL.range, 4.5, `${lPath}.range`, `灯具 "${id}" 照射半径 range`, 0.1, 30, { exclusiveMin: true });
    const angleRes = resolveOptionalNumber(rawL.angle, 0.75, `${lPath}.angle`, `灯具 "${id}" 光束半角 angle`, 0.05, 1.65);
    const bounceRes = resolveOptionalNumber(rawL.bounce, 0.85, `${lPath}.bounce`, `灯具 "${id}" 漫反射系数 bounce`, 0, 3.0);
    if (!kelvinRes.valid || !intensityRes.valid || !rangeRes.valid || !angleRes.valid || !bounceRes.valid) {
      return;
    }

    const defaultName = `${room.name}${LIGHT_KIND_CN[kind] || '主灯'}`;
    const resolvedName =
      typeof rawL.name === 'string' && rawL.name.trim() ? rawL.name.trim() : defaultName;

    normalizedLights.push({
      id,
      name: resolvedName,
      room: room.id,
      kind,
      position: [px, py, pz],
      target,
      span,
      kelvin: kelvinRes.value,
      intensity: intensityRes.value,
      range: rangeRes.value,
      angle: angleRes.value,
      bounce: bounceRes.value
    });
  });

  const normalizedCurtains = [];
  const rawCurtains = Array.isArray(doc.curtains) ? doc.curtains : [];
  rawCurtains.forEach((rawC, idx) => {
    const cPath = `$.curtains[${idx}]`;
    if (!rawC || typeof rawC !== 'object' || Array.isArray(rawC)) {
      emit('E_SCHEMA', 'error', cPath, '窗帘项必须是对象', '');
      return;
    }
    const id = typeof rawC.id === 'string' && rawC.id.trim() ? rawC.id.trim() : `curtain_${idx}`;
    checkUniqueId(id, 'curtain', `${cPath}.id`);
    if (typeof rawC.room !== 'string' || !roomById.has(rawC.room)) {
      emit('E_SCHEMA', 'error', `${cPath}.room`, `窗帘 "${id}" 引用的房间 "${String(rawC.room)}" 不存在`, '');
      return;
    }
    if (
      !Array.isArray(rawC.start) ||
      rawC.start.length < 2 ||
      typeof rawC.start[0] !== 'number' ||
      typeof rawC.start[1] !== 'number' ||
      !Number.isFinite(rawC.start[0]) ||
      !Number.isFinite(rawC.start[1]) ||
      !Array.isArray(rawC.end) ||
      rawC.end.length < 2 ||
      typeof rawC.end[0] !== 'number' ||
      typeof rawC.end[1] !== 'number' ||
      !Number.isFinite(rawC.end[0]) ||
      !Number.isFinite(rawC.end[1])
    ) {
      emit('E_SCHEMA', 'error', cPath, `窗帘 "${id}" 需要声明有效的有限数字坐标 start: [x, z] 与 end: [x, z]`, '');
      return;
    }

    const startPt = snapPoint5cm([rawC.start[0] * calibScale, rawC.start[1] * calibScale]);
    const endPt = snapPoint5cm([rawC.end[0] * calibScale, rawC.end[1] * calibScale]);
    if (dist2D(startPt, endPt) < 0.1) {
      emit('E_INVALID_DIMENSION', 'error', cPath, `窗帘 "${id}" 轨道长度不足 0.1m`, '请检查 start 与 end 坐标。');
      return;
    }

    const bottomRes = resolveOptionalNumber(rawC.bottom, 0.04, `${cPath}.bottom`, `窗帘 "${id}" 底高 bottom`, 0, 7.5);
    const topRes = resolveOptionalNumber(rawC.top, 2.55, `${cPath}.top`, `窗帘 "${id}" 顶高 top`, 0, 8.5, { exclusiveMin: true });
    const openFracRes = resolveOptionalNumber(rawC.open_fraction, 0.55, `${cPath}.open_fraction`, `窗帘 "${id}" 开合度 open_fraction`, 0, 1);
    if (!bottomRes.valid || !topRes.valid || !openFracRes.valid) {
      return;
    }
    if (topRes.value <= bottomRes.value) {
      emit(
        'E_INVALID_DIMENSION',
        'error',
        `${cPath}.top`,
        `窗帘 "${id}" 的顶高 top (${topRes.value}m) 必须大于底高 bottom (${bottomRes.value}m)`,
        '请确保 top > bottom >= 0。'
      );
      return;
    }

    normalizedCurtains.push({
      id,
      name: String(rawC.name || id),
      room: rawC.room,
      window_id: rawC.window_id || null,
      start: startPt,
      end: endPt,
      bottom: bottomRes.value,
      top: topRes.value,
      mode: rawC.mode === 'single' ? 'single' : 'double',
      color: typeof rawC.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(rawC.color) ? rawC.color : '#d7cfc2',
      open_fraction: openFracRes.value
    });
  });

  const totalArea = Number(normalizedRooms.reduce((acc, r) => acc + r.area, 0).toFixed(2));
  const hasError = diagnostics.some((d) => d.level === 'error');

  return {
    ok: !hasError,
    truncated,
    auto_fixes: autoFixes,
    fixedDoc: autoFix ? doc : null,
    summary: {
      room_count: normalizedRooms.length,
      total_area_m2: totalArea,
      bounds: {
        minX: Number(bounds.minX.toFixed(3)),
        minY: Number(bounds.minY.toFixed(3)),
        maxX: Number(bounds.maxX.toFixed(3)),
        maxY: Number(bounds.maxY.toFixed(3)),
        width: Number(bounds.width.toFixed(3)),
        depth: Number(bounds.height.toFixed(3))
      },
      openings_resolved: openingsResolved
    },
    diagnostics,
    normalized: hasError
      ? null
      : {
          schema_version: '1.0',
          meta: {
            title: String(doc.meta?.title || 'HA 3D Floorplan'),
            description: String(doc.meta?.description || '')
          },
          units: 'm',
          north_deg: northDeg,
          source: doc.source || null,
          wall: {
            height: wallHeight,
            cut_height: cutHeight,
            exterior_thickness: extThick,
            interior_thickness: intThick,
            color: wallColor,
            baseboard_height: baseboardHeight
          },
          bounds,
          rooms: normalizedRooms,
          wallSegments,
          openings: normalizedOpenings,
          furniture: normalizedFurniture,
          lights: normalizedLights,
          curtains: normalizedCurtains
        }
  };
}

function recordAndCheckSegmentOverlap(seg, start, end, id, pathStr, openingsBySegment, emit) {
  const list = openingsBySegment.get(seg.id) || [];
  for (const prev of list) {
    const overlap = Math.min(end, prev.end) - Math.max(start, prev.start);
    if (overlap > 0.01) {
      emit(
        'E_OPENING_OVERLAP',
        'error',
        pathStr,
        `洞口 "${id}" [${start.toFixed(2)}m, ${end.toFixed(2)}m] 与同一墙段上的 "${prev.id}" [${prev.start.toFixed(2)}m, ${prev.end.toFixed(2)}m] 重叠 ${overlap.toFixed(2)}m`,
        '请调整其中一个门窗的 align / offset 或 width 避免重叠。'
      );
      break;
    }
  }
  list.push({ start, end, id, path: pathStr });
  openingsBySegment.set(seg.id, list);
}

function runCli() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let autoFix = false;
  let fullErrors = false;
  let asJson = false;

  for (const a of args) {
    if (a === '--auto-fix') autoFix = true;
    else if (a === '--full-errors') fullErrors = true;
    else if (a === '--concise-errors') fullErrors = false;
    else if (a === '--json') asJson = true;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node validate-floorplan.mjs <floorplan.json> [--auto-fix] [--concise-errors | --full-errors] [--json]');
      process.exit(0);
    } else if (!a.startsWith('-') && !inputPath) {
      inputPath = a;
    }
  }

  if (!inputPath) {
    console.error('错误: 请提供户型 JSON 文件路径。\n用法: node validate-floorplan.mjs <floorplan.json> [--auto-fix]');
    process.exit(2);
  }
  const resolved = path.resolve(inputPath);
  if (!fs.existsSync(resolved)) {
    console.error(`错误: 找不到户型文件: ${resolved}`);
    process.exit(2);
  }

  const res = validateFloorplanFile(resolved, { autoFix });
  if (asJson) {
    console.log(JSON.stringify({ ok: res.ok, summary: res.summary, auto_fixes: res.auto_fixes, diagnostics: res.diagnostics }, null, 2));
    process.exit(res.ok ? 0 : 1);
  }
  if (!res.ok) {
    console.error(formatConciseErrors(res.diagnostics, { full: fullErrors, reportPath: null, autoFix }));
    process.exit(1);
  }
  console.log(
    `[validate] 通过 · ${res.summary.room_count} 个房间 (${res.summary.total_area_m2} m²)` +
      (res.auto_fixes.length ? ` · 自动修复 ${res.auto_fixes.length} 处小偏差` : '')
  );
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
