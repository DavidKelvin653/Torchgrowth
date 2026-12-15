/** Hand-built SVG torch (no external assets). Flame flicker respects prefers-reduced-motion via globals.css. */
/** `idPrefix` must be unique per instance on a page: gradient ids resolving to a hidden (display:none) copy don't paint. */
export function TorchArt({ className, title, idPrefix }: { className?: string; title?: string; idPrefix: string }) {
  const id = (n: string) => `${idPrefix}-${n}`;
  return (
    <svg viewBox="0 0 120 200" className={className} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <defs>
        <radialGradient id={id("glow")} cx="50%" cy="35%" r="50%"><stop offset="0" stopColor="#FF8A3D" stopOpacity=".55" /><stop offset="1" stopColor="#FF6A27" stopOpacity="0" /></radialGradient>
        <linearGradient id={id("flame")} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#FF4D12" /><stop offset=".55" stopColor="#FF8A3D" /><stop offset="1" stopColor="#FFC56B" /></linearGradient>
        <linearGradient id={id("core")} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#FFB14A" /><stop offset="1" stopColor="#FFF1C9" /></linearGradient>
        <linearGradient id={id("cup")} x1="0" x2="1"><stop offset="0" stopColor="#6B4A2E" /><stop offset=".45" stopColor="#C98A4B" /><stop offset="1" stopColor="#5A3C24" /></linearGradient>
        <linearGradient id={id("handle")} x1="0" x2="1"><stop offset="0" stopColor="#3A2A1C" /><stop offset=".5" stopColor="#8A5E36" /><stop offset="1" stopColor="#2E2116" /></linearGradient>
      </defs>
      <circle cx="60" cy="62" r="58" fill={`url(#${id("glow")})`} />
      <g className="flame"><path d="M60 8c10 16 26 26 26 48a26 26 0 0 1-52 0c0-10 4-17 10-23 0 9 5 13 9 14-4-13 0-26 7-39z" fill={`url(#${id("flame")})`} /></g>
      <g className="flame-inner"><path d="M60 46c6 8 12 12 12 21a12 12 0 0 1-24 0c0-6 5-12 12-21z" fill={`url(#${id("core")})`} /></g>
      <path d="M30 84h60l-10 30H40z" fill={`url(#${id("cup")})`} />
      <rect x="28" y="80" width="64" height="8" rx="4" fill="#D99A58" />
      <path d="M46 114h28l-6 78a8 8 0 0 1-16 0z" fill={`url(#${id("handle")})`} />
      <rect x="44" y="124" width="32" height="5" rx="2.5" fill="#C98A4B" opacity=".8" />
    </svg>
  );
}
