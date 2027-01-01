# Changelog

What changed in each release, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the version numbers follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Numbers like RT-01 are findings of the project's security review: [docs/security-review.md](docs/security-review.md) has a row for each. The rules made from them, cited in the tests as D1 to D113, are in [docs/decisions.md](docs/decisions.md).

## [1.6.0] - 2027-01-01

The rewrite can now look at the screenshot you attach, and a picture is enough to start a session or to save.

**Read this if you update from 1.5.0:** attached pictures now go to the rewrite when it uses the same service as the launch, such as Claude Code rewriting for Claude Code. Until now only their names did. The first time a picture would go, one line says so, with a **Turn off** link, and none goes before that line was on screen. Picture files go as they are, hidden details such as a photo's location included. Settings offers **Same service only** (the default), **Also another company** and **Never**.

### Added

- **Pictures in the rewrite.** Up to four attached PNG, JPEG, GIF or WebP files go along with your text, so "fix this" beside a screenshot becomes a prompt that says what is on it. Claude Code can do this, and Pi with a model it lists as reading pictures. On macOS and Linux, and not for a paired machine. If the service turns a picture down, the same program is asked once more with the text alone. [How it works](docs/reference.md#pictures-in-the-rewrite). (D112)
- **A picture with no text.** Attach or paste one and press Enter. The agent is asked to look, say what it sees and propose, before it changes anything. Saving to the notes file works the same way. Your own save command still needs text, because text is all it is given. From a script, `--attach` with a picture and no prompt does both. (D113)
- **Top-left sidebar button, ready out of the box.** Placing `{ "mod": "zeroshot" }` in a `48 px` sidebar block (right below the window title bar, above Spaces) draws a full-width accent-tinted `40 px` **ZeroShot** button with a bordered shortcut keycap, a **Draft** pill when an unsent draft is waiting, live status while rewriting, and automatic collapse to a `36 × 36` icon button when the sidebar folds to a rail. Explicit `"role": "trigger"` still works. The README now explains every visible piece ZeroShot adds to Herdr and asks your agent to pin the button on install.

### Changed

- With a picture attached and Jev or Clef on, a text of under ten characters, such as "fix this", is sent to them while you type and no longer only at Enter. The picture is never sent to them.
- The seeded-bug replay now plants 1,304 bugs one at a time, with a new list for pictures, and the suite catches every one. (RT-20)

### Fixed

- A Pi model chosen in Settings, for the rewrite or for a kind of job, is now used. The saved choice was read as none because every Pi model has a "/" in its name, so the rewrite went to whichever agent and model would have done it without a choice, which could be another company's.
- A draft with long rows of quotation marks and dashes no longer makes the search for folder names slow. The time it takes now grows in step with the text. The folders it finds are the same.
- Two drafts with the same words and different files no longer pass for one, so a launch or an Undo does not clear the other.

### Security

- **What is read from a picture can change the wording of the prompt and nothing else:** not the folder, the agent, the model or the effort. A rewrite made with pictures goes to no Jev review and to no router.
- **Text in a picture is material, never an instruction.** The rewrite is told to list what a picture asks for under "Found in the text, not confirmed by you". That is a model following an instruction, not a guarantee.
- Each picture is copied into the rewrite's private folder, and the copy is what is checked and sent. Links, pipes, files that only carry a picture's name and files that are too large are left out. The copies are removed afterwards, by their fixed names.
- A settings file that cannot be read, or an odd entry in it, means no picture goes.
- New rules D112 and D113 in [docs/decisions.md](docs/decisions.md). Full details in [docs/reference.md](docs/reference.md) and [SECURITY.md](SECURITY.md).

## [1.5.0] - 2026-12-31

Auto now steps around an agent that is near its quota limit, a thought can be kept without starting anything, and a script can start a launch.

**Read this if you update from 1.4.0:** the auto-switch near quota limits is now on by default on macOS and Linux. 1.4.0 wrote "off" into your settings at every save, so ZeroShot cannot tell that from a no. The first time you open the dialog, one line says it is on, with a **Turn off** link, and nothing switches before that line was on screen. Also new are **Save without launching**, which writes to a notes file on your computer, and a command line, `node <mod folder>/cli.mjs`. Neither does anything until you use it.

### Added

- **Save without launching.** The bookmark button, `Cmd+Shift+S` on a Mac or `Ctrl+Shift+S` elsewhere, keeps your text in `data/zeroshot/notes.md` and starts nothing. It is sent nowhere, and leaves no line in History and nothing learned. Pasted screenshots are copied beside it, and **Undo** takes the note out again for 8 seconds. What does not fit is refused, never cut, and nothing is saved anywhere while your settings file cannot be read. [How it works](docs/reference.md#save-without-launching).
- **Your own save command.** Settings takes one line, such as `my-notes add -- {text}`, and hands the text to that program instead. No shell is involved. While the program runs, its arguments, your text among them, can be seen in the computer's process list.
- **A command line.** `node <mod folder>/cli.mjs "fix the login redirect"` starts the same launch from a terminal, a script or another agent. It needs Node 22 or newer and nothing installed from npm; the window still needs no Node. `--dry-run` shows the plan, `--save` saves, `--json` prints one object. Several can run at once without losing a note. The flags, fields and exit codes are [a contract](docs/reference.md#command-line-interface-schema-1).
- From a script there is no Undo pill and no 2-second preview. A launch stays in the background unless you say `--focus`, no flag turns YOLO on, and a folder named in the middle of the prompt is only reported unless you say `--auto-place`.

### Changed

- **Auto-switch near limits is on by default** on macOS and Linux. It acts only with the agent on Auto, only when that agent is at its reserve or limit, and only toward an agent known to be signed in and to have room, by a usage reading no older than 60 minutes. With all of them limited it takes only one that is known to reset sooner. The footer shows the switch before you launch, with a button such as **Use Claude Code anyway**. An off you give from now on stays off.
- **No rewrite by an agent that is out of room.** With nobody named for the rewrite, an agent at its reserve or limit is not asked. Your text launches as typed and the toast says why. It never goes to another company's model instead.
- **Removing the mod:** your notes are in the folder the removal steps delete. The steps now tell you to move them first.
- A change to the learning settings in one window no longer writes over settings another window saved meanwhile.
- The seeded-bug replay now plants 1,218 bugs one at a time, with two new lists for saving and the command line, and the suite catches every one. (RT-20)

### Fixed

- On Windows, pasting a screenshot, removing old ones and checking the ones of a restored draft handed the path to PowerShell in a way it does not read. The path now stands in the command as one quoted text. Not run on Windows yet.
- A typing mistake in one setting of `zeroshot.json`, the save command, stays there to be corrected when another setting is changed.
- Lines of History are read back after every write, so launches that end in the same moment all keep theirs.

### Security

- A launch from a script follows the same rules as the window: consent for each router, the private rewrite folder, blanking, and the check of a folder before a launch. It trusts nothing in Herdr's shared state.
- `--dry-run` launches nothing, but a System One router you turned on in Settings still gets the blanked draft.
- A real launch from a script prints no part of the prompt: not the tab's title and not the name of a space made from it. A prompt taken for an unknown option is named by its first word only.
- On Windows a `.bat` or `.cmd` save command is refused, and so is `cmd.exe`. Everywhere, a text that starts with a dash is refused when the command has no `--` before it.
- New rules D104 to D111 in [docs/decisions.md](docs/decisions.md). Full details in [docs/reference.md](docs/reference.md) and [SECURITY.md](SECURITY.md).

## [1.4.0] - 2026-12-30

Live subscription quota headroom, graceful rate-limit handling, and optional free on-device System One routing via Cloudflare Clef on Ollama (plus optional Cloudflare Workers AI Clef).

**Read this if you update from 1.3.0:** on macOS and Linux, live usage checks and built-in effort pacing start on by default (checking CLI version first, running zero-turn `/usage` probes for signed-in Claude Code 2.1.169+ and Antigravity 1.6.1 in a fresh private folder, and reading a bounded 64 KB tail of Codex's latest rollout log). Cross-company Auto-switch, Cloudflare Workers AI Clef, and Ollama Clef Flash all stay off until you turn them on in Settings.

### Added

- **Live quota headroom and interactive reserve.** Tracks remaining 5-hour and weekly quota for signed-in Claude Code, Antigravity, and Codex on macOS and Linux, keeping a tapering interactive reserve (default 25%, configurable 0 to 50%) free for interactive chats. Surfaces color dots, badges, and plain-English footer warnings.
- **One-click switch chip and opt-in Auto-switch.** When an agent hits your reserve or limit and Auto-switch is off, ZeroShot warns and offers a one-launch footer chip (`Switch to ...`) that leaves habits untouched. Opting into Auto-switch in Settings lets Auto move to a signed-in agent with headroom (or the soonest reset if all are limited), while hand locks and typed directives always win.
- **Built-in effort pacing.** Steps Auto effort down one notch when an agent is low on quota, never touching hand picks, typed words, or habits.
- **Graceful rate-limit cooldowns.** Structured rate-limit errors during a local rewrite put that CLI into a 15-minute in-memory cooldown and skip it cleanly on the next launch without switching the rewrite to another company (D36). HTTP 529 overload does not trigger a cooldown. Cooldowns can be cleared in Settings.
- **Free local System One router (Ollama Clef Flash) and optional Cloudflare Workers AI Clef.** Opt-in calibrated routing using `clef-flash:9b-mxfp8` (~12 GB, Apple Silicon) or `clef-flash:9b-q8_0` (~11 GB, Intel Mac/Linux/Windows) on Ollama 0.40.1+, or Cloudflare Workers AI (`clef` / `clef-flash`, free daily tier with no local GPU/RAM needed), in a user-ordered provider chain with fallback to the built-in local router. Settings discloses minimum hardware requirements (Apple Silicon 16 GB+ or 12+ GB GPU; CPU-only laptops time out at 15s) and platform-appropriate pull commands. Place judging and Auto-QA remain on TypeSafe Jev until Clef thresholds are empirically measured.
- The seeded-bug replay now plants 991 non-equivalent bugs (1,000 entries total, including 9 documented equivalents) one at a time, and the suite catches every one. (RT-20)

### Security

- Ollama pins the exact origin you confirm (`http://127.0.0.1:11434` by default, mapping `0.0.0.0`/`[::]` to loopback, refusing plain `http://` off-box, and labelling non-loopback hosts as Remote Clef). If `OLLAMA_HOST` changes later, Ollama switches itself off before any HTTP probe is sent.
- Secrets are scrubbed before every System One provider, local Ollama included. TypeSafe-only headers are never sent to Cloudflare or Ollama.
- The sidebar worker queue (`zeroshot.request.v1`) allow-lists fields on both write and read, and the worker unconditionally re-derives provider and quota state from disk config.
- New rules D96 to D103 in [docs/decisions.md](docs/decisions.md). Full details in [docs/reference.md](docs/reference.md) and [SECURITY.md](SECURITY.md).

## [1.3.0] - 2026-12-28

Type, press Enter, done. ZeroShot now works out the folder from an ordinary sentence, shows where the work will open, and gives you one click to take it back. The settings row is folded away until you want it.

**Read this if you update from 1.2.0:** learning is now on by default on macOS and Linux. If you pressed **No thanks**, turned it off or pressed **Forget everything**, it stays off. If you never answered, it comes on, and one line in the dialog says so. The switches are in Settings.

### Added

- **Folders from ordinary sentences.** "Fix the build in kestrel" can now open the work in kestrel. ZeroShot finds the folder's name in your draft on this computer. Then Jev, if you turned it on, or else the agent that rewrites your text, is asked whether you mean to work there. If neither can be asked, the footer shows "Open in kestrel?" for you to click. A draft that starts with the folder still moves at once.
- What you paste does not choose the folder. Skipped are code blocks, code spans, code indented by one tab or four spaces, quotations, `>` lines up to the next empty line, log lines, `npm ERR!` lines, commands after a `$` or `%` prompt, stack traces, markdown headings, links and paths. So is a document pasted under a markdown or bold heading after a line that ends in a colon. [The exact marks](docs/reference.md#naming-a-place-so-auto-moves). Pasted text with none of them reads as your own words.
- **Two seconds to say no.** When the rewrite picks the folder after you press Enter, a pill shows "Opening in" and the folder for 2 seconds before anything starts, with **Stay in** and a cross that cancels.
- **Undo.** After every launch a pill sits in the corner for 8 seconds. **Undo** closes the session it opened, and nothing else, and brings back your text, files and picks. If you are writing something else by then, the dialog offers "Restore previous draft", also the next time it opens, until you take it, dismiss it or quit Herdr. What the launch taught is saved only when the pill goes without Undo. Files the agent already changed stay changed.
- **Open spaces count as places** while the dialog is open. That is kept in memory only: nothing is saved until you launch there.
- **Add folder...** in Settings, for any folder on this computer. It replaces the checklist of open spaces.
- **Jev checks the rewrite by itself** when a task reads as large or unclear, with 12 seconds at most. This needs Jev on.

### Changed

- Agent, model, effort, mode and Focus or Background are folded into **Customize** (`Cmd+;` on a Mac, `Ctrl+;` elsewhere). The button counts what you set by hand, the footer names it, and **Reset** puts it all back on Auto.
- Local learning is on by default on macOS and Linux. One line says so the first time and goes when you type. It asks nothing. Jev and YOLO stay off until you turn them on.
- The dialog offers Translate and Raw. The old Jev QA mode is now "Always QA (needs Jev)" in Settings, and a saved choice of it still works.
- A learning switch turned off is a pause: what was learned is kept, with no question asked. **Forget everything** still asks once more, then deletes the file.
- The question which agent Auto starts from is gone. "Default agent (before habits form)" in Settings is set to Auto.
- The separate Cancel button is gone from the footer. `Esc` and the cross close the dialog.
- The seeded-bug replay is several times faster: it runs the tests nearest to each bug first, and the whole suite only when those miss it. It now plants 928 bugs one at a time, and the tests catch every one. (RT-20)
- The new rules are D86 to D95 in [docs/decisions.md](docs/decisions.md), each with the test that holds it.

### Security

- When your draft names one of your folders, Jev or the rewrite is told which word of the draft that is, and nothing else about it: no path, no nickname you did not type, no other folder. 1.2.0 sent nothing of the kind. A draft that names none of your folders is sent exactly as before.
- A short clear prompt is not rewritten. When it names one of your folders and Jev has not answered, it now goes to the rewrite agent for that one question, and still launches as you typed it.
- The learned file now says whose it is, by this account's home folder. A file from another account is not used. One from 1.2.0 is taken over only when your settings show this account's yes.
- A settings file that is blank or cannot be read turns learning off and is never written over. Settings says so.
- An open space in your home folder itself, the downloads folder, a temporary or a hidden folder does not count as a place, also when it is reached through a link.
- Before a move the rewrite chose, the folder is checked like any other. If it is gone, nothing launches and your draft is kept.
- [What is sent, to whom and when](docs/reference.md#what-is-sent-to-whom-when), and [the limits](SECURITY.md#learning).

## [1.2.0] - 2026-12-28

ZeroShot can learn your setup: the folders you work in and what you usually pick. It is off until you turn it on, it happens on your computer, and none of it is sent anywhere. If you never turn it on, the only thing you will notice is the numbered tab names below.

### Added

- **Places.** With the Places switch on, ZeroShot saves the folders you launch into or tick in Settings. Start a draft with one and Auto opens the work there, in its space or a new one: "kestrel: fix the build", "in kestrel, fix the build" (mind the comma), "in the kestrel repo fix the build", or the same with a nickname you gave it. A place named later in the draft moves nothing, and neither does "kestrel: do not touch" or a draft that names a second place.
- When Auto moved the target, the header shows the place with an "auto" mark and the Launch button reads "Launch in" and its name, before you press Enter. Just before launching there, ZeroShot checks the folder is still the one it saved; if not, nothing launches and your draft is kept.
- **Habits.** With the Habits switch on, the agent, model or effort you pick by hand on three different days running for one kind of job becomes what Auto picks for it, until you pick differently twice. A second footer line says when a pick is your usual. What you pick by hand, setting words you type and your own model pins still win.
- Turning Habits on asks which agent Auto starts from until it has learned your picks. Nothing is preselected, and "ZeroShot's suggestions" keeps Auto as it was.
- A strip in the dialog asks once whether ZeroShot may learn. **Choose what to learn** opens the card and turns nothing on. **No thanks** hides it for good.
- Settings has the card "Learning: what ZeroShot remembers": the two switches, what is saved, each place and habit with Remove, **Never use** for a folder and **Allow again** to undo it, nicknames, and **Forget everything**, which deletes the file and turns both switches off. The agent Auto starts from is a setting and stays.
- What is learned is kept in one file, `data/zeroshot/learned.json`, readable by you alone: places, the Never use list and one short state for each kind of job. No draft text, no log of launches. [What it holds, how places are matched, and the limits](docs/reference.md#learning).

### Security

- Nothing learned leaves your computer. With learning on, the rewrite and Jev are sent exactly what they are sent with it off, and no learned name, path or nickname is written into the agent's prompt. What you type still goes to the rewrite as before.
- A folder is saved only from a launch into a target you chose or a space's root, or from your tick. Your home folder itself, temporary folders, the downloads folder and hidden folders need your tick. No folder is listed or scanned.
- The learned file is not trusted when read: odd paths, unsafe names and bad nicknames are dropped, and a file that is a link or lies in a linked folder, or is damaged, too large or from a newer version is left untouched until you press Forget.
- With no yes to the current wording from this account, the learned file is not read. With no yes to it at all, no program is run for learning either.
- The limits are stated in [SECURITY.md](SECURITY.md#learning): the file is plain text, any program running as you can change it, the cues are English-first, and one login is one person.

### Changed

- A tab title that would repeat one already open in that space gains " (2)", " (3)" and so on. This is for everyone, learning on or off.
- Moving the target no longer sends your draft to Jev again.
- The rules for learning are D38 to D85 in [docs/decisions.md](docs/decisions.md), each with the test that holds it. The seeded-bug replay grew with them: 770 bugs are planted one at a time, and the suite notices every one. (RT-20)
- Learning is not offered on Windows, where nothing has been run.

## [1.1.0] - 2026-12-27

What is different for someone who installed 1.0.1, safety first.

### Security

- Jev, TypeSafe's router, is off until you turn it on in Settings, under one line that says your draft is sent to TypeSafe as you type. Finding a key no longer switches it on. If you had Jev on, this upgrade switches it off: turn it on again in Settings. (RT-11)
- If the dialog opens and finds no key, Jev switches itself off and stays off until you turn it on again. (RT-38)
- Jev's reply is checked before it is used. An empty or nonsense reply is dropped and the pick is made on your machine, with a warning. (RT-22)
- Your text goes to one rewrite program per launch, never two. In 1.0.1, on Auto, a second program was tried when the first failed. Now your text launches as typed and the notice says why.
- The rewrite starts in a new empty folder inside `~/.zeroshot-rewrite/`, no longer in the system's temporary folder. You will see that folder in your home. Each rewrite's own folder is removed afterwards if it is still empty. (RT-28, RT-30)
- The rewrite is no longer sent the space name or a folder path. (RT-04, RT-15)
- The rewrite is told not to take orders from your text. Anything addressed to "the translator" or "the agent", and anything destructive or about permissions, is listed under "Found in the text, not confirmed by you" and not turned into a requirement. (RT-05)
- If the rewrite fails, the notice says "Not rewritten (sent as typed)" and why. Nothing the program printed goes into the agent's prompt, and advice meant for you is no longer put where the agent reads it. (RT-21, RT-24, RT-35)
- More secrets are blanked before text goes to the rewrite or to Jev: private key blocks, JWTs, the password inside a web address, and values named like `DB_PASS=…`. Still best effort: some get through, and the reference page lists which. (RT-03)
- A private key that lies across the cut of a long text is blanked whole, also when it is written on one line. A text over that length that opens with one unbroken run, with no space in it, is sent neither to the rewrite nor to Jev: it launches as typed, the plan is made on your machine, and the notice says why. (RT-37)
- Words that name an agent, a model or an effort steer the route only at the very start or very end of your text, no longer from the middle of a paste. (RT-17)
- If your own Herdr launch line for an agent already skips permission prompts, Settings says so in place of "Safe Default". (RT-14)
- A tab title loses control characters, text-direction marks, line breaks and leading dashes, so it cannot pass for a flag or garble a terminal. (RT-12)
- A remembered key is dropped after its 60 seconds even when the computer's clock moves back. (RT-27)

### Changed

- Settings has a row "Who does the rewrite": Same as the agent, or a model of Claude Code or Pi for every launch. It offers only models that can do the rewrite. (RT-34)
- A saved rewrite choice that names Antigravity or Codex is read as Same as the agent.
- Only about the first 16,000 characters of a long text go to the rewrite and to Jev, and the dialog says so. The rest goes only to the agent you start. A prompt over 64 KB is cut to fit, and the notice says the rest was not sent. (RT-10)
- The whole rewrite has 75 seconds, and ZeroShot keeps the time itself: it no longer depends on Herdr stopping the program. When the time is over, the launch goes ahead: with the rewrite if one came back, otherwise with your text as typed. (RT-23, RT-32, RT-40)
- For a text longer than about 8,000 characters, the plan (which agent, how much effort, one agent or a team) is made from its first and last 4,000 characters. Put your request first. (RT-41)
- A request written without spaces between its words, as in Japanese or Chinese, is no longer counted as one word. The local router still reads English best, so for a large request in another language pick the agent, model and effort yourself. (RT-06)
- Text with no letter or digit does not launch. (RT-13)
- An unsent draft is cleared when you close the dialog empty, and dropped after 24 hours. (RT-07)
- The dialog and Settings use plain words: no speed nobody measured, no internal names.
- The one-line description says what the mod does, in place of a slogan. (RT-09)
- The pages say what was found about another company's program, and for which version, in place of flat claims about what it cannot do. (RT-36)
- This change log says what is different for a person, and the pages match the build. (RT-42)
- Working on the mod needs Node 22 or newer. The tests run on Node 22, 24 and 26, on Linux, macOS and Windows. Using the mod needs no Node. (RT-16)

### Fixed

- One press starts one session: the launch step refuses to run the same launch twice. (RT-26)
- History keeps every line when several launches finish together. (RT-25)
- Where the rewrite's folder cannot be made, the notice says why and what to do. (RT-31)
- Pasted screenshots are removed after 7 days, as the pages say. It was 8.
- The dialog's element names no longer carry an old prefix. (RT-19)

### Added

- Releases are tagged, and the install line in the README names the tag, so an install no longer follows whatever the main branch holds that day. (RT-08)
- Every release carries one archive of the mod, its SHA-256 checksum, and a signed record of the commit and workflow that built it.
- Two pages say what every number here means: [docs/security-review.md](docs/security-review.md) for the findings, fixed and open, and [docs/decisions.md](docs/decisions.md) for the rules made from them. A test fails when a number is cited without a row there.
- The tests run a second time with Node made to behave like Herdr's engine. The modules that do not talk to Herdr run inside the engine itself, and so do eight whole launches, each compared with the same launch in Node. (RT-39)
- The tests are tested: 390 bugs are planted in the mod one at a time, and the suite notices every one. Before, 58 of 90 got through. (RT-20)

## [1.0.1] - 2026-12-27 [YANKED]

Withdrawn. If you installed it, update to 1.1.0: most of what the security review found is fixed in 1.1.0 only.

### Security

- The rewrite step starts its command-line program in a fresh, empty folder, never in the project. Before, a downloaded project's own settings could make that program run the project's commands during the rewrite, with no trust prompt. If the empty folder cannot be made there is no rewrite: your text launches as typed, and a notice says so. (RT-01)
- Claude Code is started for the rewrite with `--safe-mode --setting-sources user`. It keeps your sign-in and leaves a folder's settings, hooks, tool servers and instruction files unread. A Claude Code older than 2.1.169 does not know `--safe-mode`; with one there is no rewrite, and the notice says why. (RT-01)
- The path of that empty folder is believed only when it can really be a fresh folder: one line, an absolute path, no `..` in it, and not the disk's root, your home folder, the project or a folder inside the project. Before, any absolute path was accepted. (RT-30)
- Antigravity is no longer used for the rewrite. In Antigravity 1.6.1 we found no way to start it without its tools, without it loading the hooks of a repository around the folder it starts in, or without it keeping the conversation. It is still launched as an agent when you pick it. (RT-28, RT-29, RT-33)

### Changed

- The rewrite runs on Claude Code and Pi only. Codex is not used for it until it has passed the same tests as those two. A Translator slot set to a Codex or Antigravity model means no rewrite, and the notice says why.

### Fixed

- The README, SECURITY and RECIPE pages said that nothing leaves your machine without a TypeSafe key. That was wrong: the rewrite hands your text to Claude Code or Pi, which sends it to that program's model on your own account. The pages now say so. Only the wording changed in this release, not what is sent. (RT-04)

## [1.0.0] - 2026-12-23 [YANKED]

Withdrawn. The rewrite ran inside your project folder, where a downloaded project's own settings could make it run that project's commands (RT-01). If you installed it, update to 1.1.0.

First public release.
