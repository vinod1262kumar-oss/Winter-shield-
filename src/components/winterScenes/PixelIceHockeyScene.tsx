import React from 'react';
import type { HockeyState } from './sceneTypes';

interface PixelIceHockeySceneProps {
  state: HockeyState;
  reducedMotion?: boolean;
}

const SPARKLE_COLORS = ['#FFF6B3', '#7CE7FF', '#73F2C0'] as const;

export const PixelIceHockeyScene: React.FC<PixelIceHockeySceneProps> = ({
  state,
  reducedMotion = false,
}) => {
  const celebrating = !reducedMotion && state.phase === 'CELEBRATE';

  return (
    <svg
      viewBox="0 0 160 56"
      className="h-full w-full block select-none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {/* Dark icy-blue rink enclosure */}
      <rect x="0" y="0" width="160" height="56" fill="#0A2A3E" />
      <rect x="2" y="2" width="156" height="52" rx="3" fill="#103850" />
      {/* Ice surface */}
      <rect x="4" y="8" width="152" height="44" rx="2" fill="#19516E" />
      <rect x="4" y="8" width="152" height="3" fill="#256B8A" opacity="0.7" />

      {/* Center line & blue lines */}
      <rect x="79" y="8" width="2" height="44" fill="#D45757" opacity="0.65" />
      <rect x="52" y="8" width="1" height="44" fill="#4BA3C7" opacity="0.6" />
      <rect x="107" y="8" width="1" height="44" fill="#4BA3C7" opacity="0.6" />
      {/* Center face-off ring (pixelized box ring) */}
      <rect x="73" y="23" width="14" height="1" fill="#4BA3C7" opacity="0.55" />
      <rect x="73" y="34" width="14" height="1" fill="#4BA3C7" opacity="0.55" />
      <rect x="73" y="24" width="1" height="10" fill="#4BA3C7" opacity="0.55" />
      <rect x="86" y="24" width="1" height="10" fill="#4BA3C7" opacity="0.55" />
      <rect x="79" y="28" width="2" height="2" fill="#7CE7FF" opacity="0.8" />

      {/* Score indicator pips (subtle pixel dots on top boards) */}
      {Array.from({ length: Math.min(state.scoreA, 5) }, (_, idx) => (
        <rect
          key={`sa-${idx}`}
          x={60 + idx * 3}
          y={4}
          width="2"
          height="2"
          fill="#5CF2C7"
        />
      ))}
      {Array.from({ length: Math.min(state.scoreB, 5) }, (_, idx) => (
        <rect
          key={`sb-${idx}`}
          x={90 + idx * 3}
          y={4}
          width="2"
          height="2"
          fill="#FF8A7A"
        />
      ))}

      {/* Left Goal */}
      <rect x="6" y="21" width="6" height="16" fill="#0C2433" opacity="0.55" />
      <rect x="6" y="20" width="7" height="2" fill="#F06868" />
      <rect x="6" y="36" width="7" height="2" fill="#F06868" />
      <rect x="5" y="20" width="2" height="18" fill="#E6F4F9" />

      {/* Right Goal */}
      <rect x="148" y="21" width="6" height="16" fill="#0C2433" opacity="0.55" />
      <rect x="147" y="20" width="7" height="2" fill="#F06868" />
      <rect x="147" y="36" width="7" height="2" fill="#F06868" />
      <rect x="153" y="20" width="2" height="18" fill="#E6F4F9" />

      {/* 4 Miniature Pixel Skaters */}
      {state.skaters.map((skater) => {
        const px = Math.round(skater.x);
        const isWinnerHop = celebrating && skater.team === state.lastWinner;
        const hopOffset = isWinnerHop && Math.floor(skater.strideTick) % 2 === 0 ? -2 : 0;
        const py = Math.round(skater.y) + hopOffset;
        const jersey = skater.team === 'teamA' ? '#25D19F' : '#F26B5B';
        const trim = skater.team === 'teamA' ? '#D4FFF1' : '#FFE2DC';
        const stickX = skater.dir === 1 ? px + 3 : px - 5;
        const stride = Math.floor(skater.strideTick) % 2;

        return (
          <g key={skater.id}>
            {/* Ice shadow */}
            <rect x={px - 2} y={Math.round(skater.y) + 5} width="5" height="1" fill="#0B2A3A" opacity="0.55" />
            {/* Helmet */}
            <rect x={px - 1} y={py - 4} width="3" height="2" fill={trim} />
            {/* Face */}
            <rect x={px - 1} y={py - 2} width="3" height="2" fill="#F5CFA8" />
            {/* Jersey */}
            <rect x={px - 2} y={py} width="5" height="3" fill={jersey} />
            {/* Skates (alternating pixel stride) */}
            <rect x={px - 2 + stride} y={py + 3} width="2" height="2" fill="#0B1F2C" />
            <rect x={px + 1 - stride} y={py + 3} width="2" height="2" fill="#D5EEF7" />
            {/* Hockey stick */}
            <rect
              x={stickX}
              y={isWinnerHop ? py - 3 : py + 1}
              width="2"
              height="1"
              fill="#D9B482"
            />
            <rect
              x={stickX + (skater.dir === 1 ? 1 : 0)}
              y={isWinnerHop ? py - 2 : py + 2}
              width="1"
              height="2"
              fill="#D9B482"
            />
          </g>
        );
      })}

      {/* Puck */}
      <rect
        x={Math.round(state.puckX) - 1}
        y={Math.round(state.puckY) - 1}
        width="3"
        height="2"
        fill="#08131A"
      />
      <rect
        x={Math.round(state.puckX)}
        y={Math.round(state.puckY) - 1}
        width="1"
        height="1"
        fill="#8AE2FF"
        opacity="0.7"
      />

      {/* Goal Celebration Sparkles */}
      {celebrating &&
        state.sparkles.map((sp, idx) =>
          sp.active ? (
            <rect
              key={`sp-${idx}`}
              x={Math.round(sp.x)}
              y={Math.round(sp.y)}
              width="2"
              height="2"
              fill={SPARKLE_COLORS[sp.colorIndex]}
            />
          ) : null,
        )}

      {/* Drifting Snow Motes */}
      {state.snow.map((mote, idx) => (
        <rect
          key={`sn-${idx}`}
          x={Math.round(mote.x)}
          y={Math.round(mote.y)}
          width="1"
          height="1"
          fill="#E5F6FF"
          opacity="0.6"
        />
      ))}
    </svg>
  );
};
