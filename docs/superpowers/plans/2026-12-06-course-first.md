# FocusReels courses implementation plan

> For agentic workers, use the Superpowers subagent-driven development and test-driven development skills.

**Goal** Turn a YouTube link into a paced course with source-based progress.

**Architecture** Keep course state with the current app state. Use source video IDs for coverage and bookmarks. Keep import work on the Hono backend and save completed generation work on disk. Use the same outline contract for every AI provider.

**Stack** TypeScript, React, Hono, Node.js, Vitest, and Playwright.

**Spec** [Course design](../specs/2026-12-06-course-first-design.md)

## Global constraints

- Use a local calendar date and a stable day snapshot. Use video minutes at 1× for pacing.
- Preserve legacy completion, bookmarks, and earned XP. New course credit comes from playback or an explicit mark.
- Keep video order and full coverage of each available video. Optional spans stay visible.
- Keep the personal ChatGPT connection on loopback. Use configured API or Ollama inference for a future hosted setup.

## Review focus

- A seek and a replay earn no new source credit.
- A day target survives progress and refresh. The date updates across local midnight.
- A partial playlist and a restarted backend preserve completed import work.
- A malformed model result cannot leave part of the source outside the outline.
- Sign-in, paused imports, and player failures give the learner a recovery action.

## Task 1 — Course state and pace

Own `packages/core/src/course/`, the core barrel, and additive app-state storage.

- [ ] Write cases for a 90 min course at 15 min/day, date and minute forecasts after a missed day, an overlong lesson, shared legacy credit, manual undo, stale resume, and skipped playback.
- [ ] Run the new core tests and confirm failure.
- [ ] Add the outline, lesson, course record, pace, and import job interfaces. Implement pace, assignment snapshots, course coverage, source progress, and storage normalization. Preserve existing tutorial fields.
- [ ] Run the core tests and type check.

## Task 2 — Source imports and analysis

Own `apps/web/server/courses/` and course server tests.

- [ ] Write cases for large playlist pagination, duplicate videos, missing metadata, an invalid split, and recovery after an interrupted import.
- [ ] Run the new server tests and confirm failure.
- [ ] Add the job router and durable per-video and per-window checkpoints. Resolve authorized metadata and available captions. Validate model anchors, build complete lesson coverage, and expose retry, caption upload, and the ready part of a playlist. Accept a provider function that returns JSON text.
- [ ] Run the server tests and type check.

## Task 3 — Personal ChatGPT connection

Own `apps/web/server/chatgpt/` and its tests.

- [ ] Write cases for first registration, invalid callback state, token renewal, and an incomplete inference stream.
- [ ] Run the new provider tests and confirm failure.
- [ ] Implement the documented loopback sign-in, validated identity, renewable local credentials, and streamed inference. Return status and a sign-in URL without sending credentials to the app UI.
- [ ] Run the provider tests and type check.

## Task 4 — Course screens and connection

Own the course workspace, the player integration, the app shell, and the backend composition in `apps/web/server/index.ts`.

- [ ] Write a user-flow test for import, selecting a pace, starting a lesson, saving and restoring position, and manual completion.
- [ ] Run it and confirm failure.
- [ ] Add the course workspace and course player. Mount the course jobs and local provider routes. Reuse the app settings and source progress adapters where needed. Expose quiet completion, continue, and retry actions. Document local configuration.
- [ ] Verify the flow on desktop and at 320 px. Run lint, type checking, tests, build, and browser tests. Review the diff before updating the draft PR.

## Course experience refinement

- Make Library the course home. Make Plan show the selected course's schedule and next lesson. Put the classic reel workspace under a secondary control. Preserve its saved tutorials and shared source progress.
- Group courses by study status. Make import a clear Library action and show unfinished imports alongside courses. Support search, collections, renaming, and archiving with an undo path.
- Show a full-source timeline below the player. Label the time and lesson under the pointer or keyboard focus. Keep played spans and the playhead distinct. Open the matching lesson and preserve the current playback state. Credit continuous playback after the seek.
- Keep lesson, module, today, and course progress visible during study. Draw one completion mark for the largest new milestone. Keep every final state available with reduced motion. Keep focus on the user's control.
- Verify the empty, importing, in-progress, and finished states. Check desktop and 320 px, pointer and keyboard seeks, switching between playlist sources, course organization after reload, and preservation of legacy tutorials.
