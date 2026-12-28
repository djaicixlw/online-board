interface PoleLogoProps {
  size?: number;
  className?: string;
}

/**
 * Minimal geometric «Клетка поля» brand mark for «Поле».
 * Uses inline SVG with CSS custom property `--pole-accent` (zero external network fetches).
 */
export function PoleLogo({ size = 22, className }: PoleLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="1" y="1" width="22" height="22" rx="6" fill="var(--pole-accent, #2b6e5c)" />
      <line
        x1="12"
        y1="5"
        x2="12"
        y2="19"
        stroke="#ffffff"
        strokeOpacity="0.32"
        strokeWidth="1.3"
      />
      <line
        x1="5"
        y1="12"
        x2="19"
        y2="12"
        stroke="#ffffff"
        strokeOpacity="0.32"
        strokeWidth="1.3"
      />
      <rect x="12.6" y="5.4" width="6" height="6" rx="1.6" fill="#ffffff" />
    </svg>
  );
}
