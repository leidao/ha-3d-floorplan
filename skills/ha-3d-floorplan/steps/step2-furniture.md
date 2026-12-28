# 第 2 步：免坐标贴墙摆家具灯光 + 单房局部补丁 (`step2-furniture.md`)

## 1. 家具与灯光免坐标简写（0 穿墙）
- **贴墙家具**：只填 `"preset"`, `"room"`, `"against": "N"|"S"|"E"|"W"` + 可选 `"align": "center"|"left"|"right"` / `"offset_m"`，**完全省略 `x, y`**！编译器自动扣半墙厚、踢脚线余量并处理 ±90° 旋转包围盒贴内壁、避开门洞（L 沙发/转角橱柜加 `"mirror": true` 左右翻转）。
- **居中家具**（餐桌/茶几/地毯）：省略 `against` 和 `x, y`，只填 `{"preset": "dining_table_4", "room": "dining"}`，自动落位到房间扫描线几何内点（L 型凹房间必在室内）。
- **灯光简写**：省略 `position`，只填 `{"room": "living", "kind": "ceiling", "name": "客厅主灯"}`（`kind`: `ceiling` 主灯 / `spot` 射灯 / `strip` 镂空灯带 / `lamp` 1.45m 落地灯），自动居中到房间内点。

## 2. 内置 37 款家具与家电预设速查
- **客餐玄关**：`sofa_3seat`、`sofa_l_shape`、`coffee_table`、`tv_cabinet`、`tv_wall_cabinet`、`rug_rect`、`shoe_cabinet`、`entry_bench`、`dining_table_4`、`dining_table_6`、`chair`、`sideboard_cabinet`、`plant_potted`
- **卧室书房**：`bed_double`、`bed_single`、`nightstand`、`wardrobe`、`wardrobe_full`（一门到顶衣柜）、`wardrobe_sliding`、`desk`、`study_bookcase`、`bay_window_cushion`、`curtain_pelmet`
- **厨卫阳台家电**：`kitchen_counter`、`kitchen_l_counter`、`kitchen_u_counter`、`kitchen_wall_cabinet`、`kitchen_island`、`fridge`、`vanity`、`toilet`、`shower_glass`、`washer`、`washer_dryer_tower`、`ac_wall_unit`、`ac_floor_unit`、`water_heater_wall`

## 3. 铁律：改单个房间必须用 `patch-floorplan.mjs`！
**严禁重写整份 `floorplan.json` 导致漏掉其他房间！** 用 `room_furniture` / `room_lights` 只替换指定房间，其余房间 100% 保留，并一键重编译刷新浏览器预览：
```bash
node skills/ha-3d-floorplan/scripts/patch-floorplan.mjs floorplan.json \
  --patch-json '{
    "room_furniture": {
      "master": [
        { "preset": "bed_double", "against": "N", "align": "center" },
        { "preset": "nightstand", "against": "N", "align": "left", "offset_m": 0.1 },
        { "preset": "wardrobe_full", "against": "E", "align": "center" },
        { "preset": "ac_wall_unit", "against": "S", "align": "right" }
      ]
    },
    "room_lights": {
      "master": [
        { "kind": "ceiling", "name": "主卧主灯" },
        { "kind": "lamp", "name": "床头落地灯" }
      ]
    }
  }' \
  --compile --auto-fix --out-dir ./build --stem my-home --open-preview
```
> 亦支持按 `id` 增改 `rooms`/`openings`/`furniture`/`lights`，或用 `remove_ids`、`remove_rooms` 自动级联清理孤儿门窗家具。
