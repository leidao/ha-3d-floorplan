#!/usr/bin/env node
/**
 * Zero-dependency privacy & credential scanner for ha-3d-floorplan.
 * Ensures no Home Assistant tokens, JWTs, exact GPS coordinates, encryption keys,
 * personal DDNS domains / LAN IPs, hardware serial entity IDs, or corporate git emails leak.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'demo-dist',
  '.tmp',
  'tmp',
  'coverage',
  'test-results',
  'playwright-report',
  'private'
]);

const BINARY_SKIP_EXTS = new Set([
  '.glb',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.pdf',
  '.zip',
  '.mp4',
  '.mov'
]);

const SENSITIVE_FILE_RE = /(?:^|\/)(?:secrets\.ya?ml|\.env(?:\..+)?|id_rsa|id_ed25519|.*\.(?:aes|pem|key|p12|pfx))$/i;

const ALLOWED_DEMO_ENTITY_PREFIXES = [
  'demo_',
  'mock_',
  'sample_',
  'test_',
  'example_',
  'living_',
  'dining_',
  'bedroom_',
  'master_',
  'second_',
  'guest_',
  'kids_',
  'study_',
  'kitchen_',
  'bath_',
  'balcony_',
  'corridor_',
  'entry_',
  'hall_',
  'home_',
  'outdoor_',
  'indoor_',
  'weather_',
  'city_',
  'xxx',
  'yyy',
  'zzz'
];

const VENDOR_SERIAL_RE = /(?:linp_cn|xiaomi_cn|yeelink|lumi_|zhimi_|dreame_|roborock_|midea_|tuya_|sonoff_|broadlink_|aqara_|haier_|gree_|_[0-9]{6,}|_[0-9a-f]{8,12}$)/i;

const LOCK_OR_RC_FILE_RE =
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|\.npmrc|\.yarnrc(?:\.ya?ml)?)$/i;

const COMPILED_JS_BUNDLE_RE =
  /(?:^|\/)(?:ha-3d-home-card\.js|.*\.(?:min|bundle)\.js)$/i;

const ALLOWED_PUBLIC_REGISTRIES = new Set([
  'registry.npmjs.org',
  'registry.yarnpkg.com'
]);

const PUBLIC_EMAIL_DOMAINS = new Set([
  'users.noreply.github.com',
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'me.com',
  'qq.com',
  '163.com',
  '126.com',
  'foxmail.com',
  'proton.me',
  'protonmail.com',
  'yahoo.com',
  'example.com',
  'localhost'
]);

/**
 * Check a single git author/committer identity for potential corporate internal email or department tag.
 */
export function checkGitCommitIdentity(authorName, authorEmail, commitRef = 'HEAD') {
  const warnings = [];
  const email = String(authorEmail || '').trim().toLowerCase();
  const name = String(authorName || '').trim();
  const atIdx = email.lastIndexOf('@');

  if (atIdx > 0) {
    const domain = email.slice(atIdx + 1);
    const isPublic =
      PUBLIC_EMAIL_DOMAINS.has(domain) ||
      domain.endsWith('.users.noreply.github.com');
    if (!isPublic) {
      warnings.push({
        code: 'W_GIT_CORP_EMAIL',
        level: 'warn',
        file: `git:${commitRef}`,
        line: 1,
        message: `Git 提交者邮箱域名 (${domain}) 疑似企业或私有域名，开源前建议改用 GitHub noreply 邮箱`
      });
    }
  }

  return warnings;
}

/**
 * Scan current branch git log for corporate email warnings (read-only).
 */
export function scanGitHistoryWarnings(targetPath) {
  const resolved = path.resolve(targetPath);
  let cwd = resolved;
  try {
    if (!fs.statSync(resolved).isDirectory()) {
      cwd = path.dirname(resolved);
    }
  } catch {
    return [];
  }

  try {
    const out = execFileSync(
      'git',
      ['log', 'HEAD', '-n', '50', '--format=%h|%an|%ae|%cn|%ce'],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const warnings = [];
    const seenDomains = new Set();
    for (const rawLine of out.split(/\r?\n/)) {
      if (!rawLine.trim()) continue;
      const [hash, an, ae, cn, ce] = rawLine.split('|');
      for (const [n, e] of [[an, ae], [cn, ce]]) {
        for (const w of checkGitCommitIdentity(n, e, hash)) {
          const key = `${w.code}:${e}`;
          if (!seenDomains.has(key)) {
            seenDomains.add(key);
            warnings.push(w);
          }
        }
      }
    }
    return warnings;
  } catch {
    return [];
  }
}

/**
 * Scan raw text content for privacy / secret leaks.
 * @param {string} text
 * @param {string} [filePath]
 * @param {{ strictEntities?: boolean }} [options]
 */
export function scanTextForPrivacyIssues(text, filePath = '<input>', options = {}) {
  const strictEntities = options.strictEntities ?? true;
  const issues = [];
  const normalizedPath = String(filePath).replace(/\\/g, '/');

  if (SENSITIVE_FILE_RE.test(normalizedPath) && !normalizedPath.endsWith('.example')) {
    issues.push({
      code: 'P_SENSITIVE_FILE',
      level: 'error',
      file: filePath,
      line: 1,
      message: `禁止包含私钥、加密模型或敏感凭据文件: ${path.basename(filePath)}`
    });
  }

  if (typeof text !== 'string' || text.length === 0) {
    return issues;
  }

  const isLockOrRc = LOCK_OR_RC_FILE_RE.test(normalizedPath);
  const isCompiledBundle = COMPILED_JS_BUNDLE_RE.test(normalizedPath);
  const lines = text.split(/\r?\n/);

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const lineNo = idx + 1;

    // 0. Private / corporate package registry & .npmrc credential leak checks
    const corpRegistryMatch =
      line.match(/https?:\/\/packages\.[a-z0-9.-]+\/[a-z0-9_-]{8,}\/(?:npm|pypi|maven)/i) ||
      line.match(/https?:\/\/(?:nexus|artifactory|verdaccio|harbor|npm\.corp|registry\.internal)[a-z0-9.:/-]*/i) ||
      line.match(/https?:\/\/[^\s"'/@]+:[^\s"'/@]+@[a-z0-9.-]+/i) ||
      line.match(/(?:^|[\s/:])(?:_authToken|_auth)\s*=\s*\S+/i);
    if (corpRegistryMatch) {
      issues.push({
        code: 'P_PRIVATE_REGISTRY',
        level: 'error',
        file: filePath,
        line: lineNo,
        message: `检测到企业私有制品库地址或包管理认证凭据 (${corpRegistryMatch[0].slice(0, 42)})`
      });
    } else if (isLockOrRc) {
      const resolvedUrlMatch =
        line.match(/"resolved"\s*:\s*"(https?:\/\/[^"]+)"/i) ||
        line.match(/^\s*registry\s*=\s*(https?:\/\/\S+)/i);
      if (resolvedUrlMatch) {
        try {
          const host = new URL(resolvedUrlMatch[1]).hostname.toLowerCase();
          if (!ALLOWED_PUBLIC_REGISTRIES.has(host)) {
            issues.push({
              code: 'P_PRIVATE_REGISTRY',
              level: 'error',
              file: filePath,
              line: lineNo,
              message: `锁文件或 .npmrc 中包含非官方公共 npm 源 (${host})，请固定使用 https://registry.npmjs.org/`
            });
          }
        } catch {
          // Ignore malformed URLs
        }
      }
    }

    // 1. JWT Token (eyJ...header.payload.signature)
    const jwtMatch = line.match(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/);
    if (jwtMatch) {
      issues.push({
        code: 'P_JWT_TOKEN',
        level: 'error',
        file: filePath,
        line: lineNo,
        message: `检测到疑似 JWT / Home Assistant Long-Lived Access Token (${jwtMatch[0].slice(0, 14)}...)`
      });
    }

    // 2. Authorization Bearer token or explicit HA token assignment
    const bearerMatch = line.match(/\bBearer\s+(?!<|YOUR_|TOKEN|\$\{)[A-Za-z0-9._~+/-]{16,}\b/i)
      || line.match(/\b(?:access_token|ha_token|long_lived_token)\s*[:=]\s*['"]?[A-Za-z0-9._-]{20,}/i);
    if (bearerMatch) {
      issues.push({
        code: 'P_BEARER_TOKEN',
        level: 'error',
        file: filePath,
        line: lineNo,
        message: `检测到疑似 Bearer 或访问令牌凭据`
      });
    }

    // 3. Model AES key or 64-hex private key assignment
    const keyMatch = line.match(/\bmodel_key\s*[:=]\s*['"]?[0-9a-fA-F]{32,}['"]?/i);
    if (keyMatch) {
      issues.push({
        code: 'P_MODEL_KEY',
        level: 'error',
        file: filePath,
        line: lineNo,
        message: `检测到疑似加密模型密钥 model_key`
      });
    }

    // 4. Exact GPS latitude / longitude (>= 3 decimal places ~ <= 110m precision)
    // Skip unnamed float-pair heuristic on compiled minified JS bundles (Three.js matrix/shader constants)
    const namedGpsMatch = isCompiledBundle
      ? line.match(/['"](?:home_lat|home_lon|gps_lat|gps_lon)['"]\s*[:=]\s*-?(?:1\d\d|[1-9]?\d)\.\d{3,}\b/i)
      : line.match(
          /['"]?(?:latitude|longitude|home_lat|home_lon|gps_lat|gps_lon)['"]?\s*[:=]\s*-?(?:1\d\d|[1-9]?\d)\.\d{3,}\b/i
        );
    const pairGpsMatch = isCompiledBundle
      ? null
      : line.match(
          /(?:^|[\s([{:=-])(-?(?:[1-5]?\d|6\d)\.\d{4,})\s*,\s*(-?(?:1[0-7]\d|[1-9]?\d)\.\d{4,})(?=$|[\s)\]},;])/
        );
    const isShaderFloatPair = pairGpsMatch && (
      Math.abs(Number(pairGpsMatch[1])) < 2 && Math.abs(Number(pairGpsMatch[2])) < 2
    );
    if (namedGpsMatch || (pairGpsMatch && !isShaderFloatPair && !/\b(?:vec[234]|mat[234]|setRGB|smoothstep)\b/.test(line))) {
      issues.push({
        code: 'P_EXACT_GPS',
        level: 'error',
        file: filePath,
        line: lineNo,
        message: `检测到疑似精确 GPS 经纬度坐标，请移除或脱敏保留至城市级`
      });
    }

    // 5. Generic DDNS domains & RFC1918 private LAN IPs (no hardcoded personal domains)
    const domainMatch = line.match(
      /\b(?:[a-z0-9-]+\.(?:duckdns\.org|synology\.me|asuscomm\.com|myqnapcloud\.com|ddns\.net|no-ip\.(?:com|org)|tplinkdns\.com)|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/i
    );
    if (domainMatch) {
      issues.push({
        code: 'P_PRIVATE_HOST',
        level: 'error',
        file: filePath,
        line: lineNo,
        message: `检测到动态域名 (DDNS) 或内网 IP 地址: ${domainMatch[0]}`
      });
    }

    // 6. Personal / hardware-serial HA entity IDs
    // Skip lockfiles; on compiled card JS bundles (e.g. ha-3d-home-card.js containing Three.js `camera.clone`,
    // `light.direction`, `light.visible`), skip unquoted JS property-access heuristics and only flag quoted vendor serials.
    if (isLockOrRc) continue;
    if (isCompiledBundle) {
      const quotedEntityRe = /['"](light|switch|climate|cover|sensor|binary_sensor|weather|device_tracker|person|lock|camera)\.([a-z0-9_]{4,80})['"]/g;
      let qm;
      while ((qm = quotedEntityRe.exec(line)) !== null) {
        if (VENDOR_SERIAL_RE.test(qm[2])) {
          issues.push({
            code: 'P_REAL_ENTITY_ID',
            level: 'error',
            file: filePath,
            line: lineNo,
            message: `编译产物中检测到疑似真实家庭硬件序列号实体 ID: ${qm[1]}.${qm[2]}`
          });
        }
      }
      continue;
    }
    const entityRegex = /\b(light|switch|climate|cover|sensor|binary_sensor|weather|device_tracker|person|lock|camera)\.([a-z0-9_]{2,80})\b/g;
    let em;
    while ((em = entityRegex.exec(line)) !== null) {
      const domain = em[1];
      const objectId = em[2];
      // Skip common JS / Three.js / DOM property chains
      if ([
        'state', 'attributes', 'color', 'intensity', 'position', 'target', 'angle',
        'penumbra', 'distance', 'castshadow', 'shadow', 'name', 'id', 'kind', 'type',
        'open', 'close', 'value', 'length', 'json', 'mjs', 'js', 'test', 'sun',
        'left', 'right', 'top', 'bottom', 'near', 'far', 'zoom', 'aspect', 'fov', 'up', 'layers',
        'turn_on', 'turn_off', 'toggle', 'set_hvac_mode', 'set_temperature',
        'set_cover_position', 'open_cover', 'close_cover', 'stop_cover',
        'entity_id', 'availability', 'roomkey', 'roomlabel', 'domain', 'area'
      ].includes(objectId.toLowerCase())) {
        continue;
      }

      if (domain === 'device_tracker' || domain === 'person') {
        issues.push({
          code: 'P_TRACKER_ENTITY',
          level: 'error',
          file: filePath,
          line: lineNo,
          message: `禁止包含家庭成员或定位追踪实体: ${em[0]}`
        });
        continue;
      }

      const hasVendorSerial = VENDOR_SERIAL_RE.test(objectId);
      const isAllowedDemo = ALLOWED_DEMO_ENTITY_PREFIXES.some((prefix) => objectId.startsWith(prefix));
      if (hasVendorSerial || (strictEntities && !isAllowedDemo)) {
        issues.push({
          code: 'P_REAL_ENTITY_ID',
          level: 'error',
          file: filePath,
          line: lineNo,
          message: `检测到非示例/疑似真实家庭设备实体 ID: ${em[0]}`
        });
      }
    }
  }

  return issues;
}

/**
 * Recursively scan a file or directory for privacy issues.
 * @param {string} targetPath
 * @param {{ strictEntities?: boolean, checkGitHistory?: boolean }} [options]
 */
export function scanPathForPrivacyIssues(targetPath, options = {}) {
  const resolved = path.resolve(targetPath);
  const issues = [];

  function walk(current) {
    let stat;
    try {
      stat = fs.statSync(current);
    } catch {
      return;
    }

    const base = path.basename(current);
    if (stat.isDirectory()) {
      if (SKIP_DIRS.has(base)) return;
      for (const entry of fs.readdirSync(current)) {
        walk(path.join(current, entry));
      }
      return;
    }

    const rel = path.relative(resolved, current) || base;
    const normRel = rel.replace(/\\/g, '/');

    if (SENSITIVE_FILE_RE.test(normRel) && !normRel.endsWith('.example')) {
      issues.push({
        code: 'P_SENSITIVE_FILE',
        level: 'error',
        file: normRel,
        line: 1,
        message: `禁止提交敏感文件: ${normRel}`
      });
      return;
    }

    const ext = path.extname(base).toLowerCase();
    if (BINARY_SKIP_EXTS.has(ext)) return;
    const isLockFile = LOCK_OR_RC_FILE_RE.test(normRel);
    const maxBytes = isLockFile ? 15 * 1024 * 1024 : 2 * 1024 * 1024;
    if (stat.size > maxBytes) return;
    if (base === 'privacy-check.mjs') return;

    const content = fs.readFileSync(current, 'utf8');
    const fileIssues = scanTextForPrivacyIssues(content, normRel, options);
    issues.push(...fileIssues);
  }

  walk(resolved);

  if (options.checkGitHistory) {
    issues.push(...scanGitHistoryWarnings(resolved));
  }

  return issues;
}

function runCli() {
  const args = process.argv.slice(2);
  let strictEntities = true;
  let checkGit = true;
  const targets = [];

  for (const arg of args) {
    if (arg === '--allow-custom-entities') {
      strictEntities = false;
    } else if (arg === '--no-git-check') {
      checkGit = false;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node privacy-check.mjs [--allow-custom-entities] [--no-git-check] [path...]');
      process.exit(0);
    } else {
      targets.push(arg);
    }
  }

  if (targets.length === 0) {
    targets.push(process.cwd());
  }

  const allIssues = [];
  for (const target of targets) {
    allIssues.push(...scanPathForPrivacyIssues(target, { strictEntities, checkGitHistory: checkGit }));
  }

  const errors = allIssues.filter((i) => i.level !== 'warn');
  const warnings = allIssues.filter((i) => i.level === 'warn');

  if (warnings.length > 0) {
    console.warn(`[privacy-check] 提示 (${warnings.length} 项警告):`);
    for (const item of warnings.slice(0, 20)) {
      console.warn(`  - [WARN:${item.code}] ${item.file} — ${item.message}`);
    }
  }

  if (errors.length > 0) {
    console.error(`[privacy-check] 发现 ${errors.length} 项隐私或凭据风险:`);
    for (const item of errors.slice(0, 50)) {
      console.error(`  - [${item.code}] ${item.file}:${item.line} — ${item.message}`);
    }
    process.exit(1);
  }

  console.log(`[privacy-check] 通过 (${targets.join(', ')} 零隐私/凭据错误${warnings.length ? `，含 ${warnings.length} 条提示` : ''})`);
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
