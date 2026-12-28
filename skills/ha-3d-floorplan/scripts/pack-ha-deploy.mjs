#!/usr/bin/env node
/**
 * Zero-dependency Home Assistant Safe Deployment & Cache-Busting Packager (`pack-ha-deploy.mjs`).
 *
 * Produces a ready-to-copy `/config/www/ha-3d-home/` bundle:
 *   - Copies single-file `ha-3d-home-card.js` & content-hashed `floorplan.<hash8>.glb`.
 *   - Safely serializes inline `<script>` JSON (escaping `<`, `>`, `&`, U+2028, U+2029 against `</script>` breakout XSS).
 *   - Formats all YAML scalars via strict JSON double-quoted strings (immune to newline/key injection)
 *     and validates Home Assistant `entity_id` syntax.
 *   - Appends `?v=<hash8>` cache-busting query fingerprints to ALL JS & GLB URLs.
 *   - Emits pure paste-ready `lovelace-card-paste.yaml` + zero-jargon `新手3步挂进HomeAssistant指南.md`,
 *     and optionally copies `lovelace-card-paste.yaml` to system clipboard via stdin pipe (`--copy-card-yaml`).
 *   - Generates `rollback-ha-3d-home.sh` for 10-second clean removal.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VALID_ENTITY_ID_RE = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const VALID_MOUNT_SUBDIR_RE = /^[a-zA-Z0-9_-]{1,48}$/;

function sha256Short(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

function escapeHtmlText(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Safely serialize a JS object for embedding inside an HTML `<script>` block.
 * Escapes `<`, `>`, `&`, U+2028, and U+2029 so `</script>` or `<!--` can NEVER break out of `<script>`.
 */
export function serializeJsonForHtmlScript(value) {
  return JSON.stringify(value, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function isValidHaEntityId(value) {
  return typeof value === 'string' && VALID_ENTITY_ID_RE.test(value.trim());
}

/**
 * YAML 1.2 is a strict superset of JSON: serializing every scalar and dynamic key via
 * single-line `JSON.stringify` guarantees newlines/quotes/colons can never inject extra YAML keys.
 */
export function formatSafeYamlValue(val, indent = 0) {
  const pad = ' '.repeat(indent);
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'boolean') return String(val);
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'null';
  if (typeof val === 'string') {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return '[]';
    return '\n' + val.map((item) => `${pad}- ${formatSafeYamlValue(item, indent + 2)}`).join('\n');
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val);
    if (entries.length === 0) return '{}';
    return (
      '\n' +
      entries
        .map(([k, v]) => {
          const safeKey = /^[a-zA-Z0-9_-]+$/.test(k) ? k : JSON.stringify(String(k));
          if (v && typeof v === 'object' && Object.keys(v).length > 0) {
            return `${pad}${safeKey}:${formatSafeYamlValue(v, indent + 2)}`;
          }
          return `${pad}${safeKey}: ${formatSafeYamlValue(v, indent + 2)}`;
        })
        .join('\n')
    );
  }
  return JSON.stringify(String(val));
}

function sanitizeEntityBindingMap(rawMap, category, invalidEntities) {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return {};
  const clean = {};
  for (const [slotKey, rawVal] of Object.entries(rawMap)) {
    if (slotKey === '__proto__' || slotKey === 'constructor' || slotKey === 'prototype') continue;
    if (typeof rawVal === 'string') {
      const trimmed = rawVal.trim();
      if (isValidHaEntityId(trimmed)) {
        clean[slotKey] = trimmed;
      } else if (trimmed) {
        invalidEntities.push({ path: `bindings.${category}.${slotKey}`, value: rawVal });
      }
    } else if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
      const primary = typeof rawVal.entity === 'string' ? rawVal.entity.trim() : '';
      const fallback = typeof rawVal.fallback === 'string' ? rawVal.fallback.trim() : '';
      if (!isValidHaEntityId(primary)) {
        invalidEntities.push({ path: `bindings.${category}.${slotKey}.entity`, value: rawVal.entity });
        continue;
      }
      const entry = { entity: primary };
      if (fallback) {
        if (isValidHaEntityId(fallback)) {
          entry.fallback = fallback;
        } else {
          invalidEntities.push({ path: `bindings.${category}.${slotKey}.fallback`, value: rawVal.fallback });
        }
      }
      if (typeof rawVal.name === 'string' && rawVal.name.trim()) {
        entry.name = rawVal.name.trim();
      }
      clean[slotKey] = entry;
    }
  }
  return clean;
}

/**
 * Encode clipboard payload bytes for the target OS utility:
 *   - Windows `clip` / `clip.exe` expects UTF-16LE with `0xFF 0xFE` BOM (raw UTF-8 without BOM is misread as GBK on Chinese Windows!).
 *   - macOS `pbcopy` and Linux `wl-copy` / `xclip` / `xsel` expect standard UTF-8 bytes.
 */
export function encodeClipboardInput(text, cmd) {
  const str = String(text ?? '');
  const base = (String(cmd || '').split(/[\\/]/).pop() || '').toLowerCase();
  if (base === 'clip' || base === 'clip.exe') {
    return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(str, 'utf16le')]);
  }
  return Buffer.from(str, 'utf8');
}

/**
 * Safely pipe text into system clipboard using `spawnSync(cmd, args, { input })` (ZERO shell interpolation).
 * Gracefully returns `{ copied: false, tool: null }` when no clipboard utility is installed (e.g. headless container).
 */
export function tryCopyToClipboard(text, options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;

  const candidates =
    options.candidates ||
    (platform === 'darwin'
      ? [['pbcopy', []]]
      : platform === 'win32'
        ? [
            ['clip.exe', []],
            ['clip', []]
          ]
        : [
            ['wl-copy', []],
            ['xclip', ['-selection', 'clipboard']],
            ['xsel', ['--clipboard', '--input']],
            ['pbcopy', []],
            ['clip.exe', []]
          ]);

  for (const [cmd, args] of candidates) {
    try {
      const inputBuf = encodeClipboardInput(text, cmd);
      const res = spawnSync(cmd, args, {
        input: inputBuf,
        env,
        stdio: ['pipe', 'ignore', 'ignore'],
        timeout: 2500,
        windowsHide: true
      });
      if (!res.error && res.status === 0) {
        return { copied: true, tool: cmd };
      }
    } catch {
      // Try next clipboard binary
    }
  }
  return { copied: false, tool: null };
}

function buildBeginnerThreeStepGuideMd({
  mountSubdir,
  versionedCardResourceUrl,
  pasteYamlContent,
  cardCopied
}) {
  return `# 新手 3 步把三维户型挂进 Home Assistant（不动你原来的首页）

不用懂任何代码，也不用担心搞坏你现在的页面。按下面页面上的中文按钮点 3 步就行：

---

## 准备动作：把模型文件夹拖进你的 Home Assistant
1. 打开你平时传文件的工具（比如 Home Assistant 左侧菜单里的 **File editor / Studio Code Server**，或电脑网上邻居里的 **Samba 共享文件夹**）。
2. 找到里面的 \`www\` 文件夹（如果还没有 \`www\` 文件夹，点新建文件夹建一个，完整路径对应备注：\`/config/www\`）。
3. 把本打包目录 \`www/\` 下面的 **\`${mountSubdir}\`** 整个文件夹放进 \`www\` 里（放好后里面能看到 \`ha-3d-home-card.js\` 和 \`.glb\` 模型文件，完整路径备注：\`/config/www/${mountSubdir}\`）。

---

## 第 1 步：登记一下 3D 卡片文件（只需第一次做）
1. 点 Home Assistant 左下角的齿轮图标 **「设置」** → 点 **「仪表盘」**。
2. 点屏幕**右上角三个竖点「⋮」** → 点 **「资源」**。
3. 点右下角的 **「+ 添加资源」**：
   - **网址（URL）** 复制填入下面这一行（自带防缓存尾缀，手机 App 也能秒刷）：
     \`\`\`text
     ${versionedCardResourceUrl}
     \`\`\`
   - **资源类型** 勾选 **「JavaScript 模块」**，然后点右下角 **「创建」**。

---

## 第 2 步：新建一个独立测试页面（零风险，不碰原来的默认首页）
1. 退回 **「设置 → 仪表盘」** 页面，点右下角的 **「+ 添加仪表盘」**。
2. 选择 **「从头开始的新仪表盘」**，标题填 **\`三维家\`**，点 **「创建」**。
3. 在左侧菜单栏点进刚刚建好的 **「三维家」** 页面。

---

## 第 3 步：添加手动卡片并直接粘贴
1. 点「三维家」页面**右上角的铅笔图标**（进入编辑模式） → 点右下角 **「+ 添加卡片」**。
2. 在弹窗里往下拉到最底部，点 **「手动」**（手动配置卡片）。
3. **把输入框里原有的几行默认字全部删空**，${cardCopied ? '直接按 **`Ctrl + V`**（苹果电脑按 **`Command + V`**）粘贴——AI 刚才已经自动帮你把配置复制进剪贴板了！' : '打开本目录下的 **`lovelace-card-paste.yaml`** 全选复制，或者直接复制下面这段文字粘贴进去：'}

\`\`\`yaml
${pasteYamlContent.trim()}
\`\`\`

4. 点 **「保存」** → 再点右上角 **「完成」**，你家的暖米白 3D 交互遥控器就点亮啦！

---

## 不想用了？10 秒恢复原样
- 在 **「设置 → 仪表盘」** 里把刚建的 **「三维家」** 页面删掉，再把 \`www/${mountSubdir}\` 文件夹删掉（或运行本包里的 \`sh rollback-ha-3d-home.sh\`），你原来的首页和设备不会受一丁点影响。
`;
}

/**
 * Package a ready-to-mount HA deployment folder.
 * @param {{
 *   glbPath: string,
 *   outDir: string,
 *   cardJsPath?: string,
 *   bindings?: object,
 *   title?: string,
 *   mountSubdir?: string,
 *   copyCardYaml?: boolean,
 *   clipboardOptions?: object
 * }} opts
 */
export function packHaDeployBundle(opts) {
  const {
    glbPath,
    outDir,
    cardJsPath,
    bindings = {},
    title = '三维家居中控',
    mountSubdir = 'ha-3d-home',
    copyCardYaml = false,
    clipboardOptions = {}
  } = opts;

  if (!VALID_MOUNT_SUBDIR_RE.test(String(mountSubdir))) {
    throw new Error(`非法的挂载子目录名称: ${String(mountSubdir)}`);
  }

  const resolvedGlb = path.resolve(glbPath);
  if (!fs.existsSync(resolvedGlb)) {
    throw new Error(`找不到编译后的 .glb 模型文件: ${resolvedGlb}`);
  }

  const cardProbeCandidates = [
    path.resolve(process.cwd(), 'ha-3d-home-card.js'),
    path.resolve(process.cwd(), '../ha-3d-home-card.js'),
    path.resolve(process.cwd(), 'dist/ha-3d-home-card.js'),
    path.resolve(__dirname, '../ha-3d-home-card.js'),
    path.resolve(__dirname, '../../../dist/ha-3d-home-card.js')
  ];
  const resolvedCardJs = cardJsPath
    ? path.resolve(cardJsPath)
    : cardProbeCandidates.find((p) => fs.existsSync(p)) || null;

  const glbBytes = fs.readFileSync(resolvedGlb);
  const glbHash8 = sha256Short(glbBytes);
  const origBase = path.basename(resolvedGlb, '.glb').replace(/[^a-zA-Z0-9._-]/g, '_');
  const alreadyHashed = new RegExp(`\\.${glbHash8}$`).test(origBase);
  const glbFileName = alreadyHashed ? `${origBase}.glb` : `${origBase}.${glbHash8}.glb`;

  const resolvedOut = path.resolve(outDir);
  const wwwTargetDir = path.join(resolvedOut, 'www', mountSubdir);
  fs.mkdirSync(wwwTargetDir, { recursive: true });

  fs.writeFileSync(path.join(wwwTargetDir, glbFileName), glbBytes);

  let cardHash8 = glbHash8;
  let cardBundled = false;
  const warnings = [];
  if (resolvedCardJs && fs.existsSync(resolvedCardJs)) {
    const cardBytes = fs.readFileSync(resolvedCardJs);
    cardHash8 = sha256Short(cardBytes);
    fs.writeFileSync(path.join(wwwTargetDir, 'ha-3d-home-card.js'), cardBytes);
    cardBundled = true;
  } else {
    warnings.push(
      `未在本地找到前端卡片单文件 ha-3d-home-card.js（已自动探测 ./、../、./dist/ 与仓库 dist/）。请从 GitHub Release 直链 https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js 下载（或在仓库根目录执行 npm run build:card）后通过 --card-js 指定，或手动拷入 ${path.join(wwwTargetDir, 'ha-3d-home-card.js')}。`
    );
  }

  const localBaseUrl = `/local/${mountSubdir}`;
  const versionedCardResourceUrl = `${localBaseUrl}/ha-3d-home-card.js?v=${cardHash8}`;
  const versionedModelUrl = `${localBaseUrl}/${glbFileName}?v=${glbHash8}`;

  const invalidEntities = [];
  const normalizedBindings = {
    lights: sanitizeEntityBindingMap(bindings?.lights, 'lights', invalidEntities),
    switches: sanitizeEntityBindingMap(bindings?.switches, 'switches', invalidEntities),
    curtains: sanitizeEntityBindingMap(bindings?.curtains, 'curtains', invalidEntities),
    climates: sanitizeEntityBindingMap(bindings?.climates, 'climates', invalidEntities),
    sensors: sanitizeEntityBindingMap(bindings?.sensors, 'sensors', invalidEntities)
  };

  const rawWeather = bindings?.weather_entity ?? bindings?.weather ?? null;
  let weatherEntity = null;
  if (rawWeather !== null && rawWeather !== undefined && String(rawWeather).trim() !== '') {
    const trimmedWeather = String(rawWeather).trim();
    if (isValidHaEntityId(trimmedWeather) && trimmedWeather.startsWith('weather.')) {
      weatherEntity = trimmedWeather;
    } else {
      invalidEntities.push({ path: 'weather_entity', value: rawWeather });
    }
  }

  const safeTitleStr = String(title ?? '三维家居中控');

  // 1. Standalone Webpage index.html (XSS-hardened `<script>` JSON serialization)
  const standaloneCardConfig = {
    title: safeTitleStr,
    model_url: `./${glbFileName}?v=${glbHash8}`,
    default_camera: 'top',
    ...(weatherEntity ? { weather_entity: weatherEntity } : {}),
    bindings: normalizedBindings
  };

  const indexHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlText(safeTitleStr)}</title>
  <style>
    html, body { margin: 0; padding: 0; background: #f4ede2; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
    .wrap { max-width: 1120px; margin: 0 auto; padding: 10px; }
  </style>
</head>
<body>
  <div class="wrap">
    <ha-3d-home-card id="home-card"></ha-3d-home-card>
  </div>
  <script type="module">
    import './ha-3d-home-card.js?v=${cardHash8}';
    const card = document.getElementById('home-card');
    const cfg = ${serializeJsonForHtmlScript(standaloneCardConfig)};
    card.setConfig(cfg);
    try {
      const parentHa = window.parent?.document?.querySelector('home-assistant');
      if (parentHa?.hass) {
        card.hass = parentHa.hass;
        setInterval(() => {
          if (parentHa.hass) card.hass = parentHa.hass;
        }, 1000);
      }
    } catch {
      // Cross-origin or standalone local preview
    }
  </script>
</body>
</html>
`;
  fs.writeFileSync(path.join(wwwTargetDir, 'index.html'), indexHtml, 'utf8');

  // 2. Pure single-card paste YAML (`lovelace-card-paste.yaml`) + full annotated `lovelace-dashboard.yaml`
  const cardBodyLines = [
    `type: "custom:ha-3d-home-card"`,
    `title: ${formatSafeYamlValue(safeTitleStr)}`,
    `model_url: ${formatSafeYamlValue(versionedModelUrl)}`,
    `default_camera: "top"`
  ];
  if (weatherEntity) {
    cardBodyLines.push(`weather_entity: ${formatSafeYamlValue(weatherEntity)}`);
  }
  cardBodyLines.push(`bindings:${formatSafeYamlValue(normalizedBindings, 2)}`);
  const pasteYamlContent = cardBodyLines.join('\n') + '\n';

  const cardPasteYamlPath = path.join(resolvedOut, 'lovelace-card-paste.yaml');
  fs.writeFileSync(cardPasteYamlPath, pasteYamlContent, 'utf8');

  const yamlLines = [
    `# =====================================================================`,
    `# HA 3D Floorplan 独立测试仪表盘配置片段 (零破坏挂载 · 严禁覆盖原默认主页)`,
    `# =====================================================================`,
    `# 第 1 步：将本目录下的 www/${mountSubdir} 文件夹完整复制到 HA 的 /config/www/${mountSubdir}`,
    `# 第 2 步：在 HA「设置 -> 仪表盘 -> 右上角菜单 -> 资源」添加以下 JavaScript 模块 URL`,
    `#         (URL 自带 ?v=${cardHash8} 指纹，更新模型或卡片后手机 App 无需清缓存即刻生效):`,
    `#   url: ${versionedCardResourceUrl}`,
    `#   type: module`,
    `#`,
    `# 第 3 步：新建一个独立仪表盘（例如标题填“三维家”），添加手动卡片并粘贴下方内容`,
    `#         (也可直接复制旁边的纯净单卡片文件 lovelace-card-paste.yaml)：`,
    ``,
    ...cardBodyLines
  ];
  const yamlContent = yamlLines.join('\n') + '\n';
  const yamlPath = path.join(resolvedOut, 'lovelace-dashboard.yaml');
  fs.writeFileSync(yamlPath, yamlContent, 'utf8');

  // Optional safe stdin clipboard copy
  let clipboard = { attempted: false, copied: false, tool: null };
  if (copyCardYaml) {
    const clipRes = tryCopyToClipboard(pasteYamlContent, clipboardOptions);
    clipboard = { attempted: true, copied: clipRes.copied, tool: clipRes.tool };
  }

  // 3. Zero-jargon beginner 3-step visual walkthrough Markdown
  const beginnerGuidePath = path.join(resolvedOut, '新手3步挂进HomeAssistant指南.md');
  const beginnerGuideContent = buildBeginnerThreeStepGuideMd({
    mountSubdir,
    versionedCardResourceUrl,
    pasteYamlContent,
    cardCopied: clipboard.copied
  });
  fs.writeFileSync(beginnerGuidePath, beginnerGuideContent, 'utf8');

  // 4. 10-second clean rollback script
  const rollbackSh = `#!/usr/bin/env sh
# HA 3D Floorplan 10 秒无痕回滚卸载脚本
# 用法: sh rollback-ha-3d-home.sh [/config]
set -eu

HA_CONFIG_DIR="\${1:-/config}"
TARGET_DIR="\${HA_CONFIG_DIR}/www/${mountSubdir}"

if [ -d "\${TARGET_DIR}" ]; then
  rm -rf "\${TARGET_DIR}"
  echo "[rollback] 已移除静态目录: \${TARGET_DIR}"
else
  echo "[rollback] 未找到目录 \${TARGET_DIR}，无需删除"
fi

echo "[rollback] 请在 Home Assistant「设置 -> 仪表盘」中删除新建的独立 3D 测试仪表盘及对应前端资源项，原有默认仪表盘不受任何影响。"
`;
  const rollbackPath = path.join(resolvedOut, 'rollback-ha-3d-home.sh');
  fs.writeFileSync(rollbackPath, rollbackSh, { mode: 0o755 });

  const manifest = {
    schema: 'ha-3d-floorplan-deploy/1.0',
    mountSubdir,
    cardBundled,
    cardHash8,
    glbHash8,
    glbFileName,
    versionedCardResourceUrl,
    versionedModelUrl,
    webpageUrl: `${localBaseUrl}/index.html?v=${glbHash8}`,
    clipboard,
    invalidEntities,
    warnings,
    files: {
      wwwDir: wwwTargetDir,
      lovelaceYaml: yamlPath,
      lovelaceCardPasteYaml: cardPasteYamlPath,
      beginnerGuideMd: beginnerGuidePath,
      rollbackScript: rollbackPath
    }
  };
  fs.writeFileSync(
    path.join(resolvedOut, 'deploy-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );

  return manifest;
}

function runCli() {
  const args = process.argv.slice(2);
  let glbPath = null;
  let cardJsPath = null;
  let bindingsPath = null;
  let outDir = './ha-deploy-bundle';
  let title = '三维家居中控';
  let copyCardYaml = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--glb' && args[i + 1]) glbPath = args[++i];
    else if (a === '--card-js' && args[i + 1]) cardJsPath = args[++i];
    else if (a === '--bindings' && args[i + 1]) bindingsPath = args[++i];
    else if (a === '--out-dir' && args[i + 1]) outDir = args[++i];
    else if (a === '--title' && args[i + 1]) title = args[++i];
    else if (a === '--copy-card-yaml') copyCardYaml = true;
    else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node pack-ha-deploy.mjs --glb <floorplan.hash.glb> [--bindings bindings.local.json] [--card-js dist/ha-3d-home-card.js] [--title "我的家"] [--out-dir ./ha-deploy-bundle] [--copy-card-yaml]'
      );
      process.exit(0);
    } else if (!a.startsWith('-') && !glbPath) {
      glbPath = a;
    }
  }

  if (!glbPath) {
    console.error('错误: 请通过 --glb 指定编译好的 .glb 模型文件路径。');
    process.exit(2);
  }

  let bindings = {};
  if (bindingsPath) {
    const resolvedBindings = path.resolve(bindingsPath);
    if (!fs.existsSync(resolvedBindings)) {
      console.error(`错误: 找不到绑定配置文件: ${resolvedBindings}`);
      process.exit(1);
    }
    try {
      bindings = JSON.parse(fs.readFileSync(resolvedBindings, 'utf8'));
    } catch (err) {
      console.error(`错误: 绑定配置文件 JSON 解析失败 (${resolvedBindings}): ${err.message}`);
      process.exit(1);
    }
  }

  try {
    const manifest = packHaDeployBundle({
      glbPath,
      cardJsPath,
      bindings,
      title,
      outDir,
      copyCardYaml
    });

    console.log(`[pack-ha-deploy] 部署包已就绪 -> ${path.resolve(outDir)}`);
    console.log(`  - 静态目录:   ${manifest.files.wwwDir} (复制到 HA 的 /config/www/${manifest.mountSubdir})`);
    console.log(`  - 资源 URL:   ${manifest.versionedCardResourceUrl}`);
    console.log(`  - 模型 URL:   ${manifest.versionedModelUrl}`);
    console.log(`  - 纯净粘贴卡: ${manifest.files.lovelaceCardPasteYaml}`);
    console.log(`  - 新手 3 步卡: ${manifest.files.beginnerGuideMd}`);
    console.log(`  - 完整配置:   ${manifest.files.lovelaceYaml}`);
    console.log(`  - 一键回滚:   ${manifest.files.rollbackScript}`);
    if (copyCardYaml) {
      if (manifest.clipboard.copied) {
        console.log(`✅ 卡片配置已自动复制到剪贴板，去 HA 点手动卡片直接粘贴即可`);
      } else {
        console.log(`  - [剪贴板提示] 当前系统未检测到剪贴板命令，请直接复制文件内容: ${manifest.files.lovelaceCardPasteYaml}`);
      }
    }
    if (manifest.invalidEntities.length > 0) {
      console.warn(`  - [提示] 已自动过滤 ${manifest.invalidEntities.length} 个格式非法的 entity_id`);
    }
    for (const w of manifest.warnings) {
      console.warn(`  - [警告] ${w}`);
    }
  } catch (err) {
    console.error(`错误: ${err.message}`);
    process.exit(1);
  }
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
