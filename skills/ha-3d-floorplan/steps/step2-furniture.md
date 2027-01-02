# 第 2 步：免坐标贴墙摆家具灯光与单房微调 (`step2-furniture.md`)

## 1. 家具与灯光免坐标写法（自动贴内壁防穿墙）
- **极简中文语法（推荐）**：直接在对应房间下加一行即可，编译器自动扣半墙厚贴墙并避开门洞：
  - 贴墙家具：`- 家具: 双人床(靠北墙, 居中), 通顶衣柜(靠东墙, 居中), 挂机空调(靠南墙, 偏东)`
  - 居中家具：`- 家具: 餐桌, 茶几`（省略靠墙方位，自动落到房间内部几何中心）
  - 灯光简写：`- 灯: 主灯(主卧主灯), 落地灯(床头灯)`（支持 `主灯`、`射灯`、`灯带`、`落地灯`）
- **JSON 简写（兼容）**：
  - 贴墙只填 `"preset"`, `"room"`, `"against": "N"|"S"|"E"|"W"`（可选 `"align"`、`"offset_m"`、`"mirror": true`），省略 `x, y`。
  - 居中家具省略 `against` 和 `x, y`。灯光省略 `position`，只写 `{"room": "living", "kind": "ceiling", "name": "客厅主灯"}`。

## 2. 内置 37 款家具与家电预设速查
- **客厅玄关**：`sofa_3seat` 三人沙发、`sofa_l_shape` L 型沙发、`coffee_table` 茶几、`tv_cabinet` 电视柜、`tv_wall_cabinet` 电视满墙柜、`rug_rect` 地毯、`shoe_cabinet` 鞋柜、`entry_bench` 换鞋凳、`plant_potted` 绿植
- **餐厅区域**：`dining_table_4` 四人餐桌、`dining_table_6` 六人餐桌、`chair` 餐椅、`sideboard_cabinet` 餐边柜
- **卧室书房**：`bed_double` 双人床、`bed_single` 单人床、`nightstand` 床头柜、`wardrobe` 衣柜、`wardrobe_full` 通顶衣柜、`wardrobe_sliding` 推拉衣柜、`desk` 书桌、`study_bookcase` 书柜、`bay_window_cushion` 飘窗垫、`curtain_pelmet` 窗帘盒
- **厨房卫生间**：`kitchen_counter` 橱柜、`kitchen_l_counter` L 型橱柜、`kitchen_u_counter` U 型橱柜、`kitchen_wall_cabinet` 吊柜、`kitchen_island` 中岛台、`vanity` 浴室柜、`toilet` 马桶、`shower_glass` 淋浴房
- **阳台与家电**：`fridge` 冰箱、`washer` 洗衣机、`washer_dryer_tower` 洗烘套装、`ac_wall_unit` 挂机空调、`ac_floor_unit` 柜机空调、`water_heater_wall` 燃气热水器

## 3. 铁律：改单个房间不要重写整份文件
- 中文 `home.txt` 只改目标房间段落，再跑 `compile.mjs --auto-fix --open-preview`。
- JSON 文件必须用 `patch-floorplan.mjs` 打单房补丁，避免漏掉其他房间：
```bash
node skills/ha-3d-floorplan/scripts/patch-floorplan.mjs floorplan.json \
  --patch-json '{"room_furniture":{"master":[{"preset":"bed_double","against":"N"},{"preset":"wardrobe_full","against":"E"}]},"room_lights":{"master":[{"kind":"ceiling","name":"主卧主灯"}]}}' \
  --compile --auto-fix --out-dir ./build --stem my-home --open-preview
```
> 亦支持按 `id` 增改，或用 `remove_ids`、`remove_rooms` 自动级联清理关联门窗家具。
