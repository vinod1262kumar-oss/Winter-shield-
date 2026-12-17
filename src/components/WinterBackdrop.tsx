import { useState } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';

const WINTER_MOUNTAIN_BG_PATH = '/assets/aistudio/file_00000000b7a48211bbf9db231d7e9463_fff77d20.png';

export function WinterBackdrop() {
  const [imageError, setImageError] = useState(false);
  const shouldReduceMotion = useReducedMotion();
  const { scrollY } = useScroll();
  const parallaxY = useTransform(scrollY, [0, 600], [0, shouldReduceMotion ? 0 : 42]);
  const parallaxScale = useTransform(scrollY, [0, 600], [1.03, shouldReduceMotion ? 1.03 : 1.09]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-gradient-to-b from-[#0A362F] via-[#B8D1DD] to-[#DCE8EE]"
    >
      {/* Supplied snowy mountain and evergreen forest background with subtle Apple-style parallax */}
      <motion.div
        style={{ y: parallaxY, scale: parallaxScale }}
        className="absolute inset-0 will-change-transform"
      >
        {!imageError ? (
          <img
            src={WINTER_MOUNTAIN_BG_PATH}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setImageError(true)}
            className="h-full w-full object-cover object-[center_28%] sm:object-[center_35%]"
          />
        ) : null}
      </motion.div>

      {/* Atmospheric teal sky-to-snow mist scrim replicating the exact reference gradient transition */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(8, 52, 46, 0.88) 0%, rgba(15, 76, 67, 0.72) 22%, rgba(28, 102, 90, 0.34) 42%, rgba(232, 241, 245, 0.78) 64%, rgba(234, 242, 246, 0.90) 100%)',
        }}
      />

      {/* Soft alpine radial illumination behind hero content */}
      <div
        className="absolute inset-x-0 top-0 h-[360px]"
        style={{
          background:
            'radial-gradient(ellipse 80% 70% at 50% 0%, rgba(44, 152, 132, 0.24), transparent 72%)',
        }}
      />
    </div>
  );
}
