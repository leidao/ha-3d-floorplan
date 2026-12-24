#!/usr/bin/env node
/**
 * Zero-npm/pip-dependency home walkthrough video keyframe extractor & contact-sheet builder.
 *
 * Dual native backends + zero-install Windows browser fallback:
 *   - Backend A (`ffmpeg` + `ffprobe`): used automatically when ffmpeg is in PATH.
 *   - Backend B (macOS `/usr/bin/swift` AVFoundation + CoreGraphics + ImageIO): zero-install native
 *     backend on macOS; honors `appliesPreferredTrackTransform = true` for portrait iPhone .mov/.mp4,
 *     scores scene-change deltas, stamps `#01 00:02.4` badges, and renders `keyframes-contact-sheet.jpg`.
 *   - Backend C (Windows / bare host fallback): prints one-line `winget install Gyan.FFmpeg` hint
 *     and writes an offline local HTML5 `<video>`+`<canvas>` extractor (`browser-video-extractor.html`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

function findBinary(name) {
  const isWin = process.platform === 'win32';
  const extraDirs = isWin
    ? []
    : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
  const pathDirs = [...(process.env.PATH || '').split(path.delimiter), ...extraDirs].filter(Boolean);
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];

  for (const dir of pathDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // Ignore inaccessible PATH entries
      }
    }
  }
  return null;
}

const SWIFT_EXTRACTOR_SOURCE = `
import Foundation
import AVFoundation
import CoreGraphics
import CoreText
import ImageIO

let args = CommandLine.arguments
guard args.count >= 5 else {
  fputs("Usage: swift - <videoPath> <outDir> <maxFrames> <cols>\\n", stderr)
  exit(2)
}

let videoPath = args[1]
let outDir = args[2]
let maxFrames = max(1, min(36, Int(args[3]) ?? 12))
let gridCols = max(2, min(6, Int(args[4]) ?? 3))

let videoURL = URL(fileURLWithPath: videoPath)
let asset = AVURLAsset(url: videoURL)
let rawDuration = CMTimeGetSeconds(asset.duration)
let duration = (rawDuration.isFinite && rawDuration > 0) ? rawDuration : 1.0

let generator = AVAssetImageGenerator(asset: asset)
generator.appliesPreferredTrackTransform = true
generator.requestedTimeToleranceBefore = CMTime(seconds: 0.04, preferredTimescale: 600)
generator.requestedTimeToleranceAfter = CMTime(seconds: 0.04, preferredTimescale: 600)
generator.maximumSize = CGSize(width: 1280, height: 1280)

func downsampleThumb(_ img: CGImage) -> [UInt8] {
  let tw = 24, th = 24
  var buf = [UInt8](repeating: 0, count: tw * th * 4)
  let cs = CGColorSpaceCreateDeviceRGB()
  if let ctx = CGContext(
    data: &buf,
    width: tw,
    height: th,
    bitsPerComponent: 8,
    bytesPerRow: tw * 4,
    space: cs,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) {
    ctx.interpolationQuality = .low
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: tw, height: th))
  }
  return buf
}

func thumbDiff(_ a: [UInt8], _ b: [UInt8]) -> Double {
  guard a.count == b.count && !a.isEmpty else { return 1.0 }
  var sum: Double = 0
  let pixels = a.count / 4
  for i in 0..<pixels {
    let o = i * 4
    sum += abs(Double(a[o]) - Double(b[o]))
    sum += abs(Double(a[o + 1]) - Double(b[o + 1]))
    sum += abs(Double(a[o + 2]) - Double(b[o + 2]))
  }
  return sum / (Double(pixels) * 3.0 * 255.0)
}

func saveJpeg(_ image: CGImage, to url: URL, quality: Double = 0.86) -> Bool {
  guard let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.jpeg" as CFString, 1, nil) else {
    return false
  }
  let opts: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
  CGImageDestinationAddImage(dest, image, opts as CFDictionary)
  return CGImageDestinationFinalize(dest)
}

func formatTimestamp(_ sec: Double) -> String {
  let mins = Int(sec) / 60
  let rem = sec - Double(mins * 60)
  return String(format: "%02d:%04.1f", mins, rem)
}

func stampBadge(on image: CGImage, text: String) -> CGImage {
  let w = image.width
  let h = image.height
  let cs = CGColorSpaceCreateDeviceRGB()
  guard let ctx = CGContext(
    data: nil,
    width: w,
    height: h,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: cs,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else {
    return image
  }

  ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))

  let fontSize = max(14.0, min(28.0, Double(w) * 0.036))
  let font = CTFontCreateWithName("Helvetica-Bold" as CFString, CGFloat(fontSize), nil)
  let attrs: [NSAttributedString.Key: Any] = [
    NSAttributedString.Key(kCTFontAttributeName as String): font,
    NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: 1.0, green: 0.98, blue: 0.94, alpha: 1.0)
  ]
  let attrStr = NSAttributedString(string: text, attributes: attrs)
  let line = CTLineCreateWithAttributedString(attrStr)
  let bounds = CTLineGetBoundsWithOptions(line, [])

  let padX: CGFloat = 10
  let padY: CGFloat = 6
  let boxW = bounds.width + padX * 2
  let boxH = CGFloat(fontSize) + padY * 2
  let boxX: CGFloat = 12
  let boxY: CGFloat = CGFloat(h) - boxH - 12

  ctx.setFillColor(red: 0.16, green: 0.14, blue: 0.12, alpha: 0.78)
  let pill = CGPath(roundedRect: CGRect(x: boxX, y: boxY, width: boxW, height: boxH), cornerWidth: 8, cornerHeight: 8, transform: nil)
  ctx.addPath(pill)
  ctx.fillPath()

  ctx.textPosition = CGPoint(x: boxX + padX, y: boxY + padY + CGFloat(fontSize) * 0.14)
  CTLineDraw(line, ctx)

  return ctx.makeImage() ?? image
}

// Sample candidate frames across video timeline
let candidateCount = min(64, max(maxFrames * 3, Int(ceil(duration * 4.0))))
struct Candidate {
  let timeSec: Double
  let image: CGImage
  let thumb: [UInt8]
  var score: Double
}

var candidates: [Candidate] = []
let usableEnd = max(0.0, duration - 0.06)

for i in 0..<candidateCount {
  let t = candidateCount == 1 ? 0.0 : (usableEnd * Double(i)) / Double(candidateCount - 1)
  let cm = CMTime(seconds: t, preferredTimescale: 600)
  var actual = CMTime.zero
  if let cg = try? generator.copyCGImage(at: cm, actualTime: &actual) {
    let actualSec = CMTimeGetSeconds(actual)
    let ts = actualSec.isFinite && actualSec >= 0 ? actualSec : t
    if let last = candidates.last, abs(last.timeSec - ts) < 0.04 {
      continue
    }
    let th = downsampleThumb(cg)
    let sc = candidates.last.map { thumbDiff($0.thumb, th) } ?? 1.0
    candidates.append(Candidate(timeSec: ts, image: cg, thumb: th, score: sc))
  }
}

if candidates.isEmpty {
  fputs("Failed to decode any video frames from \\(videoPath)\\n", stderr)
  exit(1)
}

// Scene-aware keyframe selection with min/max interval guards
var selectedIndices: [Int] = [0]
let minGap = max(0.15, duration / Double(maxFrames * 3))
let maxGap = max(0.5, duration / Double(max(1, maxFrames - 1)))
let sceneThreshold = 0.075

for i in 1..<candidates.count {
  if selectedIndices.count >= maxFrames { break }
  let lastIdx = selectedIndices.last!
  let dt = candidates[i].timeSec - candidates[lastIdx].timeSec
  if dt < minGap { continue }
  let diffFromSelected = thumbDiff(candidates[lastIdx].thumb, candidates[i].thumb)
  if diffFromSelected >= sceneThreshold || dt >= maxGap {
    candidates[i].score = max(candidates[i].score, diffFromSelected)
    selectedIndices.append(i)
  }
}

// Top-up with highest-scoring remaining candidates if fewer than target & available
if selectedIndices.count < min(maxFrames, candidates.count) {
  let selectedSet = Set(selectedIndices)
  let remaining = (0..<candidates.count)
    .filter { !selectedSet.contains($0) }
    .sorted { candidates[$0].score > candidates[$1].score }
  for idx in remaining {
    if selectedIndices.count >= maxFrames { break }
    selectedIndices.append(idx)
  }
  selectedIndices.sort()
}

let framesDir = URL(fileURLWithPath: outDir).appendingPathComponent("frames", isDirectory: true)
try FileManager.default.createDirectory(at: framesDir, withIntermediateDirectories: true)

let firstW = candidates[0].image.width
let firstH = candidates[0].image.height

var stampedImages: [CGImage] = []
var manifestFrames: [[String: Any]] = []

for (orderIdx, cIdx) in selectedIndices.enumerated() {
  let cand = candidates[cIdx]
  let num = orderIdx + 1
  let tsText = formatTimestamp(cand.timeSec)
  let badge = String(format: "#%02d  %@", num, tsText)
  let stamped = stampBadge(on: cand.image, text: badge)
  stampedImages.append(stamped)

  let fileName = String(format: "frame-%02d.jpg", num)
  let fileURL = framesDir.appendingPathComponent(fileName)
  _ = saveJpeg(stamped, to: fileURL, quality: 0.88)

  manifestFrames.append([
    "index": num,
    "timestampSec": Double(round(cand.timeSec * 100) / 100),
    "label": badge,
    "sceneScore": Double(round(cand.score * 10000) / 10000),
    "file": "frames/" + fileName
  ])
}

// Compose multi-column contact sheet
let cols = min(gridCols, max(1, stampedImages.count))
let rows = Int(ceil(Double(stampedImages.count) / Double(cols)))
let cellW = 420
let aspect = Double(firstH) / Double(max(1, firstW))
let cellH = max(220, min(740, Int(round(Double(cellW) * aspect))))
let gap = 12
let headerH = 48
let sheetW = cols * cellW + (cols + 1) * gap
let sheetH = headerH + rows * cellH + (rows + 1) * gap

let cs = CGColorSpaceCreateDeviceRGB()
guard let sheetCtx = CGContext(
  data: nil,
  width: sheetW,
  height: sheetH,
  bitsPerComponent: 8,
  bytesPerRow: 0,
  space: cs,
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
  fputs("Failed to allocate contact sheet bitmap context\\n", stderr)
  exit(1)
}

sheetCtx.setFillColor(red: 0.965, green: 0.941, blue: 0.902, alpha: 1.0)
sheetCtx.fill(CGRect(x: 0, y: 0, width: sheetW, height: sheetH))

// Header title
let titleFont = CTFontCreateWithName("Helvetica-Bold" as CFString, 16, nil)
let titleStr = NSAttributedString(
  string: String(format: "HA 3D Floorplan · Video Contact Sheet (%d keyframes · %.1fs · %dx%d)", stampedImages.count, duration, firstW, firstH),
  attributes: [
    NSAttributedString.Key(kCTFontAttributeName as String): titleFont,
    NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: 0.18, green: 0.21, blue: 0.19, alpha: 1.0)
  ]
)
sheetCtx.textPosition = CGPoint(x: CGFloat(gap + 4), y: CGFloat(sheetH - 31))
CTLineDraw(CTLineCreateWithAttributedString(titleStr), sheetCtx)

sheetCtx.interpolationQuality = .high
for (idx, img) in stampedImages.enumerated() {
  let col = idx % cols
  let row = idx / cols
  let x = gap + col * (cellW + gap)
  let y = sheetH - headerH - gap - (row + 1) * cellH - row * gap
  sheetCtx.draw(img, in: CGRect(x: x, y: y, width: cellW, height: cellH))
}

let sheetURL = URL(fileURLWithPath: outDir).appendingPathComponent("keyframes-contact-sheet.jpg")
guard let finalSheet = sheetCtx.makeImage(), saveJpeg(finalSheet, to: sheetURL, quality: 0.88) else {
  fputs("Failed to write keyframes-contact-sheet.jpg\\n", stderr)
  exit(1)
}

let manifest: [String: Any] = [
  "schema": "ha-3d-floorplan-keyframes/1.0",
  "backend": "macos-swift-avfoundation",
  "durationSec": Double(round(duration * 100) / 100),
  "width": firstW,
  "height": firstH,
  "contactSheetWidth": sheetW,
  "contactSheetHeight": sheetH,
  "frameCount": stampedImages.count,
  "contactSheet": "keyframes-contact-sheet.jpg",
  "frames": manifestFrames
]

let jsonData = try JSONSerialization.data(withJSONObject: manifest, options: [.prettyPrinted, .sortedKeys])
let manifestURL = URL(fileURLWithPath: outDir).appendingPathComponent("keyframes-manifest.json")
try jsonData.write(to: manifestURL)
`;

function runFfmpegBackend({ ffmpegBin, ffprobeBin, videoPath, outDir, maxFrames, cols }) {
  fs.mkdirSync(path.join(outDir, 'frames'), { recursive: true });

  let durationSec = 10;
  let width = 1280;
  let height = 720;
  if (ffprobeBin) {
    try {
      const probeJson = execFileSync(
        ffprobeBin,
        [
          '-v', 'error',
          '-select_streams', 'v:0',
          '-show_entries', 'stream=width,height:format=duration',
          '-of', 'json',
          videoPath
        ],
        { encoding: 'utf8' }
      );
      const parsed = JSON.parse(probeJson);
      durationSec = Number(parsed?.format?.duration) || durationSec;
      width = Number(parsed?.streams?.[0]?.width) || width;
      height = Number(parsed?.streams?.[0]?.height) || height;
    } catch {
      // Fallback defaults
    }
  }

  const fps = Math.max(0.2, maxFrames / Math.max(0.5, durationSec));
  const framePattern = path.join(outDir, 'frames/frame-%02d.jpg');
  execFileSync(
    ffmpegBin,
    [
      '-y',
      '-i', videoPath,
      '-vf', `fps=${fps.toFixed(4)},scale='min(1280,iw)':-2`,
      '-frames:v', String(maxFrames),
      '-q:v', '3',
      framePattern
    ],
    { stdio: 'ignore' }
  );

  const frameFiles = fs
    .readdirSync(path.join(outDir, 'frames'))
    .filter((f) => f.startsWith('frame-') && f.endsWith('.jpg'))
    .sort();

  const rows = Math.max(1, Math.ceil(frameFiles.length / cols));
  const contactSheetPath = path.join(outDir, 'keyframes-contact-sheet.jpg');
  execFileSync(
    ffmpegBin,
    [
      '-y',
      '-i', framePattern,
      '-vf', `scale=420:-2,tile=${cols}x${rows}:padding=10:margin=12:color=0xF6F0E6`,
      '-frames:v', '1',
      '-q:v', '3',
      contactSheetPath
    ],
    { stdio: 'ignore' }
  );

  const stepSec = durationSec / Math.max(1, frameFiles.length);
  const frames = frameFiles.map((f, idx) => {
    const ts = Number((idx * stepSec).toFixed(2));
    return {
      index: idx + 1,
      timestampSec: ts,
      label: `#${String(idx + 1).padStart(2, '0')} ${ts.toFixed(1)}s`,
      sceneScore: idx === 0 ? 1 : 0.2,
      file: `frames/${f}`
    };
  });

  const manifest = {
    schema: 'ha-3d-floorplan-keyframes/1.0',
    backend: 'ffmpeg',
    durationSec: Number(durationSec.toFixed(2)),
    width,
    height,
    frameCount: frames.length,
    contactSheet: 'keyframes-contact-sheet.jpg',
    frames
  };

  fs.writeFileSync(
    path.join(outDir, 'keyframes-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8'
  );
  return manifest;
}

function writeBrowserFallbackExtractor(outDir, maxFrames, cols) {
  fs.mkdirSync(outDir, { recursive: true });
  const htmlPath = path.join(outDir, 'browser-video-extractor.html');
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>HA 3D Floorplan · 本地离线视频关键帧拼图工具</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f6efe4; color: #2c3531; max-width: 960px; margin: 24px auto; padding: 0 16px; }
    .box { background: #fffdf9; border: 1px solid #dfd4c3; border-radius: 14px; padding: 18px; margin-bottom: 16px; }
    button, input { font-size: 14px; }
    canvas { max-width: 100%; border-radius: 10px; border: 1px solid #dfd4c3; margin-top: 12px; }
  </style>
</head>
<body>
  <div class="box">
    <h2>本地离线全屋视频抽帧拼图（100% 浏览器本地处理，零数据上传）</h2>
    <p>选择手机拍摄的全屋走动视频（.mp4 / .mov），自动生成带时间戳角标的关键帧拼图 <code>keyframes-contact-sheet.jpg</code> 供 AI 助手识别房间与家电落位。</p>
    <input type="file" id="fileInput" accept="video/*" />
    <span id="status">等待选择视频…</span>
    <div><a id="downloadLink" style="display:none;margin-top:10px;font-weight:600;color:#b86b2b;" download="keyframes-contact-sheet.jpg">点击下载 keyframes-contact-sheet.jpg</a></div>
    <canvas id="sheet"></canvas>
  </div>
  <script>
    const maxFrames = ${Number(maxFrames) || 12};
    const cols = ${Number(cols) || 3};
    const fileInput = document.getElementById('fileInput');
    const statusEl = document.getElementById('status');
    const canvas = document.getElementById('sheet');
    const dl = document.getElementById('downloadLink');

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      if (!file) return;
      statusEl.textContent = '正在本地解析视频帧…';
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.src = url;
      video.muted = true;
      video.playsInline = true;
      await new Promise((res, rej) => { video.onloadedmetadata = res; video.onerror = rej; });

      const dur = Math.max(0.5, video.duration || 5);
      const count = Math.min(maxFrames, Math.max(4, Math.ceil(dur)));
      const rows = Math.ceil(count / cols);
      const cellW = 420;
      const cellH = Math.round(cellW * (video.videoHeight / Math.max(1, video.videoWidth)));
      const gap = 12;
      canvas.width = cols * cellW + (cols + 1) * gap;
      canvas.height = rows * cellH + (rows + 1) * gap;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#f6f0e6';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0 : (dur * 0.96 * i) / (count - 1);
        video.currentTime = t;
        await new Promise((r) => { video.onseeked = r; });
        const c = i % cols, r = Math.floor(i / cols);
        const x = gap + c * (cellW + gap), y = gap + r * (cellH + gap);
        ctx.drawImage(video, x, y, cellW, cellH);
        const label = '#' + String(i + 1).padStart(2, '0') + ' ' + t.toFixed(1) + 's';
        ctx.fillStyle = 'rgba(38,34,30,0.78)';
        ctx.fillRect(x + 10, y + 10, 118, 28);
        ctx.fillStyle = '#fffdf8';
        ctx.font = 'bold 15px sans-serif';
        ctx.fillText(label, x + 18, y + 29);
      }

      dl.href = canvas.toDataURL('image/jpeg', 0.88);
      dl.style.display = 'inline-block';
      statusEl.textContent = '抽帧完成！请点击下方链接保存拼图发给 AI 助手。';
      URL.revokeObjectURL(url);
    });
  </script>
</body>
</html>`;
  fs.writeFileSync(htmlPath, html, 'utf8');
  return {
    schema: 'ha-3d-floorplan-keyframes/1.0',
    backend: 'browser-html-fallback',
    installHint: 'winget install Gyan.FFmpeg',
    fallbackHtml: htmlPath,
    frameCount: 0
  };
}

/**
 * Extract keyframes and build contact sheet from a home walkthrough video.
 * @param {{ videoPath: string, outDir: string, maxFrames?: number, cols?: number, backend?: 'auto'|'ffmpeg'|'swift'|'browser-fallback' }} opts
 */
export function extractVideoKeyframes(opts) {
  const {
    videoPath,
    outDir,
    maxFrames = 12,
    cols = 3,
    backend = 'auto'
  } = opts;

  const resolvedOut = path.resolve(outDir);
  fs.mkdirSync(resolvedOut, { recursive: true });

  if (backend === 'browser-fallback') {
    return writeBrowserFallbackExtractor(resolvedOut, maxFrames, cols);
  }

  const resolvedVideo = path.resolve(videoPath);
  if (!fs.existsSync(resolvedVideo)) {
    throw new Error(`找不到视频文件: ${resolvedVideo}`);
  }

  const ffmpegBin = findBinary('ffmpeg');
  const ffprobeBin = findBinary('ffprobe');
  const swiftBin = process.platform === 'darwin' && fs.existsSync('/usr/bin/swift') ? '/usr/bin/swift' : null;

  if ((backend === 'auto' || backend === 'ffmpeg') && ffmpegBin) {
    return runFfmpegBackend({
      ffmpegBin,
      ffprobeBin,
      videoPath: resolvedVideo,
      outDir: resolvedOut,
      maxFrames,
      cols
    });
  }

  if ((backend === 'auto' || backend === 'swift') && swiftBin) {
    execFileSync(
      swiftBin,
      ['-', resolvedVideo, resolvedOut, String(maxFrames), String(cols)],
      {
        input: SWIFT_EXTRACTOR_SOURCE,
        encoding: 'utf8',
        stdio: ['pipe', 'inherit', 'pipe'],
        timeout: 60000
      }
    );
    const manifestPath = path.join(resolvedOut, 'keyframes-manifest.json');
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  }

  return writeBrowserFallbackExtractor(resolvedOut, maxFrames, cols);
}

function runCli() {
  const args = process.argv.slice(2);
  let videoPath = null;
  let outDir = null;
  let maxFrames = 12;
  let cols = 3;
  let backend = 'auto';

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out-dir' && args[i + 1]) outDir = args[++i];
    else if (a === '--max-frames' && args[i + 1]) maxFrames = Number(args[++i]) || 12;
    else if (a === '--cols' && args[i + 1]) cols = Number(args[++i]) || 3;
    else if (a === '--backend' && args[i + 1]) backend = args[++i];
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node extract-video-keyframes.mjs <video.mp4|.mov> [--out-dir <dir>] [--max-frames 12] [--cols 3] [--backend auto|ffmpeg|swift|browser-fallback]');
      process.exit(0);
    } else if (!a.startsWith('-') && !videoPath) {
      videoPath = a;
    }
  }

  if (!videoPath && backend !== 'browser-fallback') {
    console.error('错误: 请指定输入的视频文件路径。\n用法: node extract-video-keyframes.mjs <video.mp4|.mov> [--out-dir <dir>] [--max-frames 12]');
    process.exit(2);
  }

  const targetOut = path.resolve(outDir || (videoPath ? path.join(path.dirname(videoPath), 'video-keyframes') : './video-keyframes'));
  const result = extractVideoKeyframes({
    videoPath: videoPath || '',
    outDir: targetOut,
    maxFrames,
    cols,
    backend
  });

  if (result.backend === 'browser-html-fallback') {
    console.log('[extract-video-keyframes] 当前系统未检测到 ffmpeg，可运行以下命令一键安装:');
    console.log(`  ${result.installHint}`);
    console.log(`已为您生成零安装本地离线浏览器抽帧工具，双击打开即可使用: ${result.fallbackHtml}`);
    return;
  }

  console.log(`[extract-video-keyframes] 完成 (${result.backend}) · 抽取 ${result.frameCount} 帧 (时长 ${result.durationSec}s, ${result.width}x${result.height})`);
  console.log(`  - 索引拼图: ${path.join(targetOut, result.contactSheet)}`);
  console.log(`  - 帧清单:   ${path.join(targetOut, 'keyframes-manifest.json')}`);
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
