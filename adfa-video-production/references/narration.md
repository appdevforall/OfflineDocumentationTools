# Narration and music

## Voice
Run `node studio.js script <video.json>`. It writes `<video>-narration.md`: one line per sentence, the audio file each must be saved as, and the voice, model and speed to use. Do not pick another voice for an English video: one voice is part of the consistent style. For other languages, choose one as `references/localization.md` says.

The voice comes from `voice.local.json` in the work folder. If that file is missing, `script` says so and marks the lines "VOICE NOT SET": do not generate audio until it is filled in. If it gives an ID, use exactly that ID. If it gives only a name, look the voice up in ElevenLabs and use it only when exactly one voice has that exact name. If none or several do, stop and ask the person which one; do not pick a similar name. Use that voice only for tutorial videos.

ElevenLabs is **not part of this skill**. Each person installs it separately and signs in with an ElevenLabs login; see `references/setup.md`. If ElevenLabs is not available, give the person the narration file to generate the lines, and carry on with a draft render.

- Generate one file per sentence, and only after the script is approved: each generation costs credits.
- Keep the speed at 1.0. Slowing the voice down makes it sound unnatural. Add pauses between sentences instead.
- Fix a mispronunciation with `"voice"` in the project file, which changes what is spoken but not the caption: `"caption": "Connect the USB cable.", "voice": "Connect the U S B cable."`

## Exact tap timing
`"after": "Create project"` on a tap means "just after these words". Without timings the renderer estimates the moment and warns. To make it exact, do one of these:
- Save ElevenLabs' character timings (the `alignment` object of its with-timestamps output) beside the audio, as `audio/02-1.json` for `audio/02-1.mp3`. This works only when the spoken text contains the same words as `after`.
- Listen, and set `"after"` to the seconds into the audio file, such as `2.4`.

## Music
Optional, and only in the `--youtube` copy. The normal small file never has music, even when the project file names a track, so the same project file makes both.

The renderer places the voice in the center, keeps the music to the sides, and lowers the music before each line. Do not lower the music or mix it with the narration yourself.

- Choose a real stereo track, without singing. The renderer warns if a track is mono or nearly so, or would disappear on a phone that plays one channel.
- Listen to the finished copy twice: on headphones, and on a phone speaker, where the sides give no help. Every word must be easy to follow on both.
- A track shorter than the video starts again from its beginning, which can be heard. Choose a longer one if you can.

Use a track that is free for commercial use, for example from Pixabay or the YouTube Audio Library, and record `source` and `downloaded` in the project file. The renderer requires both, so that the license can be shown if anyone questions it.
