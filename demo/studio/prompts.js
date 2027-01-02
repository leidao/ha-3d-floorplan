/**
 * 豆包 / DeepSeek 免费网页版与手机版专用两步建房提示词、3 套开箱示例、4 项中文纠错话术、
 * 12 款高频家具快捷栏与 Home Assistant 6 行脱敏实体导出模板。
 * 100% 离线纯前端常量，零网络请求，零隐私采集。
 */

export const STEP1_DOUBAO_PROMPT = `我发给你一张我家户型图（或手绘草图）。先不要写任何代码！
请按「上北下南、左西右东」帮我列出一张中文核对表：
1. 每个房间叫什么名字、大概宽几米 × 深几米（南北为深，东西为宽）；
2. 以客厅左上角（西北角）为原点 (0, 0)，向东 X 增加、向南 Y 增加，推算其余每个房间左上角的 (X, Y) 坐标（相邻房间必须共用同一条边线，不能重叠或留缝）；
3. 入户大门、室内房门、窗户分别在哪面墙（北 N / 南 S / 西 W / 东 E），以及主要家具靠哪面墙。
如果图上没有标尺数字，请先只问我 1 个最容易量出的尺寸（例如“你家客厅大概几米宽？”），等我回复确认后再进入第 2 步。`;

export function buildStep2DoubaoPrompt(sampleCompactText = '') {
  const sampleBlock =
    sampleCompactText && sampleCompactText.trim()
      ? sampleCompactText.trim()
      : `标题: 阳光两室两厅
[客厅] 位置: 0, 0 | 尺寸: 4.0x4.6 | 地面: 木地板
- 推拉门: 南墙(通南阳台), 居中, 宽2.6
- 家具: 三人沙发(靠西墙, 居中), 茶几(居中), 电视柜(靠东墙, 居中)
- 灯: 主灯

[餐厅] 位置: 0, -2.4 | 尺寸: 4.0x2.4 | 地面: 木地板
- 入户门: 北墙, 居中, 宽1.0
- 垭口: 南墙(通客厅), 居中, 宽3.6
- 家具: 餐桌(居中)
- 灯: 主灯

[厨房] 位置: 4.0, -2.4 | 尺寸: 2.4x2.4 | 地面: 瓷砖
- 推拉门: 西墙(通餐厅), 居中, 宽1.4
- 窗: 北墙, 居中, 宽1.2
- 家具: 橱柜(靠北墙, 宽2.0)

[主卧] 位置: 4.0, 0 | 尺寸: 3.5x3.8 | 地面: 木地板
- 门: 西墙(通客厅), 居中, 宽0.9
- 窗: 南墙, 居中, 宽1.8
- 家具: 双人床(靠北墙, 居中), 通顶衣柜(靠东墙, 居中)
- 灯: 主灯

[次卧] 位置: -3.1, 0 | 尺寸: 3.1x3.3 | 地面: 木地板
- 门: 东墙(通客厅), 居中, 宽0.9
- 窗: 西墙, 居中, 宽1.5
- 家具: 双人床(靠北墙, 居中)

[卫生间] 位置: -3.1, -2.4 | 尺寸: 2.0x2.4 | 地面: 瓷砖
- 门: 东墙(通过道), 居中, 宽0.8
- 家具: 浴室柜(靠北墙, 居中), 马桶(靠西墙, 居中)

[过道] 位置: -1.1, -2.4 | 尺寸: 1.1x2.4 | 地面: 木地板
- 垭口: 东墙(通餐厅), 居中, 宽1.1

[南阳台] 位置: 0, 4.6 | 尺寸: 4.0x1.4 | 地面: 瓷砖
- 落地窗: 南墙, 居中, 宽3.2
- 家具: 洗衣机(靠东墙, 居中)`;

  return `尺寸核对无误！现在请严格按下面 15~30 行极简文本格式，直接输出我家完整户型（不要改格式关键字，单位统一用米，+X 向东、+Y 向南，相邻房间坐标必须严丝合缝共用边线）：

\`\`\`text
${sampleBlock}
\`\`\`

可用家具中文名或代号：三人沙发(sofa_3seat)、茶几(coffee_table)、电视柜(tv_cabinet)、餐桌(dining_table_4)、双人床(bed_double)、单人床(bed_single)、通顶衣柜(wardrobe_full)、书桌(desk)、鞋柜(shoe_cabinet)、橱柜(kitchen_counter)、冰箱(fridge)、浴室柜(vanity)、马桶(toilet)、洗衣机(washer)。请只输出这一个代码块，方便我一键粘贴生成 3D！`;
}

/**
 * 3 套零门槛开箱即用标准户型（一居 / 两居 / 三居）。
 * 既可直接作为结构化 floorplan 编译，也会通过 floorplanToCompactText 动态渲染为极简文本。
 */
export const STARTER_PRESETS = Object.freeze({
  '1br': {
    key: '1br',
    label: '一居室示例 (46㎡)',
    badge: '单身阳光公寓',
    floorplan: {
      meta: { title: '阳光一居公寓 · 46㎡' },
      units: 'm',
      north_deg: 0,
      rooms: [
        { id: 'living', name: '客餐厅', type: 'living', rect: [0, 2.2, 4.0, 4.6] },
        { id: 'kitchen', name: '厨房', type: 'kitchen', rect: [0, 0, 2.4, 2.2] },
        { id: 'bath', name: '卫生间', type: 'bath', rect: [2.4, 0, 1.6, 2.2] },
        { id: 'master', name: '卧室', type: 'bedroom', rect: [4.0, 2.2, 3.4, 4.6] },
        { id: 'balcony', name: '南阳台', type: 'balcony', rect: [0, 6.8, 4.0, 1.4] }
      ],
      openings: [
        { id: 'door_entry', type: 'door', room: 'living', wall: 'W', offset: 0.4, width: 0.95 },
        { id: 'slide_kitchen', type: 'sliding', between: ['living', 'kitchen'], offset: 0.5, width: 1.4 },
        { id: 'door_bath', type: 'door', between: ['living', 'bath'], offset: 0.4, width: 0.8 },
        { id: 'door_master', type: 'door', between: ['living', 'master'], offset: 0.6, width: 0.9 },
        { id: 'slide_balcony', type: 'sliding', between: ['living', 'balcony'], offset: 0.6, width: 2.8 },
        { id: 'win_kitchen', type: 'window', room: 'kitchen', wall: 'N', offset: 0.5, width: 1.3 },
        { id: 'win_master', type: 'window', room: 'master', wall: 'S', offset: 0.7, width: 2.0 },
        { id: 'win_balcony', type: 'french_window', room: 'balcony', wall: 'S', offset: 0.3, width: 3.4 }
      ],
      furniture: [
        { id: 'f_sofa', preset: 'sofa_3seat', room: 'living', against: 'W' },
        { id: 'f_coffee', preset: 'coffee_table', room: 'living' },
        { id: 'f_tv', preset: 'tv_cabinet', room: 'living', against: 'E' },
        { id: 'f_bed', preset: 'bed_double', room: 'master', against: 'N' },
        { id: 'f_wardrobe', preset: 'wardrobe_full', room: 'master', against: 'E' },
        { id: 'f_counter', preset: 'kitchen_counter', room: 'kitchen', against: 'N', width: 2.0 },
        { id: 'f_vanity', preset: 'vanity', room: 'bath', against: 'N', width: 0.8 },
        { id: 'f_toilet', preset: 'toilet', room: 'bath', against: 'E' },
        { id: 'f_washer', preset: 'washer', room: 'balcony', against: 'W' }
      ],
      lights: [
        { id: 'light_living_main', name: '客餐厅主灯', room: 'living', kind: 'ceiling' },
        { id: 'light_master_main', name: '卧室主灯', room: 'master', kind: 'ceiling' },
        { id: 'light_kitchen_main', name: '厨房平板灯', room: 'kitchen', kind: 'ceiling' }
      ]
    }
  },
  '2br': {
    key: '2br',
    label: '两居室示例 (82㎡)',
    badge: '经典刚需两房',
    floorplan: {
      meta: { title: '经典刚需两居 · 82㎡' },
      units: 'm',
      north_deg: 0,
      rooms: [
        { id: 'living', name: '客厅', type: 'living', rect: [0, 0, 4.0, 4.6] },
        { id: 'dining', name: '餐厅', type: 'dining', rect: [0, -2.4, 4.0, 2.4] },
        { id: 'kitchen', name: '厨房', type: 'kitchen', rect: [4.0, -2.4, 2.4, 2.4] },
        { id: 'master', name: '主卧', type: 'bedroom', rect: [4.0, 0, 3.5, 3.8] },
        { id: 'second', name: '次卧', type: 'bedroom', rect: [-3.1, 0, 3.1, 3.3] },
        { id: 'bath', name: '卫生间', type: 'bath', rect: [-3.1, -2.4, 2.0, 2.4] },
        { id: 'corridor', name: '过道', type: 'corridor', rect: [-1.1, -2.4, 1.1, 2.4] },
        { id: 'balcony', name: '南阳台', type: 'balcony', rect: [0, 4.6, 4.0, 1.4] }
      ],
      openings: [
        { id: 'door_entry', type: 'door', room: 'dining', wall: 'N', offset: 0.4, width: 1.0 },
        { id: 'open_dining_living', type: 'open', between: ['dining', 'living'], offset: 0.2, width: 3.6 },
        { id: 'slide_kitchen', type: 'sliding', between: ['kitchen', 'dining'], offset: 0.5, width: 1.4 },
        { id: 'door_master', type: 'door', between: ['master', 'living'], offset: 0.5, width: 0.9 },
        { id: 'door_second', type: 'door', between: ['second', 'living'], offset: 0.5, width: 0.9 },
        { id: 'open_corridor', type: 'open', between: ['corridor', 'dining'], offset: 0.2, width: 1.1 },
        { id: 'door_bath', type: 'door', between: ['bath', 'corridor'], offset: 0.6, width: 0.8 },
        { id: 'slide_balcony', type: 'sliding', between: ['living', 'balcony'], offset: 0.6, width: 2.8 },
        { id: 'win_balcony', type: 'french_window', room: 'balcony', wall: 'S', offset: 0.3, width: 3.4 },
        { id: 'win_master', type: 'window', room: 'master', wall: 'S', offset: 0.8, width: 1.9 },
        { id: 'win_second', type: 'window', room: 'second', wall: 'W', offset: 0.8, width: 1.5 },
        { id: 'win_kitchen', type: 'window', room: 'kitchen', wall: 'N', offset: 0.5, width: 1.3 }
      ],
      furniture: [
        { id: 'f_sofa', preset: 'sofa_3seat', room: 'living', against: 'W' },
        { id: 'f_coffee', preset: 'coffee_table', room: 'living' },
        { id: 'f_tv', preset: 'tv_cabinet', room: 'living', against: 'E' },
        { id: 'f_dining', preset: 'dining_table_4', room: 'dining' },
        { id: 'f_shoe', preset: 'shoe_cabinet', room: 'dining', against: 'W', width: 1.2 },
        { id: 'f_master_bed', preset: 'bed_double', room: 'master', against: 'N' },
        { id: 'f_master_wardrobe', preset: 'wardrobe_full', room: 'master', against: 'E' },
        { id: 'f_second_bed', preset: 'bed_double', room: 'second', against: 'N', width: 1.5, depth: 2.0 },
        { id: 'f_second_desk', preset: 'desk', room: 'second', against: 'S', width: 1.2 },
        { id: 'f_kitchen_cab', preset: 'kitchen_counter', room: 'kitchen', against: 'N', width: 2.0 },
        { id: 'f_fridge', preset: 'fridge', room: 'kitchen', against: 'E' },
        { id: 'f_vanity', preset: 'vanity', room: 'bath', against: 'N', width: 0.85 },
        { id: 'f_toilet', preset: 'toilet', room: 'bath', against: 'W' },
        { id: 'f_washer', preset: 'washer', room: 'balcony', against: 'E' }
      ],
      lights: [
        { id: 'light_living_main', name: '客厅主灯', room: 'living', kind: 'ceiling' },
        { id: 'light_dining_main', name: '餐厅吊灯', room: 'dining', kind: 'ceiling' },
        { id: 'light_master_main', name: '主卧吸顶灯', room: 'master', kind: 'ceiling' },
        { id: 'light_second_main', name: '次卧吸顶灯', room: 'second', kind: 'ceiling' },
        { id: 'light_kitchen_main', name: '厨房平板灯', room: 'kitchen', kind: 'ceiling' }
      ]
    }
  },
  '3br': {
    key: '3br',
    label: '三居室示例 (112㎡)',
    badge: '南北通透三房',
    floorplan: {
      meta: { title: '南北通透三居 · 112㎡' },
      units: 'm',
      north_deg: 0,
      rooms: [
        { id: 'living', name: '客厅', type: 'living', rect: [0, 0, 4.4, 5.0] },
        { id: 'dining', name: '餐厅', type: 'dining', rect: [0, -2.8, 4.4, 2.8] },
        { id: 'kitchen', name: '厨房', type: 'kitchen', rect: [4.4, -2.8, 2.6, 2.8] },
        { id: 'master', name: '主卧', type: 'bedroom', rect: [4.4, 0, 3.8, 4.0] },
        { id: 'master_bath', name: '主卫', type: 'bath', rect: [4.4, 4.0, 2.2, 2.4] },
        { id: 'south_bed', name: '南次卧', type: 'bedroom', rect: [-3.4, 1.4, 3.4, 3.6] },
        { id: 'study', name: '北书房', type: 'study', rect: [-3.4, -2.8, 3.4, 2.6] },
        { id: 'bath', name: '公卫', type: 'bath', rect: [-3.4, -0.2, 2.2, 1.6] },
        { id: 'corridor', name: '过道', type: 'corridor', rect: [-1.2, -0.2, 1.2, 1.6] },
        { id: 'balcony', name: '南阳台', type: 'balcony', rect: [0, 5.0, 4.4, 1.5] }
      ],
      openings: [
        { id: 'door_entry', type: 'door', room: 'dining', wall: 'N', offset: 0.5, width: 1.05 },
        { id: 'open_hall', type: 'open', between: ['dining', 'living'], offset: 0.2, width: 4.0 },
        { id: 'slide_kitchen', type: 'sliding', between: ['kitchen', 'dining'], offset: 0.6, width: 1.6 },
        { id: 'door_master', type: 'door', between: ['master', 'living'], offset: 0.5, width: 0.9 },
        { id: 'door_mbath', type: 'door', between: ['master', 'master_bath'], offset: 0.6, width: 0.8 },
        { id: 'open_corridor', type: 'open', between: ['corridor', 'living'], offset: 0.2, width: 1.2 },
        { id: 'door_south_bed', type: 'door', between: ['south_bed', 'living'], offset: 0.5, width: 0.9 },
        { id: 'door_study', type: 'door', between: ['study', 'dining'], offset: 0.6, width: 0.9 },
        { id: 'door_bath', type: 'door', between: ['bath', 'corridor'], offset: 0.35, width: 0.8 },
        { id: 'slide_balcony', type: 'sliding', between: ['living', 'balcony'], offset: 0.6, width: 3.2 },
        { id: 'win_balcony', type: 'french_window', room: 'balcony', wall: 'S', offset: 0.3, width: 3.8 },
        { id: 'win_master', type: 'window', room: 'master', wall: 'E', offset: 0.9, width: 2.0 },
        { id: 'win_south_bed', type: 'window', room: 'south_bed', wall: 'S', offset: 0.7, width: 1.9 },
        { id: 'win_study', type: 'window', room: 'study', wall: 'N', offset: 0.8, width: 1.6 },
        { id: 'win_kitchen', type: 'window', room: 'kitchen', wall: 'N', offset: 0.5, width: 1.5 }
      ],
      furniture: [
        { id: 'f_sofa', preset: 'sofa_3seat', room: 'living', against: 'W' },
        { id: 'f_coffee', preset: 'coffee_table', room: 'living' },
        { id: 'f_tv', preset: 'tv_cabinet', room: 'living', against: 'E' },
        { id: 'f_dining', preset: 'dining_table_4', room: 'dining' },
        { id: 'f_master_bed', preset: 'bed_double', room: 'master', against: 'N' },
        { id: 'f_master_wardrobe', preset: 'wardrobe_full', room: 'master', against: 'W' },
        { id: 'f_south_bed', preset: 'bed_double', room: 'south_bed', against: 'W', width: 1.5, depth: 2.0 },
        { id: 'f_study_desk', preset: 'desk', room: 'study', against: 'W' },
        { id: 'f_kitchen_cab', preset: 'kitchen_counter', room: 'kitchen', against: 'N', width: 2.2 },
        { id: 'f_fridge', preset: 'fridge', room: 'kitchen', against: 'E' },
        { id: 'f_vanity', preset: 'vanity', room: 'bath', against: 'N', width: 0.85 },
        { id: 'f_toilet', preset: 'toilet', room: 'bath', against: 'W' },
        { id: 'f_mb_vanity', preset: 'vanity', room: 'master_bath', against: 'E', width: 0.85 },
        { id: 'f_mb_toilet', preset: 'toilet', room: 'master_bath', against: 'S' },
        { id: 'f_washer', preset: 'washer', room: 'balcony', against: 'E' }
      ],
      lights: [
        { id: 'light_living_main', name: '客厅吸顶主灯', room: 'living', kind: 'ceiling' },
        { id: 'light_dining_main', name: '餐厅吊灯', room: 'dining', kind: 'ceiling' },
        { id: 'light_master_main', name: '主卧吸顶灯', room: 'master', kind: 'ceiling' },
        { id: 'light_south_main', name: '南次卧吸顶灯', room: 'south_bed', kind: 'ceiling' },
        { id: 'light_study_main', name: '书房吸顶灯', room: 'study', kind: 'ceiling' },
        { id: 'light_kitchen_main', name: '厨房平板灯', room: 'kitchen', kind: 'ceiling' }
      ]
    }
  }
});

/**
 * 4 颗一键生成豆包中文纠错话术快捷按钮定义
 */
export const QUICK_CORRECTION_ISSUES = Object.freeze([
  {
    key: 'north_south',
    label: '南北颠倒',
    instruction:
      '我刚在 3D 预览里看了一下，你把户型的南北方向弄反了（比如南阳台或南向主卧跑到北边去了）。请严格按「上北(-Y) 下南(+Y)、左西(-X) 右东(+X)」把南北坐标翻转修正，并重新确保相邻房间边线严丝合缝，只输出修正后的完整极简户型代码块：'
  },
  {
    key: 'missing_room',
    label: '漏了房间',
    instruction:
      '我刚在 3D 预览里发现漏掉了户型图里的部分空间（请对照原户型图补齐漏掉的卫生间/阳台/厨房/玄关/次卧），并确保新增房间与相邻房间共用边线不重叠、补好连通的房门，只输出修正后的完整极简户型代码块：'
  },
  {
    key: 'wrong_ratio',
    label: '比例不对',
    instruction:
      '我刚在 3D 预览里看了一下，部分房间的长宽比例明显失调（太细长或面积不对）。请对照原户型图的视觉长宽比例重新校准各房间的「尺寸: 宽x深」以及相邻房间「位置: X, Y」，保证公用墙对齐不留缝，只输出修正后的完整极简户型代码块：'
  },
  {
    key: 'wrong_openings',
    label: '门窗错位',
    instruction:
      '房间大体位置对了，但部分房门或窗户开错了墙面或位置偏了。请重新核对原图里每个房门连通哪两个房间、外窗朝向哪面外墙（北墙/南墙/东墙/西墙），修正门窗条目后只输出完整极简户型代码块：'
  }
]);

export function buildDoubaoCorrectionPrompt(issueKey, currentCompactText = '') {
  const item =
    QUICK_CORRECTION_ISSUES.find((x) => x.key === issueKey) || QUICK_CORRECTION_ISSUES[0];
  const body = String(currentCompactText || '').trim();
  return `${item.instruction}\n\n当前户型草稿如下：\n\`\`\`text\n${body}\n\`\`\``;
}

/**
 * 12 款最高频核心家具快捷添加清单（点击即自动贴墙或居中落位到当前选中房间）
 */
export const CORE_12_FURNITURE = Object.freeze([
  { preset: 'sofa_3seat', label: '三人沙发', wallPref: ['W', 'N', 'E', 'S'] },
  { preset: 'coffee_table', label: '茶几', wallPref: null },
  { preset: 'tv_cabinet', label: '电视柜', wallPref: ['E', 'S', 'W', 'N'] },
  { preset: 'dining_table_4', label: '四人餐桌', wallPref: null },
  { preset: 'bed_double', label: '双人床', wallPref: ['N', 'W', 'E', 'S'] },
  { preset: 'wardrobe_full', label: '通顶衣柜', wallPref: ['E', 'W', 'N', 'S'] },
  { preset: 'desk', label: '书桌', wallPref: ['N', 'E', 'W', 'S'] },
  { preset: 'shoe_cabinet', label: '玄关鞋柜', wallPref: ['W', 'E', 'N', 'S'] },
  { preset: 'kitchen_counter', label: '厨房橱柜', wallPref: ['N', 'W', 'E', 'S'] },
  { preset: 'fridge', label: '冰箱', wallPref: ['E', 'W', 'N', 'S'] },
  { preset: 'vanity', label: '浴室柜', wallPref: ['N', 'E', 'W', 'S'] },
  { preset: 'toilet', label: '马桶', wallPref: ['W', 'E', 'N', 'S'] }
]);

/**
 * Home Assistant「开发者工具 → 模板」6 行轻量脱敏导出代码（零密码/零 Token/零 GPS）
 */
export const HA_ENTITY_EXPORT_JINJA2 = `{%- set ns = namespace(items=[]) -%}
{%- for s in states if s.domain in ['light','switch','climate','cover','weather'] or (s.domain == 'sensor' and state_attr(s.entity_id,'device_class') in ['temperature','humidity','illuminance']) -%}
  {%- set ns.items = ns.items + [{'entity_id': s.entity_id, 'name': s.name, 'area': area_name(s.entity_id) or '', 'domain': s.domain, 'device_class': state_attr(s.entity_id,'device_class') or '', 'supported_features': state_attr(s.entity_id,'supported_features') or 0}] -%}
{%- endfor -%}
{# 仅导出受控设备基础字段，不含任何密码、Token、IP 或家庭定位坐标 #}
{{ {'entities': ns.items} | to_json(pretty_print=true) }}`;

/**
 * 供小白零 HA 环境一键体验步骤 ③ 的安全脱敏示例实体清单（全部采用 demo_* 前缀）
 */
export const SAMPLE_HA_ENTITIES_JSON = JSON.stringify(
  {
    entities: [
      {
        entity_id: 'light.demo_living_ceiling',
        name: '客厅吸顶主灯',
        area: '客厅',
        domain: 'light',
        device_class: '',
        supported_features: 0
      },
      {
        entity_id: 'climate.demo_living_ac',
        name: '客厅变频空调',
        area: '客厅',
        domain: 'climate',
        device_class: '',
        supported_features: 1
      },
      {
        entity_id: 'cover.demo_living_curtain',
        name: '南阳台电动窗帘',
        area: '南阳台',
        domain: 'cover',
        device_class: 'curtain',
        supported_features: 15
      },
      {
        entity_id: 'light.demo_dining_pendant',
        name: '餐厅吊灯',
        area: '餐厅',
        domain: 'light',
        device_class: '',
        supported_features: 0
      },
      {
        entity_id: 'light.demo_master_ceiling',
        name: '主卧吸顶灯',
        area: '主卧',
        domain: 'light',
        device_class: '',
        supported_features: 0
      },
      {
        entity_id: 'climate.demo_master_ac',
        name: '主卧空调',
        area: '主卧',
        domain: 'climate',
        device_class: '',
        supported_features: 1
      },
      {
        entity_id: 'light.demo_second_ceiling',
        name: '次卧主灯',
        area: '次卧',
        domain: 'light',
        device_class: '',
        supported_features: 0
      },
      {
        entity_id: 'light.demo_kitchen_panel',
        name: '厨房平板灯',
        area: '厨房',
        domain: 'light',
        device_class: '',
        supported_features: 0
      },
      {
        entity_id: 'sensor.demo_living_temp',
        name: '客厅温度传感器',
        area: '客厅',
        domain: 'sensor',
        device_class: 'temperature',
        supported_features: 0
      },
      {
        entity_id: 'sensor.demo_living_humidity',
        name: '客厅湿度传感器',
        area: '客厅',
        domain: 'sensor',
        device_class: 'humidity',
        supported_features: 0
      }
    ]
  },
  null,
  2
);
