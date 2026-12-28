# HA 3D Floorplan (`ha-3d-floorplan`)

把你家的**户型图、全屋定制图、拍房视频或几句大白话尺寸**发给桌面 AI，全自动生成可实时控灯、调空调、拉窗帘、看晨昏日落的 **Home Assistant 暖米白 3D 交互户型卡片**。零密码/Token 索取，零外部脚本依赖，10 秒无痕恢复原样。

> ### 🚀 纯新手零代码上手（豆包 / Trae / DeepSeek / Cursor 通用）
> **⚠️ 注意：手机 App 或浏览器网页里的豆包、DeepSeek 碰不到你电脑，没法自动帮你装！纯新手请用能操作电脑文件的免费桌面 AI（比如内置豆包的 Trae，或 Cursor、Claude Code、Antigravity 等），直接复制下面这句话连同户型图发给它：**
>
> ```text
> 请下载或克隆 https://github.com/leidao/ha-3d-floorplan 仓库，按根目录 AGENT_START.md 的步骤全自动帮我生成我家的 3D 户型并挂进 Home Assistant：
> 1. 先结合我发的户型图（或问我 5 句大白话尺寸）做好初版并在浏览器弹开 2D+3D 预览页给我看，我哪里不满意直接跟你说大白话改；
> 2. 教我免密码导出设备清单、自动配好墙壁开关保护，并把卡片配置自动复制到剪贴板，用 3 步中文菜单教我挂进新建的独立测试页面（不要动我原来的首页）。
> ```
> *（如果你不小心把上面这段话发给了手机或网页聊天框里的 AI，它会按 `AGENT_START.md` 规则诚实提醒你换用桌面端工具，不会甩一堆命令行折腾你。）*

- 🌐 **在线 6×6 全矩阵 3D 交互样板间（6 套主流户型 × 6 套视觉主题，免安装即开即玩）**：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/)
- 🎨 **[六套中国主流户型模板与六套原创视觉主题实拍图鉴 (`docs/templates-gallery.md`)](docs/templates-gallery.md)**：48㎡ 单身公寓 → 142㎡ 四房大横厅一键选底稿
- 📦 **GitHub 开源仓库（支持 HACS Custom Repository）**：[`https://github.com/leidao/ha-3d-floorplan`](https://github.com/leidao/ha-3d-floorplan)
- ⬇️ **单文件卡片 Release 直链（`ha-3d-home-card.js`）**：[`https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js`](https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js)

![HA 3D Floorplan 暖米白三维交互样板间预览](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/showroom-preview.png)

---

## 更多安装与体验方式

### 方式 A：一行命令安装跨 Agent Skill
```bash
npx skills add leidao/ha-3d-floorplan
```
（`skills/ha-3d-floorplan/` 内部 100% 仅使用 Node.js >= 20 原生内置模块，脱离仓库 `node_modules` 亦可独立运行简写编译、自动纠偏、单房增量补丁、生成离线 2D+3D 预览页、实体去噪与剪贴板打包。）

### 方式 B：在线试玩 6×6 样板间 / HACS 一键安装卡片
- **浏览器直接打开在线 6×6 样板间**：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/)（实时切换 6 套主流户型 × 6 套原创视觉主题，拖动 `00:00~24:00` 太阳滑条体验晨昏光影与三大 Tab）。
- **HACS 自定义仓库安装前端卡片**：在 Home Assistant `HACS -> 右上角菜单 -> 自定义存储库 (Custom repositories)` 填入 `https://github.com/leidao/ha-3d-floorplan`，类别选 **Dashboard**（旧版选 **Lovelace**）；也可直接从 [GitHub Release 直链](https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js) 下载单文件放入 `/config/www/`。
- **本地构建启动样板间**：
```bash
npm install && npm run build
node scripts/serve-static.mjs demo-dist 4173
```

---

## 核心亮点

- **纯新手与国产 AI（豆包 / DeepSeek）零翻车友好架构（v1.2 升级）**：
  - **傻瓜简写与自动贴内壁吸附**：支持 `rect: [x, y, 宽, 深]` 免算多边形、`wall: "N"|"S"|"E"|"W"` 门窗自动居中、家具 `against` 完全省略 `x, y` 自动按半墙厚与 ±90° 旋转包围盒贴内壁 0 穿墙、L 型凹房间扫描线必在室内落点；
  - **`--auto-fix` 容错自愈 + 3 行中文短报错 + 单房增量补丁 `patch-floorplan.mjs`**：自动推回轻微穿墙家具、钳制越界门窗偏移、吸附微缝房间，改单个房间只打局部补丁绝不重写丢房间；
  - **零端口离线双视图预览页 + 自动写剪贴板**：`compile.mjs --open-preview` 直接生成双击/`file://` 即开的 `<stem>.preview.html`（一键切换 2D 中文尺寸蓝图与可点灯/切日落的 3D 暖米白遥控器）；`pack-ha-deploy.mjs --copy-card-yaml` 自动将卡片配置复制进剪贴板并生成零黑话《新手3步挂进HomeAssistant指南.md》。
- **6 套中国主流户型模板 + 37 款全屋定制/大家电预设**：内置 `48㎡` 单身公寓至 `142㎡` 改善大横厅四房共 6 套开箱模板（详见 [`docs/templates-gallery.md`](docs/templates-gallery.md)）与 37 款原创 MIT 参数化低模预设，同时支持手机拍房视频零依赖抽帧拼图（`extract-video-keyframes.mjs`）。
- **前景外墙智能降矮 + `256×256` 微质感纹理 + 高度场软光影引擎**：默认清爽高角俯视，切三维旋转时前景外墙平滑降矮至 `0.42m` 橄榄暖灰基座；静止或切后台 Tab 严格 **0 `rAF` 空转**。
- **旗舰三 Tab 界面 + 6 套原创视觉主题 + 物理墙控 `fallback` 防假死**：支持 `3D 户型 | 设备 | 能源（按需显示）` 三大保活 Tab、`warm-ivory` 等 6 套主题与墙控断电无缝回退供电控制。

---

## 文档导航

- 🤖 **[`AGENT_START.md`](AGENT_START.md)**：1 页 AI 总控调度卡（按需挂载 `skills/ha-3d-floorplan/steps/` 下的 4 张 ≤3KB 分步短卡）
- 🎨 **[`docs/templates-gallery.md`](docs/templates-gallery.md)**：6 套中国主流户型开箱模板（48㎡~142㎡）与 6 套原创视觉主题高清实拍图鉴
- 🏠 **[`docs/ha-zero-to-one-install.md`](docs/ha-zero-to-one-install.md)**：还没装 HA？HAOS 桥接虚拟机与 Linux/NAS Host Docker 从 0 安装避坑指南
- 🔌 **[`docs/device-binding-guide.md`](docs/device-binding-guide.md)**：1,000+ 实体去噪、物理墙控 `fallback` 安全铁律与多品牌家电排障指南
- 📦 **[`docs/external-glb-contract.md`](docs/external-glb-contract.md)**：外部 Blender / Sweet Home 3D `.glb` 模型接入 `ha3dHome` 元数据契约
- 📐 **[`schemas/floorplan.schema.json`](schemas/floorplan.schema.json)**：声明式户型 JSON Schema 规范（含 v1.2 简写字段）

---

## 常用 CLI 速查

```bash
# 0. 探测本机 HA 安装方案与零环境自举状态（Git / Node / 剪贴板 / 浏览器工具）
node skills/ha-3d-floorplan/scripts/detect-host-env.mjs --json

# 1. 编译户型：自动修复小偏差并弹开离线 2D+3D 浏览器预览页
node skills/ha-3d-floorplan/scripts/compile.mjs floorplan.json --out-dir ./build --stem my-home --auto-fix --open-preview

# 2. 按单个房间打增量补丁并刷新 2D+3D 预览（不丢其他房间）
node skills/ha-3d-floorplan/scripts/patch-floorplan.mjs floorplan.json --patch-json '{"room_furniture":{"master":[{"preset":"wardrobe_full","against":"E"}]}}' --compile --auto-fix --out-dir ./build --stem my-home --open-preview

# 3. 离线实体清单去噪并自动生成带墙控 fallback 的 bindings.local.json
node skills/ha-3d-floorplan/scripts/analyze-entities.mjs entities.local.json --floorplan floorplan.json --out-bindings ./bindings.local.json --out-md ./build/entity-guide.md

# 4. 防缓存打包、生成新手 3 步指南并自动把卡片配置复制到系统剪贴板
node skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs --glb ./build/my-home.<hash8>.glb --bindings ./bindings.local.json --title "我的三维家" --out-dir ./ha-deploy-bundle --copy-card-yaml

# 5. 开发构建与全量自动化门禁
npm run build && npm test && npm run test:e2e && npm run check:privacy
```

---

## 开源协议
全仓源码、37 款原创参数化家具/定制柜/家电生成器与样板户型均采用 [MIT License](LICENSE)。
