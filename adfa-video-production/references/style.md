# House style

The renderer applies the first table by itself. The rest is up to you.

## Applied by the renderer (from `kit/style.json`)

| | |
|---|---|
| Video | 1920x1080, 7 frames a second (`fps` in the project file changes it for one video), H.264, MP4, compressed for small files (CRF 28, a full frame every 10 s) |
| Sound | AAC mono, 24 kHz, 32 kbit/s, -16.5 LUFS, true peak -1.5 dB, no music |
| Music | Only in the `--youtube` copy, in stereo. The voice is exactly in the center; the music's own center is turned down 6 dB. The music is 20 dB under the voice, is already down when a line starts, stays down in gaps under 2 s, and rises 9 dB in longer ones |
| Colors and font | Navy #233490, green #00be00, white background, Open Sans |
| Step frame | Green label, navy title and caption on the left; phone on the right with its status bar cropped; small logo at the bottom left |
| Two phones | Side by side and labelled; green cursor on the first, blue on the second |
| Cursor | Rests on the last tap, glides to the next, settles before the tap, and shows a ring |
| Pace | A tap lands just after its control is named; 0.7 s between sentences; 3 s after each segment; each screen stays 2 s or more |
| Cards | Title: logo, product, CoGo™ or K2Go™, subtitle, video title. Closing: "Thanks for watching!", subtitle, website (`website` in the project file changes it for one video) |

## Words
- Name the app every time ("the Knowledge to Go app"), never just "the app". Say "Knowledge to Go" or "K2Go", and "Code on the Go" or "CoGo".
- Use generic words for other companies' products ("the browser"), unless the name is a label shown on screen.
- Titles are in title case. Use the serial comma.
- In captions, `**bold**` marks what the viewer taps and `__underline__` marks what the viewer only reads on screen. Mark only labels that were verified on screen.

## Pace
Narration and typing that feel normal to the author are usually too fast for a viewer who is following along.
- One action per sentence, and short sentences. Split a sentence that names two controls to tap.
- After showing code or important text, leave the picture still for a few seconds.
- In a video with dense content, remind viewers that they can pause it.
- At most 9 steps. Split anything longer into separate videos that mention each other.

## File size
Viewers have little storage and bandwidth, so the renderer favors small files, and prints the size of each. The best way to save more is a shorter video. After rendering, look at small text and code in a full-size frame: if it is not sharp, tell the person.

## Privacy
Cover Wi-Fi names, accounts, contacts and personal file names with `covers`. They are solid blocks; never use a blur.

## Long waits
Speed up downloads with `"speed"`, up to 6. The "Sped up" tag is added automatically.
