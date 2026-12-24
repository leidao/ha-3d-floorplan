import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const skillSrcDir = path.join(repoRoot, 'skills/ha-3d-floorplan');

const SWIFT_SYNTH_VIDEO_SCRIPT = `
import Foundation
import AVFoundation
import CoreVideo
import CoreGraphics

let outPath = CommandLine.arguments[1]
let url = URL(fileURLWithPath: outPath)
try? FileManager.default.removeItem(at: url)

let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
let width = 320
let height = 240
let settings: [String: Any] = [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: width,
  AVVideoHeightKey: height
]
let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
// Apply 90-degree portrait transform to verify appliesPreferredTrackTransform auto-rotation!
input.transform = CGAffineTransform(rotationAngle: .pi / 2)

let adaptor = AVAssetWriterInputPixelBufferAdaptor(
  assetWriterInput: input,
  sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32ARGB),
    kCVPixelBufferWidthKey as String: width,
    kCVPixelBufferHeightKey as String: height
  ]
)

writer.add(input)
writer.startWriting()
writer.startSession(atSourceTime: .zero)

// 3 distinct 1-second room scenes @ 10 fps = 30 frames (terracotta -> sage green -> deep walnut)
let scenes: [(UInt8, UInt8, UInt8)] = [
  (215, 112, 74),
  (92, 168, 110),
  (68, 98, 185)
]

let fps: Int32 = 10
let totalFrames = 30

for frameIdx in 0..<totalFrames {
  while !input.isReadyForMoreMediaData {
    Thread.sleep(forTimeInterval: 0.005)
  }
  var pbOut: CVPixelBuffer?
  CVPixelBufferCreate(
    kCFAllocatorDefault,
    width,
    height,
    kCVPixelFormatType_32ARGB,
    nil,
    &pbOut
  )
  guard let pb = pbOut else { exit(1) }
  CVPixelBufferLockBaseAddress(pb, [])
  if let base = CVPixelBufferGetBaseAddress(pb) {
    let bytesPerRow = CVPixelBufferGetBytesPerRow(pb)
    let ptr = base.assumingMemoryBound(to: UInt8.self)
    let sceneIdx = min(2, frameIdx / 10)
    let (r, g, b) = scenes[sceneIdx]
    for y in 0..<height {
      let row = ptr + y * bytesPerRow
      for x in 0..<width {
        let p = row + x * 4
        p[0] = 255
        p[1] = r
        p[2] = g
        p[3] = b
      }
    }
  }
  CVPixelBufferUnlockBaseAddress(pb, [])
  let pts = CMTime(value: CMTimeValue(frameIdx), timescale: fps)
  adaptor.append(pb, withPresentationTime: pts)
}

input.markAsFinished()
let sem = DispatchSemaphore(value: 0)
writer.finishWriting {
  sem.signal()
}
sem.wait()
if writer.status != .completed {
  fputs("Video synthesis failed\\n", stderr)
  exit(1)
}
`;

/** Parse JPEG SOI/EOI markers and extract pixel width/height from SOF0/SOF2 frame header. */
function parseJpegDimensions(buf) {
  assert.ok(buf.length > 256, 'JPEG file too small');
  assert.equal(buf[0], 0xff);
  assert.equal(buf[1], 0xd8, 'Missing JPEG SOI 0xFFD8');
  assert.equal(buf[buf.length - 2], 0xff);
  assert.equal(buf[buf.length - 1], 0xd9, 'Missing JPEG EOI 0xFFD9');

  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xff) {
      offset++;
      continue;
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const segLen = buf.readUInt16BE(offset + 2);
    // SOF0 (baseline) or SOF2 (progressive)
    if (marker === 0xc0 || marker === 0xc2) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return { width, height };
    }
    offset += 2 + segLen;
  }
  throw new Error('Could not find SOF0/SOF2 dimensions in JPEG buffer');
}

test('Real synthesized 3-scene portrait .mp4 video extracts keyframes & contact sheet in an isolated zero-node_modules temp dir', (t) => {
  if (process.platform !== 'darwin' || !fs.existsSync('/usr/bin/swift')) {
    t.skip('macOS /usr/bin/swift test skipped on non-macOS host');
    return;
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ha3d-video-isolated-'));
  const isolatedSkillDir = path.join(tempRoot, 'ha-3d-floorplan');
  const videoPath = path.join(tempRoot, 'walkthrough-3scene.mp4');
  const outDir = path.join(tempRoot, 'keyframes-out');
  const fallbackOutDir = path.join(tempRoot, 'fallback-out');

  try {
    // 1. Copy skill folder alone (zero node_modules, zero package.json)
    fs.cpSync(skillSrcDir, isolatedSkillDir, { recursive: true });
    assert.equal(fs.existsSync(path.join(tempRoot, 'node_modules')), false);
    assert.equal(fs.existsSync(path.join(isolatedSkillDir, 'node_modules')), false);

    // 2. Synthesize real 3-second H.264 .mp4 with 3 color scene cuts + 90° portrait track transform
    execFileSync('/usr/bin/swift', ['-', videoPath], {
      input: SWIFT_SYNTH_VIDEO_SCRIPT,
      encoding: 'utf8',
      timeout: 45000
    });
    assert.equal(fs.existsSync(videoPath), true);
    assert.ok(fs.statSync(videoPath).size > 500);

    // 3. Run extract-video-keyframes.mjs from isolated skill directory
    execFileSync(
      process.execPath,
      [
        path.join(isolatedSkillDir, 'scripts/extract-video-keyframes.mjs'),
        videoPath,
        '--out-dir',
        outDir,
        '--max-frames',
        '6',
        '--cols',
        '3'
      ],
      { cwd: isolatedSkillDir, encoding: 'utf8', timeout: 60000 }
    );

    // 4. Verify manifest, portrait orientation fix (320x240 rotated 90° -> 240x320), scene detection, and JPEG headers
    const manifestPath = path.join(outDir, 'keyframes-manifest.json');
    const sheetPath = path.join(outDir, 'keyframes-contact-sheet.jpg');
    assert.equal(fs.existsSync(manifestPath), true);
    assert.equal(fs.existsSync(sheetPath), true);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.ok(['macos-swift-avfoundation', 'ffmpeg'].includes(manifest.backend));
    assert.ok(manifest.frameCount >= 3 && manifest.frameCount <= 6);
    if (manifest.backend === 'macos-swift-avfoundation') {
      // Confirm appliesPreferredTrackTransform rotated 320x240 into portrait 240x320
      assert.equal(manifest.width, 240);
      assert.equal(manifest.height, 320);
    }

    // Confirm keyframes span across all 3 scenes (0..1s, 1..2s, 2..3s)
    const times = manifest.frames.map((f) => f.timestampSec);
    assert.ok(times.some((sec) => sec < 0.9), `Expected scene 1 frame in ${JSON.stringify(times)}`);
    assert.ok(times.some((sec) => sec >= 0.9 && sec < 1.95), `Expected scene 2 frame in ${JSON.stringify(times)}`);
    assert.ok(times.some((sec) => sec >= 1.95), `Expected scene 3 frame in ${JSON.stringify(times)}`);

    // Verify contact sheet JPEG magic & dimensions
    const sheetBytes = fs.readFileSync(sheetPath);
    const sheetDim = parseJpegDimensions(sheetBytes);
    assert.ok(sheetDim.width > 800 && sheetDim.height > 300);

    // Verify individual frame JPEG files exist and have valid JPEG markers
    for (const f of manifest.frames) {
      const fBytes = fs.readFileSync(path.join(outDir, f.file));
      const fDim = parseJpegDimensions(fBytes);
      assert.ok(fDim.width >= 200 && fDim.height >= 200);
    }

    // 5. Verify Windows / no-ffmpeg browser HTML fallback mode
    const fbOut = execFileSync(
      process.execPath,
      [
        path.join(isolatedSkillDir, 'scripts/extract-video-keyframes.mjs'),
        '--backend',
        'browser-fallback',
        '--out-dir',
        fallbackOutDir
      ],
      { cwd: isolatedSkillDir, encoding: 'utf8' }
    );
    assert.match(fbOut, /winget install Gyan\.FFmpeg/);
    assert.equal(fs.existsSync(path.join(fallbackOutDir, 'browser-video-extractor.html')), true);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
