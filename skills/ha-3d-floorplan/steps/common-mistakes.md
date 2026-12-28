# 国产/轻量 AI 最高频 8 大翻车错题本 (`common-mistakes.md`)

遇到 `compile.mjs` 报错或预览图穿墙时，直接对照下面 8 条改成 `✅ 正确简写`：

### 1. 手算 4 顶点顺序写反变成沙漏交叉 (`E_POLY_SELF_INTERSECT`)
- ❌ `polygon: [[0,0], [4,3], [4,0], [0,3]]`
- ✅ **直接用矩形简写**：`"rect": [0, 0, 4.0, 3.0]`（`[起点x, 起点y, 东西宽, 南北深]`）

### 2. 相邻房间坐标算错导致重叠或留缝 (`E_ROOM_OVERLAP` / `W_NEAR_GAP`)
- ❌ 客厅 `rect: [0, 0, 4.2, 4.0]`，东边主卧写成 `rect: [4.0, 0, 3.6, 3.6]`（重叠 0.2m）或 `4.25`
- ✅ **邻房严丝合缝共用边界值**：主卧 `x` 起点直接等于客厅右边界 `4.2` → `"rect": [4.2, 0, 3.6, 3.6]`（微缝可加 `--auto-fix` 自动吸附）

### 3. 盲数 `edge` 边号把窗户开到室内隔墙上 (`E_OPENING_OUT_OF_EDGE`)
- ❌ `{"type": "window", "room": "master", "edge": 3, "offset": 2.8, "width": 1.8}`
- ✅ **直接写东南西北方位并省略 `offset` 自动居中**：`{"type": "window", "room": "master", "wall": "S", "width": 1.8}`

### 4. 手算家具中心点 `(x, y)` 穿入墙体，或东西墙旋转后宽高搞反 (`W_FURNITURE_OUTSIDE`)
- ❌ `{"preset": "wardrobe_full", "room": "master", "x": 7.8, "y": 1.8, "against": "E"}`（中心贴在墙中心线上，半个柜子穿出墙外！）
- ✅ **完全省略 `x, y` 让编译器自动扣半墙厚贴内壁**：`{"preset": "wardrobe_full", "room": "master", "against": "E", "align": "center"}`

### 5. L 型凹房间用顶点平均值摆餐桌或主灯，落到室外缺角处
- ❌ 手算 `(minX + maxX) / 2` 作为 L 型客餐厅的灯或餐桌坐标
- ✅ **省略坐标交由扫描线内点算法落位**：家具写 `{"preset": "dining_table_4", "room": "living"}`，灯写 `{"room": "living", "kind": "ceiling", "name": "客厅主灯"}`

### 6. 把毫米 `4200` 当米填，或把 3D 灯光坐标写成 2D `[x, y]` (`E_UNIT_SUSPECT`)
- ❌ `"rect": [0, 0, 4200, 3600]`（大 1000 倍！）
- ✅ **全屋统一用米**：`"units": "m", "rect": [0, 0, 4.2, 3.6]`；灯光直接省略 `position`（即使误写成 `[2.1, 1.8]` 也会自动补全顶高）

### 7. 用户只改一个房间，却从头重写整份 JSON 把其他房间漏没了
- ❌ 重新生成整份 `floorplan.json`，把原本调好的厨房、次卧全丢了
- ✅ **强制用增量补丁只改单房**：`node skills/ha-3d-floorplan/scripts/patch-floorplan.mjs floorplan.json --patch-json '{"room_furniture":{"master":[...]}}' --compile --auto-fix --open-preview`

### 8. 门洞在窄走廊墙上 `offset + width` 超出墙长 (`E_OPENING_OUT_OF_EDGE`)
- ❌ 1.1m 短墙写 `{"type": "door", "between": ["bath", "corridor"], "offset": 0.4, "width": 0.9}`
- ✅ **省略 `offset` 自动居中，编译必带 `--auto-fix`**：`{"type": "door", "between": ["bath", "corridor"], "width": 0.8}`
