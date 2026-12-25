import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeHaEntities, escapeMarkdownCell } from '../../skills/ha-3d-floorplan/scripts/analyze-entities.mjs';
import { detectHostEnvironment } from '../../skills/ha-3d-floorplan/scripts/detect-host-env.mjs';
import {
  packHaDeployBundle,
  serializeJsonForHtmlScript,
  formatSafeYamlValue
} from '../../skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs';
import { compileFloorplan } from '../../skills/ha-3d-floorplan/scripts/compile.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

test('analyze-entities.mjs filters 50% noise out of 60 entities, pairs wall-switch fallbacks, flags ghost twins & lists cryptic IDs', () => {
  const entities = [];

  // 30 noise entities (50%): event.*, button.*, update.*, backlights, indicators, child locks, buzzers, unknown sensors
  for (let i = 1; i <= 6; i++) {
    entities.push({ entity_id: `event.demo_wireless_btn_${i}`, domain: 'event', name: `无线开关事件 ${i}` });
    entities.push({ entity_id: `button.demo_reset_filter_${i}`, domain: 'button', name: `滤芯复位 ${i}` });
    entities.push({ entity_id: `update.demo_firmware_${i}`, domain: 'update', name: `固件更新 ${i}` });
    entities.push({ entity_id: `switch.demo_panel_${i}_backlight`, domain: 'switch', name: `开关背光指示灯 ${i}` });
  }
  entities.push(
    { entity_id: 'switch.demo_ac_buzzer', domain: 'switch', name: '空调蜂鸣器提示音' },
    { entity_id: 'switch.demo_outlet_child_lock', domain: 'switch', name: '插座童锁' },
    { entity_id: 'select.demo_lamp_power_on_behavior', domain: 'select', name: '通电后默认状态' },
    { entity_id: 'sensor.demo_fault_code', domain: 'sensor', name: '设备故障码', availability: 'online' },
    { entity_id: 'sensor.demo_stale_metric_1', domain: 'sensor', name: '空壳累计值1', availability: 'unknown' },
    { entity_id: 'sensor.demo_stale_metric_2', domain: 'sensor', name: '空壳累计值2', availability: 'unknown' }
  );
  assert.equal(entities.length, 30);

  // 30 kept entities:
  // 1) Smart light + physical wall switch fallback pairs (including an unavailable cove strip + online wall switch)
  entities.push(
    {
      entity_id: 'light.demo_living_cove',
      domain: 'light',
      name: '客餐厅灯带',
      area: '客餐厅',
      availability: 'unavailable',
      supported_color_modes: ['color_temp']
    },
    {
      entity_id: 'switch.demo_living_cove_wall',
      domain: 'switch',
      name: '客餐厅灯带墙控开关',
      area: '客餐厅',
      availability: 'online'
    },
    {
      entity_id: 'light.demo_master_ceiling',
      domain: 'light',
      name: '主卧吸顶主灯',
      area: '主卧',
      availability: 'online',
      supported_color_modes: ['color_temp']
    },
    {
      entity_id: 'switch.demo_master_ceiling_wall',
      domain: 'switch',
      name: '主卧主灯开关',
      area: '主卧',
      availability: 'online'
    }
  );

  // 2) Duplicate active + unavailable ghost appliance pair (e.g. cloud appliance double registration)
  entities.push(
    {
      entity_id: 'climate.demo_living_ac_active',
      domain: 'climate',
      name: '客餐厅柜机空调',
      area: '客餐厅',
      availability: 'online',
      hvac_modes: ['off', 'cool', 'heat'],
      target_temp_step: 0.5
    },
    {
      entity_id: 'climate.demo_living_ac_ghost',
      domain: 'climate',
      name: '客餐厅柜机空调 2',
      area: '客餐厅',
      availability: 'unavailable',
      hvac_modes: ['off', 'cool', 'heat'],
      target_temp_step: 0.5
    }
  );

  // 3) 4 cryptic unassigned switch IDs needing 3-step user table confirmation
  for (let k = 1; k <= 4; k++) {
    entities.push({
      entity_id: `switch.demo_panel_s5db_on_p_2_${k}`,
      domain: 'switch',
      name: `按键 ${k}`,
      area: '',
      availability: 'online'
    });
  }

  // 4) Remaining 20 normal room lights, curtains, climates, sensors, weather, sun
  const extraRooms = ['书房', '厨房', '南次卧', '北次卧', '阳台'];
  extraRooms.forEach((rm, idx) => {
    entities.push(
      { entity_id: `light.demo_room_${idx}_lamp`, domain: 'light', name: `${rm}主灯`, area: rm, availability: 'online', device_group: `grp${idx}` },
      { entity_id: `cover.demo_room_${idx}_curtain`, domain: 'cover', name: `${rm}窗帘`, area: rm, availability: 'online', supported_features: 15, device_group: `cov${idx}` },
      { entity_id: `sensor.demo_room_${idx}_temp`, domain: 'sensor', name: `${rm}温度`, area: rm, device_class: 'temperature', availability: 'online', device_group: `env${idx}` },
      { entity_id: `sensor.demo_room_${idx}_humi`, domain: 'sensor', name: `${rm}湿度`, area: rm, device_class: 'humidity', availability: 'online', device_group: `env${idx}` }
    );
  });

  assert.equal(entities.length, 60);

  const report = analyzeHaEntities({ entities });
  assert.equal(report.summary.totalInputEntities, 60);
  assert.equal(report.summary.filteredNoiseCount, 30);
  assert.equal(report.summary.noiseRatioPct, 50);
  assert.equal(report.summary.keptEntityCount, 30);

  // Verify smart-lamp + wall-switch fallback pairing
  assert.ok(report.fallbackPairs.length >= 2);
  const covePair = report.fallbackPairs.find((p) => p.lightEntity === 'light.demo_living_cove');
  assert.ok(covePair);
  assert.equal(covePair.fallbackSwitch, 'switch.demo_living_cove_wall');
  assert.deepEqual(covePair.binding, {
    entity: 'light.demo_living_cove',
    fallback: 'switch.demo_living_cove_wall',
    name: '客餐厅灯带'
  });

  // Verify ghost duplicate warning
  assert.equal(report.duplicateWarnings.length, 1);
  assert.match(report.duplicateWarnings[0].advice, /重启 Home Assistant Core/);

  // Verify cryptic entity IDs appear in 3-step confirmation table with single-circuit safety rule
  assert.equal(report.ambiguousEntities.length, 4);
  assert.match(report.markdownGuide, /单路安全确认铁律/);
  assert.match(report.markdownGuide, /switch\.demo_panel_s5db_on_p_2_1/);
});

test('detect-host-env.mjs --json identifies current host and emits Docker Desktop NAT warnings on Windows/macOS', () => {
  const cliJson = execFileSync(
    process.execPath,
    [path.join(repoRoot, 'skills/ha-3d-floorplan/scripts/detect-host-env.mjs'), '--json'],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(cliJson);
  assert.equal(parsed.schema, 'ha-3d-floorplan-host-env/1.0');
  assert.ok(
    ['haos-vm', 'haos-baremetal-or-vm'].includes(parsed.primaryRoute.method),
    `Unexpected primaryRoute.method: ${parsed.primaryRoute.method}`
  );
  assert.match(parsed.primaryRoute.networkMode, /Bridged/);

  // Simulated Windows + Docker Desktop detection
  const winSim = detectHostEnvironment({
    platform: 'win32',
    arch: 'x64',
    totalMemGb: 16,
    cpuCores: 8,
    runtimes: { virtualbox: true, docker: true }
  });
  assert.equal(winSim.host.osFamily, 'windows');
  assert.equal(winSim.primaryRoute.method, 'haos-vm');
  assert.ok(winSim.warnings.some((w) => w.includes('Docker Desktop')));

  // Simulated Synology NAS detection
  const nasSim = detectHostEnvironment({
    platform: 'linux',
    linuxVariant: 'synology-nas',
    arch: 'x64',
    totalMemGb: 4,
    cpuCores: 4,
    runtimes: { docker: true }
  });
  assert.equal(nasSim.host.osFamily, 'synology-nas');
  assert.equal(nasSim.fallbackRoute.method, 'docker-ha-core');
  assert.match(nasSim.fallbackRoute.networkMode, /network_mode: host/);
});

test('pack-ha-deploy.mjs stamps ?v=<hash8> cache-busting query fingerprints and generates rollback-ha-3d-home.sh', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha3d-deploy-test-'));
  try {
    const buildOut = path.join(tempDir, 'compiled');
    const compiled = compileFloorplan({
      inputPath: path.join(repoRoot, 'skills/ha-3d-floorplan/assets/templates/2br-minimal.json'),
      outDir: buildOut,
      stem: 'my-home',
      writeFiles: true
    });
    assert.equal(compiled.report.ok, true);

    const fakeCardJs = path.join(tempDir, 'ha-3d-home-card.js');
    fs.writeFileSync(fakeCardJs, 'export const stub = true;\n', 'utf8');

    const deployDir = path.join(tempDir, 'bundle');
    const manifest = packHaDeployBundle({
      glbPath: compiled.report.paths.glb,
      cardJsPath: fakeCardJs,
      title: '测试家庭三维面板',
      bindings: {
        lights: {
          light_living_main: {
            entity: 'light.demo_living',
            fallback: 'switch.demo_living_wall',
            name: '客厅主灯'
          }
        }
      },
      outDir: deployDir
    });

    assert.match(manifest.versionedCardResourceUrl, /\?v=[0-9a-f]{8}$/);
    assert.match(manifest.versionedModelUrl, /\?v=[0-9a-f]{8}$/);

    const yamlText = fs.readFileSync(manifest.files.lovelaceYaml, 'utf8');
    assert.ok(yamlText.includes(manifest.versionedCardResourceUrl));
    assert.ok(yamlText.includes(manifest.versionedModelUrl));
    assert.ok(yamlText.includes('fallback: "switch.demo_living_wall"'));

    const htmlText = fs.readFileSync(path.join(manifest.files.wwwDir, 'index.html'), 'utf8');
    assert.ok(htmlText.includes(`ha-3d-home-card.js?v=${manifest.cardHash8}`));
    assert.ok(htmlText.includes(`${manifest.glbFileName}?v=${manifest.glbHash8}`));

    assert.equal(fs.existsSync(manifest.files.rollbackScript), true);
    const rollbackText = fs.readFileSync(manifest.files.rollbackScript, 'utf8');
    assert.match(rollbackText, /rm -rf/);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('B1 & B2 regression: pack-ha-deploy.mjs blocks </script> HTML breakout XSS and YAML newline/key injection', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha3d-b1-b2-'));
  try {
    const buildOut = path.join(tempDir, 'compiled');
    const compiled = compileFloorplan({
      inputPath: path.join(repoRoot, 'skills/ha-3d-floorplan/assets/templates/2br-minimal.json'),
      outDir: buildOut,
      stem: 'xss-check',
      writeFiles: true
    });
    assert.equal(compiled.report.ok, true);

    const xssTitle = '我的家</script><script>alert(1)</script>';
    const maliciousWeather = 'weather.demo_home"\nmalicious: true';
    const xssLightName = '主灯</script><script>evil()</script>"\ninjected_key: true';

    const deployDir = path.join(tempDir, 'bundle');
    const manifest = packHaDeployBundle({
      glbPath: compiled.report.paths.glb,
      title: xssTitle,
      bindings: {
        weather_entity: maliciousWeather,
        lights: {
          light_living_main: {
            entity: 'light.demo_living',
            fallback: 'switch.demo_living_wall',
            name: xssLightName
          }
        }
      },
      outDir: deployDir
    });

    // B1: index.html must never contain raw </script><script> breakout
    const htmlText = fs.readFileSync(path.join(manifest.files.wwwDir, 'index.html'), 'utf8');
    assert.equal(htmlText.includes('</script><script>'), false, 'Raw </script><script> must be escaped');
    assert.ok(htmlText.includes('\\u003c/script\\u003e\\u003cscript\\u003e'));
    assert.equal(serializeJsonForHtmlScript({ a: '</script>' }).includes('</script>'), false);

    // B2: lovelace-dashboard.yaml must never allow injected YAML keys via weather_entity or names
    const yamlText = fs.readFileSync(manifest.files.lovelaceYaml, 'utf8');
    assert.equal(/^\s*malicious\s*:/m.test(yamlText), false, 'Injected top-level YAML key must not exist');
    assert.equal(/^\s*injected_key\s*:/m.test(yamlText), false, 'Injected nested YAML key must not exist');
    assert.ok(manifest.invalidEntities.some((item) => item.path === 'weather_entity'));

    // Direct scalar formatter check: single-line JSON-quoted scalar with zero raw newlines
    const scalar = formatSafeYamlValue(maliciousWeather);
    assert.equal(scalar.includes('\n'), false);
    assert.equal(JSON.parse(scalar), maliciousWeather);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('B6 & CLI error regression: analyze-entities.mjs escapes Markdown HTML/pipes/newlines and handles bad JSON gracefully', () => {
  assert.equal(
    escapeMarkdownCell('<img src=x onerror=alert(1)> | 主卧|次卧\n第二行'),
    '&lt;img src=x onerror=alert(1)&gt; \\| 主卧\\|次卧 第二行'
  );

  const report = analyzeHaEntities({
    entities: [
      {
        entity_id: 'light.demo_xss_lamp',
        domain: 'light',
        name: '<img src=x onerror=alert(1)>',
        area: '主卧|次卧\n换行',
        availability: 'online'
      },
      {
        entity_id: 'switch.demo_panel_s5db_on_p_2_9',
        domain: 'switch',
        name: '<script>alert(2)</script>|拆列',
        area: '',
        availability: 'online'
      }
    ]
  });

  assert.equal(report.markdownGuide.includes('<img'), false);
  assert.equal(report.markdownGuide.includes('<script>'), false);
  assert.ok(report.markdownGuide.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(report.markdownGuide.includes('主卧\\|次卧 换行'));

  // Verify unescaped pipe counts in table rows remain intact (no broken Markdown table columns)
  const tableRows = report.markdownGuide.split('\n').filter((line) => line.startsWith('|'));
  assert.ok(tableRows.length >= 4);
  for (const row of tableRows) {
    const unescapedPipes = row.replace(/\\\|/g, '').split('|').length - 1;
    assert.ok(unescapedPipes === 5 || unescapedPipes === 6, `Unexpected pipe count ${unescapedPipes} in row: ${row}`);
  }

  // CLI friendly error handling on missing file & malformed JSON (zero raw stack trace)
  const scriptPath = path.join(repoRoot, 'skills/ha-3d-floorplan/scripts/analyze-entities.mjs');
  const missingRun = spawnSync(process.execPath, [scriptPath, '/nonexistent/path/entities-missing.json'], {
    encoding: 'utf8'
  });
  assert.notEqual(missingRun.status, 0);
  assert.match(missingRun.stderr, /找不到导出的 HA 实体文件/);
  assert.equal(missingRun.stderr.includes('at runCli'), false);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha3d-bad-json-'));
  try {
    const badJsonFile = path.join(tempDir, 'corrupt.json');
    fs.writeFileSync(badJsonFile, '{ "entities": [ broken json ', 'utf8');
    const badRun = spawnSync(process.execPath, [scriptPath, badJsonFile], {
      encoding: 'utf8'
    });
    assert.notEqual(badRun.status, 0);
    assert.match(badRun.stderr, /JSON 格式解析失败/);
    assert.equal(badRun.stderr.includes('at JSON.parse'), false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Blindtest #6 regression: analyze-entities.mjs bathroom priority, dynamic section numbering, exact row counts & --floorplan auto-bindings draft', () => {
  const floorplanDoc = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'demo/samples/blindtest-b-120sqm.json'), 'utf8')
  );

  const sampleEntities = [
    { entity_id: 'sun.sun', domain: 'sun', name: 'Sun', availability: 'online' },
    { entity_id: 'weather.demo_forecast', domain: 'weather', name: '家庭天气', availability: 'online' },
    { entity_id: 'sensor.demo_living_temp', domain: 'sensor', name: '客厅温度', area: '客厅', device_class: 'temperature', availability: 'online' },
    { entity_id: 'sensor.demo_living_humi', domain: 'sensor', name: '客厅湿度', area: '客厅', device_class: 'humidity', availability: 'online' },
    { entity_id: 'light.demo_living_main', domain: 'light', name: '客厅主灯', area: '客厅', availability: 'online' },
    { entity_id: 'light.demo_master_bath_main', domain: 'light', name: '主卫镜前灯', area: '', availability: 'online' },
    { entity_id: 'light.demo_second_bedroom_main', domain: 'light', name: '次卧主灯', area: '', availability: 'online' },
    { entity_id: 'light.demo_master_cove_strip', domain: 'light', name: '主卧床头灯带', area: '主卧', availability: 'unavailable' },
    { entity_id: 'switch.demo_master_cove_wall', domain: 'switch', name: '主卧灯带墙控开关', area: '主卧', availability: 'online' },
    { entity_id: 'cover.demo_balcony_curtain', domain: 'cover', name: '阳台电动窗帘', area: '阳台', availability: 'online', supported_features: 15 },
    { entity_id: 'climate.demo_living_ac', domain: 'climate', name: '客厅立式空调', area: '客厅', availability: 'online', target_temp_step: 0.5 }
  ];

  const analysis = analyzeHaEntities({ entities: sampleEntities }, { floorplan: floorplanDoc });

  // 1. `master_bath` classified as `bath_master` (主卫), NOT `bedroom_master` (主卧); `second_bedroom` classified as `bedroom_second` (次卧)
  const masterBath = analysis.confidentEntities.find((e) => e.entity_id === 'light.demo_master_bath_main');
  assert.equal(masterBath.roomKey, 'bath_master');
  assert.equal(masterBath.roomLabel, '主卫');

  const secondBed = analysis.confidentEntities.find((e) => e.entity_id === 'light.demo_second_bedroom_main');
  assert.equal(secondBed.roomKey, 'bedroom_second');
  assert.equal(secondBed.roomLabel, '次卧');

  // 2. Zero ambiguous entities -> dynamic sequential Chinese headings must go 一、二、三 without skipping 二!
  assert.equal(analysis.ambiguousEntities.length, 0);
  const headings = analysis.markdownGuide.split('\n').filter((l) => l.startsWith('## '));
  assert.ok(headings[0].startsWith('## 一、'));
  assert.ok(headings[1].startsWith('## 二、'));
  assert.ok(headings[2].startsWith('## 三、'));

  // 3. Auto-generated `bindingsDraft` maps floorplan IDs including physical wall-switch `fallback`!
  assert.ok(analysis.bindingsDraft);
  assert.equal(analysis.bindingsDraft.weather_entity, 'weather.demo_forecast');
  assert.equal(analysis.bindingsDraft.lights.light_master_bath_main.entity, 'light.demo_master_bath_main');
  assert.equal(analysis.bindingsDraft.lights.light_second_bedroom_main.entity, 'light.demo_second_bedroom_main');
  assert.deepEqual(analysis.bindingsDraft.lights.light_master_cove, {
    entity: 'light.demo_master_cove_strip',
    fallback: 'switch.demo_master_cove_wall',
    name: '主卧床头灯带'
  });
  assert.equal(analysis.bindingsDraft.curtains.curtain_balcony.entity, 'cover.demo_balcony_curtain');
  assert.equal(analysis.bindingsDraft.climates.living.entity, 'climate.demo_living_ac');

  // 4. Missing card JS emits explicit warning in packHaDeployBundle when run outside repo root
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha3d-nocard-warn-'));
  const prevCwd = process.cwd();
  try {
    const compiled = compileFloorplan({
      inputPath: path.join(repoRoot, 'skills/ha-3d-floorplan/assets/templates/2br-minimal.json'),
      outDir: path.join(tempDir, 'b'),
      stem: 'nocard',
      writeFiles: true
    });
    // Verify CLI in an empty temp working directory without ha-3d-home-card.js
    const packScript = path.join(repoRoot, 'skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs');
    // Copy pack-ha-deploy.mjs into an isolated dir so ../../../dist does not resolve to repo dist
    const isoScripts = path.join(tempDir, 'iso/skills/ha-3d-floorplan/scripts');
    fs.mkdirSync(isoScripts, { recursive: true });
    fs.copyFileSync(packScript, path.join(isoScripts, 'pack-ha-deploy.mjs'));
    const run = spawnSync(
      process.execPath,
      [path.join(isoScripts, 'pack-ha-deploy.mjs'), '--glb', compiled.report.paths.glb, '--out-dir', path.join(tempDir, 'out')],
      { cwd: tempDir, encoding: 'utf8' }
    );
    assert.equal(run.status, 0);
    assert.match(run.stderr, /未在本地找到前端卡片单文件 ha-3d-home-card\.js/);
  } finally {
    process.chdir(prevCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
