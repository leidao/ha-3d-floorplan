import {
  Ha3dHomeCard,
  registerHa3dHomeCard,
  THEME_IDS,
  THEMES,
  resolveTheme,
  hasValidEnergyBindings
} from './ha-3d-home-card.js';
import { resolveHotspotCollisions } from './hotspots.js';
import {
  deriveClimateQuickPresets,
  deriveClimateIntersectionPresets,
  deriveCoverCapabilities,
  deriveLightColorTempPresets,
  filterAllOffLightTargets,
  scanHealthIssues,
  normalizeQuickActions,
  collectEntityCatalog,
  computeRelevantHassFingerprint
} from './entity-catalog.js';
import { shouldSealDay, mergeIncrementalWindow } from './tab-energy.js';
import { executeSequentialSteps } from './device-drawer.js';
import {
  resolveModelSource,
  loadOrCompileInlineGlb,
  createCrashGuard
} from './runtime-bridge.js';
import {
  createFloorplanViewer,
  computeSolarPosition,
  createSkyController,
  verifyThreeShaderAnchors
} from '../engine/index.js';

registerHa3dHomeCard();

export {
  Ha3dHomeCard,
  registerHa3dHomeCard,
  THEME_IDS,
  THEMES,
  resolveTheme,
  hasValidEnergyBindings,
  resolveHotspotCollisions,
  deriveClimateQuickPresets,
  deriveClimateIntersectionPresets,
  deriveCoverCapabilities,
  deriveLightColorTempPresets,
  filterAllOffLightTargets,
  scanHealthIssues,
  normalizeQuickActions,
  collectEntityCatalog,
  computeRelevantHassFingerprint,
  shouldSealDay,
  mergeIncrementalWindow,
  executeSequentialSteps,
  resolveModelSource,
  loadOrCompileInlineGlb,
  createCrashGuard,
  createFloorplanViewer,
  computeSolarPosition,
  createSkyController,
  verifyThreeShaderAnchors
};
