# FocusReels

FocusReels turns a YouTube video or playlist into a course with lessons, modules, and a daily study plan. Keep it easy to start, see progress, and finish, especially for learners with ADHD.

## Project entry points

- Use the **FocusReels** project in T3 Code. Start new work from `main`. See [PR #18](https://github.com/musel25/focusreels/pull/18) for the course-first release.
- Use [README.md](README.md) for setup, provider options, and checks. Select **Try a sample course** to exercise the study flow without an AI account.
- The hosted app is [focusreels.musel.dev](https://focusreels.musel.dev/). Use the [deployment guide](docs/deployment.md) when the current task authorizes a release.

Before changing learner flows, read the [product decisions](docs/context.md). Use the [development guide](README.md#development) and [checks](README.md#checks) for implementation. Keep the course analysis constraints below in view for imports.

## Where to work

- Library, plan, and study screens live in [apps/web/src/courses](apps/web/src/courses). Start with [CourseWorkspace.tsx](apps/web/src/courses/CourseWorkspace.tsx) for course state and navigation.
- Pacing, progress, and seek rules live in [packages/core/src/course](packages/core/src/course). Import jobs and YouTube source handling live in [apps/web/server/courses](apps/web/server/courses).
- For changes to a study or import flow, check the matching [web tests](apps/web/tests) and the [course browser tests](apps/web/e2e/course.spec.ts). Use the five checks in the README before final review.

## Course analysis

- The [ChatGPT connection](apps/web/server/chatgpt) uses the learner's subscription on a local loopback backend. Hosted options use separate configuration. See the README for provider settings and the YouTube playlist key.
- [Optional timestamped frames](apps/web/src/courses/visual-frames.ts) come from a matching local video file. The browser samples stills and sends them with timestamps to the local ChatGPT analysis. The original file stays on the device.
- The first comparison used three MIT OpenCourseWare excerpts. Each method matched 2 of 11 reference boundaries within 30 seconds. Frames helped one clip, tied one, and hurt one. Keep this feature optional until a wider test shows a benefit. See [PR #18](https://github.com/musel25/focusreels/pull/18) for the comparison.
- The [local hover preview trial](README.md#youtube-hover-preview-trial) gets stills from a pasted YouTube link with yt-dlp. The first three clips tied at 2 of 11 matched boundaries. In nine additional clips, previews matched 6 of 35 and captions alone matched 5 of 35. Keep the trial opt-in. See [PR #21](https://github.com/musel25/focusreels/pull/21) for clip sources, timestamps, and scores.
