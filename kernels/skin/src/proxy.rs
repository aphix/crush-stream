// The leaves of a car's proxy (`ProxyFitter.fit` in ragdoll-proxy.ts, from `markSides` to its last cut): the JS's operations in its order over its
// inputs, so the bits are the JS's. What differs is only what is kept: a node's facts no leaf changes are found once, and a leaf's best cut as its nodes are read.

// ragdoll-proxy.ts: `PROXY_BOXES`, `LINES`, `RIM`, `RIM_DROP`, `LEAF_RANGE`, `CLIFF`.
const PROXY_BOXES: usize = 128;
const LINES: usize = 128;
const RIM: f64 = 0.1;
const RIM_DROP: f64 = 0.1;
const LEAF_RANGE: f64 = 0.04;
const CLIFF: f64 = 0.1;

// ragdoll-proxy.ts `OPEN`: `glassNode` of a node under a gone pane.
const GLASS_GONE: u8 = 2;

/// Sums over a set of nodes: Σy, Σy², count, and how many are inside the rim (or stand apart from the leaf's inside).
#[derive(Clone, Copy)]
#[repr(C)]
pub struct Moments {
    y: f64,
    square: f64,
    count: u32,
    inside: u32,
}

const NONE: Moments = Moments { y: 0.0, square: 0.0, count: 0, inside: 0 };

impl Moments {
    /// `misses`.
    #[inline(always)]
    fn misses(&self) -> f64 {
        self.square - (self.y * self.y) / self.count as f64
    }
}

/// A row of the lattice, a bit a node, by the side of the belt a leaf holds nodes on (0 under, 1 over): those it holds; of them those that count whatever the leaf (inside the rim,
/// or a wall's foot: `counts`); those that read as `OPEN_Y` to such a leaf; and, for either, those inside the rim.
#[derive(Clone, Copy)]
#[repr(C)]
pub struct Row {
    held: [u64; 2],
    sure: [u64; 2],
    open: [u64; 2],
    deep: u64,
}

struct Lattice {
    nu: usize,
    nodes: usize,
    top: *const f32,
    rows: *mut Row,
    /// Each node's top as a whole number in the tops' order, so the least and most are found without a jump.
    rank: *mut i32,
}

#[inline(always)]
fn rank_of(y: f32) -> i32 {
    let bits = y.to_bits() as i32;
    bits ^ ((bits >> 31) as u32 >> 1) as i32
}

#[inline(always)]
fn top_of(rank: i32) -> f64 {
    f32::from_bits((rank ^ ((rank >> 31) as u32 >> 1) as i32) as u32) as f64
}

/// The nodes `first..=last` of a row.
#[inline(always)]
fn span(first: usize, last: usize) -> u64 {
    (u64::MAX << first) & (u64::MAX >> (63 - last))
}

impl Lattice {
    #[inline(always)]
    unsafe fn top(&self, n: usize) -> f64 {
        *self.top.add(n) as f64
    }

    #[inline(always)]
    unsafe fn holds(&self, side: usize, n: usize) -> bool {
        n < self.nodes && (*self.rows.add(n / self.nu)).held[side] >> (n % self.nu) & 1 == 1
    }

    #[inline(always)]
    fn beside(&self, n: usize) -> [usize; 4] {
        [n.wrapping_sub(1), n + 1, n.wrapping_sub(self.nu), n + self.nu]
    }

    /// `standsWith`: whether a node beside `n` that the leaf holds stands over `ceil` within `LEAF_RANGE` of `n`'s top `y`.
    unsafe fn stands_with(&self, n: usize, y: f64, side: usize, ceil: f64) -> bool {
        self.beside(n).iter().any(|&m| self.holds(side, m) && self.top(m) > ceil && (self.top(m) - y).abs() <= LEAF_RANGE)
    }

    /// `markSides`, and the facts of a node no leaf changes.
    unsafe fn mark(&self, nv: usize, covered: *const u8, plan: *const f32, glass: *const u8, belt: f64) {
        for j in 0..nv {
            let mut row = Row { held: [0; 2], sure: [0; 2], open: [0; 2], deep: 0 };
            for i in 0..self.nu {
                let n = j * self.nu + i;
                let (is_covered, pane, bit) = (*covered.add(n) == 1, *glass.add(n), 1u64 << i);
                let y = self.top(n);
                *self.rank.add(n) = rank_of(*self.top.add(n));
                if *plan.add(n) as f64 <= -RIM {
                    row.deep |= bit;
                }
                if pane != 0 {
                    if is_covered {
                        row.open[1] |= bit;
                        row.open[0] |= if pane == GLASS_GONE { bit } else { 0 };
                    }
                } else if is_covered && y.is_finite() {
                    row.held[(y > belt) as usize] |= bit;
                }
            }
            *self.rows.add(j) = row;
        }
        for j in 0..nv {
            for side in 0..2 {
                let row = &mut *self.rows.add(j);
                let mut foot = 0;
                let mut rest = row.held[side] & !row.deep;
                while rest != 0 {
                    let i = rest.trailing_zeros() as usize;
                    rest &= rest - 1;
                    let n = j * self.nu + i;
                    let around = self.beside(n);
                    // JS reads a neighbour off the lattice as covered (`undefined !== 0`).
                    let edge = around.iter().any(|&m| m < self.nodes && *covered.add(m) == 0);
                    if edge && around.iter().any(|&m| self.holds(side, m) && self.top(m) - self.top(n) > CLIFF) {
                        foot |= 1u64 << i;
                    }
                }
                row.sure[side] = row.held[side] & row.deep | foot;
            }
        }
    }
}

#[derive(Clone, Copy)]
struct Leaf {
    /// Its node rectangle, first and last along i, then along j.
    i: [usize; 2],
    j: [usize; 2],
    roof: bool,
    lo: f64,
    hi: f64,
    /// How far its spread is over `LEAF_RANGE`, times its nodes (0 for one no cut can split), and its best cut: the line after which it is cut, and whether that is along i.
    off: f64,
    at: usize,
    along_i: bool,
}

/// `cut`: the least miss of a cut across lines `first..=last` of `lines` and the line after which it is, `best` and `at` standing where none is less.
unsafe fn best_cut(lines: *const Moments, first: usize, last: usize, best: &mut f64, at: &mut usize) -> bool {
    let mut total = NONE;
    for m in first..=last {
        let line = &*lines.add(m);
        total = Moments { y: total.y + line.y, square: total.square + line.square, count: total.count + line.count, inside: total.inside + line.inside };
    }
    let mut left = NONE;
    let mut found = false;
    for m in first..last {
        let line = &*lines.add(m);
        left = Moments { y: left.y + line.y, square: left.square + line.square, count: left.count + line.count, inside: left.inside + line.inside };
        let right = Moments { y: total.y - left.y, square: total.square - left.square, count: total.count - left.count, inside: total.inside - left.inside };
        if left.count == 0 || right.count == 0 || (total.inside > 0 && (left.inside == 0 || right.inside == 0)) {
            continue;
        }
        let miss = left.misses() + right.misses();
        if miss < *best {
            *best = miss;
            *at = m;
            found = true;
        }
    }
    found
}

/// `measure`: `leaf`'s rectangle tightened to the nodes it holds, the lowest and highest top over those that count, and its best cut. False when it holds none.
unsafe fn measure(l: &Lattice, leaf: &mut Leaf, lines: *mut Moments) -> bool {
    leaf.off = 0.0;
    let side = leaf.roof as usize;
    let within = span(leaf.i[0], leaf.i[1]);
    let (mut columns, mut j0, mut j1) = (0u64, usize::MAX, 0);
    let mut inner = i32::MIN;
    for j in leaf.j[0]..=leaf.j[1] {
        let row = &*l.rows.add(j);
        let held = row.held[side] & within;
        if held == 0 {
            continue;
        }
        columns |= held;
        j0 = j0.min(j);
        j1 = j;
        let deep = held & row.deep;
        if deep == 0 {
            continue;
        }
        let ranks = l.rank.add(j * l.nu);
        for i in deep.trailing_zeros() as usize..=63 - deep.leading_zeros() as usize {
            let out = (deep >> i & 1) as i32 - 1;
            inner = inner.max(*ranks.add(i) & !out | i32::MIN & out);
        }
    }
    if columns == 0 {
        return false;
    }
    let (i0, i1) = (columns.trailing_zeros() as usize, 63 - columns.leading_zeros() as usize);
    let rim = inner == i32::MIN;
    let inner_hi = if rim { f64::NEG_INFINITY } else { top_of(inner) };
    let (floor, ceil) = (inner_hi - RIM_DROP, inner_hi + LEAF_RANGE);
    let rows = lines.add(LINES);
    for i in i0..=i1 {
        *lines.add(i) = NONE;
    }
    let (mut lowest, mut highest) = (i32::MAX, i32::MIN);
    let (mut counted, mut cj0, mut cj1) = (0u64, usize::MAX, 0);
    let within = span(i0, i1);
    for j in j0..=j1 {
        let row = &*l.rows.add(j);
        let at = j * l.nu;
        let held = row.held[side] & within;
        let open = row.open[side] & within;
        // Those that count, and of them those that count as inside: the deep, and off a pane any past the band (a wall's foot or head).
        let mut counts = open | if rim { held } else { row.sure[side] & within };
        let mut inside = counts & row.deep | if rim { held } else { 0 };
        let mut asked = if rim { 0 } else { held & !row.deep };
        while asked != 0 {
            let i = asked.trailing_zeros() as usize;
            let bit = asked & asked.wrapping_neg();
            asked ^= bit;
            let y = l.top(at + i);
            if y >= floor && y <= ceil {
                counts |= bit;
            } else if counts & bit != 0 || (y > ceil && l.stands_with(at + i, y, side, ceil)) {
                counts |= bit;
                inside |= bit;
            }
        }
        let mut along = NONE;
        if counts != 0 {
            counted |= counts;
            cj0 = cj0.min(j);
            cj1 = j;
            along.count = counts.count_ones();
            along.inside = inside.count_ones();
            let mut left = counts;
            while left != 0 {
                let i = left.trailing_zeros() as usize;
                let bit = left & left.wrapping_neg();
                left ^= bit;
                let closed = ((open & bit != 0) as i32) - 1;
                let rank = *l.rank.add(at + i) & closed;
                lowest = lowest.min(rank);
                highest = highest.max(rank);
                let y = f32::from_bits((*l.top.add(at + i)).to_bits() & closed as u32) as f64;
                let square = y * y;
                let of = &mut *lines.add(i);
                of.y += y;
                of.square += square;
                of.count += 1;
                of.inside += (inside & bit != 0) as u32;
                along.y += y;
                along.square += square;
            }
        }
        *rows.add(j) = along;
    }
    if leaf.roof {
        leaf.i = [counted.trailing_zeros() as usize, 63 - counted.leading_zeros() as usize];
        leaf.j = [cj0, cj1];
    } else {
        leaf.i = [i0, i1];
        leaf.j = [j0, j1];
    }
    leaf.lo = top_of(lowest);
    leaf.hi = top_of(highest);
    let area = (leaf.i[1] - leaf.i[0] + 1) * (leaf.j[1] - leaf.j[0] + 1);
    let off = (leaf.hi - leaf.lo - LEAF_RANGE) * area as f64;
    if off > 0.0 && area > 1 {
        let mut best = f64::INFINITY;
        let along_i = best_cut(lines, leaf.i[0], leaf.i[1], &mut best, &mut leaf.at);
        let along_j = best_cut(rows, leaf.j[0], leaf.j[1], &mut best, &mut leaf.at);
        if along_i || along_j {
            leaf.off = off;
            leaf.along_i = !along_j;
        }
    }
    true
}

/// The leaves of one car's proxy. `rect`: the first leaves' rectangle (first and last node along i, then j; empty when a first is past its last). `rows` (nv), `rank` (nodes) and `lines`
/// (2 x `LINES` moments) are scratch. Per leaf into `out`: i0, i1, j0, j1, 1 for a roof leaf, lowest, highest; returns how many.
#[no_mangle]
pub unsafe extern "C" fn proxy_leaves(
    nu: usize,
    nv: usize,
    belt: f64,
    top: *const f32,
    covered: *const u8,
    plan: *const f32,
    glass: *const u8,
    i0: i32,
    i1: i32,
    j0: i32,
    j1: i32,
    rows: *mut Row,
    rank: *mut i32,
    lines: *mut Moments,
    out: *mut [f64; 7],
) -> usize {
    if i0 > i1 || j0 > j1 {
        return 0;
    }
    let l = Lattice { nu, nodes: nu * nv, top, rows, rank };
    l.mark(nv, covered, plan, glass, belt);
    let blank = Leaf { i: [i0 as usize, i1 as usize], j: [j0 as usize, j1 as usize], roof: false, lo: 0.0, hi: 0.0, off: 0.0, at: 0, along_i: true };
    let mut leaves = [blank; PROXY_BOXES];
    let mut count = 0;
    for roof in [false, true] {
        leaves[count] = Leaf { roof, ..blank };
        if measure(&l, &mut leaves[count], lines) {
            count += 1;
        }
    }
    while count < PROXY_BOXES - 1 {
        let mut k = count;
        let mut worst = 0.0;
        for n in 0..count {
            if leaves[n].off > worst {
                worst = leaves[n].off;
                k = n;
            }
        }
        if k == count {
            break;
        }
        let mut far = leaves[k];
        let near = &mut leaves[k];
        if near.along_i {
            far.i[0] = near.at + 1;
            near.i[1] = near.at;
        } else {
            far.j[0] = near.at + 1;
            near.j[1] = near.at;
        }
        let kept = measure(&l, near, lines);
        if !measure(&l, &mut far, lines) {
            continue;
        }
        if kept {
            leaves[count] = far;
            count += 1;
        } else {
            leaves[k] = far;
        }
    }
    for (n, leaf) in leaves[..count].iter().enumerate() {
        *out.add(n) = [leaf.i[0] as f64, leaf.i[1] as f64, leaf.j[0] as f64, leaf.j[1] as f64, leaf.roof as u32 as f64, leaf.lo, leaf.hi];
    }
    count
}
