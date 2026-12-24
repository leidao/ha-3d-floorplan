/**
 * Warm-Minimalist CSS stylesheet for <ha-3d-home-card>.
 * Designed for both desktop wide dashboards and 390x844 mobile portrait viewports.
 */
export const CARD_STYLES = `
  :host {
    display: block;
    --ha3d-bg: #f6efe4;
    --ha3d-bg-elevated: rgba(252, 248, 242, 0.88);
    --ha3d-surface: #fffdf9;
    --ha3d-border: rgba(128, 108, 84, 0.16);
    --ha3d-text: #2c3531;
    --ha3d-text-muted: #766d62;
    --ha3d-accent: #c47d3e;
    --ha3d-accent-soft: rgba(196, 125, 62, 0.15);
    --ha3d-on-bg: #fff4e2;
    --ha3d-on-border: rgba(201, 132, 58, 0.42);
    --ha3d-offline-bg: rgba(140, 133, 124, 0.14);
    --ha3d-warn-bg: rgba(198, 122, 54, 0.14);
    --ha3d-warn-text: #7d4719;
    --ha3d-radius-lg: 20px;
    --ha3d-radius-md: 13px;
    --ha3d-radius-pill: 999px;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Segoe UI", sans-serif;
    color: var(--ha3d-text);
  }

  * {
    box-sizing: border-box;
  }

  .card-shell {
    position: relative;
    display: flex;
    flex-direction: column;
    background: radial-gradient(circle at 50% 34%, #faf5ec 0%, #efe6d8 100%);
    border: 1px solid var(--ha3d-border);
    border-radius: var(--ha3d-radius-lg);
    overflow: hidden;
    box-shadow: 0 10px 30px rgba(74, 58, 40, 0.07);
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
    border-bottom: 1px solid rgba(198, 122, 54, 0.22);
  }

  .banner-bar[hidden] {
    display: none !important;
  }

  .banner-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #c97834;
    flex-shrink: 0;
  }

  .top-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 14px 8px;
    z-index: 3;
  }

  .title-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .card-title {
    margin: 0;
    font-size: 15.5px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--ha3d-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .brief-toggle-btn {
    border: 1px solid var(--ha3d-border);
    background: var(--ha3d-bg-elevated);
    color: var(--ha3d-text-muted);
    border-radius: var(--ha3d-radius-pill);
    padding: 3px 10px;
    font-size: 11.5px;
    cursor: pointer;
    transition: background 0.16s ease, color 0.16s ease;
  }

  .brief-toggle-btn:hover {
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
  }

  .brief-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 0 14px 8px;
    z-index: 3;
  }

  .brief-row[hidden] {
    display: none !important;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: var(--ha3d-radius-pill);
    background: var(--ha3d-bg-elevated);
    border: 1px solid var(--ha3d-border);
    font-size: 12px;
    font-weight: 500;
    color: var(--ha3d-text);
    backdrop-filter: blur(8px);
    white-space: nowrap;
  }

  .pill.active {
    background: var(--ha3d-on-bg);
    border-color: var(--ha3d-on-border);
    color: #8c521e;
  }

  .pill-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #b5aba0;
  }

  .pill.active .pill-dot {
    background: #d98838;
    box-shadow: 0 0 6px rgba(217, 136, 56, 0.55);
  }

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
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(198, 132, 58, 0.14);
    border: 1px solid rgba(198, 132, 58, 0.3);
    color: #844c19;
    font-size: 11px;
    font-weight: 500;
    width: fit-content;
  }

  .stage-wrap {
    position: relative;
    width: 100%;
    height: 390px;
    min-height: 290px;
    overflow: hidden;
  }

  @media (max-width: 600px) {
    .stage-wrap {
      height: 320px;
      min-height: 260px;
    }
  }

  .canvas-host {
    width: 100%;
    height: 100%;
  }

  .stage-controls {
    position: absolute;
    right: 12px;
    bottom: 12px;
    display: flex;
    align-items: center;
    gap: 6px;
    z-index: 4;
  }

  .ctrl-group {
    display: inline-flex;
    background: var(--ha3d-bg-elevated);
    border: 1px solid var(--ha3d-border);
    border-radius: var(--ha3d-radius-pill);
    padding: 2px;
    backdrop-filter: blur(10px);
    box-shadow: 0 4px 12px rgba(60, 45, 30, 0.08);
  }

  .ctrl-btn {
    border: none;
    background: transparent;
    color: var(--ha3d-text-muted);
    font-size: 12px;
    font-weight: 500;
    padding: 5px 11px;
    border-radius: var(--ha3d-radius-pill);
    cursor: pointer;
    transition: all 0.16s ease;
  }

  .ctrl-btn:hover {
    color: var(--ha3d-text);
  }

  .ctrl-btn[aria-pressed="true"] {
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    font-weight: 600;
    box-shadow: 0 1px 4px rgba(50, 38, 26, 0.1);
  }

  .notice-toast {
    position: absolute;
    left: 12px;
    bottom: 12px;
    max-width: calc(100% - 210px);
    padding: 6px 11px;
    border-radius: 11px;
    background: rgba(252, 247, 239, 0.94);
    border: 1px solid rgba(176, 130, 84, 0.32);
    color: #6b4c2b;
    font-size: 12px;
    line-height: 1.35;
    backdrop-filter: blur(8px);
    z-index: 4;
  }

  .notice-toast[hidden] {
    display: none !important;
  }

  @media (max-width: 600px) {
    .notice-toast {
      bottom: 50px;
      max-width: calc(100% - 24px);
    }
  }

  .room-pin-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 3;
  }

  .room-pin {
    position: absolute;
    transform: translate(-50%, -50%);
    pointer-events: auto;
    border: 1px solid rgba(120, 100, 78, 0.22);
    background: rgba(255, 252, 246, 0.82);
    color: #3a423e;
    padding: 2.5px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    backdrop-filter: blur(6px);
    transition: transform 0.14s ease, background 0.14s ease, border-color 0.14s ease;
    white-space: nowrap;
  }

  .room-pin:hover {
    transform: translate(-50%, -50%) scale(1.05);
    background: #fffdf9;
  }

  .room-pin.lit {
    background: rgba(255, 243, 222, 0.92);
    border-color: rgba(204, 134, 58, 0.55);
    color: #824916;
  }

  .room-pin.selected {
    box-shadow: 0 0 0 2px rgba(196, 125, 62, 0.35);
  }

  /* Room Grouped Device Drawer */
  .drawer-section {
    background: rgba(255, 252, 247, 0.92);
    border-top: 1px solid var(--ha3d-border);
    padding: 10px 14px 14px;
  }

  .drawer-section[hidden] {
    display: none !important;
  }

  .room-tabs {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    padding-bottom: 8px;
    scrollbar-width: none;
  }

  .room-tabs::-webkit-scrollbar {
    display: none;
  }

  .room-tab {
    border: 1px solid var(--ha3d-border);
    background: transparent;
    color: var(--ha3d-text-muted);
    padding: 4.5px 11px;
    border-radius: var(--ha3d-radius-pill);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: all 0.15s ease;
  }

  .room-tab[aria-selected="true"] {
    background: var(--ha3d-text);
    border-color: var(--ha3d-text);
    color: #fffdf9;
  }

  .device-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
    gap: 9px;
  }

  @media (max-width: 520px) {
    .device-grid {
      grid-template-columns: 1fr;
    }
  }

  .device-tile {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-radius: var(--ha3d-radius-md);
    background: var(--ha3d-surface);
    border: 1px solid var(--ha3d-border);
    transition: background 0.16s ease, border-color 0.16s ease;
  }

  .device-tile.is-on {
    background: var(--ha3d-on-bg);
    border-color: var(--ha3d-on-border);
  }

  .device-tile.is-offline {
    opacity: 0.72;
  }

  .tile-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .tile-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .tile-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--ha3d-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tile-sub {
    font-size: 11.5px;
    color: var(--ha3d-text-muted);
  }

  .toggle-btn {
    border: 1px solid var(--ha3d-border);
    background: #f2ebe0;
    color: var(--ha3d-text);
    border-radius: var(--ha3d-radius-pill);
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
    transition: all 0.14s ease;
  }

  .device-tile.is-on .toggle-btn {
    background: var(--ha3d-accent);
    border-color: var(--ha3d-accent);
    color: #fffdf9;
  }

  .toggle-btn:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  .slider-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 11.5px;
    color: var(--ha3d-text-muted);
  }

  .slider-label {
    width: 32px;
    flex-shrink: 0;
  }

  .slider-input {
    flex: 1;
    accent-color: var(--ha3d-accent);
    cursor: pointer;
    height: 18px;
  }

  .slider-val {
    width: 44px;
    text-align: right;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }

  .climate-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .mode-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .mode-btn {
    border: 1px solid var(--ha3d-border);
    background: #f6f0e6;
    color: var(--ha3d-text-muted);
    border-radius: 999px;
    padding: 3px 8px;
    font-size: 11px;
    cursor: pointer;
  }

  .mode-btn.active {
    background: var(--ha3d-accent);
    border-color: var(--ha3d-accent);
    color: #fff;
    font-weight: 600;
  }

  .stepper {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: #f6f0e6;
    border-radius: 999px;
    padding: 2px 6px;
  }

  .stepper.is-disabled {
    opacity: 0.52;
  }

  .step-btn {
    border: none;
    background: var(--ha3d-surface);
    color: var(--ha3d-text);
    width: 22px;
    height: 22px;
    border-radius: 50%;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    line-height: 1;
  }

  .step-btn:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }

  .cover-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .cover-act-btn {
    border: 1px solid var(--ha3d-border);
    background: #f3ece1;
    color: var(--ha3d-text);
    border-radius: 999px;
    padding: 4px 9px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.14s ease;
  }

  .cover-act-btn:hover:not(:disabled) {
    background: var(--ha3d-surface);
    border-color: rgba(196, 125, 62, 0.45);
  }

  .cover-act-btn:disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }

  .step-val {
    font-size: 12.5px;
    font-weight: 600;
    min-width: 44px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  .empty-hint {
    font-size: 12.5px;
    color: var(--ha3d-text-muted);
    padding: 8px 2px;
  }
`;
