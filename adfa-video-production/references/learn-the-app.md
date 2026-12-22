# Learn the app before operating it

1. **Get the code.** `appdevforall/CodeOnTheGo`, `appdevforall/KnowledgeToGo`, or `appdevforall/addons` for add-ons. Note the branch and commit. Where code and documents disagree, the code wins.
2. **Package name.** Code on the Go is `org.appdevforall.codeonthego`; `com.itsaky.androidide` is the old name. Knowledge to Go is `org.appdevforall.k2go`. For any other app, read `applicationId` in its Gradle file.
3. **Version.** Confirm it on the phone before recording. Code on the Go videos use 26.51 or newer.
4. **Words on screen.** Labels are in `res/values/strings.xml`. Use them in captions exactly as shown.
5. **Behavior.** For any claim about what the app does, find it in the code or see it on the phone. Otherwise leave it out.
6. **Walk the path** on the phone with `launch_app`, `uidump` and `screenshot`, without recording.

Keep a notes file per video with the app version, the package name, and two lists: **Verified on screen** and **Not verified**. Only verified items go into the narration. Tell the person about any bug you saw; they decide whether to wait for a fix.
