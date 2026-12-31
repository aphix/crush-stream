import { Beer, BusFront, Coffee, Disc3, IceCreamCone, LandPlot, ShieldHalf, ShoppingBasket, ZapOff, type LucideIcon } from "lucide-react";
import type { MarkerKind } from "@/game/hud/city-markers";
import { cn } from "@/lib/utils";

const ICONS: Record<MarkerKind, LucideIcon> = {
  iceCream: IceCreamCone,
  blackout: ZapOff,
  golf: LandPlot,
  food: Coffee,
  groceries: ShoppingBasket,
  bar: Beer,
  club: Disc3,
  bus: BusFront,
  police: ShieldHalf,
};

/** A marker's icon in its dark disc, 1.8 times as wide as its text is high; ringed while it is the one the player has picked. */
export function MarkerIcon({ kind, picked = false, className }: { kind: MarkerKind; picked?: boolean; className?: string }) {
  const Icon = ICONS[kind];
  return (
    <span aria-hidden className={cn("grid size-[1.8em] place-items-center rounded-full bg-surface text-fg ring-1 ring-inset ring-fg/40", picked && "ring-2 ring-signal-amber", className)}>
      <Icon className="size-[1.1em]" />
    </span>
  );
}

/** Colors for the eight seats of a room, told apart on the map's dark ground: a car's own paint may be black, or another's too. */
export const PLAYER_COLORS = ["#f2f1ec", "#4cb8ff", "#ff7a45", "#6fe39a", "#e86fd8", "#f2c14e", "#b69cff", "#5fe0d8"] as const;
