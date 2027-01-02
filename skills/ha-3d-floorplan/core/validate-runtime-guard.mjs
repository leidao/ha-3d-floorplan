/**
 * 轻量化运行时安全护栏（纯 JS 零外部依赖，供 HA 卡片内联编译核最小体积引用）。
 * 检查：输入字节上限 <= 512KB、NUL 字节、嵌套深度 <= 64、危险原型链键、非有限浮点数 (NaN/Infinity)、
 * 房间/门窗/家具/灯具数量上限，并在达到错误条数上限时提前终止。
 */
import { RUNTIME_LIMITS } from './contracts.mjs';

export const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const MAX_NESTING_DEPTH = 64;

/**
 * 检查原始字符串或字节流输入大小、二进制 NUL 字节与括号嵌套深度。
 * @param {string | Uint8Array} rawInput
 * @param {{ maxBytes?: number, maxDepth?: number }} [opts]
 */
export function guardRawTextInput(rawInput, opts = {}) {
  const maxBytes = opts.maxBytes ?? RUNTIME_LIMITS.MAX_INPUT_BYTES;
  const maxDepth = opts.maxDepth ?? MAX_NESTING_DEPTH;

  let text;
  let byteLen;

  if (rawInput instanceof Uint8Array) {
    byteLen = rawInput.byteLength;
    if (byteLen > maxBytes) {
      return {
        ok: false,
        text: '',
        errors: [
          {
            code: 'E_INPUT_TOO_LARGE',
            path: '$',
            message: `输入大小 (${(byteLen / 1024).toFixed(1)} KB) 超过 ${(maxBytes / 1024).toFixed(0)} KB 安全上限`
          }
        ]
      };
    }
    for (let i = 0; i < rawInput.length; i++) {
      if (rawInput[i] === 0x00) {
        return {
          ok: false,
          text: '',
          errors: [
            {
              code: 'E_BINARY_NUL',
              path: '$',
              message: `在字节偏移 ${i} 处检测到非法二进制 NUL (0x00) 字节`
            }
          ]
        };
      }
    }
    text = new TextDecoder('utf-8').decode(rawInput);
  } else {
    text = String(rawInput ?? '');
    if (text.length * 3 > maxBytes) {
      byteLen = new TextEncoder().encode(text).byteLength;
    } else {
      byteLen = text.length;
    }
    if (byteLen > maxBytes) {
      return {
        ok: false,
        text: '',
        errors: [
          {
            code: 'E_INPUT_TOO_LARGE',
            path: '$',
            message: `输入大小 (${(byteLen / 1024).toFixed(1)} KB) 超过 ${(maxBytes / 1024).toFixed(0)} KB 安全上限`
          }
        ]
      };
    }
    const nulIdx = text.indexOf('\0');
    if (nulIdx !== -1) {
      return {
        ok: false,
        text: '',
        errors: [
          {
            code: 'E_BINARY_NUL',
            path: '$',
            message: `在字符偏移 ${nulIdx} 处检测到非法二进制 NUL 字节`
          }
        ]
      };
    }
  }

  // 单遍非递归扫描括号深度与引号外显式原型污染键
  let quote = 0;
  let escaped = false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (quote !== 0) {
      if (escaped) {
        escaped = false;
      } else if (ch === 0x5c /* \ */) {
        escaped = true;
      } else if (ch === quote) {
        quote = 0;
      }
      continue;
    }
    if (ch === 0x22 /* " */ || ch === 0x27 /* ' */) {
      quote = ch;
    } else if (ch === 0x7b /* { */ || ch === 0x5b /* [ */) {
      depth++;
      if (depth > maxDepth) {
        return {
          ok: false,
          text: '',
          errors: [
            {
              code: 'E_JSON_TOO_DEEP',
              path: '$',
              message: `结构嵌套深度超过 ${maxDepth} 层安全上限 (在字符位置 ${i} 处中断)`
            }
          ]
        };
      }
    } else if (ch === 0x7d /* } */ || ch === 0x5d /* ] */) {
      depth = Math.max(0, depth - 1);
    }
  }

  if (/(?:["']?__proto__["']?|["']constructor["']|["']prototype["'])\s*:/.test(text)) {
    return {
      ok: false,
      text: '',
      errors: [
        {
          code: 'E_FORBIDDEN_KEY',
          path: '$',
          message: '禁止包含危险原型链字段 (__proto__ / constructor / prototype)'
        }
      ]
    };
  }

  return { ok: true, text, errors: [] };
}

/**
 * 校验户型对象或原始输入的安全性与资源边界。
 * @param {unknown} floorplan
 * @param {{ maxBytes?: number, maxErrors?: number }} [opts]
 * @returns {{ ok: boolean, errors: Array<{ code: string, path: string, message: string }>, warnings: Array<{ code: string, path: string, message: string }> }}
 */
export function validateRuntimeGuard(floorplan, opts = {}) {
  const maxErrors = opts.maxErrors ?? RUNTIME_LIMITS.MAX_ERRORS;
  const errors = [];
  const warnings = [];

  const pushErr = (code, path, message) => {
    if (errors.length < maxErrors) {
      errors.push({ code, path, message });
    }
  };

  if (typeof floorplan === 'string' || floorplan instanceof Uint8Array) {
    const rawCheck = guardRawTextInput(floorplan, opts);
    if (!rawCheck.ok) {
      return { ok: false, errors: rawCheck.errors.slice(0, maxErrors), warnings };
    }
    return { ok: true, errors, warnings };
  }

  if (!floorplan || typeof floorplan !== 'object' || Array.isArray(floorplan)) {
    pushErr('E_INVALID_ROOT', '$', '户型数据根节点必须是普通对象');
    return { ok: false, errors, warnings };
  }

  // 非递归栈遍历检查深度、原型污染键、循环引用与 NaN/Infinity
  const stack = [{ val: floorplan, path: '$', depth: 1, ancestors: new Set([floorplan]) }];
  let visitedNodes = 0;
  const maxNodes = 25000;

  while (stack.length > 0 && errors.length < maxErrors) {
    const { val, path, depth, ancestors } = stack.pop();
    visitedNodes++;
    if (visitedNodes > maxNodes) {
      pushErr('E_INPUT_TOO_LARGE', path, `对象节点总数超过 ${maxNodes} 安全上限`);
      break;
    }
    if (depth > MAX_NESTING_DEPTH) {
      pushErr('E_JSON_TOO_DEEP', path, `对象嵌套深度超过 ${MAX_NESTING_DEPTH} 层安全上限`);
      continue;
    }

    if (Array.isArray(val)) {
      for (let i = val.length - 1; i >= 0; i--) {
        const item = val[i];
        const childPath = `${path}[${i}]`;
        if (typeof item === 'number' && !Number.isFinite(item)) {
          pushErr('E_NON_FINITE_NUMBER', childPath, `数值不能为 NaN 或 Infinity`);
        } else if (item && typeof item === 'object') {
          if (ancestors.has(item)) {
            pushErr('E_CIRCULAR_REF', childPath, '检测到循环引用对象');
          } else {
            const nextAnc = new Set(ancestors);
            nextAnc.add(item);
            stack.push({ val: item, path: childPath, depth: depth + 1, ancestors: nextAnc });
          }
        }
      }
      continue;
    }

    const proto = Object.getPrototypeOf(val);
    if (proto !== Object.prototype && proto !== null) {
      pushErr('E_FORBIDDEN_PROTO', path, '检测到非纯对象的自定义原型实例');
      continue;
    }

    const ownKeys = Object.getOwnPropertyNames(val);
    for (let i = ownKeys.length - 1; i >= 0; i--) {
      const k = ownKeys[i];
      const childPath = `${path}.${k}`;
      if (FORBIDDEN_PROTO_KEYS.has(k)) {
        pushErr('E_FORBIDDEN_KEY', childPath, `禁止包含危险原型链键 "${k}"`);
        continue;
      }
      const child = val[k];
      if (typeof child === 'number' && !Number.isFinite(child)) {
        pushErr('E_NON_FINITE_NUMBER', childPath, `字段 "${k}" 不能为 NaN 或 Infinity`);
      } else if (child && typeof child === 'object') {
        if (ancestors.has(child)) {
          pushErr('E_CIRCULAR_REF', childPath, `字段 "${k}" 存在循环引用`);
        } else {
          const nextAnc = new Set(ancestors);
          nextAnc.add(child);
          stack.push({ val: child, path: childPath, depth: depth + 1, ancestors: nextAnc });
        }
      }
    }
  }

  if (errors.length >= maxErrors) {
    return { ok: false, errors, warnings };
  }

  if (!Array.isArray(floorplan.rooms) || floorplan.rooms.length === 0) {
    pushErr('E_EMPTY_ROOMS', '$.rooms', '至少需要定义 1 个房间');
  } else if (floorplan.rooms.length > RUNTIME_LIMITS.MAX_ROOMS) {
    pushErr(
      'E_TOO_MANY_ROOMS',
      '$.rooms',
      `房间数量 (${floorplan.rooms.length}) 超过上限 ${RUNTIME_LIMITS.MAX_ROOMS}`
    );
  }

  if (Array.isArray(floorplan.openings) && floorplan.openings.length > RUNTIME_LIMITS.MAX_OPENINGS) {
    pushErr(
      'E_TOO_MANY_OPENINGS',
      '$.openings',
      `门窗洞口数量 (${floorplan.openings.length}) 超过上限 ${RUNTIME_LIMITS.MAX_OPENINGS}`
    );
  }

  if (Array.isArray(floorplan.furniture) && floorplan.furniture.length > RUNTIME_LIMITS.MAX_FURNITURE) {
    pushErr(
      'E_TOO_MANY_FURNITURE',
      '$.furniture',
      `家具数量 (${floorplan.furniture.length}) 超过上限 ${RUNTIME_LIMITS.MAX_FURNITURE}`
    );
  }

  if (Array.isArray(floorplan.lights) && floorplan.lights.length > RUNTIME_LIMITS.MAX_LIGHTS) {
    pushErr(
      'E_TOO_MANY_LIGHTS',
      '$.lights',
      `灯具数量 (${floorplan.lights.length}) 超过上限 ${RUNTIME_LIMITS.MAX_LIGHTS}`
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings
  };
}
