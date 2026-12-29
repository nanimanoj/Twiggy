/** Animated Food + Genie SVG logo with magical swirl, rising steam, and subtle sparkles. */

interface TwiggyGenieLogoProps {
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<TwiggyGenieLogoProps["size"]>, string> = {
  sm: "h-9 w-9 rounded-xl",
  md: "h-11 w-11 rounded-2xl",
  lg: "h-14 w-14 rounded-2xl",
};

export function TwiggyGenieLogo({ size = "md", className = "" }: TwiggyGenieLogoProps) {
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-gradient-to-br from-brand-500 via-brand-500 to-amber-500 text-white shadow-md shadow-brand-500/25 ring-1 ring-white/30 transition-transform duration-300 hover:scale-105 ${SIZE_CLASSES[size]} ${className}`}
    >
      <svg
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="h-[78%] w-[78%]"
      >
        {/* Subtle Sparkles (Twiggy Genie #F5C46A magical accent) */}
        <path
          d="M11 10 L12 12.5 L14.5 13.5 L12 14.5 L11 17 L10 14.5 L7.5 13.5 L10 12.5 Z"
          fill="#F5C46A"
          className="tg-sparkle-1"
        />
        <path
          d="M36 9 L36.8 11 L38.8 11.8 L36.8 12.6 L36 14.6 L35.2 12.6 L33.2 11.8 L35.2 11 Z"
          fill="#F5C46A"
          className="tg-sparkle-2"
        />

        {/* Rising Steam Wisps */}
        <path
          d="M19 20 C17.5 17 20.5 14.5 19 11.5"
          stroke="#FFF7ED"
          strokeWidth="1.8"
          strokeLinecap="round"
          className="tg-steam-1"
        />
        <path
          d="M25.5 19 C24 16 27 13.5 25.5 10"
          stroke="#FED7AA"
          strokeWidth="1.8"
          strokeLinecap="round"
          className="tg-steam-2"
        />

        {/* Magical Genie Swirl rising from bowl spout */}
        <path
          d="M32 25 C37 23 39 17 34.5 14.5"
          stroke="#F5C46A"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="24"
          className="tg-swirl"
        />

        {/* Gourmet Food Bowl + Genie Lamp Silhouette */}
        <path
          d="M11 26 H35 C35 33.5 29.8 38.5 23 38.5 C16.2 38.5 11 33.5 11 26 Z"
          fill="#FFFFFF"
        />
        {/* Curved Genie Spout */}
        <path
          d="M33.5 26 C37 25.5 39.5 23.5 40 21.5 C38 22 36 22.8 34 24 Z"
          fill="#FFEDD5"
        />
        {/* Bowl Rim & Base */}
        <rect x="9.5" y="23.5" width="27" height="3" rx="1.5" fill="#FFEDD5" />
        <rect x="17" y="39.5" width="12" height="2.4" rx="1.2" fill="#FED7AA" />
      </svg>
    </span>
  );
}
