#!/usr/bin/env node
/**
 * Zero-dependency Home Assistant Entity Denoiser, Fallback Pairer & 3-Step Classification Assistant.
 *
 * Solves real-world 1,000+ entity smart home chaos:
 *   1. Filters out 40%-50% non-primary noise (`event.*`, `button.*`, `update.*`, switch backlights/indicators,
 *      child locks, buzzers, power-on behaviors, diagnostic/config entities, stale `unknown` stats).
 *   2. Deduplicates multi-entity hardware into primary controllable devices & warns on ghost duplicate integrations.
 *   3. Recommends smart-lamp (`light.*`) + physical wall-switch (`switch.*`) `fallback` pairs so lamps powered off
 *      at the wall switch never appear dead in the 3D card.
 *   4. Generates a clean 3-step Markdown room assignment table for cryptic entity IDs (e.g. `switch.xxx_s5db_on_p_2_1`)
 *      with strict single-circuit safe pulsing rules (never toggle all house lights at once).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NOISE_DOMAINS = new Set([
  'event',
  'button',
  'update',
  'number',
  'select',
  'text',
  'time',
  'date',
  'datetime',
  'siren',
  'stt',
  'tts',
  'conversation',
  'device_tracker',
  'person',
  'zone'
]);

const PRIMARY_DOMAINS = new Set([
  'light',
  'switch',
  'climate',
  'cover',
  'sensor',
  'weather',
  'sun'
]);

const NOISE_ID_RE =
  /(?:indicator|backlight|led_status|status_led|status_light|child_lock|physical_controls_locked|buzzer|beep|alarm_sound|do_not_disturb|dnd|power_on_behavior|default_on|screen_brightness|display_switch|filter_life|filter_reset|fault|error_code|overtemp|over_temp|rssi|linkquality|signal_strength|battery_voltage|zigbee_lqi)/i;

const NOISE_NAME_RE =
  /(?:指示灯|背光|按键灯|状态灯|氛围指示|童锁|按键锁|蜂鸣器|提示音|勿扰|免打扰|通电后|上电状态|断电记忆|屏幕亮度|息屏|面板显示|滤芯寿命|滤芯复位|故障|错误码|过温|信号强度|固件更新)/i;

const ROOM_KEYWORDS = [
  // Match bathrooms FIRST before bedrooms so "master_bath" / "主卫" never gets misclassified into "master" / "主卧"!
  { key: 'bath_master', label: '主卫', patterns: [/主卫|内卫|主浴|master_bath|ensuite/i] },
  { key: 'bath_common', label: '公卫', patterns: [/公卫|客卫|外卫|次卫|洗手间|卫生间|卫浴|bath|toilet/i] },
  { key: 'kitchen', label: '厨房', patterns: [/厨房|橱柜|燃气|水槽|kitchen/i] },
  { key: 'balcony', label: '阳台', patterns: [/阳台|晾衣|洗衣|balcony/i] },
  { key: 'entry', label: '玄关过道', patterns: [/玄关|入户|走廊|过道|门厅|entry|hall|corridor/i] },
  { key: 'study', label: '书房', patterns: [/书房|书桌|工作室|办公|study|office/i] },
  { key: 'dining', label: '餐厅', patterns: [/餐厅|餐桌|水吧|餐边|dining/i] },
  { key: 'living', label: '客餐厅', patterns: [/客厅|客餐厅|大堂|横厅|living|lounge/i] },
  { key: 'bedroom_south', label: '南次卧', patterns: [/南次卧|南卧|老人房|south_bed/i] },
  { key: 'bedroom_north', label: '北次卧', patterns: [/北次卧|北卧|书卧|north_bed/i] },
  { key: 'bedroom_second', label: '次卧', patterns: [/次卧|客卧|客房|儿童房|second_bed|second|guest|kids/i] },
  { key: 'bedroom_master', label: '主卧', patterns: [/主卧|大卧|master/i] }
];

const CRYPTIC_ID_RE = /(?:_on_p_\d+_\d+|_s\d+[a-z0-9]*_|0x[0-9a-f]{8,}|_[0-9]{6,}_|^switch\.switch_\d+$|^light\.light_\d+$)/i;

function classifyNoise(entry) {
  if (!entry || typeof entry !== 'object' || typeof entry.entity_id !== 'string') {
    return 'invalid_entry';
  }
  const entityId = entry.entity_id.trim();
  const domain = (entry.domain || entityId.split('.')[0] || '').toLowerCase();
  const name = String(entry.name || entry.attributes?.friendly_name || '');
  const category = String(entry.entity_category || entry.attributes?.entity_category || '').toLowerCase();
  const availability = String(entry.availability || entry.state || 'online').toLowerCase();

  if (entityId === 'sun.sun') return null;
  if (NOISE_DOMAINS.has(domain)) return `non_primary_domain:${domain}`;
  if (!PRIMARY_DOMAINS.has(domain)) return `unsupported_domain:${domain}`;
  if (category === 'config' || category === 'diagnostic') return `entity_category:${category}`;
  if (NOISE_ID_RE.test(entityId) || NOISE_NAME_RE.test(name)) return 'auxiliary_setting_or_indicator';

  // Stale unknown sensors (keep unavailable lights because they may be wall-switched off!)
  if (domain === 'sensor' && (availability === 'unknown' || entry.state === 'unknown')) {
    return 'stale_unknown_sensor';
  }
  if (domain === 'sensor') {
    const dc = String(entry.device_class || entry.attributes?.device_class || '').toLowerCase();
    if (dc && !['temperature', 'humidity', 'illuminance', 'pm25', 'carbon_dioxide'].includes(dc)) {
      return `non_ambient_sensor:${dc}`;
    }
  }

  return null;
}

function inferRoom(entry) {
  const area = String(entry.area || '').trim();
  const name = String(entry.name || entry.attributes?.friendly_name || '').trim();
  const entityId = entry.entity_id;

  const combined = `${area} ${name} ${entityId}`;
  for (const rk of ROOM_KEYWORDS) {
    if (rk.patterns.some((re) => re.test(combined))) {
      return {
        roomKey: rk.key,
        roomLabel: area || rk.label,
        confident: Boolean(area) || rk.patterns.some((re) => re.test(`${area} ${name}`))
      };
    }
  }

  if (area) {
    return { roomKey: area, roomLabel: area, confident: true };
  }
  return { roomKey: 'unassigned', roomLabel: '待确认空间', confident: false };
}

function isAmbiguousEntity(entry, roomInfo) {
  if (entry.entity_id === 'sun.sun' || entry.domain === 'weather') return false;
  const name = String(entry.name || entry.attributes?.friendly_name || '').trim();
  if (!roomInfo.confident) return true;
  if (CRYPTIC_ID_RE.test(entry.entity_id) && (!name || /^(?:开关|灯|一路|二路|三路|左键|中键|右键|按键\s*\d+|switch|light)/i.test(name))) {
    return true;
  }
  return false;
}

function extractSemanticFixtureToken(name, entityId) {
  const text = `${name} ${entityId}`.toLowerCase();
  for (const kw of ['灯带', 'cove', 'strip', '主灯', '吸顶', 'ceiling', '吊灯', 'pendant', '筒灯', '射灯', 'spot', '台灯', '阅读灯']) {
    if (text.includes(kw)) return kw;
  }
  return '';
}

function deriveDeviceGroupKey(entry) {
  if (entry.device_group) return `dev:${entry.device_group}`;
  const baseObj = entry.entity_id
    .split('.')[1]
    .replace(/_(?:light|switch|temperature|humidity|position|curtain|cover|ac|climate|power|on_p_\d+_\d+)$/i, '');
  return `heur:${entry.area || 'noarea'}:${baseObj}`;
}

/**
 * Analyze an exported Home Assistant entities payload.
 * @param {object | Array} rawPayload
 * @param {{ floorplan?: object }} [options]
 */
export function analyzeHaEntities(rawPayload, options = {}) {
  const rawList = Array.isArray(rawPayload)
    ? rawPayload
    : Array.isArray(rawPayload?.entities)
      ? rawPayload.entities
      : [];

  const totalInput = rawList.length;
  const kept = [];
  const filteredNoise = [];
  const noiseBreakdown = {};

  for (const raw of rawList) {
    const normalized = {
      entity_id: String(raw?.entity_id || '').trim(),
      domain: String(raw?.domain || String(raw?.entity_id || '').split('.')[0] || '').toLowerCase(),
      name: String(raw?.name || raw?.attributes?.friendly_name || raw?.entity_id || '').trim(),
      area: String(raw?.area || '').trim(),
      device_group: String(raw?.device_group || '').trim(),
      availability: String(
        raw?.availability ||
          (raw?.state === 'unavailable' ? 'unavailable' : raw?.state === 'unknown' ? 'unknown' : 'online')
      ).toLowerCase(),
      device_class: String(raw?.device_class || raw?.attributes?.device_class || '').toLowerCase(),
      supported_features: Number(raw?.supported_features ?? raw?.attributes?.supported_features ?? 0),
      supported_color_modes: raw?.supported_color_modes || raw?.attributes?.supported_color_modes || [],
      hvac_modes: raw?.hvac_modes || raw?.attributes?.hvac_modes || [],
      target_temp_step: raw?.target_temp_step ?? raw?.attributes?.target_temp_step ?? null,
      entity_category: raw?.entity_category || raw?.attributes?.entity_category || ''
    };

    const reason = classifyNoise(normalized);
    if (reason) {
      filteredNoise.push({ entity_id: normalized.entity_id, name: normalized.name, reason });
      const bucket = reason.split(':')[0];
      noiseBreakdown[bucket] = (Object.hasOwn(noiseBreakdown, bucket) ? noiseBreakdown[bucket] : 0) + 1;
      continue;
    }

    const roomInfo = inferRoom(normalized);
    const ambiguous = isAmbiguousEntity(normalized, roomInfo);
    kept.push({
      ...normalized,
      roomKey: roomInfo.roomKey,
      roomLabel: roomInfo.roomLabel,
      ambiguous,
      groupKey: deriveDeviceGroupKey(normalized)
    });
  }

  // Deduplicate physical hardware groups & detect ghost duplicate registrations (e.g. Haier active + unavailable twin)
  const deviceGroups = new Map();
  for (const item of kept) {
    if (item.entity_id === 'sun.sun' || item.domain === 'weather') continue;
    const list = deviceGroups.get(item.groupKey) || [];
    list.push(item);
    deviceGroups.set(item.groupKey, list);
  }

  const duplicateWarnings = [];
  const byNameAndDomain = new Map();
  for (const item of kept) {
    if (!['climate', 'light', 'cover', 'switch'].includes(item.domain)) continue;
    const cleanName = item.name.replace(/\s+\d+$/, '').trim();
    const sig = `${item.domain}|${item.roomKey}|${cleanName}`;
    const arr = byNameAndDomain.get(sig) || [];
    arr.push(item);
    byNameAndDomain.set(sig, arr);
  }
  for (const [, arr] of byNameAndDomain.entries()) {
    if (arr.length >= 2) {
      const hasOnline = arr.some((x) => x.availability === 'online');
      const hasDead = arr.some((x) => x.availability === 'unavailable');
      if (hasOnline && hasDead) {
        const aliveIds = arr.filter((x) => x.availability === 'online').map((x) => x.entity_id);
        const deadIds = arr.filter((x) => x.availability === 'unavailable').map((x) => x.entity_id);
        duplicateWarnings.push({
          activeEntities: aliveIds,
          ghostEntities: deadIds,
          advice: `检测到同名设备一活一死重复实体 (${aliveIds.join(', ')} 在线 vs ${deadIds.join(', ')} 离线空壳)。切勿凭型号盲删集成，请先在 HA 核对有历史记录的活跃项，禁用空壳后执行完整「重启 Home Assistant Core」（热重载可能残留报错）。`
        });
      }
    }
  }

  // Recommend Smart Light + Physical Wall Switch `fallback` pairs
  const lights = kept.filter((e) => e.domain === 'light');
  const switches = kept.filter((e) => e.domain === 'switch');
  const usedSwitches = new Set();
  const fallbackPairs = [];

  for (const light of lights) {
    if (light.roomKey === 'unassigned') continue;
    const lightTok = extractSemanticFixtureToken(light.name, light.entity_id);

    let bestSw = null;
    let bestScore = 0;
    for (const sw of switches) {
      if (usedSwitches.has(sw.entity_id)) continue;
      if (sw.roomKey !== light.roomKey) continue;
      let score = 2; // Same inferred room
      const swTok = extractSemanticFixtureToken(sw.name, sw.entity_id);
      if (lightTok && swTok && lightTok === swTok) score += 4;
      if (sw.name && light.name && (sw.name.includes(light.name) || light.name.includes(sw.name.replace(/开关|墙控|按键/g, '')))) {
        score += 3;
      }
      if (light.availability === 'unavailable' && sw.availability === 'online') {
        score += 2; // Classic smart lamp powered off by wall switch!
      }
      if (score > bestScore) {
        bestScore = score;
        bestSw = sw;
      }
    }

    if (bestSw && bestScore >= 4) {
      usedSwitches.add(bestSw.entity_id);
      fallbackPairs.push({
        room: light.roomLabel,
        lightEntity: light.entity_id,
        lightAvailability: light.availability,
        fallbackSwitch: bestSw.entity_id,
        switchAvailability: bestSw.availability,
        binding: {
          entity: light.entity_id,
          fallback: bestSw.entity_id,
          name: light.name
        },
        note:
          light.availability === 'unavailable' && bestSw.availability === 'online'
            ? '当前智能灯离线而物理墙控在线，配置 fallback 后卡片可继续确认/切换墙控供电而不假死'
            : '同房间智能灯+物理墙控组合，建议绑定 fallback 防墙壁断电后卡片失效'
      });
    }
  }

  const confidentEntities = kept.filter((e) => !e.ambiguous);
  const ambiguousEntities = kept.filter((e) => e.ambiguous);

  const summary = {
    totalInputEntities: totalInput,
    filteredNoiseCount: filteredNoise.length,
    noiseRatioPct: totalInput > 0 ? Number(((filteredNoise.length / totalInput) * 100).toFixed(1)) : 0,
    keptEntityCount: kept.length,
    uniquePhysicalDeviceGroups: deviceGroups.size,
    fallbackPairCount: fallbackPairs.length,
    ambiguousEntityCount: ambiguousEntities.length,
    duplicateGhostWarnings: duplicateWarnings.length
  };

  const markdownGuide = renderMarkdownClassificationTable({
    summary,
    confidentEntities,
    fallbackPairs,
    ambiguousEntities,
    duplicateWarnings
  });

  const bindingsDraft = options.floorplan
    ? generateBindingsDraft(
        {
          confidentEntities,
          fallbackPairs,
          ambiguousEntities
        },
        options.floorplan
      )
    : null;

  return {
    schema: 'ha-3d-floorplan-entity-analysis/1.0',
    summary,
    noiseBreakdown,
    fallbackPairs,
    duplicateWarnings,
    confidentEntities,
    ambiguousEntities,
    filteredNoise,
    bindingsDraft,
    markdownGuide
  };
}

/**
 * Automatically draft a `bindings.json` mapping floorplan `lights[]`, `curtains[]`, `rooms[]` (climates),
 * indoor sensors, and `weather_entity` to denoised HA entities (preserving physical wall-switch `fallback` pairs).
 */
export function generateBindingsDraft(analysisResult, floorplanDoc) {
  const confident = analysisResult?.confidentEntities || [];
  const fallbackPairs = analysisResult?.fallbackPairs || [];
  const fallbackByLight = new Map(fallbackPairs.map((p) => [p.lightEntity, p]));
  const fallbackSwitchSet = new Set(fallbackPairs.map((p) => p.fallbackSwitch));

  const rooms = Array.isArray(floorplanDoc?.rooms) ? floorplanDoc.rooms : [];
  const flLights = Array.isArray(floorplanDoc?.lights) ? floorplanDoc.lights : [];
  const flCurtains = Array.isArray(floorplanDoc?.curtains) ? floorplanDoc.curtains : [];

  const roomById = new Map();
  const roomSemanticKey = new Map();
  for (const r of rooms) {
    if (!r || typeof r.id !== 'string') continue;
    roomById.set(r.id, r);
    const inferred = inferRoom({
      entity_id: `room.${r.id}`,
      name: String(r.name || ''),
      area: String(r.name || '')
    });
    roomSemanticKey.set(r.id, inferred.roomKey);
  }

  function matchesRoom(entity, targetRoomId) {
    const r = roomById.get(targetRoomId);
    const semKey = roomSemanticKey.get(targetRoomId);
    if (!r) return false;
    if (entity.roomKey === targetRoomId || (semKey && entity.roomKey === semKey)) return true;
    // Allow open-plan living/dining/entry shared hall matching
    if (
      r.type === 'living' &&
      (entity.roomKey === 'living' || entity.roomKey === 'dining' || entity.roomKey === 'entry')
    ) {
      return true;
    }
    const rName = String(r.name || '').trim();
    if (rName && entity.roomLabel && (rName.includes(entity.roomLabel) || entity.roomLabel.includes(rName))) {
      return true;
    }
    return false;
  }

  const usedEntities = new Set();
  const draft = {
    lights: {},
    switches: {},
    climates: {},
    curtains: {},
    sensors: {}
  };

  const weatherCand = confident.find((e) => e.domain === 'weather' && e.availability !== 'unavailable')
    || confident.find((e) => e.domain === 'weather');
  if (weatherCand) {
    draft.weather_entity = weatherCand.entity_id;
    usedEntities.add(weatherCand.entity_id);
  }

  const tempSensor = confident.find(
    (e) => e.domain === 'sensor' && e.device_class === 'temperature' && e.availability === 'online'
  );
  if (tempSensor) {
    draft.sensors.temperature = tempSensor.entity_id;
    usedEntities.add(tempSensor.entity_id);
  }
  const humiSensor = confident.find(
    (e) => e.domain === 'sensor' && e.device_class === 'humidity' && e.availability === 'online'
  );
  if (humiSensor) {
    draft.sensors.humidity = humiSensor.entity_id;
    usedEntities.add(humiSensor.entity_id);
  }

  // Match floorplan lights[] using highest-score-first assignment so specific fixtures (strips, lamps, pendants)
  // are never stolen by an earlier generic slot in the same room.
  const lightCandidates = confident.filter(
    (e) => e.domain === 'light' || (e.domain === 'switch' && !fallbackSwitchSet.has(e.entity_id))
  );
  const scoredLightPairs = [];
  for (const fl of flLights) {
    if (!fl || typeof fl.id !== 'string') continue;
    const flToken = extractSemanticFixtureToken(fl.name || '', `${fl.id} ${fl.kind || ''}`);
    for (const cand of lightCandidates) {
      if (!matchesRoom(cand, fl.room)) continue;
      let score = 10;
      const candToken = extractSemanticFixtureToken(cand.name, cand.entity_id);
      if (flToken && candToken) {
        score += flToken === candToken ? 10 : -4;
      }
      if (fl.kind === 'strip' && /灯带|cove|strip/i.test(`${cand.name} ${cand.entity_id}`)) score += 7;
      if (fl.kind === 'lamp' && /台灯|落地灯|阅读灯|lamp/i.test(`${cand.name} ${cand.entity_id}`)) score += 7;
      if (fl.kind === 'spot' && /筒灯|射灯|吊灯|spot|downlight|pendant/i.test(`${cand.name} ${cand.entity_id}`)) score += 6;
      if (fl.kind === 'ceiling' && /主灯|吸顶|平板|ceiling|main|panel/i.test(`${cand.name} ${cand.entity_id}`)) score += 6;
      if (cand.domain === 'light') score += 2;
      if (score >= 10) {
        scoredLightPairs.push({ fl, cand, score });
      }
    }
  }
  scoredLightPairs.sort((a, b) => b.score - a.score);

  const assignedLightSlots = new Set();
  for (const { fl, cand } of scoredLightPairs) {
    if (assignedLightSlots.has(fl.id) || usedEntities.has(cand.entity_id)) continue;
    assignedLightSlots.add(fl.id);
    usedEntities.add(cand.entity_id);
    const fb = fallbackByLight.get(cand.entity_id);
    if (fb) {
      usedEntities.add(fb.fallbackSwitch);
      draft.lights[fl.id] = {
        entity: cand.entity_id,
        fallback: fb.fallbackSwitch,
        name: String(fl.name || cand.name || fl.id)
      };
    } else {
      draft.lights[fl.id] = {
        entity: cand.entity_id,
        name: String(fl.name || cand.name || fl.id)
      };
    }
  }

  // Match floorplan curtains[]
  const coverCandidates = confident.filter((e) => e.domain === 'cover');
  for (const fc of flCurtains) {
    if (!fc || typeof fc.id !== 'string') continue;
    const best = coverCandidates.find((c) => !usedEntities.has(c.entity_id) && matchesRoom(c, fc.room));
    if (best) {
      usedEntities.add(best.entity_id);
      draft.curtains[fc.id] = {
        entity: best.entity_id,
        name: String(fc.name || best.name || fc.id)
      };
    }
  }

  // Match room climates[] (prefer online over unavailable ghost twins!)
  const climateCandidates = [
    ...confident.filter((e) => e.domain === 'climate' && e.availability === 'online'),
    ...confident.filter((e) => e.domain === 'climate' && e.availability !== 'online')
  ];
  for (const r of rooms) {
    if (!r || typeof r.id !== 'string' || r.type === 'bay' || r.type === 'bath') continue;
    const best = climateCandidates.find((c) => !usedEntities.has(c.entity_id) && matchesRoom(c, r.id));
    if (best) {
      usedEntities.add(best.entity_id);
      draft.climates[r.id] = {
        entity: best.entity_id,
        name: String(best.name || `${r.name}空调`)
      };
    }
  }

  return draft;
}

/**
 * Escape Markdown table cells & list items against HTML/XSS injection, column-splitting `|`,
 * inline-code backtick breakout, and multiline breaks.
 */
export function escapeMarkdownCell(str) {
  return String(str ?? '')
    .replace(/\r?\n|\r/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`');
}

function renderMarkdownClassificationTable({
  summary,
  confidentEntities,
  fallbackPairs,
  ambiguousEntities,
  duplicateWarnings
}) {
  const CN_NUMS = ['一', '二', '三', '四', '五', '六'];
  let secCursor = 0;
  const nextSec = () => CN_NUMS[secCursor++] || String(secCursor);

  const ambientEntities = confidentEntities.filter(
    (e) => e.entity_id === 'sun.sun' || e.domain === 'weather'
  );
  const roomControllableEntities = confidentEntities.filter(
    (e) => e.entity_id !== 'sun.sun' && e.domain !== 'weather'
  );

  const lines = [];
  lines.push(`# Home Assistant 实体去噪与三步绑定清单`);
  lines.push('');
  lines.push(
    `- 原始导出实体：**${summary.totalInputEntities}** 个 → 自动剔除非主控噪音：**${summary.filteredNoiseCount}** 个（**${summary.noiseRatioPct}%**） → 保留核心实体：**${summary.keptEntityCount}** 个（归并约 **${summary.uniquePhysicalDeviceGroups}** 台主控设备）`
  );
  lines.push('');

  if (fallbackPairs.length > 0) {
    lines.push(`## ${nextSec()}、智能灯 + 物理墙控 Fallback 自动配对建议 (${fallbackPairs.length} 组)`);
    lines.push('');
    lines.push(`| 房间 | 智能灯主实体 | 物理墙控 Fallback | 状态说明 |`);
    lines.push(`| :--- | :--- | :--- | :--- |`);
    for (const p of fallbackPairs) {
      lines.push(
        `| ${escapeMarkdownCell(p.room)} | \`${escapeMarkdownCell(p.lightEntity)}\` (${escapeMarkdownCell(p.lightAvailability)}) | \`${escapeMarkdownCell(p.fallbackSwitch)}\` (${escapeMarkdownCell(p.switchAvailability)}) | ${escapeMarkdownCell(p.note)} |`
      );
    }
    lines.push('');
  }

  if (ambiguousEntities.length > 0) {
    lines.push(`## ${nextSec()}、待确认房间的混乱 ID 实体表（共 ${ambiguousEntities.length} 个，请用大白话一句话指派）`);
    lines.push('');
    lines.push(`> **单路安全确认铁律**：严禁批量全开/全关全屋灯光测试（极易惊吓家人或打扰老人孩子休息）！若某个无意义开关不知对应哪盏灯，每次只经主人同意后单独点动测试 1 路。`);
    lines.push('');
    lines.push(`| 序号 | 实体 ID | 当前显示名 | 类型 | 请回复所属房间与用途（例：“#1 是餐厅吊灯”） |`);
    lines.push(`| :---: | :--- | :--- | :---: | :--- |`);
    ambiguousEntities.forEach((e, idx) => {
      lines.push(
        `| #${idx + 1} | \`${escapeMarkdownCell(e.entity_id)}\` | ${escapeMarkdownCell(e.name)} | \`${escapeMarkdownCell(e.domain)}\` | 待指派 |`
      );
    });
    lines.push('');
  }

  if (roomControllableEntities.length > 0) {
    lines.push(`## ${nextSec()}、已自动识别空间的核心实体 (${roomControllableEntities.length} 个)`);
    lines.push('');
    lines.push(`| 空间 | 实体 ID | 名称 | 能力摘要 |`);
    lines.push(`| :--- | :--- | :--- | :--- |`);
    for (const e of roomControllableEntities) {
      const hvacModesStr = Array.isArray(e.hvac_modes) ? e.hvac_modes.join('/') : '';
      const colorModesStr = Array.isArray(e.supported_color_modes) ? e.supported_color_modes.join('/') : '';
      const cap =
        e.domain === 'climate'
          ? `步长 ${e.target_temp_step || 0.5}°C · 模式 ${hvacModesStr || '标准'}`
          : e.domain === 'light'
            ? `调光模式 ${colorModesStr || 'onoff'}`
            : e.domain === 'cover'
              ? `特性掩码 ${e.supported_features}`
              : e.device_class || e.domain;
      lines.push(
        `| ${escapeMarkdownCell(e.roomLabel)} | \`${escapeMarkdownCell(e.entity_id)}\` | ${escapeMarkdownCell(e.name)} | ${escapeMarkdownCell(cap)} |`
      );
    }
    lines.push('');
  }

  if (ambientEntities.length > 0) {
    lines.push(`## ${nextSec()}、日照与天气环境源 (${ambientEntities.length} 个)`);
    lines.push('');
    lines.push(`| 类型 | 实体 ID | 名称 | 用途 |`);
    lines.push(`| :--- | :--- | :--- | :--- |`);
    for (const e of ambientEntities) {
      const role = e.entity_id === 'sun.sun' ? '天文太阳轨迹高度角/方位角源' : '云量与阴雨天光衰减源';
      lines.push(
        `| \`${escapeMarkdownCell(e.domain)}\` | \`${escapeMarkdownCell(e.entity_id)}\` | ${escapeMarkdownCell(e.name)} | ${role} |`
      );
    }
    lines.push('');
  }

  if (duplicateWarnings.length > 0) {
    lines.push(`## ${nextSec()}、重复空壳实体避坑提醒`);
    lines.push('');
    for (const w of duplicateWarnings) {
      lines.push(`- ${escapeMarkdownCell(w.advice)}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function runCli() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let floorplanPath = null;
  let outBindingsPath = null;
  let outJson = null;
  let outMd = null;
  let printJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--floorplan' && args[i + 1]) floorplanPath = args[++i];
    else if (a === '--out-bindings' && args[i + 1]) outBindingsPath = args[++i];
    else if (a === '--out-json' && args[i + 1]) outJson = args[++i];
    else if (a === '--out-md' && args[i + 1]) outMd = args[++i];
    else if (a === '--json') printJson = true;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node analyze-entities.mjs <entities.json> [--floorplan floorplan.json] [--out-bindings bindings.local.json] [--out-json report.json] [--out-md guide.md] [--json]');
      process.exit(0);
    } else if (!a.startsWith('-') && !inputPath) {
      inputPath = a;
    }
  }

  if (!inputPath) {
    console.error('错误: 请提供导出的 HA 实体 JSON 文件路径。\n用法: node analyze-entities.mjs <entities.json> [--floorplan floorplan.json] [--out-bindings bindings.local.json] [--out-md guide.md]');
    process.exit(2);
  }

  const resolvedInput = path.resolve(inputPath);
  if (!fs.existsSync(resolvedInput)) {
    console.error(`错误: 找不到导出的 HA 实体文件: ${resolvedInput}\n提示: 请先检查文件路径是否正确。`);
    process.exit(1);
  }

  let rawText;
  try {
    rawText = fs.readFileSync(resolvedInput, 'utf8');
  } catch (err) {
    console.error(`错误: 无法读取实体文件 (${resolvedInput}): ${err.message}`);
    process.exit(1);
  }

  let raw;
  try {
    raw = JSON.parse(rawText);
  } catch (err) {
    console.error(
      `错误: 实体文件 JSON 格式解析失败 (${resolvedInput}): ${err.message}\n提示: 请确认完整复制了 HA「开发者工具 -> 模板」导出的 JSON 内容。`
    );
    process.exit(1);
  }

  let floorplanDoc = null;
  if (floorplanPath) {
    const resolvedFp = path.resolve(floorplanPath);
    if (!fs.existsSync(resolvedFp)) {
      console.error(`错误: 找不到指定的户型文件 (--floorplan): ${resolvedFp}`);
      process.exit(1);
    }
    try {
      floorplanDoc = JSON.parse(fs.readFileSync(resolvedFp, 'utf8'));
    } catch (err) {
      console.error(`错误: 户型文件 JSON 解析失败 (${resolvedFp}): ${err.message}`);
      process.exit(1);
    }
  }

  const result = analyzeHaEntities(raw, { floorplan: floorplanDoc });

  try {
    if (outJson) {
      fs.mkdirSync(path.dirname(path.resolve(outJson)), { recursive: true });
      fs.writeFileSync(path.resolve(outJson), JSON.stringify(result, null, 2) + '\n', 'utf8');
    }
    if (outMd) {
      fs.mkdirSync(path.dirname(path.resolve(outMd)), { recursive: true });
      fs.writeFileSync(path.resolve(outMd), result.markdownGuide, 'utf8');
    }
    if (outBindingsPath) {
      if (!result.bindingsDraft) {
        console.error('错误: 使用 --out-bindings 时请同时提供 --floorplan <floorplan.json>。');
        process.exit(2);
      }
      fs.mkdirSync(path.dirname(path.resolve(outBindingsPath)), { recursive: true });
      fs.writeFileSync(path.resolve(outBindingsPath), JSON.stringify(result.bindingsDraft, null, 2) + '\n', 'utf8');
    }
  } catch (err) {
    console.error(`错误: 写入分析结果文件失败: ${err.message}`);
    process.exit(1);
  }

  if (printJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result.markdownGuide);
  }
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
