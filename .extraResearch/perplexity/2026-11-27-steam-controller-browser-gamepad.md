> Question: How do a Steam Controller and a Steam Deck appear to a web browser's Gamepad API (navigator.getGamepads, the W3C 'standard' mapping) in Chrome and Firefox on Windows and Linux, compared with an Xbox controller: which buttons and axes map to which indices, which extra buttons (back paddles, trackpads) are exposed or not, and how Steam Input changes that? Cite the W3C Gamepad spec, Valve's documentation or browser source.

A browser does **not** see “a Steam Controller” or “Steam Deck” as a special W3C device. It sees whatever HID/XInput-style device and input translation layer reaches the browser. If the device is presented as an Xbox-compatible gamepad, the usual `mapping` is `"standard"` and the indices are the same as Xbox. If it is exposed natively or through a nonstandard translation, `mapping` may be empty and the button/axis order is implementation-dependent.

## W3C standard layout

The W3C standard mapping defines four stick axes and up to 17 buttons[1]:

| Index | Standard meaning | Xbox equivalent |
|---|---|---|
| `buttons[0]` | Bottom/right-cluster face button | A |
| `buttons[1]` | Right-cluster right button | B |
| `buttons[2]` | Right-cluster left button | X |
| `buttons[3]` | Top/right-cluster button | Y |
| `buttons[4]` | Left bumper | LB |
| `buttons[5]` | Right bumper | RB |
| `buttons[6]` | Left trigger | LT |
| `buttons[7]` | Right trigger | RT |
| `buttons[8]` | Left center button | View/Back |
| `buttons[9]` | Right center button | Menu/Start |
| `buttons[10]` | Left-stick press | LS click |
| `buttons[11]` | Right-stick press | RS click |
| `buttons[12]` | D-pad up | D-pad up |
| `buttons[13]` | D-pad down | D-pad down |
| `buttons[14]` | D-pad left | D-pad left |
| `buttons[15]` | D-pad right | D-pad right |
| `buttons[16]` | Center button | Xbox/Home |

The axes are:

| Index | Meaning |
|---|---|
| `axes[0]` | Left stick X |
| `axes[1]` | Left stick Y |
| `axes[2]` | Right stick X |
| `axes[3]` | Right stick Y |

Negative X means left and negative Y means up. The specification describes these by physical location rather than by Xbox button names, so the Xbox labels above are the conventional interpretation of that layout[1][7].

## Xbox controller

A normal Xbox controller on Windows or Linux is the baseline: Chrome and Firefox generally expose the familiar 17-button/4-axis standard layout when the operating system supplies an XInput-compatible representation. The browser-facing result is therefore approximately:

```js
{
  mapping: "standard",
  buttons: 17,
  axes: 4
}
```

The exact `id`, whether the Home button is exposed, trigger ranges, and connection behavior can vary by browser and driver. The W3C specification standardizes the logical layout, not a universal operating-system driver stack.

## Steam Controller

### Steam Input enabled

With Steam Input active, Steam commonly presents the Steam Controller to games as a virtual Xbox-style controller. In that mode, Chrome or Firefox normally sees the **virtual output**, not the physical Steam Controller. Consequently:

- ABXY generally become `buttons[0]`–`buttons[3]`.
- Bumpers and triggers generally become `buttons[4]`–`buttons[7]`.
- Stick clicks generally become `buttons[10]` and `buttons[11]`.
- The D-pad generally becomes `buttons[12]`–`buttons[15]`.
- The left and right trackpads are usually mapped by the active Steam Input configuration to stick, mouse, buttons, d-pad, radial menu, or other actions—not exposed as additional standardized Gamepad API trackpads.
- Back paddles are likewise normally assigned to an existing virtual button or action; they do not acquire standard W3C indices.

Valve’s Steam Input API is explicitly action- and mode-based, supporting modes such as joystick movement, mouse input, d-pad, four buttons, triggers, touch menus, and radial menus[9]. Valve’s developer documentation also treats a trackpad in ABXY mode as a source of digital button actions rather than as a browser-visible standardized trackpad device[10].

Thus, a paddle may appear to JavaScript as, for example, `buttons[8]` or `buttons[9]` if Steam maps it there, but JavaScript cannot generally tell that the physical input was a paddle. A trackpad may drive `axes[0]`/`axes[1]`, act as a button, or disappear from the Gamepad API if configured as mouse input.

### Steam Input disabled or bypassed

Without Steam’s virtual Xbox translation, the Steam Controller can be exposed through a native HID path. In that case:

- `mapping` may be `""` rather than `"standard"`.
- Button and axis counts/order are not guaranteed by the W3C specification.
- Trackpads and paddles may appear as extra HID controls, ordinary buttons, axes, or not appear through `navigator.getGamepads()` at all.
- Chrome and Firefox can differ because their platform backends and HID/XInput handling differ.

There is no W3C-defined “Steam Controller mapping” comparable to the standard Xbox-style mapping. Code must inspect `gamepad.mapping`, `gamepad.buttons.length`, `gamepad.axes.length`, and—if necessary—`gamepad.id`, rather than assume fixed indices for a native Steam Controller.

## Steam Deck

The Deck has two distinct cases.

### SteamOS/Linux

In games launched through Steam, Steam Input commonly creates a virtual controller profile. A browser running as a Steam game or otherwise receiving Steam Input’s virtual device will usually see a standard Xbox-like pad:

- ABXY: `buttons[0]`–`[3]`
- LB/RB: `buttons[4]`, `[5]`
- LT/RT: `buttons[6]`, `[7]`
- View/Menu: `[8]`, `[9]`
- Stick clicks: `[10]`, `[11]`
- D-pad: `[12]`–`[15]`
- Steam/Home or another center control: potentially `[16]`
- Sticks: `axes[0]`–`[3]`

The Deck’s rear grip buttons and trackpads are not extra W3C-standard controls. Steam Input can bind them to those virtual buttons, stick axes, mouse actions, menus, or other outputs. A browser receives only the resulting virtual output.

Outside Steam Input, Linux’s native HID/gamepad path can expose a different device shape. The Deck may then provide extra buttons or axes, but their indices are not portable or guaranteed to be `"standard"`; Chrome and Firefox may enumerate or filter them differently.

### Windows

A Steam Deck running Windows follows the same principle, but the result depends heavily on whether Steam Input is active and whether the browser receives an XInput virtual controller or a native HID device:

- **Steam Input/XInput presentation:** it looks much like an Xbox controller and uses the standard mapping.
- **Native HID presentation:** `mapping` may be empty, with implementation-specific controls.
- **Paddles and trackpads:** no fixed W3C indices; they are either translated into existing outputs or exposed, if at all, as nonstandard controls.

## What Chrome versus Firefox changes

The W3C mapping itself is the same. The important distinction is whether the browser decides that the underlying device qualifies for `"standard"` mapping. Chrome and Firefox use platform-specific gamepad backends and may differ in:

- device filtering and enumeration;
- whether a native HID device is recognized as standard;
- whether the Home/Steam button is exposed;
- treatment of trigger axes versus trigger buttons;
- ordering and exposure of nonstandard controls;
- Linux versus Windows driver behavior.

Therefore, the reliable cross-browser rule is:

```js
for (const pad of navigator.getGamepads()) {
  if (!pad) continue;

  console.log({
    id: pad.id,
    mapping: pad.mapping,
    buttons: pad.buttons.length,
    axes: pad.axes.length
  });
}
```

If `mapping === "standard"`, use the W3C indices above. If it is empty, do not infer Steam Controller or Deck semantics from the index alone. The W3C specification defines the standard physical layout and four axes, but it does not define Steam Input’s virtual-device policy or standard indices for paddles and trackpads[1][2].

**Bottom line:** Steam Input can make both a Steam Controller and Steam Deck look like an Xbox controller, in which case the standard 0–16/0–3 mapping applies. Without that translation, the browser sees a browser/OS-specific HID representation; back paddles and trackpads have no guaranteed W3C Gamepad API indices and are commonly converted into ordinary virtual buttons, stick axes, mouse input, or Steam Input actions.

[1] Gamepad (https://www.w3.org/TR/gamepad/)
[2] Gamepad - GitHub Pages (https://w3c.github.io/gamepad/)
[3] Gamepad - W3C (https://www.w3.org/TR/2021/WD-gamepad-20210317/)
[4] Gamepad - W3C (https://www.w3.org/TR/2020/WD-gamepad-20200121/)
[5] Gamepad (https://www.w3.org/TR/2019/WD-gamepad-20190903/)
[6] WebXR Gamepads Module - Level 1 (https://www.w3.org/TR/2021/WD-webxr-gamepads-module-1-20211228/)
[7] The standard W3C Gamepad API mapping for an Xbox controller (https://adamjones.me/blog/gamepad-mapping/)
[8] Button Mapping Test - Controller Mapping & Layout Check (https://controllertest.io/gamepad-mapping-test/)
[9] ISteamInput Interface (Steamworks Documentation) (https://partner.steamgames.com/doc/api/isteaminput)
[10] Getting Started for Developers (Steamworks Documentation) (https://partner.steamgames.com/doc/features/steam_controller/getting_started_for_devs)
