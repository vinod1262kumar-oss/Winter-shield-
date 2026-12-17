interface ShieldMarkProps {
  className?: string;
  variant?: 'emerald' | 'white' | 'ice';
}

export function ShieldMark({ className = 'w-8 h-8', variant = 'emerald' }: ShieldMarkProps) {
  const fillColor =
    variant === 'white' ? '#FFFFFF' : variant === 'ice' ? '#E4F1FA' : '#0E483B';
  const strokeColor =
    variant === 'white'
      ? 'rgba(255, 255, 255, 0.92)'
      : variant === 'ice'
        ? '#FFFFFF'
        : '#5CF2C7';
  const snowflakeColor =
    variant === 'white' ? '#125347' : variant === 'ice' ? '#256AA1' : '#FFFFFF';

  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M18 2.8L5.2 7.9V17.3C5.2 25.2 10.6 31.8 18 33.7C25.4 31.8 30.8 25.2 30.8 17.3V7.9L18 2.8Z"
        fill={fillColor}
        stroke={strokeColor}
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <g stroke={snowflakeColor} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        {/* Main 6-branch snowflake axes */}
        <path d="M18 9.2V26.8" />
        <path d="M10.4 13.6L25.6 22.4" />
        <path d="M25.6 13.6L10.4 22.4" />
        {/* Delicate crystalline tips matching reference mark */}
        <path d="M16 11.4L18 13.2L20 11.4" />
        <path d="M16 24.6L18 22.8L20 24.6" />
        <path d="M11.6 16.1L13.8 15.6L13.1 13.4" />
        <path d="M24.4 19.9L22.2 20.4L22.9 22.6" />
        <path d="M24.4 16.1L22.2 15.6L22.9 13.4" />
        <path d="M11.6 19.9L13.8 20.4L13.1 22.6" />
      </g>
    </svg>
  );
}
