import { memo } from "react";
import type { CityPlan } from "@/game/hud/city-plan";

/** The town's streets, houses and park. Its box has to have the plan's own shape. */
export const CityDrawing = memo(function CityDrawing({ plan }: { plan: CityPlan }) {
  const { west, north, width, depth, blocks, ways, park, homes, others } = plan;
  return (
    <svg aria-hidden viewBox={`${west} ${north} ${width} ${depth}`} className="absolute inset-0 size-full">
      <rect x={west} y={north} width={width} height={depth} fill="#45454c" />
      <path d={blocks} fill="#232327" />
      <path d={park} fill="#35523a" />
      <path d={ways} fill="#3a3a40" />
      <path d={homes} fill="#5e5e66" />
      <path d={others} fill="#96928a" />
    </svg>
  );
});
