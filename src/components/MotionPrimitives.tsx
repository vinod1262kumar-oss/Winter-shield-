import type { ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion, type HTMLMotionProps } from 'motion/react';

export const APPLE_EASE = [0.22, 1, 0.36, 1] as const;

export function WinterMotionRoot({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

interface PageTransitionProps {
  routeKey: string;
  children: ReactNode;
  className?: string;
}

export function PageTransition({ routeKey, children, className = '' }: PageTransitionProps) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={routeKey}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.2, ease: APPLE_EASE }}
        className={className}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

interface StaggerRevealProps {
  children: ReactNode;
  className?: string;
  delay?: number;
}

export function StaggerReveal({ children, className = '', delay = 0 }: StaggerRevealProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay, ease: APPLE_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function SpringButton({
  children,
  className = '',
  disabled,
  ...rest
}: HTMLMotionProps<'button'>) {
  return (
    <motion.button
      whileHover={disabled ? undefined : { y: -1.5, scale: 1.01 }}
      whileTap={disabled ? undefined : { scale: 0.98 }}
      transition={{ type: 'spring', stiffness: 460, damping: 28, mass: 0.8 }}
      disabled={disabled}
      className={className}
      {...rest}
    >
      {children}
    </motion.button>
  );
}
