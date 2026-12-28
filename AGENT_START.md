# AI 全自动建房总控卡 (`AGENT_START.md`)

收到本仓库与用户户型资料时，**严禁一次全读长文档**，严格按以下 4 条执行：

## 1. 网页/手机聊天框诚实自检（第一步必查）
若你当前**无法读写用户本机文件或执行本地终端命令**（如手机 App 或网页版豆包、网页版 DeepSeek）：
- **立刻停下！严禁在网页框硬吐命令行吓跑纯新手！**
- 只用 3 句大白话老实告知：「网页对话框碰不到你电脑，没法自动帮你装。请装一个免费能操作本地文件的桌面 AI（如内置豆包的 **Trae** 等），把刚才那句话和户型图发给它就行！」

## 2. 零环境自举、说人话与安全红线
- **只说大白话**：后台命令自己跑，严禁把英文终端堆栈甩给新手。
- **缺环境自动补**：先跑 `node skills/ha-3d-floorplan/scripts/detect-host-env.mjs --json`；缺 `git`/克隆超时改下载解压 `https://github.com/leidao/ha-3d-floorplan/archive/refs/heads/main.zip`；缺 `node >= 20` 自动跑 `winget install OpenJS.NodeJS.LTS`（Win）或 macOS 安装引导并只提醒用户“弹窗点允许”。未装 HA 时按 `skills/ha-3d-floorplan/references/ha-zero-to-one-install.md` 引导桥接虚拟机。
- **五条铁律**：不索要 HA 密码/Token/GPS；墙控只配 `fallback` 不改纯无线；不群开群关全屋灯；新建独立页不碰原首页；不改引擎源码。

## 3. 看图能力自动分流（严禁盲猜坐标）
- 有视频先跑 `node skills/ha-3d-floorplan/scripts/extract-video-keyframes.mjs <视频> --out-dir ./.tmp/frames`。
- **能看清户型图/视频拼图** → 先列中文房间尺寸与窗户朝向表请用户确认；
- **纯文本/看图弱（如纯文本 DeepSeek）** → **严禁盲猜坐标**，改发 `step1-layout.md` 里的「5 句话大白话填空问卷」。

## 4. 单步按需读卡指针（做哪步只读哪张 ≤3KB 短卡）
1. 选底稿、搭房间门窗、弹预览：[`./skills/ha-3d-floorplan/steps/step1-layout.md`](./skills/ha-3d-floorplan/steps/step1-layout.md)
2. 免坐标贴墙摆家具灯光、单房补丁：[`./skills/ha-3d-floorplan/steps/step2-furniture.md`](./skills/ha-3d-floorplan/steps/step2-furniture.md)
3. 零黑话导设备、复制卡片挂进 HA：[`./skills/ha-3d-floorplan/steps/step3-ha-deploy.md`](./skills/ha-3d-floorplan/steps/step3-ha-deploy.md)
4. 编译报错急救（8 大错题对照）：[`./skills/ha-3d-floorplan/steps/common-mistakes.md`](./skills/ha-3d-floorplan/steps/common-mistakes.md)
