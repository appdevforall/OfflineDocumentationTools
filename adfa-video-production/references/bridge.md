# Operating and recording a phone

The person's computer runs `phone_bridge.js`. Claude writes `bridge/commands/<id>.json`; the bridge runs it and writes `bridge/results/<id>.json`. Ids use letters, digits, `_` and `-`; use a new one each time.

    {"actions":[{"do":"tap","x":540,"y":1200},{"do":"wait","ms":800},{"do":"screenshot"}]}

- At most 60 actions per file. An unknown action rejects the whole file. The first failure stops the file and skips the rest.
- Wait about 2 seconds plus the actions' own time, then read the result. Each result has `at`, the time the action started.
- Screenshots and dumps are `<id>_<n>.png` or `.xml` in `bridge/results/`, where n is the action's position, counting from 1. A final `<id>_last.png` is added unless the file has `"auto_screenshot": false`.
- With two phones, put `"device": "<name>"` on each action or once on the whole file. File names then end with the device name.

| Action | Fields |
|---|---|
| `ping`, `info`, `devices` | |
| `tap` | `x`, `y` |
| `long_press` | `x`, `y`, `ms` |
| `swipe`, `drag` | `x1`, `y1`, `x2`, `y2`, `ms` |
| `text`, `type_slow` | `value`: letters, digits, space and `. , _ - : / @ + =`, at most 200. `type_slow` also takes `ms`, the gap between characters |
| `key` | `name`: HOME BACK ENTER DEL TAB APP_SWITCH WAKEUP |
| `launch_app` | `package`, optional `activity` |
| `wait` | `ms`, at most 30000 |
| `screenshot`, `uidump` | |
| `record_start` | `name` |
| `record_start_all` | `name`; starts every named phone, about 2.5 s apart |
| `record_stop` | stops the named phone, or every recording if no phone is named |
| `macro` | `name`; fixed taps for Code on the Go on a 1080x2400 screen. Avoid them: they break when the app's layout changes |

`launch_app` knows the start screens of `org.appdevforall.codeonthego` and `org.appdevforall.k2go`. Give `activity` for other debug builds, where a plain launch can open the LeakCanary screen instead of the app.

Typed text is replaced by its length in the log and in `bridge/commands/done`. It still appears in the recording.

## Finding coordinates
Coordinates are phone pixels. Take them from the `bounds` in a `uidump`. A screenshot shown in chat may be scaled down, so do not measure on it. Lists can re-sort: dump again right before tapping.

## Before recording
Tidy home screen, notifications cleared, Do Not Disturb on, long screen timeout, and the app in the state the script starts from. Walk the whole path once without recording and clear permission prompts and first-run messages. Use a presentable project name, never "My Application".

## Recording
- One step per take, about 5 to 20 seconds, as one command file: `record_start`, `wait` 1000, the actions with waits between them, `wait` 2500, `record_stop`. Name takes by step.
- Leave at least 1.5 seconds between taps, so that viewers can follow and the renderer has room. Scroll slowly and in short moves: videos run at 7 frames a second.
- Type with `type_slow` and `ms` of 150 or more for anything the viewer must read or copy. Then wait 3 seconds with the finished text on screen.
- Check that `bytes` in the `record_stop` result is above 0.
- Retakes are cheap. If something went wrong, record again and delete or note the bad file.

## Finding tap times
Run `node studio.js inspect recordings/<take>.mkv`. It lists when the screen starts to change and writes a contact sheet. Do not calculate tap times from the waits: scrcpy takes 2 seconds or more to start, so the footage is earlier than the waits suggest.

## Problems
- Nothing happens: the bridge is not running, or the file name has other characters.
- "scrcpy exited immediately": another scrcpy window is open for that phone; otherwise read `bridge/scrcpy_*.log`.
- "More than one phone connected": name the device.
