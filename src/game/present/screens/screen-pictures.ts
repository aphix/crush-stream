import { detSin } from "../../kernel/physics-core.js";
import { WHITE } from "../feed-signs/feed-sign-atlas.ts";

type Pen = CanvasRenderingContext2D;
/** Draws picture `at` of a loop, in a box of `PICTURE` units. */
type Draw = (pen: Pen, at: number) => void;

/** The box every picture is drawn in, whatever its size in the atlas; and how many pictures a channel's loop has. */
export const PICTURE = { width: 128, height: 76 } as const;
export const LOOP = 16;
const { width: W, height: H } = PICTURE;
const TURN = 2 * Math.PI;

const BLACK = "#111";
const HOME_SHIRT = "#e8e8e8";
const RED = "#b3202a";
const SKIN = "#d9a066";
const GRASS = "#2f7d32";
const CAT = "#f79a2e";
const CLOUD = "#f4f7fb";
const BLOUSE = "#c2185b";
const PEAK = "#1b0f3d";
const STEEL = "#33475b";
const CRATE = "#7b5230";
const LAMP = "#e2583e";
const RUBBER = "#22343f";
const PINK = "#e0245e";

function bar(pen: Pen, colour: string, x: number, y: number, width: number, height: number): void {
  pen.fillStyle = colour;
  pen.fillRect(x, y, width, height);
}

function disc(pen: Pen, colour: string, x: number, y: number, across: number, high = across): void {
  pen.fillStyle = colour;
  pen.beginPath();
  pen.ellipse(x, y, across, high, 0, 0, TURN);
  pen.fill();
}

function shape(pen: Pen, colour: string, ...corners: readonly (readonly [number, number])[]): void {
  pen.fillStyle = colour;
  pen.beginPath();
  for (const [x, y] of corners) pen.lineTo(x, y);
  pen.closePath();
  pen.fill();
}

function words(pen: Pen, colour: string, text: string, x: number, y: number, size: number): void {
  pen.fillStyle = colour;
  pen.font = `bold ${size}px sans-serif`;
  pen.fillText(text, x, y);
}

/** `x` brought back into a band `span` wide that starts at `from`: what scrolls out on one side comes in on the other. */
const around = (x: number, from: number, span: number): number => from + ((((x - from) % span) + span) % span);
/** -1 to 1 and back, `times` a loop. */
const swing = (at: number, times: number, turn = 0): number => detSin(((at * times) / LOOP + turn) * TURN);

function player(pen: Pen, shirt: string, x: number, y: number, step = 0): void {
  bar(pen, HOME_SHIRT, x - 2.5 - step, y - 5, 2.2, 5);
  bar(pen, HOME_SHIRT, x + 0.5 + step, y - 5, 2.2, 5);
  bar(pen, shirt, x - 3, y - 11, 6, 7);
  disc(pen, SKIN, x, y - 13, 2.4);
  bar(pen, shirt, x - 2.6, y - 16, 5.2, 2);
}

/** A ball game: the pitch comes in, the batter hits it out over the field and runs. */
function ballGame(pen: Pen, at: number): void {
  bar(pen, GRASS, 0, 0, W, H);
  bar(pen, "#1f5a2a", 0, 0, W, 18);
  for (let seat = 0; seat < 40; seat++) bar(pen, ["#c9b7a0", RED, HOME_SHIRT, "#3b5b92"][(seat * 7) % 4]!, (seat * 3.3) % W, 3 + ((seat * 5) % 11), 2, 2);
  shape(pen, "#c08a55", [64, 74], [112, 46], [64, 25], [16, 46]);
  shape(pen, "#3a8f3d", [64, 62], [92, 46], [64, 33], [36, 46]);
  for (const [x, y] of [[64, 71], [107, 46], [64, 27], [21, 46]] as const) bar(pen, WHITE, x - 2.5, y - 1.5, 5, 3);
  const hit = at >= 6;
  const run = hit ? (at - 6) / 9 : 0;
  player(pen, HOME_SHIRT, 64, 49);
  player(pen, HOME_SHIRT, 96 + 2 * swing(at, 2), 36);
  player(pen, HOME_SHIRT, 36, 33);
  player(pen, RED, 72 + 32 * run, 73 - 24 * run, hit ? swing(at, 4) : 0);
  if (!hit) shape(pen, "#e7c58f", [68, 62], [70, 61], [63 - at, 50 + at], [61 - at, 52 + at]);
  const [x, y] = hit ? [64 - 44 * run, 66 - 70 * run + 24 * run * run] : [64, 40 + 4 * at];
  disc(pen, WHITE, x, y, 2.2);
  bar(pen, "#101828", 0, 0, 50, 11);
  words(pen, WHITE, "PHI 3 NY 2", 2, 8.6, 8.5);
}

/** A cartoon: an orange cat runs past hills and trees after a mouse. */
function cartoon(pen: Pen, at: number): void {
  bar(pen, "#7ed0ff", 0, 0, W, H);
  disc(pen, "#ffe066", 108, 14, 8);
  for (const x of [20, 84, 148]) disc(pen, WHITE, x - 4 * at, 15, 13, 5);
  for (const x of [0, 64, 128]) disc(pen, "#8bd46a", x, 62, 44, 22);
  bar(pen, "#5fb548", 0, 55, W, H - 55);
  for (const post of [0, 80]) {
    const x = around(post - 10 * at, -16, 160);
    bar(pen, "#8a5a33", x, 34, 5, 22);
    disc(pen, "#3f9a3a", x + 2.5, 30, 13, 11);
  }
  const hop = 7 * Math.abs(swing(at, 2));
  const legs = 6 * swing(at, 4);
  const [x, y] = [48, 54 - hop];
  for (const side of [-1, 1]) for (const foot of [-9, 9]) bar(pen, "#d97a1e", x + foot + side * legs * 0.6, y + 5, 4, 9);
  disc(pen, CAT, x, y, 17, 10);
  shape(pen, CAT, [x - 14, y - 2], [x - 27, y - 14 - legs / 2], [x - 23, y - 16 - legs / 2], [x - 10, y - 7]);
  disc(pen, CAT, x + 16, y - 9, 11);
  for (const ear of [9, 19]) shape(pen, CAT, [x + ear, y - 16], [x + ear + 3, y - 27], [x + ear + 8, y - 16]);
  disc(pen, WHITE, x + 20, y - 11, 4.5);
  disc(pen, BLACK, x + 22, y - 11, 2.2);
  disc(pen, "#8d8f99", 104 + 5 * swing(at, 1), 62 - 3 * Math.abs(swing(at, 4)), 7, 4.5);
  disc(pen, "#d7a3b0", 108 + 5 * swing(at, 1), 57 - 3 * Math.abs(swing(at, 4)), 3);
}

/** The weather: somebody before a map, clouds drawing over it and snow falling out of them. */
function weather(pen: Pen, at: number): void {
  bar(pen, "#1c4f8f", 0, 0, W, H);
  shape(pen, "#5aa552", [52, 12], [88, 6], [122, 18], [116, 40], [100, 54], [70, 56], [48, 40]);
  shape(pen, "#4a9146", [84, 6], [122, 18], [118, 34], [92, 30]);
  for (let cloud = 0; cloud < 3; cloud++) {
    const x = around(60 + 34 * cloud + 6.4 * at, 40, 102.4);
    const y = 14 + 11 * cloud;
    for (let flake = 0; flake < 3; flake++) disc(pen, WHITE, x - 8 + 8 * flake, y + 7 + ((at * 2 + flake * 5) % 16), 1.3);
    disc(pen, CLOUD, x, y, 12, 5);
    disc(pen, CLOUD, x + 2, y - 4, 7, 5);
  }
  const reach = 4 * swing(at, 1);
  disc(pen, "#4a2f1d", 22, 21, 8, 9);
  disc(pen, SKIN, 22, 23, 6.5, 7.5);
  shape(pen, BLOUSE, [10, 62], [13, 34], [31, 34], [34, 62]);
  shape(pen, BLOUSE, [28, 35], [48, 30 + reach], [48, 35 + reach], [30, 43]);
  disc(pen, SKIN, 49, 32 + reach, 3);
  bar(pen, "#d32f2f", 0, 60, W, 16);
  words(pen, WHITE, "SNOW 28°", 4, 72.5, 13);
  disc(pen, WHITE, 112, 68, 5);
}

/** The news: a face behind a desk, a picture of the city beside it, and the red band. */
function news(pen: Pen, at: number): void {
  bar(pen, "#1f3558", 0, 0, W, H);
  bar(pen, "#8fb4dc", 66, 6, 56, 34);
  for (let house = 0; house < 6; house++) bar(pen, "#33465f", 68 + 9 * house, 22 - ((house * 5) % 11), 7, 18 + ((house * 5) % 11));
  for (let puff = 0; puff < 3; puff++) disc(pen, "#d8dde4", 96 + 5 * puff + 2 * swing(at, 1, puff / 3), 18 - 4 * puff, 4 + puff);
  disc(pen, "#2a1a12", 34, 19, 12, 12);
  disc(pen, "#c98d5e", 34, 23, 9.5, 11.5);
  for (const eye of [30, 38]) disc(pen, "#1b1b1b", eye, 21, 1.4, at === 11 ? 0.4 : 1.4);
  disc(pen, "#7a2f2a", 34, 29, 3, 0.8 + 1.4 * Math.abs(swing(at, 3)));
  shape(pen, "#2d3142", [12, 58], [18, 38], [50, 38], [56, 58]);
  shape(pen, WHITE, [29, 36], [39, 36], [34, 50]);
  shape(pen, RED, [32.5, 38], [35.5, 38], [36.5, 52], [31.5, 52]);
  bar(pen, "#6b4a2f", 0, 54, W, 6);
  bar(pen, "#c62828", 0, 58, W, 18);
  words(pen, WHITE, "NEWS", 4, 72, 15);
  for (let word = 0; word < 6; word++) bar(pen, "#f3c9c9", around(20 * word - 7.5 * at, 0, 120) + 54, 64, 13, 5);
}

/** A driving game: a road into the sunset, posts going by, a rival to catch. */
function racer(pen: Pen, at: number): void {
  bar(pen, "#2a1458", 0, 0, W, 34);
  bar(pen, "#7a2a7f", 0, 20, W, 14);
  disc(pen, "#ff7a59", 64, 31, 15);
  shape(pen, PEAK, [0, 34], [18, 22], [34, 34]);
  shape(pen, PEAK, [90, 34], [110, 20], [128, 34]);
  bar(pen, "#3a1a5e", 0, 34, W, H - 34);
  shape(pen, "#2b2b40", [58, 34], [70, 34], [122, H], [6, H]);
  for (let mark = 0; mark < 4; mark++) {
    const near = ((mark + (at % 4) / 4) / 4) ** 2;
    const y = 34 + 42 * near;
    bar(pen, "#ffe95c", 64 - 2.5 * near - 0.3, y, 5 * near + 0.6, 1 + 9 * near);
    for (const side of [-1, 1]) bar(pen, "#ff5fa2", 64 + side * (9 + 62 * near) - 1.5 * near, y - 16 * near, 1 + 3 * near, 16 * near + 1);
  }
  const rival = 0.18 + 0.1 * swing(at, 1);
  bar(pen, "#ffd23f", 64 + 40 * rival * swing(at, 1, 0.3) - 24 * rival, 34 + 42 * rival, 48 * rival, 22 * rival);
  const x = 64 + 13 * swing(at, 1);
  bar(pen, BLACK, x - 14, 68, 28, 6);
  shape(pen, "#22d3ee", [x - 14, 70], [x - 13, 62], [x + 13, 62], [x + 14, 70]);
  shape(pen, "#0e7490", [x - 9, 62], [x - 7, 56], [x + 7, 56], [x + 9, 62]);
  for (const lamp of [-11, 8]) bar(pen, "#ff4040", x + lamp, 64, 4, 3);
}

/** A jumping game: a small robot rolls over steel plates under a green sky, crates and batteries in its way, a drone to clear. */
function jumper(pen: Pen, at: number): void {
  const scrolled = (x: number): number => around(x - 9 * at, -16, 144);
  bar(pen, "#a9e5c4", 0, 0, W, H);
  disc(pen, "#f6fbd8", 100, 16, 9);
  for (const tower of [20, 92]) shape(pen, "#6fbf9d", [scrolled(tower) - 6, 62], [scrolled(tower) + 1, 24], [scrolled(tower) + 9, 24], [scrolled(tower) + 16, 62]);
  for (let plate = 0; plate < 6; plate++) {
    const x = scrolled(24 * plate);
    bar(pen, STEEL, x, 60, 24, 16);
    bar(pen, "#5d7a94", x + 1, 60, 22, 4);
    for (const bolt of [3, 18]) bar(pen, "#9db4c7", x + bolt, 68, 3, 3);
  }
  for (const [crate, y] of [[52, 46], [70, 46], [61, 32]] as const) {
    const x = scrolled(crate);
    bar(pen, CRATE, x, y, 14, 14);
    bar(pen, "#c08e56", x + 2, y + 2, 10, 10);
    shape(pen, CRATE, [x + 2, y + 10], [x + 10, y + 2], [x + 12, y + 4], [x + 4, y + 12]);
  }
  for (const cell of [4, 112]) {
    bar(pen, "#e8f14a", scrolled(cell), 30 + 2 * swing(at, 2), 6, 9);
    bar(pen, STEEL, scrolled(cell) + 1.5, 28 + 2 * swing(at, 2), 3, 2);
  }
  const drone = scrolled(100);
  disc(pen, LAMP, drone + 6, 52, 7, 4);
  bar(pen, STEEL, drone - 3, 46, 18, 1.5);
  // In the air while the crates pass under it.
  const up = at >= 1 && at <= 9 ? 31 * detSin(((at - 1) / 8) * Math.PI) : 0;
  const [x, y] = [30, 60 - up];
  disc(pen, RUBBER, x + 5, y - 3, 3.4);
  disc(pen, RUBBER, x - 3, y - 3, 3.4);
  bar(pen, "#14a3a8", x - 7, y - 17, 16, 12);
  bar(pen, "#0d7377", x - 5, y - 26, 13, 8);
  bar(pen, "#fff3a6", x + 1, y - 24, 6, 4);
  bar(pen, RUBBER, x, y - 31, 1.6, 5);
  disc(pen, LAMP, x + 0.8, y - 32, 1.8);
  words(pen, RUBBER, `${3 + Math.floor(at / 6)}00`, 4, 12, 11);
}

/** The channels' loops in the atlas's order: `LOOP` pictures each. */
export const LOOPS: readonly Draw[] = [ballGame, cartoon, weather, news, racer, jumper];

/** A phone's pictures: how many each of its two loops has, and the box they are drawn in, upright. */
export const PHONE_LOOP = 4;
const PHONE = { width: H, height: W } as const;

/** A feed of photos, a third of a screen on with each picture. */
function feed(pen: Pen, at: number): void {
  bar(pen, "#f4f5f8", 0, 0, PHONE.width, PHONE.height);
  const photos = [["#ffb35c", "#d9542b"], ["#69b7ff", GRASS]] as const;
  for (let card = -1; card < 3; card++) {
    const y = 14 + 64 * card - 32 * at + (at > 1 ? 128 : 0);
    const [sky, land] = photos[(card + 4) % 2]!;
    disc(pen, land, 9, y + 6, 4.5);
    bar(pen, "#8b92a0", 17, y + 3, 34, 4.5);
    bar(pen, sky, 3, y + 13, PHONE.width - 6, 40);
    disc(pen, "#fff6c9", 56, y + 24, 6);
    shape(pen, land, [3, y + 53], [26, y + 28], [44, y + 44], [54, y + 36], [73, y + 53]);
    disc(pen, PINK, 9, y + 58, 3);
  }
  bar(pen, PINK, 0, 0, PHONE.width, 12);
}

/** A chat, a line on with each picture: his on the left, hers on the right. */
function chat(pen: Pen, at: number): void {
  bar(pen, "#0f172a", 0, 0, PHONE.width, PHONE.height);
  bar(pen, "#2563eb", 0, 0, PHONE.width, 13);
  disc(pen, "#f2c08d", 9, 6.5, 4.5);
  for (let row = 0; row < 5; row++) {
    const line = (row + at) % PHONE_LOOP;
    const mine = line % 2 === 1;
    const wide = 38 + ((line * 11) % 20);
    const y = 20 + 21 * row;
    bar(pen, mine ? "#3b82f6" : "#e2e8f0", mine ? PHONE.width - 5 - wide : 5, y, wide, 16);
    bar(pen, mine ? "#dbeafe" : "#475569", (mine ? PHONE.width - 5 - wide : 5) + 5, y + 6, wide - 10, 4);
  }
}

/** A phone's loops, `PHONE_LOOP` pictures each, laid on their side in the atlas: the top of the screen is at the cell's left. */
export const PHONE_LOOPS: readonly Draw[] = [feed, chat].map((draw) => (pen: Pen, at: number): void => {
  pen.translate(0, H);
  pen.rotate(-TURN / 4);
  draw(pen, at);
});
