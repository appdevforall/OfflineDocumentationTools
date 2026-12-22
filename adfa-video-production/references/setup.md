# Setup (Windows, macOS, Linux)

Ask which system the person uses, then give only that system's steps, one at a time.

## 1. Work folder
Create a folder, for example `adfa-video` in the home folder. Copy everything inside this skill's `kit/` folder into it. All commands below run in a terminal opened in that folder.

## 2. Tools

| | Windows | macOS | Linux |
|---|---|---|---|
| Node.js 20 or newer (LTS) | Installer from nodejs.org | Installer from nodejs.org, or `brew install node` | nodejs.org or the distribution's package, if it is 20 or newer |
| scrcpy and adb | Download the Windows zip from github.com/Genymobile/scrcpy/releases and unzip it into the work folder, in a folder named `scrcpy`. It includes adb | `brew install scrcpy`, then `brew install --cask android-platform-tools` (Homebrew: brew.sh) | adb: `sudo apt install adb` or your package manager. scrcpy: github.com/Genymobile/scrcpy/blob/master/doc/linux.md, since distribution packages are often too old |

On Windows, `adb.exe` and `scrcpy.exe` must be directly inside `scrcpy`, not one folder deeper. Use the current scrcpy release: an old one may not work with a new Android version.

Then install the renderer. This downloads a fixed ffmpeg build for the system, so nobody has to install ffmpeg:

    npm ci
    node studio.js doctor

`doctor` lists anything still missing and how to fix it.

## 3. Phone
1. Settings > About phone: tap **Build number** seven times. Some brands put it elsewhere (Samsung: About phone > Software information).
2. Developer options (usually Settings > System): turn on **USB debugging**.
3. Connect the USB cable, and accept **Allow USB debugging** on the phone. Tick "Always allow".
4. Run `adb devices`. On Windows, if adb is not found, run `scrcpy\adb devices`. The phone must be listed as `device`.

If it is not:
- `unauthorized`: unlock the phone and accept the prompt.
- Not listed: try another cable (some only charge) and set the phone's USB mode to file transfer.
- Not listed on Windows: install the phone maker's USB driver (Pixel: Google USB Driver).
- `no permissions` on Linux: install the udev rules (Debian/Ubuntu: `sudo apt install android-sdk-platform-tools-common`), then reconnect the phone.

## 4. Start the bridge (not for Claude Code)
Skip this step if you are Claude Code running on this computer: you can operate the phone directly (`bridge.md`). A chat in the Claude desktop app needs the bridge.

- Windows: double-click `start_bridge.bat`.
- macOS: run `sh start_bridge.sh`. Double-clicking `start_bridge.command` also works, unless macOS blocks it as a downloaded file.
- Linux: run `sh start_bridge.sh`.

It prints the adb and scrcpy versions and the number of phones. Leave it running while Claude works. Ctrl+C stops it.

## 5. Give Claude the folder
Claude must be able to read and write the work folder: in the Claude desktop app, add the folder to the chat; in Claude Code, start it in the folder. Rendering can run in Claude's own environment (run `npm ci` there first) or in the person's terminal. Never share one `node_modules` between two systems: it holds programs for one of them only.

## 6. Prove it works
1. Send this command file with id `t001`, directly or through the bridge (`bridge.md`): `{"actions":[{"do":"ping"},{"do":"info"},{"do":"screenshot"}]}`. Within a few seconds the result must say `"ok": true`; look at the screenshot.
2. Record 10 seconds with one tap, run `node studio.js inspect` on it, and check that it shows the tap. On a system nobody has used before, also check that the recording plays to its end: that proves scrcpy was stopped cleanly.

## 7. ElevenLabs (for narration)
Everything up to a draft render works without this.

1. In the Claude desktop app, open **Plugins**, add ElevenLabs and sign in with an ElevenLabs login. There are two ElevenLabs connectors and only one works: once added, the right one is listed as **ElevenLabs, Custom connector, api.elevenlabs.io**.
2. In the work folder, copy `voice.local.example.json` to `voice.local.json`, and fill in the voice's `name`. The `id` is optional: fill it in only if two voices have the same name; otherwise leave that line as it is. Ask the team for the name: it is private, so it is not in the public repository. Never commit or publish this file, and never put a password or API key in it.
3. Run `node studio.js doctor`. It shows the voice's name.
4. Ask Claude to find ElevenLabs and generate one short test line with that voice.

## Two phones
Create `bridge/devices.json` with the serials from `adb devices`: `{"phone1": "<serial>", "phone2": "<serial>"}`. Names have 1 to 20 letters, digits, `_` or `-`.
