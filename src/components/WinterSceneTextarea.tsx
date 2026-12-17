import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  resolveIdleResumeScene,
  resolveInitialScene,
  shouldDisplaySceneOverlay,
  type WinterSceneKind,
  type WinterScenePreference,
} from './winterScenes/sceneTypes';
import { WinterSceneHost } from './winterScenes/WinterSceneHost';

export interface WinterSceneTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  initialScene: WinterScenePreference;
  compactScene?: boolean;
  idleResumeDelayMs?: number;
  sceneCooldownMs?: number;
  wrapperClassName?: string;
}

function measureValueLength(
  value: string | number | readonly string[] | undefined,
  defaultValue: string | number | readonly string[] | undefined,
): number {
  const current = value !== undefined ? value : defaultValue;
  if (typeof current === 'string') return current.length;
  if (typeof current === 'number') return String(current).length;
  if (Array.isArray(current)) return current.join('').length;
  return 0;
}

export const WinterSceneTextarea: React.FC<WinterSceneTextareaProps> = ({
  initialScene,
  compactScene = false,
  idleResumeDelayMs = 900,
  sceneCooldownMs = 5000,
  wrapperClassName = 'relative w-full',
  className = '',
  value,
  defaultValue,
  disabled,
  readOnly,
  onChange,
  onFocus,
  onBlur,
  onPointerDown,
  onTouchStart,
  onCompositionStart,
  onCompositionEnd,
  ...rest
}) => {
  const [scene, setScene] = useState<WinterSceneKind>(() =>
    resolveInitialScene(initialScene),
  );
  const lastSelectedAtRef = useRef<number>(Date.now());
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isFocused, setIsFocused] = useState(false);
  const [isPointerPressed, setIsPointerPressed] = useState(false);
  const [isComposing, setIsComposing] = useState(false);
  const [uncontrolledLen, setUncontrolledLen] = useState(() =>
    measureValueLength(value, defaultValue),
  );

  const currentLen =
    value !== undefined ? measureValueLength(value, undefined) : uncontrolledLen;

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  // Cancel any pending resume if user types or focuses again
  useEffect(() => {
    if (currentLen > 0 || isFocused || isPointerPressed || isComposing) {
      clearIdleTimer();
    }
  }, [currentLen, isFocused, isPointerPressed, isComposing, clearIdleTimer]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      clearIdleTimer();
    };
  }, [clearIdleTimer]);

  const handlePointerDown = (e: React.PointerEvent<HTMLTextAreaElement>) => {
    clearIdleTimer();
    setIsPointerPressed(true);
    onPointerDown?.(e);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLTextAreaElement>) => {
    setIsPointerPressed(false);
    rest.onPointerCancel?.(e);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLTextAreaElement>) => {
    clearIdleTimer();
    setIsPointerPressed(true);
    onTouchStart?.(e);
  };

  const handleFocus = (e: React.FocusEvent<HTMLTextAreaElement>) => {
    clearIdleTimer();
    setIsFocused(true);
    setIsPointerPressed(false);
    onFocus?.(e);
  };

  const handleCompositionStart = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    clearIdleTimer();
    setIsComposing(true);
    onCompositionStart?.(e);
  };

  const handleCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    setIsComposing(false);
    setUncontrolledLen(e.currentTarget.value.length);
    onCompositionEnd?.(e);
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setUncontrolledLen(e.currentTarget.value.length);
    onChange?.(e);
  };

  const handleBlur = (e: React.FocusEvent<HTMLTextAreaElement>) => {
    const valLen = e.currentTarget.value.length;
    setIsFocused(false);
    setIsPointerPressed(false);
    setUncontrolledLen(valLen);
    onBlur?.(e);

    clearIdleTimer();
    if (valLen === 0 && !disabled && !readOnly) {
      idleTimerRef.current = setTimeout(() => {
        idleTimerRef.current = null;
        if (typeof document !== 'undefined' && document.hidden) {
          return;
        }
        const now = Date.now();
        setScene((prevScene) => {
          const decision = resolveIdleResumeScene({
            currentScene: prevScene,
            lastSelectedAt: lastSelectedAtRef.current,
            now,
            cooldownMs: sceneCooldownMs,
          });
          lastSelectedAtRef.current = decision.selectedAt;
          return decision.scene;
        });
      }, idleResumeDelayMs);
    }
  };

  const showOverlay =
    !disabled &&
    !readOnly &&
    shouldDisplaySceneOverlay({
      valueLength: currentLen,
      isFocused,
      isPointerPressed,
      isComposing,
    });

  return (
    <div className={wrapperClassName}>
      <textarea
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        readOnly={readOnly}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onPointerDown={handlePointerDown}
        onPointerCancel={handlePointerCancel}
        onTouchStart={handleTouchStart}
        onCompositionStart={handleCompositionStart}
        onCompositionEnd={handleCompositionEnd}
        className={className}
        {...rest}
      />

      {showOverlay ? (
        <div
          className={`pointer-events-none absolute z-[1] ${
            compactScene ? 'bottom-1.5 right-1.5' : 'bottom-2 right-2'
          }`}
        >
          <WinterSceneHost
            scene={scene}
            active={showOverlay}
            compact={compactScene}
            isFocused={isFocused}
            isPointerPressed={isPointerPressed}
            isComposing={isComposing}
            valueLength={currentLen}
          />
        </div>
      ) : null}
    </div>
  );
};
