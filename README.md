# NOWRA v2.1 AURA — CUNY Innovation Edition

AI Software Track | Accessible & Inclusive Education | SDG 4

NOWRA helps working students and beginner IT learners organize career learning around available time. It combines roadmaps, study planning, calendar, progress and AI coaching. It is an independent prototype, not an official CUNY service.

## Start (Mac / Windows)
Extract the entire ZIP. Install Python 3. On Mac type `bash ` in Terminal and drag `Start_NOWRA.command` into Terminal, then press Return. On Windows run `Start_NOWRA.bat`. Open http://127.0.0.1:8000. Keep the server running.

### AI setup
**On-device chats and backup.** Install Ollama, download the model with `ollama pull qwen2.5:3b`, and run Ollama in local-only mode. Enable local-only mode with `OLLAMA_NO_CLOUD=1` in the environment of the Ollama service, or set `disable_ollama_cloud` to `true` in Ollama's server configuration and restart Ollama. NOWRA uses the loopback endpoint and checks for a downloaded GGUF model. Set `NOWRA_MODEL` in `.env` to use another downloaded model that supports structured output. The catalog requires Python's SQLite module with FTS5.

**Gemini for cloud-approved chats.** Copy `.env.example` to `.env`, set `GEMINI_API_KEY` with a key from https://aistudio.google.com/, and restart NOWRA. The default model is `gemini-3.1-flash-lite`. Select **New chat** and choose cloud replies or on-device replies before starting. The choice applies to that chat. Cloud permission covers messages, including personal information the user types, recent conversation history, and the learning details displayed in the permission dialog. Those saved learning details remain a fixed snapshot for the conversation. Reopen saved conversations from **Chat history**. Earlier conversations without a permission decision are preserved as read-only history. Google may use free-tier request content to improve its products. Keep `.env` local. Use `NOWRA_PROVIDER` to configure the separate Academic tool.

## Demo
Open AI Coach and try “Compare network engineering and Linux administration, then draft a beginner career plan.” Approve Gemini or keep the question on this device. Pick a milestone or ask for a standalone study plan. Set your study days and availability, preview the schedule, and approve it to add the sessions to your regular calendar.

## Architecture
The Coach retrieves sections from the Markdown files in `knowledge_base/` using a local SQLite FTS5 index. The chat's permission selects Gemini or Ollama for all messages, including personal questions, study plans, and follow-ups. Message contents are not screened or redirected before generation. New cloud-approved chats can include recent conversation history, including on-device backup replies. Chats created under the older permission retain their previous boundary for historical messages: only the continuous tail of already-shared cloud turns is sent. Saved app data remains limited to the approved learning snapshot; other records are not automatically attached. If Gemini is unavailable, Ollama answers locally. Both providers' replies are checked for sensitive identifiers, valid source IDs, and valid structured drafts. Ordinary answers use one model request with instructions to check relevance, dates, and uncertainty before responding. Cited answers and actionable drafts receive a second model review. If the review finds an error, it supplies a corrected answer and preserves supported parts of multi-part questions while stating what is unknown. A corrected reply discards unchecked calendar and career drafts. If the review service fails, Coach offers a retry without saving an answer. The browser places suggested activities into free calendar slots and checks the calendar again at approval. Keep using the same localhost origin across sessions so browser data is available.

## Competition submission
Add team names and Google Sites link here before publishing. Create public GitHub repository and add `aiinnovationhub2026` as collaborator. Share design doc and slides with organizers. Obtain sign-offs. Friday initial deadline 7 PM (target 5 PM pending confirmation); Saturday final deadline 4:30 PM. Public video strictly under five minutes. Confirm pre-existing project eligibility. Do not publish private records, keys, or local databases.

## Testing
The optional frontend test tools use Node.js: run `npm ci`, then `npm test`. These are development dependencies; starting NOWRA still requires only the existing Python setup. The UI checks exercise all 42 current screens and aliases in both themes, plus task actions, plan previews and approvals, quizzes, appearance settings, and chat submission. They use isolated fictional profiles and mocked AI replies.

Coach requests omit unused plan fields and ask for concise answers unless more detail is needed. Flash-Lite requests explicitly use minimal thinking. The on-device model stays loaded for 30 minutes after use to reduce repeated cold starts. Generation and review durations are logged separately in `nowra.log`, without message text, so provider delays can be distinguished from review delays. Cited replies and actionable drafts still require review before display.

`python -m unittest discover -s tests` after installing requirements. With Node.js installed, run `node --test tests/test_coach_schedule.cjs` for the Coach scheduling checks. Use a fictional profile for a live model smoke test.

## Interface maintenance
The active stylesheets are `ui-tokens.css`, `ui-base.css`, `ui-layout.css`, `ui-components.css`, `ui-pages.css`, and `coach.css`, loaded in that order. The earlier numbered stylesheets are retained for reference and rollback but are no longer loaded. Add changes to the relevant shared stylesheet instead of introducing another override layer. Theme colors use shared variables, and the existing font, reading-size, and motion preferences remain active. Navigation, action attributes, form names, storage formats, and AI endpoints are unchanged by the UI refresh.
