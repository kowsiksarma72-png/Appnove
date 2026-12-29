export function AdminLogo({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const iconClass = size === 'lg' ? 'w-12 h-12' : size === 'sm' ? 'w-7 h-7' : 'w-9 h-9';
  const titleClass = size === 'lg' ? 'text-xl' : size === 'sm' ? 'text-sm' : 'text-base';

  return (
    <div className="inline-flex items-center gap-3 select-none">
      <div className={`${iconClass} relative shrink-0`}>
        <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full drop-shadow-md">
          <defs>
            <linearGradient id="apnCmdOuter" x1="4" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse">
              <stop stopColor="#38BDF8" />
              <stop offset="0.48" stopColor="#2563EB" />
              <stop offset="1" stopColor="#0F172A" />
            </linearGradient>
            <linearGradient id="apnCmdCore" x1="14" y1="10" x2="34" y2="38" gradientUnits="userSpaceOnUse">
              <stop stopColor="#E0F2FE" />
              <stop offset="1" stopColor="#38BDF8" />
            </linearGradient>
          </defs>
          {/* Octagonal Citadel Shield */}
          <path
            d="M15.5 3H32.5L45 15.5V32.5L32.5 45H15.5L3 32.5V15.5L15.5 3Z"
            fill="#0A1020"
            stroke="url(#apnCmdOuter)"
            strokeWidth="2.4"
          />
          {/* Inner architectural bevel */}
          <path
            d="M17.5 8H30.5L40 17.5V30.5L30.5 40H17.5L8 30.5V17.5L17.5 8Z"
            fill="#0F1B33"
            stroke="#38BDF8"
            strokeOpacity="0.28"
            strokeWidth="1"
          />
          {/* Command Chevron / Diamond Core */}
          <path
            d="M24 12.5L33.5 28.5H27.8L24 21.8L20.2 28.5H14.5L24 12.5Z"
            fill="url(#apnCmdCore)"
          />
          <path d="M19.5 32.5H28.5L24 36.8L19.5 32.5Z" fill="#2563EB" />
          <circle cx="24" cy="28.2" r="1.8" fill="#0F172A" />
        </svg>
      </div>
      <div className="leading-tight text-left">
        <p className={`${titleClass} font-black tracking-[0.14em] text-slate-900 dark:text-white`}>
          APPNOVA<span className="text-sky-500 ml-1">⌘</span>
        </p>
        <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-sky-600 dark:text-sky-400">
          Command Center
        </p>
      </div>
    </div>
  );
}
