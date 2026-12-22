import { memo, useId } from 'react';

// Repeating a single outline along a different axis gives each role a distinct silhouette.
function contour(name: string, t: number) {
  switch (name) {
    case 'researcher':
      return <ellipse rx="55" ry={12 + 10 * Math.sin(t * Math.PI)} transform={`rotate(${t * 180})`} />;
    case 'planner':
      return (
        <rect
          x="-33"
          y="-33"
          width="66"
          height="66"
          rx="9"
          transform={`translate(${t * 30 - 15} ${14 - 28 * t}) rotate(${t * 100 - 20})`}
        />
      );
    case 'analyst':
      return (
        <ellipse
          rx="22"
          ry={18 + 12 * Math.cos(t * 6.28)}
          transform={`translate(${t * 84 - 42} ${Math.sin(t * 6.28) * 21}) rotate(${-34 + 90 * t})`}
        />
      );
    case 'executor':
      return (
        <path
          d="M0 -34 34 -17 34 17 0 34 -34 17 -34 -17 Z"
          transform={`translate(0 ${20 - 40 * t}) rotate(${30 * t})`}
        />
      );
    case 'reviewer':
      return (
        <path
          d="M0 -45C18 -35 30 -33 46 -32 Q48 26 0 53 Q-48 26 -46 -32 C-30 -33 -18 -35 0 -45Z"
          transform={`scale(${0.28 + t * 0.72}) rotate(${(1 - t) * -58})`}
        />
      );
    default:
      return (
        <ellipse cx="17" rx="37" ry={15 + 5 * Math.cos(t * 6 * Math.PI)} transform={`rotate(${t * 360})`} />
      );
  }
}

export default memo(function AgentPortrait({ name }: { name: string }) {
  const id = useId();
  const count = name === 'supervisor' ? 42 : 32;
  return (
    <svg className="agent-portrait" aria-hidden="true" viewBox="-72 -66 144 132" fill="none">
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="-50" y1="42" x2="50" y2="-42">
          <stop stopColor="var(--agent-color)" />
          <stop offset=".95" stopColor="var(--agent-glint)" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${id})`} strokeWidth="1.15" strokeLinejoin="round">
        {Array.from({ length: count }, (_, i) => (
          <g key={i} opacity={0.58 + (0.38 * i) / count} style={{ animationDelay: i * 7 + 'ms' }}>
            {contour(name, i / count)}
          </g>
        ))}
      </g>
    </svg>
  );
});
