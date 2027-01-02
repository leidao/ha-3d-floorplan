import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import * as CoreBarrel from '../../skills/ha-3d-floorplan/core/index.mjs';
import * as CoreRuntime from '../../skills/ha-3d-floorplan/core/runtime.mjs';

const {
  RUNTIME_LIMITS,
  fnv1aHex,
  normalizeCardinal,
  normalizeFloorFinish,
  normalizeFurniturePreset,
  sanitizeFloorplanText,
  parseForgivingFloorplan,
  formatDoubaoFixPrompt,
  floorplanToCompactText,
  validateRuntimeGuard,
  validateFloorplanCore,
  compileFloorplanToGlbBytes,
  compileRawToGlb,
  patchFloorplanCore,
  renderSvgCore,
  matchEntitiesCore,
  FURNITURE_DEFAULTS
} = CoreBarrel;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const coreDir = path.join(repoRoot, 'skills/ha-3d-floorplan/core');
const skillDir = path.join(repoRoot, 'skills/ha-3d-floorplan');

function inspectGlbBytes(glbBytes) {
  assert.ok(glbBytes instanceof Uint8Array, 'glbBytes must be a pure Uint8Array');
  assert.equal(Buffer.isBuffer(glbBytes), false, 'glbBytes must NOT be a Node Buffer instance');
  assert.ok(glbBytes.byteLength > 28 && glbBytes.byteLength % 4 === 0);

  const dv = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  const totalLen = dv.getUint32(8, true);
  assert.equal(magic, 0x46546c67, 'GLB magic must be 0x46546c67 ("glTF")');
  assert.equal(version, 2);
  assert.equal(totalLen, glbBytes.byteLength);

  const jsonLen = dv.getUint32(12, true);
  const jsonType = dv.getUint32(16, true);
  assert.equal(jsonType, 0x4e4f534a);
  const jsonStr = new TextDecoder('utf-8').decode(glbBytes.subarray(20, 20 + jsonLen));
  const gltf = JSON.parse(jsonStr);

  const binOffset = 20 + jsonLen;
  const binLen = dv.getUint32(binOffset, true);
  const binType = dv.getUint32(binOffset + 4, true);
  assert.equal(binType, 0x004e4942);
  assert.equal(binOffset + 8 + binLen, glbBytes.byteLength);

  return { gltf, magic, totalLen };
}

// 1. 静态零 Node / Buffer / process 依赖扫描与轻量 runtime.mjs 导出边界验证
test('v2 Core #1: skills/ha-3d-floorplan/core/*.mjs contains ZERO node:, Buffer., or process. references and runtime.mjs stays minimal', () => {
  const files = fs.readdirSync(coreDir).filter((f) => f.endsWith('.mjs'));
  assert.ok(files.length >= 10, `Expected >= 10 core modules, found ${files.length}`);

  const forbiddenRe = /node:|Buffer\.|process\.|\beval\s*\(|new\s+Function\s*\(/;
  for (const name of files) {
    const content = fs.readFileSync(path.join(coreDir, name), 'utf8');
    assert.equal(
      forbiddenRe.test(content),
      false,
      `Forbidden Node/eval token detected in core/${name}`
    );
  }

  // runtime.mjs 只导出卡片内联直出最小集合，不导出 SVG / Patch / MatchEntities
  assert.equal(typeof CoreRuntime.compileRawToGlb, 'function');
  assert.equal(typeof CoreRuntime.compileFloorplanToGlbBytes, 'function');
  assert.equal(typeof CoreRuntime.parseForgivingFloorplan, 'function');
  assert.equal(typeof CoreRuntime.formatDoubaoFixPrompt, 'function');
  assert.equal(typeof CoreRuntime.validateRuntimeGuard, 'function');
  assert.equal(typeof CoreRuntime.fnv1aHex, 'function');
  assert.equal('renderSvgCore' in CoreRuntime, false);
  assert.equal('patchFloorplanCore' in CoreRuntime, false);
  assert.equal('matchEntitiesCore' in CoreRuntime, false);
});

// 2. 15 行豆包中文极简语法 + 相对方位算术铁律（东侧 / 北侧(东对齐) / 南侧(居中) / 西侧(南对齐)）
test('v2 Core #2: 15-line compact syntax resolves exact cardinal arithmetic (+X=E,-X=W,-Y=N,+Y=S) and compiles valid 0x46546c67 GLB', () => {
  const compact15 = `
标题: 豆包15行阳光两居 | 朝向: 15
[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
- 窗: 北墙, 居中, 宽2.0
- 门: 东墙, 偏北1.0, 宽0.9
- 家具: 三人沙发(靠西墙, 居中), 电视柜(靠东墙, 居中)

[主卧] 位置: 客厅东侧 | 尺寸: 3.6x3.8 | 地面: 胡桃木地板
- 窗: 南墙, 居中, 宽1.8
- 家具: 双人床(靠东墙, 居中), 通顶衣柜(靠北墙, 靠西)

[主卫] 位置: 主卧北侧(东对齐) | 尺寸: 2.0x1.6 | 地面: 瓷砖
- 门: 南墙, 居中, 宽0.8
- 家具: 马桶(靠北墙, 靠东), 洗手台(靠西墙, 居中), 淋浴(靠北墙, 靠西)

[阳台] 位置: 客厅南侧(居中) | 尺寸: 3.2x1.4 | 地面: 地砖
- 推拉门: 北墙, 居中, 宽2.2
- 落地窗: 南墙, 居中, 宽2.6
- 家具: 洗衣机(靠东墙, 靠北), 烘干机(靠东墙, 靠南)

[玄关] 位置: 客厅西侧(南对齐) | 尺寸: 1.4x1.8 | 地面: 大理石
- 入户门: 西墙, 居中, 宽1.0
- 垭口: 东墙, 宽1.4
- 家具: 鞋柜(靠北墙, 居中)
`;

  const parsed = parseForgivingFloorplan(compact15);
  assert.equal(parsed.ok, true, parsed.fixPrompt);
  assert.equal(parsed.format, 'compact');

  const roomsByName = new Map(parsed.floorplan.rooms.map((r) => [r.name, r]));
  // 客厅: [0, 0, 4.2, 5.0]
  assert.deepEqual(roomsByName.get('客厅').rect, [0, 0, 4.2, 5.0]);
  // 主卧 = 客厅东侧(默认北对齐) => x = 0 + 4.2 = 4.2, y = 0
  assert.deepEqual(roomsByName.get('主卧').rect, [4.2, 0, 3.6, 3.8]);
  // 主卫 = 主卧北侧(东对齐) => y = 0 - 1.6 = -1.6, x = 4.2 + 3.6 - 2.0 = 5.8
  assert.deepEqual(roomsByName.get('主卫').rect, [5.8, -1.6, 2.0, 1.6]);
  // 阳台 = 客厅南侧(居中) => y = 0 + 5.0 = 5.0, x = 0 + (4.2 - 3.2)/2 = 0.5
  assert.deepEqual(roomsByName.get('阳台').rect, [0.5, 5.0, 3.2, 1.4]);
  // 玄关 = 客厅西侧(南对齐) => x = 0 - 1.4 = -1.4, y = 0 + 5.0 - 1.8 = 3.2
  assert.deepEqual(roomsByName.get('玄关').rect, [-1.4, 3.2, 1.4, 1.8]);

  const compiled = CoreRuntime.compileRawToGlb(compact15);
  assert.equal(compiled.ok, true, compiled.fixPrompt);
  assert.equal(compiled.hash.length, 16);
  const { gltf, magic } = inspectGlbBytes(compiled.glbBytes);
  assert.equal(magic, 0x46546c67);
  assert.equal(gltf.scenes[0].extras.ha3dHome.rooms.length, 5);
  assert.equal(gltf.scenes[0].extras.ha3dHome.northDeg, 15);
});

// 3. 单遍字符状态机引号内保护验证（绝不误伤引号内的全角标点与注释符）
test('v2 Core #3: Single-pass char state machine preserves fullwidth punctuation & comment markers inside quoted strings', () => {
  const raw = `{
    “标题”：“温馨小家：阳光版 // 勿删 #1 /* keep */”， // 这里是行尾注释
    "描述": "保留（全角括号），【方括号】；#2 // 内部斜杠", # 井号注释
    /* 多行
       块注释 */
    '房间': [
      { 名称: '客厅', 尺寸: '4.2x5.0', 位置: '0, 0' },
    ]
  }`;

  const cleaned = sanitizeFloorplanText(raw);
  assert.ok(cleaned.includes('"温馨小家：阳光版 // 勿删 #1 /* keep */"'));
  assert.ok(cleaned.includes('"保留（全角括号），【方括号】；#2 // 内部斜杠"'));
  assert.equal(cleaned.includes('这里是行尾注释'), false);
  assert.equal(cleaned.includes('井号注释'), false);
  assert.equal(cleaned.includes('多行'), false);
  // 行数严格 1:1 保持不变，确保报错行号不漂移
  assert.equal(cleaned.split('\n').length, raw.split('\n').length);

  const parsed = parseForgivingFloorplan(raw);
  assert.equal(parsed.ok, true, parsed.fixPrompt);
  assert.equal(parsed.floorplan.meta.title, '温馨小家：阳光版 // 勿删 #1 /* keep */');
});

// 4. 脏豆包回复（前后寒暄 + Markdown 围栏 + 全角标点 + 单引号 + 无引号中文键 + 尾逗号）
test('v2 Core #4: Dirty Doubao chat response with chatter, markdown fence, fullwidth symbols, comments & trailing commas parses cleanly', () => {
  const dirtyDoubao = `
你好呀！根据你的户型面积，我帮你写好了完整的配置代码，直接复制进工作台就能看到 3D 效果啦：

\`\`\`json
{
  // 户型基础信息
  标题：“现代奶油风两室”，
  房间：【
    {
      名称：‘客厅’，
      位置：【0，0】，
      尺寸：“4.2m x 4.8m”，
      地面：“木地板”， # 浅橡木色
    }，
    {
      名称：“次卧”，
      位置：“客厅东侧”，
      尺寸：“320厘米 x 360厘米”，
      地面：“木地板”，
    }，
  】，
  门窗：【
    { 类型：“落地窗”，房间：“客厅”，墙面：“南墙”，宽度：240cm，}，
    { 类型：“门”，连接：【“客厅”，“次卧”】，宽度：0.9m，}，
  】，
  家具：【
    { 预设：“三人沙发”，房间：“客厅”，靠墙：“西墙”，}，
    { 预设：“柜机空调”，房间：“客厅”，靠墙：“北墙”，对齐：“靠西”，}，
    { 预设：“单人床”，房间：“次卧”，靠墙：“东墙”，}，
  】，
}
\`\`\`

希望你喜欢这套布局！如果觉得次卧太小，我们可以再微调尺寸哦~
`;

  const res = compileRawToGlb(dirtyDoubao);
  assert.equal(res.ok, true, res.fixPrompt);
  assert.equal(res.normalized.rooms.length, 2);
  const bedRoom = res.normalized.rooms.find((r) => r.name === '次卧');
  assert.equal(bedRoom.area, Number((3.2 * 3.6).toFixed(3)));
  inspectGlbBytes(res.glbBytes);
});

// 5. 未标单位自动毫米 (÷1000) 与厘米 (÷100) 缩放纠偏及 warnings 记录
test('v2 Core #5: Unlabeled millimeter (>1000) and centimeter (>30) room dimensions auto-normalize to meters with warnings', () => {
  const unlabeledCm = `
[客厅] 位置: 0, 0 | 尺寸: 420x500 | 地面: 木地板
- 窗: 南墙, 居中, 宽240
`;
  const cmRes = parseForgivingFloorplan(unlabeledCm);
  assert.equal(cmRes.ok, true, cmRes.fixPrompt);
  assert.deepEqual(cmRes.floorplan.rooms[0].rect, [0, 0, 4.2, 5]);
  assert.equal(cmRes.floorplan.openings[0].width, 2.4);
  assert.ok(cmRes.warnings.some((w) => w.includes('厘米') || w.includes('cm')));

  const unlabeledMm = `
[客厅] 位置: 0, 0 | 尺寸: 4200x5000 | 地面: 木地板
- 窗: 南墙, 居中, 宽2400
`;
  const mmRes = parseForgivingFloorplan(unlabeledMm);
  assert.equal(mmRes.ok, true, mmRes.fixPrompt);
  assert.deepEqual(mmRes.floorplan.rooms[0].rect, [0, 0, 4.2, 5]);
  assert.equal(mmRes.floorplan.openings[0].width, 2.4);
  assert.ok(mmRes.warnings.some((w) => w.includes('毫米') || w.includes('mm')));
});

// 6. 2 层扁平 YAML（含中英文别名与 on/off/yes/no/N/S/E/W 防误转布尔）
test('v2 Core #6: 2-layer flat YAML supports Chinese aliases and keeps on/off/yes/no/N/S/E/W strictly as strings', () => {
  const yamlInput = `
标题: YAML双语测试户型
north_deg: 0
rooms:
  - id: on
    名称: 客厅
    位置: [0, 0]
    尺寸: 4.4x4.8
    地面: 木地板
  - id: off
    名称: 书房
    位置: 客厅东侧
    尺寸: 3.0x3.4
    地面: 胡桃木
openings:
  - type: 窗
    room: on
    wall: N
    width: 1.8
  - type: 门
    between: [on, off]
    width: 0.9
furniture:
  - preset: 书桌
    room: off
    against: E
  - preset: 书柜
    room: off
    against: N
  - preset: 挂机空调
    room: off
    against: S
`;

  const parsed = parseForgivingFloorplan(yamlInput);
  assert.equal(parsed.ok, true, parsed.fixPrompt);
  assert.equal(parsed.format, 'yaml');
  assert.equal(parsed.floorplan.rooms[0].id, 'on');
  assert.equal(parsed.floorplan.rooms[1].id, 'off');
  assert.equal(typeof parsed.floorplan.rooms[0].id, 'string');
  assert.equal(parsed.floorplan.openings[0].wall, 'N');

  const compiled = compileRawToGlb(yamlInput);
  assert.equal(compiled.ok, true, compiled.fixPrompt);
  inspectGlbBytes(compiled.glbBytes);
});

// 7. 硬错误 1：房间大面积重叠 -> ok: false + <= 3 行带精确行号和目标坐标的中文 fixPrompt
test('v2 Core #7: Hard error - overlapping rooms returns ok:false and <= 3 line Chinese fixPrompt with line number & target coords', () => {
  const overlapText = `[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0
[主卧] 位置: 2.0, 0 | 尺寸: 3.6x5.0`;

  const res = compileRawToGlb(overlapText);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.code === 'E_ROOM_OVERLAP'));
  const lines = res.fixPrompt.trim().split('\n');
  assert.ok(lines.length >= 1 && lines.length <= 3, `Expected <= 3 lines, got ${lines.length}:\n${res.fixPrompt}`);
  assert.match(res.fixPrompt, /第\s*2\s*行/);
  assert.match(res.fixPrompt, /4\.2,\s*0/);
});

// 8. 硬错误 2：超宽窗户 -> ok: false + <= 3 行带精确行号与推荐宽度的中文 fixPrompt
test('v2 Core #8: Hard error - oversized window returns ok:false and <= 3 line Chinese fixPrompt with line number', () => {
  const oversizedWin = `[客厅] 位置: 0, 0 | 尺寸: 3.6x4.5
- 窗: 南墙, 居中, 宽5.8`;

  const res = compileRawToGlb(oversizedWin);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.code === 'E_OPENING_OUT_OF_EDGE'));
  const lines = res.fixPrompt.trim().split('\n');
  assert.ok(lines.length >= 1 && lines.length <= 3, `Expected <= 3 lines, got:\n${res.fixPrompt}`);
  assert.match(res.fixPrompt, /第\s*2\s*行/);
  assert.match(res.fixPrompt, /宽3\.4/);
});

// 9. 硬错误 3：相对方位循环引用与未定义参考房间 -> ok: false + 精确行号 + <= 3 行 fixPrompt
test('v2 Core #9: Hard error - circular relative room dependency & undefined reference room report exact line numbers', () => {
  const cyclicText = `[客厅] 位置: 主卧西侧 | 尺寸: 4.2x5.0
[主卧] 位置: 客厅东侧 | 尺寸: 3.6x4.0`;

  const cycRes = parseForgivingFloorplan(cyclicText);
  assert.equal(cycRes.ok, false);
  assert.ok(cycRes.errors.some((e) => e.code === 'E_CIRCULAR_ROOM_REF'));
  assert.ok(cycRes.fixPrompt.trim().split('\n').length <= 3);
  assert.match(cycRes.fixPrompt, /0,\s*0/);

  const missingRefText = `[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0
[次卧] 位置: 棋牌室东侧 | 尺寸: 3.2x3.4`;
  const missRes = parseForgivingFloorplan(missingRefText);
  assert.equal(missRes.ok, false);
  assert.ok(missRes.errors.some((e) => e.code === 'E_UNKNOWN_REF_ROOM' && e.line === 2));
  assert.match(missRes.fixPrompt, /第\s*2\s*行/);
  assert.ok(missRes.fixPrompt.trim().split('\n').length <= 3);
});

// 10. 硬错误 4：纯散文无结构输入绝不乱猜 -> ok: false + <= 3 行带标准示例的中文 fixPrompt
test('v2 Core #10: Hard error - pure conversational prose never hallucinates rooms and returns <= 3 line template fixPrompt', () => {
  const prose = '我家是建筑面积98平的三室两厅一卫，客厅朝南带大阳台，主卧也在南边，帮我直接画一个好看的三维户型图吧！';
  const res = compileRawToGlb(prose);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.code === 'E_PROSE_ONLY'));
  const lines = res.fixPrompt.trim().split('\n');
  assert.ok(lines.length <= 3, `Expected <= 3 lines, got:\n${res.fixPrompt}`);
  assert.match(res.fixPrompt, /\[客厅\]/);
  assert.match(res.fixPrompt, /0,\s*0/);
});

// 11. 安全护栏：超大输入 (> 512KB)、__proto__ 原型污染、> 64 层深嵌套、NaN/Infinity、超房间数与错误上限早停
test('v2 Core #11: Runtime guard blocks >512KB payloads, __proto__ injection, >64 nesting depth, NaN & caps max errors', () => {
  // > 512KB 输入拦截
  const hugeStr = '[客厅] 位置: 0, 0 | 尺寸: 4x4\n' + '# 填充注释 '.repeat(60000);
  assert.ok(new TextEncoder().encode(hugeStr).byteLength > RUNTIME_LIMITS.MAX_INPUT_BYTES);
  const hugeRes = compileRawToGlb(hugeStr);
  assert.equal(hugeRes.ok, false);
  assert.equal(hugeRes.errors[0].code, 'E_INPUT_TOO_LARGE');

  // __proto__ 注入拦截（文本与对象双路径）
  const protoJson = '{"__proto__": {"polluted": true}, "rooms": [{"id":"r1","name":"客厅","type":"living","rect":[0,0,4,4]}]}';
  const protoRes = parseForgivingFloorplan(protoJson);
  assert.equal(protoRes.ok, false);
  assert.equal(({}).polluted, undefined);
  assert.ok(protoRes.errors.some((e) => e.code === 'E_FORBIDDEN_KEY'));

  const evilObj = JSON.parse(protoJson);
  const objGuard = validateRuntimeGuard(evilObj);
  assert.equal(objGuard.ok, false);
  assert.ok(objGuard.errors.some((e) => e.code === 'E_FORBIDDEN_KEY'));

  // > 64 层深嵌套防栈溢出
  const deepStr = '{' + '"a":{'.repeat(80) + '}'.repeat(80) + '}';
  const deepRes = parseForgivingFloorplan(deepStr);
  assert.equal(deepRes.ok, false);
  assert.equal(deepRes.errors[0].code, 'E_JSON_TOO_DEEP');

  // NaN / Infinity 与错误上限早停
  const badNums = {
    rooms: Array.from({ length: 30 }, (_, i) => ({
      id: `r_${i}`,
      name: '房间',
      type: 'living',
      rect: [i * 5, 0, Number.NaN, Number.POSITIVE_INFINITY]
    }))
  };
  const nanGuard = validateRuntimeGuard(badNums);
  assert.equal(nanGuard.ok, false);
  assert.equal(nanGuard.errors.length, RUNTIME_LIMITS.MAX_ERRORS);
});

// 12. validateFloorplanCore(autoFix: true) 自动吸附 <= 0.05m 微缝与 <= 0.05m 微重叠
test('v2 Core #12: validateFloorplanCore(autoFix:true) snaps both <=0.05m micro-gaps and <=0.05m micro-overlaps flush', () => {
  const microFlawed = {
    rooms: [
      { id: 'living', name: '客厅', type: 'living', rect: [0, 0, 4.2, 5.0] },
      // 0.04m 微缝 (4.24 vs 4.20)
      { id: 'master', name: '主卧', type: 'bedroom', rect: [4.24, 0, 3.6, 4.0] },
      // 0.03m 微重叠 (-0.03: y = 4.97 vs 5.00)
      { id: 'balcony', name: '阳台', type: 'balcony', rect: [0, 4.97, 4.2, 1.4] }
    ],
    openings: [
      { type: 'door', between: ['living', 'master'], width: 0.9 },
      { type: 'sliding', between: ['living', 'balcony'], width: 2.4 }
    ]
  };

  const val = validateFloorplanCore(microFlawed, { autoFix: true });
  assert.equal(val.ok, true, JSON.stringify(val.errors));
  assert.equal(val.warnings.length, 0, JSON.stringify(val.warnings));
  assert.ok(val.fixes.filter((f) => f.code === 'FIX_ROOM_MICRO_GAP').length >= 2);
});

// 13. alias-map 常见中文家具/材质/方位全映射与落地窗自动提升
test('v2 Core #13: alias-map maps all required Chinese furniture, floor finishes, cardinals & promotes 落地窗 in furniture line', () => {
  const requiredCnFurniture = [
    ['三人沙发', 'sofa_3seat'],
    ['双人床', 'bed_double'],
    ['单人床', 'bed_single'],
    ['衣柜', 'wardrobe'],
    ['电视柜', 'tv_cabinet'],
    ['餐桌', 'dining_table_4'],
    ['书桌', 'desk'],
    ['马桶', 'toilet'],
    ['淋浴', 'shower_glass'],
    ['洗手台', 'vanity'],
    ['橱柜', 'kitchen_counter'],
    ['冰箱', 'fridge'],
    ['洗衣机', 'washer'],
    ['烘干机', 'washer_dryer_tower'],
    ['挂机空调', 'ac_wall_unit'],
    ['柜机空调', 'ac_floor_unit']
  ];

  for (const [cn, expectedId] of requiredCnFurniture) {
    const mapped = normalizeFurniturePreset(cn);
    assert.equal(mapped, expectedId, `Expected "${cn}" -> "${expectedId}", got "${mapped}"`);
    assert.ok(Object.hasOwn(FURNITURE_DEFAULTS, mapped));
  }

  assert.equal(normalizeCardinal('东墙'), 'E');
  assert.equal(normalizeCardinal('南侧'), 'S');
  assert.equal(normalizeCardinal('靠西墙'), 'W');
  assert.equal(normalizeCardinal('北'), 'N');
  assert.equal(normalizeFloorFinish('木地板'), 'wood');
  assert.equal(normalizeFloorFinish('瓷砖'), 'tile');
  assert.equal(normalizeFloorFinish('地砖'), 'tile');
  assert.equal(normalizeFloorFinish('大理石'), 'stone');

  // 豆包误将“落地窗”写进 `- 家具:` 时自动提升为外墙 french_window 开口
  const frenchInFurn = `
[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
- 家具: 三人沙发(靠西墙, 居中), 落地窗(靠南墙, 居中, 宽2.6)
`;
  const res = compileRawToGlb(frenchInFurn);
  assert.equal(res.ok, true, res.fixPrompt);
  assert.ok(res.normalized.openings.some((o) => o.type === 'french_window' && Math.abs(o.width - 2.6) < 0.06));
});

// 14. floorplanToCompactText 双向往返一致性（JSON -> 极简文本 -> JSON -> GLB 几何一致）
test('v2 Core #14: floorplanToCompactText round-trips standard floorplan JSON to 15-35 compact Chinese lines losslessly', () => {
  const sourceText = `
标题: 双向同步测试户型 | 朝向: 20
[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
- 窗: 南墙, 居中, 宽2.4
- 门: 东墙, 偏北1.0, 宽0.9
- 家具: 三人沙发(靠西墙, 居中), 电视柜(靠东墙, 居中), 茶几(坐标2.1, 2.5)
- 灯: 主灯, 灯带

[主卧] 位置: 客厅东侧 | 尺寸: 3.6x5.0 | 地面: 木地板
- 窗: 南墙, 居中, 宽1.8
- 家具: 双人床(靠东墙, 居中), 通顶衣柜(靠北墙, 靠西)
`;

  const firstCompile = compileRawToGlb(sourceText);
  assert.equal(firstCompile.ok, true, firstCompile.fixPrompt);

  const compactOut = floorplanToCompactText(firstCompile.floorplan);
  const lineCount = compactOut.trim().split('\n').length;
  assert.ok(lineCount >= 8 && lineCount <= 35, `Expected compact text <= 35 lines, got ${lineCount}:\n${compactOut}`);
  assert.ok(compactOut.includes('[客厅]'));
  assert.ok(compactOut.includes('偏北1'));

  const secondCompile = compileRawToGlb(compactOut);
  assert.equal(secondCompile.ok, true, secondCompile.fixPrompt);
  assert.equal(secondCompile.normalized.rooms.length, firstCompile.normalized.rooms.length);
  assert.equal(secondCompile.stats.triangles, firstCompile.stats.triangles);
  assert.equal(secondCompile.hash, firstCompile.hash, 'Round-tripped GLB binary hash must be deterministic and identical');
});

// 15. patchFloorplanCore 房间拖拽移动 dx/dy、改宽高 w/d、单房家具替换、单件家具增删移转 90°、门窗移位与删房级联清理
test('v2 Core #15: patchFloorplanCore supports 2D studio room drag/resize, furniture add/move/rotate-90/delete, opening offset & room cascade delete', () => {
  const baseParsed = parseForgivingFloorplan(`
[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
- 窗: 南墙, 居中, 宽2.0
- 门: 东墙, 居中, 宽0.9
- 家具: 三人沙发(靠西墙, 居中)

[次卧] 位置: 客厅东侧 | 尺寸: 3.2x3.6 | 地面: 木地板
- 窗: 东墙, 居中, 宽1.5
- 家具: 单人床(靠东墙, 居中)
`);
  assert.equal(baseParsed.ok, true);
  // 先跑一次 autoFix 补齐稳定元素 ID
  const baseDoc = validateFloorplanCore(baseParsed.floorplan, { autoFix: true }).fixedDoc;
  const sofaId = baseDoc.furniture.find((f) => f.room === 'living').id;
  const winId = baseDoc.openings.find((o) => o.type === 'window' && o.room === 'living').id;

  // 1) 房间改宽高 w/d + 平移 dx/dy
  const p1 = patchFloorplanCore(baseDoc, {
    op: 'resize_room',
    id: 'second_bed',
    w: 3.5,
    d: 4.0
  });
  assert.equal(p1.ok, true);
  assert.deepEqual(p1.floorplan.rooms.find((r) => r.id === 'second_bed').rect, [4.2, 0, 3.5, 4.0]);

  const p2 = patchFloorplanCore(p1.floorplan, {
    op: 'move_room',
    id: 'second_bed',
    dx: 0,
    dy: 0.5
  });
  assert.equal(p2.ok, true);
  assert.deepEqual(p2.floorplan.rooms.find((r) => r.id === 'second_bed').rect, [4.2, 0.5, 3.5, 4.0]);

  // 2) 新增单件家具 -> 移动 (x, y) -> 90° 旋转 -> 删除
  const p3 = patchFloorplanCore(p2.floorplan, {
    op: 'add_furniture',
    item: { id: 'coffee_1', preset: 'coffee_table', room: 'living', x: 2.0, y: 2.5 }
  });
  assert.equal(p3.ok, true);
  assert.ok(p3.floorplan.furniture.some((f) => f.id === 'coffee_1'));

  const p4 = patchFloorplanCore(p3.floorplan, {
    op: 'move_furniture',
    id: 'coffee_1',
    x: 2.2,
    y: 2.6
  });
  assert.equal(p4.ok, true);
  assert.equal(p4.floorplan.furniture.find((f) => f.id === 'coffee_1').x, 2.2);

  // 对靠西墙 (-90°) 的沙发执行 +90° 旋转 -> 0°
  const p5 = patchFloorplanCore(p4.floorplan, {
    op: 'rotate_furniture',
    id: sofaId
  });
  assert.equal(p5.ok, true);
  assert.equal(p5.floorplan.furniture.find((f) => f.id === sofaId).rot_deg, 0);

  // 3) 移动窗户 offset
  const p6 = patchFloorplanCore(p5.floorplan, {
    op: 'move_opening',
    id: winId,
    offset: 0.8
  });
  assert.equal(p6.ok, true);
  assert.equal(p6.floorplan.openings.find((o) => o.id === winId).offset, 0.8);

  // 4) 更新单房家具 room_furniture（不影响次卧）
  const p7 = patchFloorplanCore(p6.floorplan, {
    room_furniture: {
      living: [{ preset: 'sofa_l_shape', against: 'W' }]
    }
  });
  assert.equal(p7.ok, true);
  assert.equal(p7.floorplan.furniture.filter((f) => f.room === 'living').length, 1);
  assert.equal(p7.floorplan.furniture.filter((f) => f.room === 'second_bed').length, 1);

  // 5) 删房级联清理孤儿门窗与家具
  const p8 = patchFloorplanCore(p7.floorplan, {
    remove_rooms: ['second_bed']
  });
  assert.equal(p8.ok, true);
  assert.equal(p8.floorplan.rooms.length, 1);
  assert.equal(p8.floorplan.furniture.some((f) => f.room === 'second_bed'), false);
  assert.equal(
    p8.floorplan.openings.some((o) => o.room === 'second_bed' || (Array.isArray(o.between) && o.between.includes('second_bed'))),
    false
  );
});

// 16. renderSvgCore 注入 data-room-id / data-opening-id / data-furniture-id 拖拽拾取锚点与 XSS 防护
test('v2 Core #16: renderSvgCore injects data-room-id, data-opening-id, data-furniture-id & coordinate grid metadata safely', () => {
  const compiled = compileRawToGlb(`
标题: 蓝图锚点校验 <script>alert(1)</script>
[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
- 窗: 南墙, 居中, 宽2.4
- 入户门: 北墙, 靠西, 宽1.0
- 家具: 三人沙发(靠西墙, 居中)
`);
  assert.equal(compiled.ok, true);

  const svg = renderSvgCore(compiled.normalized);
  assert.ok(svg.includes('data-room-id="living"'));
  assert.ok(svg.includes('data-opening-id="'));
  assert.ok(svg.includes('data-furniture-id="'));
  assert.ok(svg.includes('data-px-per-m="64"'));
  assert.equal(svg.includes('<script>'), false);
  assert.ok(svg.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

// 17. matchEntitiesCore 兼容脱敏轻 JSON 与原始 HA /api/states 数组，支持中英/拼音绑定并生成内联 floorplan_text YAML
test('v2 Core #17: matchEntitiesCore matches desensitized Jinja2 JSON & raw /api/states with Chinese/English/Pinyin and emits inline floorplan_text YAML', () => {
  const compactPlan = `
标题: 智能实体自动绑定家
[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
- 窗: 南墙, 居中, 宽2.4
- 家具: 三人沙发(靠西墙, 居中), 柜机空调(靠北墙, 靠西)

[主卧] 位置: 客厅东侧 | 尺寸: 3.6x4.0 | 地面: 木地板
- 窗: 南墙, 居中, 宽1.8
- 家具: 双人床(靠东墙, 居中), 挂机空调(靠北墙, 居中)

[主卫] 位置: 主卧北侧(东对齐) | 尺寸: 2.0x1.6 | 地面: 瓷砖
- 门: 南墙, 居中, 宽0.8
- 家具: 马桶(靠北墙, 靠东)
`;

  // 混合 Jinja2 轻 JSON 字段与原始 /api/states (attributes.friendly_name) 格式，以及拼音 zhuwo / zhuwei
  const mixedHaStates = [
    {
      entity_id: 'light.living_main_ceiling',
      state: 'unavailable',
      attributes: { friendly_name: '客厅吸顶主灯', supported_color_modes: ['color_temp'] }
    },
    {
      entity_id: 'switch.living_main_wall',
      state: 'on',
      attributes: { friendly_name: '客厅主灯墙壁开关' }
    },
    {
      entity_id: 'climate.living_ac',
      domain: 'climate',
      name: 'keting 柜机空调',
      availability: 'online',
      hvac_modes: ['off', 'cool', 'heat']
    },
    {
      entity_id: 'cover.living_curtain',
      state: 'open',
      attributes: { friendly_name: '客厅电动窗帘', supported_features: 15 }
    },
    {
      entity_id: 'light.master_zhuwo_main',
      domain: 'light',
      name: 'zhuwo 主灯',
      availability: 'online'
    },
    {
      entity_id: 'light.bath_zhuwei_mirror',
      domain: 'light',
      name: 'zhuwei 镜前主灯',
      availability: 'online'
    },
    {
      entity_id: 'sensor.home_indoor_temp',
      state: '24.5',
      attributes: { friendly_name: '室内温度', device_class: 'temperature' }
    },
    {
      entity_id: 'weather.city_home',
      state: 'sunny',
      attributes: { friendly_name: '城市天气' }
    },
    {
      entity_id: 'switch.demo_unknown_s5db_on_p_2_1',
      state: 'off',
      attributes: { friendly_name: '按键 1' }
    },
    {
      entity_id: 'button.demo_noise_reset',
      state: 'unknown',
      attributes: { friendly_name: '滤芯复位' }
    }
  ];

  const matched = matchEntitiesCore(mixedHaStates, compactPlan);
  // 客厅智能灯 + 物理墙控自动配对 fallback
  assert.deepEqual(matched.bindings.lights.living_main, {
    entity: 'light.living_main_ceiling',
    fallback: 'switch.living_main_wall',
    name: '客厅主灯'
  });
  // 拼音 zhuwo 绑进主卧，zhuwei 绑进主卫绝不串入主卧！
  assert.equal(matched.bindings.lights.master_main.entity, 'light.master_zhuwo_main');
  assert.equal(matched.bindings.lights.master_bath_main.entity, 'light.bath_zhuwei_mirror');
  assert.equal(matched.bindings.climates.living.entity, 'climate.living_ac');
  assert.equal(matched.bindings.curtains.living_curtain.entity, 'cover.living_curtain');
  assert.equal(matched.bindings.sensors.temperature, 'sensor.home_indoor_temp');
  assert.equal(matched.bindings.weather_entity, 'weather.city_home');

  // 未匹配混乱开关进入 unmatched，噪音 button 被剔除
  assert.ok(matched.unmatched.some((u) => u.entity_id === 'switch.demo_unknown_s5db_on_p_2_1'));
  assert.equal(matched.unmatched.some((u) => u.entity_id === 'button.demo_noise_reset'), false);

  // 默认生成内联 floorplan_text 模式 YAML，同时提供 model_url 模式 YAML
  assert.ok(matched.yamlSnippet.includes('type: "custom:ha-3d-home-card"'));
  assert.ok(matched.yamlSnippet.includes('floorplan_text: |'));
  assert.ok(matched.yamlSnippet.includes('[客厅]'));
  assert.ok(matched.yamlModelUrlSnippet.includes('model_url:'));
});

// 18. compileFloorplanToGlbBytes 确定性哈希与跨调用字节一致性
test('v2 Core #18: compileFloorplanToGlbBytes produces byte-identical Uint8Array and deterministic fnv1aHex hash', () => {
  const val = validateFloorplanCore(
    {
      rooms: [{ id: 'living', name: '客厅', type: 'living', rect: [0, 0, 4.5, 5.2] }],
      openings: [{ type: 'window', room: 'living', wall: 'S', width: 2.2 }],
      furniture: [{ preset: 'sofa_3seat', room: 'living', against: 'W' }]
    },
    { autoFix: true }
  );
  assert.equal(val.ok, true);

  const a = compileFloorplanToGlbBytes(val.normalized);
  const b = compileFloorplanToGlbBytes(val.normalized);
  assert.equal(a.hash, b.hash);
  assert.equal(a.hash, fnv1aHex(a.glbBytes));
  assert.deepEqual(a.glbBytes, b.glbBytes);
});

// 19. 独立拷到 /tmp/skill-v2-smoke 脱离 node_modules 跑通全链 CLI（含直接编译 15 行豆包文本 + 增量 Patch + 实体分析 + 部署打包 + 隐私检查）
test('v2 Core #19: Isolated /tmp/skill-v2-smoke runs full v2 CLI chain with ZERO node_modules', () => {
  const smokeRoot = '/tmp/skill-v2-smoke';
  fs.rmSync(smokeRoot, { recursive: true, force: true });
  const isolatedSkill = path.join(smokeRoot, 'ha-3d-floorplan');

  try {
    fs.cpSync(skillDir, isolatedSkill, { recursive: true });
    assert.equal(fs.existsSync(path.join(smokeRoot, 'node_modules')), false);
    assert.equal(fs.existsSync(path.join(isolatedSkill, 'node_modules')), false);

    const workDir = path.join(smokeRoot, 'work');
    fs.mkdirSync(workDir, { recursive: true });

    // 1) 写入豆包带寒暄的 15 行极简户型 .txt，直接用 compile.mjs 编译出 .glb 与 .preview.svg
    const doubaoTxtPath = path.join(workDir, 'doubao-home.txt');
    fs.writeFileSync(
      doubaoTxtPath,
      `好的，为您生成两室一厅极简配置：
\`\`\`text
[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
- 窗: 南墙, 居中, 宽2.4
- 门: 东墙, 偏北1.0, 宽0.9
- 家具: 三人沙发(靠西墙, 居中), 电视柜(靠东墙, 居中)

[主卧] 位置: 客厅东侧 | 尺寸: 3.6x4.2 | 地面: 木地板
- 窗: 南墙, 居中, 宽1.8
- 家具: 双人床(靠东墙, 居中), 通顶衣柜(靠北墙, 靠西)
\`\`\`
祝您装修愉快！
`,
      'utf8'
    );

    const outDir = path.join(workDir, 'out');
    execFileSync(
      process.execPath,
      [
        path.join(isolatedSkill, 'scripts/compile.mjs'),
        doubaoTxtPath,
        '--out-dir',
        outDir,
        '--stem',
        'smoke-v2',
        '--write-fixed',
        path.join(workDir, 'normalized-plan.json')
      ],
      { cwd: isolatedSkill, encoding: 'utf8' }
    );

    const report = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
    assert.equal(report.ok, true);
    const glbPath = path.join(outDir, report.artifacts.glb);
    assert.equal(fs.existsSync(glbPath), true);
    const svgText = fs.readFileSync(path.join(outDir, 'smoke-v2.preview.svg'), 'utf8');
    assert.ok(svgText.includes('data-room-id="living"'));
    assert.ok(svgText.includes('data-opening-id="'));
    assert.ok(svgText.includes('data-furniture-id="'));

    // 2) 对生成的 normalized-plan.json 跑 patch-floorplan.mjs 增量改家具并重编译
    execFileSync(
      process.execPath,
      [
        path.join(isolatedSkill, 'scripts/patch-floorplan.mjs'),
        path.join(workDir, 'normalized-plan.json'),
        '--patch-json',
        '{"furniture":[{"preset":"coffee_table","room":"living"}]}',
        '--compile',
        '--auto-fix',
        '--out-dir',
        outDir,
        '--stem',
        'smoke-v2'
      ],
      { cwd: isolatedSkill, encoding: 'utf8' }
    );

    // 3) 跑 analyze-entities.mjs --floorplan doubao-home.txt --out-bindings --out-yaml
    const entitiesPath = path.join(workDir, 'entities.json');
    fs.writeFileSync(
      entitiesPath,
      JSON.stringify([
        { entity_id: 'light.living_main', name: '客厅主灯', area: '客厅', availability: 'online' },
        { entity_id: 'climate.master_ac', name: '主卧空调', area: '主卧', availability: 'online' }
      ]),
      'utf8'
    );
    const bindingsPath = path.join(workDir, 'bindings.json');
    const yamlPath = path.join(workDir, 'inline-card.yaml');
    execFileSync(
      process.execPath,
      [
        path.join(isolatedSkill, 'scripts/analyze-entities.mjs'),
        entitiesPath,
        '--floorplan',
        doubaoTxtPath,
        '--out-bindings',
        bindingsPath,
        '--out-yaml',
        yamlPath
      ],
      { cwd: isolatedSkill, encoding: 'utf8' }
    );
    assert.ok(fs.readFileSync(yamlPath, 'utf8').includes('floorplan_text: |'));

    // 4) 跑 pack-ha-deploy.mjs 与 privacy-check.mjs
    const patchedReport = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
    const deployDir = path.join(workDir, 'ha-deploy');
    execFileSync(
      process.execPath,
      [
        path.join(isolatedSkill, 'scripts/pack-ha-deploy.mjs'),
        '--glb',
        path.join(outDir, patchedReport.artifacts.glb),
        '--bindings',
        bindingsPath,
        '--out-dir',
        deployDir
      ],
      { cwd: isolatedSkill, encoding: 'utf8' }
    );

    const privOut = execFileSync(
      process.execPath,
      [path.join(isolatedSkill, 'scripts/privacy-check.mjs'), '--no-git-check', isolatedSkill, workDir],
      { cwd: isolatedSkill, encoding: 'utf8' }
    );
    assert.match(privOut, /通过/);
  } finally {
    fs.rmSync(smokeRoot, { recursive: true, force: true });
  }
});
