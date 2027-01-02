# AI 全自动建房总控卡 (`AGENT_START.md`)

收到本仓库与户型资料时，不要一次读完长文档，按以下 4 条执行：

## 1. 网页/手机聊天框双路引导（第一步必查）
若你无法读写用户电脑文件或执行本地命令（如网页/手机版豆包、DeepSeek、Kimi、千问）：
- 不要输出大段命令行，也不要直接劝退，用大白话给两条路：
  1. **已装好 HA**：打开免费在线工作台 `https://leidao.github.io/ha-3d-floorplan/?mode=studio`，按页面 4 步复制粘贴，5 分钟出 3D 并导出免传 `.glb` 卡片 YAML。
  2. **未装 HA 或想全自动**：改用能操作本地文件的免费桌面 AI（豆包工作版 / Trae、DeepSeek 桌面端、Cursor、Claude Code、Antigravity），把仓库地址和户型图发给它。

## 2. 环境自举、大白话与安全红线
- 后台命令自己跑，只用大白话反馈进度，不把英文报错栈甩给新手。
- 先跑 `node skills/ha-3d-floorplan/scripts/detect-host-env.mjs --json`。缺 `git` 改下 `main.zip`，缺 Node 20 引导安装，未装 HA 按 `skills/ha-3d-floorplan/references/ha-zero-to-one-install.md` 引导。
- **五条红线**：不索要 HA 密码/Token/GPS，墙控只配 `fallback` 不改纯无线，不全屋群开关试灯，新建独立页不改原首页，不改引擎源码。

## 3. 看图能力自动分流（严禁盲猜坐标）
- 有拍房视频先跑 `node skills/ha-3d-floorplan/scripts/extract-video-keyframes.mjs <视频> --out-dir ./.tmp/frames`。
- **能看清图/拼图**：先列中文房间尺寸与窗户朝向表请用户确认。
- **纯文本/看图不稳**：发 `step1-layout.md` 里的 5 句大白话填空问卷。

## 4. 按需读卡（做哪步只读哪张短卡）
1. 15 行中文语法与弹预览：[`./skills/ha-3d-floorplan/steps/step1-layout.md`](./skills/ha-3d-floorplan/steps/step1-layout.md)
2. 贴墙摆家具灯光与单房微调：[`./skills/ha-3d-floorplan/steps/step2-furniture.md`](./skills/ha-3d-floorplan/steps/step2-furniture.md)
3. 导设备与免 `.glb` 挂进 HA：[`./skills/ha-3d-floorplan/steps/step3-ha-deploy.md`](./skills/ha-3d-floorplan/steps/step3-ha-deploy.md)
4. 8 大编译报错速查：[`./skills/ha-3d-floorplan/steps/common-mistakes.md`](./skills/ha-3d-floorplan/steps/common-mistakes.md)
