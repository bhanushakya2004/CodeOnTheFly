export function DynamicWorkerLogo({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-label="Cloudflare Dynamic Worker Isolate"
      style={{ flexShrink: 0 }}
    >
      <defs>
        <linearGradient id="cotfHexGrad" x1="14" y1="12" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f38020" />
          <stop offset="55%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      <path
        d="M32 7L54 19.5V44.5L32 57L10 44.5V19.5L32 7Z"
        fill="#0b1120"
        stroke="url(#cotfHexGrad)"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      <path
        d="M23.5 25.5L17.5 32L23.5 38.5"
        stroke="#38bdf8"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M40.5 25.5L46.5 32L40.5 38.5"
        stroke="#38bdf8"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M34.5 19.5L27 33H33L29.5 44.5L38.5 30.5H32.5L34.5 19.5Z" fill="#f38020" />
    </svg>
  );
}
