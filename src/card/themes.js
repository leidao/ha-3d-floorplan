/**
 * 6 Original MIT Data-Driven Visual Themes for <ha-3d-home-card> (zero conditional rendering branches).
 * Supports `theme: "<id>"` and `theme: "auto"` (follows hass.themes.darkMode).
 */

export const THEME_IDS = Object.freeze([
  'warm-ivory',
  'midnight-gold',
  'dusk-aurora',
  'mint-fresh',
  'obsidian-pro',
  'glass-minimal'
]);

export const THEMES = Object.freeze({
  'warm-ivory': {
    id: 'warm-ivory',
    label: '暖米白居家',
    shortLabel: '暖米白',
    dark: false,
    swatch: '#e8dccb',
    accentHex: '#c27d38',
    stageCanvasBg: '#efe6d8',
    // Low-saturation olive warm-grey wall section cap distinct from #f4eee3 wall face & #e8dfd1 cabinets
    wallCapHex: '#b4ae9f',
    exposure: 1.04,
    vars: {
      '--ha3d-shell-bg': 'linear-gradient(180deg, #faf6ef 0%, #f1e8db 100%)',
      '--ha3d-stage-bg': 'radial-gradient(circle at 50% 42%, #fcf8f1 0%, #eae0cf 100%)',
      '--ha3d-bg': '#f5efe6',
      '--ha3d-bg-elevated': 'rgba(253, 250, 244, 0.90)',
      '--ha3d-surface': '#fffdf9',
      '--ha3d-surface-subtle': '#f4ede1',
      '--ha3d-sidebar-bg': 'rgba(252, 248, 241, 0.78)',
      '--ha3d-border': 'rgba(128, 108, 84, 0.17)',
      '--ha3d-border-strong': 'rgba(128, 108, 84, 0.28)',
      '--ha3d-text': '#2b332f',
      '--ha3d-text-muted': '#746b60',
      '--ha3d-accent': '#c27d38',
      '--ha3d-accent-contrast': '#fffdf9',
      '--ha3d-accent-soft': 'rgba(194, 125, 56, 0.15)',
      '--ha3d-on-bg': '#fff4e3',
      '--ha3d-on-border': 'rgba(194, 125, 56, 0.44)',
      '--ha3d-on-text': '#874e18',
      '--ha3d-env-indoor-bg': '#f8ede0',
      '--ha3d-env-indoor-text': '#5c3f22',
      '--ha3d-env-outdoor-bg': '#e7f2ea',
      '--ha3d-env-outdoor-text': '#2b5239',
      '--ha3d-hotspot-bg': 'rgba(255, 252, 246, 0.90)',
      '--ha3d-hotspot-border': 'rgba(122, 102, 78, 0.26)',
      '--ha3d-hotspot-lit-bg': 'rgba(255, 244, 224, 0.96)',
      '--ha3d-hotspot-lit-ring': 'rgba(204, 132, 54, 0.62)',
      '--ha3d-offline-bg': 'rgba(140, 133, 124, 0.15)',
      '--ha3d-danger': '#d65d4a',
      '--ha3d-warn-bg': 'rgba(198, 122, 54, 0.14)',
      '--ha3d-warn-text': '#7d4719',
      '--ha3d-backdrop': 'rgba(56, 38, 22, 0.39)',
      '--ha3d-bottom-nav-bg': 'rgba(253, 249, 242, 0.94)',
      '--ha3d-shadow': '0 12px 32px rgba(74, 58, 40, 0.08)'
    }
  },

  'midnight-gold': {
    id: 'midnight-gold',
    label: '深邃夜景流金',
    shortLabel: '流金夜幕',
    dark: true,
    swatch: '#162136',
    accentHex: '#dfb364',
    stageCanvasBg: '#0f1726',
    wallCapHex: '#928c80',
    exposure: 0.99,
    vars: {
      '--ha3d-shell-bg': 'linear-gradient(180deg, #111929 0%, #0b111d 100%)',
      '--ha3d-stage-bg': 'radial-gradient(circle at 50% 42%, #1a263d 0%, #0c121e 100%)',
      '--ha3d-bg': '#0d131f',
      '--ha3d-bg-elevated': 'rgba(22, 32, 50, 0.86)',
      '--ha3d-surface': 'rgba(26, 37, 58, 0.92)',
      '--ha3d-surface-subtle': 'rgba(34, 47, 72, 0.76)',
      '--ha3d-sidebar-bg': 'rgba(17, 25, 40, 0.82)',
      '--ha3d-border': 'rgba(223, 179, 100, 0.18)',
      '--ha3d-border-strong': 'rgba(223, 179, 100, 0.34)',
      '--ha3d-text': '#f1ece2',
      '--ha3d-text-muted': '#97a4ba',
      '--ha3d-accent': '#dfb364',
      '--ha3d-accent-contrast': '#161c28',
      '--ha3d-accent-soft': 'rgba(223, 179, 100, 0.18)',
      '--ha3d-on-bg': 'rgba(223, 179, 100, 0.16)',
      '--ha3d-on-border': 'rgba(223, 179, 100, 0.48)',
      '--ha3d-on-text': '#f5d491',
      '--ha3d-env-indoor-bg': 'rgba(196, 142, 74, 0.18)',
      '--ha3d-env-indoor-text': '#f3d9b1',
      '--ha3d-env-outdoor-bg': 'rgba(72, 146, 106, 0.20)',
      '--ha3d-env-outdoor-text': '#bfe8cf',
      '--ha3d-hotspot-bg': 'rgba(20, 29, 46, 0.88)',
      '--ha3d-hotspot-border': 'rgba(223, 179, 100, 0.36)',
      '--ha3d-hotspot-lit-bg': 'rgba(42, 36, 24, 0.94)',
      '--ha3d-hotspot-lit-ring': 'rgba(223, 179, 100, 0.85)',
      '--ha3d-offline-bg': 'rgba(148, 163, 184, 0.16)',
      '--ha3d-danger': '#ef7360',
      '--ha3d-warn-bg': 'rgba(223, 179, 100, 0.16)',
      '--ha3d-warn-text': '#f3cf8a',
      '--ha3d-backdrop': 'rgba(8, 12, 22, 0.56)',
      '--ha3d-bottom-nav-bg': 'rgba(18, 26, 42, 0.94)',
      '--ha3d-shadow': '0 14px 36px rgba(3, 6, 14, 0.45)'
    }
  },

  'dusk-aurora': {
    id: 'dusk-aurora',
    label: '暮紫星光玻璃',
    shortLabel: '暮紫星光',
    dark: true,
    swatch: '#2a2445',
    accentHex: '#9d84ff',
    stageCanvasBg: '#19162b',
    wallCapHex: '#958fa4',
    exposure: 1.0,
    vars: {
      '--ha3d-shell-bg': 'linear-gradient(180deg, #1d1a30 0%, #141222 100%)',
      '--ha3d-stage-bg': 'radial-gradient(circle at 50% 40%, #2a2446 0%, #151324 100%)',
      '--ha3d-bg': '#171526',
      '--ha3d-bg-elevated': 'rgba(35, 31, 58, 0.86)',
      '--ha3d-surface': 'rgba(42, 37, 68, 0.90)',
      '--ha3d-surface-subtle': 'rgba(54, 48, 86, 0.72)',
      '--ha3d-sidebar-bg': 'rgba(27, 24, 45, 0.82)',
      '--ha3d-border': 'rgba(168, 148, 255, 0.20)',
      '--ha3d-border-strong': 'rgba(168, 148, 255, 0.36)',
      '--ha3d-text': '#f3effc',
      '--ha3d-text-muted': '#a7a0c6',
      '--ha3d-accent': '#9d84ff',
      '--ha3d-accent-contrast': '#171427',
      '--ha3d-accent-soft': 'rgba(157, 132, 255, 0.20)',
      '--ha3d-on-bg': 'rgba(157, 132, 255, 0.18)',
      '--ha3d-on-border': 'rgba(157, 132, 255, 0.50)',
      '--ha3d-on-text': '#d9ceff',
      '--ha3d-env-indoor-bg': 'rgba(202, 146, 102, 0.20)',
      '--ha3d-env-indoor-text': '#f5dac3',
      '--ha3d-env-outdoor-bg': 'rgba(78, 158, 126, 0.20)',
      '--ha3d-env-outdoor-text': '#c5eedc',
      '--ha3d-hotspot-bg': 'rgba(32, 28, 54, 0.88)',
      '--ha3d-hotspot-border': 'rgba(168, 148, 255, 0.36)',
      '--ha3d-hotspot-lit-bg': 'rgba(56, 46, 92, 0.94)',
      '--ha3d-hotspot-lit-ring': 'rgba(176, 154, 255, 0.85)',
      '--ha3d-offline-bg': 'rgba(165, 158, 196, 0.16)',
      '--ha3d-danger': '#f2786d',
      '--ha3d-warn-bg': 'rgba(232, 168, 86, 0.18)',
      '--ha3d-warn-text': '#f6d29e',
      '--ha3d-backdrop': 'rgba(12, 10, 24, 0.56)',
      '--ha3d-bottom-nav-bg': 'rgba(28, 24, 48, 0.94)',
      '--ha3d-shadow': '0 14px 36px rgba(8, 6, 18, 0.46)'
    }
  },

  'mint-fresh': {
    id: 'mint-fresh',
    label: '清新薄荷奶绿',
    shortLabel: '薄荷奶绿',
    dark: false,
    swatch: '#cfe6d8',
    accentHex: '#3b8c66',
    stageCanvasBg: '#e4efe8',
    wallCapHex: '#aebcb2',
    exposure: 1.04,
    vars: {
      '--ha3d-shell-bg': 'linear-gradient(180deg, #f4f9f5 0%, #e5f0e8 100%)',
      '--ha3d-stage-bg': 'radial-gradient(circle at 50% 42%, #f7fbf8 0%, #dfece3 100%)',
      '--ha3d-bg': '#edf4ef',
      '--ha3d-bg-elevated': 'rgba(250, 253, 251, 0.90)',
      '--ha3d-surface': '#ffffff',
      '--ha3d-surface-subtle': '#e6f0e9',
      '--ha3d-sidebar-bg': 'rgba(246, 251, 247, 0.82)',
      '--ha3d-border': 'rgba(64, 112, 88, 0.16)',
      '--ha3d-border-strong': 'rgba(64, 112, 88, 0.28)',
      '--ha3d-text': '#21352b',
      '--ha3d-text-muted': '#5e7569',
      '--ha3d-accent': '#3b8c66',
      '--ha3d-accent-contrast': '#ffffff',
      '--ha3d-accent-soft': 'rgba(59, 140, 102, 0.15)',
      '--ha3d-on-bg': '#e5f5ed',
      '--ha3d-on-border': 'rgba(59, 140, 102, 0.42)',
      '--ha3d-on-text': '#206344',
      '--ha3d-env-indoor-bg': '#f7ede0',
      '--ha3d-env-indoor-text': '#5c4124',
      '--ha3d-env-outdoor-bg': '#dff0e5',
      '--ha3d-env-outdoor-text': '#215437',
      '--ha3d-hotspot-bg': 'rgba(252, 255, 253, 0.92)',
      '--ha3d-hotspot-border': 'rgba(64, 112, 88, 0.24)',
      '--ha3d-hotspot-lit-bg': 'rgba(229, 246, 237, 0.96)',
      '--ha3d-hotspot-lit-ring': 'rgba(59, 140, 102, 0.65)',
      '--ha3d-offline-bg': 'rgba(110, 130, 120, 0.14)',
      '--ha3d-danger': '#d65d4a',
      '--ha3d-warn-bg': 'rgba(198, 128, 54, 0.14)',
      '--ha3d-warn-text': '#7a4816',
      '--ha3d-backdrop': 'rgba(28, 46, 36, 0.39)',
      '--ha3d-bottom-nav-bg': 'rgba(248, 253, 249, 0.94)',
      '--ha3d-shadow': '0 12px 30px rgba(38, 68, 52, 0.08)'
    }
  },

  'obsidian-pro': {
    id: 'obsidian-pro',
    label: '暗黑高密度控制台',
    shortLabel: '曜石黑',
    dark: true,
    swatch: '#1c1e22',
    accentHex: '#e09f3e',
    stageCanvasBg: '#141619',
    wallCapHex: '#8d8f93',
    exposure: 0.99,
    vars: {
      '--ha3d-shell-bg': 'linear-gradient(180deg, #17191d 0%, #101114 100%)',
      '--ha3d-stage-bg': 'radial-gradient(circle at 50% 42%, #22252b 0%, #121316 100%)',
      '--ha3d-bg': '#111214',
      '--ha3d-bg-elevated': 'rgba(28, 31, 36, 0.90)',
      '--ha3d-surface': '#1d2025',
      '--ha3d-surface-subtle': '#262a31',
      '--ha3d-sidebar-bg': 'rgba(21, 23, 27, 0.88)',
      '--ha3d-border': 'rgba(255, 255, 255, 0.10)',
      '--ha3d-border-strong': 'rgba(224, 159, 62, 0.36)',
      '--ha3d-text': '#f0f2f5',
      '--ha3d-text-muted': '#969da8',
      '--ha3d-accent': '#e09f3e',
      '--ha3d-accent-contrast': '#141518',
      '--ha3d-accent-soft': 'rgba(224, 159, 62, 0.18)',
      '--ha3d-on-bg': 'rgba(224, 159, 62, 0.16)',
      '--ha3d-on-border': 'rgba(224, 159, 62, 0.48)',
      '--ha3d-on-text': '#f7c87c',
      '--ha3d-env-indoor-bg': 'rgba(206, 145, 72, 0.18)',
      '--ha3d-env-indoor-text': '#f4d5ad',
      '--ha3d-env-outdoor-bg': 'rgba(72, 148, 102, 0.19)',
      '--ha3d-env-outdoor-text': '#c1ebd1',
      '--ha3d-hotspot-bg': 'rgba(26, 29, 34, 0.90)',
      '--ha3d-hotspot-border': 'rgba(255, 255, 255, 0.18)',
      '--ha3d-hotspot-lit-bg': 'rgba(46, 36, 20, 0.95)',
      '--ha3d-hotspot-lit-ring': 'rgba(224, 159, 62, 0.85)',
      '--ha3d-offline-bg': 'rgba(148, 156, 168, 0.16)',
      '--ha3d-danger': '#ef6b59',
      '--ha3d-warn-bg': 'rgba(224, 159, 62, 0.16)',
      '--ha3d-warn-text': '#f4c77b',
      '--ha3d-backdrop': 'rgba(6, 7, 10, 0.58)',
      '--ha3d-bottom-nav-bg': 'rgba(22, 24, 28, 0.95)',
      '--ha3d-shadow': '0 14px 36px rgba(0, 0, 0, 0.5)'
    }
  },

  'glass-minimal': {
    id: 'glass-minimal',
    label: '极简清透白',
    shortLabel: '极简纯白',
    dark: false,
    swatch: '#f2f4f8',
    accentHex: '#2d3748',
    stageCanvasBg: '#eef1f6',
    wallCapHex: '#bcc2cc',
    exposure: 1.05,
    vars: {
      '--ha3d-shell-bg': 'linear-gradient(180deg, #fbfcfe 0%, #eff2f7 100%)',
      '--ha3d-stage-bg': 'radial-gradient(circle at 50% 42%, #ffffff 0%, #e8edf4 100%)',
      '--ha3d-bg': '#f7f8fa',
      '--ha3d-bg-elevated': 'rgba(255, 255, 255, 0.92)',
      '--ha3d-surface': '#ffffff',
      '--ha3d-surface-subtle': '#eef1f6',
      '--ha3d-sidebar-bg': 'rgba(250, 251, 253, 0.86)',
      '--ha3d-border': 'rgba(45, 55, 72, 0.13)',
      '--ha3d-border-strong': 'rgba(45, 55, 72, 0.25)',
      '--ha3d-text': '#1d2430',
      '--ha3d-text-muted': '#677284',
      '--ha3d-accent': '#2d3748',
      '--ha3d-accent-contrast': '#ffffff',
      '--ha3d-accent-soft': 'rgba(45, 55, 72, 0.10)',
      '--ha3d-on-bg': '#fef9ec',
      '--ha3d-on-border': 'rgba(206, 146, 52, 0.45)',
      '--ha3d-on-text': '#7c5114',
      '--ha3d-env-indoor-bg': '#f9efe3',
      '--ha3d-env-indoor-text': '#5c4124',
      '--ha3d-env-outdoor-bg': '#e7f3eb',
      '--ha3d-env-outdoor-text': '#285238',
      '--ha3d-hotspot-bg': 'rgba(255, 255, 255, 0.94)',
      '--ha3d-hotspot-border': 'rgba(45, 55, 72, 0.20)',
      '--ha3d-hotspot-lit-bg': 'rgba(255, 248, 230, 0.96)',
      '--ha3d-hotspot-lit-ring': 'rgba(214, 152, 52, 0.72)',
      '--ha3d-offline-bg': 'rgba(100, 116, 139, 0.14)',
      '--ha3d-danger': '#dc5646',
      '--ha3d-warn-bg': 'rgba(202, 138, 48, 0.14)',
      '--ha3d-warn-text': '#7c4c14',
      '--ha3d-backdrop': 'rgba(24, 32, 46, 0.39)',
      '--ha3d-bottom-nav-bg': 'rgba(255, 255, 255, 0.95)',
      '--ha3d-shadow': '0 12px 30px rgba(24, 36, 56, 0.07)'
    }
  }
});

/**
 * Resolve effective theme object from config theme ID (including `"auto"`).
 */
export function resolveTheme(themeId = 'warm-ivory', hass = null) {
  if (themeId === 'auto') {
    const isDark = Boolean(hass?.themes?.darkMode);
    return isDark ? THEMES['midnight-gold'] : THEMES['warm-ivory'];
  }
  if (themeId && Object.hasOwn(THEMES, themeId)) {
    return THEMES[themeId];
  }
  return THEMES['warm-ivory'];
}

/**
 * Apply theme CSS custom properties onto card host/shell element.
 */
export function applyThemeVars(targetEl, themeDef) {
  if (!targetEl || !themeDef?.vars) return;
  targetEl.setAttribute('data-theme', themeDef.id);
  targetEl.setAttribute('data-dark', String(Boolean(themeDef.dark)));
  for (const [prop, val] of Object.entries(themeDef.vars)) {
    targetEl.style.setProperty(prop, val);
  }
}
