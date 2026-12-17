import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import {
  createHockeyState,
  createMeadowState,
  createPondState,
  shouldAnimateScene,
  shouldPlaySceneAudio,
  stepHockeyState,
  stepMeadowState,
  stepPondState,
  type HockeyState,
  type MeadowState,
  type PondState,
  type WinterSceneKind,
  type WinterSceneSoundEvent,
} from './sceneTypes';
import { PixelIceHockeyScene } from './PixelIceHockeyScene';
import { FrozenPondScene } from './FrozenPondScene';
import { GrowingMeadowScene } from './GrowingMeadowScene';
import { winterAudio } from './winterAudio';

interface WinterSceneHostProps {
  scene: WinterSceneKind;
  active: boolean;
  compact?: boolean;
  isFocused: boolean;
  isPointerPressed: boolean;
  isComposing: boolean;
  valueLength: number;
}

const SCENE_LABELS: Record<WinterSceneKind, string> = {
  hockey: 'Pixel Ice Hockey',
  pond: 'Frozen Pond Aquarium',
  meadow: 'Growing Meadow',
};

const FRAME_INTERVAL_MS = 52; // ~19 fps gentle loop for crisp pixel animation & low battery draw

export const WinterSceneHost: React.FC<WinterSceneHostProps> = ({
  scene,
  active,
  compact = false,
  isFocused,
  isPointerPressed,
  isComposing,
  valueLength,
}) => {
  const hostId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const motionReduced = useReducedMotion();
  const prefersReducedMotion = Boolean(motionReduced);

  const [isPageHidden, setIsPageHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.hidden) : false,
  );
  const [isVisibleInViewport, setIsVisibleInViewport] = useState<boolean>(true);
  const [activeAudioHostId, setActiveAudioHostId] = useState<string | null>(() =>
    winterAudio.getActiveHostId(),
  );

  const [hockeyState, setHockeyState] = useState<HockeyState>(() => createHockeyState());
  const [pondState, setPondState] = useState<PondState>(() => createPondState());
  const [meadowState, setMeadowState] = useState<MeadowState>(() => createMeadowState());

  const isSoundActiveForThisHost = activeAudioHostId === hostId;

  const runtimeConditions = useMemo(
    () => ({
      valueLength,
      isFocused,
      isPointerPressed,
      isComposing,
      isPageHidden,
      isVisibleInViewport,
      prefersReducedMotion,
    }),
    [
      valueLength,
      isFocused,
      isPointerPressed,
      isComposing,
      isPageHidden,
      isVisibleInViewport,
      prefersReducedMotion,
    ],
  );

  const canAnimate = active && shouldAnimateScene(runtimeConditions);
  const canPlayAudio =
    active &&
    shouldPlaySceneAudio({
      ...runtimeConditions,
      soundEnabled: isSoundActiveForThisHost,
    });

  // Subscribe to global single-channel audio state
  useEffect(() => {
    return winterAudio.subscribe((nextHostId) => {
      setActiveAudioHostId(nextHostId);
    });
  }, []);

  // Track page visibility cleanly
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const handleVisibility = () => {
      const hidden = Boolean(document.hidden);
      setIsPageHidden(hidden);
      if (hidden) {
        winterAudio.stopHost(hostId);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [hostId]);

  // Pause animation & audio when scrolled off-screen
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const el = containerRef.current;
    if (!el) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        const visible = entry.isIntersecting || entry.intersectionRatio > 0;
        setIsVisibleInViewport(visible);
        if (!visible) {
          winterAudio.stopHost(hostId);
        }
      },
      { threshold: 0.05 },
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [hostId]);

  // Stop audio immediately whenever scene stops, pauses, loses eligibility, or unmounts
  useEffect(() => {
    if (!canPlayAudio && isSoundActiveForThisHost) {
      winterAudio.stopHost(hostId);
    } else if (canPlayAudio && isSoundActiveForThisHost) {
      winterAudio.syncSceneForActiveHost(hostId, scene);
    }
  }, [canPlayAudio, isSoundActiveForThisHost, hostId, scene]);

  useEffect(() => {
    return () => {
      winterAudio.stopHost(hostId);
    };
  }, [hostId]);

  // Single bounded requestAnimationFrame loop while active & visible
  useEffect(() => {
    if (!canAnimate || typeof window === 'undefined') return undefined;

    let rafId: number | null = null;
    let lastTs = 0;
    let accumulator = 0;

    const emitAudioEvents = (events: WinterSceneSoundEvent[]) => {
      if (!canPlayAudio || events.length === 0) return;
      for (const evt of events) {
        winterAudio.triggerEvent(hostId, evt);
      }
    };

    const tick = (now: number) => {
      if (lastTs === 0) {
        lastTs = now;
      }
      const elapsed = now - lastTs;
      lastTs = now;
      accumulator += elapsed;

      if (accumulator >= FRAME_INTERVAL_MS) {
        const stepMs = Math.min(accumulator, 80);
        accumulator = 0;

        if (scene === 'hockey') {
          setHockeyState((prev) => {
            const { state, events } = stepHockeyState(prev, stepMs);
            emitAudioEvents(events);
            return state;
          });
        } else if (scene === 'pond') {
          setPondState((prev) => {
            const { state, events } = stepPondState(prev, stepMs);
            emitAudioEvents(events);
            return state;
          });
        } else {
          setMeadowState((prev) => {
            const { state, events } = stepMeadowState(prev, stepMs);
            emitAudioEvents(events);
            return state;
          });
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [canAnimate, canPlayAudio, hostId, scene]);

  if (!active) {
    return null;
  }

  const handleToggleSound = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (prefersReducedMotion) return;
    if (isSoundActiveForThisHost) {
      winterAudio.stopHost(hostId);
    } else {
      winterAudio.activateHost(hostId, scene);
    }
  };

  const stopBubble = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const sizeClass = compact
    ? 'w-[104px] h-[36px] sm:w-[116px] sm:h-[40px]'
    : 'w-[144px] h-[50px] sm:w-[168px] sm:h-[58px]';

  const sceneTitle = SCENE_LABELS[scene];

  return (
    <div
      ref={containerRef}
      data-winter-scene={scene}
      data-winter-reduced-motion={prefersReducedMotion ? 'true' : 'false'}
      className={`pointer-events-none relative overflow-hidden rounded-xl border border-white/25 bg-[#0A2A3E]/88 shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_4px_12px_-4px_rgba(8,30,44,0.38)] ${sizeClass}`}
    >
      <div className="h-full w-full pointer-events-none" aria-hidden="true">
        {scene === 'hockey' ? (
          <PixelIceHockeyScene state={hockeyState} reducedMotion={prefersReducedMotion} />
        ) : scene === 'pond' ? (
          <FrozenPondScene state={pondState} reducedMotion={prefersReducedMotion} />
        ) : (
          <GrowingMeadowScene state={meadowState} reducedMotion={prefersReducedMotion} />
        )}
      </div>

      {/* Accessible explicit opt-in sound toggle (OFF by default, never auto-plays) */}
      <button
        type="button"
        aria-pressed={isSoundActiveForThisHost}
        disabled={prefersReducedMotion}
        onClick={handleToggleSound}
        onPointerDown={stopBubble}
        onMouseDown={stopBubble}
        onTouchStart={stopBubble}
        aria-label={
          prefersReducedMotion
            ? `${sceneTitle} sound disabled while reduced motion is active`
            : isSoundActiveForThisHost
              ? `Mute ${sceneTitle} sound`
              : `Enable gentle ${sceneTitle} sound`
        }
        title={
          prefersReducedMotion
            ? 'Sound paused for reduced motion'
            : isSoundActiveForThisHost
              ? `Mute ${sceneTitle} sound`
              : `Play gentle ${sceneTitle} sound`
        }
        className={`pointer-events-auto absolute right-1 top-1 z-10 inline-flex items-center justify-center rounded-md border border-white/25 bg-[#071E2D]/82 text-[#D9F3FF] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#7CE7FF] ${
          compact ? 'h-5 w-5' : 'h-6 w-6'
        } ${
          prefersReducedMotion
            ? 'opacity-45 cursor-not-allowed'
            : 'hover:bg-[#0D354D] hover:text-white cursor-pointer'
        }`}
      >
        {isSoundActiveForThisHost ? (
          <Volume2 className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} aria-hidden="true" />
        ) : (
          <VolumeX className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} aria-hidden="true" />
        )}
      </button>
    </div>
  );
};
