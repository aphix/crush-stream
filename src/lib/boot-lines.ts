/** The line in the page's HTML, there before any script. */
export const FIRST_LINE = "Reticulating splines...";

/** What the game says it does while it starts. */
const LINES = [
  "Softening the soft bodies...",
  "Pre-crumpling the crumple zones...",
  "Oiling Frank's chair...",
  "Asking Gerald the goose to move...",
  "Gerald the goose said no...",
  "Teaching golfers about the wind...",
  "Blaming the wind for that last putt...",
  "Tuning Dee's radio...",
  "Turning Dee's radio down...",
  "Counting the pigeons...",
  "Losing count of the pigeons...",
  "Digging fresh potholes...",
  "Filling one pothole, as promised...",
  "Winding up the ice cream jingle...",
  "Apologizing for the ice cream jingle...",
  "Inflating airbags...",
  "Stacking the barrels just so...",
  "Loosening the hubcaps...",
  "Hiding the insurance paperwork...",
  "Straightening the stop signs...",
  "Rounding the wheels...",
  "Buckling up the crash test dummies...",
  "Rehearsing with the crash test dummies...",
  "Sweeping up yesterday's glass...",
  "Polishing fenders you will not keep...",
  "Untangling the grappling hook...",
  "Waxing the banana peels...",
  "Waking up the tow truck...",
  "Parallel parking, take four...",
  "Checking the mirrors for closeness...",
  "Warming up the tires...",
  "Putting the cones back...",
  "Bending physics, gently...",
  "Hiring stunt squirrels...",
  "Looking for the brakes...",
] as const;

/** The lines in a random order, each once before any comes again, and none twice in a row. */
export function* bootLines(random: () => number = Math.random): Generator<string, never> {
  let last = FIRST_LINE;
  for (;;) {
    const left: string[] = [...LINES];
    while (left.length > 0) {
      const at = Math.floor(random() * left.length);
      const line = left[at]!;
      if (line === last) continue;
      left.splice(at, 1);
      last = line;
      yield line;
    }
  }
}
