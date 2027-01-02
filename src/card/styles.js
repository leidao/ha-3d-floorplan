/**
 * Flagship Responsive Stylesheet for <ha-3d-home-card> v2.0 (`src/card/styles.js`).
 * Supports 6 data-driven warm-minimalist & dark themes, dual-column 64/36 desktop layout,
 * clickable header pills & quick drawers, 3D top-corner layer HUD + bottom-edge mini control bar
 * (disabling expensive WebGL backdrop-filter blur on mobile in favor of high-contrast warm translucent fill),
 * 3x2 climate presets, inline error & Doubao fix-prompt card, static snapshot fade, and zero mobile overflow.
 */
export const CARD_STYLES = `
  :host {
    display: block;
    max-width: 100%;
    --ha3d-shell-bg: linear-gradient(180deg, #faf6ef 0%, #f1e8db 100%);
    --ha3d-stage-bg: radial-gradient(circle at 50% 42%, #fcf8f1 0%, #eae0cf 100%);
    --ha3d-bg: #f5efe6;
    --ha3d-bg-elevated: rgba(253, 250, 244, 0.92);
    --ha3d-surface: #fffdf9;
    --ha3d-surface-subtle: #f4ede1;
    --ha3d-sidebar-bg: rgba(252, 248, 241, 0.78);
    --ha3d-border: rgba(128, 108, 84, 0.17);
    --ha3d-border-strong: rgba(128, 108, 84, 0.28);
    --ha3d-text: #2b332f;
    --ha3d-text-muted: #746b60;
    --ha3d-accent: #c27d38;
    --ha3d-accent-contrast: #fffdf9;
    --ha3d-accent-soft: rgba(194, 125, 56, 0.15);
    --ha3d-on-bg: #fff4e3;
    --ha3d-on-border: rgba(194, 125, 56, 0.44);
    --ha3d-on-text: #874e18;
    --ha3d-env-indoor-bg: #f8ede0;
    --ha3d-env-indoor-text: #5c3f22;
    --ha3d-env-outdoor-bg: #e7f2ea;
    --ha3d-env-outdoor-text: #2b5239;
    --ha3d-hotspot-bg: rgba(255, 252, 246, 0.92);
    --ha3d-hotspot-border: rgba(122, 102, 78, 0.26);
    --ha3d-hotspot-lit-bg: rgba(255, 244, 224, 0.96);
    --ha3d-hotspot-lit-ring: rgba(204, 132, 54, 0.62);
    --ha3d-offline-bg: rgba(140, 133, 124, 0.15);
    --ha3d-danger: #d65d4a;
    --ha3d-warn-bg: rgba(198, 122, 54, 0.14);
    --ha3d-warn-text: #7d4719;
    --ha3d-backdrop: rgba(56, 38, 22, 0.39);
    --ha3d-bottom-nav-bg: rgba(253, 249, 242, 0.95);
    --ha3d-shadow: 0 12px 32px rgba(74, 58, 40, 0.08);
    --ha3d-radius-lg: 20px;
    --ha3d-radius-md: 14px;
    --ha3d-radius-pill: 999px;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Segoe UI", sans-serif;
    color: var(--ha3d-text);
  }

  * { box-sizing: border-box; }
  [hidden] { display: none !important; }

  .card-shell {
    position: relative;
    display: flex;
    flex-direction: column;
    max-width: 100%;
    background: var(--ha3d-shell-bg);
    color: var(--ha3d-text);
    border: 1px solid var(--ha3d-border);
    border-radius: var(--ha3d-radius-lg);
    overflow: hidden;
    box-shadow: var(--ha3d-shadow);
    transition: background 0.3s ease, color 0.3s ease, border-color 0.3s ease;
  }

  .card-shell.drawer-locked { overflow: hidden; }

  .card-shell.is-fullscreen {
    position: fixed;
    inset: 0;
    z-index: 9999;
    border-radius: 0;
    height: 100vh;
    width: 100vw;
  }

  .card-shell.is-fullscreen .overview-layout {
    display: block;
    height: calc(100vh - 58px);
  }

  .card-shell.is-fullscreen .overview-sidebar { display: none !important; }

  .card-shell.is-fullscreen .stage-wrap {
    height: 100% !important;
    min-height: 100% !important;
    max-height: 100% !important;
    border-right: none;
  }

  .banner-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    font-size: 12.5px;
    line-height: 1.4;
    background: var(--ha3d-warn-bg);
    color: var(--ha3d-warn-text);
    border-bottom: 1px solid var(--ha3d-border);
  }

  .banner-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ha3d-accent);
    flex-shrink: 0;
  }

  .top-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    padding: 11px 16px;
    border-bottom: 1px solid var(--ha3d-border);
    background: var(--ha3d-bg-elevated);
    backdrop-filter: blur(12px);
    z-index: 5;
  }

  .header-left {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .card-title {
    margin: 0;
    font-size: 15.5px;
    font-weight: 650;
    letter-spacing: -0.01em;
    color: var(--ha3d-text);
    line-height: 1.3;
  }

  .header-center-nav {
    display: inline-flex;
    align-items: center;
    background: var(--ha3d-surface-subtle);
    border: 1px solid var(--ha3d-border);
    border-radius: var(--ha3d-radius-pill);
    padding: 3px;
    gap: 2px;
    flex-shrink: 0;
  }

  .nav-tab-btn {
    border: none;
    background: transparent;
    color: var(--ha3d-text-muted);
    font-size: 12.5px;
    font-weight: 600;
    padding: 5px 14px;
    border-radius: var(--ha3d-radius-pill);
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.18s ease, color 0.18s ease;
  }

  .nav-tab-btn:hover { color: var(--ha3d-text); }

  .nav-tab-btn[aria-selected="true"] {
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    box-shadow: 0 1px 5px rgba(0, 0, 0, 0.09);
  }

  .header-right-pills {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    flex: 1 1 auto;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: var(--ha3d-radius-pill);
    background: var(--ha3d-surface);
    border: 1px solid var(--ha3d-border);
    font-family: inherit;
    font-size: 12px;
    font-weight: 500;
    line-height: 1.25;
    color: var(--ha3d-text);
    white-space: nowrap;
    flex-shrink: 0;
    transition: background 0.2s ease, border-color 0.2s ease, color 0.2s ease;
  }

  .pill-clickable { cursor: pointer; }
  .pill-clickable:hover { border-color: var(--ha3d-accent); }

  .pill.active {
    background: var(--ha3d-on-bg);
    border-color: var(--ha3d-on-border);
    color: var(--ha3d-on-text);
  }

  .pill-warn {
    background: var(--ha3d-warn-bg);
    border-color: var(--ha3d-on-border);
    color: var(--ha3d-warn-text);
    font-weight: 600;
  }

  .pill-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ha3d-text-muted);
    opacity: 0.6;
  }

  .pill.active .pill-dot {
    background: var(--ha3d-accent);
    opacity: 1;
    box-shadow: 0 0 6px var(--ha3d-accent);
  }

  .mobile-bottom-nav { display: none; }

  @media (max-width: 767px) {
    .header-center-nav { display: none !important; }
    .top-header { padding: 10px 12px; gap: 6px 8px; backdrop-filter: none; }
    .header-left { width: 100%; justify-content: space-between; }
    .card-title { font-size: 14.5px; }
    .header-right-pills { width: 100%; justify-content: flex-start; gap: 5px; }
    .pill { padding: 3.5px 8.5px; font-size: 11.5px; }
    .card-shell { padding-bottom: 88px; }

    .mobile-bottom-nav {
      position: fixed;
      left: 50%;
      bottom: 10px;
      transform: translateX(-50%);
      width: calc(100% - 24px);
      max-width: 420px;
      display: flex;
      align-items: center;
      justify-content: space-around;
      gap: 4px;
      padding: 5px;
      border-radius: var(--ha3d-radius-pill);
      background: var(--ha3d-bottom-nav-bg);
      border: 1px solid var(--ha3d-border-strong);
      box-shadow: 0 8px 26px rgba(0, 0, 0, 0.16), 0 0 0 10px var(--ha3d-bg);
      z-index: 30;
    }

    .card-shell.drawer-locked .mobile-bottom-nav { display: none !important; }

    .mobile-nav-btn {
      flex: 1;
      border: none;
      background: transparent;
      color: var(--ha3d-text-muted);
      padding: 8px 10px;
      border-radius: var(--ha3d-radius-pill);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }

    .mobile-nav-btn[aria-selected="true"] {
      background: var(--ha3d-accent);
      color: var(--ha3d-accent-contrast);
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14);
    }
  }

  .overview-layout {
    display: grid;
    grid-template-columns: minmax(0, 1.78fr) minmax(310px, 1fr);
    align-items: stretch;
  }

  @media (max-width: 899px) {
    .overview-layout { display: flex; flex-direction: column; }
  }

  .stage-wrap {
    position: relative;
    width: 100%;
    height: 530px;
    min-height: 530px;
    max-height: 530px;
    background: var(--ha3d-stage-bg);
    border-right: 1px solid var(--ha3d-border);
    overflow: hidden;
  }

  @media (max-width: 899px) {
    .stage-wrap {
      height: 350px;
      min-height: 350px;
      max-height: 350px;
      border-right: none;
      border-bottom: 1px solid var(--ha3d-border);
    }
  }

  @media (max-width: 600px) {
    .stage-wrap {
      height: 274px;
      min-height: 274px;
      max-height: 274px;
    }
  }

  .canvas-host { width: 100%; height: 100%; }

  /* <100ms Static Snapshot Instant Paint & Context-Loss Fallback Overlay */
  .stage-snapshot-overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
    z-index: 2;
    opacity: 1;
    transition: opacity 0.28s ease;
  }

  .stage-snapshot-overlay.is-faded { opacity: 0; }

  /* Inline Floorplan Parse Error / OOM Crash-Guard Stage Card */
  .stage-overlay-card {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: min(calc(100% - 28px), 420px);
    max-height: calc(100% - 28px);
    overflow-y: auto;
    padding: 14px 16px;
    border-radius: var(--ha3d-radius-md);
    background: var(--ha3d-surface);
    border: 1px solid var(--ha3d-border-strong);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.16);
    display: flex;
    flex-direction: column;
    gap: 9px;
    z-index: 6;
  }

  .overlay-card-title {
    margin: 0;
    font-size: 13.5px;
    font-weight: 650;
    color: var(--ha3d-text);
  }

  .overlay-error-list {
    margin: 0;
    padding-left: 18px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--ha3d-warn-text);
  }

  .overlay-fix-pre {
    margin: 0;
    padding: 8px 10px;
    border-radius: 9px;
    background: var(--ha3d-surface-subtle);
    border: 1px solid var(--ha3d-border);
    font-size: 11px;
    line-height: 1.4;
    color: var(--ha3d-text-muted);
    white-space: pre-wrap;
    word-break: break-word;
  }

  /* 3D Top-Right Dynamic Layer Filter Capsules (房间 | 灯光 | 空调 | 窗帘) */
  .viewport-layer-hud {
    position: absolute;
    top: 12px;
    right: 12px;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2.5px;
    border-radius: var(--ha3d-radius-pill);
    background: var(--ha3d-bg-elevated);
    border: 1px solid var(--ha3d-border);
    backdrop-filter: blur(10px);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
    z-index: 4;
    max-width: calc(100% - 24px);
    overflow-x: auto;
  }

  .hud-layer-btn {
    border: none;
    background: transparent;
    color: var(--ha3d-text-muted);
    font-size: 11.5px;
    font-weight: 600;
    padding: 4.5px 10px;
    border-radius: var(--ha3d-radius-pill);
    cursor: pointer;
    white-space: nowrap;
  }

  .hud-layer-btn.active {
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.1);
  }

  /* Bottom-Edge Single-Hand Mini Control Bar */
  .viewport-mini-bar {
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: 48px;
    padding: 8px 10px;
    border-radius: 13px;
    background: var(--ha3d-bg-elevated);
    border: 1px solid var(--ha3d-border-strong);
    backdrop-filter: blur(10px);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12);
    display: flex;
    flex-direction: column;
    gap: 6px;
    z-index: 4;
  }

  .hud-mini-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .hud-mini-title {
    font-size: 11.5px;
    font-weight: 650;
    color: var(--ha3d-text);
  }

  .hud-mini-close {
    border: none;
    background: transparent;
    color: var(--ha3d-text-muted);
    font-size: 15px;
    line-height: 1;
    cursor: pointer;
    padding: 0 4px;
  }

  .hud-mini-chips {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    padding-bottom: 2px;
  }

  .hud-mini-chip {
    display: inline-flex;
    align-items: stretch;
    border-radius: 10px;
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface);
    flex-shrink: 0;
    overflow: hidden;
  }

  .hud-mini-chip.is-on {
    background: var(--ha3d-on-bg);
    border-color: var(--ha3d-on-border);
  }

  .hud-chip-toggle {
    border: none;
    background: transparent;
    color: inherit;
    padding: 5px 9px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    cursor: pointer;
    text-align: left;
  }

  .hud-chip-name {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ha3d-text);
    white-space: nowrap;
  }

  .hud-chip-state {
    font-size: 10.5px;
    color: var(--ha3d-text-muted);
    white-space: nowrap;
  }

  .hud-chip-detail {
    border: none;
    border-left: 1px solid var(--ha3d-border);
    background: transparent;
    color: var(--ha3d-accent);
    padding: 0 8px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  /* Stage Floating Bottom Toolbar */
  .stage-controls {
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: 12px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    pointer-events: none;
    z-index: 4;
  }

  .ctrl-cluster {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    pointer-events: auto;
  }

  .ctrl-group {
    display: inline-flex;
    background: var(--ha3d-bg-elevated);
    border: 1px solid var(--ha3d-border);
    border-radius: var(--ha3d-radius-pill);
    padding: 2px;
    backdrop-filter: blur(10px);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
  }

  .ctrl-btn {
    border: none;
    background: transparent;
    color: var(--ha3d-text-muted);
    font-size: 11.5px;
    font-weight: 550;
    padding: 5px 10px;
    border-radius: var(--ha3d-radius-pill);
    cursor: pointer;
    white-space: nowrap;
  }

  .ctrl-btn:hover { color: var(--ha3d-text); }

  .ctrl-btn[aria-pressed="true"] {
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    font-weight: 650;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.1);
  }

  .ctrl-txt-short { display: none; }

  @media (max-width: 767px) {
    /* Mobile GPU Rule: strictly disable large backdrop-filter blur over WebGL canvas! */
    .viewport-layer-hud,
    .viewport-mini-bar,
    .ctrl-group,
    .notice-toast,
    .hotspot-circle,
    .hotspot-label {
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
      background: var(--ha3d-surface);
    }
  }

  @media (max-width: 560px) {
    .stage-controls {
      left: 8px;
      right: 8px;
      bottom: 8px;
      flex-wrap: nowrap;
      gap: 4px;
    }
    .viewport-mini-bar { left: 8px; right: 8px; bottom: 42px; }
    .viewport-layer-hud { top: 8px; right: 8px; }
    .ctrl-cluster { flex-wrap: nowrap; gap: 4px; }
    .ctrl-btn { font-size: 11px; padding: 4px 7.5px; }
    .ctrl-txt-full { display: none; }
    .ctrl-txt-short { display: inline; }
  }

  .notice-toast {
    position: absolute;
    left: 12px;
    top: 12px;
    max-width: calc(100% - 24px);
    padding: 6px 11px;
    border-radius: 11px;
    background: var(--ha3d-bg-elevated);
    border: 1px solid var(--ha3d-border-strong);
    color: var(--ha3d-text);
    font-size: 12px;
    line-height: 1.35;
    backdrop-filter: blur(8px);
    z-index: 5;
  }

  .room-pin-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 3;
  }

  .room-hotspot {
    position: absolute;
    transform: translate(-50%, -50%);
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: none;
    background: transparent;
    padding: 0;
    cursor: pointer;
    color: var(--ha3d-text);
  }

  .hotspot-circle {
    position: relative;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--ha3d-hotspot-bg);
    border: 1.5px solid var(--ha3d-hotspot-border);
    color: var(--ha3d-text);
    backdrop-filter: blur(8px);
    box-shadow: 0 3px 10px rgba(0, 0, 0, 0.10);
    transition: transform 0.16s ease, border-color 0.2s ease, background 0.2s ease;
    flex-shrink: 0;
  }

  .room-hotspot:hover .hotspot-circle { transform: scale(1.08); }

  .room-hotspot.lit .hotspot-circle {
    background: var(--ha3d-hotspot-lit-bg);
    border-color: var(--ha3d-hotspot-lit-ring);
    box-shadow: 0 0 0 3px var(--ha3d-accent-soft), 0 4px 12px rgba(0, 0, 0, 0.12);
    color: var(--ha3d-accent);
  }

  .room-hotspot.selected .hotspot-circle {
    border-color: var(--ha3d-accent);
    box-shadow: 0 0 0 3px var(--ha3d-accent-soft);
  }

  .hotspot-lit-dot {
    position: absolute;
    top: -1px;
    right: -1px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #f0a830;
    border: 1.5px solid var(--ha3d-surface);
  }

  .hotspot-label {
    padding: 2px 7px;
    border-radius: var(--ha3d-radius-pill);
    background: var(--ha3d-hotspot-bg);
    border: 1px solid var(--ha3d-hotspot-border);
    color: var(--ha3d-text);
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    backdrop-filter: blur(6px);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
  }

  .room-hotspot.compact .hotspot-label { display: none; }
  .room-hotspot.compact:hover .hotspot-label,
  .room-hotspot.compact:focus-visible .hotspot-label { display: inline-block; }

  .hotspot-env-tag {
    padding: 1.5px 6px;
    border-radius: var(--ha3d-radius-pill);
    background: var(--ha3d-env-indoor-bg);
    color: var(--ha3d-env-indoor-text);
    border: 1px solid var(--ha3d-border);
    font-size: 10.5px;
    font-weight: 600;
    white-space: nowrap;
  }

  .overview-sidebar {
    display: flex;
    flex-direction: column;
    gap: 11px;
    padding: 12px 14px 14px;
    background: var(--ha3d-sidebar-bg);
    max-height: 530px;
    overflow-y: auto;
  }

  @media (max-width: 899px) {
    .overview-sidebar { max-height: none; overflow-y: visible; }
  }

  .overview-sidebar > * { flex-shrink: 0; }

  .health-alert-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 7px 11px;
    border-radius: 11px;
    border: 1px solid var(--ha3d-on-border);
    background: var(--ha3d-warn-bg);
    color: var(--ha3d-warn-text);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    text-align: left;
  }

  .health-badges-wrap {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .env-split-card {
    display: flex;
    flex-direction: column;
    border-radius: var(--ha3d-radius-md);
    border: 1px solid var(--ha3d-border);
    overflow: hidden;
    cursor: pointer;
    background: var(--ha3d-surface);
  }

  .env-split-main { display: grid; grid-template-columns: 1fr 1fr; }
  .env-split-main.single-col { grid-template-columns: 1fr; }

  .env-half {
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .env-half.indoor { background: var(--ha3d-env-indoor-bg); color: var(--ha3d-env-indoor-text); }
  .env-half.outdoor {
    background: var(--ha3d-env-outdoor-bg);
    color: var(--ha3d-env-outdoor-text);
    border-left: 1px solid var(--ha3d-border);
  }

  .env-tag-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 600;
    opacity: 0.84;
  }

  .env-primary-row { display: flex; align-items: baseline; gap: 8px; }

  .env-big-temp {
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
  }

  .env-inline-humi { font-size: 12px; font-weight: 600; opacity: 0.88; }

  .env-room-breakdown {
    padding: 8px 12px;
    border-top: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface);
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
    gap: 6px;
  }

  .env-mini-room {
    padding: 6px 8px;
    border-radius: 9px;
    background: var(--ha3d-surface-subtle);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .env-mini-name { font-size: 11px; color: var(--ha3d-text-muted); }
  .env-mini-val { font-size: 12.5px; font-weight: 650; color: var(--ha3d-text); font-variant-numeric: tabular-nums; }

  .scenes-block { display: flex; flex-direction: column; gap: 6px; }
  .sidebar-sec-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
  .sidebar-sec-title { font-size: 12px; font-weight: 650; color: var(--ha3d-text-muted); }

  .jump-link-btn {
    border: none;
    background: transparent;
    color: var(--ha3d-accent);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    padding: 0;
  }

  .scenes-row { display: flex; flex-wrap: wrap; gap: 6px; }

  .scene-pill-btn {
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    border-radius: var(--ha3d-radius-pill);
    padding: 5px 11px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .scene-pill-btn:hover {
    border-color: var(--ha3d-accent);
    background: var(--ha3d-on-bg);
    color: var(--ha3d-on-text);
  }

  .room-tabs { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }

  .room-tab {
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface);
    color: var(--ha3d-text-muted);
    padding: 4px 10px;
    border-radius: var(--ha3d-radius-pill);
    font-size: 11.5px;
    font-weight: 550;
    cursor: pointer;
    white-space: nowrap;
  }

  .room-tab[aria-selected="true"] {
    background: var(--ha3d-accent);
    border-color: var(--ha3d-accent);
    color: var(--ha3d-accent-contrast);
  }

  .device-grid { display: grid; grid-template-columns: 1fr; gap: 8px; }

  .device-tile {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 10px 12px;
    border-radius: var(--ha3d-radius-md);
    background: var(--ha3d-surface);
    border: 1px solid var(--ha3d-border);
  }

  .device-tile.is-on { background: var(--ha3d-on-bg); border-color: var(--ha3d-on-border); }
  .device-tile.is-offline { opacity: 0.72; }

  .tile-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .tile-info { display: flex; flex-direction: column; min-width: 0; cursor: pointer; }
  .tile-name { font-size: 13px; font-weight: 600; color: var(--ha3d-text); line-height: 1.3; }
  .tile-sub { font-size: 11.5px; color: var(--ha3d-text-muted); line-height: 1.35; }

  .offline-badge {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--ha3d-offline-bg);
    color: var(--ha3d-text-muted);
    font-size: 11px;
    font-weight: 500;
  }

  .fallback-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2.5px 8px;
    border-radius: 999px;
    background: var(--ha3d-warn-bg);
    border: 1px solid var(--ha3d-on-border);
    color: var(--ha3d-warn-text);
    font-size: 11px;
    font-weight: 550;
    width: fit-content;
  }

  .fallback-mini-tag {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--ha3d-warn-bg);
    color: var(--ha3d-warn-text);
    font-size: 10.5px;
    font-weight: 600;
  }

  .fav-star-badge { color: var(--ha3d-accent); font-size: 12px; }
  .warn-text { color: var(--ha3d-danger) !important; }

  .toggle-btn {
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface-subtle);
    color: var(--ha3d-text);
    border-radius: var(--ha3d-radius-pill);
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
    white-space: nowrap;
  }

  .device-tile.is-on .toggle-btn,
  .dev-row-card.is-on .toggle-btn,
  .toggle-btn.fav-on {
    background: var(--ha3d-accent);
    border-color: var(--ha3d-accent);
    color: var(--ha3d-accent-contrast);
  }

  .toggle-btn:disabled { cursor: not-allowed; opacity: 0.58; }

  .slider-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11.5px;
    color: var(--ha3d-text-muted);
  }

  .slider-label { width: 34px; flex-shrink: 0; }
  .slider-input { flex: 1; accent-color: var(--ha3d-accent); cursor: pointer; height: 20px; }
  .slider-val { width: 46px; text-align: right; font-variant-numeric: tabular-nums; flex-shrink: 0; }

  .climate-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .mode-pills { display: flex; flex-wrap: wrap; gap: 4px; }

  .mode-btn {
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface-subtle);
    color: var(--ha3d-text-muted);
    border-radius: 999px;
    padding: 3.5px 9px;
    font-size: 11.5px;
    cursor: pointer;
    white-space: nowrap;
  }

  .mode-btn.active {
    background: var(--ha3d-accent);
    border-color: var(--ha3d-accent);
    color: var(--ha3d-accent-contrast);
    font-weight: 600;
  }

  .stepper {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: var(--ha3d-surface-subtle);
    border-radius: 999px;
    padding: 2px 6px;
  }

  .stepper.is-disabled { opacity: 0.52; }

  .step-btn {
    border: none;
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    width: 23px;
    height: 23px;
    border-radius: 50%;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    line-height: 1;
  }

  .step-btn:disabled { cursor: not-allowed; opacity: 0.5; }

  .step-val {
    font-size: 12.5px;
    font-weight: 650;
    min-width: 45px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  .cover-actions { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }

  .cover-act-btn {
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface-subtle);
    color: var(--ha3d-text);
    border-radius: 999px;
    padding: 4px 9px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .cover-act-btn:disabled { cursor: not-allowed; opacity: 0.55; }

  /* 3x2 Climate Presets, Color-Temp Presets & Universal Quick Actions */
  .quick-presets-grid {
    display: grid;
    gap: 7px;
  }

  .quick-presets-grid.grid-3x2 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .quick-presets-grid.grid-2col {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  @media (max-width: 370px) {
    .quick-presets-grid.grid-3x2 {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .quick-preset-btn {
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    border-radius: 10px;
    padding: 7px 8px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    text-align: left;
  }

  .quick-preset-btn:hover {
    border-color: var(--ha3d-accent);
    background: var(--ha3d-on-bg);
    color: var(--ha3d-on-text);
  }

  .quick-preset-title { font-size: 12px; font-weight: 650; }
  .quick-preset-sub { font-size: 10.5px; color: var(--ha3d-text-muted); font-weight: 500; }

  .quick-confirm-bar {
    padding: 9px 10px;
    border-radius: 10px;
    background: var(--ha3d-warn-bg);
    border: 1px solid var(--ha3d-on-border);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .quick-confirm-txt {
    font-size: 12px;
    font-weight: 600;
    color: var(--ha3d-warn-text);
  }

  .quick-whitelist-note {
    font-size: 11.5px;
    color: var(--ha3d-text-muted);
    line-height: 1.4;
  }

  /* Tab 2: Devices Tab */
  .tab-panel-devices {
    display: flex;
    flex-direction: column;
    min-height: 460px;
    max-height: 620px;
  }

  .devices-sticky-header {
    position: sticky;
    top: 0;
    z-index: 4;
    background: var(--ha3d-bg-elevated);
    border-bottom: 1px solid var(--ha3d-border);
    padding: 10px 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .devices-room-bar,
  .devices-status-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .room-filter-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    padding: 5px 11px;
    border-radius: var(--ha3d-radius-pill);
    font-size: 12px;
    font-weight: 550;
    cursor: pointer;
    white-space: nowrap;
  }

  .room-filter-chip.active {
    background: var(--ha3d-accent);
    border-color: var(--ha3d-accent);
    color: var(--ha3d-accent-contrast);
    font-weight: 650;
  }

  .status-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
  .dot-running { background: #e59a2d; box-shadow: 0 0 5px rgba(229, 154, 45, 0.6); }
  .room-filter-chip.active .dot-running { background: #fff3d1; }
  .dot-offline { background: var(--ha3d-danger); }

  .status-filter-pill {
    border: 1px solid var(--ha3d-border);
    background: transparent;
    color: var(--ha3d-text-muted);
    padding: 3.5px 10px;
    border-radius: var(--ha3d-radius-pill);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .status-filter-pill.active {
    background: var(--ha3d-surface-subtle);
    border-color: var(--ha3d-border-strong);
    color: var(--ha3d-text);
  }

  .devices-scroll-list {
    flex: 1;
    overflow-y: auto;
    padding: 12px 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .room-collapse-group {
    border: 1px solid var(--ha3d-border);
    border-radius: var(--ha3d-radius-md);
    background: var(--ha3d-surface);
    overflow: hidden;
  }

  .room-group-header {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border: none;
    background: var(--ha3d-surface-subtle);
    color: var(--ha3d-text);
    cursor: pointer;
    text-align: left;
  }

  .room-group-title-wrap { display: inline-flex; align-items: center; gap: 7px; }
  .room-group-title { font-size: 13.5px; font-weight: 650; }
  .room-group-meta { font-size: 11.5px; color: var(--ha3d-text-muted); }
  .room-group-chevron { font-size: 12px; color: var(--ha3d-text-muted); }

  .room-devices-grid {
    padding: 10px 12px;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 9px;
  }

  .dev-row-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface);
  }

  .dev-row-card.is-on { background: var(--ha3d-on-bg); border-color: var(--ha3d-on-border); }
  .dev-row-card.is-offline { opacity: 0.72; }

  .dev-row-main {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: inherit;
    padding: 0;
    text-align: left;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .dev-row-name-line { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }

  /* Right Slide-Over Detail & Quick Drawers */
  .drawer-backdrop {
    position: absolute;
    inset: 0;
    background: var(--ha3d-backdrop);
    z-index: 34;
  }

  .slide-drawer {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(calc(100% - 28px), 388px);
    background: var(--ha3d-surface);
    border-left: 1px solid var(--ha3d-border-strong);
    box-shadow: -10px 0 30px rgba(0, 0, 0, 0.18);
    display: flex;
    flex-direction: column;
    z-index: 35;
    animation: ha3dSlideIn 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }

  @keyframes ha3dSlideIn {
    from { transform: translateX(100%); }
    to { transform: translateX(0); }
  }

  .slide-drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 13px 16px;
    border-bottom: 1px solid var(--ha3d-border);
  }

  .slide-drawer-title-box { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .slide-drawer-title { margin: 0; font-size: 15px; font-weight: 650; color: var(--ha3d-text); }
  .slide-drawer-sub { font-size: 11.5px; color: var(--ha3d-text-muted); }

  .slide-drawer-close {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface-subtle);
    color: var(--ha3d-text);
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
    flex-shrink: 0;
  }

  .drawer-subtabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    padding: 8px 16px;
    background: var(--ha3d-surface-subtle);
    border-bottom: 1px solid var(--ha3d-border);
  }

  .drawer-subtab-btn {
    border: none;
    background: transparent;
    color: var(--ha3d-text-muted);
    padding: 6px 8px;
    border-radius: var(--ha3d-radius-pill);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }

  .drawer-subtab-btn[aria-selected="true"] {
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
  }

  .slide-drawer-body { flex: 1; overflow-y: auto; padding: 14px 16px 22px; }
  .drawer-section-stack { display: flex; flex-direction: column; gap: 12px; }

  .drawer-info-card {
    padding: 12px;
    border-radius: 13px;
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface-subtle);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .fav-toggle-card { flex-direction: row; align-items: center; justify-content: space-between; }
  .history-range-pills { display: flex; gap: 6px; }

  .chart-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
  }

  .chart-card-head-right { display: inline-flex; align-items: center; gap: 6px; }

  .demo-sample-badge {
    display: inline-block;
    padding: 1.5px 7px;
    border-radius: 999px;
    background: var(--ha3d-warn-bg);
    border: 1px solid var(--ha3d-on-border);
    color: var(--ha3d-warn-text);
    font-size: 10.5px;
    font-weight: 600;
    white-space: nowrap;
  }

  .chart-card-title { font-weight: 600; color: var(--ha3d-text-muted); }
  .chart-card-cur { font-weight: 700; color: var(--ha3d-accent); font-variant-numeric: tabular-nums; }

  .history-svg-chart,
  .energy-bar-svg { width: 100%; height: auto; display: block; }

  .chart-grid-line { stroke: var(--ha3d-border); stroke-dasharray: 3 3; stroke-width: 1; }
  .chart-axis-text { fill: var(--ha3d-text-muted); font-size: 10px; font-family: inherit; }
  .chart-area-fill { fill: var(--ha3d-accent-soft); }
  .chart-line-stroke {
    fill: none;
    stroke: var(--ha3d-accent);
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .chart-end-dot { fill: var(--ha3d-accent); }

  .binary-timeline-wrap { display: flex; flex-direction: column; gap: 4px; }
  .timeline-caption { font-size: 11px; color: var(--ha3d-text-muted); }
  .binary-timeline-bar {
    display: flex;
    height: 8px;
    border-radius: 999px;
    overflow: hidden;
    background: var(--ha3d-border);
  }
  .timeline-seg { height: 100%; background: transparent; }
  .timeline-seg.on { background: var(--ha3d-accent); }

  .drawer-id-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .entity-id-code {
    font-size: 11.5px;
    padding: 4px 8px;
    border-radius: 7px;
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    word-break: break-all;
  }
  .drawer-meta-label { font-size: 11px; font-weight: 600; color: var(--ha3d-text-muted); }
  .drawer-cap-list { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
  .drawer-cap-item { display: flex; justify-content: space-between; font-size: 12px; gap: 8px; }
  .cap-k { color: var(--ha3d-text-muted); }
  .cap-v { font-weight: 600; color: var(--ha3d-text); text-align: right; }

  .scene-confirm-box { display: flex; flex-direction: column; gap: 14px; }
  .scene-confirm-desc { margin: 0; font-size: 13px; line-height: 1.5; color: var(--ha3d-text); }
  .drawer-kv-row { font-size: 12.5px; font-weight: 600; color: var(--ha3d-text); }
  .drawer-kv-row.warn { color: var(--ha3d-warn-text); }

  .scene-result-banner {
    padding: 9px 12px;
    border-radius: 11px;
    background: var(--ha3d-on-bg);
    border: 1px solid var(--ha3d-on-border);
    color: var(--ha3d-on-text);
    font-size: 12px;
    font-weight: 600;
  }

  .scene-confirm-actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }

  .drawer-primary-btn {
    border: none;
    background: var(--ha3d-accent);
    color: var(--ha3d-accent-contrast);
    padding: 8px 15px;
    border-radius: var(--ha3d-radius-pill);
    font-size: 12px;
    font-weight: 650;
    cursor: pointer;
  }

  .drawer-secondary-btn {
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface-subtle);
    color: var(--ha3d-text);
    padding: 8px 13px;
    border-radius: var(--ha3d-radius-pill);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }

  /* Tab 3: Energy Tab */
  .energy-tab-wrap { padding: 16px; display: flex; flex-direction: column; gap: 14px; }
  .energy-kpi-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  @media (max-width: 680px) { .energy-kpi-grid { grid-template-columns: 1fr; } }

  .energy-kpi-card {
    padding: 13px 15px;
    border-radius: var(--ha3d-radius-md);
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .kpi-label { font-size: 12px; font-weight: 600; color: var(--ha3d-text-muted); }
  .kpi-value { font-size: 22px; font-weight: 700; color: var(--ha3d-text); font-variant-numeric: tabular-nums; }
  .kpi-sub { font-size: 12px; color: var(--ha3d-accent); font-weight: 600; }

  .energy-section-card {
    padding: 14px 16px;
    border-radius: var(--ha3d-radius-md);
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-surface);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .tou-split-track {
    display: flex;
    height: 10px;
    border-radius: 999px;
    overflow: hidden;
    background: var(--ha3d-surface-subtle);
  }

  .tou-seg-peak { height: 100%; background: var(--ha3d-accent); }
  .tou-seg-valley { height: 100%; background: var(--ha3d-accent-soft); }

  .energy-section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .energy-section-title { margin: 0; font-size: 13.5px; font-weight: 650; color: var(--ha3d-text); }
  .energy-day-readout { font-size: 12px; font-weight: 600; color: var(--ha3d-accent); font-variant-numeric: tabular-nums; }

  .energy-bar-rect { fill: var(--ha3d-accent); opacity: 0.48; transition: opacity 0.15s ease; }
  .energy-bar-group:hover .energy-bar-rect,
  .energy-bar-group.selected .energy-bar-rect { opacity: 1; }

  .energy-rank-list { display: flex; flex-direction: column; gap: 9px; }
  .energy-rank-row { display: flex; flex-direction: column; gap: 4px; }
  .energy-rank-head { display: flex; justify-content: space-between; font-size: 12px; gap: 8px; }
  .energy-rank-name { font-weight: 600; color: var(--ha3d-text); }
  .energy-rank-val { color: var(--ha3d-text-muted); font-variant-numeric: tabular-nums; }
  .energy-rank-track { height: 7px; border-radius: 999px; background: var(--ha3d-surface-subtle); overflow: hidden; }
  .energy-rank-fill { height: 100%; border-radius: 999px; background: var(--ha3d-accent); }
  .energy-tariff-footnote { font-size: 11.5px; color: var(--ha3d-text-muted); text-align: right; }

  .empty-state-card,
  .empty-hint {
    padding: 16px 12px;
    text-align: center;
    font-size: 12.5px;
    color: var(--ha3d-text-muted);
  }

  .empty-state-title { font-weight: 650; color: var(--ha3d-text); margin-bottom: 4px; }
`;
