# FocusReels course design

Proposed for review, December 6, 2026.

## Goal

Turn a YouTube video or playlist into a course with a clear end. The learner can see what to do next, how much work remains today, and how close they are to finishing the course. Design for learners with ADHD, including learners who leave in the middle of a lesson or return after several missed days.

## Approach

- **Course structure built from chapters and captions.** FocusReels can reuse its video player, caption processing, topic splitter, and timestamp-based progress. The generator can use ChatGPT, a hosted API provider, or Ollama with the same course format. Use this approach.
- **Direct video analysis.** A model can use audio and visual cues where captions are missing or incomplete. Test this as an additional source for public videos. Gemini supports public YouTube URLs in preview. [Gemini video input](https://ai.google.dev/gemini-api/docs/video-understanding)

## Import

1. Paste a YouTube link and select **Build course**. A playlist link imports the playlist in its original order. A video link with a playlist reference defaults to the video and offers **Use full playlist**.
2. FocusReels builds and saves an outline automatically. Show which stage is active and how many videos are ready. Let the learner leave and return while a long import runs.
3. Show the result with named modules, lesson counts, and total video time. Show any unavailable videos and exclude their time from the estimate. Let the learner retry those videos without rebuilding the rest of the course. Keep the outline stable once study starts. Show any additions before the learner accepts a revised outline.
4. Ask for a pace. Show both the finish date and the estimated minutes per day. **Start first lesson** saves the plan and opens the lesson.

Configure a YouTube Data API key on the backend for public and unlisted playlist metadata. The YouTube caption download endpoint requires permission to edit the video's captions. For sources without accessible timestamped captions, use creator chapters. If chapters are also missing, use labeled time ranges when the duration is known. Label the result as a basic outline. Accept a timestamped caption file as an optional way to improve it. The first release uses this fallback. Direct video analysis is a separate experiment. [YouTube Data API setup](https://developers.google.com/youtube/data/getting-started) · [Playlist items](https://developers.google.com/youtube/data/reference/rest/v3/playlistItems/list) · [Caption downloads](https://developers.google.com/youtube/data/reference/rest/v3/captions/download)

## Split quality

- Split each video into lessons first. Use caption cues and chapter boundaries as anchors. Give the model context on both sides of a processing window so a demonstration can continue across the window. Prefer a complete explanation or procedure to a fixed lesson length. Keep examples with the concepts they explain.
- Group consecutive lessons into modules with a clear learning goal. A long playlist video can produce several modules. A module can include lessons from adjacent videos when they share a goal. Keep source order and give every lesson a source video and time range. Use one lesson set for exact repeated videos, and disclose those repeats in the outline.
- Keep clear sponsor breaks optional and keep uncertain material in the required outline. Retain the source ranges so learners can review any part of the video. Validate the model's proposed boundaries against source timestamps. Reject invalid ranges, unexplained gaps, and duplicate coverage. Use chapter or time-range coverage for sections that fail validation.
- Process a multi-hour video or playlist in smaller jobs that can resume. Save valid work per video. Keep it when the tab closes or the backend restarts. Retry a failed video or analysis window without discarding the rest of the result.

## Pace

| Choice | Result |
| --- | --- |
| **Finish by a date** | Show the video minutes per day needed to reach the selected date. Update the required pace as study progresses. |
| **Minutes per day** | Keep the daily pace and show the estimated finish date. Update the estimate as study progresses. |

Use local calendar days, including today. Estimate the remaining required video time at 1× speed. Show the named lessons in each day's plan. End at whole lessons where the pace allows. A lesson that extends past the day's budget can continue from the saved position the next day.

Keep today's target stable as the learner works. Count each required source range once for this course. When the learner misses a day, plan from the work that remains. With 90 min left and six days available, the plan starts at 15 min/day. After one missed day, show the choice to keep the date at about 18 min/day or keep 15 min/day and finish a day later. If the date passes, offer a new date and keep the next lesson ready.

## Course and lesson screens

- **Course overview.** Put today's study and one named action first, such as **Resume Join two tables**. Show the saved position or estimated time to finish that lesson. Show course progress as `2 of 5 modules complete` and `47 min left at 1×`. Put the outline beside the study panel on desktop and below it in a collapsible section on mobile.
- **Watch.** Show the course, module, lesson title, and one player. Give the learner access to captions, speed, and bookmarks. Save the source video and position during playback and when the learner pauses or leaves. Reopen at the saved position with the player paused.
- **Completion.** Pause at a lesson boundary. Show what the learner finished and offer the next lesson with its length. At a module boundary, name what the module covered and offer a short optional recall question grounded in its lessons. At the end of today's plan, lead with **Done for today**. On the final required lesson, show **Course complete** and offer **Review outline**.
- **Accessibility.** Keep the existing graphite and sage palette. Use text and checkmarks for status. Keep focus visible. Announce each completion once to assistive technology. Respect reduced motion and use a consistent order for keyboard and touch controls. [W3C cognitive accessibility guidance](https://www.w3.org/TR/coga-usable/)

Use source-time coverage to credit actual playback. Seeking to a lesson's end leaves skipped content incomplete. **Mark done** gives completion credit for material the learner already knows. **Undo** removes that manual credit and keeps actual playback credit. Share completion credit and bookmarks by source video across tutorials and courses. Keep each course's plan and resume position independent. If activity elsewhere covers a lesson in today's plan, mark that lesson complete without recording a second viewing. Track required lesson completion for each module and required module completion for the course.

## AI setup

- **Personal use.** Use the official **Sign in with ChatGPT** flow on the local computer for eligible ChatGPT plan usage. Send timestamped text for the split. Keep the account session on the local backend. Verify plan access and valid structured output with a real import before calling the personal AI setup ready. If access fails, keep the draft and offer the basic outline while the learner restores access. [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source) · [Preview limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- **Hosted use.** Configure an AI API provider or Ollama on the backend. The learner's normal import flow uses the configured provider. Keep the course format, validation, and progress independent of that provider.

## Acceptance checks

- Import a multi-hour video with chapters, a multi-hour video with captions and no chapters, and a playlist with at least one long video and one unavailable item. Also check a source with neither accessible captions nor chapters.
- Compare the proposed splits with the current topic splitter on the same material. Review each module boundary and sample lesson boundaries. Check that titles describe what the learner can do, demonstrations stay intact, and required material is covered in order.
- Resume an import after a failed provider response and a backend restart. Retry a playlist item without losing the other videos or changing their saved progress.
- Confirm that both pacing choices agree for 90 min over six days. Miss a day, change pace, and verify that prior completions and the saved position remain available.
- Close a lesson at 2:00. Reopen at 2:00 paused. Seek to the end, replay an earlier span, and verify that neither skipped nor replayed time adds new credit.
- Complete today's plan, a module, and the course. Verify the change in the next action and status at each boundary. Check keyboard access and a 320 px mobile viewport.
