/** The lettered and painted faces of the feed signs: one canvas, cut into cells; plain pieces read the white cell. */

const CELL_W = 256;
const CELL_H = 128;
const COLUMNS = 4;
const ROWS = 8;
export const SIGN_ATLAS = { width: CELL_W * COLUMNS, height: CELL_H * ROWS } as const;
/** Cells are drawn this far (px) inside their edge, so a mipmap does not bleed a neighbour in. */
const GUTTER = 4;

/** A cell's print: its lines, paper and ink. */
type Print = { readonly lines: readonly string[]; readonly paper: string; readonly ink: string };

export const WHITE = "#fff";
const INK = "#1d1d1f";
const RED = "#b01f24";
const BEDSHEET = "#efe6d2";
const POLICE_YELLOW = "#f2d21f";
const POLICE_BLUE = "#14326e";
const TAG_NAME = "ZEKO";
const OPEN = "OPEN";
const CREAM = "#f4efe0";
const LINEN = "#fbf6ea";
const NOTE_YELLOW = "#fff7d6";
const POLICE = "POLICE";

const PRINTS = {
  onAir: { lines: ["ON AIR"], paper: "#5a0d0d", ink: "#ffd9c8" },
  girl: { lines: ["IT'S A", "GIRL!"], paper: "#e8779f", ink: WHITE },
  boy: { lines: ["IT'S A", "BOY!"], paper: "#4f93c9", ink: WHITE },
  married: { lines: ["JUST", "MARRIED"], paper: LINEN, ink: "#b03a55" },
  welcome: { lines: ["WELCOME", "HOME"], paper: "#f2d45c", ink: "#2d4f8f" },
  getWell: { lines: ["GET WELL", "SOON"], paper: "#fdfbf5", ink: "#c0433b" },
  helpWanted: { lines: ["HELP", "WANTED"], paper: INK, ink: "#ff6a2b" },
  forRent: { lines: ["FOR", "RENT"], paper: RED, ink: WHITE },
  freeHim: { lines: ["FREE HIM"], paper: BEDSHEET, ink: INK },
  freeHer: { lines: ["FREE HER"], paper: BEDSHEET, ink: INK },
  turnItDown: { lines: ["TURN IT", "DOWN!"], paper: NOTE_YELLOW, ink: RED },
  camera: { lines: ["SMILE!", "YOU'RE ON", "CAMERA"], paper: "#f2c12e", ink: INK },
  openAgain: { lines: [OPEN, "AGAIN"], paper: "#22301f", ink: CREAM },
  witnesses: { lines: [POLICE, "DID YOU", "SEE IT?"], paper: POLICE_YELLOW, ink: POLICE_BLUE },
  crosswalk: { lines: ["USE THE", "CROSSWALK"], paper: POLICE_YELLOW, ink: POLICE_BLUE },
  free: { lines: ["FREE"], paper: "#b98a5a", ink: INK },
  keepOut: { lines: ["KEEP CLEAR"], paper: "#f4f1ea", ink: "#c2321f" },
  club: { lines: ["THE PIT"], paper: "#14081c", ink: "#ff5ad2" },
  shelter: { lines: ["SHELTER", "A BED", "AND SOUP"], paper: "#2f4d63", ink: CREAM },
  openStudio: { lines: [OPEN, "STUDIO", "TONIGHT"], paper: "#26323a", ink: "#ffd76a" },
  rentDue: { lines: ["THE RENT", "IS LATE"], paper: "#fffdf6", ink: RED },
  newHands: { lines: ["UNDER NEW", "MANAGEMENT"], paper: LINEN, ink: "#2d6b4f" },
  petition: { lines: ["SIGN HERE", "TO SLEEP", "AT NIGHT"], paper: NOTE_YELLOW, ink: INK },
  keepRadio: { lines: ["SAVE OUR", "RADIO"], paper: BEDSHEET, ink: "#8a1f6b" },
  offAir: { lines: ["OFF AIR"], paper: "#232326", ink: "#77777c" },
  policeNotice: { lines: [POLICE, "OFF THE AIR"], paper: POLICE_YELLOW, ink: POLICE_BLUE },
} as const satisfies Readonly<Record<string, Print>>;

/** The cells drawn by hand rather than lettered; a poster stands upright in the left of its cell. */
const PAINTED = ["tag", "white"] as const;
const POSTERS = ["wanted", "lostCat"] as const;
const POSTER_W = CELL_W * 0.4;

export type SignCell = keyof typeof PRINTS | (typeof PAINTED)[number] | (typeof POSTERS)[number];
const CELL_IDS: readonly SignCell[] = [...(Object.keys(PRINTS) as (keyof typeof PRINTS)[]), ...PAINTED, ...POSTERS];

function originOf(cell: SignCell): { x: number; y: number } {
  const at = CELL_IDS.indexOf(cell);
  return { x: (at % COLUMNS) * CELL_W, y: Math.floor(at / COLUMNS) * CELL_H };
}

/** A cell's rectangle in the atlas, [u0, v0, u1, v1] with v up. */
export function signCellRect(cell: SignCell): readonly [number, number, number, number] {
  const { x, y } = originOf(cell);
  const wide = POSTERS.some((poster) => poster === cell) ? POSTER_W : CELL_W;
  return [(x + GUTTER) / SIGN_ATLAS.width, 1 - (y + CELL_H - GUTTER) / SIGN_ATLAS.height, (x + wide - GUTTER) / SIGN_ATLAS.width, 1 - (y + GUTTER) / SIGN_ATLAS.height];
}

function paintPrint(g: CanvasRenderingContext2D, x: number, y: number, print: Print): void {
  g.fillStyle = print.paper;
  g.fillRect(x, y, CELL_W, CELL_H);
  g.fillStyle = print.ink;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const longest = Math.max(...print.lines.map((line) => line.length));
  const line = (CELL_H - 16) / print.lines.length;
  const size = Math.min(76, line, (CELL_W - 20) / (longest * 0.62));
  g.font = `900 ${Math.floor(size)}px Arial, sans-serif`;
  for (let at = 0; at < print.lines.length; at++) g.fillText(print.lines[at]!, x + CELL_W / 2, y + 8 + line * (at + 0.5), CELL_W - 20);
}

/** A sprayed tag: a fat outlined name on nothing. */
function paintTag(g: CanvasRenderingContext2D, x: number, y: number): void {
  g.clearRect(x, y, CELL_W, CELL_H);
  g.save();
  g.translate(x + CELL_W / 2, y + CELL_H / 2);
  g.transform(1, -0.08, -0.18, 1, 0, 0);
  g.lineJoin = "round";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "900 88px Arial, sans-serif";
  for (const [colour, width] of [["#16161a", 24], ["#ffd23c", 12]] as const) {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.strokeText(TAG_NAME, 0, 4, CELL_W - 44);
  }
  g.fillStyle = "#e8348c";
  g.fillText(TAG_NAME, 0, 4, CELL_W - 44);
  g.restore();
}

/** A police poster: a face in shadow under its heading. */
function paintWanted(g: CanvasRenderingContext2D, x: number, y: number): void {
  const middle = x + POSTER_W / 2;
  g.fillStyle = "#f1e6c8";
  g.fillRect(x, y, POSTER_W, CELL_H);
  g.fillStyle = INK;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "900 20px Arial, sans-serif";
  g.fillText("WANTED!", middle, y + 20, 88);
  g.fillStyle = "#8d8471";
  g.fillRect(middle - 26, y + 34, 52, 58);
  g.fillStyle = "#3a342c";
  g.beginPath();
  g.arc(middle, y + 58, 15, 0, Math.PI * 2);
  g.fill();
  g.fillRect(middle - 22, y + 76, 44, 16);
  g.font = "700 10px Arial, sans-serif";
  g.fillText("FOR ROBBERY", middle, y + 106, 88);
}

/** Jamal's poster: a black cat's face and her name. */
function paintLostCat(g: CanvasRenderingContext2D, x: number, y: number): void {
  const middle = x + POSTER_W / 2;
  g.fillStyle = "#fbfaf4";
  g.fillRect(x, y, POSTER_W, CELL_H);
  g.fillStyle = "#c0261f";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "900 18px Arial, sans-serif";
  g.fillText("LOST CAT", middle, y + 18, 88);
  g.fillStyle = INK;
  g.beginPath();
  g.arc(middle, y + 64, 22, 0, Math.PI * 2);
  g.moveTo(middle - 22, y + 58);
  g.lineTo(middle - 20, y + 32);
  g.lineTo(middle - 4, y + 44);
  g.moveTo(middle + 22, y + 58);
  g.lineTo(middle + 20, y + 32);
  g.lineTo(middle + 4, y + 44);
  g.fill();
  g.fillStyle = "#d8c23a";
  g.fillRect(middle - 13, y + 58, 8, 6);
  g.fillRect(middle + 5, y + 58, 8, 6);
  g.fillStyle = INK;
  g.font = "900 16px Arial, sans-serif";
  g.fillText("PEPPER", middle, y + 108, 88);
}

/** Paints every cell into a canvas of `SIGN_ATLAS`'s size. */
export function paintSignAtlas(g: CanvasRenderingContext2D): void {
  for (const [id, print] of Object.entries(PRINTS)) {
    const { x, y } = originOf(id as keyof typeof PRINTS);
    paintPrint(g, x, y, print);
  }
  const white = originOf("white");
  g.fillStyle = WHITE;
  g.fillRect(white.x, white.y, CELL_W, CELL_H);
  const tag = originOf("tag");
  paintTag(g, tag.x, tag.y);
  const wanted = originOf("wanted");
  paintWanted(g, wanted.x, wanted.y);
  const lostCat = originOf("lostCat");
  paintLostCat(g, lostCat.x, lostCat.y);
}
