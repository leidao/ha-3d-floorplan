/**
 * Zero-dependency deterministic floorplan schema & topology validator.
 * Defends against DoS (file size > 2MB, nesting depth > 64, NUL bytes) and
 * emits structured report.json diagnostics with actionable fix hints.
 */
import fs from 'node:fs';
import {
  snap5cm,
  snapPoint5cm,
  dist2D,
  polygonArea2D,
  cleanPolygonVertices,
  ensureCCW,
  computeBounds2D,
  pointInPolygon,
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

function roundPt2D([x, y]) {
  return [Number(x.toFixed(3)), Number(y.toFixed(3))];
}

function cardinalFromVec2D([vx, vy]) {
  if (Math.abs(vx) >= Math.abs(vy)) {
    return vx >= 0 ? 'E' : 'W';
  }
  return vy >= 0 ? 'S' : 'N';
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
export function validateFloorplanFile(filePath) {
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
  return validateFloorplanInput(raw);
}

function buildEarlyFailure(code, pathStr, message, hint) {
  return {
    ok: false,
    truncated: false,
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

/**
 * Validate raw string/Buffer or parsed object (raw string/Buffer recommended for DoS guards).
 */
export function validateFloorplanInput(input) {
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

  // 2. Units check
  if (doc.units !== 'm') {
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
    emit('E_SCHEMA', 'error', '$.rooms', '至少需要定义 1 个房间 (rooms[])', '请在 rooms 数组中添加房间多边形。');
    return {
      ok: false,
      truncated,
      summary: { room_count: 0, total_area_m2: 0, bounds: null },
      diagnostics,
      normalized: null
    };
  }

  // 3. Optional calibration uniform scaling before 5cm snapping
  let calibScale = 1;
  if (doc.calibration && typeof doc.calibration === 'object') {
    const { room: calibRoomId, edge: calibEdge, length: targetLen } = doc.calibration;
    const targetRoom = doc.rooms.find((r) => r && r.id === calibRoomId);
    if (!targetRoom || !Array.isArray(targetRoom.polygon)) {
      emit('E_SCHEMA', 'error', '$.calibration.room', `校准引用的房间 "${calibRoomId}" 不存在`, '请检查 calibration.room 是否与 rooms[].id 一致。');
    } else if (!Number.isInteger(calibEdge) || calibEdge < 0 || calibEdge >= targetRoom.polygon.length) {
      emit('E_SCHEMA', 'error', '$.calibration.edge', `校准边索引 ${calibEdge} 超出房间顶点范围`, `有效边索引为 0..${targetRoom.polygon.length - 1}。`);
    } else if (!Number.isFinite(targetLen) || targetLen <= 0) {
      emit('E_SCHEMA', 'error', '$.calibration.length', `校准真实长度必须为正数米`, '例如 {"room":"living","edge":0,"length":4.2}。');
    } else {
      const p0 = targetRoom.polygon[calibEdge];
      const p1 = targetRoom.polygon[(calibEdge + 1) % targetRoom.polygon.length];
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
    emit('E_SCHEMA', 'error', '$.wall', 'wall 配置必须是对象', '请参考 schemas/floorplan.schema.json。');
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

  // 4. Parse & validate rooms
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
  const allPoints = [];
  let unitSuspectTriggered = false;

  doc.rooms.forEach((rawRoom, idx) => {
    const rPath = `$.rooms[${idx}]`;
    if (!rawRoom || typeof rawRoom !== 'object') {
      emit('E_SCHEMA', 'error', rPath, '房间项必须是对象', '请包含 id, name, type, polygon。');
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

    if (!Array.isArray(rawRoom.polygon) || rawRoom.polygon.length < 3) {
      emit('E_POLY_DEGENERATE', 'error', `${rPath}.polygon`, `房间 "${name}" 多边形顶点数不足 3 个`, '每个房间多边形至少需要 3 个不共线顶点 [[x,y], ...]。');
      return;
    }

    const scaledPts = [];
    let coordsValid = true;
    rawRoom.polygon.forEach((pt, pIdx) => {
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
        '请按顺时针或逆时针顺序依次排列边界顶点，避免沙漏状交叉（例如矩形应为 [0,0],[4,0],[4,3],[0,3] 而非对角交叉）。'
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

    allPoints.push(...poly);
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
          `相邻房间应共享同一墙中心线坐标，请调整 "${rB.id}" 的重叠边坐标使其与 "${rA.id}" 贴合而不交叉。`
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

  // 6. Wall graph & Openings validation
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
      emit('E_SCHEMA', 'error', oPath, '洞口定义必须是对象', '');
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

    let rawOffsetScaled = 0;
    if (rawOp.offset !== undefined && rawOp.offset !== null) {
      if (typeof rawOp.offset !== 'number' || !Number.isFinite(rawOp.offset)) {
        emit('E_INVALID_DIMENSION', 'error', `${oPath}.offset`, `洞口 "${id}" 的 offset (${JSON.stringify(rawOp.offset)}) 必须是有限数字`, 'offset >= 0。');
        return;
      }
      rawOffsetScaled = rawOp.offset * calibScale;
      if (rawOffsetScaled < 0) {
        emit('E_OPENING_OUT_OF_EDGE', 'error', `${oPath}.offset`, `洞口 "${id}" 的 offset (${rawOp.offset}) 不能为负数`, '请将 offset 设为 >= 0。');
        return;
      }
    }

    const isAutoFullOpen =
      type === 'open' &&
      (rawOp.width === undefined || rawOp.width === null || rawOp.width === 'full');

    let rawWidthScaled = 0.9;
    if (!isAutoFullOpen && rawOp.width !== undefined && rawOp.width !== null) {
      if (typeof rawOp.width !== 'number' || !Number.isFinite(rawOp.width)) {
        emit(
          'E_INVALID_DIMENSION',
          'error',
          `${oPath}.width`,
          `洞口 "${id}" 的 width (${JSON.stringify(rawOp.width)}) 必须是有限数字（仅 type="open" 垭口支持省略或填 "full"）`,
          'width 须在 (0.1, 15] 米之间。'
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

    const offset = snap5cm(rawOffsetScaled);

    if (isDoorLike) {
      hasAnyDoorway = true;
      if (!Array.isArray(rawOp.between) || rawOp.between.length !== 2) {
        emit('E_SCHEMA', 'error', `${oPath}.between`, `门 "${id}" 必须声明 between: [roomA, roomB] 或 [room, "outside"]`, '例如 ["living", "bedroom"]。');
        return;
      }
      const [aId, bId] = rawOp.between;
      const roomA = typeof aId === 'string' ? roomById.get(aId) : null;
      const isOutside = bId === 'outside';
      const roomB = !isOutside && typeof bId === 'string' ? roomById.get(bId) : null;

      if (!roomA || (!isOutside && !roomB)) {
        emit(
          'E_DOOR_NOT_SHARED',
          'error',
          `${oPath}.between`,
          `门 "${id}" 引用的房间不存在 (${JSON.stringify(rawOp.between)})`,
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
            (rawOp.edge === undefined || s.edgeA === rawOp.edge)
        );
      } else {
        candidateSegs = wallSegments.filter(
          (s) =>
            s.kind === 'interior' &&
            ((s.roomA === aId && s.roomB === bId && (rawOp.edge === undefined || s.edgeA === rawOp.edge)) ||
             (s.roomA === bId && s.roomB === aId && (rawOp.edge === undefined || s.edgeB === rawOp.edge)))
        );
      }

      if (candidateSegs.length === 0) {
        emit(
          'E_DOOR_NOT_SHARED',
          'error',
          `${oPath}.between`,
          isOutside
            ? `门 "${id}" 在房间 "${aId}" 上找不到可用的外墙段`
            : `门 "${id}" 声明连接的 "${aId}" 与 "${bId}" 之间没有共享墙段`,
          isOutside
            ? '请检查 edge 索引是否指向了与其他房间共享的内墙。'
            : '请先确保两个房间多边形的相邻边坐标完全贴合共线。'
        );
        return;
      }

      // Pick longest matching shared/exterior segment
      candidateSegs.sort((s1, s2) => s2.length - s1.length);
      const seg = candidateSegs[0];

      const width = isAutoFullOpen ? snap5cm(seg.length - offset) : snap5cm(rawWidthScaled);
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
      const height = doorHeightRes.value;

      if (offset < -0.01 || offset + width > seg.length + 0.025 || height > wallHeight + 0.02) {
        emit(
          'E_OPENING_OUT_OF_EDGE',
          'error',
          oPath,
          `门 "${id}" 范围 [${offset.toFixed(2)}m, ${(offset + width).toFixed(2)}m] (高 ${height}m) 超出共享墙段长度 ${seg.length.toFixed(2)}m (墙高 ${wallHeight}m)`,
          `请将 offset + width 控制在 0 ~ ${seg.length.toFixed(2)}m 之间。`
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

      // `in-*` (and default) ALWAYS swings into `between[0]` (aId); `out-*` ALWAYS swings into `between[1]` (bId)
      const swingsInto =
        rawOp.swing_into !== undefined && rawOp.swing_into !== null
          ? rawOp.swing_into
          : String(rawOp.swing || '').startsWith('out')
            ? bId
            : aId;
      // Recall `-seg.normal` points into `seg.roomA` and `+seg.normal` points into `seg.roomB`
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
      // Window-like opening
      const width = snap5cm(rawWidthScaled);
      if (width <= 0.1) {
        emit('E_INVALID_DIMENSION', 'error', `${oPath}.width`, `窗户 "${id}" 吸附网格后宽度 (${width}m) 无效`, 'width > 0.1m。');
        return;
      }

      const room = typeof rawOp.room === 'string' ? roomById.get(rawOp.room) : null;
      if (!room) {
        emit('E_SCHEMA', 'error', `${oPath}.room`, `窗户 "${id}" 引用的房间 "${String(rawOp.room)}" 不存在`, '请检查 room 字段。');
        return;
      }
      const edgeIdx = rawOp.edge;
      if (!Number.isInteger(edgeIdx) || edgeIdx < 0 || edgeIdx >= room.polygon.length) {
        emit(
          'E_OPENING_OUT_OF_EDGE',
          'error',
          `${oPath}.edge`,
          `窗户 "${id}" 的边索引 ${edgeIdx} 超出房间 "${room.id}" 边数 (0..${room.polygon.length - 1})`,
          `有效边索引为 0..${room.polygon.length - 1}。`
        );
        return;
      }

      const extSegs = wallSegments.filter(
        (s) => s.kind === 'exterior' && s.roomA === room.id && s.edgeA === edgeIdx
      );
      if (extSegs.length === 0) {
        emit(
          'E_OPENING_OUT_OF_EDGE',
          'error',
          `${oPath}.edge`,
          `窗户 "${id}" 所在的房间 "${room.id}" 边 #${edgeIdx} 不是外墙（已被相邻房间占满）`,
          '窗户只能开设在外墙边上；室内隔断请使用 type: "sliding" 或 "open"。'
        );
        return;
      }

      // Match segment containing [offset, offset + width] along the original room edge, or relative to sole extSeg
      const p0 = room.polygon[edgeIdx];
      const p1 = room.polygon[(edgeIdx + 1) % room.polygon.length];
      const fullEdgeLen = dist2D(p0, p1);

      let matchedSeg = null;
      let localOffset = offset;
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
      const height = winHeightRes.value;

      if (!matchedSeg || sill < 0 || sill + height > wallHeight + 0.02) {
        emit(
          'E_OPENING_OUT_OF_EDGE',
          'error',
          oPath,
          `窗户 "${id}" 范围 [${offset.toFixed(2)}m, ${(offset + width).toFixed(2)}m] (窗台 ${sill}m + 高 ${height}m) 超出外墙边可用范围 (边长 ${fullEdgeLen.toFixed(2)}m, 墙高 ${wallHeight}m)`,
          `请调整 offset / width 或 sill / height 使其完全位于外墙段内。`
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

  // 8. Furniture validation (W_FURNITURE_OUTSIDE, W_FURNITURE_COLLISION)
  const normalizedFurniture = [];
  const rawFurniture = Array.isArray(doc.furniture) ? doc.furniture : [];

  rawFurniture.forEach((rawF, idx) => {
    const fPath = `$.furniture[${idx}]`;
    if (!rawF || typeof rawF !== 'object' || Array.isArray(rawF)) {
      emit('E_SCHEMA', 'error', fPath, '家具项必须是对象', '');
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
      emit('E_SCHEMA', 'error', `${fPath}.room`, `家具 "${id}" 引用的房间 "${String(rawF.room)}" 不存在`, '请检查 room 字段。');
      return;
    }
    if (typeof rawF.x !== 'number' || !Number.isFinite(rawF.x) || typeof rawF.y !== 'number' || !Number.isFinite(rawF.y)) {
      emit('E_SCHEMA', 'error', fPath, `家具 "${id}" 缺少有效的有限数字 x, y 坐标`, '');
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

    const x = snap5cm(rawF.x * calibScale);
    const y = snap5cm(rawF.y * calibScale);
    const rotDeg =
      rawF.rot_deg !== undefined && rawF.rot_deg !== null
        ? rawF.rot_deg
        : rawF.facing !== undefined && rawF.facing !== null
          ? FACING_ROT_MAP[rawF.facing]
          : rawF.against !== undefined && rawF.against !== null
            ? AGAINST_ROT_MAP[rawF.against]
            : 0;
    const width = widthRes.value;
    const depth = depthRes.value;
    const height = heightRes.value;
    const elevation = elevRes.value;
    const mirror = Boolean(rawF.mirror);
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
        `请微调 (x=${x}, y=${y})、尺寸或旋转角 rot_deg (${rotDeg}°)，使其完全落入房间内部。`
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
      ground: def.ground && elevation <= (room.sill_height || 0) + 0.05,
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
          '请调整其中一件家具的 (x, y) 位置或尺寸。'
        );
      }
    }
  }

  // 9. Lights & Curtains normalization
  const normalizedLights = [];
  const rawLights = Array.isArray(doc.lights) ? doc.lights : [];
  rawLights.forEach((rawL, idx) => {
    const lPath = `$.lights[${idx}]`;
    if (!rawL || typeof rawL !== 'object' || Array.isArray(rawL)) {
      emit('E_SCHEMA', 'error', lPath, '灯具项必须是对象', '');
      return;
    }
    const id = typeof rawL.id === 'string' && rawL.id.trim() ? rawL.id.trim() : `light_${idx}`;
    checkUniqueId(id, 'light', `${lPath}.id`);
    if (typeof rawL.room !== 'string' || !roomById.has(rawL.room)) {
      emit('E_SCHEMA', 'error', `${lPath}.room`, `灯具 "${id}" 引用的房间 "${String(rawL.room)}" 不存在`, '');
      return;
    }
    if (
      !Array.isArray(rawL.position) ||
      rawL.position.length !== 3 ||
      !rawL.position.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      emit('E_SCHEMA', 'error', `${lPath}.position`, `灯具 "${id}" position 必须为 [x, y_height, z] 有限数字数组`, '');
      return;
    }
    const px = snap5cm(rawL.position[0] * calibScale);
    const py = rawL.position[1];
    const pz = snap5cm(rawL.position[2] * calibScale);
    if (py < 0 || py > 10) {
      emit('E_INVALID_DIMENSION', 'error', `${lPath}.position`, `灯具 "${id}" 安装高度 (${py}m) 超出 [0, 10] 米合理范围`, '');
      return;
    }

    let target = [px, 0, pz];
    if (rawL.target !== undefined && rawL.target !== null) {
      if (
        !Array.isArray(rawL.target) ||
        rawL.target.length !== 3 ||
        !rawL.target.every((v) => typeof v === 'number' && Number.isFinite(v))
      ) {
        emit('E_SCHEMA', 'error', `${lPath}.target`, `灯具 "${id}" target 必须为 [x, y, z] 有限数字数组`, '');
        return;
      }
      target = [snap5cm(rawL.target[0] * calibScale), rawL.target[1], snap5cm(rawL.target[2] * calibScale)];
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
    }

    const kelvinRes = resolveOptionalNumber(rawL.kelvin, 3000, `${lPath}.kelvin`, `灯具 "${id}" 色温 kelvin`, 1000, 12000);
    const intensityRes = resolveOptionalNumber(rawL.intensity, 1.0, `${lPath}.intensity`, `灯具 "${id}" 亮度 intensity`, 0, 50, { exclusiveMin: true });
    const rangeRes = resolveOptionalNumber(rawL.range, 4.5, `${lPath}.range`, `灯具 "${id}" 照射半径 range`, 0.1, 30, { exclusiveMin: true });
    const angleRes = resolveOptionalNumber(rawL.angle, 0.75, `${lPath}.angle`, `灯具 "${id}" 光束半角 angle`, 0.05, 1.65);
    const bounceRes = resolveOptionalNumber(rawL.bounce, 0.85, `${lPath}.bounce`, `灯具 "${id}" 漫反射系数 bounce`, 0, 3.0);
    if (!kelvinRes.valid || !intensityRes.valid || !rangeRes.valid || !angleRes.valid || !bounceRes.valid) {
      return;
    }

    normalizedLights.push({
      id,
      name: String(rawL.name || id),
      room: rawL.room,
      kind: ['ceiling', 'spot', 'strip', 'lamp'].includes(rawL.kind) ? rawL.kind : 'ceiling',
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
        '请调整其中一个门窗的 offset 或 width 避免重叠。'
      );
      break;
    }
  }
  list.push({ start, end, id, path: pathStr });
  openingsBySegment.set(seg.id, list);
}
