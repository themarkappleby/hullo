import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';

// Quality tiers ordered from lightest (0: Min) to highest (4: Ultra).
// Each tier scales both GPU pixel fill-rate (DPR) and Gaussian Splat count (cullThreshold),
// while gently increasing blurFloor at lower splat counts to keep surfaces cohesive.
export const QUALITY_TIERS = [
  {
    id: 'min',
    label: 'Min',
    dprMax: 0.60,
    dprScale: 0.45,
    cullThreshold: 0.0018,
    blurFloor: 0.22,
  },
  {
    id: 'low',
    label: 'Low',
    dprMax: 0.80,
    dprScale: 0.60,
    cullThreshold: 0.0010,
    blurFloor: 0.16,
  },
  {
    id: 'medium',
    label: 'Medium',
    dprMax: 1.15,
    dprScale: 0.75,
    cullThreshold: 0.0005,
    blurFloor: 0.13,
  },
  {
    id: 'high',
    label: 'High',
    dprMax: 1.50,
    dprScale: 0.90,
    cullThreshold: 0.00015,
    blurFloor: 0.11,
  },
  {
    id: 'ultra',
    label: 'Ultra',
    dprMax: 2.00,
    dprScale: 1.00,
    cullThreshold: 0.00001,
    blurFloor: 0.10,
  },
];

export const QUALITY_MODES = ['auto', ...QUALITY_TIERS.map((t) => t.id)];
export const QUALITY_STORAGE_KEY = 'hullo-quality-mode';

export function getInitialAutoTierIndex() {
  if (typeof navigator === 'undefined') return 3;
  const cores = navigator.hardwareConcurrency || 8;
  const mem = navigator.deviceMemory || 8;
  if (cores <= 4 || mem <= 4) return 2; // Medium
  return 3; // High (promotes to Ultra if FPS stays >= 52)
}

export function getStoredQualityMode() {
  try {
    const saved = window.localStorage.getItem(QUALITY_STORAGE_KEY);
    if (saved && QUALITY_MODES.includes(saved)) return saved;
  } catch (_) {}
  return 'auto';
}

export function resolveQualitySettings(tierIndex, { preserveFullDpr = false } = {}) {
  const clamped = Math.max(0, Math.min(QUALITY_TIERS.length - 1, tierIndex));
  const tier = QUALITY_TIERS[clamped];
  const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const fullNativeDpr = Math.min(2, Math.max(1, nativeDpr));
  const scaledDpr = preserveFullDpr
    ? fullNativeDpr
    : Math.min(tier.dprMax, Math.max(0.45, nativeDpr * tier.dprScale));
  const dpr = Math.round(scaledDpr * 20) / 20; // snap to 0.05 increments to avoid thrashing
  return {
    ...tier,
    tierIndex: clamped,
    dpr,
  };
}

export function getTierIndexForMode(mode, autoTierIndex) {
  if (mode === 'auto') return autoTierIndex;
  const idx = QUALITY_TIERS.findIndex((t) => t.id === mode);
  return idx >= 0 ? idx : autoTierIndex;
}

const SAMPLE_WINDOW_SEC = 1.0;
const SEVERE_FPS = 22;
const LOW_FPS = 34;
const HIGH_FPS = 52;
const BASE_UPGRADE_HOLD_SEC = 3.0;
const MAX_UPGRADE_HOLD_SEC = 16.0;
const WARMUP_AFTER_LOAD_SEC = 1.5;

export default function AdaptiveResolution({
  enabled,
  splatLoaded,
  tierIndex,
  onTierChange,
  onFpsUpdate,
}) {
  const stateRef = useRef({
    deltas: [],
    windowTime: 0,
    warmupElapsed: 0,
    lowStreakSec: 0,
    highStreakSec: 0,
    upgradeHoldSec: BASE_UPGRADE_HOLD_SEC,
    lastUpgradeTime: -Infinity,
    currentTier: tierIndex,
  });

  useEffect(() => {
    stateRef.current.currentTier = tierIndex;
  }, [tierIndex]);

  useEffect(() => {
    if (!enabled) {
      stateRef.current.lowStreakSec = 0;
      stateRef.current.highStreakSec = 0;
      stateRef.current.upgradeHoldSec = BASE_UPGRADE_HOLD_SEC;
    }
  }, [enabled]);

  useFrame((_, rawDelta) => {
    // Ignore backgrounded tabs, screen-picker stalls, or single-frame GC spikes
    if (document.hidden || rawDelta <= 0 || rawDelta > 0.25) return;

    const st = stateRef.current;

    if (!splatLoaded) {
      st.warmupElapsed = 0;
      st.deltas.length = 0;
      st.windowTime = 0;
      return;
    }

    if (st.warmupElapsed < WARMUP_AFTER_LOAD_SEC) {
      st.warmupElapsed += rawDelta;
      return;
    }

    st.deltas.push(rawDelta);
    st.windowTime += rawDelta;

    if (st.windowTime < SAMPLE_WINDOW_SEC) return;

    // Compute trimmed-mean frame time (drop 10% fastest & slowest outliers)
    const sorted = st.deltas.slice().sort((a, b) => a - b);
    const trim = Math.floor(sorted.length * 0.1);
    let sum = 0;
    let count = 0;
    for (let i = trim; i < sorted.length - trim; i++) {
      sum += sorted[i];
      count++;
    }
    const avgDelta = count > 0 ? sum / count : st.windowTime / Math.max(1, sorted.length);
    const fps = avgDelta > 0 ? Math.min(240, Math.round(1 / avgDelta)) : 60;
    const elapsed = st.windowTime;

    st.deltas.length = 0;
    st.windowTime = 0;

    onFpsUpdate?.(fps);

    if (!enabled) return;

    const nowSec = performance.now() / 1000;

    if (fps < SEVERE_FPS && st.currentTier > 0) {
      // Fast drop on severely struggling GPUs
      const step = st.currentTier >= 2 ? 2 : 1;
      const next = Math.max(0, st.currentTier - step);
      st.currentTier = next;
      st.lowStreakSec = 0;
      st.highStreakSec = 0;
      if (nowSec - st.lastUpgradeTime < 10) {
        st.upgradeHoldSec = Math.min(MAX_UPGRADE_HOLD_SEC, st.upgradeHoldSec * 2);
      }
      onTierChange?.(next);
    } else if (fps < LOW_FPS && st.currentTier > 0) {
      st.lowStreakSec += elapsed;
      st.highStreakSec = 0;
      if (st.lowStreakSec >= 1.0) {
        const next = st.currentTier - 1;
        st.currentTier = next;
        st.lowStreakSec = 0;
        if (nowSec - st.lastUpgradeTime < 10) {
          st.upgradeHoldSec = Math.min(MAX_UPGRADE_HOLD_SEC, st.upgradeHoldSec * 2);
        }
        onTierChange?.(next);
      }
    } else if (fps >= HIGH_FPS && st.currentTier < QUALITY_TIERS.length - 1) {
      st.highStreakSec += elapsed;
      st.lowStreakSec = 0;
      if (st.highStreakSec >= st.upgradeHoldSec) {
        const next = st.currentTier + 1;
        st.currentTier = next;
        st.highStreakSec = 0;
        st.lastUpgradeTime = nowSec;
        onTierChange?.(next);
      }
    } else {
      // Inside hysteresis deadband (34..51 fps): stay steady with zero oscillation
      st.lowStreakSec = 0;
      st.highStreakSec = Math.max(0, st.highStreakSec - elapsed * 0.5);
    }
  });

  return null;
}
