# 第 1 步：搭房间门窗并弹 2D+3D 预览 (`step1-layout.md`)

## 1. 选底稿与看图/问卷分流
- **6 套底稿**（`skills/ha-3d-floorplan/assets/templates/`，主题默认 `warm-ivory`）：`1br-compact.json`、`2br-minimal.json`、`2br-compact-82sqm.json`、`3br-sunny-through.json`、`3br-l-living-120sqm.json`、`4br-grand-142sqm.json`。
- **能看图**：先列中文房间长宽与窗户朝向表请用户确认，无标尺时只问 1 个已知边长（如客厅宽度）推算全屋。
- **纯文本/看不清图（严禁盲猜坐标，发 5 句问卷）**：
  1. 几室几厅几卫？总面积大概多少平米？
  2. 客厅宽和深大概几米？阳台在客厅哪边？
  3. 站在客厅看，主卧、次卧、厨房、卫生间各在哪个方向、大概几米？
  4. 入户大门开在哪个房间的哪面墙？
  5. 哪些房间有窗户或飘窗，朝哪个方向？

## 2. 首选：15 行极简中文户型语法（存为 `home.txt`）
坐标系上北下南左西右东（`+X` 东、`-Y` 北、`+Y` 南），支持 `客厅东侧`、`主卧北侧(东对齐)` 相对拼接与 `靠北墙, 居中` 自动贴壁：
```text
标题: 阳光两居 | 层高: 2.8

[客厅] 位置: 0, 0 | 尺寸: 4.2x5.0 | 地面: 木地板
- 窗: 南墙, 居中, 宽2.4
- 门: 东墙, 偏北1.0, 宽0.9
- 家具: 三人沙发(靠西墙, 居中), 电视柜(靠东墙, 居中)

[主卧] 位置: 客厅东侧 | 尺寸: 3.6x4.2 | 地面: 木地板
- 窗: 南墙, 居中, 宽1.8
- 家具: 双人床(靠东墙, 居中), 衣柜(靠北墙, 居中)
```

## 3. 兼容写法：JSON `rect` + `wall` 简写
单位米，相邻房间共用同一边线（客厅 `x: 0~4.2`，东侧房间从 `4.2` 起）：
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

## 4. 自动纠偏编译并弹开浏览器预览
`compile.mjs` 同时支持 `.txt` 和 `.json` 输入（缺 `ha-3d-home-card.js` 时先 `npm install && npm run build:card`）：
```bash
node skills/ha-3d-floorplan/scripts/compile.mjs home.txt --out-dir ./build --stem my-home --auto-fix --open-preview
```
弹开 `build/my-home.preview.html` 后告知用户：顶部可切换 2D 尺寸图和 3D 预览，不满意处直接说大白话来改。
