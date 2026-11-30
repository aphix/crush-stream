// Rust -> WASM engine sound model: a port of Antonio-R1's engine-sound-generator (MIT, kernels/motor/LICENSE), which implements
// Baldan, Lachambre, Delle Monache and Boussard, "Physically informed car engine sound synthesis for virtual and augmented
// environments" (2015). Per cylinder a cylinder waveguide excited by piston motion and an ignition pulse, intake and exhaust
// valves that modulate the reflections, an intake waveguide fed with low-passed noise, an exhaust and an extractor waveguide; then
// one collector pipe, muffler of parallel waveguides and outlet a bank (the second bank's outlet is heard a few samples after the first's), so a cross-plane V8's uneven bank pulses reach the sound. Three outputs: intake, engine block, outlet.
//
// What the port adds to the upstream model: load scales each ignition and the intake noise; every cylinder has its own firing time
// in the 720-degree cycle and its bank (so a cross-plane V8 has its uneven pulses); and parts that break while it runs (a
// cylinder's strength, a misfire chance, the muffler, an exhaust leak, an intake leak) are numbers read each block.
// Raw exports, no wasm-bindgen: JS owns nothing but the pointer. Every buffer is sized when the voice is created, so tuning a
// voice (`engine_tune`) and rendering (`engine_render`) allocate nothing. Scalar code, f32 like the upstream.

const BLOCK: usize = 128;
/// Longest waveguide (samples) a pipe may be tuned to; the cylinder's own waveguide and the muffler's elements are shorter.
const CAP: usize = 1024;
const CYL_CAP: usize = 16;
const MUFFLER_CAP: usize = 128;
const MAX_CYL: usize = 8;
const MAX_MUFFLER: usize = 6;
const TAU: f32 = core::f32::consts::TAU;

// ---- the shared block JS reads and writes (f32 indexes; mirrored in kernels/motor/motor-processor.js) ----
const IO_RPM: usize = 0;
const IO_LOAD: usize = BLOCK;
const IO_INTAKE: usize = 2 * BLOCK;
const IO_BLOCK: usize = 3 * BLOCK;
const IO_OUTLET: usize = 4 * BLOCK;
const CFG: usize = 5 * BLOCK;
const CFG_LEN: usize = 64;
const PARTS: usize = CFG + CFG_LEN;
const PARTS_LEN: usize = 16;
const SHARED_LEN: usize = PARTS + PARTS_LEN;

// cfg indexes
const C_CYLINDERS: usize = 0;
const C_INTAKE: usize = 1;
const C_EXHAUST: usize = 2;
const C_EXTRACTOR: usize = 3;
const C_INTAKE_OPEN: usize = 4;
const C_INTAKE_CLOSED: usize = 5;
const C_EXHAUST_OPEN: usize = 6;
const C_EXHAUST_CLOSED: usize = 7;
const C_IGNITION: usize = 8;
const C_PIPE: usize = 9;
const C_PIPE_REFLECTION: usize = 10;
const C_MUFFLER_COUNT: usize = 11;
const C_MUFFLER_LENGTHS: usize = 12; // 6 of them
const C_ACTION: usize = 18;
const C_OUTLET: usize = 19;
const C_OUTLET_REFLECTION: usize = 20;
const C_BANKS: usize = 21;
const C_PIPE_2: usize = 22;
const C_IGNITION_FLOOR: usize = 23;
const C_BLOCK_HZ: usize = 24;
const C_CRANK_JITTER: usize = 25;
const C_FIRE: usize = 26; // 8 firing times, each a share of the 720-degree cycle
const C_BANK: usize = 34; // 8 banks (0 or 1)
const C_INTAKE_FLOOR: usize = 42;
const C_LOPE: usize = 43;
const C_CYCLE_VARIATION: usize = 44;
const C_BODY_HZ: usize = 45;
const C_BODY_TAU: usize = 46;
const C_BODY_GAIN: usize = 47;
const C_INTAKE_NOISE_HZ: usize = 48;
const C_HIGHPASS_HZ: usize = 49;
const C_BODY_LOPE: usize = 50;
const C_BODY_ROLL: usize = 51;
const C_OUTLET_LP_HZ: usize = 52;
const C_BODY_LOW: usize = 53;
const C_BANK_DELAY: usize = 54;
const C_BODY_LOW_MIX: usize = 55;

// parts indexes (0..8 are the cylinders' strengths)
const P_MISFIRE: usize = 8;
const P_MUFFLER: usize = 9;
const P_EXHAUST_LEAK: usize = 10;
const P_INTAKE_LEAK: usize = 11;
const P_BLOCK_RATTLE: usize = 12;

/// The model's own constants (the upstream's literals where it has one).
const PISTON_GAIN: f32 = 1.5;
const IGNITION_GAIN: f32 = 5.0;
/// What share of the piston's push into the exhaust a cycle with no combustion keeps: the cylinder only pumps air through.
const MOTORED_PUMP: f32 = 0.3;
const CYLINDER_REFLECTION: f32 = 0.75;
const PIPE_END_REFLECTION: f32 = 0.01;
const CRANK_HZ: f32 = 75.0;
const CRANK_MEAN: f32 = 0.125;
/// How much of the pre-muffler pipe an open exhaust (no muffler) puts straight into the outlet, and a leaking pipe per unit of leak.
const BYPASS_GAIN: f32 = 1.0;
const LEAK_GAIN: f32 = 0.9;
/// An intake leak's extra noise into the intake pipe (times) and its hiss's level; the hiss is noise above `HISS_HZ`.
const LEAK_NOISE: f32 = 3.0;
const HISS_GAIN: f32 = 0.5;
const HISS_HZ: f32 = 3000.0;
/// A bent hood or a shifted block lets the cylinders' sound through that the block normally filters out: the share of it (above the block's low-pass) at full rattle.
const RATTLE_GAIN: f32 = 1.0;
/// The block's thump at no load, as a share of its full-load strength; the offset a steady train of strikes leaves under the ring is followed out at this time constant (s).
const IDLE_KICK: f32 = 0.45;
const OFFSET_TAU_S: f32 = 0.02;
/// The ring the second bank's outlet is delayed in (samples, a power of two): longer than any tuned path difference.
const DELAY_CAP: usize = 1024;
/// Parts follow their targets with this share of the gap each block (about 30 ms).
const PARTS_SMOOTH: f32 = 0.1;
/// The valve and piston shapes: one sine period in `SIN_N` steps, a quarter more so a cosine reads from the same table.
const SIN_N: usize = 1024;
const SIN_LEN: usize = SIN_N + SIN_N / 4 + 2;

/// One waveguide: two delay lines of `len` samples (rightward and leftward moving) kept interleaved at one position, so a step touches one cache line.
struct Wg {
    buf: Vec<f32>,
    len: usize,
    at: usize,
    rfl: f32,
    rfr: f32,
    out_l: f32,
    out_r: f32,
}

impl Wg {
    fn new(cap: usize) -> Wg {
        Wg { buf: vec![0.0; cap * 2], len: 1, at: 0, rfl: 0.0, rfr: 0.0, out_l: 0.0, out_r: 0.0 }
    }

    /// Re-tunes to `len` samples (inside the capacity) and reflection factors; the delay lines are emptied.
    fn set(&mut self, len: f32, rfl: f32, rfr: f32) {
        self.len = (len.max(1.0) as usize).min(self.buf.len() / 2);
        self.buf.fill(0.0);
        self.at = 0;
        self.rfl = rfl;
        self.rfr = rfr;
        self.out_l = 0.0;
        self.out_r = 0.0;
    }

    /// The upstream's `Waveguide::add`: what reaches each end is read and partly reflected, and the values given enter at the other end.
    #[inline(always)]
    fn add(&mut self, value_left: f32, value_right: f32) {
        let i = self.at * 2;
        let up = unsafe { *self.buf.get_unchecked(i) };
        let lo = unsafe { *self.buf.get_unchecked(i + 1) };
        self.out_l = lo * (1.0 - self.rfl);
        self.out_r = up * (1.0 - self.rfr);
        unsafe {
            *self.buf.get_unchecked_mut(i) = value_left + lo * self.rfl;
            *self.buf.get_unchecked_mut(i + 1) = value_right + up * self.rfr;
        }
        self.at += 1;
        if self.at >= self.len {
            self.at = 0;
        }
    }
}

struct Cylinder {
    cyl: Wg,
    intake: Wg,
    exhaust: Wg,
    extractor: Wg,
    /// Where the cylinder's cycle stands when the crank is at 0: `1 - firing time`.
    phase: f32,
    bank: usize,
    last_base: f32,
    /// 1 while this cycle's ignition happens, 0 for a misfire (drawn when the cycle begins).
    fires: f32,
    strength: f32,
    /// How much this cycle burned (0 a miss, 1 a full burn at full load): the ignition's push, and the piston's push into the exhaust at the end of the cycle.
    burn: f32,
    /// How much weaker than the strongest this cylinder strikes the block, at every load: the first-order pattern on an eight (second on the others) that leaves the cycle's own lines to a dead cylinder.
    body_imbalance: f32,
    /// How much weaker again at full load (scaled by the load): the first and half orders of the crank, which keep the low end of a revving engine.
    body_low: f32,
    /// How far short of the strongest this cylinder's firing falls at idle (a fixed imbalance), and how far this cycle's falls short (combustion varies cycle to cycle); the pair never takes a firing below nothing.
    imbalance: f32,
    cycle_dip: f32,
}

struct Consts {
    intake_open: f32,
    intake_closed: f32,
    exhaust_open: f32,
    exhaust_closed: f32,
    ignition: f32,
    ignition_floor: f32,
    intake_floor: f32,
    cycle_variation: f32,
    /// Over this rpm the block's strikes weaken (1 / (1 + (rpm / roll)^4)): the low end of a screaming engine is less than a labouring one's. 0 turns it off.
    body_roll_inv_4: f32,
    crank_jitter: f32,
    cylinders: usize,
    banks: usize,
    sum_scale: f32,
}

impl Cylinder {
    /// The upstream's `Cylinder::update`, with the ignition scaled by `ignition` (load, strength and misfire) and the valve shapes read from a table.
    #[inline(always)]
    fn update(&mut self, sin: &[f32], c: &Consts, noise: f32, pipe_left: f32, x: f32) {
        let mut iv = 0.0;
        let mut ev = 0.0;
        let two = x * 2.0;
        if x < 0.25 {
            iv = table(sin, two);
        } else if x > 0.75 {
            ev = -table(sin, two - 1.0);
        }
        let piston = table(sin, (two - two.floor()) + 0.25);
        let fuel = if x < 0.5 * c.ignition { table(sin, x / c.ignition) } else { 0.0 };
        let intake_rf = c.intake_open * iv + c.intake_closed * (1.0 - iv);
        let exhaust_rf = c.exhaust_open * ev + c.exhaust_closed * (1.0 - ev);
        self.intake.rfr = intake_rf;
        self.cyl.rfl = intake_rf;
        self.exhaust.rfl = exhaust_rf;
        self.cyl.rfr = exhaust_rf;
        let pump = MOTORED_PUMP + (1.0 - MOTORED_PUMP) * self.burn.min(1.0);
        let amplitude = piston * PISTON_GAIN * pump + fuel * IGNITION_GAIN * self.burn;
        let extractor_left = self.extractor.out_l;
        let cylinder_left = self.cyl.out_l;
        let cylinder_right = self.cyl.out_r;
        let intake_right = self.intake.out_r;
        self.extractor.add(self.exhaust.out_r, pipe_left);
        self.exhaust.add(cylinder_right, extractor_left);
        self.cyl.add(amplitude + intake_right * (1.0 - self.intake.rfr), extractor_left * (1.0 - self.exhaust.rfl));
        self.intake.add(noise * iv, cylinder_left * (1.0 - self.intake.rfr));
    }
}

/// `sin(2 pi u)` for u in 0..1.25 by linear interpolation.
#[inline(always)]
fn table(sin: &[f32], u: f32) -> f32 {
    let p = u * SIN_N as f32;
    let i = p as usize;
    let f = p - i as f32;
    unsafe { *sin.get_unchecked(i) * (1.0 - f) + *sin.get_unchecked(i + 1) * f }
}

/// The engine block as a resonance every firing strikes: it rings on between strikes, so a low rumble stays under a screaming engine.
struct Block {
    a1: f32,
    a2: f32,
    strike_gain: f32,
    offset_rate: f32,
    gain: f32,
    kick: f32,
    pending: f32,
    y1: f32,
    y2: f32,
    offset: f32,
}

impl Block {
    fn tuned(hz: f32, tau: f32, gain: f32, sample_rate: f32) -> Block {
        let radius = (-1.0 / (tau.max(1e-4) * sample_rate)).exp();
        let w = TAU * hz / sample_rate;
        // A unit strike rings as radius^n sin(w n), from zero: no click.
        Block { a1: 2.0 * radius * w.cos(), a2: radius * radius, strike_gain: radius * w.sin(), offset_rate: 1.0 - (-1.0 / (OFFSET_TAU_S * sample_rate)).exp(), gain, kick: 0.0, pending: 0.0, y1: 0.0, y2: 0.0, offset: 0.0 }
    }

    /// One sample: the strikes made since the last one (`pending`) start ringing a sample later.
    #[inline(always)]
    fn run(&mut self) -> f32 {
        let y = self.a1 * self.y1 - self.a2 * self.y2 + self.strike_gain * self.kick;
        self.kick = self.pending;
        self.pending = 0.0;
        self.y2 = self.y1;
        self.y1 = y;
        self.offset += self.offset_rate * (y - self.offset);
        y - self.offset
    }
}

/// A second-order high-pass (Butterworth), run twice a channel (fourth order): what an engine radiates under about 20 Hz is inaudible, and it only costs a speaker its headroom.
struct Highpass {
    b0: f32,
    b1: f32,
    a1: f32,
    a2: f32,
    x1: f32,
    x2: f32,
    y1: f32,
    y2: f32,
}

impl Highpass {
    fn new(hz: f32, sample_rate: f32) -> Highpass {
        let w = TAU * hz.max(1.0) / sample_rate;
        let alpha = w.sin() / (2.0 * core::f32::consts::FRAC_1_SQRT_2);
        let a0 = 1.0 + alpha;
        let c = w.cos();
        Highpass { b0: (1.0 + c) / 2.0 / a0, b1: -(1.0 + c) / a0, a1: -2.0 * c / a0, a2: (1.0 - alpha) / a0, x1: 0.0, x2: 0.0, y1: 0.0, y2: 0.0 }
    }

    #[inline(always)]
    fn run(&mut self, x: f32) -> f32 {
        let y = self.b0 * (x + self.x2) + self.b1 * self.x1 - self.a1 * self.y1 - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

struct Lowpass {
    alpha: f32,
    last: f32,
}

impl Lowpass {
    fn new(hz: f32, sample_rate: f32) -> Lowpass {
        let w = TAU * hz / sample_rate;
        Lowpass { alpha: w / (w + 1.0), last: 0.0 }
    }

    #[inline(always)]
    fn run(&mut self, value: f32) -> f32 {
        self.last += self.alpha * (value - self.last);
        self.last
    }
}

#[repr(C)]
pub struct Engine {
    shared: [f32; SHARED_LEN],
    sample_rate: f32,
    seed: u32,
    rng: u32,
    rev: f32,
    sin: Vec<f32>,
    cyls: Vec<Cylinder>,
    pipes: [Wg; 2],
    /// A muffler of parallel waveguides a bank (`MAX_MUFFLER` slots a bank), and each bank's outputs toward its pipe and toward its outlet, as of the last sample.
    mufflers: Vec<Wg>,
    muffler_count: usize,
    muffler_out: [[f32; 2]; 2],
    outlets: [Wg; 2],
    c: Consts,
    intake_lp: Lowpass,
    crank_lp: Lowpass,
    block_lp: Lowpass,
    hiss_lp: Lowpass,
    /// Each bank's outlet low-pass: a tailpipe's top end is what a muffled engine loses first.
    outlet_lp: [Lowpass; 2],
    /// The second bank's outlet is heard this many samples after the first's (the two tailpipes are never the same length), kept in a ring.
    delay: Vec<f32>,
    delay_at: usize,
    delay_len: usize,
    body: Block,
    /// One high-pass a channel: intake, block, outlet.
    highpass: [[Highpass; 2]; 3],
    /// The parts as they sound now (they follow `shared`'s targets): strengths, misfire chance, muffler, exhaust leak, intake leak.
    live: [f32; PARTS_LEN],
}

impl Engine {
    #[inline(always)]
    fn highpass_run(&mut self, channel: usize, x: f32) -> f32 {
        let [first, second] = &mut self.highpass[channel];
        second.run(first.run(x))
    }

    #[inline(always)]
    fn random(&mut self) -> f32 {
        let mut s = self.rng;
        s ^= s << 13;
        s ^= s >> 17;
        s ^= s << 5;
        self.rng = s;
        (s >> 8) as f32 * (1.0 / 16777216.0)
    }
}

/// Builds a voice at `sample_rate` with every buffer it will ever use; `seed` makes its noise repeatable.
#[no_mangle]
pub extern "C" fn engine_create(sample_rate: f32, seed: u32) -> *mut Engine {
    let mut sin = vec![0.0f32; SIN_LEN];
    for (i, s) in sin.iter_mut().enumerate() {
        *s = (TAU * i as f32 / SIN_N as f32).sin();
    }
    let mut cyls = Vec::with_capacity(MAX_CYL);
    for _ in 0..MAX_CYL {
        cyls.push(Cylinder { cyl: Wg::new(CYL_CAP), intake: Wg::new(CAP), exhaust: Wg::new(CAP), extractor: Wg::new(CAP), phase: 0.0, bank: 0, last_base: 0.0, fires: 1.0, strength: 1.0, burn: 1.0, body_imbalance: 0.0, body_low: 0.0, imbalance: 0.0, cycle_dip: 0.0 });
    }
    let mut mufflers = Vec::with_capacity(MAX_MUFFLER);
    for _ in 0..2 * MAX_MUFFLER {
        mufflers.push(Wg::new(MUFFLER_CAP));
    }
    let engine = Engine {
        shared: [0.0; SHARED_LEN],
        sample_rate,
        seed: seed | 1,
        rng: seed | 1,
        rev: 0.0,
        sin,
        cyls,
        pipes: [Wg::new(CAP), Wg::new(CAP)],
        mufflers,
        muffler_count: 1,
        muffler_out: [[0.0; 2]; 2],
        outlets: [Wg::new(MUFFLER_CAP), Wg::new(MUFFLER_CAP)],
        c: Consts { intake_open: 0.0, intake_closed: 0.0, exhaust_open: 0.0, exhaust_closed: 0.0, ignition: 0.016, ignition_floor: 1.0, intake_floor: 1.0, cycle_variation: 0.0, body_roll_inv_4: 0.0, crank_jitter: 0.0, cylinders: 1, banks: 1, sum_scale: 1.0 },
        intake_lp: Lowpass::new(11000.0, sample_rate),
        crank_lp: Lowpass::new(CRANK_HZ, sample_rate),
        block_lp: Lowpass::new(125.0, sample_rate),
        hiss_lp: Lowpass::new(HISS_HZ, sample_rate),
        outlet_lp: [Lowpass::new(20000.0, sample_rate), Lowpass::new(20000.0, sample_rate)],
        delay: vec![0.0; DELAY_CAP],
        delay_at: 0,
        delay_len: 0,
        body: Block::tuned(40.0, 0.03, 0.0, sample_rate),
        highpass: [[Highpass::new(20.0, sample_rate), Highpass::new(20.0, sample_rate)], [Highpass::new(20.0, sample_rate), Highpass::new(20.0, sample_rate)], [Highpass::new(20.0, sample_rate), Highpass::new(20.0, sample_rate)]],
        live: [0.0; PARTS_LEN],
    };
    let mut engine = Box::new(engine);
    // A healthy engine until told otherwise.
    for k in 0..MAX_CYL {
        engine.shared[PARTS + k] = 1.0;
    }
    engine.shared[PARTS + P_MUFFLER] = 1.0;
    engine.live = [0.0; PARTS_LEN];
    engine.live[..MAX_CYL].fill(1.0);
    engine.live[P_MUFFLER] = 1.0;
    Box::into_raw(engine)
}

/// Frees a voice.
#[no_mangle]
pub unsafe extern "C" fn engine_free(engine: *mut Engine) {
    drop(Box::from_raw(engine));
}

/// How many f32s the shared block (the voice's first field) holds; JS checks it against its own copy of the layout.
#[no_mangle]
pub extern "C" fn engine_shared_len() -> u32 {
    SHARED_LEN as u32
}

/// Reads the tuning from the shared block's `cfg` and rebuilds the model in place: every length, factor, firing time and bank. Allocates nothing; the delay lines are emptied (a voice is tuned under a fade).
#[no_mangle]
pub unsafe extern "C" fn engine_tune(engine: *mut Engine) {
    let e = &mut *engine;
    let cfg = &e.shared[CFG..CFG + CFG_LEN];
    let cylinders = (cfg[C_CYLINDERS] as usize).clamp(1, MAX_CYL);
    let banks = (cfg[C_BANKS] as usize).clamp(1, 2);
    let (intake_open, intake_closed) = (cfg[C_INTAKE_OPEN], cfg[C_INTAKE_CLOSED]);
    let (exhaust_open, exhaust_closed) = (cfg[C_EXHAUST_OPEN], cfg[C_EXHAUST_CLOSED]);
    let (intake, exhaust, extractor) = (cfg[C_INTAKE], cfg[C_EXHAUST], cfg[C_EXTRACTOR]);
    let mut fire = [0.0f32; MAX_CYL];
    let mut bank = [0usize; MAX_CYL];
    for k in 0..MAX_CYL {
        fire[k] = cfg[C_FIRE + k];
        bank[k] = (cfg[C_BANK + k] as usize).min(banks - 1);
    }
    let muffler_count = (cfg[C_MUFFLER_COUNT] as usize).clamp(1, MAX_MUFFLER);
    let mut muffler_lengths = [0.0f32; MAX_MUFFLER];
    muffler_lengths.copy_from_slice(&cfg[C_MUFFLER_LENGTHS..C_MUFFLER_LENGTHS + MAX_MUFFLER]);
    let (pipe, pipe_2, pipe_reflection) = (cfg[C_PIPE], cfg[C_PIPE_2], cfg[C_PIPE_REFLECTION]);
    let (action, outlet, outlet_reflection) = (cfg[C_ACTION], cfg[C_OUTLET], cfg[C_OUTLET_REFLECTION]);
    let (ignition, ignition_floor, intake_floor, jitter, block_hz) = (cfg[C_IGNITION], cfg[C_IGNITION_FLOOR], cfg[C_INTAKE_FLOOR], cfg[C_CRANK_JITTER], cfg[C_BLOCK_HZ]);
    let (lope, cycle_variation) = (cfg[C_LOPE], cfg[C_CYCLE_VARIATION]);
    let cfg_intake_noise_hz = cfg[C_INTAKE_NOISE_HZ].max(1.0);
    let highpass_hz = cfg[C_HIGHPASS_HZ];
    let body_lope = cfg[C_BODY_LOPE];
    let body_low = cfg[C_BODY_LOW];
    // The low pattern's first term (once a cycle: crank order 0.5) takes this share, its second (twice a cycle: order 1) the rest; each sits at 20-100 Hz at every speed.
    let first_order = cfg[C_BODY_LOW_MIX].clamp(0.0, 1.0);
    let bank_delay = (cfg[C_BANK_DELAY].max(0.0) as usize).min(DELAY_CAP - 1);
    // The imbalances follow one harmonic of the cylinder index: the third on an eight (so the block and the pipes carry lines at three and five times the cycle, the burble, and none at the cycle rate or its second harmonic, which would be a dead cylinder's), the second on the others.
    // The block's strikes follow the first harmonic on an eight: lines at one and seven times the cycle (a half order under the firing line, where the body rings) and none at three, which a dead cylinder's missing strike must stand out of.
    let body_order = if cylinders == 8 { 1.0 } else { 2.0 };
    let pattern_order = if cylinders == 8 { 3.0 } else { 2.0 };
    let outlet_lp_hz = cfg[C_OUTLET_LP_HZ];
    let body = Block::tuned(cfg[C_BODY_HZ].max(1.0), cfg[C_BODY_TAU], cfg[C_BODY_GAIN], e.sample_rate);

    e.c = Consts { intake_open, intake_closed, exhaust_open, exhaust_closed, ignition: ignition.max(1e-4), ignition_floor, intake_floor, cycle_variation, body_roll_inv_4: if cfg[C_BODY_ROLL] > 0.0 { 1.0 / (cfg[C_BODY_ROLL] * cfg[C_BODY_ROLL] * cfg[C_BODY_ROLL] * cfg[C_BODY_ROLL]) } else { 0.0 }, crank_jitter: jitter, cylinders, banks, sum_scale: if cylinders <= 4 { 1.0 } else { 4.0 / cylinders as f32 } };
    for k in 0..MAX_CYL {
        let c = &mut e.cyls[k];
        c.cyl.set(10.0, CYLINDER_REFLECTION, CYLINDER_REFLECTION);
        c.intake.set(intake, PIPE_END_REFLECTION, intake_open);
        c.exhaust.set(exhaust, exhaust_closed, PIPE_END_REFLECTION);
        c.extractor.set(extractor, PIPE_END_REFLECTION, PIPE_END_REFLECTION);
        let t = fire[k];
        c.phase = 1.0 - t;
        c.phase -= c.phase.floor();
        c.bank = bank[k];
        c.last_base = 0.0;
        c.fires = 1.0;
        c.strength = 1.0;
        let angle = TAU * k as f32 / cylinders as f32;
        c.imbalance = lope * 0.5 * (1.0 + (pattern_order * angle + 0.3).cos());
        c.cycle_dip = 0.0;
        c.body_imbalance = body_lope * 0.5 * (1.0 + (body_order * angle + 1.1).cos());
        c.body_low = body_low * 0.5 * (1.0 + first_order * (angle + 0.7).cos() + (1.0 - first_order) * (2.0 * angle + 1.9).cos());
        c.burn = 1.0;
    }
    e.pipes[0].set(pipe, pipe_reflection, pipe_reflection);
    e.pipes[1].set(if banks > 1 { pipe_2 } else { pipe }, pipe_reflection, pipe_reflection);
    e.muffler_count = muffler_count;
    e.muffler_out = [[0.0; 2]; 2];
    for m in 0..2 * MAX_MUFFLER {
        e.mufflers[m].set(muffler_lengths[m % MAX_MUFFLER], 0.0, action);
    }
    for o in 0..2 {
        e.outlets[o].set(outlet, outlet_reflection, outlet_reflection);
    }
    e.delay.fill(0.0);
    e.delay_at = 0;
    e.delay_len = bank_delay;
    e.rng = e.seed;
    e.rev = 0.0;
    e.intake_lp = Lowpass::new(cfg_intake_noise_hz, e.sample_rate);
    e.crank_lp = Lowpass::new(CRANK_HZ, e.sample_rate);
    e.block_lp = Lowpass::new(block_hz.max(1.0), e.sample_rate);
    e.body = body;
    for lp in e.outlet_lp.iter_mut() {
        *lp = Lowpass::new(if outlet_lp_hz > 0.0 { outlet_lp_hz } else { 20000.0 }, e.sample_rate);
    }
    for stage in e.highpass.iter_mut() {
        *stage = [Highpass::new(highpass_hz, e.sample_rate), Highpass::new(highpass_hz, e.sample_rate)];
    }
}

/// Renders `n` (at most 128) samples from the shared block's `rpm` and `load` arrays into its `intake`, `block` and `outlet` arrays.
#[no_mangle]
pub unsafe extern "C" fn engine_render(engine: *mut Engine, n: u32) {
    let e = &mut *engine;
    let n = (n as usize).min(BLOCK);
    for p in 0..PARTS_LEN {
        let target = e.shared[PARTS + p];
        e.live[p] += (target - e.live[p]) * PARTS_SMOOTH;
    }
    let misfire = e.live[P_MISFIRE].clamp(0.0, 1.0);
    let muffler = e.live[P_MUFFLER].clamp(0.0, 1.0);
    let exhaust_leak = e.live[P_EXHAUST_LEAK].clamp(0.0, 1.0);
    let intake_leak = e.live[P_INTAKE_LEAK].clamp(0.0, 1.0);
    let rattle = RATTLE_GAIN * e.live[P_BLOCK_RATTLE].clamp(0.0, 1.0);
    let direct = (1.0 - muffler) * BYPASS_GAIN + exhaust_leak * LEAK_GAIN;
    let noise_leak = 1.0 + LEAK_NOISE * intake_leak;
    let cylinders = e.c.cylinders;
    let banks = e.c.banks;
    let scale = e.c.sum_scale;
    let per_sample = 1.0 / (120.0 * e.sample_rate);
    let mut strength = [0.0f32; MAX_CYL];
    for k in 0..cylinders {
        strength[k] = e.live[k].clamp(0.0, 1.0);
    }
    // The load's gain on the ignitions and the intake noise is a steady step in dB from the floor at no load to 1 at full load, worked out once a block (the load moves slowly against it).
    let block_load = e.shared[IO_LOAD + n - 1].clamp(0.0, 1.0);
    let fire_drive = e.c.ignition_floor.powf(1.0 - block_load);
    let noise_drive = e.c.intake_floor.powf(1.0 - block_load);
    for i in 0..n {
        let rpm = e.shared[IO_RPM + i];
        let load = e.shared[IO_LOAD + i].clamp(0.0, 1.0);
        let white = e.random() * 2.0 - 1.0;
        let mut noise = e.intake_lp.run(white);
        if rpm < 25.0 {
            noise = 0.0;
        }
        let jitter_draw = 0.25 * e.random();
        let crank = (e.crank_lp.run(jitter_draw) - CRANK_MEAN) * e.c.crank_jitter;
        let uneven = 1.0 - load;
        let noise_in = noise * noise_drive * noise_leak;
        let mut sound = 0.0;
        let mut intake_sound = 0.0;
        let mut bank_in = [0.0f32; 2];
        let mut strikes = 0.0;
        let pipe_left = [e.pipes[0].out_l, e.pipes[1].out_l];
        let rev = e.rev;
        for k in 0..cylinders {
            // The cycle is counted on the steady crank position: the jittered one wanders across the wrap and would count a cycle several times.
            let mut base = rev + e.cyls[k].phase;
            base -= base.floor();
            let new_cycle = base < e.cyls[k].last_base;
            e.cyls[k].last_base = base;
            let mut x = base + k as f32 * crank;
            x -= x.floor();
            if new_cycle {
                let draw = e.random();
                let dip = e.random() * e.c.cycle_variation;
                e.cyls[k].fires = if draw >= misfire { 1.0 } else { 0.0 };
                e.cyls[k].cycle_dip = dip;
            }
            let balance = (1.0 - uneven * (e.cyls[k].imbalance + e.cyls[k].cycle_dip)).max(0.0);
            let c = &mut e.cyls[k];
            if new_cycle {
                c.burn = fire_drive * strength[k] * c.fires * balance;
                strikes += strength[k] * c.fires * balance * (1.0 - c.body_imbalance - load * c.body_low).max(0.0);
            }
            c.update(&e.sin, &e.c, noise_in, pipe_left[c.bank], x);
            sound += c.cyl.out_l;
            intake_sound += c.intake.out_l;
            bank_in[c.bank] += c.extractor.out_r;
        }
        let rpm_2 = rpm * rpm;
        let roll = 1.0 / (1.0 + rpm_2 * rpm_2 * e.c.body_roll_inv_4);
        e.body.pending += roll * e.body.gain * scale * (IDLE_KICK + (1.0 - IDLE_KICK) * load) * strikes;
        e.rev += rpm * per_sample;
        if e.rev > 1.0 {
            e.rev -= 1.0;
        }
        let mut hiss = 0.0;
        if intake_leak > 0.0 {
            hiss = (white - e.hiss_lp.run(white)) * intake_leak * HISS_GAIN * (0.3 + 0.7 * load);
        }
        e.shared[IO_INTAKE + i] = e.highpass_run(0, intake_sound * scale + hiss);
        let mut tail = 0.0;
        for b in 0..banks {
            e.pipes[b].add(bank_in[b] * scale, e.muffler_out[b][0] * muffler);
            let pipe_out = e.pipes[b].out_r;
            e.outlets[b].add(e.muffler_out[b][1] * muffler + pipe_out * direct, 0.0);
            let heard = e.outlet_lp[b].run(e.outlets[b].out_r);
            if b == 0 {
                tail += heard;
            } else {
                let at = e.delay_at;
                e.delay[at] = heard;
                tail += e.delay[(at + DELAY_CAP - e.delay_len) & (DELAY_CAP - 1)];
                e.delay_at = (at + 1) & (DELAY_CAP - 1);
            }
        }
        e.shared[IO_OUTLET + i] = e.highpass_run(2, tail);
        e.shared[IO_BLOCK + i] = {
            let cylinders_sound = sound * e.c.sum_scale;
            let filtered = e.block_lp.run(cylinders_sound);
            let block_sound = filtered + rattle * (cylinders_sound - filtered) + e.body.run();
            e.highpass_run(1, block_sound)
        };
        // Each bank's muffler: its pipe's output shared among the parallel elements, each also given what comes back from its outlet.
        let share = 1.0 / e.muffler_count as f32;
        for b in 0..banks {
            let (input, back) = (e.pipes[b].out_r * share, e.outlets[b].out_l * share);
            let (mut left, mut right) = (0.0, 0.0);
            for m in 0..e.muffler_count {
                let element = &mut e.mufflers[b * MAX_MUFFLER + m];
                left += element.out_l;
                right += element.out_r;
                element.add(input, back);
            }
            e.muffler_out[b] = [left, right];
        }
    }
}

