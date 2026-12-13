interface HackTrackIconProps {
  size?: number;
  className?: string;
}

/**
 * Unified HackTrack pixel-art "Cracked H" icon — exact 16x16 match to the
 * Windows tray, taskbar, Start Menu, and installer icon.
 */
export function HackTrackIcon({ size = 18, className = '' }: HackTrackIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      {/* Rounded pixel frame */}
      <rect x="2" y="0" width="12" height="1" fill="#1C382B" />
      <rect x="1" y="1" width="1" height="1" fill="#1C382B" />
      <rect x="14" y="1" width="1" height="1" fill="#1C382B" />
      <rect x="0" y="2" width="1" height="12" fill="#1C382B" />
      <rect x="15" y="2" width="1" height="12" fill="#1C382B" />
      <rect x="1" y="14" width="1" height="1" fill="#1C382B" />
      <rect x="14" y="14" width="1" height="1" fill="#1C382B" />
      <rect x="2" y="15" width="12" height="1" fill="#1C382B" />

      {/* Stepped dark emerald background */}
      <rect x="2" y="1" width="12" height="1" fill="#12231B" />
      <rect x="1" y="2" width="14" height="3" fill="#12231B" />
      <rect x="1" y="5" width="14" height="6" fill="#0C1812" />
      <rect x="1" y="11" width="14" height="3" fill="#08100C" />
      <rect x="2" y="14" width="12" height="1" fill="#08100C" />

      {/* Left vertical stem of H */}
      <rect x="3" y="3" width="3" height="1" fill="#34D399" />
      <rect x="3" y="4" width="3" height="7" fill="#10B981" />
      <rect x="3" y="11" width="3" height="2" fill="#059669" />

      {/* Crossbar */}
      <rect x="6" y="7" width="4" height="1" fill="#34D399" />
      <rect x="6" y="8" width="4" height="1" fill="#10B981" />

      {/* Bottom of right stem (jagged top at crack) */}
      <rect x="11" y="7" width="2" height="1" fill="#10B981" />
      <rect x="10" y="8" width="3" height="3" fill="#10B981" />
      <rect x="10" y="11" width="3" height="2" fill="#059669" />

      {/* Cracked-off top of right stem (offset +1px right, -1px up) */}
      <rect x="11" y="2" width="3" height="1" fill="#6EE7B7" />
      <rect x="11" y="3" width="3" height="2" fill="#34D399" />
      <rect x="11" y="5" width="2" height="1" fill="#10B981" />

      {/* Crisp crack shard spark */}
      <rect x="10" y="5" width="1" height="1" fill="#A7F3D0" />
    </svg>
  );
}
