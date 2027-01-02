/**
 * XSS-safe DOM & SVG element builders and shared binding parsers for <ha-3d-home-card>.
 * Zero dynamic innerHTML: strictly createElement / createElementNS + textContent.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export function el(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) {
    node.textContent = String(text);
  }
  return node;
}

export function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) {
      node.setAttribute(k, String(v));
    }
  }
  return node;
}

export function parseDeviceBinding(raw) {
  if (!raw) {
    return {
      entity: null,
      fallback: null,
      name: null,
      excludeAllOff: false,
      isLight: false,
      quickActions: []
    };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return {
      entity: trimmed || null,
      fallback: null,
      name: null,
      excludeAllOff: false,
      isLight: false,
      quickActions: []
    };
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return {
      entity: typeof raw.entity === 'string' && raw.entity.trim() ? raw.entity.trim() : null,
      fallback: typeof raw.fallback === 'string' && raw.fallback.trim() ? raw.fallback.trim() : null,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : null,
      excludeAllOff: Boolean(raw.exclude_all_off),
      isLight: Boolean(raw.is_light),
      quickActions: Array.isArray(raw.quick_actions) ? raw.quick_actions : []
    };
  }
  return {
    entity: null,
    fallback: null,
    name: null,
    excludeAllOff: false,
    isLight: false,
    quickActions: []
  };
}

export const FAVORITES_STORAGE_NAME = 'ha3d:favorites';

export function loadFavoriteEntities() {
  try {
    const storage =
      typeof window !== 'undefined' ? window.localStorage : globalThis.localStorage;
    if (!storage) return new Set();
    const raw = storage.getItem(FAVORITES_STORAGE_NAME);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function saveFavoriteEntities(favSet) {
  try {
    const storage =
      typeof window !== 'undefined' ? window.localStorage : globalThis.localStorage;
    if (!storage) return;
    storage.setItem(FAVORITES_STORAGE_NAME, JSON.stringify([...favSet]));
  } catch {
    // Ignore private-browsing quota or blocked third-party storage SecurityError
  }
}
