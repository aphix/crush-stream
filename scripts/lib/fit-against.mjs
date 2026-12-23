/** Figures this much apart between two checkouts (cm, cm²) are told; nearer ones are the same. */
const APART = { cm: 0.5, cm2: 1 };

/** What the other checkout's reading of a part is beside this one's, always said of the other: `cm2` shown through it, `cm` moved or floating. */
export function thereBeside(here, there) {
  const said = [["shown", there.cm2 - here.cm2, APART.cm2], ["off", there.cm - here.cm, APART.cm]].filter(([, more, apart]) => Math.abs(more) > apart).map(([what, more]) => `${more < 0 ? "less" : "more"} ${what}`);
  return `there: ${said.join(", ") || "the same"}`;
}
