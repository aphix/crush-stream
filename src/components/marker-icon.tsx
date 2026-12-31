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
  busStop: BusFront,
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

