/**
 * 豆包 3D 建房工作台（Studio）主控制器。
 *
 * 4 步零命令行流程：
 *   ① 复制豆包两步提示词（或一键试用一居/两居/三居示例）
 *   ② 粘贴豆包输出（220ms 影子副本容错解析 + 2D 拖拽微调 + 3D 实时预览 + 30 步撤销重做 + 报错保画面）
 *   ③ 粘贴 HA 6 行模板导出的脱敏设备 JSON（纯本地自动按房间归类 + 手动改房间/隐藏 + 3D 亮灯试看）
 *   ④ 一键复制免传文件 floorplan_text YAML（附进阶纯 JS 下载 .glb + model_url YAML）
 */
import { createFloorplanViewer } from '../../src/engine/index.js';
import {
  STEP1_DOUBAO_PROMPT,
  STARTER_PRESETS,
  QUICK_CORRECTION_ISSUES,
  CORE_12_FURNITURE,
  HA_ENTITY_EXPORT_JINJA2,
  SAMPLE_HA_ENTITIES_JSON,
  buildStep2DoubaoPrompt,
  buildDoubaoCorrectionPrompt
} from './prompts.js';
import {
  parseForgiving,
  formatFixPrompt,
  toCompactText,
  validateFloorplan,
  compileToGlbBytes,
  patchFloorplan,
  renderSvg,
  matchEntities
} from './core-bridge.js';
import { createStudioCanvas2D } from './studio-canvas-2d.js';
import { STUDIO_STYLES } from './studio-styles.js';

const STORAGE_KEY_LAST_GOOD = 'studio_last_good_v2';
const MAX_HISTORY_STEPS = 30;
const DEBOUNCE_MS = 220;
const VALID_ENTITY_ID_RE = /^[a-z0-9_]+\.[a-z0-9_]+$/;

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function writeClipboardSafe(text) {
  const payload = String(text ?? '');
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(payload);
      return true;
    }
  } catch {
    // Fallback to hidden textarea copy below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = payload;
    ta.setAttribute('readonly', 'true');
    ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

function formatYamlObject(val, indent = 0) {
  const pad = ' '.repeat(indent);
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'boolean' || typeof val === 'number') return String(val);
  if (typeof val === 'string') return JSON.stringify(val);
  if (Array.isArray(val)) {
    if (val.length === 0) return '[]';
    return '\n' + val.map((it) => `${pad}- ${formatYamlObject(it, indent + 2)}`).join('\n');
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val).filter(([, v]) => {
      if (v === undefined || v === null) return false;
      if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) return false;
      return true;
    });
    if (entries.length === 0) return '{}';
    return (
      '\n' +
      entries
        .map(([k, v]) => {
          const safeKey = /^[a-zA-Z0-9_-]+$/.test(k) ? k : JSON.stringify(k);
          if (v && typeof v === 'object' && Object.keys(v).length > 0) {
            return `${pad}${safeKey}:${formatYamlObject(v, indent + 2)}`;
          }
          return `${pad}${safeKey}: ${formatYamlObject(v, indent + 2)}`;
        })
        .join('\n')
    );
  }
  return JSON.stringify(String(val));
}

function buildZeroUploadYaml({ title, themeId, compactText, bindings }) {
  const cleanCompact = String(compactText || '')
    .replace(/\r\n?|\u2028|\u2029/g, '\n')
    .trim();
  const indentedBlock = cleanCompact
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');

  const lines = [
    `type: custom:ha-3d-home-card`,
    `title: ${JSON.stringify(title || '我的三维家')}`,
    `default_camera: top`,
    `theme: ${JSON.stringify(themeId || 'warm-ivory')}`,
    `floorplan_text: |2`,
    indentedBlock
  ];

  const bindingsYaml = formatYamlObject(bindings || {}, 2);
  if (bindingsYaml === '{}') {
    lines.push(`bindings: {}`);
  } else {
    lines.push(`bindings:${bindingsYaml}`);
  }
  return lines.join('\n') + '\n';
}

function buildModelUrlYaml({ title, themeId, hash, bindings }) {
  const safeHash = String(hash || 'home0001').slice(0, 8);
  const fileName = `my-home.${safeHash}.glb`;
  const lines = [
    `type: custom:ha-3d-home-card`,
    `title: ${JSON.stringify(title || '我的三维家')}`,
    `model_url: ${JSON.stringify(`/local/ha-3d-home/${fileName}?v=${safeHash}`)}`,
    `default_camera: top`,
    `theme: ${JSON.stringify(themeId || 'warm-ivory')}`
  ];
  const bindingsYaml = formatYamlObject(bindings || {}, 2);
  if (bindingsYaml === '{}') {
    lines.push(`bindings: {}`);
  } else {
    lines.push(`bindings:${bindingsYaml}`);
  }
  return lines.join('\n') + '\n';
}

function loadSavedStudioDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_LAST_GOOD);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.rawText === 'string' && parsed.rawText.trim()) {
      return parsed;
    }
  } catch {
    // Ignore storage read issues
  }
  return null;
}

function saveStudioDraft(rawText, floorplan) {
  try {
    localStorage.setItem(
      STORAGE_KEY_LAST_GOOD,
      JSON.stringify({
        schema: '2.0',
        savedAt: Date.now(),
        rawText,
        floorplan
      })
    );
  } catch {
    // Ignore Safari private mode quota errors
  }
}

export async function mountStudioApp({ host, getThemeId, onBackToShowcase }) {
  if (!host) throw new Error('mountStudioApp requires a host container');

  if (!document.getElementById('ha3d-studio-styles')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'ha3d-studio-styles';
    styleEl.textContent = STUDIO_STYLES;
    document.head.appendChild(styleEl);
  }

  let activeStep = 1;
  let studioActive = true;
  let viewer = null;
  let camMode = 'axon';
  let nightPreview = false;
  let debounceTimer = 0;
  let viewerSwapQueue = Promise.resolve();

  // 当前最后一次成功编译的完好状态（报错时 100% 保留此状态不崩白屏）
  let lastGood = {
    rawText: '',
    compactText: '',
    floorplan: null,
    normalized: null,
    glbBytes: null,
    glbHash: 'init0001',
    svgMarkup: ''
  };
  let latestFixPrompt = '';

  // 30 步撤销 / 重做历史栈
  const historyStack = [];
  let historyIndex = -1;

  // 步骤 ③ 离线设备匹配状态
  let entityRows = [];
  let activeBindings = {
    lights: {},
    switches: {},
    climates: {},
    curtains: {},
    sensors: {},
    room_sensors: {}
  };

  const sampleStep2Text = toCompactText(STARTER_PRESETS['2br'].floorplan);
  const step2PromptText = buildStep2DoubaoPrompt(sampleStep2Text);

  host.innerHTML = `
    <div class="studio-page" data-testid="studio-app">
      <header class="studio-topbar">
        <div class="studio-brand-cluster">
          <button type="button" class="studio-back-btn" data-testid="back-to-showcase-btn">
            ← 6×6 样板间
          </button>
          <div class="studio-title-wrap">
            <h1 class="studio-title">豆包 3D 建房工作台</h1>
            <span class="studio-subtitle">纯浏览器离线编译 · 手机/网页免费豆包 5 分钟生成自家 3D 户型</span>
          </div>
        </div>

        <nav class="studio-wizard-steps" role="tablist" aria-label="4步建房向导">
          <button type="button" role="tab" class="studio-step-tab" data-studio-step="1" aria-selected="true">
            ① 复制豆包提示词
          </button>
          <button type="button" role="tab" class="studio-step-tab" data-studio-step="2" aria-selected="false">
            ② 粘贴并 2D/3D 微调
          </button>
          <button type="button" role="tab" class="studio-step-tab" data-studio-step="3" aria-selected="false">
            ③ 粘贴 HA 设备清单（可跳过）
          </button>
          <button type="button" role="tab" class="studio-step-tab" data-studio-step="4" aria-selected="false">
            ④ 一键复制挂进 HA
          </button>
        </nav>

        <div class="studio-history-cluster">
          <button type="button" class="studio-icon-btn" data-testid="studio-undo-btn" disabled title="撤销上一步 (Ctrl/Cmd+Z)">
            ↶ 撤销
          </button>
          <button type="button" class="studio-icon-btn" data-testid="studio-redo-btn" disabled title="重做下一步 (Ctrl/Cmd+Shift+Z)">
            ↷ 重做
          </button>
        </div>
      </header>

      <div class="studio-workspace">
        <aside class="studio-left-panel">
          <div class="studio-toast" data-testid="studio-toast" hidden></div>

          <!-- 步骤 ① -->
          <section class="studio-step-pane" data-step-pane="1">
            <div class="studio-section-head">
              <h2 class="studio-section-title">① 用免费豆包 / DeepSeek 看图算尺寸</h2>
              <span class="studio-badge">零代码</span>
            </div>
            <p class="studio-desc">
              打开手机或网页版免费豆包 / DeepSeek，上传一张户型图，按下面两步复制话术发给它即可。手头没图？直接点下方 3 套示例秒看效果：
            </p>

            <div class="studio-starter-grid">
              <button type="button" class="studio-starter-btn" data-starter-key="1br" data-testid="starter-1br">
                <strong>一居室示例</strong>
                <span>46㎡ 阳光公寓</span>
              </button>
              <button type="button" class="studio-starter-btn" data-starter-key="2br" data-testid="starter-2br">
                <strong>两居室示例</strong>
                <span>82㎡ 刚需两房</span>
              </button>
              <button type="button" class="studio-starter-btn" data-starter-key="3br" data-testid="starter-3br">
                <strong>三居室示例</strong>
                <span>112㎡ 通透三房</span>
              </button>
            </div>

            <div class="studio-card-box">
              <div class="studio-section-head">
                <strong style="font-size:12.5px;">第 1 步话术：发户型图，先让豆包列房间尺寸核对表</strong>
                <button type="button" class="studio-primary-btn" data-testid="copy-step1-prompt">
                  复制第 1 步提示词
                </button>
              </div>
              <pre class="studio-code-pre">${escapeHtml(STEP1_DOUBAO_PROMPT)}</pre>
            </div>

            <div class="studio-card-box">
              <div class="studio-section-head">
                <strong style="font-size:12.5px;">第 2 步话术：确认尺寸后，让豆包吐出极简文本</strong>
                <button type="button" class="studio-primary-btn" data-testid="copy-step2-prompt">
                  复制第 2 步提示词
                </button>
              </div>
              <pre class="studio-code-pre" data-testid="step2-prompt-pre">${escapeHtml(step2PromptText)}</pre>
            </div>

            <button type="button" class="studio-primary-btn" data-goto-step="2" data-testid="goto-step-2">
              已复制豆包回复，去第 ② 步粘贴 →
            </button>
          </section>

          <!-- 步骤 ② -->
          <section class="studio-step-pane" data-step-pane="2" hidden>
            <div class="studio-section-head">
              <h2 class="studio-section-title">② 粘贴豆包回复 & 实时微调</h2>
              <div class="studio-btn-row">
                <button type="button" class="studio-secondary-btn" data-starter-key="1br">一居</button>
                <button type="button" class="studio-secondary-btn" data-starter-key="2br">两居</button>
                <button type="button" class="studio-secondary-btn" data-starter-key="3br">三居</button>
              </div>
            </div>
            <p class="studio-desc">
              直接把豆包整段回复粘进来（带中文寒暄、代码块或全角符号都能自动识别），停顿即自动刷新右侧 2D 与 3D！
            </p>

            <textarea
              class="studio-textarea"
              data-testid="studio-input-textarea"
              rows="12"
              spellcheck="false"
              placeholder="在此粘贴豆包输出的户型文本，例如：\n[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0\n[主卧] 位置: 4.2, 0 | 尺寸: 3.6x3.8"
            ></textarea>

            <div class="studio-card-box">
              <strong style="font-size:12px;">哪里看着不对？点一下自动拼好发回豆包的中文纠错指令：</strong>
              <div class="studio-correction-grid" data-testid="correction-buttons">
                ${QUICK_CORRECTION_ISSUES.map(
                  (item) => `
                  <button
                    type="button"
                    class="studio-secondary-btn"
                    data-correction-key="${escapeHtml(item.key)}"
                    data-testid="fix-issue-${escapeHtml(item.key)}"
                  >
                    复制「${escapeHtml(item.label)}」纠错话术
                  </button>`
                ).join('')}
              </div>
              <textarea
                class="studio-textarea"
                data-testid="correction-prompt-box"
                rows="4"
                readonly
                hidden
              ></textarea>
            </div>

            <button type="button" class="studio-primary-btn" data-goto-step="3" data-testid="goto-step-3">
              户型没问题，去第 ③ 步配设备（可跳过）→
            </button>
          </section>

          <!-- 步骤 ③ -->
          <section class="studio-step-pane" data-step-pane="3" hidden>
            <div class="studio-section-head">
              <h2 class="studio-section-title">③ 离线粘贴 HA 设备清单（可跳过）</h2>
              <span class="studio-badge">隐私不出浏览器</span>
            </div>
            <p class="studio-desc">
              打开 Home Assistant「开发者工具 → 模板」，粘贴下面 6 行代码，把右侧生成的 JSON 粘回下方，自动按房间配好灯、空调、窗帘：
            </p>

            <div class="studio-card-box">
              <div class="studio-section-head">
                <strong style="font-size:12px;">HA 6 行轻量脱敏导出模板（无密码/Token/定位）</strong>
                <button type="button" class="studio-secondary-btn" data-testid="copy-ha-jinja-btn">
                  复制 6 行模板
                </button>
              </div>
              <pre class="studio-code-pre" data-testid="ha-jinja-pre">${escapeHtml(HA_ENTITY_EXPORT_JINJA2)}</pre>
            </div>

            <div class="studio-btn-row">
              <button type="button" class="studio-secondary-btn" data-testid="fill-sample-entities-btn">
                填入模拟设备清单试玩
              </button>
              <button type="button" class="studio-primary-btn" data-testid="preview-bindings-3d-btn">
                一键试看 3D 亮灯绑定效果
              </button>
            </div>

            <textarea
              class="studio-textarea"
              data-testid="ha-entities-textarea"
              rows="5"
              spellcheck="false"
              placeholder='粘贴 HA 模板导出的 {"entities": [...]} JSON 清单...'
            ></textarea>

            <div class="studio-desc" data-testid="entity-match-summary">尚未粘贴设备清单（不绑设备也可直接跳到第 ④ 步导出 3D 户型卡片）。</div>
            <div class="studio-entity-list" data-testid="matched-entity-list"></div>

            <button type="button" class="studio-primary-btn" data-goto-step="4" data-testid="goto-step-4">
              下一步：④ 一键复制挂进 HA →
            </button>
          </section>

          <!-- 步骤 ④ -->
          <section class="studio-step-pane" data-step-pane="4" hidden>
            <div class="studio-section-head">
              <h2 class="studio-section-title">④ 一键复制挂进 Home Assistant</h2>
              <span class="studio-badge">推荐免传文件</span>
            </div>
            <p class="studio-desc">
              纯小白首选免传文件模式：户型结构与设备绑定已全部打包进下方卡片 YAML，无需上传任何 .glb 模型文件！
            </p>

            <button type="button" class="studio-primary-btn" data-testid="copy-zero-glb-yaml-btn">
              一键复制免传文件 HA 卡片 YAML
            </button>

            <textarea
              class="studio-textarea"
              data-testid="zero-glb-yaml-box"
              rows="10"
              readonly
            ></textarea>

            <div class="studio-card-box">
              <strong style="font-size:12px;">纯新手 3 步粘贴指南（不改原默认首页）：</strong>
              <ol class="studio-guide-ol">
                <li>确认已在 HACS 或「设置 → 仪表盘 → 右上角 ⋮ → 资源」添加过 <code>ha-3d-home-card.js</code>（类型为 JavaScript 模块）。</li>
                <li>在「设置 → 仪表盘 → + 添加仪表盘」新建一个独立的「三维家」测试页面。</li>
                <li>进入新页面点右上角「编辑 → + 添加卡片 → 拉到底点 手动」，清空原有内容后直接粘贴保存！</li>
              </ol>
            </div>

            <details class="studio-advanced-details" data-testid="advanced-glb-export">
              <summary>进阶选项：下载独立 .glb 模型文件 + 复制 model_url 标准 YAML</summary>
              <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px;">
                <div class="studio-btn-row">
                  <button type="button" class="studio-secondary-btn" data-testid="download-glb-btn">
                    下载 .glb 模型文件
                  </button>
                  <button type="button" class="studio-secondary-btn" data-testid="copy-glb-yaml-btn">
                    复制 model_url 标准 YAML
                  </button>
                </div>
                <textarea
                  class="studio-textarea"
                  data-testid="glb-yaml-box"
                  rows="7"
                  readonly
                ></textarea>
              </div>
            </details>
          </section>
        </aside>

        <!-- 右侧双视图舞台 -->
        <section class="studio-right-stage">
          <div class="studio-autofix-banner" data-testid="studio-autofix-banner" hidden></div>

          <div class="studio-error-card" data-testid="studio-error-card" hidden>
            <div class="studio-error-head">
              <strong>解析未通过（已为您保留上一帧完好 3D 画面）：</strong>
              <button type="button" class="studio-primary-btn" data-testid="copy-fix-prompt-btn">
                一键复制 3 行豆包修复提示词
              </button>
            </div>
            <ul class="studio-error-list" data-testid="studio-error-list"></ul>
          </div>

          <div class="studio-mobile-2d-notice" data-testid="mobile-2d-hint">
            手机简明模式：可直接粘贴豆包户型实时看下方 3D 并复制 HA 配置；如需精细拖拽房间尺寸与家具位置请用电脑浏览器打开。
          </div>

          <div class="studio-dual-grid">
            <!-- 2D 交互平面图（手机 < 768px 自动隐藏） -->
            <div class="studio-pane-card studio-2d-pane" data-testid="studio-2d-pane">
              <div class="studio-pane-toolbar">
                <span class="studio-pane-title">
                  2D 交互平面图
                  <span class="studio-badge" data-testid="studio-selection-badge">点击房间或家具微调</span>
                </span>
                <div class="studio-btn-row">
                  <button type="button" class="studio-icon-btn" data-testid="furn-rotate-90" disabled>
                    ↻ 90°旋转
                  </button>
                  <button type="button" class="studio-icon-btn" data-testid="furn-delete" disabled>
                    删除家具
                  </button>
                </div>
              </div>

              <div class="studio-2d-host" data-testid="studio-2d-host"></div>

              <div class="studio-furn-quickbar">
                <span style="font-size:11.5px;color:var(--muted,#746b60);">
                  添加核心家具到选中房间（自动贴墙避门）：
                </span>
                <div class="studio-furn-chips" data-testid="furn-quickbar">
                  ${CORE_12_FURNITURE.map(
                    (f) => `
                    <button
                      type="button"
                      class="studio-furn-chip"
                      data-add-furn="${escapeHtml(f.preset)}"
                    >
                      + ${escapeHtml(f.label)}
                    </button>`
                  ).join('')}
                </div>
              </div>
            </div>

            <!-- 3D 实时预览 -->
            <div class="studio-pane-card" data-testid="studio-3d-pane">
              <div class="studio-pane-toolbar">
                <span class="studio-pane-title">
                  3D 实时预览
                  <span class="studio-badge" data-testid="studio-room-stats">--</span>
                </span>
                <div class="studio-btn-row">
                  <button type="button" class="studio-icon-btn" data-testid="studio-cam-toggle">
                    切换俯视 / 轴测
                  </button>
                  <button type="button" class="studio-icon-btn" data-testid="studio-daynight-toggle">
                    切换日间 / 夜景试灯
                  </button>
                </div>
              </div>
              <div class="studio-3d-host" data-testid="studio-3d-host"></div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;

  // DOM 引用
  const toastEl = host.querySelector('[data-testid="studio-toast"]');
  const stepTabs = [...host.querySelectorAll('[data-studio-step]')];
  const stepPanes = [...host.querySelectorAll('[data-step-pane]')];
  const undoBtn = host.querySelector('[data-testid="studio-undo-btn"]');
  const redoBtn = host.querySelector('[data-testid="studio-redo-btn"]');
  const inputTextarea = host.querySelector('[data-testid="studio-input-textarea"]');
  const correctionBox = host.querySelector('[data-testid="correction-prompt-box"]');
  const autofixBanner = host.querySelector('[data-testid="studio-autofix-banner"]');
  const errorCard = host.querySelector('[data-testid="studio-error-card"]');
  const errorList = host.querySelector('[data-testid="studio-error-list"]');
  const copyFixBtn = host.querySelector('[data-testid="copy-fix-prompt-btn"]');
  const host2D = host.querySelector('[data-testid="studio-2d-host"]');
  const host3D = host.querySelector('[data-testid="studio-3d-host"]');
  const selectionBadge = host.querySelector('[data-testid="studio-selection-badge"]');
  const roomStatsBadge = host.querySelector('[data-testid="studio-room-stats"]');
  const rotateFurnBtn = host.querySelector('[data-testid="furn-rotate-90"]');
  const deleteFurnBtn = host.querySelector('[data-testid="furn-delete"]');
  const entitiesTextarea = host.querySelector('[data-testid="ha-entities-textarea"]');
  const entitySummaryEl = host.querySelector('[data-testid="entity-match-summary"]');
  const entityListEl = host.querySelector('[data-testid="matched-entity-list"]');
  const zeroGlbYamlBox = host.querySelector('[data-testid="zero-glb-yaml-box"]');
  const glbYamlBox = host.querySelector('[data-testid="glb-yaml-box"]');

  let toastTimer = 0;
  function showToast(msg) {
    if (!toastEl) return;
    clearTimeout(toastTimer);
    toastEl.textContent = msg;
    toastEl.hidden = false;
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, 3200);
  }

  async function copyWithFeedback(text, successMsg) {
    const str = String(text ?? '');
    if (window.__ha3dStudio) {
      window.__ha3dStudio.lastCopiedText = str;
    }
    const ok = await writeClipboardSafe(str);
    showToast(ok ? successMsg : `${successMsg}（已生成在下方文本框，可直接全选复制）`);
    return str;
  }

  function switchWizardStep(stepNum) {
    activeStep = Math.max(1, Math.min(4, Number(stepNum) || 1));
    for (const tab of stepTabs) {
      tab.setAttribute('aria-selected', String(Number(tab.dataset.studioStep) === activeStep));
    }
    for (const pane of stepPanes) {
      pane.hidden = Number(pane.dataset.stepPane) !== activeStep;
    }
    if (activeStep === 4) {
      refreshExportYamlBoxes();
    }
  }

  function syncUndoRedoButtons() {
    if (undoBtn) undoBtn.disabled = historyIndex <= 0;
    if (redoBtn) redoBtn.disabled = historyIndex < 0 || historyIndex >= historyStack.length - 1;
  }

  function pushHistorySnapshot(rawText, floorplan) {
    const clean = String(rawText || '').trim();
    if (!clean) return;
    if (historyIndex >= 0 && historyStack[historyIndex]?.rawText.trim() === clean) {
      return;
    }
    // 截断当前指针之后的未来分支
    historyStack.splice(historyIndex + 1);
    historyStack.push({
      rawText,
      floorplan: structuredClone(floorplan)
    });
    if (historyStack.length > MAX_HISTORY_STEPS) {
      historyStack.shift();
    }
    historyIndex = historyStack.length - 1;
    syncUndoRedoButtons();
  }

  function buildPreviewLightingStates() {
    const states = {};
    const lightsMap = activeBindings.lights || {};
    const boundLightIds = Object.values(lightsMap)
      .map((v) => (typeof v === 'string' ? v : v?.entity))
      .filter(Boolean);

    if (boundLightIds.length > 0) {
      for (const eid of boundLightIds) {
        states[eid] = {
          state: 'on',
          attributes: { brightness: 235, color_temp_kelvin: 3100 }
        };
      }
    } else if (lastGood.normalized?.lights) {
      // 未绑真实 HA 实体时，夜间试灯模式下自动点亮所有内置房间主灯供预览
      for (const lampItem of lastGood.normalized.lights) {
        const mockId = `light.demo_${lampItem.id}`;
        states[mockId] = {
          state: nightPreview ? 'on' : 'off',
          attributes: { brightness: 230, color_temp_kelvin: lampItem.kelvin || 3100 }
        };
      }
    }
    return states;
  }

  function buildEffectiveViewerBindings() {
    if (Object.keys(activeBindings.lights || {}).length > 0) {
      return activeBindings;
    }
    const autoLights = {};
    for (const lampItem of lastGood.normalized?.lights || []) {
      autoLights[lampItem.id] = `light.demo_${lampItem.id}`;
    }
    return {
      ...activeBindings,
      lights: autoLights
    };
  }

  function getSimulatedTimeMs() {
    // 12:30 正午自然采光 vs 21:30 夜间室内暖光试灯
    const baseUtc = Date.UTC(2026, 4, 15, -8, 0, 0);
    return baseUtc + (nightPreview ? 21.5 * 60 : 12.5 * 60) * 60000;
  }

  function mount3DViewerBytes(glbBytes, glbHash) {
    viewerSwapQueue = viewerSwapQueue
      .then(async () => {
        if (viewer) {
          viewer.destroy?.();
          viewer = null;
        }
        const effBindings = buildEffectiveViewerBindings();
        const effStates = buildPreviewLightingStates();
        const nextViewer = await createFloorplanViewer({
          host: host3D,
          modelBytes: glbBytes,
          modelBuffer: glbBytes,
          cacheKey: `studio:${glbHash}`,
          bindings: effBindings,
          initialStates: effStates,
          hass: { states: effStates },
          initialCamera: camMode,
          camera: camMode,
          mobile: window.innerWidth < 768
        });
        viewer = nextViewer;
        viewer.updateStates?.(effStates, {}, null, getSimulatedTimeMs());
        if (!studioActive) {
          viewer.setActive?.(false);
        }
      })
      .catch(() => {
        // Ignore transient WebGL teardown errors during rapid edits
      });
    return viewerSwapQueue;
  }

  // 初始化 2D SVG 拖拽微调画布
  const canvas2D = createStudioCanvas2D({
    host: host2D,
    onSelectionChange(detail) {
      if (selectionBadge) {
        selectionBadge.textContent = detail?.label ? `已选：${detail.label}` : '点击房间或家具微调';
      }
      const isFurn = detail?.kind === 'furniture';
      if (rotateFurnBtn) rotateFurnBtn.disabled = !isFurn;
      if (deleteFurnBtn) deleteFurnBtn.disabled = !isFurn;
    },
    onCommitPatch(patch) {
      if (!lastGood.floorplan) return;
      const patched = patchFloorplan(lastGood.floorplan, patch);
      if (!patched.ok || !patched.floorplan) return;
      const nextText = toCompactText(patched.floorplan);
      inputTextarea.value = nextText;
      compileAndApplyInput(nextText, { pushHistory: true, preParsedFloorplan: patched.floorplan });
    }
  });

  function refreshExportYamlBoxes() {
    const title = lastGood.floorplan?.meta?.title || '我的三维家';
    const themeId = typeof getThemeId === 'function' ? getThemeId() : 'warm-ivory';
    const compact = lastGood.compactText || toCompactText(lastGood.floorplan);
    if (zeroGlbYamlBox) {
      zeroGlbYamlBox.value = buildZeroUploadYaml({
        title,
        themeId,
        compactText: compact,
        bindings: activeBindings
      });
    }
    if (glbYamlBox) {
      glbYamlBox.value = buildModelUrlYaml({
        title,
        themeId,
        hash: lastGood.glbHash,
        bindings: activeBindings
      });
    }
  }

  /**
   * 影子副本容错编译流水线：
   *   parseForgivingFloorplan -> validateFloorplanCore -> compileFloorplanToGlbBytes -> renderSvgCore
   * 任何环节报错均 100% 保留上一帧完好 3D 视图不崩白屏！
   */
  function compileAndApplyInput(rawText, { pushHistory = true, preParsedFloorplan = null } = {}) {
    let candidateFloorplan = preParsedFloorplan ? structuredClone(preParsedFloorplan) : null;
    let parseWarnings = [];

    if (!candidateFloorplan) {
      const parsed = parseForgiving(rawText);
      if (!parsed.ok || !parsed.floorplan) {
        showDiagnosticErrors(parsed.errors, parsed.fixPrompt || formatFixPrompt(parsed.errors, rawText));
        return false;
      }
      candidateFloorplan = structuredClone(parsed.floorplan);
      parseWarnings = parsed.warnings || [];
    }

    const validated = validateFloorplan(candidateFloorplan, { autoFix: true });
    if (!validated.ok || !validated.normalized) {
      const fixPrompt = formatFixPrompt(validated.errors, rawText);
      showDiagnosticErrors(validated.errors, fixPrompt);
      return false;
    }

    let compiled;
    try {
      compiled = compileToGlbBytes(validated.normalized);
    } catch (err) {
      const errs = [{ code: 'E_COMPILE_GLB', path: '$', message: err?.message || '三维模型编译失败' }];
      showDiagnosticErrors(errs, formatFixPrompt(errs, rawText));
      return false;
    }

    const svgMarkup = renderSvg(validated.normalized);
    const resolvedFloorplan = validated.floorplan || candidateFloorplan;
    const canonicalCompact = toCompactText(resolvedFloorplan);

    lastGood = {
      rawText: String(rawText ?? ''),
      compactText: canonicalCompact,
      floorplan: resolvedFloorplan,
      normalized: validated.normalized,
      glbBytes: compiled.glbBytes,
      glbHash: compiled.hash,
      svgMarkup
    };

    // 清除报错卡
    if (errorCard) errorCard.hidden = true;
    latestFixPrompt = '';

    // 展示温和黄色自动微吸附提示条（若有）
    const fixNotes = [
      ...parseWarnings.map((w) => (typeof w === 'string' ? w : w.message)),
      ...(validated.fixes || []).map((f) => (typeof f === 'string' ? f : f.message)),
      ...(validated.warnings || []).map((w) => (typeof w === 'string' ? w : w.message))
    ].filter(Boolean);

    if (autofixBanner) {
      if (fixNotes.length > 0) {
        autofixBanner.textContent = `温馨提示：已自动为您微调对齐 ${fixNotes.length} 处细节（${fixNotes[0]}）`;
        autofixBanner.hidden = false;
      } else {
        autofixBanner.hidden = true;
      }
    }

    // 更新统计与 2D / 3D 双视图
    const roomCount = validated.normalized.rooms?.length || 0;
    const areaSum = Math.round(
      (validated.normalized.rooms || []).reduce((acc, r) => acc + (Number(r.area) || 0), 0) * 10
    ) / 10;
    if (roomStatsBadge) {
      roomStatsBadge.textContent = `${roomCount} 个空间 · ${areaSum}㎡`;
    }

    canvas2D.render(svgMarkup, resolvedFloorplan, validated.normalized);
    mount3DViewerBytes(compiled.glbBytes, compiled.hash);

    // 备份完好草稿到 localStorage 与 30 步 Undo/Redo 栈
    saveStudioDraft(String(rawText ?? ''), resolvedFloorplan);
    if (pushHistory) {
      pushHistorySnapshot(String(rawText ?? ''), resolvedFloorplan);
    }

    // 若步骤 ③ 已加载过设备，同步刷新房间下拉与导出 YAML
    if (entityRows.length > 0) {
      rebuildBindingsFromRows();
      renderEntityRows();
    }
    refreshExportYamlBoxes();
    return true;
  }

  function showDiagnosticErrors(errors = [], fixPrompt = '') {
    latestFixPrompt = fixPrompt || formatFixPrompt(errors, inputTextarea?.value || '');
    if (!errorCard || !errorList) return;
    const items = (errors || []).slice(0, 4);
    errorList.innerHTML = items
      .map((e) => `<li>${escapeHtml(typeof e === 'string' ? e : e.message || e.code || '格式有误')}</li>`)
      .join('');
    errorCard.hidden = false;
  }

  // 步骤 ③：解析并交互管理 HA 脱敏设备清单
  function rebuildBindingsFromRows() {
    const rooms = lastGood.floorplan?.rooms || [];
    const roomById = new Map(rooms.map((r) => [r.id, r]));
    const flLights = lastGood.floorplan?.lights || [];
    const usedLightSlots = new Set();

    const next = {
      lights: {},
      switches: {},
      climates: {},
      curtains: {},
      sensors: {},
      room_sensors: {}
    };

    for (const row of entityRows) {
      if (!row.enabled || !VALID_ENTITY_ID_RE.test(row.entity_id) || row.roomId === '__none__') continue;

      if (row.domain === 'weather') {
        next.weather_entity = row.entity_id;
        continue;
      }

      if (row.roomId === '__global__') {
        if (row.domain === 'sensor') {
          if (row.device_class === 'temperature' && !next.sensors.temperature) next.sensors.temperature = row.entity_id;
          if (row.device_class === 'humidity' && !next.sensors.humidity) next.sensors.humidity = row.entity_id;
        }
        continue;
      }

      const room = roomById.get(row.roomId);
      if (!room) continue;

      if (row.domain === 'light' || row.domain === 'switch') {
        const slot = flLights.find((l) => l.room === room.id && !usedLightSlots.has(l.id));
        const slotKey = slot ? slot.id : `light_${room.id}_${Object.keys(next.lights).length + 1}`;
        usedLightSlots.add(slotKey);
        next.lights[slotKey] = { entity: row.entity_id, name: row.name };
      } else if (row.domain === 'climate') {
        next.climates[room.id] = { entity: row.entity_id, name: row.name };
      } else if (row.domain === 'cover') {
        next.curtains[`curtain_${room.id}`] = { entity: row.entity_id, name: row.name };
      } else if (row.domain === 'sensor') {
        if (row.device_class === 'temperature' || row.device_class === 'humidity') {
          next.room_sensors[room.id] = next.room_sensors[room.id] || {};
          next.room_sensors[room.id][row.device_class] = row.entity_id;
          if (!next.sensors[row.device_class]) next.sensors[row.device_class] = row.entity_id;
        }
      }
    }

    activeBindings = next;
    refreshExportYamlBoxes();
  }

  function renderEntityRows() {
    if (!entityListEl) return;
    const rooms = lastGood.floorplan?.rooms || [];
    const matchedCount = entityRows.filter((r) => r.enabled && r.roomId !== '__none__').length;
    if (entitySummaryEl) {
      entitySummaryEl.textContent =
        entityRows.length > 0
          ? `共识别 ${entityRows.length} 台设备，已绑定 ${matchedCount} 台到对应房间（可下拉改房间或取消勾选隐藏）：`
          : '尚未粘贴设备清单。';
    }

    entityListEl.innerHTML = entityRows
      .map((row, idx) => {
        const roomOpts = [
          ...rooms.map(
            (r) =>
              `<option value="${escapeHtml(r.id)}" ${row.roomId === r.id ? 'selected' : ''}>${escapeHtml(r.name)}</option>`
          ),
          `<option value="__global__" ${row.roomId === '__global__' ? 'selected' : ''}>全屋环境</option>`,
          `<option value="__none__" ${row.roomId === '__none__' ? 'selected' : ''}>不绑定</option>`
        ].join('');

        return `
          <div class="studio-entity-row" data-entity-row="${escapeHtml(row.entity_id)}">
            <input
              type="checkbox"
              data-entity-idx="${idx}"
              data-action="toggle-entity"
              ${row.enabled ? 'checked' : ''}
              aria-label="启用 ${escapeHtml(row.name)}"
            />
            <div class="studio-entity-meta">
              <span class="studio-entity-name">${escapeHtml(row.name)}</span>
              <span class="studio-entity-id">${escapeHtml(row.entity_id)}</span>
            </div>
            <select class="studio-room-select" data-entity-idx="${idx}" data-action="select-room" aria-label="所属房间">
              ${roomOpts}
            </select>
          </div>
        `;
      })
      .join('');
  }

  function parseAndMatchEntitiesText(rawJsonText) {
    const trimmed = String(rawJsonText || '').trim();
    if (!trimmed) {
      entityRows = [];
      rebuildBindingsFromRows();
      renderEntityRows();
      return;
    }

    let payload;
    try {
      payload = JSON.parse(trimmed);
    } catch (err) {
      if (entitySummaryEl) {
        entitySummaryEl.textContent = `JSON 解析有误：请确认完整复制了 HA 模板右侧输出的 JSON（${err.message}）`;
      }
      return;
    }

    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.entities)
        ? payload.entities
        : [];
    const matchRes = matchEntities(payload, lastGood.floorplan);
    const matchedBindings = matchRes?.bindings || {};

    // 建立 entity_id -> 归属房间 ID 反映射表
    const entityToRoom = new Map();
    const flLightsById = new Map((lastGood.floorplan?.lights || []).map((l) => [l.id, l.room]));
    const rooms = lastGood.floorplan?.rooms || [];

    for (const [slotId, spec] of Object.entries(matchedBindings.lights || {})) {
      const eid = typeof spec === 'string' ? spec : spec?.entity;
      if (!eid) continue;
      let rId = flLightsById.get(slotId) || rooms.find((r) => slotId.includes(r.id))?.id || rooms[0]?.id;
      if (rId) entityToRoom.set(eid, rId);
    }
    for (const [rId, spec] of Object.entries(matchedBindings.climates || {})) {
      const eid = typeof spec === 'string' ? spec : spec?.entity;
      if (eid) entityToRoom.set(eid, rId);
    }
    for (const [slotId, spec] of Object.entries(matchedBindings.curtains || {})) {
      const eid = typeof spec === 'string' ? spec : spec?.entity;
      const rId = rooms.find((r) => slotId.includes(r.id))?.id || rooms[0]?.id;
      if (eid && rId) entityToRoom.set(eid, rId);
    }
    for (const [rId, mapObj] of Object.entries(matchedBindings.room_sensors || {})) {
      for (const eid of Object.values(mapObj || {})) {
        if (typeof eid === 'string') entityToRoom.set(eid, rId);
      }
    }
    for (const eid of Object.values(matchedBindings.sensors || {})) {
      if (typeof eid === 'string' && !entityToRoom.has(eid)) entityToRoom.set(eid, '__global__');
    }

    entityRows = rawList
      .filter((it) => it && typeof it.entity_id === 'string')
      .map((it) => {
        const eid = it.entity_id.trim();
        const dom = String(it.domain || eid.split('.')[0] || '').toLowerCase();
        const isPrimary = ['light', 'switch', 'climate', 'cover', 'sensor', 'weather'].includes(dom);
        let rId = entityToRoom.get(eid) || '__none__';
        if (rId === '__none__' && isPrimary) {
          const hint = `${it.area || ''} ${it.name || ''} ${eid}`.toLowerCase();
          const guessed = rooms.find(
            (r) =>
              (r.name && hint.includes(r.name.toLowerCase())) ||
              (r.id && hint.includes(r.id.toLowerCase()))
          );
          if (guessed) rId = guessed.id;
        }
        return {
          entity_id: eid,
          name: String(it.name || eid).trim(),
          domain: dom,
          device_class: String(it.device_class || '').toLowerCase(),
          roomId: rId,
          enabled: isPrimary && rId !== '__none__'
        };
      });

    rebuildBindingsFromRows();
    renderEntityRows();
  }

  // 事件绑定
  host.querySelector('[data-testid="back-to-showcase-btn"]')?.addEventListener('click', () => {
    onBackToShowcase?.();
  });

  for (const tab of stepTabs) {
    tab.addEventListener('click', () => switchWizardStep(Number(tab.dataset.studioStep)));
  }

  for (const gotoBtn of host.querySelectorAll('[data-goto-step]')) {
    gotoBtn.addEventListener('click', () => switchWizardStep(Number(gotoBtn.dataset.gotoStep)));
  }

  for (const starterBtn of host.querySelectorAll('[data-starter-key]')) {
    starterBtn.addEventListener('click', () => {
      const key = starterBtn.dataset.starterKey;
      const preset = STARTER_PRESETS[key] || STARTER_PRESETS['2br'];
      const text = toCompactText(preset.floorplan);
      inputTextarea.value = text;
      compileAndApplyInput(text, { pushHistory: true, preParsedFloorplan: preset.floorplan });
      switchWizardStep(2);
      showToast(`已加载「${preset.label}」，右侧可拖拽 2D 或旋转 3D 查看`);
    });
  }

  host.querySelector('[data-testid="copy-step1-prompt"]')?.addEventListener('click', () => {
    copyWithFeedback(STEP1_DOUBAO_PROMPT, '已复制第 1 步豆包看图提示词！去发给豆包并附上户型图吧');
  });

  host.querySelector('[data-testid="copy-step2-prompt"]')?.addEventListener('click', () => {
    copyWithFeedback(step2PromptText, '已复制第 2 步极简生成提示词！发给豆包后把结果粘到第 ② 步');
  });

  inputTextarea?.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      compileAndApplyInput(inputTextarea.value, { pushHistory: true });
    }, DEBOUNCE_MS);
  });

  for (const corrBtn of host.querySelectorAll('[data-correction-key]')) {
    corrBtn.addEventListener('click', () => {
      const key = corrBtn.dataset.correctionKey;
      const currentText = inputTextarea.value.trim() || lastGood.compactText;
      const prompt = buildDoubaoCorrectionPrompt(key, currentText);
      if (correctionBox) {
        correctionBox.value = prompt;
        correctionBox.hidden = false;
      }
      copyWithFeedback(prompt, '已复制豆包中文纠错话术！直接发回豆包即可重算');
    });
  }

  copyFixBtn?.addEventListener('click', () => {
    const prompt = latestFixPrompt || formatFixPrompt([], inputTextarea.value);
    copyWithFeedback(prompt, '已复制 3 行豆包修复指令！发回豆包即可自动修好');
  });

  // Undo / Redo
  function triggerUndo() {
    if (historyIndex <= 0) return;
    historyIndex--;
    const snap = historyStack[historyIndex];
    syncUndoRedoButtons();
    inputTextarea.value = snap.rawText;
    compileAndApplyInput(snap.rawText, { pushHistory: false, preParsedFloorplan: snap.floorplan });
  }

  function triggerRedo() {
    if (historyIndex >= historyStack.length - 1) return;
    historyIndex++;
    const snap = historyStack[historyIndex];
    syncUndoRedoButtons();
    inputTextarea.value = snap.rawText;
    compileAndApplyInput(snap.rawText, { pushHistory: false, preParsedFloorplan: snap.floorplan });
  }

  undoBtn?.addEventListener('click', triggerUndo);
  redoBtn?.addEventListener('click', triggerRedo);

  const handleWindowKeyDown = (e) => {
    if (!studioActive) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) triggerRedo();
      else triggerUndo();
    }
  };
  window.addEventListener('keydown', handleWindowKeyDown);

  // 2D 家具操作栏
  rotateFurnBtn?.addEventListener('click', () => {
    canvas2D.rotateSelectedFurniture90();
  });

  deleteFurnBtn?.addEventListener('click', () => {
    canvas2D.deleteSelectedFurniture();
  });

  for (const chip of host.querySelectorAll('[data-add-furn]')) {
    chip.addEventListener('click', () => {
      const spec = CORE_12_FURNITURE.find((x) => x.preset === chip.dataset.addFurn);
      if (spec) {
        canvas2D.addFurnitureToSelectedRoom(spec);
        showToast(`已添加「${spec.label}」到当前选中房间`);
      }
    });
  }

  // 3D 视角与日夜试灯切换
  host.querySelector('[data-testid="studio-cam-toggle"]')?.addEventListener('click', () => {
    camMode = camMode === 'top' ? 'axon' : 'top';
    viewer?.setCamera?.(camMode);
  });

  host.querySelector('[data-testid="studio-daynight-toggle"]')?.addEventListener('click', () => {
    nightPreview = !nightPreview;
    const effStates = buildPreviewLightingStates();
    viewer?.setBindings?.(buildEffectiveViewerBindings());
    viewer?.updateStates?.(effStates, {}, null, getSimulatedTimeMs());
    showToast(nightPreview ? '已切换至夜景亮灯模式' : '已切换至正午自然采光模式');
  });

  // 步骤 ③ 事件
  host.querySelector('[data-testid="copy-ha-jinja-btn"]')?.addEventListener('click', () => {
    copyWithFeedback(HA_ENTITY_EXPORT_JINJA2, '已复制 6 行 HA 脱敏模板！去 HA「开发者工具 → 模板」粘贴吧');
  });

  host.querySelector('[data-testid="fill-sample-entities-btn"]')?.addEventListener('click', () => {
    entitiesTextarea.value = SAMPLE_HA_ENTITIES_JSON;
    parseAndMatchEntitiesText(SAMPLE_HA_ENTITIES_JSON);
    showToast('已填入模拟设备清单并自动按房间归类！');
  });

  entitiesTextarea?.addEventListener('input', () => {
    parseAndMatchEntitiesText(entitiesTextarea.value);
  });

  entityListEl?.addEventListener('change', (e) => {
    const target = e.target;
    const idx = Number(target?.dataset?.entityIdx);
    if (!Number.isInteger(idx) || !entityRows[idx]) return;
    if (target.dataset.action === 'toggle-entity') {
      entityRows[idx].enabled = Boolean(target.checked);
    } else if (target.dataset.action === 'select-room') {
      entityRows[idx].roomId = target.value;
      if (target.value !== '__none__') entityRows[idx].enabled = true;
    }
    rebuildBindingsFromRows();
    renderEntityRows();
  });

  host.querySelector('[data-testid="preview-bindings-3d-btn"]')?.addEventListener('click', () => {
    nightPreview = true;
    const effBindings = buildEffectiveViewerBindings();
    const effStates = buildPreviewLightingStates();
    viewer?.setBindings?.(effBindings);
    viewer?.updateStates?.(effStates, {}, null, getSimulatedTimeMs());
    showToast('已在右侧 3D 视图点亮当前绑定的房间灯具！');
  });

  // 步骤 ④ 双模式导出（免传文件 YAML + 纯 JS 二进制 .glb 下载）
  host.querySelector('[data-testid="copy-zero-glb-yaml-btn"]')?.addEventListener('click', () => {
    refreshExportYamlBoxes();
    copyWithFeedback(zeroGlbYamlBox.value, '已复制免传文件 HA 卡片 YAML！直接去 HA 手动卡片粘贴即可');
  });

  host.querySelector('[data-testid="copy-glb-yaml-btn"]')?.addEventListener('click', () => {
    refreshExportYamlBoxes();
    copyWithFeedback(glbYamlBox.value, '已复制 model_url 标准 YAML！记得把下载的 .glb 放进 /config/www/ha-3d-home/');
  });

  host.querySelector('[data-testid="download-glb-btn"]')?.addEventListener('click', () => {
    if (!lastGood.normalized) return;
    const compiled = compileToGlbBytes(lastGood.normalized);
    const bytes = compiled.glbBytes;
    const hash = String(compiled.hash || lastGood.glbHash || 'home0001').slice(0, 8);
    const fileName = `my-home.${hash}.glb`;

    const blob = new Blob([bytes], { type: 'model/gltf-binary' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast(`已生成并开始下载 ${fileName} (${(bytes.byteLength / 1024).toFixed(1)} KB)`);
  });

  // 启动恢复上次完好草稿（无草稿则默认装载两居室示例，开箱即有鲜活 2D+3D 画面）
  const saved = loadSavedStudioDraft();
  if (saved && saved.rawText) {
    inputTextarea.value = saved.rawText;
    const ok = compileAndApplyInput(saved.rawText, { pushHistory: true });
    if (!ok) {
      const fallbackPreset = STARTER_PRESETS['2br'];
      const text = toCompactText(fallbackPreset.floorplan);
      inputTextarea.value = text;
      compileAndApplyInput(text, { pushHistory: true, preParsedFloorplan: fallbackPreset.floorplan });
    }
  } else {
    const defaultPreset = STARTER_PRESETS['2br'];
    const text = toCompactText(defaultPreset.floorplan);
    inputTextarea.value = text;
    compileAndApplyInput(text, { pushHistory: true, preParsedFloorplan: defaultPreset.floorplan });
  }

  const controller = {
    lastCopiedText: '',
    getViewer: () => viewer,
    getLastGood: () => lastGood,
    getBindings: () => activeBindings,
    getStep: () => activeStep,
    setStep: (n) => switchWizardStep(n),
    setActive(nextActive) {
      studioActive = Boolean(nextActive);
      if (!studioActive) {
        canvas2D.abortActiveDrag();
      }
      viewer?.setActive?.(studioActive);
    },
    destroy() {
      clearTimeout(debounceTimer);
      clearTimeout(toastTimer);
      window.removeEventListener('keydown', handleWindowKeyDown);
      canvas2D.destroy();
      viewer?.destroy?.();
      viewer = null;
    }
  };

  window.__ha3dStudio = controller;
  return controller;
}
