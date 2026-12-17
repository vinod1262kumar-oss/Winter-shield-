import React from 'react';
import type { MeadowState } from './sceneTypes';

interface GrowingMeadowSceneProps {
  state: MeadowState;
  reducedMotion?: boolean;
}

const FLOWER_COLORS = ['#FFF9EA', '#FBD865', '#87CEFA'] as const;

export const GrowingMeadowScene: React.FC<GrowingMeadowSceneProps> = ({
  state,
  reducedMotion = false,
}) => {
  const { cow, patches } = state;
  const cowX = Math.round(cow.x);
  const cowY = Math.round(cow.y);
  const grazing = !reducedMotion && cow.phase === 'GRAZING';
  const walking = !reducedMotion && (cow.phase === 'WALKING' || cow.phase === 'ENTERING');
  const legSwap = walking ? Math.floor(cow.strideTick) % 2 : 0;
  const bobY = walking && legSwap === 1 ? -1 : 0;
  const sway = reducedMotion ? 0 : Math.round(Math.sin(state.breezePhase));

  return (
    <svg
      viewBox="0 0 160 56"
      className="h-full w-full block select-none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {/* Peaceful alpine dusk sky matching WinterShield dark teal-blue tone */}
      <rect x="0" y="0" width="160" height="26" fill="#0E3444" />
      <rect x="0" y="14" width="160" height="12" fill="#154754" />
      {/* Soft distant mountain ridge */}
      <polygon points="0,26 24,14 52,26" fill="#1C5761" opacity="0.65" />
      <polygon points="44,26 78,12 114,26" fill="#1F5F69" opacity="0.7" />
      <polygon points="98,26 132,15 160,26" fill="#1B525C" opacity="0.65" />

      {/* Meadow ground tiers */}
      <rect x="0" y="25" width="160" height="10" fill="#1D593D" />
      <rect x="0" y="35" width="160" height="21" fill="#174731" />
      <rect x="0" y="48" width="160" height="8" fill="#133A28" />

      {/* Growing Grass Patches & Wildflowers */}
      {patches.map((patch) => {
        const px = Math.round(patch.x);
        const py = Math.round(patch.y);
        const stage = patch.growth;
        const bladeSway = stage >= 2 ? sway : 0;

        return (
          <g key={patch.id}>
            {/* Bare soil / trimmed stubble mark */}
            <rect x={px - 3} y={py + 1} width="7" height="2" fill="#23573B" opacity="0.9" />

            {/* Stage 1+: young grass sprouts */}
            {stage >= 0.65 && (
              <>
                <rect x={px - 2} y={py - 1} width="1" height="2" fill="#46A868" />
                <rect x={px + 1} y={py - 1} width="1" height="2" fill="#52BA75" />
              </>
            )}

            {/* Stage 2+: medium blades */}
            {stage >= 1.55 && (
              <>
                <rect x={px - 3} y={py - 3} width="1" height="4" fill="#3D9C5D" />
                <rect x={px} y={py - 3} width="1" height="4" fill="#5ED184" />
                <rect x={px + 2} y={py - 2} width="1" height="3" fill="#49B36D" />
              </>
            )}

            {/* Stage 3: lush tall tuft */}
            {stage >= 2.45 && (
              <>
                <rect x={px - 1 + bladeSway} y={py - 5} width="1" height="4" fill="#77E39A" />
                <rect x={px + 2 + bladeSway} y={py - 4} width="1" height="3" fill="#63D689" />
              </>
            )}

            {/* Natural wildflowers on mature grass */}
            {patch.hasFlower && stage >= 2.1 && (
              <g>
                <rect x={px + 1} y={py - 5} width="1" height="4" fill="#3B8E55" />
                <rect
                  x={px + bladeSway}
                  y={py - 7}
                  width="3"
                  height="2"
                  fill={FLOWER_COLORS[patch.flowerColorIndex]}
                />
                <rect x={px + 1 + bladeSway} y={py - 6} width="1" height="1" fill="#E39B38" />
              </g>
            )}
          </g>
        );
      })}

      {/* Cute Miniature Pixel Cow */}
      <g
        transform={`translate(${cowX}, ${cowY + bobY}) scale(${cow.dir}, 1)`}
      >
        {/* Ground shadow */}
        <rect x="-6" y="4" width="12" height="1" fill="#0D291C" opacity="0.55" />
        {/* Tail */}
        <rect x="-7" y="-2" width="1" height="3" fill="#F4F7F8" />
        <rect x="-8" y="0" width="1" height="2" fill="#2A333A" />
        {/* Body */}
        <rect x="-6" y="-3" width="10" height="5" fill="#F5F8FA" />
        {/* Cow spots */}
        <rect x="-4" y="-3" width="3" height="2" fill="#26313A" />
        <rect x="0" y="-1" width="2" height="2" fill="#26313A" />
        {/* Legs with subtle walk cycle */}
        <rect x={-5 + legSwap} y="2" width="2" height="3" fill="#E2E9EE" />
        <rect x={-1 - legSwap} y="2" width="2" height="3" fill="#26313A" />
        <rect x={2 + legSwap} y="2" width="2" height="3" fill="#E2E9EE" />

        {/* Head (tilted down while grazing!) */}
        <g transform={grazing ? 'translate(1, 3)' : 'translate(0, 0)'}>
          {/* Ear & tiny horns */}
          <rect x="3" y="-6" width="1" height="1" fill="#D5C2A5" />
          <rect x="2" y="-5" width="2" height="1" fill="#26313A" />
          {/* Head block */}
          <rect x="3" y="-5" width="5" height="4" fill="#F5F8FA" />
          <rect x="4" y="-5" width="2" height="2" fill="#26313A" />
          {/* Eye */}
          <rect x="6" y="-4" width="1" height="1" fill="#131B22" />
          {/* Cute pink snout */}
          <rect x="6" y="-2" width="3" height="2" fill="#F6B2BD" />
        </g>
      </g>
    </svg>
  );
};
