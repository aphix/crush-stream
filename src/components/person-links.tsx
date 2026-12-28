import { createContext, useContext, useState, type ReactNode, type RefObject } from "react";
import type { CrashEngine } from "@/game/engine/engine";
import { namesIn, searchPeople, type PeopleByName } from "@/game/hud/person-names";

const Links = createContext<{ people: PeopleByName; engine: RefObject<CrashEngine | null> } | null>(null);

/** The panels inside write a name of somebody alive as a button that takes the camera to them; with no `people` a name is only text. */
export function PersonLinks({ people, engine, children }: { people: PeopleByName | null; engine: RefObject<CrashEngine | null>; children: ReactNode }) {
  return <Links value={people === null ? null : { people, engine }}>{children}</Links>;
}

const MOST_FOUND = 6;

/** Finds somebody by name: whoever matches as links under the field; Enter takes the camera to the first. */
export function PersonSearch() {
  const links = useContext(Links);
  const [wanted, setWanted] = useState("");
  if (links === null) return null;
  const found = searchPeople(links.people, wanted, MOST_FOUND);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (found.length > 0) links.engine.current?.watchPerson(found[0]!.resident);
      }}
      // What is typed here is no game key; a release goes through, or a key held as he clicked in here would stay down.
      onKeyDown={(e) => {
        if (e.key === "Escape" && e.target instanceof HTMLElement) e.target.blur();
        e.nativeEvent.stopPropagation();
      }}
    >
      <input
        type="search"
        value={wanted}
        onChange={(e) => setWanted(e.target.value)}
        placeholder="Find a person"
        aria-label="Find a person by name"
        autoComplete="off"
        className="h-11 w-full rounded-md bg-surface-2 px-2 text-sm text-fg shadow-[var(--shadow-border)] pointer-coarse:text-base pointer-fine:h-8 pointer-fine:text-xs"
      />
      {wanted.trim() === "" ? null : (
        <ul className="space-y-1 pt-1">
          {found.length === 0 ? <li className="text-muted">Nobody by that name</li> : null}
          {found.map(({ name, resident }) => (
            <li key={resident}>
              <Named text={name} own={resident} />
            </li>
          ))}
        </ul>
      )}
    </form>
  );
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
