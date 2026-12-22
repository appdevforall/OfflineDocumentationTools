---
name: adfa-video-production
description: Produces App Dev for All tutorial videos (Code on the Go, Knowledge to Go, add-ons) from start to finish on Windows, macOS or Linux - sets up the computer and phone, records an Android phone, writes narration, and renders a finished MP4 with subtitles in the house style. Use whenever someone wants to make, record, narrate, translate, render, fix or set up a tutorial, demo or how-to video of an App Dev for All app, or asks about the video style, the phone bridge, or video settings, even if they do not name this skill.
---

# App Dev for All video production

Every video must look and sound like the others, whoever makes it and on whatever computer. The kit guarantees that: `kit/studio.js` renders every video from `kit/style.json`. Do not assemble a video with your own ffmpeg commands or drawing code, and do not change `style.json` for one video. The frame rate and the closing-card website can be set per video in the project file; use that only when the person asks for it. If the style needs to change, it changes in the master copy, for everyone.

## Steps

1. **Set up** (once per computer). Read `references/setup.md`. Skip it if `node studio.js doctor` in the person's work folder reports the computer is ready and a `ping` works.
2. **Agree on the video.** Ask for the goal, the audience and a target length. Read `references/style.md`. Get approval of the length before writing a script.
3. **Learn the app.** Read `references/learn-the-app.md`. Narrate only what was seen on the phone.
4. **Write the script**, one short sentence per action, and get it approved.
5. **Record.** Read `references/bridge.md`. One short take per step.
6. **Write the project file and render a draft.** Read `references/project-file.md`. `render --draft` works before any narration exists, so the person can review the pictures before anyone spends voice credits.
7. **Narrate.** Read `references/narration.md`. For any language other than English, read `references/localization.md` before translating or choosing a voice.
8. **Render, then check.** Fix every `FAIL`. Resolve each warning or tell the person why it stays. Look at the `-taps.png` sheet: in every picture the cursor must sit on the control being tapped.
9. **Deliver** the MP4, the SRT with the same name, and any warnings that remain. If the video is going to YouTube, also render with `--youtube` and deliver that copy for the upload. A person watches the whole video before it is published; say so.

## Rules that always apply

- Work one step at a time with people who are setting up. Explain a command before asking them to run it. If a step fails twice, stop and show the exact error.
- The app and its code win over any document or older video. Do not guess labels, package names or coordinates.
- Use a test phone. Taps and typing can do almost anything on an unlocked phone. Never type a real password.
- Ask before installing, uninstalling or changing settings on a phone.
- Do not publish or upload a video unless the person asks for that.
- Operate the phone only through `phone_bridge.js`, even where you could run adb yourself, and do not add actions to it without the person's approval. If the bridge is in use, restart it after adding one.
