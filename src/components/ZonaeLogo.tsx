interface ZonaeLogoProps {
  size?: number;
  className?: string;
}

/**
 * Zonae Brand Emblem — Climate Ring Sprout
 * Concentric botanical climate-zone arcs (deep moss, soft sage, vibrant warm orange)
 * framing a crisp two-leaf sprout.
 */
export function ZonaeLogo({ size = 36, className }: ZonaeLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Subtle parchment disc backdrop for crisp contrast */}
      <circle cx="32" cy="32" r="30" fill="#fcfaf5" />

      {/* Outer moss-green meridian ring */}
      <circle cx="32" cy="32" r="27.5" stroke="#235c42" strokeWidth="3.6" />

      {/* Middle climate-zone arcs: vibrant warm orange (upper-right) & soft sage */}
      <path
        d="M 32.75 10.51 A 21.5 21.5 0 0 1 53.45 33.50"
        stroke="#ea6314"
        strokeWidth="4.0"
        strokeLinecap="round"
      />
      <path
        d="M 50.98 42.09 A 21.5 21.5 0 1 1 22.58 12.68"
        stroke="#82b89b"
        strokeWidth="3.2"
        strokeLinecap="round"
      />

      {/* Inner climate-zone arcs */}
      <path
        d="M 21.63 20.48 A 15.5 15.5 0 0 1 42.37 20.48"
        stroke="#82b89b"
        strokeWidth="3.0"
        strokeLinecap="round"
      />
      <path
        d="M 47.35 34.16 A 15.5 15.5 0 0 1 16.65 34.16"
        stroke="#82b89b"
        strokeWidth="3.0"
        strokeLinecap="round"
      />

      {/* Central two-leaf botanical sprout */}
      <path
        d="M 30.6 45.4 C 30.6 41.2 30.4 38.0 29.0 35.4 L 31.4 34.2 C 32.1 35.8 32.5 36.2 33.1 34.4 L 35.4 35.2 C 33.7 38.0 33.4 41.2 33.4 45.4 Z"
        fill="#235c42"
      />
      {/* Left leaf */}
      <path
        d="M 31.1 35.9 C 25.0 36.4 20.4 32.2 18.4 25.6 C 24.4 24.4 30.3 27.5 31.4 34.1 Z"
        fill="#235c42"
      />
      <path
        d="M 29.9 34.0 C 27.1 31.2 24.1 28.8 20.9 27.0"
        stroke="#fcfaf5"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Right leaf (slightly larger, reaching toward the warm climate arc) */}
      <path
        d="M 32.9 34.8 C 32.6 27.2 38.8 22.6 46.4 23.2 C 44.7 30.6 39.8 35.5 34.1 35.3 Z"
        fill="#235c42"
      />
      <path
        d="M 34.2 33.6 C 37.1 30.2 40.3 27.2 43.8 24.9"
        stroke="#fcfaf5"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
