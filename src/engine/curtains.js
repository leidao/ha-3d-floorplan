/**
 * N-channel arbitrary wall-orientation pleated curtain meshes & anchor-scaled animations.
 * Links dynamically to Home Assistant cover.* current_position (0..100).
 */
import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  MeshStandardMaterial,
  DoubleSide,
  Mesh,
  BoxGeometry
} from 'three';

const PLEAT_COLS = 64;
const PLEAT_ROWS = 10;
const TAU = Math.PI * 2;

/**
 * Build a pleated curtain cloth geometry in local rail space:
 *   Local X starts at 0 and extends +dirSign * initialSpan along the rail tangent.
 *   Scaling mesh.scale.x dynamically opens/closes the curtain from its anchor origin (0, 0, 0)!
 */
function buildPleatPanelGeometry(totalSpan, initialPanelSpan, bottom, top, dirSign, phaseSeed) {
  const positions = [];
  const colors = [];
  const indices = [];
  const folds = Math.max(5, Math.round(totalSpan * 1.65));

  for (let row = 0; row <= PLEAT_ROWS; row++) {
    const h = row / PLEAT_ROWS;
    for (let col = 0; col <= PLEAT_COLS; col++) {
      const d = col / PLEAT_COLS;
      const phase =
        TAU * folds * d +
        0.32 * Math.sin(TAU * 1.37 * d + phaseSeed) +
        0.18 * h * Math.sin(TAU * 2.1 * d + 2 * phaseSeed);
      const amp =
        0.031 *
        (0.77 + 0.23 * Math.sin(Math.PI * h)) *
        (0.88 + 0.12 * Math.cos(TAU * d + phaseSeed));
      const y = top - 0.02 - (top - 0.02 - bottom) * h;
      const hemLift = 0.009 * Math.pow(h, 6) * (1 + Math.cos(phase));
      const shade = 0.95 + 0.03 * Math.cos(phase) + 0.02 * Math.sin(TAU * d + phaseSeed);

      positions.push(dirSign * d * initialPanelSpan, y + hemLift, amp * Math.cos(phase));
      colors.push(shade, shade, shade);

      if (row === PLEAT_ROWS || col === PLEAT_COLS) continue;
      const base = row * (PLEAT_COLS + 1) + col;
      const nextRow = base + PLEAT_COLS + 1;
      if (dirSign > 0) {
        indices.push(base, nextRow, base + 1, nextRow, nextRow + 1, base + 1);
      } else {
        indices.push(base, base + 1, nextRow, nextRow, base + 1, nextRow + 1);
      }
    }
  }

  const geom = new BufferGeometry();
  geom.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geom.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Create N-channel pleated curtains along arbitrary (start -> end) vectors.
 */
export function createCurtainsController(curtainsMeta = []) {
  const root = new Group();
  root.name = 'CurtainPreviews';
  const entries = [];
  const openMap = new Map();

  for (const cfg of curtainsMeta) {
    const start = cfg.start || [0, 0];
    const end = cfg.end || [1, 0];
    const dx = end[0] - start[0];
    const dz = end[1] - start[1];
    const span = Math.hypot(dx, dz);
    if (span < 0.1) continue;

    const angleY = -Math.atan2(dz, dx); // Rotates local +X (1, 0, 0) onto (dx/span, 0, dz/span)
    const inward = Array.isArray(cfg.inwardNormal) ? cfg.inwardNormal : [0, -1];
    // Slight inward offset (5cm) so pleats never Z-fight with window glazing
    const offsetX = inward[0] * 0.045;
    const offsetZ = inward[1] * 0.045;

    const defaultOpen = Math.max(0, Math.min(1, cfg.openFraction ?? cfg.open_fraction ?? 0.55));
    openMap.set(cfg.id, defaultOpen);

    const isSingle = cfg.mode === 'single';
    const baseFactor = isSingle ? 1.0 - 0.76 * defaultOpen : 0.5 - 0.38 * defaultOpen;
    const initialPanelSpan = Math.max(0.08, span * baseFactor);
    const bottom = Number.isFinite(cfg.bottom) ? cfg.bottom : 0.04;
    const top = Number.isFinite(cfg.top) ? cfg.top : 2.55;

    const holder = new Group();
    holder.name = cfg.id || cfg.name || 'curtain';
    holder.position.set(start[0] + offsetX, 0, start[1] + offsetZ);
    holder.rotation.y = angleY;

    const clothMat = new MeshStandardMaterial({
      color: cfg.color || '#d7cfc2',
      roughness: 0.97,
      metalness: 0,
      side: DoubleSide,
      vertexColors: true
    });
    clothMat.name = `curtain_cloth_${cfg.id}`;

    const trackMat = new MeshStandardMaterial({
      color: 0xd0cbc1,
      roughness: 0.76,
      metalness: 0.05
    });
    trackMat.name = `curtain_track_${cfg.id}`;
    const trackMesh = new Mesh(new BoxGeometry(span + 0.06, 0.032, 0.056), trackMat);
    trackMesh.position.set(span * 0.5, top, -0.004);
    holder.add(trackMesh);

    const panels = [];
    if (isSingle) {
      const mesh = new Mesh(
        buildPleatPanelGeometry(span, initialPanelSpan, bottom, top, 1, 0.31),
        clothMat
      );
      mesh.position.set(0, 0, 0);
      holder.add(mesh);
      panels.push({ mesh, anchorX: 0 });
    } else {
      const leftMesh = new Mesh(
        buildPleatPanelGeometry(span, initialPanelSpan, bottom, top, 1, 0.31),
        clothMat
      );
      leftMesh.position.set(0, 0, 0);

      const rightMesh = new Mesh(
        buildPleatPanelGeometry(span, initialPanelSpan, bottom, top, -1, 1.44),
        clothMat
      );
      rightMesh.position.set(span, 0, 0);

      holder.add(leftMesh, rightMesh);
      panels.push({ mesh: leftMesh, anchorX: 0 }, { mesh: rightMesh, anchorX: span });
    }

    root.add(holder);
    entries.push({
      id: cfg.id,
      windowId: cfg.windowId || null,
      facade: Number.isInteger(cfg.facade) ? cfg.facade : -1,
      sill: Number.isFinite(cfg.sill) ? cfg.sill : bottom,
      top,
      holder,
      isSingle,
      span,
      baseFactor,
      defaultOpen,
      panels,
      materials: [clothMat, trackMat]
    });
  }

  /**
   * Sync curtain open positions.
   * @param {Record<string, number>} positions - map of curtainId -> 0..100 (100 = fully open)
   */
  function sync(positions = {}) {
    let dirty = false;
    for (const entry of entries) {
      const hasOverride = positions && Object.prototype.hasOwnProperty.call(positions, entry.id);
      const rawVal = hasOverride ? positions[entry.id] : null;
      const openFrac = Number.isFinite(rawVal)
        ? Math.max(0, Math.min(1, rawVal / 100))
        : entry.defaultOpen;

      if (openMap.get(entry.id) !== openFrac) {
        openMap.set(entry.id, openFrac);
        dirty = true;
      }

      const targetFactor = entry.isSingle ? 1.0 - 0.76 * openFrac : 0.5 - 0.38 * openFrac;
      const ratio = targetFactor / Math.max(0.05, entry.baseFactor);

      for (const p of entry.panels) {
        if (Math.abs(p.mesh.scale.x - ratio) > 1e-4) {
          p.mesh.scale.x = ratio;
          p.mesh.position.x = p.anchorX;
          dirty = true;
        }
      }
    }
    return dirty;
  }

  function getWindowOpenFraction(winMeta) {
    if (winMeta?.curtainId && openMap.has(winMeta.curtainId)) {
      return openMap.get(winMeta.curtainId);
    }
    return 1.0;
  }

  /**
   * Auto-hide curtains mounted on foreground cutaway exterior walls when wall top drops below sill + 0.15m
   * (or below 0.65m for floor-to-ceiling french windows so tracks never float in mid-air).
   */
  function syncFacadeCutaway(facadeTops) {
    if (!facadeTops) return false;
    let changed = false;
    for (const entry of entries) {
      if (entry.facade < 0 || entry.facade >= facadeTops.length) continue;
      const threshold = Math.max((entry.sill ?? 0) + 0.15, 0.65);
      const shouldShow = facadeTops[entry.facade] >= threshold;
      if (entry.holder.visible !== shouldShow) {
        entry.holder.visible = shouldShow;
        changed = true;
      }
    }
    return changed;
  }

  function dispose() {
    root.traverse((obj) => {
      if (obj.isMesh) {
        obj.geometry?.dispose();
      }
    });
    for (const entry of entries) {
      for (const m of entry.materials) m.dispose();
    }
  }

  return {
    root,
    entries,
    sync,
    syncFacadeCutaway,
    getWindowOpenFraction,
    getOpenSignature: () => entries.map((e) => `${e.id}:${(openMap.get(e.id) ?? e.defaultOpen).toFixed(3)}`).join(','),
    dispose
  };
}
