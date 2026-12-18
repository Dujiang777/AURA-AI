export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <div
      className="relative grid shrink-0 place-items-center rounded-[10px]"
      style={{ width: size, height: size, boxShadow: '0 8px 22px color-mix(in srgb, var(--accent) 35%, transparent)' }}
    >
      <div className="grad-bar absolute inset-0 rounded-[10px]" />
      <svg viewBox="0 0 24 24" width={size * 0.62} height={size * 0.62} fill="none" aria-hidden="true">
        <path
          d="M12 2.6c.5 4.8 2.1 6.4 6.9 6.9-4.8.5-6.4 2.1-6.9 6.9-.5-4.8-2.1-6.4-6.9-6.9 4.8-.5 6.4-2.1 6.9-6.9Z"
          fill="#fff"
        />
        <circle cx="18.4" cy="18.2" r="1.5" fill="#fff" opacity="0.86" />
      </svg>
    </div>
  );
}
