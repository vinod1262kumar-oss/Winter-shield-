export type WinterSceneKind = 'hockey' | 'pond' | 'meadow';
export type WinterScenePreference = WinterSceneKind | 'random';

export const ALL_WINTER_SCENES: readonly WinterSceneKind[] = ['hockey', 'pond', 'meadow'] as const;

export type WinterSceneSoundEvent =
  | 'hockey_pass'
  | 'hockey_goal'
  | 'pond_bubble'
  | 'meadow_graze'
  | 'meadow_bloom';

export interface SceneRuntimeConditions {
  valueLength: number;
  isFocused: boolean;
  isPointerPressed: boolean;
  isComposing: boolean;
  isPageHidden: boolean;
  isVisibleInViewport: boolean;
  prefersReducedMotion: boolean;
}

export function shouldDisplaySceneOverlay(
  conditions: Pick<
    SceneRuntimeConditions,
    'valueLength' | 'isFocused' | 'isPointerPressed' | 'isComposing'
  >,
): boolean {
  return (
    conditions.valueLength === 0 &&
    !conditions.isFocused &&
    !conditions.isPointerPressed &&
    !conditions.isComposing
  );
}

export function shouldAnimateScene(conditions: SceneRuntimeConditions): boolean {
  return (
    shouldDisplaySceneOverlay(conditions) &&
    !conditions.isPageHidden &&
    conditions.isVisibleInViewport &&
    !conditions.prefersReducedMotion
  );
}

export function shouldPlaySceneAudio(
  conditions: SceneRuntimeConditions & { soundEnabled: boolean },
): boolean {
  return conditions.soundEnabled && shouldAnimateScene(conditions);
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  if (value >= 1) return 0.999999;
  return value;
}

export function resolveInitialScene(
  preference: WinterScenePreference,
  rng: () => number = Math.random,
): WinterSceneKind {
  if (preference !== 'random') {
    return preference;
  }
  const index = Math.floor(clampUnit(rng()) * ALL_WINTER_SCENES.length);
  return ALL_WINTER_SCENES[index] ?? 'hockey';
}

export function resolveIdleResumeScene(params: {
  currentScene: WinterSceneKind;
  lastSelectedAt: number;
  now: number;
  cooldownMs?: number;
  rng?: () => number;
}): { scene: WinterSceneKind; selectedAt: number; rotated: boolean } {
  const {
    currentScene,
    lastSelectedAt,
    now,
    cooldownMs = 5000,
    rng = Math.random,
  } = params;

  if (now - lastSelectedAt < cooldownMs) {
    return {
      scene: currentScene,
      selectedAt: lastSelectedAt,
      rotated: false,
    };
  }

  const candidates = ALL_WINTER_SCENES.filter((scene) => scene !== currentScene);
  const index = Math.floor(clampUnit(rng()) * candidates.length);
  const nextScene = candidates[index] ?? currentScene;
  return {
    scene: nextScene,
    selectedAt: now,
    rotated: nextScene !== currentScene,
  };
}

function clampDt(dtMs: number): number {
  if (!Number.isFinite(dtMs) || dtMs <= 0) return 0;
  return Math.min(dtMs, 80);
}

/* -------------------------------------------------------------------------- */
/* Scene A: Pixel Ice Hockey (160 x 56 coordinate space)                      */
/* -------------------------------------------------------------------------- */

export type HockeyPhase = 'SKATE_PASS' | 'SHOOT' | 'CELEBRATE' | 'RESET';
export type HockeyTeam = 'teamA' | 'teamB';

export interface HockeySkater {
  id: string;
  team: HockeyTeam;
  role: 'attacker' | 'defender';
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  dir: 1 | -1;
  strideTick: number;
}

export interface HockeySparkle {
  x: number;
  y: number;
  vy: number;
  colorIndex: 0 | 1 | 2;
  active: boolean;
}

export interface SnowMote {
  x: number;
  y: number;
  speedY: number;
  driftX: number;
}

export interface HockeyState {
  phase: HockeyPhase;
  phaseElapsedMs: number;
  phaseDurationMs: number;
  matchNumber: number;
  intendedWinner: HockeyTeam;
  lastWinner: HockeyTeam | null;
  scoreA: number;
  scoreB: number;
  puckX: number;
  puckY: number;
  puckCarrierIndex: number;
  passCount: number;
  skaters: HockeySkater[];
  sparkles: HockeySparkle[];
  snow: SnowMote[];
}

function buildInitialHockeySkaters(): HockeySkater[] {
  return [
    { id: 'a1', team: 'teamA', role: 'attacker', x: 56, y: 24, targetX: 66, targetY: 22, dir: 1, strideTick: 0 },
    { id: 'a2', team: 'teamA', role: 'defender', x: 34, y: 36, targetX: 44, targetY: 34, dir: 1, strideTick: 1 },
    { id: 'b1', team: 'teamB', role: 'attacker', x: 104, y: 32, targetX: 94, targetY: 30, dir: -1, strideTick: 0 },
    { id: 'b2', team: 'teamB', role: 'defender', x: 126, y: 21, targetX: 116, targetY: 23, dir: -1, strideTick: 1 },
  ];
}

function buildInitialSnow(count: number, rng: () => number): SnowMote[] {
  const snow: SnowMote[] = [];
  for (let i = 0; i < count; i += 1) {
    snow.push({
      x: Math.round(clampUnit(rng()) * 156) + 2,
      y: Math.round(clampUnit(rng()) * 52) + 2,
      speedY: 4 + clampUnit(rng()) * 5,
      driftX: (clampUnit(rng()) - 0.5) * 4,
    });
  }
  return snow;
}

export function createHockeyState(rng: () => number = Math.random): HockeyState {
  const intendedWinner: HockeyTeam = clampUnit(rng()) < 0.5 ? 'teamA' : 'teamB';
  return {
    phase: 'SKATE_PASS',
    phaseElapsedMs: 0,
    phaseDurationMs: 3600,
    matchNumber: 1,
    intendedWinner,
    lastWinner: null,
    scoreA: 0,
    scoreB: 0,
    puckX: 80,
    puckY: 28,
    puckCarrierIndex: intendedWinner === 'teamA' ? 0 : 2,
    passCount: 0,
    skaters: buildInitialHockeySkaters(),
    sparkles: Array.from({ length: 8 }, (_, idx) => ({
      x: 80,
      y: 28,
      vy: -6 - (idx % 3) * 2,
      colorIndex: (idx % 3) as 0 | 1 | 2,
      active: false,
    })),
    snow: buildInitialSnow(10, rng),
  };
}

export function stepHockeyState(
  prev: HockeyState,
  rawDtMs: number,
  rng: () => number = Math.random,
): { state: HockeyState; events: WinterSceneSoundEvent[] } {
  const dtMs = clampDt(rawDtMs);
  if (dtMs === 0) return { state: prev, events: [] };
  const dtSec = dtMs / 1000;
  const events: WinterSceneSoundEvent[] = [];

  const snow = prev.snow.map((mote) => {
    let nextY = mote.y + mote.speedY * dtSec;
    let nextX = mote.x + mote.driftX * dtSec;
    if (nextY > 55) nextY = 1;
    if (nextX < 1) nextX = 158;
    if (nextX > 158) nextX = 1;
    return { ...mote, x: nextX, y: nextY };
  });

  let {
    phase,
    phaseElapsedMs,
    phaseDurationMs,
    matchNumber,
    intendedWinner,
    lastWinner,
    scoreA,
    scoreB,
    puckX,
    puckY,
    puckCarrierIndex,
    passCount,
  } = prev;

  phaseElapsedMs += dtMs;
  let sparkles = prev.sparkles;
  const skaters = prev.skaters.map((skater) => ({ ...skater }));

  const speed = phase === 'CELEBRATE' ? 14 : 26;
  for (let i = 0; i < skaters.length; i += 1) {
    const s = skaters[i];
    const dx = s.targetX - s.x;
    const dy = s.targetY - s.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.8) {
      const step = Math.min(dist, speed * dtSec);
      s.x += (dx / dist) * step;
      s.y += (dy / dist) * step;
      if (Math.abs(dx) > 0.25) {
        s.dir = dx >= 0 ? 1 : -1;
      }
      s.strideTick += dtSec * 6;
    } else if (phase === 'SKATE_PASS') {
      const minX = s.team === 'teamA' ? 24 : 74;
      const maxX = s.team === 'teamA' ? 112 : 136;
      s.targetX = minX + clampUnit(rng()) * (maxX - minX);
      s.targetY = 16 + clampUnit(rng()) * 25;
    } else if (phase === 'CELEBRATE') {
      s.strideTick += dtSec * 8;
    }
  }

  if (phase === 'SKATE_PASS') {
    const passSlot = Math.floor(phaseElapsedMs / 1050);
    if (passSlot > passCount) {
      passCount = passSlot;
      const friendlyIndices = intendedWinner === 'teamA' ? [0, 1] : [2, 3];
      puckCarrierIndex =
        puckCarrierIndex === friendlyIndices[0] ? friendlyIndices[1] : friendlyIndices[0];
      events.push('hockey_pass');
    }

    const carrier = skaters[puckCarrierIndex] ?? skaters[0];
    const targetPuckX = carrier.x + carrier.dir * 5;
    const targetPuckY = carrier.y + 3;
    puckX += (targetPuckX - puckX) * Math.min(1, dtSec * 8);
    puckY += (targetPuckY - puckY) * Math.min(1, dtSec * 8);

    if (phaseElapsedMs >= phaseDurationMs) {
      phase = 'SHOOT';
      phaseElapsedMs = 0;
      phaseDurationMs = 950;
      const strikerIdx = intendedWinner === 'teamA' ? 0 : 2;
      puckCarrierIndex = strikerIdx;
      const shooter = skaters[strikerIdx];
      shooter.targetX = intendedWinner === 'teamA' ? 124 : 36;
      shooter.targetY = 28;
      events.push('hockey_pass');
    }
  } else if (phase === 'SHOOT') {
    const goalX = intendedWinner === 'teamA' ? 148 : 12;
    const goalY = 28;
    const t = Math.min(1, phaseElapsedMs / phaseDurationMs);
    puckX += (goalX - puckX) * Math.min(1, dtSec * (4 + t * 8));
    puckY += (goalY - puckY) * Math.min(1, dtSec * 6);

    if (phaseElapsedMs >= phaseDurationMs) {
      puckX = goalX;
      puckY = goalY;
      phase = 'CELEBRATE';
      phaseElapsedMs = 0;
      phaseDurationMs = 2000;
      lastWinner = intendedWinner;
      if (intendedWinner === 'teamA') {
        scoreA = (scoreA + 1) % 10;
      } else {
        scoreB = (scoreB + 1) % 10;
      }
      events.push('hockey_goal');
      sparkles = prev.sparkles.map((sp, idx) => ({
        x: (intendedWinner === 'teamA' ? 132 : 28) + ((idx - 3.5) * 4.5),
        y: 26 + (idx % 2 === 0 ? -3 : 3),
        vy: -8 - (idx % 3) * 3,
        colorIndex: (idx % 3) as 0 | 1 | 2,
        active: true,
      }));
      for (const s of skaters) {
        if (s.team === intendedWinner) {
          s.targetX = intendedWinner === 'teamA' ? 116 : 44;
          s.targetY = s.role === 'attacker' ? 22 : 34;
        }
      }
    }
  } else if (phase === 'CELEBRATE') {
    sparkles = prev.sparkles.map((sp) =>
      sp.active
        ? {
            ...sp,
            y: sp.y + sp.vy * dtSec,
          }
        : sp,
    );

    if (phaseElapsedMs >= phaseDurationMs) {
      phase = 'RESET';
      phaseElapsedMs = 0;
      phaseDurationMs = 850;
      const defaults = buildInitialHockeySkaters();
      for (let i = 0; i < skaters.length; i += 1) {
        skaters[i].targetX = defaults[i].x;
        skaters[i].targetY = defaults[i].y;
      }
    }
  } else if (phase === 'RESET') {
    puckX += (80 - puckX) * Math.min(1, dtSec * 6);
    puckY += (28 - puckY) * Math.min(1, dtSec * 6);
    if (phaseElapsedMs >= phaseDurationMs) {
      const nextWinner: HockeyTeam = clampUnit(rng()) < 0.5 ? 'teamA' : 'teamB';
      return {
        state: {
          phase: 'SKATE_PASS',
          phaseElapsedMs: 0,
          phaseDurationMs: 3600,
          matchNumber: matchNumber + 1,
          intendedWinner: nextWinner,
          lastWinner,
          scoreA,
          scoreB,
          puckX: 80,
          puckY: 28,
          puckCarrierIndex: nextWinner === 'teamA' ? 0 : 2,
          passCount: 0,
          skaters: buildInitialHockeySkaters(),
          sparkles: prev.sparkles.map((sp) => ({ ...sp, active: false })),
          snow,
        },
        events,
      };
    }
  }

  return {
    state: {
      phase,
      phaseElapsedMs,
      phaseDurationMs,
      matchNumber,
      intendedWinner,
      lastWinner,
      scoreA,
      scoreB,
      puckX,
      puckY,
      puckCarrierIndex,
      passCount,
      skaters,
      sparkles,
      snow,
    },
    events,
  };
}

/* -------------------------------------------------------------------------- */
/* Scene B: Frozen Pond Aquarium (160 x 56 coordinate space)                  */
/* -------------------------------------------------------------------------- */

export interface PondFish {
  id: string;
  active: boolean;
  x: number;
  baseY: number;
  y: number;
  dir: 1 | -1;
  speed: number;
  wavePhase: number;
  opacity: number;
  paletteIndex: 0 | 1 | 2;
  lifeMs: number;
  maxLifeMs: number;
  respawnDelayMs: number;
}

export interface PondBubble {
  id: string;
  x: number;
  y: number;
  speedY: number;
  size: 1 | 2;
  active: boolean;
  delayMs: number;
}

export interface PondState {
  rayPhase: number;
  fish: PondFish[];
  bubbles: PondBubble[];
  snow: SnowMote[];
  revealProgress: number;
}

export function createPondState(rng: () => number = Math.random): PondState {
  const fish: PondFish[] = [0, 1, 2, 3].map((idx) => {
    const dir: 1 | -1 = idx % 2 === 0 ? 1 : -1;
    const startActive = idx < 2;
    return {
      id: `fish-${idx}`,
      active: startActive,
      x: startActive ? 30 + idx * 55 : dir === 1 ? 10 : 150,
      baseY: 22 + idx * 7,
      y: 22 + idx * 7,
      dir,
      speed: 7 + clampUnit(rng()) * 5,
      wavePhase: clampUnit(rng()) * Math.PI * 2,
      opacity: startActive ? 0.92 : 0,
      paletteIndex: (idx % 3) as 0 | 1 | 2,
      lifeMs: 0,
      maxLifeMs: 6500 + clampUnit(rng()) * 4500,
      respawnDelayMs: startActive ? 0 : 900 + idx * 900,
    };
  });

  const bubbles: PondBubble[] = [0, 1, 2, 3, 4, 5].map((idx) => ({
    id: `bubble-${idx}`,
    x: 24 + idx * 23,
    y: 46 - (idx % 3) * 8,
    speedY: 7 + (idx % 3) * 2.5,
    size: idx % 2 === 0 ? 1 : 2,
    active: idx < 3,
    delayMs: idx < 3 ? 0 : 500 + idx * 450,
  }));

  return {
    rayPhase: 0,
    fish,
    bubbles,
    snow: buildInitialSnow(8, rng),
    revealProgress: 0,
  };
}

export function stepPondState(
  prev: PondState,
  rawDtMs: number,
  rng: () => number = Math.random,
): { state: PondState; events: WinterSceneSoundEvent[] } {
  const dtMs = clampDt(rawDtMs);
  if (dtMs === 0) return { state: prev, events: [] };
  const dtSec = dtMs / 1000;
  const events: WinterSceneSoundEvent[] = [];

  const snow = prev.snow.map((mote) => {
    let nextY = mote.y + mote.speedY * 0.65 * dtSec;
    let nextX = mote.x + mote.driftX * 0.6 * dtSec;
    if (nextY > 11) nextY = 0.5;
    if (nextX < 1) nextX = 158;
    if (nextX > 158) nextX = 1;
    return { ...mote, x: nextX, y: nextY };
  });

  const fish = prev.fish.map((item) => {
    if (!item.active) {
      const remaining = item.respawnDelayMs - dtMs;
      if (remaining > 0) {
        return { ...item, respawnDelayMs: remaining, opacity: 0 };
      }
      const nextDir: 1 | -1 = clampUnit(rng()) < 0.5 ? 1 : -1;
      const baseY = 20 + clampUnit(rng()) * 25;
      return {
        ...item,
        active: true,
        dir: nextDir,
        x: nextDir === 1 ? 14 + clampUnit(rng()) * 22 : 146 - clampUnit(rng()) * 22,
        baseY,
        y: baseY,
        speed: 6.5 + clampUnit(rng()) * 4.5,
        wavePhase: clampUnit(rng()) * Math.PI * 2,
        opacity: 0.04,
        lifeMs: 0,
        maxLifeMs: 6500 + clampUnit(rng()) * 4500,
        respawnDelayMs: 0,
      };
    }

    const lifeMs = item.lifeMs + dtMs;
    const x = item.x + item.dir * item.speed * dtSec;
    const wavePhase = item.wavePhase + dtSec * 2.1;
    const y = Math.max(17, Math.min(48, item.baseY + Math.sin(wavePhase) * 1.6));

    const fadeIn = Math.min(1, lifeMs / 950);
    const fadeOut = Math.max(0, Math.min(1, (item.maxLifeMs - lifeMs) / 950));
    const opacity = Math.min(fadeIn, fadeOut);

    if (lifeMs >= item.maxLifeMs || x < 4 || x > 156) {
      return {
        ...item,
        active: false,
        opacity: 0,
        lifeMs: 0,
        respawnDelayMs: 1200 + clampUnit(rng()) * 2600,
      };
    }

    return {
      ...item,
      x,
      y,
      wavePhase,
      lifeMs,
      opacity,
    };
  });

  const bubbles = prev.bubbles.map((b) => {
    if (!b.active) {
      const delayMs = b.delayMs - dtMs;
      if (delayMs > 0) return { ...b, delayMs };
      return {
        ...b,
        active: true,
        x: 18 + clampUnit(rng()) * 124,
        y: 44 + clampUnit(rng()) * 7,
        delayMs: 0,
      };
    }
    const y = b.y - b.speedY * dtSec;
    if (y <= 13) {
      events.push('pond_bubble');
      return {
        ...b,
        active: false,
        y: 48,
        delayMs: 1400 + clampUnit(rng()) * 2400,
      };
    }
    return { ...b, y };
  });

  return {
    state: {
      rayPhase: (prev.rayPhase + dtSec * 0.65) % (Math.PI * 2),
      fish,
      bubbles,
      snow,
      revealProgress: Math.min(1, prev.revealProgress + dtSec * 0.7),
    },
    events: events.slice(0, 1),
  };
}

/* -------------------------------------------------------------------------- */
/* Scene C: Growing Meadow with Grazing Cow (160 x 56 coordinate space)       */
/* -------------------------------------------------------------------------- */

export type CowPhase = 'ENTERING' | 'WALKING' | 'GRAZING' | 'RESTING';

export interface MeadowPatch {
  id: number;
  x: number;
  y: number;
  growth: number; // 0 (bare/eaten) -> 3 (tall lush grass)
  hasFlower: boolean;
  flowerColorIndex: 0 | 1 | 2;
  regrowDelayMs: number;
}

export interface MeadowCow {
  x: number;
  y: number;
  dir: 1 | -1;
  phase: CowPhase;
  targetPatchId: number;
  strideTick: number;
  phaseTimerMs: number;
  grazeProgressMs: number;
}

export interface MeadowState {
  breezePhase: number;
  patches: MeadowPatch[];
  cow: MeadowCow;
}

const MAX_MEADOW_FLOWERS = 6;

export function createMeadowState(rng: () => number = Math.random): MeadowState {
  const patches: MeadowPatch[] = Array.from({ length: 14 }, (_, id) => {
    const col = id % 7;
    const row = Math.floor(id / 7);
    const initialGrowth = 1.4 + clampUnit(rng()) * 1.5;
    return {
      id,
      x: 16 + col * 21 + (row === 1 ? 6 : 0),
      y: row === 0 ? 33 : 44,
      growth: Number(initialGrowth.toFixed(2)),
      hasFlower: initialGrowth >= 2.55 && id % 3 === 1,
      flowerColorIndex: (id % 3) as 0 | 1 | 2,
      regrowDelayMs: 0,
    };
  });

  const targetPatch = patches.find((p) => p.growth >= 1.5) ?? patches[2];
  return {
    breezePhase: 0,
    patches,
    cow: {
      x: 4,
      y: targetPatch.y - 3,
      dir: 1,
      phase: 'ENTERING',
      targetPatchId: targetPatch.id,
      strideTick: 0,
      phaseTimerMs: 0,
      grazeProgressMs: 0,
    },
  };
}

function chooseNextGrazingPatch(
  patches: MeadowPatch[],
  currentPatchId: number,
  rng: () => number,
): MeadowPatch {
  const mature = patches.filter((p) => p.id !== currentPatchId && p.growth >= 1.6);
  if (mature.length > 0) {
    return mature[Math.floor(clampUnit(rng()) * mature.length)] ?? mature[0];
  }
  const growing = patches.filter((p) => p.id !== currentPatchId && p.growth >= 0.8);
  if (growing.length > 0) {
    return growing[Math.floor(clampUnit(rng()) * growing.length)] ?? growing[0];
  }
  return patches[(currentPatchId + 3) % patches.length];
}

export function stepMeadowState(
  prev: MeadowState,
  rawDtMs: number,
  rng: () => number = Math.random,
): { state: MeadowState; events: WinterSceneSoundEvent[] } {
  const dtMs = clampDt(rawDtMs);
  if (dtMs === 0) return { state: prev, events: [] };
  const dtSec = dtMs / 1000;
  const events: WinterSceneSoundEvent[] = [];

  let activeFlowers = prev.patches.filter((p) => p.hasFlower).length;

  const patches = prev.patches.map((patch) => {
    const isTargetBeingEaten =
      prev.cow.phase === 'GRAZING' && prev.cow.targetPatchId === patch.id;

    if (isTargetBeingEaten) {
      return { ...patch };
    }

    if (patch.regrowDelayMs > 0) {
      return {
        ...patch,
        regrowDelayMs: Math.max(0, patch.regrowDelayMs - dtMs),
      };
    }

    if (patch.growth < 3) {
      const nextGrowth = Math.min(3, patch.growth + dtSec * 0.22);
      let hasFlower = patch.hasFlower;
      if (
        !hasFlower &&
        nextGrowth >= 2.65 &&
        activeFlowers < MAX_MEADOW_FLOWERS &&
        clampUnit(rng()) < dtSec * 0.35
      ) {
        hasFlower = true;
        activeFlowers += 1;
        events.push('meadow_bloom');
      }
      return {
        ...patch,
        growth: nextGrowth,
        hasFlower,
        flowerColorIndex: hasFlower
          ? patch.flowerColorIndex
          : (Math.floor(clampUnit(rng()) * 3) as 0 | 1 | 2),
      };
    }

    return { ...patch };
  });

  const cow: MeadowCow = { ...prev.cow };
  const targetPatch = patches[cow.targetPatchId] ?? patches[0];

  if (cow.phase === 'ENTERING' || cow.phase === 'WALKING') {
    const goalX = targetPatch.x - cow.dir * 5;
    const goalY = targetPatch.y - 3;
    const dx = goalX - cow.x;
    const dy = goalY - cow.y;
    const dist = Math.hypot(dx, dy);

    if (dist > 1.2) {
      const walkSpeed = cow.phase === 'ENTERING' ? 11 : 9.5;
      const step = Math.min(dist, walkSpeed * dtSec);
      cow.x += (dx / dist) * step;
      cow.y += (dy / dist) * step;
      if (Math.abs(dx) > 0.2) {
        cow.dir = dx >= 0 ? 1 : -1;
      }
      cow.strideTick += dtSec * 4.5;
    } else {
      cow.x = goalX;
      cow.y = goalY;
      cow.phase = targetPatch.growth >= 0.7 ? 'GRAZING' : 'RESTING';
      cow.phaseTimerMs = 0;
      cow.grazeProgressMs = 0;
    }
  } else if (cow.phase === 'GRAZING') {
    cow.phaseTimerMs += dtMs;
    cow.grazeProgressMs += dtMs;

    if (cow.grazeProgressMs >= 520) {
      cow.grazeProgressMs = 0;
      const idx = patches.findIndex((p) => p.id === cow.targetPatchId);
      if (idx >= 0) {
        const nextGrowth = Math.max(0, patches[idx].growth - 0.85);
        patches[idx] = {
          ...patches[idx],
          growth: nextGrowth,
          hasFlower: nextGrowth >= 1.5 ? patches[idx].hasFlower : false,
          regrowDelayMs: nextGrowth <= 0.05 ? 1600 : 900,
        };
        events.push('meadow_graze');
        if (nextGrowth <= 0.05) {
          cow.phase = 'RESTING';
          cow.phaseTimerMs = 0;
        }
      }
    }

    if (cow.phaseTimerMs >= 2400) {
      cow.phase = 'RESTING';
      cow.phaseTimerMs = 0;
    }
  } else if (cow.phase === 'RESTING') {
    cow.phaseTimerMs += dtMs;
    if (cow.phaseTimerMs >= 1100) {
      const nextTarget = chooseNextGrazingPatch(patches, cow.targetPatchId, rng);
      cow.targetPatchId = nextTarget.id;
      cow.dir = nextTarget.x >= cow.x ? 1 : -1;
      cow.phase = 'WALKING';
      cow.phaseTimerMs = 0;
      cow.grazeProgressMs = 0;
    }
  }

  return {
    state: {
      breezePhase: (prev.breezePhase + dtSec * 1.4) % (Math.PI * 2),
      patches,
      cow,
    },
    events: events.slice(0, 1),
  };
}
