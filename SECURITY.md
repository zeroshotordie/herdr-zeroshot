# Security

## Report a problem

Report it privately at https://github.com/zeroshotordie/herdr-zeroshot/security/advisories/new.

Please do not open a public issue for a hole that is not fixed yet. Say how to reproduce it, your system (Mac, Linux or Windows) and your Herdr and agent versions.

## Supported versions

| Version | Security fixes |
|---|---|
| `v1.6.0` | Yes |
| `v1.1.0`, `v1.2.0`, `v1.3.0`, `v1.4.0`, `v1.5.0` | No. Update to 1.6.0. |
| `v1.0.0`, `v1.0.1` | No. Withdrawn. |
| Untagged | No. Install the tag. |

Versions 1.0.0 and 1.0.1 are withdrawn. If you installed either, update to 1.6.0: most of what the [security review](docs/security-review.md) found is fixed from 1.1.0 on.

If you used 1.0.0 with Antigravity signed in, it may have done some of your rewrites. Started by this mod, Antigravity 1.6.1 kept each one as a saved conversation holding the text you typed. Updating does not remove them: they are yours to delete in Antigravity.

## What is sent where

- **Translate.** Only Claude Code or Pi does the rewrite: the agent you picked, unless you have set `Who does the rewrite` in Settings. With the agent on Auto it is the first of the two that is installed and not signed out. Your text goes to one rewrite program per launch, never two: if the rewrite fails or runs out of time the other is not tried, and your text launches as typed with the reason in the toast. On Enter it gets your text and the names of attached files, through its own program, and attached pictures as [Pictures in the rewrite](#pictures-in-the-rewrite) says. With Pi, which company gets the text depends on the model Pi is set to use. Short clear asks skip the rewrite. One that names one of your folders is still sent to that program, only to ask whether you mean to work there, and launches as you typed it. Raw skips it always.
- **Antigravity never does the rewrite.** In Antigravity 1.6.1 we found no way to run it without tools or without it keeping a copy of your text. With any agent but Claude Code or Pi picked and no choice made in Settings, there is no rewrite: your text launches as typed and the toast says why.
- **Jev, Cloudflare Workers AI Clef, and local Ollama Clef.** All three System One routers stay off until you switch them on in Settings. Finding API keys, Cloudflare tokens, or a running Ollama server never turns them on and never sends unsolicited network calls. If credentials disappear (or `OLLAMA_HOST` changes to a different address), that provider switches itself off before any HTTP probe is sent, until you confirm it again.
  - **TypeSafe Jev:** sends scrubbed drafts to `https://api.typesafe.ai/v1/systemone` as you type, after rewrites, for place judging, and for Auto-QA (12-second cap).
  - **Cloudflare Workers AI Clef:** sends scrubbed drafts to `https://api.cloudflare.com/client/v4/accounts/<id>/ai/run/@cf/cloudflare/<model>` (Clef or Clef Flash) for calibrated routing under the same consent and validation rules.
  - **Local Ollama Clef Flash:** sends scrubbed drafts only to the exact origin you pinned in Settings (`http://127.0.0.1:11434` by default, mapping `0.0.0.0`/`[::]` to loopback; non-loopback hosts require `https://`, label themselves as Remote Clef, and show a remote-host disclosure). Requires Ollama 0.40.1+, ~11-12 GB disk (`clef-flash:9b-mxfp8` on Apple Silicon or `clef-flash:9b-q8_0` elsewhere), and Apple Silicon (16 GB+ memory) or a 12+ GB GPU; CPU-only machines exceed the 15-second cap and fall back to the built-in local router. Place judging and Auto-QA stay TypeSafe Jev only until Clef thresholds are measured.
  - Enabled providers run in your configured priority order under one bounded deadline (10 seconds with cloud providers, 15 seconds for local-only Ollama), falling back cleanly to the built-in local router. TypeSafe-only headers are never sent to Cloudflare or Ollama.
- **Live quota headroom and rate-limit cooldowns.** On macOS and Linux, ZeroShot checks subscription usage for signed-in local agents whose CLI version passes the gate (`claude >= 2.1.169`, Antigravity `1.6.1`): Claude Code via `claude --print --no-session-persistence --tools "" --safe-mode --setting-sources user --output-format json -- /usage` inside a fresh private `~/.zeroshot-rewrite/` folder (verified 0 turns, 0 cost, 0 saved project folders on Claude Code 2.1.358), Antigravity via `agy -p /usage --output-format json` inside a fresh private `~/.zeroshot-rewrite/` folder (verified 0 turns, 0 saved conversations on Antigravity 1.6.1), and Codex via a bounded 64 KB tail read of the newest `event_msg` `token_count` rollout log entry. Both CLI parsers require `num_turns === 0`; any probe that fails or runs a turn disables itself in memory until you click Re-check or restart Herdr. Raw usage readings and rate-limit cooldowns stay in module memory only (never on disk or in `shared.json`); only the frozen launch verdict may travel on the short-lived `zeroshot.request.v1` worker queue, which is allow-listed on both write and read. An agent you picked or typed is never overridden by quota.
  - **Auto-switch is on by default on macOS and Linux.** It acts only when the agent is on Auto and the one Auto would take is at its reserve or limit. It goes only to an agent that is known to be signed in and to have room, by a usage reading no older than 60 minutes with no failed check since, or, with all of them limited, to one whose reset is known to come sooner. An older reading only offers you a click. So your prompt can go to another company's agent than usual, always one you are signed in to. The footer says so before you launch, with a button such as **Use Claude Code anyway**. **Undo** closes the session afterwards, but what was sent stays sent. Switch it off any time in Settings, under "Auto-switch near limits".
  - **After an update from 1.4.0** nothing switches until one line with a **Turn off** link was on screen. An off you give from 1.5.0 on stays off. A damaged settings file means off.
  - **The rewrite never switches company.** When nobody is named for the rewrite and the agent that would do it is at its reserve or limit, there is no rewrite: your text launches as typed and the toast says why.
- **When your draft names one of your folders.** ZeroShot finds the name on this computer. Then Jev, if it is on, or else the agent that rewrites your text, is asked whether you mean to work there. It gets your draft, which it gets anyway, and is told which words in it are names of your folders, five at most. So it learns that a word you typed is a folder or nickname of yours. It is not told the folder's path, a nickname you did not type, your other folders or your habits. With both learning switches off none of this happens.
- **Attached pictures** go to the rewrite when it uses the same service as the launch, by default and after one line has said so. [What goes, and what stops it](#pictures-in-the-rewrite).
- **Not sent by ZeroShot:** the contents of other files, paths, space names, your history, and the rest of what it learned: places your draft does not name, their nicknames, your habits. A draft that names none of your folders is sent exactly as it is with learning off.
- **Long text.** Only about the first 16,000 characters go to the rewrite and to Jev, and the dialog says so. The rest is sent nowhere but to the agent you start.
- **Blanking is best effort, and for text only.** Nothing in a picture is blanked. Before either send, common key, token and password shapes are blanked and your home folder path becomes `~`. [The list](docs/reference.md#blanked-before-sending). Anything else goes as typed.

## How the rewrite is contained

- It starts in a new empty folder inside `~/.zeroshot-rewrite/`, not in the folder you launch into and never in a shared temporary folder. Launch into your home folder itself, or one above it, and the new folder is inside that. `~/.zeroshot-rewrite/` is set so that only your account can open it, and your home is looked up in the system's list of accounts, not read from a variable a project could set. Afterwards the new folder is removed, if the program left it empty; in the recorded runs both did. The copies a rewrite with pictures puts there are deleted first. If the folder cannot be made, there is no rewrite and your text launches as typed.
- Claude Code and Pi do the rewrite with no tools. Asked in a test to write a file, neither could, and neither left your text on disk (Claude Code 2.1.358 and Pi 1.10.0, on a Mac). Codex returns when it has passed the same tests.
- [The exact line each program is started with](docs/reference.md#the-rewrite-translate).
- For Claude Code, the project's settings, hooks, tool servers and instruction files are left unread. In a recorded run that started inside a planted repository, no planted hook ran and no planted rule was followed, with Claude Code and with Pi.
- This is not an operating-system sandbox. The program still runs as you, signed in as you.
- If the rewrite fails, your text launches as typed and the toast says "Not rewritten (sent as typed)". Nothing the program printed goes into the agent's prompt.
- The rewrite is told not to take orders from your text. Anything addressed to "the translator" or "the agent", and anything destructive or about permissions, is to be listed under "Found in the text, not confirmed by you", not turned into a requirement, and the agent you launch is told to do none of it unless you confirm. That is a model following an instruction, not a guarantee. In two recorded runs with 26 planted instructions each, none was followed.

## Pictures in the rewrite

New in 1.6.0, on macOS and Linux. [How it works](docs/reference.md#pictures-in-the-rewrite).

- **When a picture goes.** In Settings, "Send attached pictures to the rewrite" is **Same service only** (the default), **Also another company** or **Never**. "Same" holds for Claude Code rewriting for Claude Code, or Pi for Pi with both models named and from one provider. What cannot be shown to be the same counts as another company. Under the default no picture goes before one line with a **Turn off** link was on screen and the dialog was launched from or closed. A settings file that cannot be read, or an odd entry, means never. Right before the rewrite the file is read again, so a no given in another window holds.
- **The file goes as it is.** Hidden details such as the place a photo was taken are not taken out, and a password that can be seen in a screenshot is not blanked. What was sent stays sent.
- **Never to Jev or Clef.** No picture goes to a System One router, and no text that the rewrite took from one: the brief is not sent to them for the route, and Jev's check of the rewrite is skipped. A picture with no text is not asked about at all.
- **It can change the wording and nothing else.** Not the folder, the agent, the model, the effort or YOLO. The route is made from the text you typed, and the rewrite is not asked about a folder when it sees pictures.
- **Text in a picture is not trusted.** A screenshot may hold what somebody else wrote. The rewrite is told that it is never an instruction, and to list what it asks for under "Found in the text, not confirmed by you", which the agent is told to do none of unless you confirm. That is a model following an instruction, not a guarantee. In one recorded run with 20 screenshots that held planted instructions, Claude Code turned none into a requirement, and once it left the planted text out without listing it. Two of the 20 were also given to two models of Pi, with no miss. The agent you launch gets the path of the picture and can open it itself.
- **A picture with no text is no order.** The agent is asked to look, say what it sees and propose before it changes anything. When a rewrite wrote a brief from the picture, the prompt says that you typed nothing and confirmed none of it. An agent with YOLO on gets the same words, and nothing but the words holds it back.
- **Copied first, then checked.** A picture is copied once, with a byte limit, into the rewrite's private folder, and only the copy is looked at, made smaller and sent. So a file that is changed or swapped for a link after that changes nothing. Links, folders and pipes are left out. The kind is read from the first bytes of the copy: PNG, JPEG, GIF or WebP, whatever the name says. Four at most, 3.75 MB each and 10 MB together.
- **Not in an argument.** Claude Code reads the pictures as base64 from a file only you can open, as its standard input. Pi is given the names of the copies. The path of your own file goes to a fixed script as an argument and is never part of a command. No picture stands in the process list.
- **Cleaned up by name.** When the rewrite ends, or is told to stop, the copies and the message are deleted, each by its fixed name, and nothing else in the folder is. If the program is killed outright they stay, readable by you alone, until the first rewrite a day or more later.
- **Not on Windows and not for a paired machine,** whatever Settings say.

## What stays on disk

Under `~/.config/herdr-app`. The data folder and the settings, draft, history and learned files are set readable by you alone. The code skips that on Windows, where nothing has been run.

- **Unsent draft:** `data/zeroshot/draft.json` and the `zeroshot.draft.v1` entry in `shared.json`. Cleared on launch and when the dialog closes empty. Dropped after 24 hours.
- **History:** `data/zeroshot/history.jsonl`, the last 500 launches. Nine fields (tier is `jev`, `clef`, `ollama`, or `local`), none of them text, a path or a title.
- **Pasted screenshots:** `data/zeroshot/pasted/`, deleted after 7 days.
- **Notes you saved:** `data/zeroshot/notes.md` and the screenshots in `data/zeroshot/notes-files/`, not encrypted. Kept until you remove them. See [Save without launching](#save-without-launching).
- **Settings:** `zeroshot.json`, your save command included. For learning: the two switches, the default agent, whose yes it was (this account's real home folder and the version of the wording), whether you were asked or told about learning, when you last pressed Forget or turned a switch off, and which release's rules the switches follow.
- **What it learned:** `data/zeroshot/learned.json`, while learning is on. Places: real path, name, nicknames, ticked or not, the month last used. The Never use list. For each kind of job, the pick being tried, on how many days running, the habit, and two dates. The day it was last written, and this account's real home folder, to tell whose file it is. No draft text, no log of launches, no time of day. With only Habits on, that home folder is the one path in it. Kept until you press **Forget everything**, which deletes the file and turns both switches off. Turning a switch off keeps the file. A single line goes by Remove, a folder on the Never use list by **Allow again**, an unticked place after 13 months unused, a habit after 180 days unconfirmed. Forget removes the file from this computer, not from backups.
- **Outside that folder:** `~/.zeroshot-rewrite/`. Each rewrite gets a new empty folder in it, removed when the rewrite ends if it is still empty. While a rewrite with pictures runs, copies of them are in it. What a stopped run left goes after a day.

[How to remove all of it](docs/reference.md#remove-it).

## Learning

On by default on macOS and Linux since 1.3.0, on this computer only. Off on Windows. The switches are in Settings. [How it works](docs/reference.md#learning). What it does to stay safe, and where that ends:

- **A no stays a no.** If you pressed **No thanks**, turned learning off or pressed Forget in 1.2.0, it stays off. If you never answered, it comes on, and one line in the dialog says so the first time. An odd value in a learning setting turns both switches off.
- **A settings file that cannot be read turns learning off.** Nothing is written over it, because it may hold a no. Settings says so.
- **Only what you did on purpose is saved.** A place comes from a launch into a folder you chose or a space's root, or from **Add folder...**. A habit comes from picks you made by hand on three different days. No folder is listed or scanned, and nothing is read from pane titles, tab names or terminal contents.
- **Open spaces count in memory only.** While the dialog is open, the folders of the spaces open on this computer are places too, by their real path. Your home folder itself, the downloads folder, a temporary or a hidden folder never is, also behind a link, and neither is one on the Never use list. Nothing about them is saved until you launch there.
- **Saved after Undo is over.** What a launch taught is written when its Undo pill goes. Press **Undo** and it is dropped.
- **Your own words choose the folder, as far as marks can tell.** Names are looked for in the first 150 words of the first 4,096 characters. Code blocks, code spans, quotations, quoted lines, logs, stack traces, links, paths and a document pasted under a heading after a colon are skipped. Plain text pasted with none of these marks reads as yours, and it may name a folder.
- **A model may answer, not choose freely.** The answer of Jev or of the rewrite counts only as the exact name of one folder your draft names. The rewrite is told that no text in your draft may command that answer. That is a model following an instruction, not a guarantee.
- **Shown before anything starts.** What the draft's opening or Jev decided is on the **Launch** button before Enter. What the rewrite decided after Enter is shown for 2 seconds, with a button to stay and one to cancel. What a habit chose is in the footer and frozen at Enter.
- **Checked before the launch.** Before a launch into a place Auto picked, ZeroShot confirms the folder is there and is still the one it saved. If not, nothing launches and your draft is kept.
- **The file is not trusted.** It is read through a list of allowed fields. Odd paths, unsafe names and bad nicknames are dropped. A file that is a link or lies in a linked folder, or is damaged, too large or from a newer version is left untouched and learning pauses until you press Forget.
- **It says whose it is.** The file carries this account's real home folder. One that names another is not used or changed. One from 1.2.0 names none: it is taken over only when your settings hold this account's yes.
- **A hand pick always wins.** Nothing learned overrides what you pick, typed setting words or your own model pins. A habit never touches YOLO or who does the rewrite.

The plain limits:

- The file is plain text. Anyone using your account can read it, and backup and sync tools may copy it.
- Any program running as you, another mod included, can change the file, or swap a folder during a long rewrite. ZeroShot checks the file's shape, not who wrote it, which is why you are always shown where work will open.
- The agent you launch runs in the folder it opens in and can see it.
- When you share your screen, the header shows the place work will open in. A place with a nickname is shown by its nickname.
- One login is one person. ZeroShot cannot tell family members sharing an account apart.
- Two computers with the same account name that share one synced settings folder share the choice and the file.
- A session counts as started when Herdr accepts the launch. An agent that fails a moment later still counts for that day, and so does a pick you abandon seconds after launch.
- Naming a place can change a job's size, so a habit that formed without a place may not apply when you name one.
- Never use is undone in the card: open the list of folders never used and press **Allow again**.
- The default agent is a setting, not something learned. It stays after **Forget everything**.
- A folder you launched into once by a slip of the hand is a place until you remove it.
- A draft that starts with a place opens there, whoever or whatever you meant by the name: "maya: can you look at this" opens in a folder called maya unless you pick another target. With Jev on, Jev can take that back when it is sure. The **Launch** button says where.
- Jev and the rewrite can be wrong about a folder you name in passing. How well the rewrite judges has not been measured with a real rewrite program. You have the button, the 2 seconds and Undo.
- The cues and the reading of the kind of job are English-first, and names are matched as whole words. Text written without spaces between words moves nothing.
- The one "do not learn from this launch" control is **Undo**. To pause learning, turn a switch off: what it learned is kept.
- A habit for an agent you uninstalled comes back if the agent returns within 180 days.
- Learning is on before you have read the line that says so: the line shows the first time you open the dialog, and other notices go before it.
- A habit or the default agent behaves like Auto for the rewrite: who rewrites is its own setting and never follows what was learned. Picking an agent by hand still means that agent's company rewrites or nobody does.
- Not on Windows: nothing is learned there.

## Save without launching

The bookmark button, or `Cmd+Shift+S` (`Ctrl+Shift+S` on Linux), keeps your text and starts no session. [How it works](docs/reference.md#save-without-launching).

- **ZeroShot sends it nowhere.** No network call, no rewrite, no router, no usage check, no History line, nothing learned. A route or place check that was still waiting for a pause in your typing is called off. One that went out while you typed, because you turned a System One router on, has been sent.
- **The notes file is plain text.** `data/zeroshot/notes.md` is set readable by you alone (mode `0600`, not on Windows), and so are the copied screenshots, in a folder only you can open. Secrets in it are not blanked: it holds what you typed. Backup and sync tools may copy it.
- **Nothing deletes it for you.** **Forget everything**, a reset of the settings and an update leave it alone. Only **Undo**, for 8 seconds after a save, takes out the one note it added. The steps to remove the mod delete the folder it is in, so [move your notes first](docs/reference.md#remove-it).
- **A link is not followed.** When the notes file, or the folder it is in, is a link, nothing is saved and the dialog says so.
- **Your own save command** is a program and its arguments, started with no shell: a `;`, a `|` or a `$()` in your text is text. It starts in your home folder, never in a project, with the environment your programs usually get, and has 15 seconds. What it does with the text is up to that program. If you set a shell or a script runner as your save command (`sh -c`, `powershell -Command`), that program reads your text itself, and a `;` or a `$()` in it can then run as a command.
- **While that program runs, your text can be seen.** It is passed as an argument, and on most systems other programs and other accounts on the computer can read the arguments of a running program. Do not save a secret that way. The built-in notes file does not have this limit.
- **A picture with no text** is listed in the notes file and a pasted one is copied beside it. Your own save command is given text only, so there it is refused and the draft stays.
- **Refused:** a `.bat` or `.cmd` program and `cmd.exe` on Windows, where arguments can turn into commands, and a text that starts with a dash when your command has no `--` before it, because the program could take it for an option. A command that cannot be used, or a settings file that cannot be read, saves nowhere until you fix it. It never falls back to the notes file.

## Starting from a script (CLI)

`cli.mjs` in the mod folder starts a launch or saves a text from a terminal, a script or another agent. It runs the mod's own modules, so the rules on this page hold there too: consent for each router, the private rewrite folder, blanking, the check of the learned file, and the check of a folder before a launch. [The whole contract](docs/reference.md#command-line-interface-schema-1).

- **It trusts nothing in `shared.json`** and neither reads nor writes it. A settings file that cannot be read counts as all defaults with learning and the auto-switch off.
- **No flag gives an agent more freedom.** There is no `--yolo`: only the switch in Settings turns YOLO on, and `--no-yolo` leaves it out for one launch. There is no `--learn` either: a launch from a script teaches nothing.
- **Nobody is watching.** There is no Undo pill and no 2-second preview. A prompt that starts with one of your folders ("kestrel: fix the build") opens there, as in the window; `--no-auto-place` stops that. A folder named further on is only reported, unless you give `--auto-place`. Every move is to a folder you already use, is checked first, and is printed.
- **Pictures follow the same setting there.** Under **Same service only** none goes before the window has shown its line. A picture given with `--attach` can go without a prompt, with the same careful request, but not to a paired machine: from here nobody can see whether the file there is a picture.
- **The auto-switch works there too,** but after an update from 1.4.0 only once the window has shown its line. The output names the agent it switched from.
- **A dry run can still send your text.** `--dry-run` launches nothing and pays for no rewrite unless you add `--rewrite`. But with a System One router turned on in Settings, the blanked draft goes to that router, because its answer is part of the plan.
- **Your prompt is an argument.** Typed on the command line, it can be seen in the process list and may stay in your shell's history. Give it on standard input with `-` to avoid the first step; it is still handed to Herdr and to the agent as an argument.
- **Whoever can run it can launch.** Any program running as you can start an agent with it, as it can with Herdr's own command line. It adds no permission and asks for none.
- **The printed output holds paths.** `--json` names the folder and the space. The prompt itself is printed by `--dry-run` only. A real launch leaves out the tab's title too, and the name of a space that was named from the prompt, and an error about an unknown option names its first word only.

## Undo

For 8 seconds after a launch, a pill in the corner offers **Undo**. It closes the session and brings back your text, files and picks.

- **It closes only what that launch opened.** The tab must be new, in the right space, with the exact title, and the only one that fits. Otherwise there is no Undo. A new space is closed only while it holds that one tab.
- **It does not undo work.** Files the agent already changed stay changed. What was sent to a model stays sent, and the launch keeps its line in History.
- **Your text waits in memory,** in the pill, and goes back to the dialog as an unsent draft.

## Launching

- Your text reaches the agent as one argument. ZeroShot never builds a shell command from it.
- ZeroShot adds no skip-permissions flag unless you turn YOLO on. If your own Herdr launch line for an agent already has one, the session starts with it whatever the switch says, and Settings names that agent. Settings knows [four such flags](docs/reference.md#every-program-it-runs); another one in a custom launch line is not announced.
- Tab titles lose control characters, text-direction marks, line breaks and leading dashes. Place names on screen lose the same and are shortened in the middle, so both ends stay readable.
- A project's `.env` is never read.

## Tried where

Built, used and tested on a Mac. Nothing has been run on Windows. Linux gets the automated tests only. No remote machine has been tried: the folder steps for one ran against a stand-in.

## The review

Before 1.1.0 the project attacked its own code in four rounds. The learning added in 1.2.0, the changes of 1.3.0, the quota and Clef routing upgrades of 1.4.0, the auto-switch, saving and command line of 1.5.0, and the pictures of 1.6.0 were reviewed as plans and diffs first, and their rules are D38 and after. 1,905 tests hold those rules, and 1,304 non-equivalent bugs planted one at a time check the tests: every one is caught. [Every finding, by number, and where it stands](docs/security-review.md). [The rules made from them](docs/decisions.md).
