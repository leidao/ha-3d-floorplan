/**
 * 豆包 3D 建房工作台（Studio）样式系统。
 * 延续样板间暖米白（Warm Ivory）建筑工作室质感，自动兼容深色页面主题，
 * 并在 < 768px 手机屏幕下自动收起 2D 复杂拖拽面板，保留丝滑 4 步粘贴看 3D 与复制 YAML 流程。
 */

export const STUDIO_STYLES = `
  .studio-page {
    max-width: 1420px;
    margin: 0 auto;
    padding: 12px 16px 36px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    color: var(--text, #2b332f);
  }

  .studio-topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 14px;
    padding: 10px 14px;
    border-radius: 16px;
    background: var(--bar-bg, rgba(255, 252, 247, 0.92));
    border: 1px solid var(--border, rgba(124, 104, 80, 0.18));
    backdrop-filter: blur(10px);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.05);
  }

  .studio-brand-cluster {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .studio-back-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid var(--border, rgba(124, 104, 80, 0.22));
    background: var(--seg-bg, #efe8dc);
    color: var(--text, #2b332f);
    padding: 6px 12px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 650;
    cursor: pointer;
    transition: all 0.15s ease;
    white-space: nowrap;
  }
  .studio-back-btn:hover {
    background: var(--seg-active, #fffdf9);
    border-color: var(--accent, #c27d38);
  }

  .studio-title-wrap {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .studio-title {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .studio-subtitle {
    font-size: 11px;
    color: var(--muted, #746b60);
  }

  .studio-wizard-steps {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    background: var(--seg-bg, #efe8dc);
    padding: 4px;
    border-radius: 14px;
    border: 1px solid var(--border, rgba(124, 104, 80, 0.16));
  }

  .studio-step-tab {
    border: none;
    background: transparent;
    color: var(--muted, #746b60);
    padding: 6px 11px;
    border-radius: 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: all 0.15s ease;
  }
  .studio-step-tab[aria-selected="true"] {
    background: var(--seg-active, #fffdf9);
    color: var(--text, #2b332f);
    font-weight: 700;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.1);
  }

  .studio-history-cluster {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .studio-icon-btn {
    border: 1px solid var(--border, rgba(124, 104, 80, 0.2));
    background: var(--seg-active, #fffdf9);
    color: var(--text, #2b332f);
    padding: 5px 10px;
    border-radius: 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: all 0.15s ease;
  }
  .studio-icon-btn:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }
  .studio-icon-btn:not(:disabled):hover {
    border-color: var(--accent, #c27d38);
  }

  .studio-workspace {
    display: grid;
    grid-template-columns: 420px minmax(0, 1fr);
    gap: 14px;
    align-items: start;
  }

  .studio-left-panel {
    background: var(--bar-bg, rgba(255, 252, 247, 0.94));
    border: 1px solid var(--border, rgba(124, 104, 80, 0.18));
    border-radius: 18px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 13px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.04);
  }

  .studio-step-pane {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .studio-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .studio-section-title {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
  }
  .studio-badge {
    font-size: 11px;
    font-weight: 650;
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(194, 125, 56, 0.14);
    color: var(--accent, #b56c27);
  }

  .studio-desc {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.55;
    color: var(--muted, #6f665b);
  }

  .studio-card-box {
    background: var(--seg-bg, #f2ece1);
    border: 1px solid var(--border, rgba(124, 104, 80, 0.16));
    border-radius: 13px;
    padding: 11px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .studio-code-pre,
  .studio-textarea {
    width: 100%;
    font-family: "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
    font-size: 12px;
    line-height: 1.5;
    border-radius: 11px;
    border: 1px solid var(--border, rgba(124, 104, 80, 0.24));
    background: var(--seg-active, #fffdf9);
    color: var(--text, #2b332f);
    padding: 10px 11px;
    resize: vertical;
  }
  .studio-textarea:focus {
    outline: 2px solid var(--accent, #c27d38);
    outline-offset: -1px;
  }

  .studio-code-pre {
    margin: 0;
    max-height: 150px;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .studio-primary-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border: none;
    background: linear-gradient(135deg, #c87e35 0%, #ae6622 100%);
    color: #fffdf9;
    padding: 8px 14px;
    border-radius: 11px;
    font-size: 12.5px;
    font-weight: 700;
    cursor: pointer;
    transition: filter 0.15s ease, transform 0.12s ease;
  }
  .studio-primary-btn:hover {
    filter: brightness(1.05);
  }
  body[data-page-dark="true"] .studio-primary-btn {
    background: linear-gradient(135deg, #dfb364 0%, #c4923e 100%);
    color: #141a24;
  }

  .studio-secondary-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    border: 1px solid var(--border, rgba(124, 104, 80, 0.24));
    background: var(--seg-active, #fffdf9);
    color: var(--text, #2b332f);
    padding: 7px 11px;
    border-radius: 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
  }
  .studio-secondary-btn:hover {
    border-color: var(--accent, #c27d38);
  }

  .studio-btn-row {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
  }

  .studio-starter-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 7px;
  }
  .studio-starter-btn {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 8px 9px;
    border-radius: 11px;
    border: 1px solid var(--border, rgba(124, 104, 80, 0.22));
    background: var(--seg-active, #fffdf9);
    color: var(--text, #2b332f);
    cursor: pointer;
    text-align: left;
    transition: all 0.15s ease;
  }
  .studio-starter-btn:hover {
    border-color: var(--accent, #c27d38);
    transform: translateY(-1px);
  }
  .studio-starter-btn strong {
    font-size: 11.5px;
  }
  .studio-starter-btn span {
    font-size: 10.5px;
    color: var(--muted, #746b60);
  }

  .studio-correction-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }

  .studio-toast {
    font-size: 12px;
    font-weight: 650;
    color: #1f6b45;
    background: rgba(42, 148, 94, 0.12);
    border: 1px solid rgba(42, 148, 94, 0.28);
    padding: 7px 11px;
    border-radius: 10px;
  }
  body[data-page-dark="true"] .studio-toast {
    color: #7ee2ad;
    background: rgba(42, 148, 94, 0.2);
  }

  /* 右侧双视图与顶部温和提示 / 诊断报错区 */
  .studio-right-stage {
    display: flex;
    flex-direction: column;
    gap: 11px;
    min-width: 0;
  }

  .studio-autofix-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 13px;
    border-radius: 13px;
    background: rgba(217, 155, 38, 0.14);
    border: 1px solid rgba(196, 134, 24, 0.34);
    color: #6e470b;
    font-size: 12px;
    line-height: 1.45;
  }
  body[data-page-dark="true"] .studio-autofix-banner {
    color: #f3ce85;
    background: rgba(217, 155, 38, 0.18);
  }

  .studio-error-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px;
    border-radius: 14px;
    background: rgba(186, 58, 42, 0.1);
    border: 1px solid rgba(186, 58, 42, 0.34);
    color: #7d2318;
  }
  body[data-page-dark="true"] .studio-error-card {
    color: #ffb4a8;
    background: rgba(186, 58, 42, 0.22);
  }
  .studio-error-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .studio-error-list {
    margin: 0;
    padding-left: 18px;
    font-size: 12px;
    line-height: 1.5;
  }

  .studio-dual-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 12px;
  }

  .studio-pane-card {
    background: var(--bar-bg, rgba(255, 252, 247, 0.94));
    border: 1px solid var(--border, rgba(124, 104, 80, 0.18));
    border-radius: 18px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    min-width: 0;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.04);
  }

  .studio-pane-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 10px;
  }
  .studio-pane-title {
    font-size: 13px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .studio-2d-host {
    position: relative;
    width: 100%;
    height: 430px;
    border-radius: 13px;
    background: #fbf8f3;
    border: 1px solid rgba(124, 104, 80, 0.18);
    overflow: hidden;
    touch-action: none;
    user-select: none;
  }
  .studio-2d-host svg {
    width: 100%;
    height: 100%;
    display: block;
  }

  .studio-3d-host {
    position: relative;
    width: 100%;
    height: 430px;
    border-radius: 13px;
    background: radial-gradient(circle at 50% 38%, #f8f2e7 0%, #e7decb 100%);
    border: 1px solid rgba(124, 104, 80, 0.18);
    overflow: hidden;
  }
  body[data-page-dark="true"] .studio-3d-host {
    background: radial-gradient(circle at 50% 38%, #1d2638 0%, #101521 100%);
  }

  .studio-furn-quickbar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 2px;
  }
  .studio-furn-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .studio-furn-chip {
    border: 1px solid var(--border, rgba(124, 104, 80, 0.22));
    background: var(--seg-bg, #efe8dc);
    color: var(--text, #2b332f);
    padding: 4px 8px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.12s ease;
  }
  .studio-furn-chip:hover {
    background: var(--seg-active, #fffdf9);
    border-color: var(--accent, #c27d38);
  }

  /* 步骤 ③ 设备匹配表 */
  .studio-entity-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 260px;
    overflow: auto;
    padding-right: 2px;
  }
  .studio-entity-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) 116px;
    align-items: center;
    gap: 8px;
    padding: 7px 9px;
    border-radius: 10px;
    background: var(--seg-active, #fffdf9);
    border: 1px solid var(--border, rgba(124, 104, 80, 0.16));
    font-size: 11.5px;
  }
  .studio-entity-meta {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .studio-entity-name {
    font-weight: 650;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .studio-entity-id {
    font-size: 10.5px;
    color: var(--muted, #746b60);
    font-family: "SF Mono", Menlo, monospace;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .studio-room-select {
    width: 100%;
    padding: 4px 6px;
    border-radius: 8px;
    border: 1px solid var(--border, rgba(124, 104, 80, 0.26));
    background: var(--seg-bg, #efe8dc);
    color: var(--text, #2b332f);
    font-size: 11.5px;
  }

  .studio-guide-ol {
    margin: 0;
    padding-left: 18px;
    font-size: 12px;
    line-height: 1.65;
    color: var(--text, #2b332f);
  }

  .studio-advanced-details {
    border: 1px solid var(--border, rgba(124, 104, 80, 0.2));
    border-radius: 12px;
    padding: 9px 12px;
    background: var(--seg-bg, #efe8dc);
  }
  .studio-advanced-details summary {
    cursor: pointer;
    font-size: 12px;
    font-weight: 650;
    color: var(--muted, #6f665b);
  }

  .studio-mobile-2d-notice {
    display: none;
    padding: 9px 12px;
    border-radius: 12px;
    background: var(--seg-bg, #efe8dc);
    border: 1px solid var(--border, rgba(124, 104, 80, 0.2));
    font-size: 12px;
    color: var(--muted, #6e6559);
    line-height: 1.45;
  }

  @media (max-width: 1120px) {
    .studio-workspace {
      grid-template-columns: 1fr;
    }
  }

  @media (max-width: 767px) {
    .studio-page {
      padding: 8px 10px 28px;
      gap: 10px;
    }
    .studio-topbar {
      padding: 9px 11px;
    }
    .studio-wizard-steps {
      width: 100%;
      overflow-x: auto;
      flex-wrap: nowrap;
    }
    .studio-2d-pane {
      display: none !important;
    }
    .studio-mobile-2d-notice {
      display: block;
    }
    .studio-dual-grid {
      grid-template-columns: 1fr;
    }
    .studio-3d-host {
      height: 300px;
    }
    .studio-starter-grid {
      grid-template-columns: 1fr;
    }
  }
`;
