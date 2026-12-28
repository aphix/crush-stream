import { createContext, useContext, type ReactNode, type RefObject } from "react";
import type { CrashEngine } from "@/game/engine/engine";
import { namesIn, type PeopleByName } from "@/game/hud/person-names";

const Links = createContext<{ people: PeopleByName; engine: RefObject<CrashEngine | null> } | null>(null);

/** The panels inside write a name of somebody alive as a button that takes the camera to them; with no `people` a name is only text. */
export function PersonLinks({ people, engine, children }: { people: PeopleByName | null; engine: RefObject<CrashEngine | null>; children: ReactNode }) {
  return <Links value={people === null ? null : { people, engine }}>{children}</Links>;
}

/** `text` with its names as buttons; `own`: the resident the line is about. */
export function Named({ text, own }: { text: string; own?: number }) {
  const links = useContext(Links);
  if (links === null) return text;
  return namesIn(text, links.people, own).map((part, at) =>
    typeof part === "string" ? (
      part
    ) : (
      <button
        key={at}
        type="button"
        // The keys stay the game's: a button that kept the focus would take Space and Enter.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => links.engine.current?.watchPerson(part.resident)}
        aria-label={`Watch ${part.name}`}
        className="cursor-pointer underline decoration-dotted underline-offset-2 hover:text-accent"
      >
        {part.name}
      </button>
    ),
  );
}
