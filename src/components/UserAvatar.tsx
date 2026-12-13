interface AvatarPalette {
  bg: string;
  text: string;
  border: string;
  dot: string;
}

const PALETTES: AvatarPalette[] = [
  { bg: 'bg-emerald-500/18', text: 'text-emerald-300', border: 'border-emerald-400/30', dot: '#34D399' },
  { bg: 'bg-sky-500/18', text: 'text-sky-300', border: 'border-sky-400/30', dot: '#38BDF8' },
  { bg: 'bg-violet-500/18', text: 'text-violet-300', border: 'border-violet-400/30', dot: '#A78BFA' },
  { bg: 'bg-amber-500/18', text: 'text-amber-300', border: 'border-amber-400/30', dot: '#FBBF24' },
  { bg: 'bg-rose-500/18', text: 'text-rose-300', border: 'border-rose-400/30', dot: '#FB7185' },
  { bg: 'bg-teal-500/18', text: 'text-teal-300', border: 'border-teal-400/30', dot: '#2DD4BF' },
  { bg: 'bg-indigo-500/18', text: 'text-indigo-300', border: 'border-indigo-400/30', dot: '#818CF8' },
  { bg: 'bg-orange-500/18', text: 'text-orange-300', border: 'border-orange-400/30', dot: '#FB923C' },
];

export function getAvatarPalette(name: string): AvatarPalette {
  const key = (name || 'All').trim().toLowerCase();
  if (key === 'all' || key === 'everyone') {
    return {
      bg: 'bg-[#172920]',
      text: 'text-[#8FD1B3]',
      border: 'border-[#274636]',
      dot: '#6EE7B7',
    };
  }
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return PALETTES[Math.abs(hash) % PALETTES.length];
}

export function getInitials(name: string): string {
  const clean = (name || '?').trim();
  if (!clean) return '?';
  if (clean.toLowerCase() === 'all') return 'ALL';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

interface UserAvatarProps {
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  online?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-5 h-5 text-[9px] rounded-md',
  sm: 'w-6 h-6 text-[10px] rounded-md',
  md: 'w-8 h-8 text-[11px] rounded-lg',
  lg: 'w-10 h-10 text-xs rounded-xl',
};

export function UserAvatar({ name, size = 'sm', online, className = '' }: UserAvatarProps) {
  const palette = getAvatarPalette(name);
  const initials = getInitials(name);
  const isAll = name.trim().toLowerCase() === 'all';

  return (
    <div
      title={name}
      className={`relative shrink-0 inline-flex items-center justify-center font-mono font-semibold border select-none ${
        SIZE_CLASSES[size]
      } ${palette.bg} ${palette.text} ${palette.border} ${className}`}
    >
      <span className={isAll ? 'text-[8px] tracking-tighter' : ''}>{initials}</span>
      {online !== undefined && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-[#0D1411] ${
            online
              ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]'
              : 'bg-zinc-600'
          }`}
        />
      )}
    </div>
  );
}
