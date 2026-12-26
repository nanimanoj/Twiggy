import { useState } from "react";
import { UtensilsCrossed } from "lucide-react";

import { getDishImageSrc } from "../../lib/dishImages";

interface DishThumbnailProps {
  dishName: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<DishThumbnailProps["size"]>, string> = {
  xs: "h-8 w-8 rounded-lg",
  sm: "h-10 w-10 rounded-xl",
  md: "h-14 w-14 rounded-xl",
  lg: "h-16 w-16 rounded-2xl",
};

export function DishThumbnail({
  dishName,
  size = "md",
  className = "",
}: DishThumbnailProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const src = getDishImageSrc(dishName);
  const sizeCls = SIZE_CLASSES[size];

  if (!src || imgFailed) {
    return (
      <span
        aria-label={`${dishName} placeholder`}
        className={`inline-flex shrink-0 items-center justify-center border border-ink-200/80 bg-brand-50 text-brand-500 ${sizeCls} ${className}`}
      >
        <UtensilsCrossed className="h-4 w-4" />
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={dishName}
      loading="lazy"
      onError={() => setImgFailed(true)}
      className={`shrink-0 border border-ink-200/80/80 bg-cream object-cover shadow-sm ${sizeCls} ${className}`}
    />
  );
}
