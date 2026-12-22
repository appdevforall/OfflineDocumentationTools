# Video production skill

The master copy of `adfa-video-production`, the Claude skill for making App Dev for All tutorial videos on Windows, macOS and Linux. Start with [SKILL.md](SKILL.md).

To build the file to install in Claude, run this at the top of the repository:

    git archive --format=zip --prefix=adfa-video-production/ -o adfa-video-production.skill HEAD:adfa-video-production

Do not zip a folder you work in: it can hold recordings and the private `voice.local.json`.

The house style is `kit/style.json`. Change it here, for everyone, and never for one video. The tests run on all three systems whenever this folder changes; they do not use a phone.

This repository is public: keep names, account details and the identity of the narration voice out of it.
