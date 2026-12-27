# ZeroShot

Type half an idea. ZeroShot rewrites it into a real prompt and starts an agent on it. It picks the agent, the model and the effort, or you do: Claude Code, Codex, Gemini (Antigravity), Pi or OpenCode. Big jobs go to a team lead that brings helpers. Use Jev? Switch it on and TypeSafe's router picks the route from your draft as you type. A prompt router and launcher: rough notes and dictated text are fine.

![ZeroShot](preview.png)

## What you see

A centered `760 × 540` dialog in Herdr's own theme colors and UI font, so it matches light and dark themes. Top to bottom:

- **Header, `52 px`.** Spark icon, the name ZeroShot, and a pill showing where the session will open (space and folder, or `@machine`). The pill opens a `330 px` list of open spaces, paired machines and **Pick local folder…**. On the right: a Focus / Background chip, a gear for Settings, and a close button.
- **Sign-in bar, `40 px`, only when needed.** If every installed agent is signed out: one **Sign in** button per agent and **Test & Continue** for API-key setups. If no agent is installed, the body shows install hints instead.
- **Text box, fills the middle.** Rounded, `input` border, `accent` border while focused, soft-wrapped. Attached files show as chips under it, each with a remove button.
- **Controls, `96 px`, two `32 px` rows.** Row one: `Agent` label, a segmented bar (`Auto` plus each installed agent with a green or amber sign-in dot), and a Model dropdown that opens a `410 px` list grouped by agent. Row two: `Effort` label, a segmented bar (`Auto`, `Low`, `Med`, `High`, `XHigh`, `Max`; levels the model lacks are dimmed), and a `218 px` switch: `Translate`, `Raw`, `Jev QA`.
- **Footer, `56 px`.** Left: one line saying what would launch right now (mode, agent, model, effort). Right: a paperclip, **Reset** when you have overridden something, **Cancel** (`68 × 32`), and the solid **Launch ↵** (`112 × 32`).
- **Corner pill, `320 × 46`.** A separate frameless window at the top left while a rewrite runs: a spinner, the current step, **Raw ↵** to skip the rewrite, and a close button that keeps your draft.
- **Settings and History.** Inside the same dialog. Settings: sign-in state per agent, the row `Who does the rewrite`, the rewrite's effort and model pins, the Jev switch with one line saying your draft is sent as you type, the default mode, Focus or Background, and YOLO. History: totals and the last 30 launches.
- **Optional sidebar button** (`props().role === "trigger"`): a `30 px` button with the name and shortcut, or an icon alone in a narrow rail.

## How it behaves

- **Open and close.** `mod.open:zeroshot` toggles it: `cmd-i` on a Mac, the command palette anywhere. `Esc` closes a list first, then Settings, then the dialog.
- **Typing.** Enter launches. Shift+Enter adds a line. Paste or drop files and screenshots, up to 8.
- **Sign-in check.** On open, each installed agent is asked whether it is signed in (`claude auth status`, `codex login status`, `agy models`, `pi --list-models`). Signed-out agents are left out of Auto. **Sign in** opens the agent's own login in a new tab.
- **Translate (default).** A short clear ask, a pasted error trace or a written spec launches as typed. Rough text closes the dialog, shows the corner pill, and goes to a model for a rewrite: the agent's own command-line program, started in a new empty folder that is removed afterwards, sent the text, the names of attached files and four lines about the setup: that it runs in Herdr, which agents are ready, whether Jev is on, and a first guess of the mode. The rewrite runs only on Claude Code or Pi. Settings has the row `Who does the rewrite`: `Same as the agent` (the default) or a model of one of those two, and it applies whatever agent is picked. On the default it is the picked agent, or on Auto the first that is installed and not signed out. One rewrite program per launch: there is no second try on the other. Antigravity never does it: in Antigravity 1.6.1 we found no way to run it without tools or without it keeping a copy of the text. Codex is left out until it has passed the tests under Watch out. With any agent but Claude Code or Pi picked and no choice made, there is no rewrite: the text launches as typed and the toast says why. The whole rewrite has 75 seconds, and the mod keeps that time itself: the folder step, the program and the Jev QA round share it. The mod cannot stop a program; when the time is over it stops waiting and launches, with the rewrite if one came back. If the rewrite fails or none came back in time, the text launches as typed under a warning toast, "Not rewritten (sent as typed)".
- **Raw.** No rewrite. Your words launch as typed.
- **The pick.** With Agent, Model and Effort on Auto, a local router chooses them from the text, and chooses between one agent, an orchestrator and a team lead. A team lead's prompt carries instructions to split the work across helper terminals with `hc`. Anything you set by hand is kept. "max effort", "use codex" and the like count only among the first six or the last six words of the typed text, never from the middle of a paste and never from the rewrite.
- **Jev (optional, off).** TypeSafe's router. It stays off until switched on in Settings, even when a key is found. On, it answers the routing questions instead of the local router, from the draft as you type. `Jev QA` also has it check the rewrite. A reply that is empty, the wrong shape or out of range is dropped: the local router decides and the toast warns.
- **Launch.** Opens a tab or space running the agent with the final prompt as one argument. No skip-permissions flag unless YOLO is on. One Enter, one session: each launch carries a job id, and the same id never runs twice. If the launch step fails, the toast says so and the draft is kept.
- **Draft.** Unsent text is saved, cleared on launch or when the dialog closes empty, and dropped after 24 hours.
- **Refusals and limits.** Text with no letter or digit does not launch. Only about the first 16,000 characters go to the rewrite and to Jev, and the dialog says so under a long text. A prompt over 64 KB is cut to fit, and the toast says the rest was not sent. The local router plans a text over about 8,000 characters from its first and last 4,000, so a request between two pastes does not shape the plan.

## Built from

- **Manifest and keys:** `mods/zeroshot/mod.json` (`place: "none"`, the dialog size, a command palette entry) and `keys.json` (`cmd-i` → `mod.open:zeroshot`).
- **Name in one place:** `brand.json` → `mods/zeroshot/brand.js`, written by `scripts/rebrand.mjs`.
- **Plain logic, no `herdr` imports, all tested:** `catalog.js` (agents, models, launch and rewrite command lines), `router-local.js` (the local router), `jev-core.js` (Jev's questions and the route table), `rewrite-core.js` (the rewrite's instructions, the secret blanking, the team-lead instructions), `rewrite-pipeline.js` (rewrite, then route, with cancel), `discovery-core.js` (sign-in and model parsers, model pins, who does the rewrite), `submit-core.js` (what a press of Enter may start), `settings-core.js` (what Settings offers and says), `time-core.js` (how old is too old; a time in the future counts as expired), `config-core.js`, `history-core.js`, `channel.js`.
- **Herdr-facing:** `main.js` (the view, with `props().role` of `modal`, `runner` or `trigger`), `triage.js` (launch), `config.js`, `discovery.js`, `jev.js`, `history.js`, `clipboard.js`, and the SVG icons in `icons/`.
- **`herdr` functions:** `spaces`, `machines`, `panes`, `focused`, `knownAgents`, `keys`, `layout`, `theme`, `settings`, `window`, `home`, `appHome`, `checking`, `props`, `shared`, `setShared`, `nextCommand`, `readTextFile`, `writeTextFile`, `exec`, `notify`, `openOverlay`, `closeOverlay`, `pickFiles`, `pickFolder`, and `run` with `tab.new`, `space.new`, `mod.open`. The toast of a background launch carries `space.select` as its click action; the mod does not run it.
- **Programs and files:** every one is listed in [docs/reference.md](docs/reference.md).

## Watch out

- **Tell the person before installing:** Translate sends their text to the picked agent's model. Jev, once switched on, sends the draft to `api.typesafe.ai` as they type. The mod runs the agents' programs and a few system ones, reads and writes under `~/.config/herdr-app`, and keeps one folder outside it, `~/.zeroshot-rewrite/`, for the rewrite's empty folders. Secret blanking is best effort.
- **The rewrite must never start inside the project folder.** There an agent's program can run that project's own hooks without asking. Start it in a new empty folder inside `~/.zeroshot-rewrite/` (mode 700; the home taken from the account database, never from `HOME` or `TMPDIR`; never shared `/tmp`), accept the path only if it has exactly that shape, remove the folder afterwards, and never fall back to the project. For Claude Code add `--safe-mode --setting-sources user`; `--bare` would drop the sign-in.
- **Only a program proven to have no tools does the rewrite.** Prove each one with its exact flags: ask it to write a file, then check that no file appeared and none of the typed text stayed on disk. Claude Code (`--tools ""`) and Pi (`--no-tools`) pass. Antigravity does not, so it is never used: `agy` 1.6.1 in print mode wrote the file when asked and kept the conversation, and we found no switch for either. Codex has not been through them: it returns when it has passed the same tests. A program that fails is left out of the rewrite, and an agent picked with one launches the text as typed.
- **A failed rewrite's output stays out of the prompt.** Whatever the program printed, the agent's prompt gets one fixed sentence and the reason goes in the toast, cut short.
- **`herdr-app check` runs `init()` for real.** Skip every probe, file write, `exec` and network call while `checking()` is true.
- **The corner pill is its own window.** Herdr closes it on a layout switch, so keep the draft until the launch call has been made. `run` returns nothing, so whether the tab really opened cannot be checked.
- **Agent quirks.** `agy` rejects `--effort` on orchestrator models and on model names with a suffix. `codex` needs `--no-daemon` in a tab.
- **Runtime.** Herdr's engine is not Node: no Node built-ins, no `Intl`, and `setTimeout` throws. A pattern pass over text runs far slower there than in Node, and `herdr-app check` stops a script after about half a second, so keep every pass over the person's text short and bounded. Never keep `cx` across a callback, and put brackets around `??` mixed with `||` or `&&`.
- **Linux and Windows.** `cmd-i` is a Mac key: bind `ctrl-shift-i` there. The dialog has only been used on a Mac, and nothing has been run on Windows.

## Done when

- `herdr-app check mods/zeroshot` passes with no warnings, and `npm test` passes.
- A rewrite started from a folder that holds a hook leaves that hook unrun.
- Every program used for the rewrite passes the write test: no file written, none of the text left on disk.
- With Jev never switched on and a key in the shell files, nothing goes to `api.typesafe.ai`.
- Picking Pi sends the rewrite through `pi`, not through another agent.
- Picking Antigravity or Codex with no choice made in Settings launches the text as typed, and neither `agy` nor `codex` is ever started for a rewrite. With Pi chosen in Settings, the same pick is rewritten through `pi`.
- Rough text shows the corner pill, and **Raw ↵** launches the words as typed, once.
- A rewrite program that fails with text on its error output launches the words as typed, with none of that text in the prompt and a warning toast.
- Closing the dialog empty leaves no draft on disk.
- A launch adds one line to `data/zeroshot/history.jsonl` with no text, path or title in it.
