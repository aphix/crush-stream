import { Beer, BusFront, Coffee, Disc3, IceCreamCone, LandPlot, ShieldHalf, ShoppingBasket, ZapOff, type LucideIcon } from "lucide-react";
import type { MarkerKind } from "@/game/hud/city-markers";
import { PLAYER_COLORS } from "@/game/hud/city-view";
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

/** A player on a map, pointing up: its box is turned the way he faces. */
export function PlayerArrow({ actor, className }: { actor: number; className?: string }) {
  return (
    <svg aria-hidden viewBox="-10 -12 20 24" className={cn("block h-[1.7em] w-[1.4em]", className)}>
      <path d="M0 -10L7.5 9L0 5L-7.5 9Z" fill={PLAYER_COLORS[actor]} stroke="#0c0c0e" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}
