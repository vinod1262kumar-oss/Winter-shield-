import React from 'react';
import type { PondState } from './sceneTypes';

interface FrozenPondSceneProps {
  state: PondState;
  reducedMotion?: boolean;
}

const FISH_PALETTES = [
  { body: '#FF9B6A', fin: '#FFD9B3', eye: '#0E2230' },
  { body: '#5CE1E6', fin: '#D4FAFF', eye: '#0E2230' },
  { body: '#F7D26A', fin: '#FFF4C4', eye: '#0E2230' },
] as const;

export const FrozenPondScene: React.FC<FrozenPondSceneProps> = ({
  state,
  reducedMotion = false,
}) => {
  const rayShift = reducedMotion ? 0 : Math.round(Math.sin(state.rayPhase) * 3);
  const revealR = (reducedMotion ? 1 : Math.min(1, Math.max(0, state.revealProgress))) * 210;

  return (
    <svg
      viewBox="0 0 160 56"
      className="h-full w-full block select-none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <clipPath id="pondWaterReveal">
          <circle cx="0" cy="56" r={revealR} />
        </clipPath>
      </defs>

      {/* Frozen surface crust & snow bank (always visible) */}
      <rect x="0" y="0" width="160" height="8" fill="#123F56" />
      <rect x="0" y="8" width="160" height="3" fill="#B5E5F8" opacity="0.72" />
      <rect x="0" y="10" width="160" height="2" fill="#E3F7FF" opacity="0.82" />
      <rect x="22" y="9" width="12" height="1" fill="#599EC0" opacity="0.65" />
      <rect x="108" y="9" width="16" height="1" fill="#599EC0" opacity="0.65" />

      {/* Water depths, light shafts, fish, and bubbles revealed organically from bottom-left corner */}
      <g clipPath="url(#pondWaterReveal)">
        <rect x="0" y="0" width="160" height="56" fill="#0A2A3E" />
        <rect x="0" y="11" width="160" height="16" fill="#12425E" />
        <rect x="0" y="27" width="160" height="16" fill="#0E364E" />
        <rect x="0" y="43" width="160" height="13" fill="#0A283A" />

        {/* Soft underwater light shafts */}
        <polygon
          points={`${28 + rayShift},11 ${40 + rayShift},11 ${56 + rayShift},56 ${38 + rayShift},56`}
          fill="#7CE7FF"
          opacity="0.08"
        />
        <polygon
          points={`${84 - rayShift},11 ${98 - rayShift},11 ${114 - rayShift},56 ${94 - rayShift},56`}
          fill="#8EF3E3"
          opacity="0.07"
        />

        {/* Pond floor pebbles & tiny winter reeds */}
        <rect x="14" y="51" width="5" height="2" fill="#1A4F63" />
        <rect x="64" y="52" width="7" height="2" fill="#184759" />
        <rect x="122" y="51" width="6" height="2" fill="#1A4F63" />
        <rect x="28" y="45" width="2" height="9" fill="#23706E" />
        <rect x="31" y="47" width="1" height="7" fill="#2D8B85" />
        <rect x="134" y="46" width="2" height="8" fill="#23706E" />
        <rect x="137" y="48" width="1" height="6" fill="#2D8B85" />

        {/* Colourful miniature fish swimming beneath the ice (only after initial water reveal) */}
        {state.revealProgress >= 0.25 &&
          state.fish.map((fish) => {
            if (!fish.active || fish.opacity <= 0.02) return null;
            const palette = FISH_PALETTES[fish.paletteIndex];
            const fx = Math.round(fish.x);
            const fy = Math.round(fish.y);
            const facingRight = fish.dir === 1;
            const tailX = facingRight ? fx - 4 : fx + 3;
            const headX = facingRight ? fx + 2 : fx - 2;

            return (
              <g key={fish.id} opacity={Number(fish.opacity.toFixed(2))}>
                <rect x={tailX} y={fy - 1} width="2" height="3" fill={palette.fin} />
                <rect x={fx - 2} y={fy - 1} width="5" height="3" fill={palette.body} />
                <rect x={fx - 1} y={fy - 2} width="3" height="1" fill={palette.fin} />
                <rect x={headX} y={fy} width="1" height="1" fill={palette.eye} />
              </g>
            );
          })}

        {/* Gentle rising bubbles */}
        {state.revealProgress >= 0.25 &&
          state.bubbles.map((bubble) =>
            bubble.active ? (
              <rect
                key={bubble.id}
                x={Math.round(bubble.x)}
                y={Math.round(bubble.y)}
                width={bubble.size}
                height={bubble.size}
                fill="#C9F4FF"
                opacity="0.72"
              />
            ) : null,
          )}
      </g>

      {/* Subtle snow particles above the frozen surface */}
      {state.snow.map((mote, idx) => (
        <rect
          key={`pond-sn-${idx}`}
          x={Math.round(mote.x)}
          y={Math.round(mote.y)}
          width="1"
          height="1"
          fill="#E8F8FF"
          opacity="0.65"
        />
      ))}
    </svg>
  );
};
