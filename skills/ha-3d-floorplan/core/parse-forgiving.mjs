/**
 * 面向豆包 / DeepSeek 网页版粘贴的五阶段确定性容错解析器与 15 行极简双向序列化内核。
 * 零 eval / new Function、零外部依赖，浏览器与服务端字节级一致。
 *
 * 坐标系铁律：
 *   - +X 向东 (E)，-X 向西 (W)
 *   - -Y 向北 (N)，+Y 向南 (S)
 *   - 东侧 => x = ref.x + ref.w
 *   - 西侧 => x = ref.x - w
 *   - 南侧 => y = ref.y + ref.d
 *   - 北侧 => y = ref.y - d
 */
import { RUNTIME_LIMITS } from './contracts.mjs';
import {
  CARDINAL_TO_CN,
  FLOOR_FINISH_TO_CN,
  ROOM_TYPE_TO_CN,
  OPENING_TYPE_TO_CN,
  FURNITURE_PRESET_TO_CN,
  LIGHT_KIND_TO_CN,
  normalizeFieldKey,
  normalizeCardinal,
  normalizeFloorFinish,
  normalizeOpeningType,
  normalizeFurniturePreset,
  normalizeLightKind,
  inferRoomTypeFromName,
  roomNameToSlug
} from './alias-map.mjs';
import {
  FORBIDDEN_PROTO_KEYS,
  guardRawTextInput,
  validateRuntimeGuard
} from './validate-runtime-guard.mjs';
import {
  snap5cm,
  dist2D,
  computeBounds2D,
  edgeOutwardNormal,
  isCanonicalWallDir,
  polygonsIntersectionArea,
  extractWallSegments
} from './geometry-2d.mjs';
import { FURNITURE_DEFAULTS, AGAINST_ROT_MAP } from './validate-core.mjs';

const FULLWIDTH_PUNCT_MAP = Object.freeze({
  '：': ':',
  '，': ',',
  '（': '(',
  '）': ')',
  '【': '[',
  '】': ']',
  '；': ';',
  '｜': '|',
  '、': ',',
  '．': '.',
  '－': '-'
});

function fmtNum(n) {
  const v = Number(Number(n).toFixed(3));
  return Object.is(v, -0) ? '0' : String(v);
}

function cardinalFromVec2D([vx, vy]) {
  if (Math.abs(vx) >= Math.abs(vy)) {
    return vx >= 0 ? 'E' : 'W';
  }
  return vy >= 0 ? 'S' : 'N';
}

/**
 * 阶段 1：从豆包 / DeepSeek 回复文本中剥离前后寒暄，提取正文与起始行号偏移（1-based）。
 */
function extractFloorplanBody(rawText) {
  const normalizedNl = rawText.replace(/\r\n?/g, '\n');

  // 1. 优先提取 Markdown 围栏代码块（含未闭合尾围栏容错）
  const fenceBlocks = [];
  const fenceRe = /```[^\n]*\n([\s\S]*?)(?:```|$)/g;
  let fm;
  while ((fm = fenceRe.exec(normalizedNl)) !== null) {
    const innerOffset = fm.index + fm[0].indexOf('\n') + 1;
    const startLine = normalizedNl.slice(0, innerOffset).split('\n').length;
    const body = fm[1];
    let score = 0;
    if (/rooms|房间|空间|\[[^\]\n]+\]|【[^】\n]+】/.test(body)) score += 10;
    if (/位置|尺寸|rect|polygon|宽高|size/.test(body)) score += 6;
    if (/openings|门|窗|家具|furniture/.test(body)) score += 4;
    if (body.trim().length > 8) {
      fenceBlocks.push({ body, startLine, score });
    }
  }
  if (fenceBlocks.length > 0) {
    fenceBlocks.sort((a, b) => b.score - a.score);
    if (fenceBlocks[0].score > 0) {
      return {
        found: true,
        body: fenceBlocks[0].body,
        baseLine: fenceBlocks[0].startLine
      };
    }
  }

  // 2. 无代码块时：尝试定位顶层平衡 `{ ... }` JSON 块
  const firstBrace = findTopLevelBraceBlock(normalizedNl);
  if (firstBrace && /:|：/.test(firstBrace.body) && /rooms|房间|rect|polygon|位置|尺寸/.test(firstBrace.body)) {
    return {
      found: true,
      body: firstBrace.body,
      baseLine: firstBrace.startLine
    };
  }

  // 3. 尝试提取 `[房间名]` / `【房间名】` 极简行语法段落（保留原行距以保证精确行号）
  const lines = normalizedNl.split('\n');
  let firstCompactIdx = -1;
  let lastCompactIdx = -1;
  let hasRoomBracket = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const isHeaderMeta = /^(?:标题|户型名|户型名称|title|朝向|指北角|north_deg|层高|单位|units)\s*[:：]/i.test(trimmed);
    const isRoomHeader = /^(?:\[[^\]\n]{1,40}\]|【[^】\n]{1,40}】)/.test(trimmed);
    const isChildItem =
      /^(?:[-*•]\s*)?(?:窗|窗户|落地窗|飘窗|门|房门|入户门|推拉门|移门|垭口|门洞|家具|家电|灯|灯光|灯具|窗帘)\s*[:：]/.test(
        trimmed
      );
    if (isRoomHeader) hasRoomBracket = true;
    if (isHeaderMeta || isRoomHeader || (hasRoomBracket && isChildItem)) {
      if (firstCompactIdx === -1) firstCompactIdx = i;
      lastCompactIdx = i;
    }
  }

  if (hasRoomBracket && firstCompactIdx !== -1) {
    // 非结构性闲聊行置为空行，保证行号 1:1 对应原始输入
    const filtered = [];
    for (let i = firstCompactIdx; i <= lastCompactIdx; i++) {
      const t = lines[i].trim();
      if (!t || /^(?:#|\/\/)/.test(t)) {
        filtered.push(lines[i]);
        continue;
      }
      const keep =
        /^(?:标题|户型名|户型名称|title|朝向|指北角|north_deg|层高|单位|units)\s*[:：]/i.test(t) ||
        /^(?:\[[^\]\n]{1,40}\]|【[^】\n]{1,40}】)/.test(t) ||
        /^(?:[-*•]\s*)?(?:窗|窗户|落地窗|飘窗|门|房门|入户门|推拉门|移门|垭口|门洞|家具|家电|灯|灯光|灯具|窗帘)\s*[:：]/.test(t);
      filtered.push(keep ? lines[i] : '');
    }
    return {
      found: true,
      body: filtered.join('\n'),
      baseLine: firstCompactIdx + 1
    };
  }

  // 4. 尝试提取 2 层扁平 YAML 段落
  let firstYamlIdx = -1;
  let lastYamlIdx = -1;
  let hasRoomsYamlKey = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (/^(?:rooms|房间|空间)\s*[:：]/i.test(t)) {
      hasRoomsYamlKey = true;
    }
    const looksYamlLine =
      /^(?:[-]\s+)?[a-zA-Z_\u4e00-\u9fa5][a-zA-Z0-9_\u4e00-\u9fa5-]*\s*[:：]/.test(t) ||
      /^-\s+\{.*\}$/.test(t) ||
      /^(?:#|\/\/)/.test(t);
    if (looksYamlLine) {
      if (firstYamlIdx === -1) firstYamlIdx = i;
      lastYamlIdx = i;
    } else if (hasRoomsYamlKey && firstYamlIdx !== -1 && !/^\s/.test(lines[i])) {
      // 顶层遇到普通中文寒暄结束句则停止
      break;
    }
  }

  if (hasRoomsYamlKey && firstYamlIdx !== -1) {
    return {
      found: true,
      body: lines.slice(firstYamlIdx, lastYamlIdx + 1).join('\n'),
      baseLine: firstYamlIdx + 1
    };
  }

  return { found: false, body: '', baseLine: 1 };
}

function findTopLevelBraceBlock(text) {
  let start = -1;
  let depth = 0;
  let quote = '';
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (
        (quote === '"' && ch === '"') ||
        (quote === "'" && ch === "'") ||
        (quote === '“' && (ch === '”' || ch === '\n'))
      ) {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '“') {
      quote = ch;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && start !== -1) {
          const startLine = text.slice(0, start).split('\n').length;
          return {
            body: text.slice(start, i + 1),
            startLine
          };
        }
      }
    }
  }
  return null;
}

/**
 * 阶段 2：单遍字符状态机（绝不误伤引号内字符串；严格保留每一个 `\n` 以维持行号不变）。
 * - 引号外全角标点 `：，（）【】；` 与全角数字转半角
 * - 引号外中文成对引号 `“...”` / `‘...’` 转为标准 `"` / `'` 字符串边界
 * - 引号外剥离 `//`、`#`（保留 `#[0-9a-fA-F]{6}` 颜色值）与 `/* ... *\/` 注释
 */
export function sanitizeFloorplanText(body) {
  const out = [];
  const len = body.length;
  let state = 0; // 0=NORMAL, 1=DQ, 2=SQ, 3=CN_DQ, 4=CN_SQ, 5=LINE_COMMENT, 6=BLOCK_COMMENT
  let escaped = false;

  for (let i = 0; i < len; i++) {
    const ch = body[i];
    const next = i + 1 < len ? body[i + 1] : '';

    if (state === 5) {
      if (ch === '\n') {
        out.push('\n');
        state = 0;
      }
      continue;
    }

    if (state === 6) {
      if (ch === '*' && next === '/') {
        i++;
        state = 0;
      } else if (ch === '\n') {
        out.push('\n');
      }
      continue;
    }

    if (state === 1) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        state = 0;
      }
      continue;
    }

    if (state === 2) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === "'") {
        state = 0;
      }
      continue;
    }

    if (state === 3) {
      if (escaped) {
        out.push(ch);
        escaped = false;
      } else if (ch === '\\') {
        out.push(ch);
        escaped = true;
      } else if (ch === '”' || ch === '"') {
        out.push('"');
        state = 0;
      } else if (ch === '\n') {
        out.push('"\n');
        state = 0;
      } else {
        out.push(ch);
      }
      continue;
    }

    if (state === 4) {
      if (escaped) {
        out.push(ch);
        escaped = false;
      } else if (ch === '\\') {
        out.push(ch);
        escaped = true;
      } else if (ch === '’' || ch === "'") {
        out.push("'");
        state = 0;
      } else if (ch === '\n') {
        out.push("'\n");
        state = 0;
      } else {
        out.push(ch);
      }
      continue;
    }

    // state === 0 (引号外)
    if (ch === '"') {
      out.push('"');
      state = 1;
      continue;
    }
    if (ch === "'") {
      out.push("'");
      state = 2;
      continue;
    }
    if (ch === '“') {
      out.push('"');
      state = 3;
      continue;
    }
    if (ch === '”') {
      out.push('"');
      continue;
    }
    if (ch === '‘') {
      out.push("'");
      state = 4;
      continue;
    }
    if (ch === '’') {
      out.push("'");
      continue;
    }
    if (ch === '/' && next === '/') {
      i++;
      state = 5;
      continue;
    }
    if (ch === '/' && next === '*') {
      i++;
      state = 6;
      continue;
    }
    if (ch === '#') {
      // 保留形如 `#f6ecdf` 的十六进制颜色字面量，其余视为行注释
      const rest7 = body.slice(i, i + 8);
      if (/^#[0-9a-fA-F]{6}(?=$|[\s,|\]};])/.test(rest7)) {
        out.push('#');
        continue;
      }
      state = 5;
      continue;
    }

    if (Object.hasOwn(FULLWIDTH_PUNCT_MAP, ch)) {
      out.push(FULLWIDTH_PUNCT_MAP[ch]);
      continue;
    }

    const code = ch.charCodeAt(0);
    if (code >= 0xff10 && code <= 0xff19) {
      out.push(String.fromCharCode(code - 0xff10 + 0x30));
      continue;
    }

    out.push(ch);
  }

  return out.join('');
}

/**
 * 解析带可选单位（m/米, cm/厘米/公分, mm/毫米）的单个数值。
 */
function parseMetricNumber(raw, unitTracker = null) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? { ok: true, value: raw, explicitUnit: false } : { ok: false, value: NaN, explicitUnit: false };
  }
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, value: NaN, explicitUnit: false };
  const m = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(mm|毫米|cm|厘米|公分|m|米|°|度)?$/i);
  if (!m) return { ok: false, value: NaN, explicitUnit: false };
  let val = Number(m[1]);
  if (!Number.isFinite(val)) return { ok: false, value: NaN, explicitUnit: false };
  const unit = (m[2] || '').toLowerCase();
  let explicitUnit = false;
  if (unit === 'mm' || unit === '毫米') {
    val /= 1000;
    explicitUnit = true;
    if (unitTracker) unitTracker.explicit = true;
  } else if (unit === 'cm' || unit === '厘米' || unit === '公分') {
    val /= 100;
    explicitUnit = true;
    if (unitTracker) unitTracker.explicit = true;
  } else if (unit === 'm' || unit === '米') {
    explicitUnit = true;
    if (unitTracker) unitTracker.explicit = true;
  }
  return { ok: true, value: Number(val.toFixed(4)), explicitUnit };
}

/**
 * 解析形如 `4.2x5.0` / `420cm * 500cm` / `4.2×5.0` / `[4.2, 5.0]` 的尺寸对。
 */
function parseSizePair(raw, unitTracker = null) {
  if (Array.isArray(raw) && raw.length >= 2) {
    const a = parseMetricNumber(raw[0], unitTracker);
    const b = parseMetricNumber(raw[1], unitTracker);
    if (a.ok && b.ok) return { ok: true, w: a.value, d: b.value };
    return { ok: false, w: 0, d: 0 };
  }
  const s = String(raw ?? '')
    .trim()
    .replace(/^[(\[]|[)\]]$/g, '');
  const parts = s.split(/\s*(?:[xX*×,]|乘)\s*|\s+/);
  if (parts.length !== 2) return { ok: false, w: 0, d: 0 };
  const a = parseMetricNumber(parts[0], unitTracker);
  const b = parseMetricNumber(parts[1], unitTracker);
  if (!a.ok || !b.ok) return { ok: false, w: 0, d: 0 };
  return { ok: true, w: a.value, d: b.value };
}

/**
 * 解析绝对坐标 `0, 0` 或相对位置 `客厅东侧` / `主卧北侧(东对齐)`。
 */
function parsePositionSpec(raw, unitTracker = null) {
  if (Array.isArray(raw) && raw.length >= 2) {
    const ax = parseMetricNumber(raw[0], unitTracker);
    const ay = parseMetricNumber(raw[1], unitTracker);
    if (ax.ok && ay.ok) {
      return { kind: 'abs', x: ax.value, y: ay.value };
    }
  }
  const s = String(raw ?? '').trim();
  if (!s) return null;

  // 尝试绝对坐标: `0, 0` / `(0, 0)` / `[0, 0]` / `0 0`
  const cleanedCoord = s.replace(/^[(\[]|[)\]]$/g, '').trim();
  const coordParts = cleanedCoord.split(/\s*,\s*|\s+/);
  if (coordParts.length === 2) {
    const ax = parseMetricNumber(coordParts[0], unitTracker);
    const ay = parseMetricNumber(coordParts[1], unitTracker);
    if (ax.ok && ay.ok) {
      return { kind: 'abs', x: ax.value, y: ay.value };
    }
  }

  // 尝试相对方位: `<参考房><东/南/西/北>侧[(南对齐/北对齐/东对齐/西对齐/居中)]`
  const stripped = s.replace(/^(?:位于|在|紧贴|紧邻|靠)\s*/, '');
  const relMatch = stripped.match(/^(.+?)(东|南|西|北)(?:侧|边|面|方)?(?:\s*\(([^)]*)\)|\s*,\s*(.+))?$/);
  if (relMatch) {
    const refRoom = relMatch[1].trim().replace(/的$/, '');
    const dir = normalizeCardinal(relMatch[2]);
    const modifier = (relMatch[3] || relMatch[4] || '').trim();
    if (refRoom && dir) {
      return {
        kind: 'rel',
        refRoom,
        dir,
        modifier
      };
    }
  }

  return { kind: 'invalid', raw: s };
}

/**
 * 括号感知顶层逗号分割（防止 `(靠西墙, 居中)` 被从中间切碎）。
 */
function splitTopLevelCommas(str) {
  const items = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      if (ch === quote && str[i - 1] !== '\\') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
    } else if ((ch === ',' || ch === ';') && depth === 0) {
      const piece = str.slice(start, i).trim();
      if (piece) items.push(piece);
      start = i + 1;
    }
  }
  const tail = str.slice(start).trim();
  if (tail) items.push(tail);
  return items;
}

/**
 * 阶段 3A：零 eval 递归下降脏 JSON 解析器（支持单引号、无引号中英文键、尾逗号、缺逗号换行、带单位数值）。
 */
function parseDirtyJsonDocument(text, baseLine, unitTracker) {
  const tokens = [];
  let i = 0;
  let line = baseLine;
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') {
      line++;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '{' || ch === '}' || ch === '[' || ch === ']' || ch === ':' || ch === ',') {
      tokens.push({ type: ch, value: ch, line });
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const startLine = line;
      i++;
      let val = '';
      let closed = false;
      while (i < n) {
        const c = text[i];
        if (c === '\n') line++;
        if (c === '\\' && i + 1 < n) {
          const esc = text[i + 1];
          if (esc === 'n') val += '\n';
          else if (esc === 't') val += '\t';
          else if (esc === 'r') val += '\r';
          else if (esc === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
            val += String.fromCharCode(Number.parseInt(text.slice(i + 2, i + 6), 16));
            i += 4;
          } else {
            val += esc;
          }
          i += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          i++;
          break;
        }
        val += c;
        i++;
      }
      if (!closed) {
        return {
          ok: false,
          error: {
            code: 'E_DIRTY_JSON_SYNTAX',
            line: startLine,
            message: `第 ${startLine} 行：字符串缺少闭合引号`
          }
        };
      }
      tokens.push({ type: 'STRING', value: val, line: startLine });
      continue;
    }

    // 读取无引号标量（数值、带单位数值、布尔、无引号键名或枚举值）
    const startLine = line;
    let raw = '';
    while (i < n && !/[\s{}\[\]:,"']/.test(text[i])) {
      raw += text[i];
      i++;
    }
    if (!raw) {
      return {
        ok: false,
        error: {
          code: 'E_DIRTY_JSON_SYNTAX',
          line: startLine,
          message: `第 ${startLine} 行：无法识别的字符 "${text[i]}"`
        }
      };
    }

    if (raw === 'true') {
      tokens.push({ type: 'LITERAL', value: true, raw, line: startLine });
    } else if (raw === 'false') {
      tokens.push({ type: 'LITERAL', value: false, raw, line: startLine });
    } else if (raw === 'null') {
      tokens.push({ type: 'LITERAL', value: null, raw, line: startLine });
    } else {
      const numTry = parseMetricNumber(raw, unitTracker);
      if (numTry.ok) {
        tokens.push({ type: 'NUMBER', value: numTry.value, raw, line: startLine });
      } else {
        tokens.push({ type: 'IDENT', value: raw, raw, line: startLine });
      }
    }
  }

  let pos = 0;
  let depth = 0;

  function peek() {
    return tokens[pos] || null;
  }

  function consume() {
    return tokens[pos++] || null;
  }

  function parseValue() {
    const tok = peek();
    if (!tok) {
      return {
        ok: false,
        error: {
          code: 'E_DIRTY_JSON_SYNTAX',
          line,
          message: `第 ${line} 行：JSON 结构意外结束，缺少闭合括号`
        }
      };
    }
    if (tok.type === '{') return parseObject();
    if (tok.type === '[') return parseArray();
    if (tok.type === 'STRING' || tok.type === 'NUMBER' || tok.type === 'LITERAL' || tok.type === 'IDENT') {
      consume();
      return { ok: true, value: tok.value, line: tok.line };
    }
    return {
      ok: false,
      error: {
        code: 'E_DIRTY_JSON_SYNTAX',
        line: tok.line,
        message: `第 ${tok.line} 行：意外的符号 "${tok.value}"`
      }
    };
  }

  function parseObject() {
    const openTok = consume(); // '{'
    depth++;
    if (depth > 64) {
      return {
        ok: false,
        error: {
          code: 'E_JSON_TOO_DEEP',
          line: openTok.line,
          message: `第 ${openTok.line} 行：嵌套深度超过 64 层上限`
        }
      };
    }
    const obj = {};
    const lineMap = {};
    while (pos < tokens.length) {
      while (peek()?.type === ',') consume();
      const next = peek();
      if (!next) {
        return {
          ok: false,
          error: {
            code: 'E_DIRTY_JSON_SYNTAX',
            line: openTok.line,
            message: `第 ${openTok.line} 行：对象 "{" 缺少闭合 "}"`
          }
        };
      }
      if (next.type === '}') {
        consume();
        depth--;
        Object.defineProperty(obj, '_line', { value: openTok.line, enumerable: false });
        Object.defineProperty(obj, '_keyLines', { value: lineMap, enumerable: false });
        return { ok: true, value: obj, line: openTok.line };
      }

      const keyTok = consume();
      if (
        keyTok.type !== 'STRING' &&
        keyTok.type !== 'IDENT' &&
        keyTok.type !== 'NUMBER' &&
        keyTok.type !== 'LITERAL'
      ) {
        return {
          ok: false,
          error: {
            code: 'E_DIRTY_JSON_SYNTAX',
            line: keyTok.line,
            message: `第 ${keyTok.line} 行：期望字段名，实际收到 "${keyTok.value}"`
          }
        };
      }
      const keyStr = String(keyTok.raw ?? keyTok.value);
      if (FORBIDDEN_PROTO_KEYS.has(keyStr)) {
        return {
          ok: false,
          error: {
            code: 'E_FORBIDDEN_KEY',
            line: keyTok.line,
            message: `第 ${keyTok.line} 行：禁止包含危险原型链键 "${keyStr}"`
          }
        };
      }

      const colon = consume();
      if (!colon || colon.type !== ':') {
        return {
          ok: false,
          error: {
            code: 'E_DIRTY_JSON_SYNTAX',
            line: keyTok.line,
            message: `第 ${keyTok.line} 行：字段 "${keyStr}" 后缺少冒号 ":"`
          }
        };
      }

      const valRes = parseValue();
      if (!valRes.ok) return valRes;
      obj[keyStr] = valRes.value;
      lineMap[keyStr] = keyTok.line;

      if (peek()?.type === ',') consume();
    }
    return {
      ok: false,
      error: {
        code: 'E_DIRTY_JSON_SYNTAX',
        line: openTok.line,
        message: `第 ${openTok.line} 行：对象 "{" 缺少闭合 "}"`
      }
    };
  }

  function parseArray() {
    const openTok = consume(); // '['
    depth++;
    if (depth > 64) {
      return {
        ok: false,
        error: {
          code: 'E_JSON_TOO_DEEP',
          line: openTok.line,
          message: `第 ${openTok.line} 行：嵌套深度超过 64 层上限`
        }
      };
    }
    const arr = [];
    while (pos < tokens.length) {
      while (peek()?.type === ',') consume();
      const next = peek();
      if (!next) {
        return {
          ok: false,
          error: {
            code: 'E_DIRTY_JSON_SYNTAX',
            line: openTok.line,
            message: `第 ${openTok.line} 行：数组 "[" 缺少闭合 "]"`
          }
        };
      }
      if (next.type === ']') {
        consume();
        depth--;
        return { ok: true, value: arr, line: openTok.line };
      }
      const valRes = parseValue();
      if (!valRes.ok) return valRes;
      arr.push(valRes.value);
      if (peek()?.type === ',') consume();
    }
    return {
      ok: false,
      error: {
        code: 'E_DIRTY_JSON_SYNTAX',
        line: openTok.line,
        message: `第 ${openTok.line} 行：数组 "[" 缺少闭合 "]"`
      }
    };
  }

  const rootRes = parseValue();
  if (!rootRes.ok) return rootRes;
  if (!rootRes.value || typeof rootRes.value !== 'object' || Array.isArray(rootRes.value)) {
    return {
      ok: false,
      error: {
        code: 'E_INVALID_ROOT',
        line: baseLine,
        message: `第 ${baseLine} 行：JSON 根节点必须是 "{ ... }" 对象`
      }
    };
  }
  return { ok: true, doc: rootRes.value };
}

/**
 * 阶段 3B：15 行极简中文语法解析器。
 * 示例：
 *   [客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
 *   - 窗: 南墙, 居中, 宽2.4
 *   - 门: 东墙, 偏北1.0, 宽0.9
 *   - 家具: 三人沙发(靠西墙, 居中), 电视柜(靠东墙, 居中)
 */
function parseCompactSyntaxDocument(text, baseLine, unitTracker) {
  const lines = text.split('\n');
  const rawDoc = {
    meta: {},
    rooms: [],
    openings: [],
    furniture: [],
    lights: []
  };
  const errors = [];
  let currentRoom = null;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = baseLine + idx;
    const line = lines[idx].trim();
    if (!line) continue;

    // 1. 房间标题行: `[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板`
    const roomMatch = line.match(/^\[([^\]\n]+)\]\s*(.*)$/);
    if (roomMatch) {
      const headerTag = roomMatch[1].trim();
      const rest = roomMatch[2].trim();
      let roomName = headerTag;
      let explicitId = null;
      if (headerTag.includes(':')) {
        const [nPart, idPart] = headerTag.split(':').map((s) => s.trim());
        roomName = nPart || idPart;
        if (/^[a-zA-Z0-9_-]{1,40}$/.test(idPart)) explicitId = idPart;
      }

      const roomEntry = {
        name: roomName,
        ...(explicitId ? { id: explicitId } : {}),
        _line: lineNo
      };

      const segments = rest ? rest.split(/\s*\|\s*/) : [];
      for (const seg of segments) {
        if (!seg) continue;
        const colonIdx = seg.indexOf(':');
        if (colonIdx !== -1) {
          const k = normalizeFieldKey(seg.slice(0, colonIdx));
          const v = seg.slice(colonIdx + 1).trim();
          if (k === 'pos') {
            roomEntry.pos = v;
          } else if (k === 'size') {
            roomEntry.size = v;
          } else if (k === 'floor_finish') {
            roomEntry.floor_finish = v;
          } else if (k === 'type') {
            roomEntry.type = v;
          } else if (k === 'id') {
            roomEntry.id = v;
          } else if (k === 'sill_height') {
            const num = parseMetricNumber(v, unitTracker);
            if (num.ok) roomEntry.sill_height = num.value;
          } else if (k === 'polygon') {
            const pts = parseCompactPolygonPoints(v, unitTracker);
            if (pts) roomEntry.polygon = pts;
          }
        } else {
          // 无键名简写段兼容: `4.2x5.0` | `0, 0` | `客厅东侧` | `木地板`
          if (parseSizePair(seg, unitTracker).ok && !roomEntry.size) {
            roomEntry.size = seg;
          } else if (normalizeFloorFinish(seg)) {
            roomEntry.floor_finish = seg;
          } else if (!roomEntry.pos) {
            roomEntry.pos = seg;
          }
        }
      }

      if (!roomEntry.pos && rawDoc.rooms.length === 0 && !roomEntry.polygon) {
        roomEntry.pos = '0, 0';
      }

      rawDoc.rooms.push(roomEntry);
      currentRoom = roomEntry;
      continue;
    }

    // 2. 顶层元信息行: `标题: 阳光三居 | 朝向: 15 | 层高: 2.8`
    if (!currentRoom || /^(?:标题|户型名|户型名称|title|朝向|指北角|north_deg|层高|单位|units)\s*:/i.test(line)) {
      const metaSegs = line.split(/\s*\|\s*/);
      let handledMeta = false;
      for (const seg of metaSegs) {
        const cIdx = seg.indexOf(':');
        if (cIdx === -1) continue;
        const k = normalizeFieldKey(seg.slice(0, cIdx));
        const v = seg.slice(cIdx + 1).trim();
        if (k === 'title') {
          rawDoc.meta.title = v;
          handledMeta = true;
        } else if (k === 'north_deg') {
          const n = parseMetricNumber(v);
          if (n.ok) rawDoc.north_deg = n.value;
          handledMeta = true;
        } else if (k === 'height') {
          const n = parseMetricNumber(v, unitTracker);
          if (n.ok) rawDoc.wall = { ...(rawDoc.wall || {}), height: n.value };
          handledMeta = true;
        } else if (k === 'units') {
          rawDoc.units = v;
          handledMeta = true;
        }
      }
      if (handledMeta) continue;
    }

    // 3. 房间内子元素行: `- 窗: ...` / `- 门: ...` / `- 家具: ...` / `- 灯: ...`
    const strippedBullet = line.replace(/^[-*•]\s*/, '');
    const colonIdx = strippedBullet.indexOf(':');
    if (colonIdx === -1) {
      errors.push({
        code: 'E_COMPACT_LINE_SYNTAX',
        line: lineNo,
        message: `第 ${lineNo} 行：无法解析 "${line}"，请使用 "[房间名] 位置: 0, 0 | 尺寸: 4.2x5.0" 或 "- 窗/门/家具: ..."`
      });
      continue;
    }

    if (!currentRoom) {
      errors.push({
        code: 'E_MISSING_ROOM_CONTEXT',
        line: lineNo,
        message: `第 ${lineNo} 行："${strippedBullet}" 前缺少所属的 "[房间名]" 标题行`
      });
      continue;
    }

    const rawTag = strippedBullet.slice(0, colonIdx).trim();
    const rhs = strippedBullet.slice(colonIdx + 1).trim();
    const opType = normalizeOpeningType(rawTag);

    if (opType) {
      const parsedOp = parseCompactOpeningSpec(rawTag, opType, rhs, currentRoom.name, lineNo, unitTracker);
      rawDoc.openings.push(parsedOp);
      continue;
    }

    const normKey = normalizeFieldKey(rawTag);
    if (normKey === 'furniture') {
      const items = splitTopLevelCommas(rhs);
      for (const itemText of items) {
        const parsedItem = parseCompactFurnitureItem(itemText, currentRoom.name, lineNo, unitTracker);
        if (parsedItem._promotedOpening) {
          rawDoc.openings.push(parsedItem._promotedOpening);
        } else {
          rawDoc.furniture.push(parsedItem);
        }
      }
      continue;
    }

    if (normKey === 'lights') {
      const items = splitTopLevelCommas(rhs);
      for (const itemText of items) {
        rawDoc.lights.push(parseCompactLightItem(itemText, currentRoom.name, lineNo));
      }
      continue;
    }

    errors.push({
      code: 'E_UNKNOWN_COMPACT_TAG',
      line: lineNo,
      message: `第 ${lineNo} 行：未知的子项标签 "${rawTag}"（支持 窗 / 落地窗 / 飘窗 / 门 / 推拉门 / 垭口 / 家具 / 灯）`
    });
  }

  return { ok: errors.length === 0, doc: rawDoc, errors };
}

function parseCompactPolygonPoints(raw, unitTracker) {
  const matches = [...String(raw).matchAll(/\(\s*([^,)\s]+)\s*,\s*([^)\s]+)\s*\)/g)];
  if (matches.length < 3) return null;
  const pts = [];
  for (const m of matches) {
    const px = parseMetricNumber(m[1], unitTracker);
    const py = parseMetricNumber(m[2], unitTracker);
    if (!px.ok || !py.ok) return null;
    pts.push([px.value, py.value]);
  }
  return pts;
}

function parseCompactOpeningSpec(rawTag, opType, rhs, hostRoomName, lineNo, unitTracker) {
  const op = {
    type: opType,
    room: hostRoomName,
    _forceOutside: /入户|外门|大门/.test(rawTag),
    _line: lineNo
  };

  // 支持 `东墙(通主卧)` 语法先提取括号内连通目标
  let cleanedRhs = rhs;
  const parenTarget = cleanedRhs.match(/\(\s*(?:通|连|至|->)?\s*([^)]+?)\s*\)/);
  if (parenTarget) {
    const targetText = parenTarget[1].trim();
    if (/^(?:室外|外部|户外|outside)$/i.test(targetText)) {
      op._forceOutside = true;
    } else if (!normalizeCardinal(targetText)) {
      op._targetRoom = targetText;
    }
    cleanedRhs = cleanedRhs.replace(parenTarget[0], '');
  }

  const tokens = splitTopLevelCommas(cleanedRhs);
  for (const rawTok of tokens) {
    const tok = rawTok.trim();
    if (!tok) continue;

    // 墙面方位: 南墙 / 北墙 / 东墙 / 西墙 / S / N / E / W
    const card = normalizeCardinal(tok);
    if (card && !tok.startsWith('靠') && !tok.startsWith('偏')) {
      op.wall = card;
      continue;
    }

    // 连通房间: 通主卧 / 连主卧 / ->主卧 / 通室外
    const connMatch = tok.match(/^(?:通往|通向|通|连接|连通|连|至|->)\s*(.+)$/);
    if (connMatch) {
      const target = connMatch[1].trim();
      if (/^(?:室外|外部|户外|outside)$/i.test(target)) {
        op._forceOutside = true;
      } else {
        op._targetRoom = target;
      }
      continue;
    }

    // 房间对连通简写: 主卧-客厅 / 主卧—客厅 / 主卧–客厅 / 主卧↔客厅 (排除纯数字或宽高参数)
    const pairMatch = tok.match(/^([^,\-—–↔~～:：]+?)\s*[-—–↔~～]\s*([^,\-—–↔~～:：]+)$/);
    if (
      pairMatch &&
      !/^[+-]?\d/.test(pairMatch[1].trim()) &&
      !/^[+-]?\d/.test(pairMatch[2].trim()) &&
      !/^(?:宽|宽度|高|高度|窗台|底高|偏|距|离|width|height|sill|offset)/i.test(pairMatch[1].trim())
    ) {
      const sideA = pairMatch[1].trim();
      const sideB = pairMatch[2].trim();
      if (/^(?:室外|外部|户外|outside)$/i.test(sideB)) {
        op.room = sideA;
        op._forceOutside = true;
      } else if (/^(?:室外|外部|户外|outside)$/i.test(sideA)) {
        op.room = sideB;
        op._forceOutside = true;
      } else if (sideA === hostRoomName) {
        op._targetRoom = sideB;
      } else if (sideB === hostRoomName) {
        op._targetRoom = sideA;
      } else {
        op.between = [sideA, sideB];
      }
      continue;
    }

    // 居中 / 靠北 / 靠南 / 靠东 / 靠西 / 靠左 / 靠右
    if (/^(?:居中|正中|中间|center)$/i.test(tok)) {
      op.align = 'center';
      continue;
    }
    if (/^(?:靠左|左对齐|left)$/i.test(tok)) {
      op.align = 'left';
      continue;
    }
    if (/^(?:靠右|右对齐|right)$/i.test(tok)) {
      op.align = 'right';
      continue;
    }
    if (/^(?:靠北|北端|北头)$/.test(tok)) {
      op._wallEndAlign = 'N';
      continue;
    }
    if (/^(?:靠南|南端|南头)$/.test(tok)) {
      op._wallEndAlign = 'S';
      continue;
    }
    if (/^(?:靠西|西端|西头)$/.test(tok)) {
      op._wallEndAlign = 'W';
      continue;
    }
    if (/^(?:靠东|东端|东头)$/.test(tok)) {
      op._wallEndAlign = 'E';
      continue;
    }

    // 偏移: 偏北1.0 / 偏南0.8 / 偏西0.6 / 偏东0.6
    const shiftMatch = tok.match(/^偏(东|南|西|北)\s*([+-]?\d.*)?$/);
    if (shiftMatch) {
      const dir = normalizeCardinal(shiftMatch[1]);
      if (!shiftMatch[2]) {
        op._wallEndAlign = dir;
      } else {
        const dist = parseMetricNumber(shiftMatch[2], unitTracker);
        if (dist.ok) {
          op._centerShift = { dir, amount: dist.value };
        }
      }
      continue;
    }

    // 距端点距离: 距北1.0 / 距西0.8 / 离北1.0
    const fromEndMatch = tok.match(/^(?:距|离)(东|南|西|北)(?:墙|端|角)?\s*(.+)$/);
    if (fromEndMatch) {
      const dir = normalizeCardinal(fromEndMatch[1]);
      const dist = parseMetricNumber(fromEndMatch[2], unitTracker);
      if (dist.ok) {
        op._distFromEnd = { dir, amount: dist.value };
      }
      continue;
    }

    // 宽度: 宽2.4 / 宽度:2.4 / width=2.4 / full / 满宽
    const wMatch = tok.match(/^(?:宽度|宽|width|w)\s*[:=]?\s*(.+)$/i);
    if (wMatch) {
      const wRaw = wMatch[1].trim();
      if (/^(?:full|满宽|整墙)$/i.test(wRaw)) {
        op.width = 'full';
      } else {
        const num = parseMetricNumber(wRaw, unitTracker);
        if (num.ok) op.width = num.value;
      }
      continue;
    }

    // 高度: 高2.1
    const hMatch = tok.match(/^(?:高度|高|height|h)\s*[:=]?\s*(.+)$/i);
    if (hMatch) {
      const num = parseMetricNumber(hMatch[1], unitTracker);
      if (num.ok) op.height = num.value;
      continue;
    }

    // 窗台高: 窗台0.9 / 底高0.9
    const sillMatch = tok.match(/^(?:窗台高|窗台|底高|sill)\s*[:=]?\s*(.+)$/i);
    if (sillMatch) {
      const num = parseMetricNumber(sillMatch[1], unitTracker);
      if (num.ok) op.sill = num.value;
      continue;
    }

    // 纯数字带米制单位兜底识别为宽度: 如 `2.4m`
    const bareLen = parseMetricNumber(tok, unitTracker);
    if (bareLen.ok && op.width === undefined) {
      op.width = bareLen.value;
    }
  }

  return op;
}

function parseCompactFurnitureItem(itemText, hostRoomName, lineNo, unitTracker) {
  const m = itemText.match(/^([^(]+?)(?:\(([\s\S]*)\))?$/);
  const rawName = (m ? m[1] : itemText).trim();
  const argStr = m && m[2] ? m[2].trim() : '';

  const mappedPreset = normalizeFurniturePreset(rawName);
  const item = {
    preset: mappedPreset || rawName,
    room: hostRoomName,
    _rawName: rawName,
    _line: lineNo
  };

  const args = argStr ? splitTopLevelCommas(argStr) : [];
  for (let idx = 0; idx < args.length; idx++) {
    const tok = args[idx].trim();
    if (!tok) continue;

    // 明确靠墙: 靠西墙 / 背靠北墙
    const wallMatch = tok.match(/^(?:背靠|贴|靠)(东|南|西|北)墙$/);
    if (wallMatch) {
      item.against = normalizeCardinal(wallMatch[1]);
      continue;
    }

    // 明确朝向: 朝东 / 面朝南 / 面向北
    const faceMatch = tok.match(/^(?:面朝|面向|朝向|朝)(东|南|西|北)(?:侧|面|方)?$/);
    if (faceMatch) {
      item.facing = normalizeCardinal(faceMatch[1]);
      continue;
    }

    // 靠东/南/西/北：若尚未设置 against，则第一个设为 against；若已设置正交墙 against，则转为墙内对齐
    const shortAgainst = tok.match(/^靠(东|南|西|北)$/);
    if (shortAgainst) {
      const dir = normalizeCardinal(shortAgainst[1]);
      if (!item.against) {
        item.against = dir;
      } else {
        item._wallEndAlign = dir;
      }
      continue;
    }

    if (/^(?:居中|中间|正中|center)$/i.test(tok)) {
      item.align = 'center';
      continue;
    }
    if (/^(?:靠左|左对齐|left)$/i.test(tok)) {
      item.align = 'left';
      continue;
    }
    if (/^(?:靠右|右对齐|right)$/i.test(tok)) {
      item.align = 'right';
      continue;
    }
    if (/^(?:镜像|翻转|mirror)$/i.test(tok)) {
      item.mirror = true;
      continue;
    }

    const shiftMatch = tok.match(/^偏(东|南|西|北)\s*(.+)$/);
    if (shiftMatch) {
      const dir = normalizeCardinal(shiftMatch[1]);
      const dist = parseMetricNumber(shiftMatch[2], unitTracker);
      if (dist.ok) item._centerShift = { dir, amount: dist.value };
      continue;
    }

    // 坐标2.1, 2.5（由于顶层逗号分割，`坐标2.1` 后紧跟下一个纯数字参数 `2.5`）
    const coordMatch = tok.match(/^(?:坐标|位置|pos)\s*[:=]?\s*(.+)$/i);
    if (coordMatch) {
      const xTry = parseMetricNumber(coordMatch[1], unitTracker);
      if (xTry.ok && idx + 1 < args.length) {
        const yTry = parseMetricNumber(args[idx + 1], unitTracker);
        if (yTry.ok) {
          item.x = xTry.value;
          item.y = yTry.value;
          idx++;
          continue;
        }
      }
    }

    const rotMatch = tok.match(/^(?:旋转|角度|rot_deg|rot)\s*[:=]?\s*([+-]?\d+(?:\.\d+)?)°?度?$/i);
    if (rotMatch) {
      item.rot_deg = Number(rotMatch[1]);
      continue;
    }

    const wMatch = tok.match(/^(?:宽度|宽|w)\s*[:=]?\s*(.+)$/i);
    if (wMatch) {
      const num = parseMetricNumber(wMatch[1], unitTracker);
      if (num.ok) item.width = num.value;
      continue;
    }
    const dMatch = tok.match(/^(?:深度|进深|深|d)\s*[:=]?\s*(.+)$/i);
    if (dMatch) {
      const num = parseMetricNumber(dMatch[1], unitTracker);
      if (num.ok) item.depth = num.value;
      continue;
    }
    const hMatch = tok.match(/^(?:高度|高|h)\s*[:=]?\s*(.+)$/i);
    if (hMatch) {
      const num = parseMetricNumber(hMatch[1], unitTracker);
      if (num.ok) item.height = num.value;
      continue;
    }
    const elevMatch = tok.match(/^(?:离地|安装高度|高挂)\s*[:=]?\s*(.+)$/i);
    if (elevMatch) {
      const num = parseMetricNumber(elevMatch[1], unitTracker);
      if (num.ok) item.elevation = num.value;
      continue;
    }

    const sizeTry = parseSizePair(tok, unitTracker);
    if (sizeTry.ok) {
      item.width = sizeTry.w;
      item.depth = sizeTry.d;
    }
  }

  // 若用户误把“落地窗”写在家具行，自动提升为该墙面 french_window 开口
  if (mappedPreset === '__OPENING_FRENCH_WINDOW__' || mappedPreset === '__OPENING_BAY_WINDOW__') {
    return {
      _promotedOpening: {
        type: mappedPreset === '__OPENING_BAY_WINDOW__' ? 'bay_window' : 'french_window',
        room: hostRoomName,
        wall: item.against || 'S',
        align: item.align || 'center',
        ...(item.width ? { width: item.width } : { width: 2.0 }),
        _line: lineNo
      }
    };
  }

  return item;
}

function parseCompactLightItem(itemText, hostRoomName, lineNo) {
  const m = itemText.match(/^([^(]+?)(?:\(([^)]*)\))?$/);
  const rawKind = (m ? m[1] : itemText).trim();
  const customName = m && m[2] ? m[2].trim() : '';
  const kind = normalizeLightKind(rawKind) || 'ceiling';
  return {
    room: hostRoomName,
    kind,
    ...(customName ? { name: customName } : {}),
    _line: lineNo
  };
}

/**
 * 阶段 3C：2 层扁平 YAML 解析器（兼容中英文键、行内数组/对象，严防 `on/off/yes/no/N/S/E/W` 误转布尔）。
 */
function parseYamlScalar(raw, unitTracker = null) {
  const s = raw.trim();
  if (!s) return '';
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevelCommas(inner).map((x) => parseYamlScalar(x, unitTracker));
  }
  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const pair of splitTopLevelCommas(inner)) {
      const cIdx = pair.indexOf(':');
      if (cIdx === -1) continue;
      const k = pair.slice(0, cIdx).trim().replace(/^["']|["']$/g, '');
      if (FORBIDDEN_PROTO_KEYS.has(k)) continue;
      obj[k] = parseYamlScalar(pair.slice(cIdx + 1), unitTracker);
    }
    return obj;
  }
  if (s === 'null' || s === '~') return null;
  if (/^true$/i.test(s)) return true;
  if (/^false$/i.test(s)) return false;
  // 严禁把 on / off / yes / no / y / n / N / S / E / W 转为布尔值！
  if (/^(?:on|off|yes|no|y|n)$/i.test(s)) {
    return s;
  }
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) {
    return Number(s);
  }
  const metricMatch = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(mm|毫米|cm|厘米|公分|m|米)$/i);
  if (metricMatch) {
    const parsed = parseMetricNumber(s, unitTracker);
    if (parsed.ok) return parsed.value;
  }
  return s;
}

function parseFlatYamlDocument(text, baseLine, unitTracker) {
  const lines = text.split('\n');
  const root = {};
  const errors = [];

  let currentSection = null; // 'rooms' | 'openings' | 'furniture' | 'lights' | 'curtains' | 'wall' | 'meta'
  let sectionIndent = 0;
  let currentItem = null;
  let itemIndent = -1;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = baseLine + idx;
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const indent = rawLine.match(/^\s*/)[0].replace(/\t/g, '  ').length;

    // 列表项 `- ...`
    if (trimmed.startsWith('- ') || trimmed === '-') {
      if (!currentSection || !Array.isArray(root[currentSection])) {
        errors.push({
          code: 'E_YAML_SYNTAX',
          line: lineNo,
          message: `第 ${lineNo} 行：列表项 "${trimmed}" 缺少所属的顶层列表字段（如 rooms: / openings: / furniture:）`
        });
        continue;
      }
      const afterDash = trimmed.slice(1).trim();
      itemIndent = indent;
      if (!afterDash) {
        currentItem = {};
        Object.defineProperty(currentItem, '_line', { value: lineNo, enumerable: false });
        root[currentSection].push(currentItem);
        continue;
      }
      if (afterDash.startsWith('{') && afterDash.endsWith('}')) {
        const inlineObj = parseYamlScalar(afterDash, unitTracker);
        Object.defineProperty(inlineObj, '_line', { value: lineNo, enumerable: false });
        root[currentSection].push(inlineObj);
        currentItem = inlineObj;
        continue;
      }
      const cIdx = afterDash.indexOf(':');
      if (cIdx !== -1) {
        const k = afterDash.slice(0, cIdx).trim().replace(/^["']|["']$/g, '');
        if (FORBIDDEN_PROTO_KEYS.has(k)) {
          errors.push({
            code: 'E_FORBIDDEN_KEY',
            line: lineNo,
            message: `第 ${lineNo} 行：禁止包含危险原型链键 "${k}"`
          });
          continue;
        }
        const vStr = afterDash.slice(cIdx + 1).trim();
        currentItem = { [k]: parseYamlScalar(vStr, unitTracker) };
        Object.defineProperty(currentItem, '_line', { value: lineNo, enumerable: false });
        root[currentSection].push(currentItem);
        continue;
      }
      root[currentSection].push(parseYamlScalar(afterDash, unitTracker));
      currentItem = null;
      continue;
    }

    const cIdx = trimmed.indexOf(':');
    if (cIdx === -1) {
      errors.push({
        code: 'E_YAML_SYNTAX',
        line: lineNo,
        message: `第 ${lineNo} 行：YAML 缺少冒号键值分隔符 ("${trimmed}")`
      });
      continue;
    }

    const rawKey = trimmed.slice(0, cIdx).trim().replace(/^["']|["']$/g, '');
    if (FORBIDDEN_PROTO_KEYS.has(rawKey)) {
      errors.push({
        code: 'E_FORBIDDEN_KEY',
        line: lineNo,
        message: `第 ${lineNo} 行：禁止包含危险原型链键 "${rawKey}"`
      });
      continue;
    }
    const valPart = trimmed.slice(cIdx + 1).trim();

    // 顶层键
    if (indent === 0 || currentSection === null || indent <= sectionIndent) {
      const normTop = normalizeFieldKey(rawKey);
      currentItem = null;
      itemIndent = -1;
      sectionIndent = indent;

      if (['rooms', 'openings', 'furniture', 'lights', 'curtains', 'ignore'].includes(normTop)) {
        currentSection = normTop;
        root[normTop] = valPart ? parseYamlScalar(valPart, unitTracker) : [];
      } else if (['wall', 'meta', 'calibration', 'source'].includes(normTop)) {
        currentSection = normTop;
        root[normTop] = valPart ? parseYamlScalar(valPart, unitTracker) : {};
      } else {
        currentSection = null;
        root[normTop] = parseYamlScalar(valPart, unitTracker);
      }
      continue;
    }

    // 缩进子键
    if (currentItem && indent > itemIndent) {
      currentItem[rawKey] = parseYamlScalar(valPart, unitTracker);
    } else if (currentSection && root[currentSection] && !Array.isArray(root[currentSection])) {
      root[currentSection][rawKey] = parseYamlScalar(valPart, unitTracker);
    } else if (currentSection === 'rooms' && Array.isArray(root.rooms) && !valPart) {
      // 兼容 `rooms:\n  客厅:\n    尺寸: 4.2x5.0` 字典式写法
      currentItem = { name: rawKey };
      Object.defineProperty(currentItem, '_line', { value: lineNo, enumerable: false });
      itemIndent = indent;
      root.rooms.push(currentItem);
    } else {
      errors.push({
        code: 'E_YAML_SYNTAX',
        line: lineNo,
        message: `第 ${lineNo} 行：缩进键值 "${trimmed}" 无法归属到有效区块`
      });
    }
  }

  return { ok: errors.length === 0, doc: root, errors };
}

/**
 * 阶段 4：字段别名归一、相对方位拓扑算术求值、未标单位毫米/厘米自动缩放、共享墙门洞智能匹配。
 */
function normalizeAndResolveTopology(rawObj, warnings, unitTracker, baseLine = 1) {
  const errors = [];
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
    return {
      ok: false,
      floorplan: null,
      errors: [{ code: 'E_INVALID_ROOT', line: baseLine, message: `第 ${baseLine} 行：户型根节点必须是对象` }]
    };
  }

  // 1. 归一顶层键
  const top = {};
  for (const [k, v] of Object.entries(rawObj)) {
    if (FORBIDDEN_PROTO_KEYS.has(k)) {
      errors.push({ code: 'E_FORBIDDEN_KEY', line: rawObj._line || baseLine, message: `禁止包含危险原型链键 "${k}"` });
      return { ok: false, floorplan: null, errors };
    }
    const nk = normalizeFieldKey(k);
    top[nk] = v;
  }

  const outDoc = {
    schema_version: '1.0',
    units: 'm'
  };

  if (top.meta && typeof top.meta === 'object' && !Array.isArray(top.meta)) {
    const m = {};
    for (const [mk, mv] of Object.entries(top.meta)) {
      const nmk = normalizeFieldKey(mk);
      if (['title', 'description', 'author'].includes(nmk) && mv !== undefined && mv !== null) {
        m[nmk] = String(mv);
      }
    }
    if (Object.keys(m).length > 0) outDoc.meta = m;
  }
  if (top.title !== undefined && top.title !== null) {
    outDoc.meta = { ...(outDoc.meta || {}), title: String(top.title) };
  }

  let explicitUnitScale = 1;
  let hasExplicitMeterUnits = false;
  if (typeof top.units === 'string') {
    const u = top.units.trim().toLowerCase();
    if (u === 'mm' || u === '毫米') {
      explicitUnitScale = 0.001;
      unitTracker.explicit = true;
      warnings.push('检测到单位为毫米 (mm)，已自动除以 1000 统一转换为米 (m)');
    } else if (u === 'cm' || u === '厘米' || u === '公分') {
      explicitUnitScale = 0.01;
      unitTracker.explicit = true;
      warnings.push('检测到单位为厘米 (cm)，已自动除以 100 统一转换为米 (m)');
    } else if (u === 'm' || u === '米' || u === 'meter' || u === 'meters') {
      hasExplicitMeterUnits = true;
    }
  }

  if (top.north_deg !== undefined && top.north_deg !== null) {
    const nd = parseMetricNumber(top.north_deg);
    outDoc.north_deg = nd.ok ? nd.value : top.north_deg;
  }

  if (top.calibration && typeof top.calibration === 'object' && !Array.isArray(top.calibration)) {
    outDoc.calibration = structuredClone(top.calibration);
  }
  if (top.source && typeof top.source === 'object' && !Array.isArray(top.source)) {
    outDoc.source = structuredClone(top.source);
  }
  if (Array.isArray(top.ignore)) {
    outDoc.ignore = top.ignore.map(String);
  }

  if (top.wall && typeof top.wall === 'object' && !Array.isArray(top.wall)) {
    const wOut = {};
    for (const [wk, wv] of Object.entries(top.wall)) {
      const nwk = normalizeFieldKey(wk);
      if (['height', 'cut_height', 'exterior_thickness', 'interior_thickness', 'baseboard_height'].includes(nwk)) {
        const parsed = parseMetricNumber(wv, unitTracker);
        wOut[nwk] = parsed.ok ? parsed.value : wv;
      } else if (nwk === 'color') {
        wOut.color = String(wv).trim();
      }
    }
    if (Object.keys(wOut).length > 0) outDoc.wall = wOut;
  }

  // 支持 `rooms` 为数组或 `{ "客厅": { ... } }` 字典
  let rawRoomsList = [];
  if (Array.isArray(top.rooms)) {
    rawRoomsList = top.rooms;
  } else if (top.rooms && typeof top.rooms === 'object') {
    for (const [rName, rVal] of Object.entries(top.rooms)) {
      if (rVal && typeof rVal === 'object' && !Array.isArray(rVal)) {
        rawRoomsList.push({ name: rName, ...rVal });
      }
    }
  }

  if (rawRoomsList.length === 0) {
    return {
      ok: false,
      floorplan: null,
      errors: [
        {
          code: 'E_EMPTY_ROOMS',
          line: rawObj._line || baseLine,
          message: `第 ${rawObj._line || baseLine} 行：未找到任何房间定义，请至少提供 1 个房间`
        }
      ]
    };
  }

  if (rawRoomsList.length > RUNTIME_LIMITS.MAX_ROOMS) {
    return {
      ok: false,
      floorplan: null,
      errors: [
        {
          code: 'E_TOO_MANY_ROOMS',
          line: baseLine,
          message: `房间数量 (${rawRoomsList.length}) 超过上限 ${RUNTIME_LIMITS.MAX_ROOMS}`
        }
      ]
    };
  }

  // 2. 预处理每个房间的名称、唯一 ID、尺寸与位置表达式
  const usedRoomIds = new Set();
  const roomRecords = [];
  const roomByLookup = new Map(); // 支持按 id 或中文 name 查找

  const nestedOpenings = [];
  const nestedFurniture = [];
  const nestedLights = [];

  for (let idx = 0; idx < rawRoomsList.length; idx++) {
    const rawR = rawRoomsList[idx];
    const lineNo = rawR?._line || baseLine;
    if (!rawR || typeof rawR !== 'object' || Array.isArray(rawR)) {
      errors.push({ code: 'E_INVALID_ROOM', line: lineNo, message: `第 ${lineNo} 行：房间定义必须是对象` });
      continue;
    }

    const nr = {};
    for (const [rk, rv] of Object.entries(rawR)) {
      nr[normalizeFieldKey(rk)] = rv;
    }

    const rawName = String(nr.name ?? nr.id ?? `房间${idx + 1}`).trim();
    const id =
      typeof nr.id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(nr.id.trim()) && !usedRoomIds.has(nr.id.trim())
        ? (usedRoomIds.add(nr.id.trim()), nr.id.trim())
        : roomNameToSlug(rawName, idx + 1, usedRoomIds);

    const type = nr.type ? inferRoomTypeFromName(String(nr.type)) : inferRoomTypeFromName(rawName);
    const floorFinish = nr.floor_finish ? normalizeFloorFinish(String(nr.floor_finish)) || String(nr.floor_finish) : undefined;

    // 兼容豆包把门窗/家具嵌套在 room 对象内部的情况
    if (Array.isArray(nr.openings)) {
      for (const op of nr.openings) {
        if (op && typeof op === 'object') nestedOpenings.push({ room: id, ...op });
      }
    }
    if (Array.isArray(nr.furniture)) {
      for (const f of nr.furniture) {
        if (typeof f === 'string') {
          const parsed = parseCompactFurnitureItem(f, id, lineNo, unitTracker);
          if (parsed._promotedOpening) nestedOpenings.push(parsed._promotedOpening);
          else nestedFurniture.push(parsed);
        } else if (f && typeof f === 'object') {
          nestedFurniture.push({ room: id, ...f });
        }
      }
    }
    if (Array.isArray(nr.lights)) {
      for (const l of nr.lights) {
        if (typeof l === 'string') nestedLights.push(parseCompactLightItem(l, id, lineNo));
        else if (l && typeof l === 'object') nestedLights.push({ room: id, ...l });
      }
    }

    let polygon = null;
    let rect = null;
    let size = null;
    let posSpec = null;

    if (Array.isArray(nr.polygon) && nr.polygon.length >= 3) {
      polygon = nr.polygon.map((pt) => {
        if (!Array.isArray(pt) || pt.length < 2) return pt;
        const px = parseMetricNumber(pt[0], unitTracker);
        const py = parseMetricNumber(pt[1], unitTracker);
        return [px.ok ? px.value : pt[0], py.ok ? py.value : pt[1]];
      });
    } else if (Array.isArray(nr.rect) && nr.rect.length === 4) {
      const nums = nr.rect.map((v) => {
        const p = parseMetricNumber(v, unitTracker);
        return p.ok ? p.value : v;
      });
      rect = nums;
      if (nums.every((v) => typeof v === 'number' && Number.isFinite(v))) {
        size = { w: nums[2], d: nums[3] };
        posSpec = { kind: 'abs', x: nums[0], y: nums[1] };
      }
    } else {
      if (nr.size !== undefined) {
        const sp = parseSizePair(nr.size, unitTracker);
        if (sp.ok) {
          size = { w: sp.w, d: sp.d };
        } else {
          errors.push({
            code: 'E_INVALID_ROOM_SIZE',
            line: lineNo,
            message: `第 ${lineNo} 行：[${rawName}] 尺寸 "${nr.size}" 格式无效，请写成 "尺寸: 4.2x5.0"`
          });
        }
      } else if (nr.width !== undefined && nr.depth !== undefined) {
        const pw = parseMetricNumber(nr.width, unitTracker);
        const pd = parseMetricNumber(nr.depth, unitTracker);
        if (pw.ok && pd.ok) size = { w: pw.value, d: pd.value };
      }

      if (nr.pos !== undefined) {
        posSpec = parsePositionSpec(nr.pos, unitTracker);
        if (!posSpec || posSpec.kind === 'invalid') {
          errors.push({
            code: 'E_INVALID_ROOM_POS',
            line: lineNo,
            message: `第 ${lineNo} 行：[${rawName}] 位置 "${nr.pos}" 无法识别，请写 "位置: 0, 0" 或 "位置: 客厅东侧"`
          });
        }
      } else if (nr.x !== undefined && nr.y !== undefined) {
        const px = parseMetricNumber(nr.x, unitTracker);
        const py = parseMetricNumber(nr.y, unitTracker);
        if (px.ok && py.ok) posSpec = { kind: 'abs', x: px.value, y: py.value };
      } else if (idx === 0 && size) {
        posSpec = { kind: 'abs', x: 0, y: 0 };
      }

      if (!size && !polygon && !rect) {
        errors.push({
          code: 'E_MISSING_ROOM_SIZE',
          line: lineNo,
          message: `第 ${lineNo} 行：[${rawName}] 缺少尺寸定义，请补充 "尺寸: 4.2x5.0"`
        });
      }
      if (!posSpec && size) {
        errors.push({
          code: 'E_MISSING_ROOM_POS',
          line: lineNo,
          message: `第 ${lineNo} 行：[${rawName}] 缺少位置定义，请补充 "位置: 0, 0" 或 "位置: 客厅东侧"`
        });
      }
    }

    const rec = {
      idx,
      id,
      name: rawName,
      type,
      floor_finish: floorFinish,
      declared_area: nr.declared_area !== undefined ? Number(nr.declared_area) : undefined,
      sill_height: nr.sill_height !== undefined ? Number(nr.sill_height) : undefined,
      curves: nr.curves,
      arc: nr.arc,
      level: nr.level,
      polygon,
      rect,
      size,
      posSpec,
      resolvedBounds: null,
      lineNo
    };

    if (polygon && polygon.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
      const b = computeBounds2D(polygon);
      rec.resolvedBounds = { x: b.minX, y: b.minY, w: b.width, d: b.height };
    }

    roomRecords.push(rec);
    roomByLookup.set(id, rec);
    roomByLookup.set(id.toLowerCase(), rec);
    if (!roomByLookup.has(rawName)) {
      roomByLookup.set(rawName, rec);
    }
  }

  if (errors.length > 0) {
    return { ok: false, floorplan: null, errors };
  }

  // 3. 相对方位算术拓扑求值（DFS 检测循环依赖与未定义参考房间）
  const visitState = new Map(); // rec.id -> 0 | 1 | 2

  function resolveRoomBounds(rec, chain = []) {
    const state = visitState.get(rec.id) || 0;
    if (state === 2) return true;
    if (state === 1) {
      const cycleNames = [...chain.map((r) => r.name), rec.name].join(' -> ');
      const firstInCycle = chain[0] || rec;
      errors.push({
        code: 'E_CIRCULAR_ROOM_REF',
        line: rec.lineNo,
        message: `第 ${rec.lineNo} 行：[${rec.name}] 相对位置存在循环引用（${cycleNames}），请将 [${firstInCycle.name}] 改为绝对坐标 "位置: 0, 0"`
      });
      return false;
    }

    if (rec.resolvedBounds) {
      visitState.set(rec.id, 2);
      return true;
    }

    if (rec.posSpec?.kind === 'abs' && rec.size) {
      rec.resolvedBounds = {
        x: rec.posSpec.x,
        y: rec.posSpec.y,
        w: rec.size.w,
        d: rec.size.d
      };
      rec.rect = [
        Number(rec.posSpec.x.toFixed(4)),
        Number(rec.posSpec.y.toFixed(4)),
        Number(rec.size.w.toFixed(4)),
        Number(rec.size.d.toFixed(4))
      ];
      visitState.set(rec.id, 2);
      return true;
    }

    if (rec.posSpec?.kind === 'rel' && rec.size) {
      const refKey = rec.posSpec.refRoom;
      const refRec = roomByLookup.get(refKey) || roomByLookup.get(refKey.toLowerCase());
      if (!refRec) {
        errors.push({
          code: 'E_UNKNOWN_REF_ROOM',
          line: rec.lineNo,
          message: `第 ${rec.lineNo} 行：[${rec.name}] 引用了未定义的参考房间 "${refKey}"，请先定义 [${refKey}] 或改用绝对坐标 "位置: 0, 0"`
        });
        return false;
      }

      visitState.set(rec.id, 1);
      const okRef = resolveRoomBounds(refRec, [...chain, rec]);
      if (!okRef) return false;

      const rb = refRec.resolvedBounds;
      const { w, d } = rec.size;
      const { dir, modifier } = rec.posSpec;
      const coords = computeRelativeRoomCoords(rb, w, d, dir, modifier);

      rec.resolvedBounds = { x: coords.x, y: coords.y, w, d };
      rec.rect = [
        Number(coords.x.toFixed(4)),
        Number(coords.y.toFixed(4)),
        Number(w.toFixed(4)),
        Number(d.toFixed(4))
      ];
      visitState.set(rec.id, 2);
      return true;
    }

    visitState.set(rec.id, 2);
    return true;
  }

  for (const rec of roomRecords) {
    resolveRoomBounds(rec, []);
  }
  if (errors.length > 0) {
    return { ok: false, floorplan: null, errors };
  }

  // 4. 未写单位时的毫米 / 厘米自动探测与全局缩放
  let globalScale = explicitUnitScale;
  if (globalScale === 1 && !outDoc.calibration) {
    let maxRoomSpan = 0;
    for (const rec of roomRecords) {
      if (rec.resolvedBounds) {
        maxRoomSpan = Math.max(maxRoomSpan, Math.abs(rec.resolvedBounds.w), Math.abs(rec.resolvedBounds.d));
      }
    }
    if (!unitTracker.explicit) {
      if (maxRoomSpan >= 1000) {
        globalScale = 0.001;
        warnings.push(`检测到未标单位的大数值房间尺寸 (${maxRoomSpan})，已自动按毫米 (mm ÷ 1000) 归一化为米`);
      } else if (maxRoomSpan > 30 && (!hasExplicitMeterUnits || maxRoomSpan > 60)) {
        globalScale = 0.01;
        warnings.push(`检测到未标单位的房间尺寸 (${maxRoomSpan})，已自动按厘米 (cm ÷ 100) 归一化为米`);
      }
    }
  }

  if (globalScale !== 1) {
    for (const rec of roomRecords) {
      if (rec.rect) {
        rec.rect = rec.rect.map((v) => Number((v * globalScale).toFixed(4)));
      }
      if (rec.polygon) {
        rec.polygon = rec.polygon.map((pt) =>
          Array.isArray(pt) ? [Number((pt[0] * globalScale).toFixed(4)), Number((pt[1] * globalScale).toFixed(4))] : pt
        );
      }
      if (rec.resolvedBounds) {
        rec.resolvedBounds = {
          x: Number((rec.resolvedBounds.x * globalScale).toFixed(4)),
          y: Number((rec.resolvedBounds.y * globalScale).toFixed(4)),
          w: Number((rec.resolvedBounds.w * globalScale).toFixed(4)),
          d: Number((rec.resolvedBounds.d * globalScale).toFixed(4))
        };
      }
      if (typeof rec.sill_height === 'number' && rec.sill_height > 5) {
        rec.sill_height = Number((rec.sill_height * globalScale).toFixed(4));
      }
    }
    if (outDoc.wall) {
      for (const k of ['height', 'cut_height', 'exterior_thickness', 'interior_thickness', 'baseboard_height']) {
        if (typeof outDoc.wall[k] === 'number' && outDoc.wall[k] > 10) {
          outDoc.wall[k] = Number((outDoc.wall[k] * globalScale).toFixed(4));
        }
      }
    }
  }

  // 构建临时多边形以便进行硬重叠检测（带精确行号与目标坐标建议）和门窗共享墙智能推断
  const tempRoomsForWalls = [];
  outDoc.rooms = roomRecords.map((rec) => {
    const rObj = {
      id: rec.id,
      name: rec.name,
      type: rec.type
    };
    if (rec.polygon) {
      rObj.polygon = rec.polygon;
      tempRoomsForWalls.push({ id: rec.id, name: rec.name, polygon: rec.polygon, bounds: rec.resolvedBounds, lineNo: rec.lineNo });
    } else if (rec.rect) {
      rObj.rect = rec.rect;
      const [rx, ry, rw, rd] = rec.rect;
      const poly = [
        [rx, ry],
        [rx + rw, ry],
        [rx + rw, ry + rd],
        [rx, ry + rd]
      ];
      tempRoomsForWalls.push({ id: rec.id, name: rec.name, polygon: poly, bounds: { x: rx, y: ry, w: rw, d: rd }, lineNo: rec.lineNo });
    }
    if (rec.floor_finish !== undefined) rObj.floor_finish = rec.floor_finish;
    if (rec.declared_area !== undefined && Number.isFinite(rec.declared_area)) rObj.declared_area = rec.declared_area;
    if (rec.sill_height !== undefined && Number.isFinite(rec.sill_height)) rObj.sill_height = rec.sill_height;
    if (rec.curves) rObj.curves = rec.curves;
    if (rec.arc) rObj.arc = rec.arc;
    if (rec.level !== undefined) rObj.level = rec.level;
    return rObj;
  });

  // 检测明显房间重叠（排除 <= 0.05m 微重叠，因为微重叠由 autoFix 自动吸附）
  for (let i = 0; i < tempRoomsForWalls.length; i++) {
    for (let j = i + 1; j < tempRoomsForWalls.length; j++) {
      const rA = tempRoomsForWalls[i];
      const rB = tempRoomsForWalls[j];
      const area = polygonsIntersectionArea(rA.polygon, rB.polygon);
      if (area <= 0.02) continue;

      const bA = rA.bounds;
      const bB = rB.bounds;
      const overlapX = bA && bB ? Math.min(bA.x + bA.w, bB.x + bB.w) - Math.max(bA.x, bB.x) : 1;
      const overlapY = bA && bB ? Math.min(bA.y + bA.d, bB.y + bB.d) - Math.max(bA.y, bB.y) : 1;
      // 若某一方向重叠 <= 0.055m，属于微重叠可被 validateFloorplanCore(autoFix: true) 吸附修复
      if (Math.min(overlapX, overlapY) <= 0.055) continue;

      const sugX = bA ? fmtNum(bA.x + bA.w) : '0';
      const sugY = bA ? fmtNum(bA.y) : '0';
      errors.push({
        code: 'E_ROOM_OVERLAP',
        line: rB.lineNo,
        message: `第 ${rB.lineNo} 行：[${rB.name}] 与 [${rA.name}] 重叠 ${area.toFixed(2)}m²，请将 [${rB.name}] 改为 "位置: ${sugX}, ${sugY}"（即 ${rA.name}东侧）`
      });
    }
  }

  const { segments: extractedSegs } = extractWallSegments(
    tempRoomsForWalls.filter((r) => Array.isArray(r.polygon) && r.polygon.length >= 3),
    outDoc.wall || {}
  );

  const resolveRoomIdRef = (ref) => {
    if (typeof ref !== 'string') return ref;
    const t = ref.trim();
    if (/^(?:outside|室外|外部|户外)$/i.test(t)) return 'outside';
    const hit = roomByLookup.get(t) || roomByLookup.get(t.toLowerCase());
    return hit ? hit.id : t;
  };

  // 5. 归一门窗开口并解析墙内偏移与共享内墙连接关系
  const allRawOpenings = [...(Array.isArray(top.openings) ? top.openings : []), ...nestedOpenings];
  if (allRawOpenings.length > RUNTIME_LIMITS.MAX_OPENINGS) {
    errors.push({
      code: 'E_TOO_MANY_OPENINGS',
      line: baseLine,
      message: `门窗数量 (${allRawOpenings.length}) 超过上限 ${RUNTIME_LIMITS.MAX_OPENINGS}`
    });
    return { ok: false, floorplan: null, errors };
  }

  const finalOpenings = [];
  const placedDoorsWorldCenters = [];

  for (let idx = 0; idx < allRawOpenings.length; idx++) {
    const rawOp = allRawOpenings[idx];
    const lineNo = rawOp?._line || baseLine;
    if (!rawOp || typeof rawOp !== 'object' || Array.isArray(rawOp)) continue;

    const nop = {};
    for (const [okKey, ov] of Object.entries(rawOp)) {
      if (okKey.startsWith('_')) {
        nop[okKey] = ov;
      } else {
        const nk = normalizeFieldKey(okKey);
        nop[nk === 'rooms' ? 'room' : nk] = ov;
      }
    }

    const opType = normalizeOpeningType(String(nop.type || '')) || String(nop.type || '');
    const isDoorLike = opType === 'door' || opType === 'sliding' || opType === 'open';
    const hostRoomId = nop.room ? resolveRoomIdRef(String(nop.room)) : null;
    const wallDir = nop.wall ? normalizeCardinal(String(nop.wall)) || String(nop.wall) : null;

    let width = nop.width;
    if (width !== undefined && width !== null && width !== 'full') {
      const pw = parseMetricNumber(width, unitTracker);
      width = pw.ok ? pw.value : width;
      if (typeof width === 'number' && globalScale !== 1 && width > 15) {
        width = Number((width * globalScale).toFixed(4));
      }
    }

    const scaleOptionalLen = (val, threshold = 10) => {
      if (val === undefined || val === null) return undefined;
      const p = parseMetricNumber(val, unitTracker);
      let num = p.ok ? p.value : val;
      if (typeof num === 'number' && globalScale !== 1 && num > threshold) {
        num = Number((num * globalScale).toFixed(4));
      }
      return num;
    };

    const height = scaleOptionalLen(nop.height, 10);
    const sill = scaleOptionalLen(nop.sill, 10);
    let explicitOffset = scaleOptionalLen(nop.offset, 15);
    let offsetM = scaleOptionalLen(nop.offset_m, 15);

    let align = nop.align;
    if (typeof align === 'string') {
      const al = align.trim().toLowerCase();
      if (['居中', '中间', '正中', 'center'].includes(al)) align = 'center';
      else if (['靠左', '左', '左对齐', 'left'].includes(al)) align = 'left';
      else if (['靠右', '右', '右对齐', 'right'].includes(al)) align = 'right';
      else if (['靠北', '北端', '靠南', '南端', '靠西', '西端', '靠东', '东端'].includes(al)) {
        nop._wallEndAlign = normalizeCardinal(al.replace(/端$/, ''));
        align = undefined;
      }
    }

    const outOp = {
      ...(nop.id ? { id: String(nop.id) } : {}),
      type: opType
    };
    if (width !== undefined) outOp.width = width;
    if (height !== undefined) outOp.height = height;
    if (sill !== undefined) outOp.sill = sill;
    if (nop.edge !== undefined) outOp.edge = nop.edge;
    if (nop.wall_index !== undefined) outOp.wall_index = nop.wall_index;
    if (nop.swing !== undefined) outOp.swing = nop.swing;
    if (nop.swing_into !== undefined) outOp.swing_into = resolveRoomIdRef(nop.swing_into);
    if (nop.hinge_side !== undefined) outOp.hinge_side = nop.hinge_side;

    let between = Array.isArray(nop.between)
      ? nop.between.map((r) => resolveRoomIdRef(String(r)))
      : nop._targetRoom && hostRoomId
        ? [hostRoomId, resolveRoomIdRef(nop._targetRoom)]
        : null;

    // 根据房间墙段几何精确解析 `_wallEndAlign` / `_centerShift` / `_distFromEnd` 与单房门对应的邻接房间
    const effW = typeof width === 'number' && Number.isFinite(width) ? width : isDoorLike ? 0.9 : 1.5;
    const hostRoomMeta = tempRoomsForWalls.find((r) => r.id === hostRoomId);

    if (hostRoomMeta && wallDir && ['N', 'S', 'E', 'W'].includes(wallDir)) {
      const matchingEdgeSegs = findRoomWallSegmentsByDir(hostRoomMeta, wallDir, extractedSegs);

      // 计算沿房间该侧整面墙的自然阅读轴目标中心坐标
      const hostEdge = findPrimaryRoomEdgeByDir(hostRoomMeta.polygon, wallDir);
      if (hostEdge) {
        const edgeLen = hostEdge.len;
        if (typeof width === 'number' && width > edgeLen + 0.15) {
          const maxValidW = fmtNum(Math.max(0.4, edgeLen - 0.2));
          const midX = fmtNum((hostEdge.startPt[0] + hostEdge.endPt[0]) * 0.5);
          const midY = fmtNum((hostEdge.startPt[1] + hostEdge.endPt[1]) * 0.5);
          errors.push({
            code: 'E_OPENING_OUT_OF_EDGE',
            line: lineNo,
            message: `第 ${lineNo} 行：[${hostRoomMeta.name}]${CARDINAL_TO_CN[wallDir]}墙${OPENING_TYPE_TO_CN[opType] || '洞口'}宽 ${width}m 超出墙长 ${fmtNum(edgeLen)}m，请改为 "宽${maxValidW}"（墙中心坐标 ${midX}, ${midY}）`
          });
        }

        let desiredOffsetOnEdge = null;
        if (nop._centerShift) {
          const shiftAmt =
            globalScale !== 1 && Math.abs(nop._centerShift.amount) > 15
              ? nop._centerShift.amount * globalScale
              : nop._centerShift.amount;
          const sign = getNaturalAxisSign(wallDir, nop._centerShift.dir);
          desiredOffsetOnEdge = (edgeLen - effW) * 0.5 + sign * shiftAmt;
        } else if (nop._distFromEnd) {
          const dAmt =
            globalScale !== 1 && nop._distFromEnd.amount > 15
              ? nop._distFromEnd.amount * globalScale
              : nop._distFromEnd.amount;
          const sign = getNaturalAxisSign(wallDir, nop._distFromEnd.dir);
          desiredOffsetOnEdge = sign < 0 ? dAmt : edgeLen - effW - dAmt;
        } else if (nop._wallEndAlign) {
          const sign = getNaturalAxisSign(wallDir, nop._wallEndAlign);
          align = sign <= 0 ? 'left' : 'right';
        }

        if (isDoorLike) {
          const probeT = desiredOffsetOnEdge !== null ? desiredOffsetOnEdge + effW * 0.5 : edgeLen * 0.5;
          const probePt = [
            hostEdge.startPt[0] + hostEdge.tangent[0] * probeT,
            hostEdge.startPt[1] + hostEdge.tangent[1] * probeT
          ];

          let chosenSeg = null;
          if (!between) {
            const candidatePool = nop._forceOutside
              ? matchingEdgeSegs.filter((s) => s.kind === 'exterior')
              : matchingEdgeSegs;
            chosenSeg = selectBestSegmentForPoint(candidatePool, probePt);
            if (!chosenSeg && matchingEdgeSegs.length > 0) {
              chosenSeg = selectBestSegmentForPoint(matchingEdgeSegs, probePt);
            }
            if (chosenSeg) {
              const otherRoom =
                chosenSeg.kind === 'exterior'
                  ? 'outside'
                  : chosenSeg.roomA === hostRoomId
                    ? chosenSeg.roomB
                    : chosenSeg.roomA;
              between = [hostRoomId, otherRoom];
            } else {
              between = [hostRoomId, 'outside'];
            }
          } else {
            const targetB = between[1];
            const pairSegs =
              targetB === 'outside'
                ? matchingEdgeSegs.filter((s) => s.kind === 'exterior')
                : matchingEdgeSegs.filter(
                    (s) =>
                      s.kind === 'interior' &&
                      ((s.roomA === between[0] && s.roomB === targetB) ||
                        (s.roomA === targetB && s.roomB === between[0]))
                  );
            chosenSeg = selectBestSegmentForPoint(pairSegs, probePt);
          }

          if (chosenSeg && desiredOffsetOnEdge !== null) {
            const worldStart = [
              hostEdge.startPt[0] + hostEdge.tangent[0] * desiredOffsetOnEdge,
              hostEdge.startPt[1] + hostEdge.tangent[1] * desiredOffsetOnEdge
            ];
            const projOnSeg =
              (worldStart[0] - chosenSeg.p0[0]) * chosenSeg.dir[0] +
              (worldStart[1] - chosenSeg.p0[1]) * chosenSeg.dir[1];
            explicitOffset = snap5cm(
              Math.max(0.05, Math.min(Math.max(0.05, chosenSeg.length - effW - 0.05), projOnSeg))
            );
          }
        } else if (!isDoorLike && desiredOffsetOnEdge !== null) {
          const extSegs = matchingEdgeSegs.filter((s) => s.kind === 'exterior');
          const probePt = [
            hostEdge.startPt[0] + hostEdge.tangent[0] * (desiredOffsetOnEdge + effW * 0.5),
            hostEdge.startPt[1] + hostEdge.tangent[1] * (desiredOffsetOnEdge + effW * 0.5)
          ];
          const chosenExt = selectBestSegmentForPoint(extSegs, probePt);
          if (chosenExt) {
            const worldStart = [
              hostEdge.startPt[0] + hostEdge.tangent[0] * desiredOffsetOnEdge,
              hostEdge.startPt[1] + hostEdge.tangent[1] * desiredOffsetOnEdge
            ];
            const projOnSeg =
              (worldStart[0] - chosenExt.p0[0]) * chosenExt.dir[0] +
              (worldStart[1] - chosenExt.p0[1]) * chosenExt.dir[1];
            explicitOffset = snap5cm(Math.max(0.05, Math.min(Math.max(0.05, chosenExt.length - effW - 0.05), projOnSeg)));
          }
        }
      }
    }

    if (isDoorLike) {
      if (between) {
        outOp.between = between;
        if (wallDir && between[1] === 'outside') outOp.wall = wallDir;
      } else if (hostRoomId) {
        outOp.room = hostRoomId;
        if (wallDir) outOp.wall = wallDir;
      }
    } else {
      if (hostRoomId) outOp.room = hostRoomId;
      if (wallDir) outOp.wall = wallDir;
    }

    if (explicitOffset !== undefined) {
      outOp.offset = explicitOffset;
    } else {
      if (align !== undefined) outOp.align = align;
      if (offsetM !== undefined) outOp.offset_m = offsetM;
    }

    // 去重两相邻房间各自重复声明的同一扇共享门
    if (isDoorLike && Array.isArray(outOp.between) && outOp.between[1] !== 'outside') {
      const [aId, bId] = outOp.between;
      const sharedSeg = extractedSegs.find(
        (s) =>
          s.kind === 'interior' &&
          ((s.roomA === aId && s.roomB === bId) || (s.roomA === bId && s.roomB === aId))
      );
      if (sharedSeg) {
        const estOff =
          typeof outOp.offset === 'number' ? outOp.offset : Math.max(0, (sharedSeg.length - effW) * 0.5);
        const cx = sharedSeg.p0[0] + sharedSeg.dir[0] * (estOff + effW * 0.5);
        const cy = sharedSeg.p0[1] + sharedSeg.dir[1] * (estOff + effW * 0.5);
        const pairKey = aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
        const dup = placedDoorsWorldCenters.find(
          (prev) => prev.pairKey === pairKey && Math.hypot(prev.cx - cx, prev.cy - cy) < 0.25
        );
        if (dup) {
          warnings.push(`已自动合并 ${aId} 与 ${bId} 之间重复声明的同一扇门`);
          continue;
        }
        placedDoorsWorldCenters.push({ pairKey, cx, cy });
      }
    }

    finalOpenings.push(outOp);
  }

  outDoc.openings = finalOpenings;

  // 6. 归一家具
  const allRawFurniture = [...(Array.isArray(top.furniture) ? top.furniture : []), ...nestedFurniture];
  if (allRawFurniture.length > RUNTIME_LIMITS.MAX_FURNITURE) {
    errors.push({
      code: 'E_TOO_MANY_FURNITURE',
      line: baseLine,
      message: `家具数量 (${allRawFurniture.length}) 超过上限 ${RUNTIME_LIMITS.MAX_FURNITURE}`
    });
    return { ok: false, floorplan: null, errors };
  }

  const finalFurniture = [];
  for (const rawF of allRawFurniture) {
    const lineNo = rawF?._line || baseLine;
    if (!rawF || typeof rawF !== 'object' || Array.isArray(rawF)) continue;
    const nf = {};
    for (const [fk, fv] of Object.entries(rawF)) {
      if (fk.startsWith('_')) nf[fk] = fv;
      else {
        const nk = normalizeFieldKey(fk);
        nf[nk === 'rooms' ? 'room' : nk] = fv;
      }
    }

    const rawPresetStr = String(nf.preset ?? nf.type ?? nf.name ?? '').trim();
    const mappedPreset = normalizeFurniturePreset(rawPresetStr);
    const roomId = nf.room ? resolveRoomIdRef(String(nf.room)) : roomRecords[0]?.id;

    if (mappedPreset === '__OPENING_FRENCH_WINDOW__' || mappedPreset === '__OPENING_BAY_WINDOW__') {
      outDoc.openings.push({
        type: mappedPreset === '__OPENING_BAY_WINDOW__' ? 'bay_window' : 'french_window',
        room: roomId,
        wall: (nf.against && normalizeCardinal(String(nf.against))) || 'S',
        width: typeof nf.width === 'number' ? nf.width : 2.0
      });
      warnings.push(`第 ${lineNo} 行：已自动将家具列表中的 "${rawPresetStr}" 转为窗户开口`);
      continue;
    }

    const preset = mappedPreset || rawPresetStr;
    if (!Object.hasOwn(FURNITURE_DEFAULTS, preset)) {
      errors.push({
        code: 'E_UNKNOWN_FURNITURE_PRESET',
        line: lineNo,
        message: `第 ${lineNo} 行：未知的家具名称 "${rawPresetStr}"，可改用：三人沙发、电视柜、茶几、双人床、单人床、通顶衣柜、书桌、餐桌、橱柜、冰箱、洗衣机、马桶、洗手台、淋浴、挂机空调、柜机空调`
      });
      continue;
    }

    const fOut = {
      ...(nf.id ? { id: String(nf.id) } : {}),
      preset,
      room: roomId
    };

    const against = nf.against ? normalizeCardinal(String(nf.against)) || String(nf.against) : undefined;
    const facing = nf.facing ? normalizeCardinal(String(nf.facing)) || String(nf.facing) : undefined;
    if (against) fOut.against = against;
    if (facing) fOut.facing = facing;

    if (nf._wallEndAlign && against) {
      const sign = getNaturalAxisSign(against, nf._wallEndAlign);
      fOut.align = sign <= 0 ? 'left' : 'right';
    } else if (nf.align !== undefined) {
      const al = String(nf.align).trim().toLowerCase();
      if (['居中', '中间', 'center'].includes(al)) fOut.align = 'center';
      else if (['靠左', '左', 'left'].includes(al)) fOut.align = 'left';
      else if (['靠右', '右', 'right'].includes(al)) fOut.align = 'right';
      else if (against && ['靠北', '北', '靠南', '南', '靠西', '西', '靠东', '东'].includes(al)) {
        const cDir = normalizeCardinal(al);
        const sign = getNaturalAxisSign(against, cDir);
        fOut.align = sign <= 0 ? 'left' : 'right';
      } else {
        fOut.align = String(nf.align);
      }
    }

    if (nf._centerShift && against) {
      const sign = getNaturalAxisSign(against, nf._centerShift.dir);
      let amt = nf._centerShift.amount;
      if (globalScale !== 1 && Math.abs(amt) > 15) amt *= globalScale;
      fOut.align = 'center';
      fOut.offset_m = Number((sign * amt).toFixed(4));
    } else if (nf.offset_m !== undefined) {
      const p = parseMetricNumber(nf.offset_m, unitTracker);
      fOut.offset_m = p.ok ? (globalScale !== 1 && Math.abs(p.value) > 15 ? p.value * globalScale : p.value) : nf.offset_m;
    }

    for (const dimKey of ['x', 'y', 'width', 'depth', 'height', 'elevation', 'elevation_m']) {
      if (nf[dimKey] !== undefined && nf[dimKey] !== null) {
        const p = parseMetricNumber(nf[dimKey], unitTracker);
        let v = p.ok ? p.value : nf[dimKey];
        if (typeof v === 'number' && globalScale !== 1 && (dimKey === 'x' || dimKey === 'y' || Math.abs(v) > 15)) {
          v = Number((v * globalScale).toFixed(4));
        }
        fOut[dimKey] = v;
      }
    }

    if (nf.size !== undefined && fOut.width === undefined && fOut.depth === undefined) {
      const sp = parseSizePair(nf.size, unitTracker);
      if (sp.ok) {
        fOut.width = globalScale !== 1 && sp.w > 15 ? Number((sp.w * globalScale).toFixed(4)) : sp.w;
        fOut.depth = globalScale !== 1 && sp.d > 15 ? Number((sp.d * globalScale).toFixed(4)) : sp.d;
      }
    }

    if (nf.rot_deg !== undefined && nf.rot_deg !== null) {
      const p = parseMetricNumber(nf.rot_deg);
      fOut.rot_deg = p.ok ? p.value : nf.rot_deg;
    }
    if (typeof nf.mirror === 'boolean') {
      fOut.mirror = nf.mirror;
    }

    finalFurniture.push(fOut);
  }
  outDoc.furniture = finalFurniture;

  // 7. 归一灯光与窗帘
  const allRawLights = [...(Array.isArray(top.lights) ? top.lights : []), ...nestedLights];
  if (allRawLights.length > 0) {
    outDoc.lights = allRawLights
      .filter((l) => l && typeof l === 'object' && !Array.isArray(l))
      .map((rawL) => {
        const nl = {};
        for (const [lk, lv] of Object.entries(rawL)) {
          if (!lk.startsWith('_')) {
            const nk = normalizeFieldKey(lk);
            nl[nk === 'rooms' ? 'room' : nk] = lv;
          }
        }
        const kind = normalizeLightKind(String(nl.kind ?? nl.type ?? 'ceiling')) || String(nl.kind || 'ceiling');
        const room = nl.room ? resolveRoomIdRef(String(nl.room)) : roomRecords[0]?.id;
        const lOut = {
          ...(nl.id ? { id: String(nl.id) } : {}),
          ...(nl.name ? { name: String(nl.name) } : {}),
          room,
          kind
        };
        if (Array.isArray(nl.position)) {
          lOut.position = nl.position.map((v) =>
            typeof v === 'number' && globalScale !== 1 && Math.abs(v) > 15 ? Number((v * globalScale).toFixed(4)) : v
          );
        }
        for (const k of ['target', 'span', 'kelvin', 'intensity', 'range', 'angle', 'bounce']) {
          if (nl[k] !== undefined) lOut[k] = nl[k];
        }
        return lOut;
      });
  }

  if (Array.isArray(top.curtains) && top.curtains.length > 0) {
    outDoc.curtains = top.curtains
      .filter((c) => c && typeof c === 'object' && !Array.isArray(c))
      .map((rawC) => {
        const nc = {};
        for (const [ck, cv] of Object.entries(rawC)) {
          nc[normalizeFieldKey(ck)] = cv;
        }
        return {
          ...nc,
          room: nc.room ? resolveRoomIdRef(String(nc.room)) : roomRecords[0]?.id
        };
      });
  }

  if (errors.length > 0) {
    return { ok: false, floorplan: null, errors };
  }

  return { ok: true, floorplan: outDoc, errors: [] };
}

/**
 * 相对方位坐标算术铁律：
 *   +X = 东(E)，-X = 西(W)，-Y = 北(N)，+Y = 南(S)
 */
function computeRelativeRoomCoords(ref, w, d, dir, modifier = '') {
  let alignMode = '';
  let shiftX = 0;
  let shiftY = 0;

  if (modifier) {
    if (/东对齐|靠东|右对齐/.test(modifier)) alignMode = 'E';
    else if (/西对齐|靠西|左对齐/.test(modifier)) alignMode = 'W';
    else if (/南对齐|靠南|底对齐/.test(modifier)) alignMode = 'S';
    else if (/北对齐|靠北|顶对齐/.test(modifier)) alignMode = 'N';
    else if (/居中|中间|center/i.test(modifier)) alignMode = 'CENTER';

    const mEast = modifier.match(/偏东\s*([+-]?\d+(?:\.\d+)?)/);
    if (mEast) shiftX += Number(mEast[1]);
    const mWest = modifier.match(/偏西\s*([+-]?\d+(?:\.\d+)?)/);
    if (mWest) shiftX -= Number(mWest[1]);
    const mSouth = modifier.match(/偏南\s*([+-]?\d+(?:\.\d+)?)/);
    if (mSouth) shiftY += Number(mSouth[1]);
    const mNorth = modifier.match(/偏北\s*([+-]?\d+(?:\.\d+)?)/);
    if (mNorth) shiftY -= Number(mNorth[1]);
  }

  let x = ref.x;
  let y = ref.y;

  if (dir === 'E') {
    x = ref.x + ref.w;
    if (alignMode === 'S') y = ref.y + ref.d - d;
    else if (alignMode === 'CENTER') y = ref.y + (ref.d - d) * 0.5;
    else y = ref.y; // 默认北对齐
  } else if (dir === 'W') {
    x = ref.x - w;
    if (alignMode === 'S') y = ref.y + ref.d - d;
    else if (alignMode === 'CENTER') y = ref.y + (ref.d - d) * 0.5;
    else y = ref.y; // 默认北对齐
  } else if (dir === 'S') {
    y = ref.y + ref.d;
    if (alignMode === 'E') x = ref.x + ref.w - w;
    else if (alignMode === 'CENTER') x = ref.x + (ref.w - w) * 0.5;
    else x = ref.x; // 默认西对齐
  } else if (dir === 'N') {
    y = ref.y - d;
    if (alignMode === 'E') x = ref.x + ref.w - w;
    else if (alignMode === 'CENTER') x = ref.x + (ref.w - w) * 0.5;
    else x = ref.x; // 默认西对齐
  }

  return {
    x: Number((x + shiftX).toFixed(4)),
    y: Number((y + shiftY).toFixed(4))
  };
}

/**
 * 水平墙（N/S）自然轴为 西(-1) -> 东(+1)；竖直墙（E/W）自然轴为 北(-1) -> 南(+1)。
 */
function getNaturalAxisSign(wallDir, shiftDir) {
  if (wallDir === 'N' || wallDir === 'S') {
    return shiftDir === 'W' ? -1 : 1;
  }
  return shiftDir === 'N' ? -1 : 1;
}

function findPrimaryRoomEdgeByDir(poly, wallDir) {
  let best = null;
  for (let e = 0; e < poly.length; e++) {
    const p0 = poly[e];
    const p1 = poly[(e + 1) % poly.length];
    const len = dist2D(p0, p1);
    if (len <= 0.1) continue;
    const outN = edgeOutwardNormal(p0, p1);
    if (cardinalFromVec2D(outN) !== wallDir) continue;
    const rawDir = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len];
    const natural = isCanonicalWallDir(rawDir);
    const cand = {
      len,
      startPt: natural ? p0 : p1,
      endPt: natural ? p1 : p0,
      tangent: natural ? rawDir : [-rawDir[0], -rawDir[1]]
    };
    if (!best || cand.len > best.len) best = cand;
  }
  return best;
}

function findRoomWallSegmentsByDir(roomMeta, wallDir, segments) {
  const out = [];
  for (const seg of segments) {
    if (seg.roomA === roomMeta.id) {
      if (cardinalFromVec2D(seg.normal) === wallDir) out.push(seg);
    } else if (seg.kind === 'interior' && seg.roomB === roomMeta.id) {
      const outFromB = [-seg.normal[0], -seg.normal[1]];
      if (cardinalFromVec2D(outFromB) === wallDir) out.push(seg);
    }
  }
  return out;
}

function selectBestSegmentForPoint(segs, pt) {
  if (!segs || segs.length === 0) return null;
  let best = null;
  let bestDist = Infinity;
  for (const seg of segs) {
    const t = (pt[0] - seg.p0[0]) * seg.dir[0] + (pt[1] - seg.p0[1]) * seg.dir[1];
    const clampedT = Math.max(0, Math.min(seg.length, t));
    const cx = seg.p0[0] + seg.dir[0] * clampedT;
    const cy = seg.p0[1] + seg.dir[1] * clampedT;
    // 优先选择共享内墙（当内墙包含该门位置时）
    const d = Math.hypot(pt[0] - cx, pt[1] - cy) - (seg.kind === 'interior' ? 0.02 : 0);
    if (d < bestDist) {
      bestDist = d;
      best = seg;
    }
  }
  return best;
}

/**
 * 阶段 5：生成最多 3 行、带精确行号和目标坐标的中文纠错提示词（可直接一键复制发回豆包）。
 * 严格保证 `result.split('\n').length <= 3`。
 * @param {Array<string | { code?: string, line?: number, path?: string, message?: string }>} errors
 * @param {string} [rawText]
 * @returns {string}
 */
export function formatDoubaoFixPrompt(errors = [], rawText = '') {
  const errList = Array.isArray(errors) && errors.length > 0 ? errors : [{ code: 'E_FORMAT', line: 1, message: '未识别到有效户型结构' }];

  // 纯散文专用 3 行带目标坐标模板提示
  if (errList.length === 1 && errList[0]?.code === 'E_PROSE_ONLY') {
    return [
      '第 1 行起未检测到户型坐标代码块，请直接输出如下极简代码块（单位米，不要写解释）：',
      '[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板',
      '- 窗: 南墙, 居中, 宽2.4'
    ].join('\n');
  }

  const linesArr = typeof rawText === 'string' && rawText ? rawText.replace(/\r\n?/g, '\n').split('\n') : [];

  const inferLineFromPath = (err) => {
    if (Number.isInteger(err?.line) && err.line > 0) return err.line;
    const msgMatch = String(err?.message || '').match(/第\s*(\d+)\s*行/);
    if (msgMatch) return Number(msgMatch[1]);
    if (linesArr.length > 0 && typeof err?.message === 'string') {
      const quoted = err.message.match(/"([^"]{1,32})"/);
      if (quoted) {
        const hitIdx = linesArr.findIndex((l) => l.includes(quoted[1]));
        if (hitIdx >= 0) return hitIdx + 1;
      }
    }
    return 1;
  };

  const formattedItems = errList.slice(0, 3).map((err) => {
    if (typeof err === 'string') {
      return /第\s*\d+\s*行/.test(err) ? err : `第 1 行：${err}`;
    }
    const lineNo = inferLineFromPath(err);
    let msg = String(err.message || err.code || '格式错误').replace(/\s+/g, ' ').trim();
    if (!/第\s*\d+\s*行/.test(msg)) {
      msg = `第 ${lineNo} 行：${msg}`;
    }
    if (!/(?:位置|坐标|宽|\d+\.\d+|0,\s*0)/.test(msg) && err.hint) {
      msg = `${msg}（建议：${String(err.hint).replace(/\s+/g, ' ').trim()}）`;
    }
    return msg;
  });

  if (formattedItems.length === 1) {
    return [
      '请直接输出修正后的完整户型代码块（不要写解释，参考起点坐标 0, 0）：',
      `1. ${formattedItems[0]}`
    ].join('\n');
  }

  if (formattedItems.length === 2) {
    return [
      '请直接输出修正后的完整户型代码块（不要写解释，参考起点坐标 0, 0）：',
      `1. ${formattedItems[0]}`,
      `2. ${formattedItems[1]}`
    ].join('\n');
  }

  const extra = errList.length > 3 ? `（另有 ${errList.length - 3} 处一并检查）` : '';
  return [
    `请直接输出修正后的完整户型代码块（勿写解释）— 1. ${formattedItems[0]}`,
    `2. ${formattedItems[1]}`,
    `3. ${formattedItems[2]}${extra}`
  ].join('\n');
}

/**
 * 五阶段容错户型解析入口（支持豆包带闲聊代码块、脏 JSON、15 行极简语法、2 层扁平 YAML 或对象）。
 * @param {string | Uint8Array | object} rawInput
 */
export function parseForgivingFloorplan(rawInput) {
  const warnings = [];
  const unitTracker = { explicit: false };

  // 支持直接传入脏 JS 对象
  if (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) && !(rawInput instanceof Uint8Array)) {
    const guardObj = validateRuntimeGuard(rawInput);
    if (!guardObj.ok) {
      const fixPrompt = formatDoubaoFixPrompt(guardObj.errors);
      return {
        ok: false,
        floorplan: null,
        format: 'object',
        warnings,
        errors: guardObj.errors,
        fixPrompt
      };
    }
    const resolved = normalizeAndResolveTopology(rawInput, warnings, unitTracker, 1);
    if (!resolved.ok) {
      return {
        ok: false,
        floorplan: null,
        format: 'object',
        warnings,
        errors: resolved.errors,
        fixPrompt: formatDoubaoFixPrompt(resolved.errors)
      };
    }
    const postGuard = validateRuntimeGuard(resolved.floorplan);
    if (!postGuard.ok) {
      return {
        ok: false,
        floorplan: null,
        format: 'object',
        warnings,
        errors: postGuard.errors,
        fixPrompt: formatDoubaoFixPrompt(postGuard.errors)
      };
    }
    return {
      ok: true,
      floorplan: resolved.floorplan,
      format: 'object',
      warnings,
      errors: [],
      fixPrompt: ''
    };
  }

  // 前置运行时字节大小、NUL 字节、深度与原型链键检查
  const rawGuard = guardRawTextInput(rawInput);
  if (!rawGuard.ok) {
    return {
      ok: false,
      floorplan: null,
      format: 'invalid',
      warnings,
      errors: rawGuard.errors,
      fixPrompt: formatDoubaoFixPrompt(rawGuard.errors)
    };
  }

  const rawText = rawGuard.text;
  if (!rawText.trim()) {
    const errors = [{ code: 'E_PROSE_ONLY', line: 1, message: '第 1 行：输入内容为空' }];
    return {
      ok: false,
      floorplan: null,
      format: 'empty',
      warnings,
      errors,
      fixPrompt: formatDoubaoFixPrompt(errors, rawText)
    };
  }

  // 阶段 1：提取正文
  const extracted = extractFloorplanBody(rawText);
  if (!extracted.found || !extracted.body.trim()) {
    const errors = [
      {
        code: 'E_PROSE_ONLY',
        line: 1,
        message: '第 1 行：仅检测到自然语言散文描述，缺少房间坐标或尺寸结构'
      }
    ];
    return {
      ok: false,
      floorplan: null,
      format: 'prose',
      warnings,
      errors,
      fixPrompt: formatDoubaoFixPrompt(errors, rawText)
    };
  }

  // 阶段 2：单遍字符状态机清洗
  const sanitized = sanitizeFloorplanText(extracted.body);
  const trimmedBody = sanitized.trim();
  if (!trimmedBody) {
    const errors = [{ code: 'E_PROSE_ONLY', line: extracted.baseLine, message: `第 ${extracted.baseLine} 行：有效内容为空` }];
    return {
      ok: false,
      floorplan: null,
      format: 'prose',
      warnings,
      errors,
      fixPrompt: formatDoubaoFixPrompt(errors, rawText)
    };
  }

  // 阶段 3：三格式自动分流解析
  let format = 'unknown';
  let intermediateDoc = null;

  if (trimmedBody.startsWith('{')) {
    // 尝试标准 JSON，失败则走零 eval 脏 JSON 解析器
    try {
      const cleanParsed = JSON.parse(trimmedBody);
      format = 'json';
      intermediateDoc = cleanParsed;
    } catch {
      format = 'dirty_json';
      const dirtyRes = parseDirtyJsonDocument(sanitized, extracted.baseLine, unitTracker);
      if (!dirtyRes.ok) {
        const errors = [dirtyRes.error];
        return {
          ok: false,
          floorplan: null,
          format,
          warnings,
          errors,
          fixPrompt: formatDoubaoFixPrompt(errors, rawText)
        };
      }
      intermediateDoc = dirtyRes.doc;
    }
  } else if (/^\s*\[[^\]\n]+\]/m.test(sanitized)) {
    format = 'compact';
    const compactRes = parseCompactSyntaxDocument(sanitized, extracted.baseLine, unitTracker);
    if (!compactRes.ok) {
      return {
        ok: false,
        floorplan: null,
        format,
        warnings,
        errors: compactRes.errors,
        fixPrompt: formatDoubaoFixPrompt(compactRes.errors, rawText)
      };
    }
    intermediateDoc = compactRes.doc;
  } else if (/^\s*(?:rooms|房间|空间|title|标题|units|单位|north_deg|朝向|wall|墙体)\s*:/im.test(sanitized)) {
    format = 'yaml';
    const yamlRes = parseFlatYamlDocument(sanitized, extracted.baseLine, unitTracker);
    if (!yamlRes.ok) {
      return {
        ok: false,
        floorplan: null,
        format,
        warnings,
        errors: yamlRes.errors,
        fixPrompt: formatDoubaoFixPrompt(yamlRes.errors, rawText)
      };
    }
    intermediateDoc = yamlRes.doc;
  } else {
    const errors = [
      {
        code: 'E_PROSE_ONLY',
        line: extracted.baseLine,
        message: `第 ${extracted.baseLine} 行：未识别到 JSON、YAML 或 [房间名] 极简户型语法`
      }
    ];
    return {
      ok: false,
      floorplan: null,
      format: 'prose',
      warnings,
      errors,
      fixPrompt: formatDoubaoFixPrompt(errors, rawText)
    };
  }

  // 阶段 4：拓扑算术求值与 Schema 归一化
  const resolved = normalizeAndResolveTopology(intermediateDoc, warnings, unitTracker, extracted.baseLine);
  if (!resolved.ok) {
    return {
      ok: false,
      floorplan: null,
      format,
      warnings,
      errors: resolved.errors,
      fixPrompt: formatDoubaoFixPrompt(resolved.errors, rawText)
    };
  }

  const guardFinal = validateRuntimeGuard(resolved.floorplan);
  if (!guardFinal.ok) {
    return {
      ok: false,
      floorplan: null,
      format,
      warnings,
      errors: guardFinal.errors,
      fixPrompt: formatDoubaoFixPrompt(guardFinal.errors, rawText)
    };
  }

  return {
    ok: true,
    floorplan: resolved.floorplan,
    format,
    warnings,
    errors: [],
    fixPrompt: ''
  };
}

function sanitizeCompactInlineText(value, stripSyntaxDelimiters = false) {
  let clean = String(value ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ');
  if (stripSyntaxDelimiters) {
    clean = clean.replace(/[\[\]|]+/g, ' ');
  }
  return clean.replace(/\s+/g, ' ').trim();
}

/**
 * 将标准户型 JSON（或 normalized 对象）反向序列化为干净易读的 15~35 行极简中文语法。
 * @param {object} floorplan
 * @returns {string}
 */
export function floorplanToCompactText(floorplan) {
  if (!floorplan || typeof floorplan !== 'object' || !Array.isArray(floorplan.rooms)) {
    throw new Error('floorplanToCompactText 需要包含 rooms 数组的户型对象');
  }

  const lines = [];
  const metaParts = [];
  const title = sanitizeCompactInlineText(floorplan.meta?.title, true);
  if (title && title !== 'HA 3D Floorplan') {
    metaParts.push(`标题: ${title}`);
  }
  if (Number.isFinite(floorplan.north_deg) && floorplan.north_deg !== 0) {
    metaParts.push(`朝向: ${fmtNum(floorplan.north_deg)}`);
  }
  if (Number.isFinite(floorplan.wall?.height) && Math.abs(floorplan.wall.height - 2.8) > 1e-3) {
    metaParts.push(`层高: ${fmtNum(floorplan.wall.height)}`);
  }
  if (metaParts.length > 0) {
    lines.push(metaParts.join(' | '));
  }

  // 构建房间几何映射以反推开口所在墙与偏移量
  const roomPolys = floorplan.rooms.map((r) => {
    let poly = r.polygon;
    let rect = r.rect;
    if (!Array.isArray(poly) && Array.isArray(rect) && rect.length === 4) {
      const [rx, ry, rw, rd] = rect;
      poly = [
        [rx, ry],
        [rx + rw, ry],
        [rx + rw, ry + rd],
        [rx, ry + rd]
      ];
    }
    if (!Array.isArray(rect) && Array.isArray(poly) && poly.length === 4) {
      const b = computeBounds2D(poly);
      const isAxisRect = poly.every(
        ([px, py]) =>
          (Math.abs(px - b.minX) < 1e-3 || Math.abs(px - b.maxX) < 1e-3) &&
          (Math.abs(py - b.minY) < 1e-3 || Math.abs(py - b.maxY) < 1e-3)
      );
      if (isAxisRect) {
        rect = [b.minX, b.minY, b.width, b.height];
      }
    }
    return {
      ...r,
      safeName: sanitizeCompactInlineText(r.name, true) || r.id || '房间',
      poly: poly || [],
      rect: rect || null
    };
  });

  const roomById = new Map(roomPolys.map((r) => [r.id, r]));
  const { segments: wallSegs } = extractWallSegments(
    roomPolys
      .filter((r) => r.poly.length >= 3)
      .map((r) => ({ id: r.id, polygon: r.poly })),
    floorplan.wall || {}
  );
  const segById = new Map(wallSegs.map((s) => [s.id, s]));

  const openings = Array.isArray(floorplan.openings) ? floorplan.openings : [];
  const furniture = Array.isArray(floorplan.furniture) ? floorplan.furniture : [];
  const lights = Array.isArray(floorplan.lights) ? floorplan.lights : [];

  roomPolys.forEach((room, rIdx) => {
    if (rIdx > 0 && lines.length > 0) lines.push('');

    const finishCn = FLOOR_FINISH_TO_CN[room.floor_finish] || (room.type === 'bath' || room.type === 'kitchen' || room.type === 'balcony' ? '瓷砖' : '木地板');
    const inferredType = inferRoomTypeFromName(room.safeName);
    const extraType = room.type && inferredType !== room.type ? ` | 类型: ${ROOM_TYPE_TO_CN[room.type] || room.type}` : '';
    const extraSill = room.type === 'bay' && Number.isFinite(room.sill_height) && Math.abs(room.sill_height - 0.48) > 1e-3
      ? ` | 台高: ${fmtNum(room.sill_height)}`
      : '';

    const defaultSlug = roomNameToSlug(room.safeName, rIdx + 1);
    const safeId = sanitizeCompactInlineText(room.id, true);
    const tagHeader = safeId && safeId !== defaultSlug ? `[${room.safeName}:${safeId}]` : `[${room.safeName}]`;

    if (room.rect) {
      const [rx, ry, rw, rd] = room.rect;
      lines.push(
        `${tagHeader} 位置: ${fmtNum(rx)}, ${fmtNum(ry)} | 尺寸: ${fmtNum(rw)}x${fmtNum(rd)} | 地面: ${finishCn}${extraType}${extraSill}`
      );
    } else {
      const ptsStr = room.poly.map(([px, py]) => `(${fmtNum(px)},${fmtNum(py)})`).join(', ');
      lines.push(`${tagHeader} 顶点: ${ptsStr} | 地面: ${finishCn}${extraType}${extraSill}`);
    }

    // 该房间归属的门窗开口（共享内门只在 between[0] === room.id 时输出一次）
    const roomOps = openings.filter((op) => {
      if (Array.isArray(op.between)) return op.between[0] === room.id;
      return op.room === room.id;
    });

    for (const op of roomOps) {
      lines.push(formatCompactOpeningLine(op, room, roomById, wallSegs, segById));
    }

    // 该房间归属的家具（合并到 1~2 行，控制整套户型在 15~35 行内）
    const roomFurn = furniture.filter((f) => f.room === room.id);
    if (roomFurn.length > 0) {
      const formattedItems = roomFurn.map((f) => formatCompactFurnitureToken(f));
      const chunkSize = 4;
      for (let i = 0; i < formattedItems.length; i += chunkSize) {
        lines.push(`- 家具: ${formattedItems.slice(i, i + chunkSize).join(', ')}`);
      }
    }

    // 该房间归属的灯具
    const roomLights = lights.filter((l) => l.room === room.id);
    if (roomLights.length > 0) {
      const lightTokens = roomLights.map((l) => LIGHT_KIND_TO_CN[l.kind] || '主灯');
      lines.push(`- 灯: ${lightTokens.join(', ')}`);
    }
  });

  return lines.join('\n');
}

function formatCompactOpeningLine(op, hostRoom, roomById, wallSegs, segById) {
  const isDoorLike = op.type === 'door' || op.type === 'sliding' || op.type === 'open';
  let label = OPENING_TYPE_TO_CN[op.type] || '门';
  if (op.type === 'door' && Array.isArray(op.between) && op.between[1] === 'outside') {
    label = '入户门';
  }

  let wallDir = op.wall ? normalizeCardinal(String(op.wall)) : null;
  let seg = op.segmentId ? segById.get(op.segmentId) : null;

  if (!seg) {
    if (isDoorLike && Array.isArray(op.between)) {
      const [aId, bId] = op.between;
      if (bId === 'outside') {
        seg = wallSegs.find(
          (s) =>
            s.kind === 'exterior' &&
            s.roomA === aId &&
            (op.edge === undefined || s.edgeA === op.edge) &&
            (!wallDir || cardinalFromVec2D(s.normal) === wallDir)
        );
      } else {
        seg = wallSegs.find(
          (s) =>
            s.kind === 'interior' &&
            ((s.roomA === aId && s.roomB === bId) || (s.roomA === bId && s.roomB === aId))
        );
      }
    } else if (op.edge !== undefined) {
      seg = wallSegs.find((s) => s.kind === 'exterior' && s.roomA === hostRoom.id && s.edgeA === op.edge);
    } else if (wallDir) {
      seg = wallSegs.find(
        (s) => s.kind === 'exterior' && s.roomA === hostRoom.id && cardinalFromVec2D(s.normal) === wallDir
      );
    }
  }

  if (!wallDir && seg) {
    const outFromHost = seg.roomA === hostRoom.id ? seg.normal : [-seg.normal[0], -seg.normal[1]];
    wallDir = cardinalFromVec2D(outFromHost);
  }

  const parts = [];
  let wallText = wallDir ? `${CARDINAL_TO_CN[wallDir]}墙` : '';
  if (isDoorLike && Array.isArray(op.between) && op.between[1] !== 'outside') {
    const targetRoom = roomById.get(op.between[1]);
    const targetName = sanitizeCompactInlineText(targetRoom ? targetRoom.safeName || targetRoom.name : op.between[1], true);
    wallText = wallText ? `${wallText}(通${targetName})` : `通${targetName}`;
  }
  if (wallText) parts.push(wallText);

  const w = op.width === 'full' ? 'full' : typeof op.width === 'number' ? op.width : isDoorLike ? 0.9 : 1.5;

  // 反推对齐或偏移描述（相对房间该侧整墙计算，确保与 parseForgivingFloorplan 往返 100% 一致）
  let alignText = '居中';
  if (typeof op.offset === 'number' && seg && typeof w === 'number' && wallDir && hostRoom.poly.length >= 3) {
    const hostEdge = findPrimaryRoomEdgeByDir(hostRoom.poly, wallDir);
    if (hostEdge) {
      const worldStart = [
        seg.p0[0] + seg.dir[0] * op.offset,
        seg.p0[1] + seg.dir[1] * op.offset
      ];
      const offsetOnEdge =
        (worldStart[0] - hostEdge.startPt[0]) * hostEdge.tangent[0] +
        (worldStart[1] - hostEdge.startPt[1]) * hostEdge.tangent[1];
      const delta = offsetOnEdge - (hostEdge.len - w) * 0.5;
      if (Math.abs(delta) >= 0.03) {
        const isHoriz = wallDir === 'N' || wallDir === 'S';
        const dirWord = delta < 0 ? (isHoriz ? '偏西' : '偏北') : isHoriz ? '偏东' : '偏南';
        alignText = `${dirWord}${fmtNum(Math.abs(delta))}`;
      }
    }
  } else if (op.align === 'left') {
    alignText = wallDir === 'N' || wallDir === 'S' ? '靠西' : '靠北';
  } else if (op.align === 'right') {
    alignText = wallDir === 'N' || wallDir === 'S' ? '靠东' : '靠南';
  } else if (typeof op.offset_m === 'number' && Math.abs(op.offset_m) >= 0.03 && wallDir) {
    const isHoriz = wallDir === 'N' || wallDir === 'S';
    const dirWord = op.offset_m < 0 ? (isHoriz ? '偏西' : '偏北') : isHoriz ? '偏东' : '偏南';
    alignText = `${dirWord}${fmtNum(Math.abs(op.offset_m))}`;
  }
  parts.push(alignText);

  parts.push(`宽${w === 'full' ? 'full' : fmtNum(w)}`);
  return `- ${label}: ${parts.join(', ')}`;
}

function formatCompactFurnitureToken(f) {
  const cnName = sanitizeCompactInlineText(FURNITURE_PRESET_TO_CN[f.preset] || f.preset, true);
  const args = [];
  const againstDir = f.against ? normalizeCardinal(String(f.against)) : null;

  if (againstDir) {
    args.push(`靠${CARDINAL_TO_CN[againstDir]}墙`);
    const isHoriz = againstDir === 'N' || againstDir === 'S';
    if (f.align === 'left') {
      args.push(isHoriz ? '靠西' : '靠北');
    } else if (f.align === 'right') {
      args.push(isHoriz ? '靠东' : '靠南');
    } else if (typeof f.offset_m === 'number' && Math.abs(f.offset_m) >= 0.03) {
      const dirWord = f.offset_m < 0 ? (isHoriz ? '偏西' : '偏北') : isHoriz ? '偏东' : '偏南';
      args.push(`${dirWord}${fmtNum(Math.abs(f.offset_m))}`);
    } else {
      args.push('居中');
    }
    if (typeof f.rot_deg === 'number' && f.rot_deg !== AGAINST_ROT_MAP[againstDir]) {
      args.push(`旋转${fmtNum(f.rot_deg)}`);
    }
  } else if (typeof f.x === 'number' && typeof f.y === 'number') {
    args.push(`坐标${fmtNum(f.x)}, ${fmtNum(f.y)}`);
    if (typeof f.rot_deg === 'number' && f.rot_deg !== 0) {
      args.push(`旋转${fmtNum(f.rot_deg)}`);
    }
  } else {
    args.push('居中');
  }

  const def = FURNITURE_DEFAULTS[f.preset];
  if (def && typeof f.width === 'number' && Math.abs(f.width - def.width) > 0.02) {
    args.push(`宽${fmtNum(f.width)}`);
  }
  if (def && typeof f.depth === 'number' && Math.abs(f.depth - def.depth) > 0.02) {
    args.push(`深${fmtNum(f.depth)}`);
  }
  if (f.mirror) {
    args.push('镜像');
  }

  return `${cnName}(${args.join(', ')})`;
}
