import Image from "next/image";
import { cn } from "@/lib/utils";

interface BrandLogoProps {
  /** Pixel width/height bounding box for the square container. */
  size?: number;
  className?: string;
}

/**
 * Academy crest rendered in the sidebar header and authentication pages.
 */
export function BrandLogo({ size = 32, className }: BrandLogoProps) {
  return (
    <Image
      src="/logo.png"
      alt="Sri Sri Academy - Siliguri"
      width={size}
      height={size}
      className={cn("shrink-0 object-contain", className)}
      priority
    />
  );
}
