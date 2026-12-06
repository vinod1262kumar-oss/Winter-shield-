interface ShieldMarkProps {
  className?: string;
}

export function ShieldMark({ className = 'w-8 h-8' }: ShieldMarkProps) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M18 3L5.5 8.2V17.4C5.5 25.1 10.8 31.6 18 33.5C25.2 31.6 30.5 25.1 30.5 17.4V8.2L18 3Z"
        fill="#0B192C"
        stroke="#7DD3FC"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M18 10.2V25.8M11.3 14.1L24.7 21.9M24.7 14.1L11.3 21.9"
        stroke="#E0F2FE"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="18" cy="18" r="2.2" fill="#7DD3FC" />
    </svg>
  );
}
