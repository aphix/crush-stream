import { type ReactNode, useEffect, useEffectEvent, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight, Eye, LockOpen, LogOut, Map as MapIcon, Maximize, Minimize, Mouse, Pause, SwitchCamera, Video, Wrench } from "lucide-react";
import type { HudProps } from "@/components/hud";
import { showsDriveReadouts } from "@/components/drive-readouts";
import { RESET_GLOW } from "@/components/reset-prompt";
import { Button } from "@/components/ui/button";
import { PadButton, TouchPedals, ZONE } from "@/components/touch-pedals";
import { thumbSideClass } from "@/components/thumb-side";
import { TetherTouch } from "@/components/touch-tether";
import { TouchSteer } from "@/components/touch-steer";
import { useCoarsePointer } from "@/components/use-coarse-pointer";
import { LastTenButton } from "@/components/last-ten";
import { useTouchScheme } from "@/components/use-touch-scheme";
import { bailArmed } from "@/game/hud/bail-prompt";
import { showsPrevNext } from "@/game/hud/watch-cycle";
import { resetGlow } from "@/game/hud/reset-prompt";
import { drawnScheme, pedalsFor, schemeLayout } from "@/game/hud/touch-scheme";
import { PAD_BUTTON } from "@/game/vehicle/gamepad";
import { cn } from "@/lib/utils";

/** The webkit prefixes Safari on iPad still ships (iPhone Safari has neither, so the button hides there). */
type FsDocument = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type FsRoot = HTMLElement & { webkitRequestFullscreen?: () => void };

function subscribeFullscreen(onChange: () => void): () => void {
  document.addEventListener("fullscreenchange", onChange);
  document.addEventListener("webkitfullscreenchange", onChange);
  return () => {
    document.removeEventListener("fullscreenchange", onChange);
    document.removeEventListener("webkitfullscreenchange", onChange);
  };
}

function inFullscreen(): boolean {
  const d: FsDocument = document;
  return (d.fullscreenElement ?? d.webkitFullscreenElement ?? null) !== null;
}

function fullscreenEnabled(): boolean {
  const d: FsDocument = document;
  return d.fullscreenEnabled === true || d.webkitFullscreenEnabled === true;
}

function warnFullscreen(err: unknown): void {
  console.warn("Fullscreen refused", err);
}

function toggleFullscreen(): void {
  const d: FsDocument = document;
  const root: FsRoot = document.documentElement;
  if (inFullscreen()) {
    if (typeof d.exitFullscreen === "function") d.exitFullscreen().catch(warnFullscreen);
    else d.webkitExitFullscreen?.();
  } else if (typeof root.requestFullscreen === "function") root.requestFullscreen().catch(warnFullscreen);
  else root.webkitRequestFullscreen?.();
}

/** The whole page fullscreen (standard API, webkit fallback); absent where the browser can't. */
export function FullscreenButton({ className }: { className?: string }) {
  const enabled = useSyncExternalStore(subscribeFullscreen, fullscreenEnabled, () => false);
  const on = useSyncExternalStore(subscribeFullscreen, inFullscreen, () => false);
  if (!enabled) return null;
  const label = on ? "Exit fullscreen" : "Fullscreen";
  return (
    <Button variant="ghost" className={className} aria-label={label} aria-pressed={on} title={label} onClick={toggleFullscreen}>
      {on ? <Minimize /> : <Maximize />}
    </Button>
  );
}

/** Opened from the home screen, where the page has the whole screen already. */
function isInstalled(): boolean {
  return matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches;
}

/** Whether the corner has a fullscreen button: where the browser can go fullscreen, and where it can't (on an iPad every one but Safari, on an iPhone all) but the home screen can. */
function hasFullscreenCorner(): boolean {
  return fullscreenEnabled() || !isInstalled();
}

/** Whether the corner's fullscreen button is drawn: the strip makes room for it only then. */
function useFullscreenCorner(): boolean {
  return useSyncExternalStore(subscribeFullscreen, hasFullscreenCorner, () => false);
}

/**
 * The phone's fullscreen toggle, the top-right corner of every screen (a menu, a bench page, a race): 48 px, icon and caption like the strip's
 * buttons, never behind a menu. A tap enters or leaves fullscreen; where the browser can't, it says how to get it from the home screen.
 */
export function PhoneFullscreenButton() {
  const shown = useFullscreenCorner();
  const on = useSyncExternalStore(subscribeFullscreen, inFullscreen, () => false);
  const [told, setTold] = useState(false);
  if (!shown) return null;
  const tap = (): void => {
    if (fullscreenEnabled()) toggleFullscreen();
    else setTold(!told);
  };
  const label = on ? "Exit fullscreen" : "Fullscreen";
  return (
    <div className="pointer-events-none absolute hud-top hud-right z-20">
      {/* Out of fullscreen, on a phone on its side, the button says its word (a pill): nobody has to guess what the corner icon is, and a browser that dropped fullscreen shows it again this plainly. */}
      <Button variant="ghost" className={cn(ZONE, STRIP_BUTTON, "pointer-events-auto gap-1.5 [&_svg]:size-6", !on && FULLSCREEN_PILL)} data-touch-control="fullscreen" data-keep-idle aria-label={label} aria-pressed={on} title={label} onClick={tap}>
        {on ? <Minimize /> : <Maximize />}
        {on ? null : <span className="hidden font-display text-sm font-semibold uppercase tracking-wider phone-landscape:inline">Fullscreen</span>}
      </Button>
      {told ? (
        <p role="status" className="absolute right-0 top-full mt-2 w-64 rounded-md bg-surface/95 p-3 text-sm text-fg">
          This browser has no full screen. Tap Share, then Add to Home Screen, and open the game from there. On an iPad, Safari has a full screen too.
        </p>
      ) : null}
    </div>
  );
}

/** Mouse look (pointer lock): the pointer hides and mouse movement looks round, no drag. A fine pointer only; Esc or this button ends it. */
export function MouseLookButton({ engine, on, className }: Pick<HudProps, "engine"> & { on: boolean; className?: string }) {
  const coarse = useCoarsePointer();
  if (coarse) return null;
  const label = on ? "Release the mouse" : "Mouse look";
  return (
    <Button variant={on ? "default" : "ghost"} className={cn(className, on && "bg-accent text-accent-fg hover:bg-accent hover:text-accent-fg")} aria-label={label} aria-pressed={on} title={`${label} (;)`} onClick={() => engine.current?.toggleMouseLook()}>
      <Mouse />
    </Button>
  );
}

/** The top strip's buttons: 48 square, the caption (text-xs) under the icon. */
const STRIP_BUTTON = "size-12 px-0";
/** The fullscreen button out of fullscreen on a phone on its side: a 48 px pill with its word, and the room the top strip leaves it (its 9.25 rem: the pill and a gap). */
const FULLSCREEN_PILL = "phone-landscape:w-auto phone-landscape:px-4";
const STRIP_ROOM_ROUND = "mr-14";
const STRIP_ROOM_PILL = "mr-14 phone-landscape:mr-[9.25rem]";

/** A button of the strip with no pad button behind it. */
function StripTap({ name, label, caption, onTap, children }: { name: string; label: string; caption?: string; onTap: () => void; children: ReactNode }) {
  return (
    <Button variant="ghost" aria-label={label} title={label} data-touch-control={name} data-keep-idle className={cn(ZONE, "pointer-events-auto touch-none select-none flex-col gap-0.5 [&_svg]:size-6", STRIP_BUTTON)} onClick={onTap}>
      {children}
      {caption === undefined ? null : <span className="font-display text-[10px] font-semibold uppercase leading-none tracking-wider">{caption}</span>}
    </Button>
  );
}

/**
 * The top-right strip: View, Rear and the way out (Pause in a race, Exit at the wheel, Free in a watched scene), Prev / Next while
 * nobody drives, and the reset control only while the car needs it; out of the car only View and a race's Pause; in the open world the eye sends the camera off to watch others and back, Prev and Next beside it meanwhile. Each is held through the pad (`engine.touch`), so the pad bindings
 * run them: the race's pause and respawn, look back. Capped at 62 % of the screen, so a portrait phone wraps it to a second row.
 */
function TopStrip({ state, engine }: Pick<HudProps, "state" | "engine">) {
  const fullscreen = useFullscreenCorner();
  const fullscreenOn = useSyncExternalStore(subscribeFullscreen, inFullscreen, () => false);
  const race = state.race;
  const driving = state.seat === "drive";
  const flying = state.cam === "free";
  const watching = (state.seat !== "global" || flying) && state.foot?.out !== true;
  // A scene with one car (a Mini game, the garage, the range) has nobody to cycle to and nowhere to step out to.
  const others = state.carCount > 1;
  return (
    <div className={cn("pointer-events-none absolute hud-top hud-right flex max-w-[calc(100%-15rem)] flex-wrap justify-end gap-2 phone-landscape:max-w-[62%]", fullscreen && (fullscreenOn ? STRIP_ROOM_ROUND : STRIP_ROOM_PILL))}>
      <LastTenButton state={state} engine={engine} />
      {/* The glow is the prompt: the button exists only while the car needs a reset, so the strip is three buttons the rest of the time. */}
      {driving && resetGlow(state) ? (
        <PadButton engine={engine} button={PAD_BUTTON.down} name="respawn" label={race ? "Respawn" : "Recover car"} caption={race ? "Respawn" : "Recover"} showCaption className={cn(STRIP_BUTTON, RESET_GLOW)}>
          <Wrench />
        </PadButton>
      ) : null}
      {!race && showsPrevNext(state) ? (
        <>
          <PadButton engine={engine} button={PAD_BUTTON.lb} name="prev" label="Previous car" caption="Prev" className={STRIP_BUTTON}>
            <ChevronLeft />
          </PadButton>
          <PadButton engine={engine} button={PAD_BUTTON.rb} name="next" label="Next car" caption="Next" className={STRIP_BUTTON}>
            <ChevronRight />
          </PadButton>
        </>
      ) : null}
      {state.watching ? (
        <>
          <StripTap name="watch-prev" label="Previous one" onTap={() => engine.current?.watchNext(-1)}>
            <ChevronLeft />
          </StripTap>
          <StripTap name="watch-next" label="Next one" onTap={() => engine.current?.watchNext(1)}>
            <ChevronRight />
          </StripTap>
        </>
      ) : null}
      {state.city === null ? null : (
        <StripTap name="map" label="Map of the city" caption="Map" onTap={() => engine.current?.showMap(true)}>
          <MapIcon />
        </StripTap>
      )}
      {state.gameMinute !== null && (driving || state.foot?.out === true) ? (
        <StripTap name="watch" label={state.watching ? "Back to you" : "Watch others in town"} caption={state.watching ? "Back" : "Watch"} onTap={() => engine.current?.toggleWatch()}>
          <Eye />
        </StripTap>
      ) : null}
      {/* View cycles the spectator cam (the whole field's: orbit and free fly); a spectated race car has it on the Spectating bar. */}
      {!race?.spectating ? (
        <PadButton engine={engine} button={PAD_BUTTON.east} name="view" label="Camera view" caption="View" className={STRIP_BUTTON}>
          <Video />
        </PadButton>
      ) : null}
      {watching ? (
        <PadButton engine={engine} button={PAD_BUTTON.r3} name="rear" label="Look back (hold)" caption="Rear" showCaption className={STRIP_BUTTON}>
          <SwitchCamera />
        </PadButton>
      ) : null}
      {race ? (
        <PadButton engine={engine} button={PAD_BUTTON.back} name="pause" label="Pause race" caption="Pause" className={STRIP_BUTTON}>
          <Pause />
        </PadButton>
      ) : watching && (others || !driving || flying) ? (
        <PadButton
          engine={engine}
          button={PAD_BUTTON.back}
          name={flying || !driving ? "free" : "exit"}
          label={flying ? "Leave free fly" : driving ? "Step out of the car" : "Free camera"}
          caption={flying ? "Back" : driving ? "Exit" : "Free"}
          showCaption
          className={STRIP_BUTTON}
        >
          {driving && !flying ? <LogOut /> : <LockOpen />}
        </PadButton>
      ) : null}
    </div>
  );
}

function DriveControls({ state, engine }: HudProps) {
  const touchScheme = useTouchScheme();
  const { mirror, tilt } = touchScheme;
  const scheme = drawnScheme(touchScheme.scheme, state.foot?.out === true);
  const layout = schemeLayout(scheme);
  const race = state.race;
  const driving = state.seat === "drive";
  // A spectated race car is never this player's to drive.
  const canDrive = driving || (state.seat === "follow" && !race?.spectating);
  const raceLive = race !== null && race.phase !== null && race.phase !== "finished";
  const minigameReady = state.minigame?.phase === "ready";
  const bail = state.minigame !== null && bailArmed(state.minigame);

  /**
   * ARMING (Easy, whose gas is automatic, and Tilt, whose wheel is the phone). In a live race the car pulls and turns whenever the player drives. Everywhere else
   * (sandbox, derby, range, Mini games) the seat can be "drive" without the player having decided to move: a Mini game starts its run when the pedal goes
   * down, and gas or tilt on a car that is only being followed would take the wheel. So there they wait for the first finger on the steering control,
   * Brake or the pedal strip, and drop again when the player stops driving, a Mini game is ready for its next run, or the race ends.
   */
  const armed = useRef(false);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const disarm = (): void => {
    if (!armed.current) return;
    armed.current = false;
    redraw();
  };
  useEffect(() => {
    if (!driving) disarm();
  }, [driving]);
  useEffect(() => {
    if (minigameReady) disarm();
  }, [minigameReady]);
  useEffect(() => {
    disarm();
  }, [raceLive]);
  /** A finger is on Brake: the "Auto gas" light goes out while it is. */
  const [braking, setBraking] = useState(false);
  const autoGasLive = (): boolean => (raceLive ? driving : armed.current);

  /** What the right thumb reads (gas and brake, 0..1), and the pad's pedals written from it on every change. */
  const fingers = useRef({ gas: 0, brake: 0 });
  const writePedals = (): void => {
    const touch = engine.current?.touch;
    if (!touch) return;
    const { gas, brake } = pedalsFor(scheme, fingers.current, canDrive && (!layout.autoGas || autoGasLive()));
    touch.gas = gas;
    touch.brake = brake;
  };
  // The pedals unmount with the seat or the scheme: a finger on one is gone with it.
  useEffect(() => {
    fingers.current = { gas: 0, brake: 0 };
  }, [scheme, canDrive]);
  // Auto-gas has no finger to write it: it starts with the seat (a fresh race driver, a re-armed car) and stops with it, never stuck on after.
  const applyPedals = useEffectEvent(writePedals);
  useEffect(() => {
    applyPedals();
    // The pad is the engine's, one object for its life: the cleanup lets go of it even after the ref has moved on.
    const touch = engine.current?.touch;
    return () => {
      if (touch) touch.gas = touch.brake = 0;
    };
  }, [engine, scheme, canDrive, driving, raceLive, minigameReady]);
  const arm = (): void => {
    if (!armed.current) {
      armed.current = true;
      redraw();
    }
    writePedals();
  };
  const gasOn = layout.autoGas && canDrive && !braking && autoGasLive();
  // The drive dial (race, derby) takes the bottom row's outer corner; the Disc's Boost and Handbrake stand beside it.
  const dial = race !== null ? showsDriveReadouts(race) : state.derbyView !== null;
  const disc = layout.right === "buttons";

  return (
    <>
      {canDrive ? (
        <div role="group" aria-label="Steering" className={cn("pointer-events-none absolute", disc ? "hud-bottom" : "thumb-bottom", thumbSideClass(mirror ? "right" : "left", disc))}>
          <TouchSteer steer={layout.steer} tilt={tilt} engine={engine} onArm={arm} steerLive={() => raceLive || armed.current} />
        </div>
      ) : null}
      {canDrive ? (
        <TouchPedals
          engine={engine}
          layout={layout}
          canDrive={canDrive}
          driving={driving || state.minigame !== null}
          mirror={mirror}
          bail={bail}
          dial={dial}
          gasOn={gasOn}
          foot={state.foot}
          tether={<TetherTouch state={state} engine={engine} />}
          onThumb={(gas, brake) => {
            fingers.current = { gas, brake };
            setBraking(brake > 0);
            writePedals();
          }}
          onArm={arm}
        />
      ) : null}
      <TopStrip state={state} engine={engine} />
    </>
  );
}

/**
 * The thumb controls of a touch screen, three clusters at fixed screen offsets (the safe areas are kept): steering lower left, pedals and
 * buttons lower right (the scheme and Mirror say which is which), View / Rear / Pause on the top right. They write the engine's pad
 * (`engine.touch`), so the pad bindings run them. Nothing here takes pointer events but the controls themselves.
 */
export function TouchControls(props: HudProps) {
  return props.state.race !== null && props.state.race.menu !== null ? null : <DriveControls {...props} />;
}
