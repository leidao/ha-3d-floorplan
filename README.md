# HA 3D Floorplan (`ha-3d-floorplan`)

把你家的**户型图、全屋定制图或手机拍房视频**交给 AI Agent，2~3 轮大白话生成可实时控灯、调空调、拉窗帘、看晨昏日落光影的 **Home Assistant 暖米白 3D 交互户型卡片**。零 Token 隐私采集，零外部编译依赖，10 秒无痕回滚。

- 🌐 **在线 6×6 全矩阵 3D 交互样板间（6 套主流户型 × 6 套视觉主题，免安装即开即玩）**：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/)
- 🎨 **[六套中国主流户型模板与六套原创视觉主题实拍图鉴 (`docs/templates-gallery.md`)](docs/templates-gallery.md)**：48㎡ 单身公寓 → 142㎡ 四房大横厅一键选底稿
- 📦 **GitHub 开源仓库（支持 HACS Custom Repository）**：[`https://github.com/leidao/ha-3d-floorplan`](https://github.com/leidao/ha-3d-floorplan)
- ⬇️ **单文件卡片 Release 直链（`ha-3d-home-card.js`）**：[`https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js`](https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js)

![HA 3D Floorplan 暖米白三维交互样板间预览](https://raw.githubusercontent.com/leidao/ha-3d-floorplan/main/docs/assets/showroom-preview.png)

---

## 零门槛开始（任选一种）

### 入口 1：免装插件 —— 直接复制下面这段话发给你的 AI Agent
支持 Claude Code、Codex、Cursor、Antigravity、Windsurf、OpenClaw 等任意支持本地命令的 AI 助手。把户型图 / 定制柜图纸 / 手机走一圈拍的全屋视频随消息一起发给它即可：

```text
请克隆 https://github.com/leidao/ha-3d-floorplan 仓库，严格按照根目录 AGENT_START.md 的流程帮我生成我家的 3D 交互户型并挂载到 Home Assistant：
1. 先带我看 docs/templates-gallery.md 挑选最接近我家的户型底稿与喜欢的视觉主题（如暖米白或深邃流金），结合我发给你的户型图 / 定制图 / 全屋视频生成 2D 校验蓝图 preview.svg 让我确认布局尺寸；
2. 引导我用离线模板导出脱敏 HA 实体（不要向我索要 Token 或密码），自动过滤噪音实体并配好物理墙控 fallback；
3. 编译 3D 模型并用防缓存脚本打包，挂载到新建的独立测试仪表盘（不要改动我原有的默认首页）。
```

### 入口 2：一行命令安装跨 Agent Skill
```bash
npx skills add leidao/ha-3d-floorplan
```
（`skills/ha-3d-floorplan/` 内部 100% 仅使用 Node.js >= 20 原生内置模块，脱离仓库 `node_modules` 亦可独立编译 `.glb`、视频抽帧拼图、去噪实体与打包部署。）

### 入口 3：在线试玩 6×6 样板间 / HACS 一键安装卡片
- **浏览器直接打开在线 6×6 全矩阵样板间**：[`https://leidao.github.io/ha-3d-floorplan/`](https://leidao.github.io/ha-3d-floorplan/)（一键切换「48㎡ 单身公寓 / 68㎡ 极简两室 / 82㎡ 刚需两居 / 115㎡ 晴居三居 / 120㎡ L 厅三居 / 142㎡ 四房大横厅」× 6 套原创视觉主题，拖动 `00:00~24:00` 太阳时间轴实时体验三大 Tab）。
- **HACS 自定义仓库安装前端卡片**：在 Home Assistant `HACS -> 右上角菜单 -> 自定义存储库 (Custom repositories)` 填入 `https://github.com/leidao/ha-3d-floorplan`，类别选择 **Dashboard**（旧版 HACS 选 **Lovelace**），即可一键下载单文件 `ha-3d-home-card.js`；亦可直接从 [GitHub Release 直链](https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js) 下载单文件放入 `/config/www/`。
- **本地构建启动样板间**：
```bash
npm install && npm run build
node scripts/serve-static.mjs demo-dist 4173
# 浏览器打开 http://127.0.0.1:4173 试玩本地四套房样板间
```

---

## 核心亮点

- **6 套中国主流户型模板 + 37 款全屋定制/大家电预设**：内置 `48㎡` 单身公寓至 `142㎡` 改善大横厅四房共 6 套零错误开箱模板（详见 [`docs/templates-gallery.md`](docs/templates-gallery.md)）。同时支持平面户型图、全屋定制立面/彩平图与手机拍房视频（内置 `extract-video-keyframes.mjs` 零 npm/pip 依赖抽帧拼图）。内置 37 款原创 MIT 参数化低模预设（通顶玄关鞋柜、换鞋凳、餐边水吧柜、满墙电视柜、一门到顶衣柜、U 型橱柜+西厨岛台、飘窗茶席、`2.25m` 壁挂空调、圆柱立式空调、阳台洗烘塔等）。
- **前景外墙智能降矮 + `256×256` 程序化微质感纹理 + 高度场软光影引擎**：默认清爽高角俯视一览无余，切换三维自由旋转时自动平滑降矮遮挡视线的前景外墙至 `0.42m` 橄榄暖灰封口基座，背面墙与室内墙保持完整立体；运行时确定性生成 `256×256` 四边无缝微纹理（橡木错缝地板、微水泥颗粒、编织地毯、棉麻折痕），搭配高度场白名单柔和接触阴影、隔墙防漏光与 `190ms` 呼吸控灯，静止或切后台 Tab 时 **严格 0 `rAF` 空转**。
- **旗舰三 Tab 界面 + 6 套原创视觉主题 `<ha-3d-home-card>`**：
  - **三大保活 Tab（桌面居中胶囊导航 / 手机底部悬浮底栏）**：`3D 户型`（桌面黄金 64/36 双栏、圆形语义房间热点 2D 防碰撞、室内暖杏/室外浅草绿一体温湿度卡、5 项二次确认快捷场景）｜ `设备`（无搜索框清爽吸顶房间栏 + 状态筛选 + 右侧全高滑入 `控制 | 历史 SVG 曲线 | 设置收藏` 抽屉，手势防调光误触）｜ `能源`（严格按需显示：配置 `bindings.energy` 时展示总功率/日月电费、14 天用电柱状图与分设备排行；未配置时自动隐藏整页）；
  - **6 套一键切换原创 MIT 视觉主题**：`warm-ivory`（暖米白默认）、`midnight-gold`（深邃夜景流金）、`dusk-aurora`（暮紫星光）、`mint-fresh`（清新薄荷奶绿）、`obsidian-pro`（曜石黑控制台）、`glass-minimal`（极简清透白）及 `"auto"` 明暗自适应；
  - **物理墙控 `fallback` 防假死与按需健康提醒条**：墙上开关断电导致智能灯带 `unavailable` 时，无缝回退控制物理墙控供电并显示紧凑健康提醒直达排障；动态适配空调 `0.5℃ / 1℃` 步长与窗帘 `current_position` 真实到位回报。
- **防缓存独立部署与 10 秒回滚**：`pack-ha-deploy.mjs` 自动为所有 JS / GLB URL 注入 `?v=<hash8>` 指纹，彻底根治 HA 手机 App WebView 死缓存不刷新；新建独立仪表盘挂载，绝不污染原默认首页。

---

## 完整实战文档导航

- 🤖 **[`AGENT_START.md`](AGENT_START.md)**：AI Agent 全自动端到端执行手册（Phase 0 ~ Phase 4 + 后期一句话 5 秒增量热更）
- 🎨 **[`docs/templates-gallery.md`](docs/templates-gallery.md)**：6 套中国主流户型开箱模板（48㎡~142㎡）与 6 套原创视觉主题高清实拍图鉴
- 🏠 **[`docs/ha-zero-to-one-install.md`](docs/ha-zero-to-one-install.md)**：还没装 HA？HAOS 虚拟机（桥接网络）与 Linux/NAS Docker（`host` 模式）从 0 安装、DNS 自检、异机备份与 Tailscale 远程访问避坑指南
- 🔌 **[`docs/device-binding-guide.md`](docs/device-binding-guide.md)**：1,000+ 实体去噪、米家重新同步防删与房间错位确认、物理墙控 `fallback` 安全铁律、海尔重复空壳排障、美的空调步长与十大实战指南
- 📦 **[`docs/external-glb-contract.md`](docs/external-glb-contract.md)**：外部 Blender / Sweet Home 3D `.glb` 模型接入 `ha3dHome` 元数据契约、`cutHeight` 自动削顶与材质兼容边界
- 📐 **[`schemas/floorplan.schema.json`](schemas/floorplan.schema.json)**：声明式户型 JSON Schema 规范

---

## 常用 CLI 速查

```bash
# 0. 探测当前机器适合装哪种 Home Assistant
node skills/ha-3d-floorplan/scripts/detect-host-env.mjs

# 1. 从手机拍房视频抽取带时间戳角标的关键帧拼图
node skills/ha-3d-floorplan/scripts/extract-video-keyframes.mjs home-tour.mp4 --out-dir ./.tmp/frames

# 2. 校验户型拓扑并生成 2D 蓝图 preview.svg（第一阶段确认）
node skills/ha-3d-floorplan/scripts/compile.mjs floorplan.json --out-dir ./build --validate-only

# 3. 编译带 8 位内容哈希的 glTF 2.0 模型 my-home.<hash8>.glb
node skills/ha-3d-floorplan/scripts/compile.mjs floorplan.json --out-dir ./build --stem my-home

# 4. 离线实体清单去噪、自动推荐物理墙控 fallback 并输出三步归类表
node skills/ha-3d-floorplan/scripts/analyze-entities.mjs entities.local.json --out-md ./build/entity-guide.md

# 5. 打包带 ?v=<hash8> 防缓存指纹的 HA 部署包与 10 秒回滚脚本
node skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs --glb ./build/my-home.<hash8>.glb --bindings ./bindings.local.json --out-dir ./ha-deploy-bundle

# 6. 开发构建与全量自动化验证
npm run build         # 构建单文件卡片 dist/ha-3d-home-card.js 与在线样板间 demo-dist/
npm test              # 运行全套单测（含无 node_modules 临时目录断链实测与真视频抽帧实测）
npm run test:e2e      # 运行 Playwright 无头 Chromium WebGL E2E 测试
npm run check:privacy # 运行全仓隐私与 Git 提交邮箱安全扫描
```

---

## 开源协议
全仓源码、37 款原创参数化家具/定制柜/家电生成器与样板户型均采用 [MIT License](LICENSE)。
