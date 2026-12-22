# Videos in other languages

Use this when someone asks for a version of a video in another language, or a new video in one.

1. **Agree on the scope.** Ask which language and country, and whether the phone in the recording should be in that language too. If the app has that language, record again with it, so that the words on screen match the narration. Otherwise reuse the recordings.
2. **Make a separate folder** for the language, such as `my-video-id/`, with its own `video.json` and `audio/`. Audio files have the same names in every language, so a shared folder would mix them up. Point `file` at the existing recordings.
3. **Translate** the title, subtitle, step labels, titles and captions, and add `localization` (below). Then:
   - Keep the names of screens and buttons exactly as they appear in the recording. If they are in English, say the English name and explain it once.
   - Keep product names in English.
   - Translate the meaning, not word by word, and keep one action per sentence. Many languages need more words, so expect a longer video.
   - Translate or remove any `voice` spelling: it was written for English pronunciation.
   - Check every `after`: its words must be in the new caption. A number of seconds must be set again from the new audio.
4. **Choose the voice.** Ask which voice earlier videos in that language used, and use it again. Otherwise search ElevenLabs yourself, so that nobody has to open its website:
   - Choose a voice meant for native speakers of that language and, where it matters, that country. Do not use the English narration voice, or a voice that only speaks the language with a foreign accent.
   - Prefer a clear, calm voice that suits a tutorial, close to the English one in style.
   - Propose one voice, or up to three, with a one-sentence sample, and say why. Get the person's approval before generating the rest: it costs credits.
   - Check that the model in `style.json` supports the language. If it does not, stop and ask.
   - If no voice has native pronunciation, say so. Do not settle for one without asking.
5. **Have it checked.** A native speaker must read the script before the narration is generated, and watch the finished video before it is published. Say so when you deliver it. If there is nobody to do that yet, deliver it as not yet checked.

## `localization` in the project file

    "localization": {
      "language": "Indonesian",
      "voice": "<voice name in ElevenLabs>",
      "words": { "thanks": "Terima kasih telah menonton!", "learnMore": "Pelajari lebih lanjut di", "spedUp": "Dipercepat" }
    }

- `words` replaces the English text the renderer draws itself: the two lines on the closing card and the tag on sped-up footage. All three are required.
- `voice` replaces the voice in `voice.local.json` for this video. Leave it out until one is approved; `script` then says that the voice is not set. Add `voiceId` only if two voices have the same name.

For a two-phone video, translate `phoneLabels` too.

Chinese, Japanese, Korean, Hindi and Arabic captions cannot be drawn until a font is added to the kit. Say so at the start, not after translating.
