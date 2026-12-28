#!/usr/bin/env node
/**
 * Zero-dependency read-only host environment & zero-env bootstrap detector.
 * Detects:
 *   1. OS family (macOS / Windows / Linux / Synology DSM / QNAP QTS / Proxmox VE), CPU arch, RAM & hypervisors.
 *   2. Zero-env bootstrap readiness (`bootstrap`): `git` availability + GitHub zip fallback URL/command,
 *      `node` version + OS auto-install command, system clipboard tool (`pbcopy`/`clip`/`wl-copy`/`xclip`),
 *      and system browser opener (`open`/`cmd /c start`/`xdg-open`).
 * Collects ZERO personal identifiers (no hostname, username, MAC, or IP).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_FALLBACK_ZIP_URL = 'https://github.com/leidao/ha-3d-floorplan/archive/refs/heads/main.zip';

function commandExists(cmd, customEnv = process.env) {
  const isWin = process.platform === 'win32';
  const checker = isWin ? 'where' : 'which';
  const extraPaths = isWin
    ? []
    : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const envPath = [customEnv.PATH || '', ...extraPaths].filter(Boolean).join(path.delimiter);
  try {
    execFileSync(checker, [cmd], {
      env: { ...customEnv, PATH: envPath },
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500
    });
    return true;
  } catch {
    return false;
  }
}

function detectLinuxVariant() {
  if (fs.existsSync('/etc/pve') || commandExists('qm')) {
    return 'proxmox-ve';
  }
  if (fs.existsSync('/etc/synoinfo.conf') || fs.existsSync('/etc.defaults/VERSION')) {
    return 'synology-nas';
  }
  if (fs.existsSync('/etc/config/qpkg.conf')) {
    return 'qnap-nas';
  }
  return 'linux';
}

function detectBootstrapReadiness(platform, overrides = null) {
  const hasTool = (name) => {
    if (overrides?.tools && Object.hasOwn(overrides.tools, name)) {
      return Boolean(overrides.tools[name]);
    }
    return commandExists(name);
  };

  const gitAvailable = overrides?.gitAvailable ?? hasTool('git');
  const rawNodeVer = String(overrides?.nodeVersion || process.versions.node || '0.0.0').replace(/^v/i, '');
  const nodeMajor = Number.parseInt(rawNodeVer.split('.')[0], 10) || 0;

  let nodeInstallCommand;
  if (platform === 'win32') {
    nodeInstallCommand =
      'winget install OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements';
  } else if (platform === 'darwin') {
    nodeInstallCommand = hasTool('brew')
      ? 'brew install node@22'
      : 'curl -fsSL -L https://nodejs.org/dist/v22.14.0/node-v22.14.0.pkg -o /tmp/nodejs-lts.pkg && open /tmp/nodejs-lts.pkg';
  } else {
    nodeInstallCommand =
      'curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs';
  }

  const fallbackDownloadCmd =
    platform === 'win32'
      ? `powershell -NoProfile -Command "Invoke-WebRequest -Uri '${REPO_FALLBACK_ZIP_URL}' -OutFile ha-3d-floorplan.zip; Expand-Archive -Force ha-3d-floorplan.zip ."`
      : `curl -fsSL -L ${REPO_FALLBACK_ZIP_URL} -o ha-3d-floorplan.zip && unzip -q -o ha-3d-floorplan.zip`;

  let clipboardTool = null;
  if (platform === 'darwin') {
    if (hasTool('pbcopy')) clipboardTool = 'pbcopy';
  } else if (platform === 'win32') {
    if (overrides?.tools ? hasTool('clip') : true) clipboardTool = 'clip';
  } else {
    for (const cand of ['wl-copy', 'xclip', 'xsel', 'pbcopy']) {
      if (hasTool(cand)) {
        clipboardTool = cand;
        break;
      }
    }
  }

  let browserOpener = null;
  if (platform === 'darwin') {
    if (overrides?.tools ? hasTool('open') : fs.existsSync('/usr/bin/open') || hasTool('open')) {
      browserOpener = 'open';
    }
  } else if (platform === 'win32') {
    browserOpener = 'rundll32.exe';
  } else if (hasTool('xdg-open')) {
    browserOpener = 'xdg-open';
  }

  return {
    git: {
      available: gitAvailable,
      fallbackZipUrl: REPO_FALLBACK_ZIP_URL,
      fallbackDownloadCommand: fallbackDownloadCmd
    },
    node: {
      version: rawNodeVer,
      major: nodeMajor,
      minimumRequired: '>=20.0.0',
      meetsMinimum: nodeMajor >= 20,
      installCommand: nodeInstallCommand
    },
    clipboard: {
      available: Boolean(clipboardTool),
      tool: clipboardTool
    },
    browserOpener: {
      available: Boolean(browserOpener),
      tool: browserOpener
    }
  };
}

export function detectHostEnvironment(overrides = null) {
  const platform = overrides?.platform || process.platform;
  const arch = overrides?.arch || process.arch;
  const totalMemGb = overrides?.totalMemGb ?? Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10;
  const cpuCores = overrides?.cpuCores ?? (os.cpus()?.length || 1);

  let osFamily = 'unknown';
  if (platform === 'darwin') osFamily = 'macos';
  else if (platform === 'win32') osFamily = 'windows';
  else if (platform === 'linux') osFamily = overrides?.linuxVariant || detectLinuxVariant();

  const runtimes = overrides?.runtimes ?? {
    utm: platform === 'darwin' && (fs.existsSync('/Applications/UTM.app') || commandExists('utmctl')),
    virtualbox:
      commandExists('VBoxManage') ||
      (platform === 'darwin' && fs.existsSync('/Applications/VirtualBox.app')) ||
      (platform === 'win32' && fs.existsSync('C:\\Program Files\\Oracle\\VirtualBox\\VBoxManage.exe')),
    vmware:
      commandExists('vmrun') ||
      (platform === 'darwin' && fs.existsSync('/Applications/VMware Fusion.app')) ||
      (platform === 'win32' && fs.existsSync('C:\\Program Files (x86)\\VMware\\VMware Workstation\\vmrun.exe')),
    parallels: platform === 'darwin' && fs.existsSync('/Applications/Parallels Desktop.app'),
    hyperv: platform === 'win32' && commandExists('vmconnect'),
    proxmox: osFamily === 'proxmox-ve',
    kvmLibvirt: platform === 'linux' && commandExists('virsh'),
    docker: commandExists('docker')
  };

  const bootstrap = detectBootstrapReadiness(platform, overrides);
  const warnings = [];
  let primaryRoute;
  let fallbackRoute = null;

  if (osFamily === 'macos') {
    const preferredVm = runtimes.utm
      ? 'UTM'
      : runtimes.vmware
        ? 'VMware Fusion'
        : runtimes.parallels
          ? 'Parallels Desktop'
          : 'UTM (免费开源，支持 Apple Silicon arm64 与 Intel x64)';

    primaryRoute = {
      method: 'haos-vm',
      hypervisor: preferredVm,
      imageArch: arch === 'arm64' ? 'haos_ova-aarch64.qcow2 / .utm' : 'haos_ova-x86_64.vmdk / .qcow2',
      networkMode: 'Bridged (桥接网卡，切勿使用共享 NAT 模式)',
      recommendedSpecs: '2 核 CPU / 4 GB 内存 / 32 GB 磁盘',
      reasons: [
        '自带完整 Supervisor、加载项商店与官方一键升级',
        '内置每日自动全量加密备份',
        '桥接网络下局域网 mDNS / 广播自动发现米家、美的、海尔等智能设备成功率远高于 NAT'
      ]
    };

    if (runtimes.docker) {
      warnings.push(
        '检测到本机装有 macOS Docker：严禁新手用 macOS Docker Desktop 部署 HA Core！其虚拟层 NAT 会阻断局域网设备广播发现，且缺少 Supervisor 加载项商店与原生全量备份。'
      );
    }
  } else if (osFamily === 'windows') {
    const preferredVm = runtimes.vmware
      ? 'VMware Workstation'
      : runtimes.virtualbox
        ? 'VirtualBox'
        : runtimes.hyperv
          ? 'Hyper-V (需配置外部虚拟交换机 External Switch)'
          : 'VirtualBox 或 VMware Workstation Player';

    primaryRoute = {
      method: 'haos-vm',
      hypervisor: preferredVm,
      imageArch: 'haos_ova-x86_64 (.vdi / .vmdk / .vhdx)',
      networkMode: 'Bridged Adapter (桥接物理网卡，仅保留单一桥接网卡)',
      recommendedSpecs: '2 核 CPU / 4 GB 内存 / 32 GB 磁盘',
      reasons: [
        '自带完整 Supervisor、加载项商店与每日加密备份',
        '桥接网卡直接拿路由器同网段 IP，mDNS 自动发现智能家居设备零阻碍'
      ]
    };

    warnings.push(
      '切勿在 Windows Docker Desktop / WSL2 中跑 HA Core：WSL2 虚拟 NAT 阻断局域网广播发现，且无加载项商店与全量自动备份。若机器并非 24 小时开机，长期建议迁移至百元级 N100 小主机直刷 HAOS。'
    );
  } else if (osFamily === 'proxmox-ve') {
    primaryRoute = {
      method: 'haos-vm',
      hypervisor: 'Proxmox VE (KVM/QEMU)',
      imageArch: arch === 'arm64' ? 'haos_ova-aarch64.qcow2' : 'haos_ova-x86_64.qcow2',
      networkMode: 'Bridged (vmbr0 单一桥接网卡)',
      recommendedSpecs: '2 核 CPU / 4 GB 内存 / 32 GB 磁盘 (OVMF UEFI 启动)',
      reasons: ['PVE + HAOS 桥接虚拟机是 7x24 小时家庭智能中枢的黄金组合']
    };
  } else if (osFamily === 'synology-nas' || osFamily === 'qnap-nas') {
    primaryRoute = {
      method: 'haos-vm',
      hypervisor: osFamily === 'synology-nas' ? '群晖 Virtual Machine Manager (VMM)' : '威联通 Virtualization Station',
      imageArch: 'haos_ova-x86_64.ova',
      networkMode: 'Bridged (桥接局域网虚拟交换机)',
      recommendedSpecs: '2 核 CPU / 4 GB 内存 / 32 GB 磁盘',
      reasons: ['具备完整 Supervisor 与自动备份，需 NAS 内存 >= 8GB 体验更佳']
    };
    fallbackRoute = {
      method: 'docker-ha-core',
      runtime: 'Linux Native Docker (Container Manager / Container Station)',
      networkMode: 'network_mode: host (强制 Host 网络，严禁 bridge 端口映射)',
      notes: '内存紧张 (<= 4GB) 或不支持虚拟机时的轻量备选；需手动将 HACS 解压到 /config/custom_components/hacs 并自行规划 /config 定期异机备份。'
    };
  } else {
    primaryRoute = {
      method: runtimes.kvmLibvirt ? 'haos-vm' : 'haos-baremetal-or-vm',
      hypervisor: runtimes.kvmLibvirt ? 'KVM / libvirt (Bridged)' : '闲置小主机直刷 HAOS 镜像或 KVM 桥接虚拟机',
      imageArch: arch === 'arm64' ? 'haos_generic-aarch64' : 'haos_generic-x86-64',
      networkMode: 'Bridged / 物理网口直连',
      recommendedSpecs: '2 核 CPU / 4 GB 内存 / 32 GB 磁盘',
      reasons: ['完整 Supervisor + 自动备份 + 局域网原生广播发现']
    };
    if (runtimes.docker) {
      fallbackRoute = {
        method: 'docker-ha-core',
        runtime: 'Linux Native Docker Compose',
        networkMode: 'network_mode: host (强制 Host 模式共享宿主机局域网栈)',
        notes: '若该 Linux 主机还跑了其他服务不想独占重装，可用 Docker Compose (network_mode: host) 跑 HA Core。'
      };
    }
  }

  if (totalMemGb > 0 && totalMemGb < 4) {
    warnings.push(`当前机器总内存约 ${totalMemGb} GB，若在同一台机器开 HAOS 虚拟机可能偏紧，可将虚拟机内存设为 2GB 或在纯 Linux/NAS 上改用 Docker HA Core (network_mode: host)。`);
  }

  return {
    schema: 'ha-3d-floorplan-host-env/1.0',
    host: {
      osFamily,
      platform,
      arch,
      cpuCores,
      totalMemGb
    },
    bootstrap,
    detectedRuntimes: runtimes,
    primaryRoute,
    fallbackRoute,
    warnings,
    docGuide: 'references/ha-zero-to-one-install.md'
  };
}

function runCli() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const result = detectHostEnvironment();

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(`[detect-host-env] 系统: ${result.host.osFamily} (${result.host.arch}, ${result.host.cpuCores} 核, ${result.host.totalMemGb} GB 内存)`);
  console.log(
    `[零环境自检] Node v${result.bootstrap.node.version} (${result.bootstrap.node.meetsMinimum ? '满足 >=20' : '需升级: ' + result.bootstrap.node.installCommand}) · Git: ${result.bootstrap.git.available ? '可用' : '未装 (走 zip 直链)'} · 剪贴板: ${result.bootstrap.clipboard.tool || '无'} · 浏览器启动: ${result.bootstrap.browserOpener.tool || '无'}`
  );
  console.log(`[推荐首选方案] ${result.primaryRoute.method} — ${result.primaryRoute.hypervisor}`);
  console.log(`  - 镜像类型: ${result.primaryRoute.imageArch}`);
  console.log(`  - 网络模式: ${result.primaryRoute.networkMode}`);
  if (result.fallbackRoute) {
    console.log(`[备选方案] ${result.fallbackRoute.method} (${result.fallbackRoute.networkMode})`);
  }
  for (const w of result.warnings) {
    console.log(`[避坑提示] ${w}`);
  }
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
