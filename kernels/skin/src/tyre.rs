// Rust -> WASM port of the tyre hold's sag pass (`TyreSkin.liftSaggingTriangles`, `sagTriangle`): the JS's operations in its order
// (f64 over f32 loads, f32 stores, `Math.min` / `Math.max` / `Math.hypot` as V8 has them), so the bits are the JS's.
// What it leaves unread differs: only triangles and points that ask no corner up, found by bounds with slack over their rounding.
// Nothing lives here between calls: the caller copies a call's inputs into a scratch arena and its results out.

// car-tyre-skin.ts: `FALL`, `SAG_CLEAR`, `SAG_STEP`, `SAG_FLOOR_SLACK`, `SAG_EDGE_FADE`, `SAG_LIFTABLE`, `SAG_LIFT_FROM`, `UPPER_FADE`.
const FALL: f64 = 1.0;
const SAG_CLEAR: f64 = 0.01;
const SAG_STEP: f64 = 0.05;
const SAG_FLOOR_SLACK: f64 = 1e-9;
// car-tyre-skin.ts `ROW_TOP_SLACK`.
const ROW_TOP_SLACK: f64 = 1e-6;
// How far (m, or of share) past a bound a lattice point is still read: far over the rounding of the bound and of the point's own value.
const RUN_SLACK: f64 = 1e-8;
// A change per lattice step (m, or of share) under this moves no point past `RUN_SLACK` along a whole row: the bound is read as level there.
const LEVEL_STEP: f64 = 1e-12;
// Under this square (m²) a row's points stand on one spot, and its chord of the arc is not solved for.
const SPOT_SQUARE: f64 = 1e-18;
// How near a whole number of steps the plain root of the longest edge may fall before `hypot3` decides the lattice's order.
const ORDER_SLACK: f64 = 1e-9;
// The share of the radius out along the road the tangent-plane floor is trusted to: past it the arc's slope magnifies rounding.
const FLOOR_REACH: f64 = 0.99;
const SAG_EDGE_FADE: f64 = 0.1;
const SAG_LIFTABLE: f64 = 0.5;
const SAG_LIFT_FROM: f64 = 0.25;
const UPPER_FADE: f64 = 0.1;

// The job block (f64, `tyre-sag-kernel.ts` `SAG_JOB`): the wheel's axle and hub at the last hold, the tyre's radius and half width at
// scale 1, its hub and scale when the rest skin's clearances were read, the wheel's index (its bit in `liftable`), and the shares of the
// radius the top is read whole to and not past, and the share of its hold the wheel keeps (under 1 while a torn-off wheel leaves).
const JOB_HELD: usize = 0;
const JOB_TYRE_R: usize = 6;
const JOB_TYRE_HALF_W: usize = 7;
const JOB_REST_HUB: usize = 8;
const JOB_REST_SCALE: usize = 11;
const JOB_WHEEL: usize = 12;
const JOB_TOP_FULL: usize = 13;
const JOB_TOP_NONE: usize = 14;
const JOB_FADE: usize = 15;

#[inline(always)]
fn js_min(a: f64, b: f64) -> f64 {
    if a < b {
        return a;
    }
    if b < a {
        return b;
    }
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a.is_sign_negative() {
        a
    } else {
        b
    }
}

#[inline(always)]
fn js_max(a: f64, b: f64) -> f64 {
    if a > b {
        return a;
    }
    if b > a {
        return b;
    }
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a.is_sign_positive() {
        a
    } else {
        b
    }
}

// physics-core.js `hypot2` / `hypot3`: V8's MathHypot bit for bit (never libm's hypot).
fn hypot2(x: f64, y: f64) -> f64 {
    let x = x.abs();
    let y = y.abs();
    let mut max = 0.0;
    if x > max {
        max = x;
    }
    if y > max {
        max = y;
    }
    if max > f64::MAX {
        return max;
    }
    if x != x || y != y {
        return x + y;
    }
    if max == 0.0 {
        return 0.0;
    }
    let a = x / max;
    let b = y / max;
    (a * a + b * b).sqrt() * max
}

fn hypot3(x: f64, y: f64, z: f64) -> f64 {
    let x = x.abs();
    let y = y.abs();
    let z = z.abs();
    let mut max = 0.0;
    if x > max {
        max = x;
    }
    if y > max {
        max = y;
    }
    if z > max {
        max = z;
    }
    if max > f64::MAX {
        return max;
    }
    if x != x || y != y || z != z {
        return x + y + z;
    }
    if max == 0.0 {
        return 0.0;
    }
    let a = x / max;
    let b = y / max;
    let c = z / max;
    let s = a * a + b * b;
    let comp = s - a * a - b * b;
    (s + (c * c - comp)).sqrt() * max
}

#[inline(always)]
unsafe fn load(p: *const f32, i: usize) -> f64 {
    *p.add(i) as f64
}

// A tyre: hub, unit axle, and its radius and half width at its scale; the rest are the axle's derived terms `clearOver` computes per call,
// computed once here in its operations (so in its bits): the road's direction across the axle (`fx`, `fz`) and the up of the clearance (`u`).
struct Tyre {
    h: [f64; 3],
    a: [f64; 3],
    r: f64,
    half_w: f64,
    flat: f64,
    fx: f64,
    fz: f64,
    u: [f64; 3],
}

impl Tyre {
    fn new(h: [f64; 3], a: [f64; 3], scale: f64, r: f64, half_w: f64) -> Tyre {
        let flat = hypot2(a[0], a[2]);
        let fx = -a[2] / flat;
        let fz = a[0] / flat;
        Tyre { h, a, r: r * scale, half_w: half_w * scale, flat, fx, fz, u: [-fz * a[1], fz * a[0] - fx * a[2], fx * a[1]] }
    }
}

// A point in a tyre's frame, off its hub (m): ahead along the road, along the axle, and up as `clearOver` reads its height.
#[derive(Clone, Copy)]
struct Framed {
    ahead: f64,
    along: f64,
    up: f64,
}

#[inline(always)]
fn framed(t: &Tyre, p: &[f64; 3]) -> Framed {
    let dx = p[0] - t.h[0];
    let dy = p[1] - t.h[1];
    let dz = p[2] - t.h[2];
    Framed { ahead: dx * t.fx + dz * t.fz, along: dx * t.a[0] + dy * t.a[1] + dz * t.a[2], up: t.u[0] * dx + t.u[1] * dy + t.u[2] * dz }
}

// The height (m, up the tyre's frame) of the tyre's upper surface, carried on past its ends and edges at `FALL`.
#[inline(always)]
fn surface(t: &Tyre, ahead: f64, along: f64) -> f64 {
    js_max(0.0, t.r * t.r - ahead * ahead).sqrt() - FALL * (js_max(0.0, ahead.abs() - t.r) + js_max(0.0, along.abs() - t.half_w))
}

// car-tyre-skin.ts `clearOver` of the rest skin's point `p`, no gap: the rest tyre's axle is x, so its frame is the mesh's own.
#[inline(always)]
fn rest_clearance(t: &Tyre, p: &[f64; 3]) -> f64 {
    p[1] - t.h[1] - surface(t, p[2] - t.h[2], p[0] - t.h[0])
}

// car-tyre-skin.ts `sagLift`.
fn sag_lift(short: f64, share: f64) -> f64 {
    let ramp = js_min(1.0, (share - SAG_LIFT_FROM) / (SAG_LIFTABLE - SAG_LIFT_FROM));
    if ramp > 0.0 {
        (short * ramp) / share
    } else {
        0.0
    }
}

// What the pass reads and writes of the skin.
struct Skin {
    pos: *const f32,
    rest: *const f32,
    weld: *const i32,
    liftable: *const u8,
    lift: *const f32,
    bump: *mut f32,
    bit: u8,
}

// The wheel's tyre as held, and as the rest skin's clearances read it; how far off the hub the top is read, along the road (`reach`) and across
// the tread (`edge`), and the band inside each it fades over; the height over which a whole triangle asks nothing; the share of its hold the wheel keeps.
struct Read {
    held: Tyre,
    rest: Tyre,
    reach: f64,
    reach_fade: f64,
    edge: f64,
    edge_fade: f64,
    ceiling: f64,
    fade: f64,
}

impl Read {
    unsafe fn new(job: *const f64) -> Read {
        let at = |k: usize| *job.add(k);
        let e = [at(JOB_HELD), at(JOB_HELD + 1), at(JOB_HELD + 2)];
        let hub = [at(JOB_HELD + 3), at(JOB_HELD + 4), at(JOB_HELD + 5)];
        let rest_hub = [at(JOB_REST_HUB), at(JOB_REST_HUB + 1), at(JOB_REST_HUB + 2)];
        let (r, half_w) = (at(JOB_TYRE_R), at(JOB_TYRE_HALF_W));
        let (full, none) = (at(JOB_TOP_FULL), at(JOB_TOP_NONE));
        let scale = hypot3(e[0], e[1], e[2]);
        let held = Tyre::new(hub, [e[0] / scale, e[1] / scale, e[2] / scale], scale, r, half_w);
        Read {
            reach: none * held.r,
            reach_fade: (none - full) * held.r,
            edge: held.half_w * (1.0 + SAG_EDGE_FADE),
            edge_fade: SAG_EDGE_FADE * held.half_w,
            ceiling: held.h[1] + held.a[1].abs() * held.half_w + held.flat * held.r + SAG_CLEAR,
            fade: at(JOB_FADE),
            rest: Tyre::new(rest_hub, [1.0, 0.0, 0.0], at(JOB_REST_SCALE), r, half_w),
            held,
        }
    }

    // car-tyre-skin.ts `sidesPast`: bits of the read's bounds the point lies past.
    #[inline(always)]
    fn sides_past(&self, p: &Framed) -> u32 {
        (p.ahead > self.reach) as u32 | ((p.ahead < -self.reach) as u32) << 1 | ((p.along > self.edge) as u32) << 2 | ((p.along < -self.edge) as u32) << 3
    }

    // car-tyre-skin.ts `sagTriangle`'s `onTop`: how much of a point's lift is asked, fading out at the ends of the read.
    #[inline(always)]
    fn on_top(&self, p: &Framed) -> f64 {
        ramp(self.reach - p.ahead.abs(), self.reach_fade) * ramp(self.edge - p.along.abs(), self.edge_fade) * self.fade
    }
}

// `Math.min(1, Math.max(0, inside / band))` for finite numbers.
#[inline(always)]
fn ramp(inside: f64, band: f64) -> f64 {
    if inside >= band {
        1.0
    } else if inside > 0.0 {
        inside / band
    } else {
        0.0
    }
}

#[inline(always)]
fn lesser(a: f64, b: f64) -> f64 {
    if a < b {
        a
    } else {
        b
    }
}

// car-tyre-skin.ts `sagFloor`: whether the tangent plane at the triangle's centroid, which the clearance never falls under within the radius, clears all of it.
#[inline(always)]
fn floor_clears(t: &Tyre, [a, b, c]: &[Framed; 3]) -> bool {
    let ahead = (a.ahead + b.ahead + c.ahead) / 3.0;
    if !(ahead.abs() < FLOOR_REACH * t.r) {
        return false;
    }
    let along = (a.along + b.along + c.along) / 3.0;
    let (fall, tread) = if along > t.half_w {
        (FALL, FALL * t.half_w)
    } else if along < -t.half_w {
        (-FALL, FALL * t.half_w)
    } else {
        (0.0, 0.0)
    };
    let root = (t.r * t.r - ahead * ahead).sqrt();
    let slope = ahead / root;
    let over = |p: &Framed| slope * p.ahead + fall * p.along + p.up;
    lesser(lesser(over(a), over(b)), over(c)) - t.r * t.r / root - tread >= SAG_CLEAR + SAG_FLOOR_SLACK
}

// The lattice's order as `sagTriangle` has it: the longest edge in steps of `SAG_STEP`, rounded up, 2 at least. `hypot3`'s last bits only matter beside a whole number.
#[inline(always)]
fn lattice_order([a, b, c]: &[[f64; 3]; 3]) -> f64 {
    let edges = [[a[0] - b[0], a[1] - b[1], a[2] - b[2]], [b[0] - c[0], b[1] - c[1], b[2] - c[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]];
    let square = |e: &[f64; 3]| e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
    let steps = js_max(js_max(square(&edges[0]), square(&edges[1])), square(&edges[2])).sqrt() / SAG_STEP;
    let whole = steps.ceil();
    if whole - steps > ORDER_SLACK && whole - steps < 1.0 - ORDER_SLACK {
        return js_max(2.0, whole);
    }
    let long = |e: &[f64; 3]| hypot3(e[0], e[1], e[2]);
    js_max(2.0, (js_max(js_max(long(&edges[0]), long(&edges[1])), long(&edges[2])) / SAG_STEP).ceil())
}

// A run of whole numbers, first and last; none when the first is past the last or either is NaN.
type Run = (f64, f64);

#[inline(always)]
fn start_at(run: &mut Run, first: f64) {
    if !(first <= run.0) {
        run.0 = first;
    }
}

#[inline(always)]
fn end_at(run: &mut Run, last: f64) {
    if !(last >= run.1) {
        run.1 = last;
    }
}

// -1 over a change per step, 0 for a level one.
#[inline(always)]
fn crossing(per_step: f64) -> f64 {
    if per_step.abs() > LEVEL_STEP {
        -1.0 / per_step
    } else {
        0.0
    }
}

// Keeps the numbers of `run` at which a value of `from` at 0, changing by the step `crossing` was made of, is not over 0.
#[inline(always)]
fn keep_inside(run: &mut Run, from: f64, crossing: f64) {
    if crossing < 0.0 {
        end_at(run, (from * crossing).floor());
    } else if crossing > 0.0 {
        start_at(run, (from * crossing).ceil());
    } else if !(from <= 0.0) {
        run.1 = -1.0;
    }
}

// A bound of the read over a triangle's lattice, whose point of row `i` and step `j` blends corners a, b and c by i, j and the rest of the order:
// how far past the bound the point lies (`RUN_SLACK` less), linear in both. Past it, it asks nothing.
struct Bound {
    at_c: f64,
    per_row: f64,
    per_step: f64,
    step_crossing: f64,
}

impl Bound {
    #[inline(always)]
    fn new(past_a: f64, past_b: f64, past_c: f64, per_order: f64) -> Bound {
        let per_step = (past_b - past_c) * per_order;
        Bound { at_c: past_c - RUN_SLACK, per_row: (past_a - past_c) * per_order, per_step, step_crossing: crossing(per_step) }
    }

    // Keeps the rows with a point inside: a row is farthest inside at one of its ends.
    #[inline(always)]
    fn keep_rows(&self, rows: &mut Run, order: f64) {
        if self.per_step < 0.0 {
            keep_inside(rows, self.at_c + order * self.per_step, crossing(self.per_row - self.per_step));
        } else {
            keep_inside(rows, self.at_c, crossing(self.per_row));
        }
    }

    #[inline(always)]
    fn keep_steps(&self, steps: &mut Run, i: f64) {
        keep_inside(steps, self.at_c + i * self.per_row, self.step_crossing);
    }
}

// The tyre's arc against a lattice's rows, each a line in ahead and up (up less the clearance and `ROW_TOP_SLACK`): value at corner c, change per row, change per step.
struct Arc {
    ahead: [f64; 3],
    up: [f64; 3],
    r_square: f64,
    step_square: f64,
}

impl Arc {
    #[inline(always)]
    fn new([a, b, c]: &[Framed; 3], r: f64, per_order: f64) -> Arc {
        let ahead = [c.ahead, (a.ahead - c.ahead) * per_order, (b.ahead - c.ahead) * per_order];
        let up = [c.up - SAG_CLEAR - ROW_TOP_SLACK, (a.up - c.up) * per_order, (b.up - c.up) * per_order];
        Arc { ahead, up, r_square: r * r, step_square: ahead[2] * ahead[2] + up[2] * up[2] }
    }

    // Keeps the points of row `i` under the arc, `steps` being within the read's reach already: what lies under an arc is convex, so they are one run, ending where
    // the row's line leaves the circle, or not at all at an end under the hub's height.
    #[inline(always)]
    fn keep_under(&self, steps: &mut Run, i: f64) {
        if !(self.step_square > SPOT_SQUARE) {
            return;
        }
        let ahead = self.ahead[0] + i * self.ahead[1];
        let up = self.up[0] + i * self.up[1];
        let starts_low = up + steps.0 * self.up[2] <= 0.0;
        let ends_low = up + steps.1 * self.up[2] <= 0.0;
        if starts_low && ends_low {
            return;
        }
        let half = ahead * self.ahead[2] + up * self.up[2];
        let chord = half * half - self.step_square * (ahead * ahead + up * up - self.r_square);
        if !(chord >= 0.0) {
            if !starts_low && !ends_low {
                steps.1 = -1.0;
            }
            return;
        }
        let root = chord.sqrt();
        if !starts_low {
            start_at(steps, ((-half - root) / self.step_square).ceil());
        }
        if !ends_low {
            end_at(steps, ((root - half) / self.step_square).floor());
        }
    }
}

// Where a triangle's lattice may ask anything: inside the read across the tread and along the road, under the tyre's top, and past `SAG_LIFT_FROM` of liftable share.
struct Lattice {
    order: f64,
    bounds: [Bound; 6],
    arc: Arc,
}

impl Lattice {
    #[inline(always)]
    fn new(q: &Read, corners: &[Framed; 3], share: &[f64; 3], order: f64) -> Lattice {
        let per_order = 1.0 / order;
        let [a, b, c] = corners;
        let top = q.held.r + SAG_CLEAR;
        let bounds = [
            Bound::new(a.along - q.edge, b.along - q.edge, c.along - q.edge, per_order),
            Bound::new(-a.along - q.edge, -b.along - q.edge, -c.along - q.edge, per_order),
            Bound::new(a.ahead - q.reach, b.ahead - q.reach, c.ahead - q.reach, per_order),
            Bound::new(-a.ahead - q.reach, -b.ahead - q.reach, -c.ahead - q.reach, per_order),
            Bound::new(a.up - top, b.up - top, c.up - top, per_order),
            Bound::new(SAG_LIFT_FROM - share[0], SAG_LIFT_FROM - share[1], SAG_LIFT_FROM - share[2], per_order),
        ];
        Lattice { order, bounds, arc: Arc::new(corners, q.held.r, per_order) }
    }

    #[inline(always)]
    fn rows(&self) -> Run {
        let mut rows = (0.0, self.order);
        for bound in &self.bounds {
            bound.keep_rows(&mut rows, self.order);
        }
        rows
    }

    #[inline(always)]
    fn steps(&self, i: f64) -> Run {
        let mut steps = (0.0, self.order - i);
        for bound in &self.bounds {
            bound.keep_steps(&mut steps, i);
        }
        if steps.0 <= steps.1 {
            self.arc.keep_under(&mut steps, i);
        }
        steps
    }
}

// What a read lattice's points take of the triangle's corners: where they stand and rested, their welded points, and `spread_sag_lift`'s terms.
struct Corners {
    held: [[f64; 3]; 3],
    rest: [[f64; 3]; 3],
    point: [usize; 3],
    share: [f64; 3],
    room: [f64; 3],
    carried: [f64; 3],
    beside: [bool; 3],
}

impl Corners {
    // car-tyre-skin.ts `cornerRoom`, `cornerCarried` (at the written height, no lift) and `besideTread` of each corner.
    unsafe fn new(s: &Skin, q: &Read, v: &[usize; 3], held: [[f64; 3]; 3], at: &[Framed; 3], share: [f64; 3]) -> Corners {
        let t = &q.held;
        let mut corners = Corners { held, rest: [[0.0; 3]; 3], point: [0; 3], share, room: [0.0; 3], carried: [0.0; 3], beside: [false; 3] };
        for m in 0..3 {
            let k = v[m] * 3;
            corners.point[m] = *s.weld.add(v[m]) as usize;
            corners.rest[m] = [load(s.rest, k), load(s.rest, k + 1), load(s.rest, k + 2)];
            if share[m] > 0.0 {
                corners.room[m] = js_max(0.0, (surface(t, at[m].ahead, at[m].along) + SAG_CLEAR - at[m].up) / t.flat);
                let written = framed(t, &[held[m][0], load(s.pos, k + 1), held[m][2]]);
                corners.carried[m] = js_min(1.0, js_max(0.0, written.up / (UPPER_FADE * t.r)));
            } else {
                corners.beside[m] = at[m].along.abs() > q.edge;
            }
        }
        corners
    }
}

// car-tyre-skin.ts `spreadSagLift`: a sag point's lift `by` over its corners (weights `l`, shares `s`, room under their own target `k`,
// carry over the hub `c`, beside the tread `beside`).
fn spread_sag_lift(by: f64, l: &[f64; 3], s: &[f64; 3], k: &[f64; 3], c: &[f64; 3], beside: &[bool; 3]) -> [f64; 3] {
    let mut u = [0.0f64; 3];
    let mut short = 0.0f64;
    for m in 0..3 {
        u[m] = js_min(by * s[m], k[m]);
        short += l[m] * (by * s[m] - u[m]);
    }
    if short <= 0.0 {
        return u;
    }
    let mut capacity = 0.0f64;
    for m in 0..3 {
        if s[m] > 0.0 && l[m] > 0.0 {
            capacity += l[m] * (k[m] - u[m]);
        }
    }
    if capacity > short {
        let share = short / capacity;
        for m in 0..3 {
            if s[m] > 0.0 && l[m] > 0.0 {
                u[m] += share * (k[m] - u[m]);
            }
        }
        return u;
    }
    for m in 0..3 {
        if s[m] > 0.0 && l[m] > 0.0 {
            u[m] = k[m];
        }
    }
    short -= capacity;
    if short <= 0.0 || (0..3).any(|m| l[m] > 0.0 && s[m] < 1.0 && !beside[m]) {
        return u;
    }
    let carried: f64 = (0..3).map(|m| l[m] * s[m] * c[m]).sum();
    let past = sag_lift(short, carried) * carried;
    for m in 0..3 {
        if l[m] > 0.0 {
            u[m] += past * s[m] * c[m];
        }
    }
    u
}

#[inline(always)]
fn blend(l: &[f64; 3], [a, b, c]: &[[f64; 3]; 3]) -> [f64; 3] {
    [l[0] * a[0] + l[1] * b[0] + l[2] * c[0], l[0] * a[1] + l[1] * b[1] + l[2] * c[1], l[0] * a[2] + l[1] * b[2] + l[2] * c[2]]
}

// The points `steps` of row `i` of a lattice of `order`, each as `sagTriangle` reads it; true when one asked a corner up (into `bump`).
unsafe fn sag_row(s: &Skin, q: &Read, k: &Corners, order: f64, i: f64, steps: Run) -> bool {
    let l1 = i / order;
    let mut asked = false;
    let mut j = steps.0;
    while j <= steps.1 {
        let l = [l1, j / order, (order - i - j) / order];
        j += 1.0;
        let share = l[0] * k.share[0] + l[1] * k.share[1] + l[2] * k.share[2];
        if share <= SAG_LIFT_FROM {
            continue;
        }
        let at = framed(&q.held, &blend(&l, &k.held));
        let bare = at.up - surface(&q.held, at.ahead, at.along);
        if bare >= SAG_CLEAR {
            continue;
        }
        let clear = bare - js_min(SAG_CLEAR, rest_clearance(&q.rest, &blend(&l, &k.rest)));
        if clear >= 0.0 {
            continue;
        }
        let by = q.on_top(&at) * sag_lift(-clear / q.held.flat, share);
        if by <= 0.0 {
            continue;
        }
        let up = spread_sag_lift(by, &l, &k.share, &k.room, &k.carried, &k.beside);
        for m in 0..3 {
            let bump = s.bump.add(k.point[m]);
            if up[m] > *bump as f64 {
                *bump = up[m] as f32;
            }
        }
        asked = true;
    }
    asked
}

// car-tyre-skin.ts `sagTriangle` for the triangle of corners `v`; true when it asked any corner up (into `bump`).
unsafe fn sag_triangle(s: &Skin, q: &Read, v: &[usize; 3]) -> bool {
    let corner = |v: usize| [load(s.pos, v * 3), load(s.pos, v * 3 + 1) + *s.lift.add(*s.weld.add(v) as usize) as f64, load(s.pos, v * 3 + 2)];
    let held = [corner(v[0]), corner(v[1]), corner(v[2])];
    if held[0][1] > q.ceiling && held[1][1] > q.ceiling && held[2][1] > q.ceiling {
        return false;
    }
    let at = [framed(&q.held, &held[0]), framed(&q.held, &held[1]), framed(&q.held, &held[2])];
    if q.sides_past(&at[0]) & q.sides_past(&at[1]) & q.sides_past(&at[2]) != 0 || floor_clears(&q.held, &at) {
        return false;
    }
    let share_of = |v: usize| if *s.liftable.add(v) & s.bit != 0 { 1.0 } else { 0.0 };
    let share = [share_of(v[0]), share_of(v[1]), share_of(v[2])];
    let order = lattice_order(&held);
    let lattice = Lattice::new(q, &at, &share, order);
    let rows = lattice.rows();
    // Most lattices have no row to read: the corners' terms wait for the first.
    let mut corners: Option<Corners> = None;
    let mut asked = false;
    let mut i = rows.0;
    while i <= rows.1 {
        let steps = lattice.steps(i);
        if steps.0 <= steps.1 {
            let k = corners.get_or_insert_with(|| Corners::new(s, q, v, held, &at, share));
            asked |= sag_row(s, q, k, order, i, steps);
        }
        i += 1.0;
    }
    asked
}

#[inline(always)]
unsafe fn corners_at(tris: *const i32, k: usize) -> [usize; 3] {
    [*tris.add(k) as usize, *tris.add(k + 1) as usize, *tris.add(k + 2) as usize]
}

// ---- liftSaggingTriangles: every triangle over a tyre read at points fixed on it ----------------------------------------
// `read` holds each corner's lift at the wheel's last read (`again`: an earlier pass of this hold) and takes its lift now; `cand` is scratch for `corners / 3` entries; `lift` and `dirty`
// are written when a corner is lifted; `bump` is zero on entry and on return. `sag_free` (per vertex, 1: never read). Returns 1 when any corner was lifted.
#[no_mangle]
pub unsafe extern "C" fn sag_pass(
    pos: *const f32,
    rest: *const f32,
    weld: *const i32,
    liftable: *const u8,
    sag_free: *const u8,
    tris: *const i32,
    corners: usize,
    lift: *mut f32,
    bump: *mut f32,
    dirty: *mut u8,
    read: *mut f32,
    cand: *mut i32,
    again: i32,
    job: *const f64,
) -> i32 {
    let q = Read::new(job);
    let s = Skin { pos, rest, weld, liftable, lift, bump, bit: 1u8 << (*job.add(JOB_WHEEL) as u32) };
    // One scan reads every corner's lift (`read`) and lists the triangles to read (`cand`: first corner of each); the first of a hold takes the lowest corner too.
    let mut lowest = f64::INFINITY;
    let mut listed = 0;
    let mut k = 0;
    while k < corners {
        let v = corners_at(tris, k);
        // Read again, a triangle whose corners kept the lifts of its last read asks what it asked then: nothing, or a corner would have risen.
        let mut rose = again == 0;
        for m in 0..3 {
            let now = *lift.add(*weld.add(v[m]) as usize);
            if again == 0 {
                lowest = js_min(lowest, load(pos, v[m] * 3 + 1) + now as f64);
            } else if now != *read.add(k + m) {
                rose = true;
            }
            *read.add(k + m) = now;
        }
        if rose && *sag_free.add(v[0]) as u32 + *sag_free.add(v[1]) as u32 + *sag_free.add(v[2]) as u32 == 0 {
            *cand.add(listed) = k as i32;
            listed += 1;
        }
        k += 3;
    }
    // A triangle's point is a blend of its corners': with every corner over the tyre's top and the clearance, none can stand short.
    let over_top = again == 0 && lowest > q.ceiling;
    // The triangles that asked any corner up go first in `cand`, in order: only their corners hold a bump.
    let mut asked = 0;
    if !over_top {
        for i in 0..listed {
            let k = *cand.add(i) as usize;
            if sag_triangle(&s, &q, &corners_at(tris, k)) {
                *cand.add(asked) = k as i32;
                asked += 1;
            }
        }
    }
    if asked == 0 {
        return 0;
    }
    // As the JS: only a corner with a bump is raised and marked; a point with none keeps its lift's bits.
    for i in 0..asked {
        let k = *cand.add(i) as usize;
        for c in k..k + 3 {
            let p = *weld.add(*tris.add(c) as usize) as usize;
            if *bump.add(p) > 0.0 {
                *dirty.add(p) = 1;
                *lift.add(p) = (*lift.add(p) as f64 + *bump.add(p) as f64) as f32;
                *bump.add(p) = 0.0;
            }
        }
    }
    1
}
