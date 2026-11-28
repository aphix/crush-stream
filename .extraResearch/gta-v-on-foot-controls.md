# GTA V's on-foot controls, as the target for this game's walking controls

Owner (2026-11-27): "when walking scrollwheel should switch through weapons; ensure all those controls are reasonable and understood by a new player on a
controller (basically just copy GTA's controls)".

## Verified

From the official GTA V Xbox game help (`dlassets-ssl.xboxlive.com/.../GameManual/9b5f34b4-.../en-US/index.html`), the on-foot actions, in the manual's own
words: "Aim Weapon/Lock On", "Hold for Weapon Wheel/Tap to Arm or Disarm Most Recent Weapon", "Fire Weapon/Melee", "Enter/Exit Cover", "Move",
"Rotate Camera/Aim", "Stealth Mode", "Look Behind/Zoom Aim", "Enter/Exit Vehicle", "Reload/Melee/Hang Up Phone", "Hold to Jog/Tap Repeatedly to Sprint/Tap
to Answer Phone/Kick Attack", "Jump/Climb/Vault/Dodge", "Use Phone", "Hold for Character Wheel/Tap to Quick Switch", "Detonate Sticky Bomb", "Talk to
Nearby Ped/Hail Taxi/Interact", "Cycle Camera Modes/Hold for Player Interaction Menu", "Pause". The page draws the button for each as a picture, so the
button positions below come from the controller diagram as the xbox.com manual lays it out (also in the web search of the same page):

| Action | Xbox | W3C standard index |
|---|---|---|
| Move / look | left stick / right stick | axes 0-1 / 2-3 |
| Aim / fire | LT / RT | 6 / 7 |
| Weapon wheel (hold) / last weapon (tap) | LB | 4 |
| Cover | RB | 5 |
| Jog (hold) / sprint (tap repeatedly) | A | 0 |
| Jump, climb, vault, dodge | X | 2 |
| Reload, melee | B | 1 |
| Enter/exit vehicle | Y | 3 |
| Stealth / look behind | LS click / RS click | 10 / 11 |
| Phone / character wheel / sticky bomb / interact | D-pad up / down / left / right | 12 / 13 / 14 / 15 |
| Cycle camera / pause | View / Menu | 8 / 9 |

PC defaults (widely published; not checked against a Rockstar PC manual): WASD, mouse look, Left Shift sprint, Space jump, Left Ctrl crouch, RMB aim, LMB
fire, R reload, mouse wheel switches weapon, hold Tab for the weapon wheel, F enter/exit vehicle, Q cover, C look behind, V camera.

Browser pads (`perplexity/2026-11-27-steam-controller-browser-gamepad.md`, consistent with the W3C Gamepad spec): an Xbox pad, and a Steam Controller or
Steam Deck under Steam Input's virtual Xbox pad, report `mapping: "standard"` with the indices above. Without Steam Input `mapping` may be `""` and the
indices are not portable; back paddles and trackpads have no standard index.

## Rejected

`perplexity/2026-11-27-gta-v-on-foot-controls.md` gave sprint on LS click, jump on A, reload on X/Square and weapon switching on LB/RB. Its Rockstar sources
are the GTA IV and San Andreas manuals, not GTA V, and its layout contradicts the GTA V manual above: not used.
