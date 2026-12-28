# 第 1 步：选底稿、搭房间门窗并弹浏览器预览 (`step1-layout.md`)

## 1. 6 套现成底稿与 6 套主题速选
先列 `skills/ha-3d-floorplan/assets/templates/` 底稿与主题（默认 `warm-ivory` 暖米白，可选 `midnight-gold`、`dusk-aurora`、`mint-fresh`、`obsidian-pro`、`glass-minimal`，图鉴见 `docs/templates-gallery.md`）：
- `1br-compact.json` (48㎡)｜`2br-minimal.json` (68㎡)｜`2br-compact-82sqm.json` (82㎡ 两居)
- `3br-sunny-through.json` (115㎡ 三居)｜`3br-l-living-120sqm.json` (120㎡ L厅三居)｜`4br-grand-142sqm.json` (142㎡ 大横厅四房)

## 2. 视觉核对表 vs 纯文本「5 句话大白话填空问卷」
- **能看图**：先列中文房间长宽与窗户朝向表请用户确认；无标尺时请用户报 **1 个已知边长**（如“客厅宽 4.2 米”）推算全屋。
- **纯文本/看不清图（严禁盲猜坐标！直接发下面 5 句问卷让用户随口填）**：
  1. 你家是几室几厅几卫？总面积大概多少平米？
  2. 客厅大概几米宽、几米深？阳台在客厅哪边（东/南/西/北）？
  3. 站在客厅看：主卧、次卧、厨房、卫生间各在哪个方向，大概几米×几米？
  4. 入户大门开在哪个房间的哪面墙？
  5. 哪些房间有窗户或飘窗，朝哪个方向？

## 3. `rect` + `wall` 傻瓜简写骨架（免算顶点与 `edge` 边号）
单位米（`"units": "m"`），**`x` 向东、`y` 向南递增**；邻房共用同一边线（客厅 `x: 0~4.2`，东侧厨卧均从 `4.2` 起）：
```json
{
  "meta": { "title": "我的三维家" },
  "units": "m",
  "rooms": [
    { "id": "living", "name": "客厅", "type": "living", "rect": [0, 0, 4.2, 4.8] },
    { "id": "kitchen", "name": "厨房", "type": "kitchen", "rect": [4.2, 0, 2.6, 1.6] },
    { "id": "master", "name": "主卧", "type": "bedroom", "rect": [4.2, 1.6, 3.6, 3.2] }
  ],
  "openings": [
    { "type": "door", "room": "living", "wall": "N", "width": 1.0 },
    { "type": "sliding", "between": ["kitchen", "living"], "width": 0.9 },
    { "type": "door", "between": ["master", "living"], "width": 0.9 },
    { "type": "french_window", "room": "living", "wall": "S", "width": 2.6 },
    { "type": "window", "room": "master", "wall": "S", "width": 1.8 }
  ]
}
```
> `type`：`living`/`dining`/`bedroom`/`study`/`kitchen`/`bath`/`balcony`/`bay`（飘窗自动打通邻房）/`corridor`/`storage`。门窗省 `offset` 自动居中，可选 `"align": "left"|"center"|"right"`。

## 4. 自动纠偏编译并弹浏览器看图
（缺 `ha-3d-home-card.js` 时先跑 `npm install && npm run build:card` 或从 Release 下载）：
```bash
node skills/ha-3d-floorplan/scripts/compile.mjs floorplan.json --out-dir ./build --stem my-home --auto-fix --open-preview
```
弹开 `build/my-home.preview.html` 后告诉用户：「2D 尺寸图和 3D 暖米白预览已在浏览器弹开！顶部可切换 2D 蓝图与 3D 点灯日落，哪里不对直接说大白话我来改！」
