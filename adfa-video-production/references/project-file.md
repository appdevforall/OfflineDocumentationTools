# The project file

One folder per video, inside the work folder:

    my-video/
      video.json        the project file
      audio/            01-1.mp3, 02-1.mp3 ... (segment-sentence)
      output/           written by the renderer

Paths in `video.json` are relative to it.

    {
      "product": "cogo",
      "title": "Create Your First Project",
      "subtitle": "Build Android Apps on Your Phone",
      "music": { "file": "music.mp3", "source": "https://...", "downloaded": "2026-12-22" },
      "segments": [
        { "type": "title", "sentences": [ { "caption": "Let's create a project in the Code on the Go app." } ] },
        { "type": "step", "label": "Step 1 of 1", "title": "Choose a Template", "sentences": [
          { "caption": "On the home screen, tap **Create project**.",
            "footage": { "file": "../recordings/step1.mkv", "from": 0.5, "to": 5,
                         "taps": [ { "at": 2.0, "x": 540, "y": 465, "after": "Create project" } ] } },
          { "caption": "The __Choose a template__ screen opens." } ] },
        { "type": "closing", "sentences": [ { "caption": "Thanks for watching!" } ] }
      ]
    }

| Field | Meaning |
|---|---|
| `product` | `cogo` or `k2go`. Sets the name on the cards and the website |
| `website` | Optional. Replaces the product's website on the closing card, for this video |
| `fps` | Optional. Frames per second for this video: 7, 10, 15 or 30. Left out, it is 7, which keeps files small for viewers with little storage or bandwidth. The cursor and any scrolling or animation move in visible steps at 7; choose a higher rate only when the motion itself matters, and watch the whole video |
| `localization` | Optional, for a video that is not in English: the language, its voice, and the renderer's own words. See `references/localization.md` |
| `phones`, `phoneLabels` | `2` and `["Sender", "Receiver"]` for a two-phone video |
| `music` | Optional, and used only in the `--youtube` copy. All three fields are required if it is used |
| `caption` | The sentence shown and spoken, with `**tap**` and `__read__` marks |
| `voice` | Optional. What is spoken, if it is spelled differently |
| `audio` | Optional. An audio file to use instead of the standard name |
| `footage` | One clip, or a list with one clip per phone (`"phone": 2`). Without it, the last picture stays |
| `from`, `to` | Seconds in the recording |
| `speed` | Above 1 speeds up the clip and shows "Sped up" |
| `taps` | `at`: seconds in the recording. `x`, `y`: phone pixels. `after`: words in the caption, or seconds into the audio. For a swipe add `x2`, `y2`, `ms` |
| `covers` | Solid blocks over private details: `x`, `y`, `w`, `h` in phone pixels, optional `from` and `to` in recording seconds |

Set `at` to just before the change the tap causes, as listed by `inspect`. If it is late, viewers see the result before the tap.

    node studio.js render my-video/video.json --draft
    node studio.js render my-video/video.json
    node studio.js render my-video/video.json --youtube

The renderer holds the picture or delays the voice to line up taps. It never changes the speed of either.

It writes `video.mp4`, `video.srt`, `video-taps.png` and `video-report.json`. The report records the style version and computer used, the technical checks, and the warnings. Drafts are marked DRAFT on screen.

`--youtube` writes a separate copy, `video-youtube.mp4`, with its own `video-youtube.srt`: 30 frames a second whatever `fps` says, light compression, 48 kHz stereo sound, and the project's `music` if it has any. Use it only for uploading. YouTube recompresses every video, so uploading the small file would lower the quality without saving viewers any data. Everywhere else, use the normal file.

Only Latin, Greek, Cyrillic and Hebrew letters can be drawn. Chinese, Hindi and Arabic videos need a font added to the kit first.
