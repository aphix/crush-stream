/**
 * Full-viewport loading cover (a scene or a renderer that loads in play gets a copy of it), server-rendered in the first HTML with its CSS inlined so it paints before the
 * app stylesheet or any JS arrives (no flash of unstyled markup). Only transform/opacity animate.
 * `BootCover` runs its bar and its line and fades it out once the game's picture stands and runs evenly (or on a boot error,
 * or when the start has stalled). The CSS `boot-timeout` animation is the backstop for a JS bundle that never loads: it hides
 * the cover after 45 s.
 */
import { FIRST_LINE } from "@/lib/boot-lines";
import { BOOT_FILL, BOOT_LINE, BOOT_LOADER_ID as ID, LATE_MS } from "@/lib/boot-loader";

const TITLE = "Crush Stream";

const css = `
html{background:#09090b}
#${ID}{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;overflow:hidden;
background:radial-gradient(ellipse at 50% 55%,#1c1210 0,#09090b 65%);color:#fafafa;
transition:opacity .45s ease-out;animation:boot-timeout .4s linear 45s forwards}
#${ID}.boot-live{animation:none}
#${ID}.boot-late{pointer-events:none;animation:boot-late .25s linear ${LATE_MS}ms both}
#${ID}.boot-done{opacity:0;pointer-events:none}
#${ID} .bl-lines{position:absolute;inset:0 -200px;opacity:.6;will-change:transform;
background:repeating-linear-gradient(90deg,transparent 0 120px,rgba(255,120,60,.18) 120px 123px,transparent 123px 170px,rgba(255,255,255,.1) 170px 171px,transparent 171px 200px);
animation:bl-sweep .6s linear infinite}
#${ID} .bl-title{position:relative;margin:0;font:italic 700 clamp(44px,12vw,132px)/1 "Barlow Condensed","Arial Narrow",Impact,system-ui,sans-serif;
letter-spacing:.02em;text-transform:uppercase;will-change:transform;animation:bl-crumple 1.8s cubic-bezier(.5,0,.2,1) infinite}
#${ID} .bl-title::before,#${ID} .bl-title::after{content:attr(data-t);position:absolute;inset:0;will-change:transform}
#${ID} .bl-title::before{color:#ff5a2a;clip-path:inset(0 0 58% 0);mix-blend-mode:screen;animation:bl-tear-a .9s steps(2,end) infinite}
#${ID} .bl-title::after{color:#2ad0ff;clip-path:inset(54% 0 0 0);mix-blend-mode:screen;animation:bl-tear-b 1.1s steps(2,end) infinite}
#${ID} .bl-foot{position:absolute;left:0;right:0;top:calc(50% + clamp(34px,8vw,90px));display:flex;flex-direction:column;align-items:center;gap:clamp(12px,1.4vw,24px)}
#${ID} .bl-bar{width:46vw;height:10px;border-radius:5px;overflow:hidden;background:#223}
#${ID} .${BOOT_FILL}{height:100%;border-radius:5px;background:#6cf;transform:translateX(-100%);will-change:transform}
#${ID} .${BOOT_LINE}{margin:0;max-width:92vw;text-align:center;color:#b4b4bd;font:500 clamp(16px,1.3vw,28px)/1.3 "Barlow",system-ui,sans-serif}
@keyframes bl-sweep{to{transform:translateX(-200px)}}
@keyframes bl-crumple{0%,55%,100%{transform:scale(1,1) skewX(-6deg)}
70%{transform:scale(.9,1.04) skewX(-14deg)}
78%{transform:scale(1.04,.94) skewX(4deg)}
88%{transform:scale(.98,1.01) skewX(-8deg)}}
@keyframes bl-tear-a{0%{transform:translateX(0)}50%{transform:translateX(-.06em)}100%{transform:translateX(.04em)}}
@keyframes bl-tear-b{0%{transform:translateX(0)}50%{transform:translateX(.07em)}100%{transform:translateX(-.03em)}}
@keyframes boot-late{from{opacity:0}to{opacity:1}}
@keyframes boot-timeout{to{opacity:0;visibility:hidden}}
@media (prefers-reduced-motion:reduce){
#${ID} .bl-lines,#${ID} .bl-title,#${ID} .bl-title::before,#${ID} .bl-title::after{animation:none}
#${ID} .bl-title{transform:skewX(-6deg)}
#${ID} .bl-title::before,#${ID} .bl-title::after{display:none}}
`;

export function BootLoaderStyle() {
  return <style dangerouslySetInnerHTML={{ __html: css }} />;
}

export function BootLoader() {
  return (
    <div id={ID} role="status" aria-label="Loading">
      <div className="bl-lines" />
      <div className="bl-title" data-t={TITLE}>
        {TITLE}
      </div>
      <div className="bl-foot" aria-hidden>
        <div className="bl-bar">
          <div className={BOOT_FILL} />
        </div>
        <p className={BOOT_LINE}>{FIRST_LINE}</p>
      </div>
    </div>
  );
}
