# Home Assistant 从 0 到 1 安装与避坑实战指南

如果你还没装过 Home Assistant（简称 HA），先运行仓库自带的零依赖环境探测脚本看看你手头电脑或 NAS 最适合哪条路：

```bash
node skills/ha-3d-floorplan/scripts/detect-host-env.mjs
```

---

## 一、首选方案：HAOS 官方系统虚拟机（强制桥接网络 Bridged）

不管你手头是 Mac、Windows 电脑、PVE 软路由还是百元级 N100 小主机，**90% 的家庭用户都应首选安装 HAOS（Home Assistant Operating System）虚拟机或小主机直刷**，而且虚拟机网卡**必须设为桥接模式（Bridged）**。

### 为什么首选 HAOS + 桥接网络？
1. **自带完整 Supervisor 与加载项商店（Add-on Store）**：装 Mosquitto MQTT、Zigbee2MQTT、Matter Server、Samba 文件共享、Tailscale 异地组网全是在网页点一下安装，不用手敲 Linux 命令行。
2. **内置每日自动加密全量备份**：系统、插件、历史状态一键打包备份，换电脑 5 分钟完整迁回。
3. **局域网设备自动发现成功率高出一大截**：米家本地网关、美的局域网家电、海尔智家、Apple HomeKit 全靠局域网 mDNS / UDP 多播广播发现设备。**桥接网络（Bridged）** 让虚拟机直接从家里路由器领一个同网段独立 IP，广播包畅通无阻；一旦误选默认的 NAT / 共享网络，十有八九搜不到家里的设备。
4. **官方一键升级**：网页端提示有新版点一下即可平滑升级，失败自动回滚。

### 各平台安装要点
- **macOS（Apple Silicon M1~M4 / Intel）**：
  1. 安装免费开源的 **UTM**（或 VMware Fusion）；
  2. 从 HA 官网下载对应架构镜像（M 系列芯片下 `aarch64` `.qcow2` / `.utm`，Intel 下 `x86_64`）；
  3. 分配 `2 核 CPU + 4 GB 内存 + 32 GB 磁盘`，开启 **UEFI 启动**；
  4. **网络设置必改**：把默认 `Shared Network (NAT)` 改为 **`Bridged (Advanced)`**，绑定当前正在联网的 Wi-Fi 或有线网卡。
- **Windows 10 / 11**：
  1. 使用 **VMware Workstation Player**、**VirtualBox** 或系统自带 **Hyper-V**；
  2. 导入官方 `haos_ova-x86_64` 镜像（`.vmdk` / `.vdi` / `.vhdx`），务必勾选 **EFI / UEFI 固件**（Hyper-V 选第 2 代虚拟机并关闭“安全启动 Secure Boot”）；
  3. **网络设置必改**：VirtualBox / VMware 选 **桥接网卡（Bridged Adapter）**；Hyper-V 先在“虚拟交换机管理器”新建一个绑定物理网卡的 **外部网络（External Switch）** 再挂给虚拟机。
- **长期 24 小时运行建议（闲置 PC / N100 小主机 / PVE）**：
  - 主力笔记本合盖休眠后 HA 会跟着停摆。试用满意后，推荐用一台低功耗小主机直刷 HAOS 或装在 PVE（`vmbr0` 桥接）里 24 小时常驻，备份文件一键就能从笔记本恢复过去。

---

## 二、备选方案：Linux 宿主机 / 群晖 / 威联通 NAS 跑 Docker HA Core

> [!WARNING]
> **醒目劝退红线：严禁新手在 Windows 或 macOS 的 Docker Desktop 里跑 HA Core！**
> Windows（WSL2）和 macOS 的 Docker Desktop 本质上隔了一层轻量虚拟机 NAT，在上面写 `network_mode: host` **并不会**真正穿透宿主机物理局域网！这会直接导致局域网设备广播发现失效（扫不到 HomeKit / 米家局域网设备），而且 Docker 版 HA Core 没有加载项商店（Add-ons），也没有原生全量系统备份。Windows 和 Mac 用户请直接走上面的 HAOS 虚拟机方案。

只有当你手头已经有 24 小时开机的 **原生 Linux 服务器、群晖（Synology DSM）或威联通（QNAP QTS）NAS**，且内存不足以再开一台 4GB 虚拟机时，才推荐用原生 Linux Docker 部署 HA Core，并且**必须开启 `network_mode: host`**。

### 标准 `docker-compose.yml`（强制 `host` 网络）

```yaml
services:
  homeassistant:
    container_name: homeassistant
    image: ghcr.io/home-assistant/home-assistant:stable
    restart: unless-stopped
    network_mode: host
    privileged: false
    environment:
      - TZ=Asia/Shanghai
    volumes:
      - ./ha-config:/config
      - /etc/localtime:/etc/localtime:ro
```

启动后浏览器直接访问 `http://<NAS或Linux主机局域网IP>:8123` 即可初始化（注意 `network_mode: host` 下不需要写 `ports: 8123:8123`，写了反而无效）。

### 无 Supervisor 场景手动安装 HACS 与自定义卡片路径
Docker 版 HA Core 没有 Add-on 商店，安装 HACS 或本仓库 3D 卡片的标准目录对应关系如下：
1. **手动装 HACS**：进入容器或宿主机映射的 `./ha-config` 目录，执行官方一键脚本 `wget -O - https://get.hacs.xyz | bash -`，它会自动解压到 `/config/custom_components/hacs`，重启 HA 容器后即可在「设置 → 设备与服务 → 添加集成」搜到 HACS。装好 HACS 后，可在 `HACS → 右上角菜单 → 自定义存储库` 添加 `https://github.com/leidao/ha-3d-floorplan`（类别选 `Dashboard`）一键安装前端卡片。
2. **零 HACS 直接挂载本仓 3D 卡片**：甚至无需先装 HACS，直接从 [GitHub Release 直链](https://github.com/leidao/ha-3d-floorplan/releases/latest/download/ha-3d-home-card.js) 下载单文件 `ha-3d-home-card.js`（或使用 `pack-ha-deploy.mjs` 打包好的部署目录）放进 `./ha-config/www/ha-3d-home/`（在浏览器里自动映射为 `/local/ha-3d-home/`），按部署包里的指引注册一条前端资源即可。

---

## 三、实战运维与远程访问四大避坑清单

### 1. 只留单一桥接网卡 + 固定 IP + 可靠上游 DNS
- **切忌给虚拟机同时挂“一张 NAT 网卡 + 一张桥接网卡”**：双网卡双默认网关会导致 HA Supervisor 路由混乱、频繁报网络健康警告。**只留唯一一张桥接网卡**即可。
- 在路由器后台给 HA 的 MAC 地址绑定**静态 DHCP 固定 IP**，或者在 HA「设置 → 系统 → 网络」里设为固定 IP，并把 DNS 设为 `路由器网关IP` + 可靠公共 DNS（如 `223.5.5.5` 或 `119.29.29.29`），避免运营商失效 DHCP DNS 导致拉取 HACS / 集成时 TLS 握手超时。
- **HA 终端 DNS 一键自检命令**：若遇到商店刷不出来或更新报错，在 HA 终端（或宿主机）运行下面两行确认 A（IPv4）与 AAAA（IPv6）解析畅通：
  ```bash
  nslookup _checkdns.home-assistant.io
  nslookup _checkdns.home-assistant.io 223.5.5.5
  ```

### 2. 开启每日自动加密备份，并把副本存到宿主机之外
- 在 HA「设置 → 系统 → 备份」配置**每日自动备份**并保存好加密密码。
- **重要提醒**：本工具生成的 `floorplan.json`、`floorplan.<hash8>.glb` 与 `/config/www/ha-3d-home/` 只是前端 3D 户型卡片资源，**备份前端文件不能代替 HA 全量系统备份**。务必通过 Samba / NAS 挂载或定期下载，把 HA 的 `.tar` 备份包另存一份到跑虚拟机的电脑硬盘之外，防止硬盘损坏一锅端。

### 3. 在外网安全控制家里 HA 的四种方式对比

| 方案 | 推荐度 | 配置难度 | 安全性与特点 |
| :--- | :---: | :---: | :--- |
| **局域网直连** | 日常基础 | 零配置 | 在家连同一 Wi-Fi 访问 `http://homeassistant.local:8123`，最快最稳。 |
| **Tailscale / WireGuard 异地组网** | **强烈主推** | 低（装加载项登录即可） | **零公网端口暴露**，无需公网 IP 和备案域名，在外面打开手机组网开关就像在家一样秒开 3D 户型。 |
| **Home Assistant Cloud (Nabu Casa)** | 省心备选 | 极低 | 官方付费加密中继，顺带原生打通语音助手，无需折腾网络。 |
| **公网 IP / DDNS + 反向代理 HTTPS** | 仅限老手 | 高 | 必须配有效 TLS 证书、强密码与双因素认证（2FA），严禁把明文 HTTP 8123 直接映射到公网！ |

> [!IMPORTANT]
> **公网反代特别安全警告**：Home Assistant 的 `/local/` 静态目录（对应磁盘 `/config/www/`）在设计上**不经过 HA 登录鉴权**，任何知道完整 URL 的人都能直接下载该静态文件。如果你把 HA 暴露到了公网，**请务必保留本编译器默认生成的 `floorplan.<hash8>.glb` 随机内容哈希文件名**（或用 `pack-ha-deploy.mjs` 自动生成的哈希路径），切勿手动改名为 `home.glb` 这种一猜就中的固定文件名，防止公网爬虫盲扫泄露家庭户型结构。
