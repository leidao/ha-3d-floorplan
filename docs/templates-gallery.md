# 六套中国主流户型模板与六套原创视觉主题实拍图鉴

`ha-3d-floorplan` v1.1 内置 **6 套零错误开箱即用的中国主流住宅模板**（覆盖 `48㎡` 单身公寓至 `142㎡` 改善四房大横厅）与 **6 套纯数据驱动原创 MIT 视觉主题**（支持 `6 × 6 = 36` 种组合实时切换，以及 `theme: "auto"` 自动跟随 Home Assistant 明暗模式）。

AI Agent 在协助用户建房开工第一步（Phase 1）时，可先引导用户从下方挑选最接近自家格局的模板底稿与心仪的视觉主题风格。

- 🌐 **在线 6×6 全矩阵交互体验站**：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/)

---

## 一、6 套原创 MIT 视觉主题一览（`theme` 配置项）

![6 套原创视觉主题实拍总览](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/themes-6pack-overview.webp)

在 Lovelace 卡片 YAML 或 `bindings.local.json` 中只需配置一行 `theme: "<主题ID>"` 即可在 `300ms` 内丝滑切换（未填写时默认启用旗舰 `warm-ivory`；填 `"auto"` 时自动跟随 `hass.themes.darkMode` 在 `warm-ivory` 与 `midnight-gold` 间切换）。所有 6 套主题均保持真实物理日照与房间灯光隔离光比（正午自然光亮度高于深夜、夜间开灯房间显著亮于关灯房间）。

| 主题配置值 (`theme`) | 主题名称 | 明暗属性 | 视觉配色与适用场景特点 |
| :--- | :--- | :---: | :--- |
| **`warm-ivory`**（默认） | 暖米白居家 | 浅色 | 奶油米白底 `#f5efe6` + 暖琥珀金 `#c27d38` + 四层协调建筑色阶（橄榄暖灰剖切墙顶 / 象牙白墙立面 / 哑光奶白定制柜 / 浅橡木错缝地板），温馨耐看 |
| **`midnight-gold`** | 深邃夜景流金 | 深色 | 深海军夜幕底 `#0d131f` + 流金高亮 `#dfb364` + 暗蓝半透毛玻璃面板与金色热点圆环，适合夜间大屏与影音氛围 |
| **`dusk-aurora`** | 暮紫星光玻璃 | 深色 | 暮色紫蓝底 `#171526` + 薰衣草星光紫 `#9d84ff` + 紫雾毛玻璃卡片，现代通透感十足 |
| **`mint-fresh`** | 清新薄荷奶绿 | 浅色 | 薄荷奶绿柔光底 `#edf4ef` + 森林翠绿 `#3b8c66` + 清爽奶白圆角卡，适合原木绿植北欧风家庭 |
| **`obsidian-pro`** | 暗黑高密度控制台 | 深色 | 极客曜石深灰黑底 `#111214` + 电光青珀 `#e09f3e`，高对比度防眩光，适合客厅中控壁挂平板常亮展示 |
| **`glass-minimal`** | 极简清透白 | 浅色 | 纯粹浅雾白底 `#f7f8fa` + 石墨黑高亮 `#2d3748`，干净利落的现代极简建筑线条 |
| **`auto`** | 自动跟随系统 | 自适应 | 白天自动采用 `warm-ivory`，当 Home Assistant 开启深色模式时自动切换为 `midnight-gold` |

### 单主题高清实拍细节

| `warm-ivory`（暖米白居家） | `midnight-gold`（深邃夜景流金） |
| :---: | :---: |
| ![warm-ivory](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/theme-warm-ivory.webp) | ![midnight-gold](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/theme-midnight-gold.webp) |

| `dusk-aurora`（暮紫星光玻璃） | `mint-fresh`（清新薄荷奶绿） |
| :---: | :---: |
| ![dusk-aurora](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/theme-dusk-aurora.webp) | ![mint-fresh](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/theme-mint-fresh.webp) |

| `obsidian-pro`（暗黑高密度控制台） | `glass-minimal`（极简清透白） |
| :---: | :---: |
| ![obsidian-pro](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/theme-obsidian-pro.webp) | ![glass-minimal](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/theme-glass-minimal.webp) |

---

## 二、6 套中国主流住宅开箱模板一览（`skills/ha-3d-floorplan/assets/templates/`）

![6 套中国主流住宅模板实拍总览](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/templates-6pack-overview.webp)

全部 6 套模板均位于 `skills/ha-3d-floorplan/assets/templates/`，通过 `0 error / 0 warn` 严格拓扑与家具防碰撞校验，支持默认清爽高角俯视与三维自由旋转「前景外墙自动平滑降矮（`0.42m`）」及 `256×256` 零 UV 程序化微质感纹理。

### 1. `1br-compact.json` —— 约 48㎡ 都市一室一厅单身公寓
- **空间格局**：1 室 1 厅 1 厨 1 卫 1 南阳台（5 空间）
- **适用家庭**：青年独居公寓、情侣温馨小窝、酒店式公寓智能改造
- **内置亮点**：客餐一体紧凑动线、独立明厨干湿卫浴、南向洗衣观景阳台与电动纱帘
- **一键编译**：
  ```bash
  node skills/ha-3d-floorplan/scripts/compile.mjs skills/ha-3d-floorplan/assets/templates/1br-compact.json --out-dir ./build --stem my-1br
  ```

![48㎡ 都市一室一厅单身公寓实拍](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/tpl-1br-compact.webp)

---

### 2. `2br-minimal.json` —— 约 68㎡ 极简两室入门样板（2 灯 0 传感器减法示范）
- **空间格局**：2 室 1 厅 1 厨 1 卫（5 空间）
- **适用家庭**：刚起步接入智能照明的入门家庭、极简两居室
- **内置亮点**：专门示范卡片**自适应做减法**能力——仅绑定 2 盏吸顶灯、0 温湿度传感器、0 能耗传感器时，自动隐藏温湿度卡与 `能源` Tab（仅保留清爽 `3D 户型 | 设备` 双 Tab），绝不渲染 `--°C` 或 `unavailable`
- **一键编译**：
  ```bash
  node skills/ha-3d-floorplan/scripts/compile.mjs skills/ha-3d-floorplan/assets/templates/2br-minimal.json --out-dir ./build --stem my-2br-minimal
  ```

![68㎡ 极简两室入门样板实拍](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/tpl-2br-minimal.webp)

---

### 3. `2br-compact-82sqm.json` —— 82㎡ 经典刚需南北两室两厅一卫（墙控 `fallback` 示范）
- **空间格局**：2 室 2 厅 1 厨 1 卫 1 玄关 1 过道 1 南阳台（9 空间）
- **适用家庭**：中国城市最常见的 80~90㎡ 南北两居刚需商品房
- **内置亮点**：独立入户玄关通顶鞋柜、L 型厨房推拉门、干湿分离明卫、南向客卧双开间，内置物理墙控断电 `fallback` 无缝回退示范
- **一键编译**：
  ```bash
  node skills/ha-3d-floorplan/scripts/compile.mjs skills/ha-3d-floorplan/assets/templates/2br-compact-82sqm.json --out-dir ./build --stem my-82sqm
  ```

![82㎡ 经典刚需南北两居实拍](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/tpl-2br-compact-82sqm.webp)

---

### 4. `3br-sunny-through.json` —— 115㎡ 晴居南北通透三室两厅两卫（旗舰主推）
- **空间格局**：3 室 2 厅 1 厨 2 卫 1 斜角书房 1 南阳台 1 主卧飘窗（10 空间）
- **适用家庭**：110~128㎡ 南北通透三房两卫主流家庭
- **内置亮点**：100% 镂空极细回字暗藏微光灯带（零顶板遮挡）、满墙电视柜、餐边水吧柜、45° 斜角胡桃木书房、主卧南向抬高飘窗茶席、阳台洗烘叠放塔及完整分项能耗模拟
- **一键编译**：
  ```bash
  node skills/ha-3d-floorplan/scripts/compile.mjs skills/ha-3d-floorplan/assets/templates/3br-sunny-through.json --out-dir ./build --stem my-sunny-3br
  ```

![115㎡ 晴居南北通透三室两厅实拍](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/tpl-3br-sunny-through.webp)

---

### 5. `3br-l-living-120sqm.json` —— 120㎡ 一体 L 型客餐厅 + 主卧飘窗三室两厅两卫
- **空间格局**：12 顶点一体 L 型客餐玄关 + 3 室 1 厨 2 卫 1 阳台 1 主卧凸出飘窗（9 空间）
- **适用家庭**：115~130㎡ 动静分区三居两卫、多品牌家电（米家+美的+海尔）混搭家庭
- **内置亮点**：玄关通顶鞋柜+换鞋凳、U 型三面环绕橱柜、镜像 L 型贵妃沙发、一门到顶通顶定制衣柜、3 路电动窗帘与多台变频空调协同
- **一键编译**：
  ```bash
  node skills/ha-3d-floorplan/scripts/compile.mjs skills/ha-3d-floorplan/assets/templates/3br-l-living-120sqm.json --out-dir ./build --stem my-120sqm
  ```

![120㎡ 一体 L 厅三室两厅两卫实拍](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/tpl-3br-l-living-120sqm.webp)

---

### 6. `4br-grand-142sqm.json` —— 142㎡ 改善大横厅四室两厅两卫大平层（全新原创）
- **空间格局**：独立入户玄关 + `6.8m` 南向宽景客餐大横厅 + 双开景家政阳台 + U 型中厨 + 主卧套房（含步入式衣帽间 + 独立主卫 + 南飘窗）+ 南向长辈房 + 北向儿童房 + 独立胡桃木书房 + 公卫（12 空间）
- **适用家庭**：138~165㎡ 四代同堂/二胎改善型宽景大横厅平层住宅
- **内置亮点**：`6.8m` 超宽南向采光横厅与 `5.8m` 落地景窗、开放式西厨岛台+吧椅与中厨联动、主卧步入式衣帽间、三代人分区空调/灯光与全屋峰谷电价能耗看板
- **一键编译**：
  ```bash
  node skills/ha-3d-floorplan/scripts/compile.mjs skills/ha-3d-floorplan/assets/templates/4br-grand-142sqm.json --out-dir ./build --stem my-142sqm-4br
  ```

![142㎡ 改善大横厅四室两厅两卫实拍](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/gallery/tpl-4br-grand-142sqm.webp)
