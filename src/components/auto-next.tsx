import { useAutoNext } from "@/components/use-auto-next";
import { BETWEEN_ROUNDS_S } from "@/game/net/net-constants";

/**
 * "Auto next after 1 minute": the host's switch for a campaign's between-rounds stretch (results, highlights, standings). On, the next
 * course loads once the minute is up; off, the room stays on the results until the host presses Next, which always works at once.
 */
export function AutoNextToggle() {
  const [on, setOn] = useAutoNext();
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} className="size-4" />
      <span>Auto next after {BETWEEN_ROUNDS_S / 60} minute</span>
    </label>
  );
}
