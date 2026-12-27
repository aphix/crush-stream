/** The lettered and painted faces of the feed signs: one canvas, cut into cells; plain pieces read the white cell. */

const CELL_W = 256;
const CELL_H = 128;
const COLUMNS = 4;
const ROWS = 6;
export const SIGN_ATLAS = { width: CELL_W * COLUMNS, height: CELL_H * ROWS } as const;
/** Cells are drawn this far (px) inside their edge, so a mipmap does not bleed a neighbour in. */
const GUTTER = 4;

/** A cell's print: its lines, paper and ink. */
type Print = { readonly lines: readonly string[]; readonly paper: string; readonly ink: string };

const PRINTS = {
  onAir: { lines: ["ON AIR"], paper: "#5a0d0d", ink: "#ffd9c8" },
  girl: { lines: ["IT'S A GIRL!"], paper: "#f3a9c4", ink: "#ffffff" },
  boy: { lines: ["IT'S A BOY!"], paper: "#7fb4dd", ink: "#ffffff" },
  married: { lines: ["JUST", "MARRIED"], paper: "#fbf6ea", ink: "#b03a55" },
  welcome: { lines: ["WELCOME", "HOME"], paper: "#f2d45c", ink: "#2d4f8f" },
  getWell: { lines: ["GET WELL", "SOON"], paper: "#fdfbf5", ink: "#c0433b" },
  helpWanted: { lines: ["HELP", "WANTED"], paper: "#1d1d1f", ink: "#ff6a2b" },
  forRent: { lines: ["FOR", "RENT"], paper: "#b01f24", ink: "#ffffff" },
  freeHim: { lines: ["FREE HIM"], paper: "#efe6d2", ink: "#1d1d1f" },
  freeHer: { lines: ["FREE HER"], paper: "#efe6d2", ink: "#1d1d1f" },
  turnItDown: { lines: ["TURN IT", "DOWN!"], paper: "#fff7d6", ink: "#b01f24" },
  camera: { lines: ["SMILE! YOU'RE", "ON CAMERA"], paper: "#f2c230", ink: "#1d1d1f" },
  openAgain: { lines: ["OPEN", "AGAIN"], paper: "#22301f", ink: "#f4efe0" },
  witnesses: { lines: ["POLICE", "DID YOU SEE IT?"], paper: "#f2d21f", ink: "#14326e" },
  crosswalk: { lines: ["POLICE: USE", "THE CROSSWALK"], paper: "#f2d21f", ink: "#14326e" },
  free: { lines: ["FREE"], paper: "#b98a5a", ink: "#1d1d1f" },
  keepOut: { lines: ["KEEP CLEAR"], paper: "#f4f1ea", ink: "#c2321f" },
} as const satisfies Readonly<Record<string, Print>>;

/** The cells drawn by hand rather than lettered. */
const PAINTED = ["tag", "wanted", "lostCat", "white"] as const;

export type SignCell = keyof typeof PRINTS | (typeof PAINTED)[number];
const CELL_IDS: readonly SignCell[] = [...(Object.keys(PRINTS) as (keyof typeof PRINTS)[]), ...PAINTED];

function originOf(cell: SignCell): { x: number; y: number } {
  const at = CELL_IDS.indexOf(cell);
  return { x: (at % COLUMNS) * CELL_W, y: Math.floor(at / COLUMNS) * CELL_H };
}

/** A cell's rectangle in the atlas, [u0, v0, u1, v1] with v up. The posters fill the left half of theirs. */
export function signCellRect(cell: SignCell): readonly [number, number, number, number] {
  const { x, y } = originOf(cell);
  const wide = cell === "wanted" || cell === "lostCat" ? CELL_W * 0.4 : CELL_W;
  return [(x + GUTTER) / SIGN_ATLAS.width, 1 - (y + CELL_H - GUTTER) / SIGN_ATLAS.height, (x + wide - GUTTER) / SIGN_ATLAS.width, 1 - (y + GUTTER) / SIGN_ATLAS.height];
}

function paintPrint(g: CanvasRenderingContext2D, x: number, y: number, print: Print): void {
  g.fillStyle = print.paper;
  g.fillRect(x, y, CELL_W, CELL_H);
  g.fillStyle = print.ink;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const longest = Math.max(...print.lines.map((line) => line.length));
  const size = Math.min(76, (CELL_H - 24) / print.lines.length, (CELL_W - 24) / (longest * 0.62));
  g.font = `900 ${Math.floor(size)}px Arial, sans-serif`;
  for (let line = 0; line < print.lines.length; line++) g.fillText(print.lines[line]!, x + CELL_W / 2, y + (CELL_H * (line + 1)) / (print.lines.length + 1), CELL_W - 20);
}

/** A sprayed tag: a fat outlined scrawl on nothing. */
function paintTag(g: CanvasRenderingContext2D, x: number, y: number): void {
  g.clearRect(x, y, CELL_W, CELL_H);
  g.lineJoin = "round";
  g.lineCap = "round";
  for (const [colour, width] of [["#16161a", 30], ["#e8348c", 18], ["#ffd23c", 5]] as const) {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x + 28, y + 96);
    g.lineTo(x + 58, y + 30);
    g.lineTo(x + 84, y + 94);
    g.bezierCurveTo(x + 100, y + 10, x + 150, y + 20, x + 112, y + 66);
    g.bezierCurveTo(x + 150, y + 60, x + 150, y + 110, x + 110, y + 96);
    g.moveTo(x + 168, y + 34);
    g.lineTo(x + 168, y + 96);
    g.lineTo(x + 226, y + 96);
    g.moveTo(x + 196, y + 34);
    g.lineTo(x + 226, y + 34);
    g.stroke();
  }
}

/** A police poster: a face in shadow under its heading. */
function paintWanted(g: CanvasRenderingContext2D, x: number, y: number): void {
  const middle = x + CELL_W * 0.2;
  g.fillStyle = "#f1e6c8";
  g.fillRect(x, y, CELL_W * 0.4, CELL_H);
  g.fillStyle = "#1d1d1f";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "900 20px Arial, sans-serif";
  g.fillText("WANTED", middle, y + 20, 88);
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
  const middle = x + CELL_W * 0.2;
  g.fillStyle = "#fbfaf4";
  g.fillRect(x, y, CELL_W * 0.4, CELL_H);
  g.fillStyle = "#c0261f";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "900 18px Arial, sans-serif";
  g.fillText("LOST CAT", middle, y + 18, 88);
  g.fillStyle = "#1c1b1f";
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
  g.fillStyle = "#1c1b1f";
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
  g.fillStyle = "#ffffff";
  g.fillRect(white.x, white.y, CELL_W, CELL_H);
  const tag = originOf("tag");
  paintTag(g, tag.x, tag.y);
  const wanted = originOf("wanted");
  paintWanted(g, wanted.x, wanted.y);
  const lostCat = originOf("lostCat");
  paintLostCat(g, lostCat.x, lostCat.y);
}
