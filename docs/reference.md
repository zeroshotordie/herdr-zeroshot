# ZeroShot reference

Everything the [README](../README.md) leaves out. Paths are under `~/.config/herdr-app` unless they start with `~`.

## The dialog

| Control | What it does |
|---|---|
| Text box | Your idea. Enter launches, Shift+Enter adds a line. |
| Target (top left) | The space, folder or paired machine the session opens in. When Auto moved it to the place your draft starts with, the pill shows the place with an "auto" mark, its parent folder too when two places share a name, and "new space" when the place has no open space. A place with a nickname is shown by the nickname. Long names are shortened in the middle. |
| Agent, Model, Effort | Leave on Auto, or pick. What you pick is never overridden. |
| Translate / Raw / Jev QA | Translate rewrites rough text first. Raw launches your words as typed. Jev QA also has Jev check the rewrite, and needs Jev on. |
| Paperclip | Attach up to 8 files. You can also drop files in or paste a screenshot. |
| Gear | Settings and the launch history. The Learning card is in Settings. |
| Launch | Starts the session. When Auto moved the target it reads "Launch in" and the place, so you see where work will open without looking at the top left. Enter launches into the place that was on screen. |
| Footer | Line one says what would launch: mode, agent, model, effort. A second short line appears only when learning has something to say: "Your usual for large fixes", or "your usual … is not available". Its tooltip says what ZeroShot would have picked. A click on it opens the Learning card. |
| Strip above the text box | Asks once whether ZeroShot may learn: "ZeroShot can learn which folders you work in and which agent, model and effort you usually pick, so Auto fits you. It saves this in a file on this computer, sends none of it anywhere, and you can forget it in Settings." **Choose what to learn** opens the card and turns nothing on. **No thanks** hides it for good; it is in Settings if you change your mind. It shows only when the dialog opens, never over another notice, and until you press one of the two. |

**Shortcut.** `⌘I` on a Mac. On Linux and Windows add this line to `keys.json` yourself, under `global`: `"ctrl-shift-i": "mod.open:zeroshot"`. That has not been tried: nothing has been run on Windows. The dialog is also in Herdr's command palette as ZeroShot.

**Setting words.** "max effort", "use codex" or "orchestrator" steer the pick only among the first six or the last six words of what you typed. In the middle of a pasted document they change nothing; a paste that itself starts or ends with such words still steers. They are read from what you typed, never from the rewrite.

**It will not launch** text with no letter or digit in it.

**Long text.** Only about the first 16,000 characters go to the rewrite and to Jev. Under a longer text the dialog says: "Long text: only about the first 16,000 characters go to the rewrite step and cloud routing, so put your request first. The rest is sent nowhere but to the agent you start." A text over that length that opens with one unbroken run, with no space in it, is not sent at all, because a cut inside it could split a secret: no rewrite program is started and Jev is not asked. It launches as typed, the plan is made on your machine, and the toast says "Not rewritten (sent as typed): none of this text can be sent safely for a rewrite. Put your request first, ahead of any long stretch without a space". The prompt handed to the agent is cut at 64 KB, and the toast then says the rest was not sent. Attach long logs as files.

**The plan for a long text.** For a text longer than about 8,000 characters, the plan (which agent, how much effort, one agent or a team) is made from the first and the last 4,000 characters. A request typed between two pastes is not read for the plan, with the rewrite on or off, so put your request first. The text itself still goes to the agent, request included. That is the local router. With Jev on, Jev reads about the first 16,000 characters.

**Other languages.** The local router reads English best. The same large request written in Japanese, Chinese, Korean or Arabic can get one agent and a lower effort where the English gets a team. What you pick in the dialog is never overridden, so pick the agent, model and effort yourself.

## Learning

Off until you turn it on. Two switches in Settings, in the card "Learning: what ZeroShot remembers": Places and Habits. With both off ZeroShot behaves as 1.1.0 did, with one difference under [Tab names](#tab-names). Not on Windows yet: there the card says so and has no switches.

What is learned stays in one file on this computer, `data/zeroshot/learned.json`, and is used on this computer. No model takes part in learning or in matching a place. The rewrite and Jev get exactly what they get with learning off.

### Places

A place is a folder on this computer. It is saved by its real path, with its name, any nicknames you gave it, whether you ticked it, and the month you last used it.

A folder becomes a place in two ways only:

- **A launch.** With Places on, a launch through ZeroShot went ahead, and either you chose the target by hand in the target list or the folder is its space's root folder. A launch that only inherited a deeper folder from a pane saves nothing.
- **A tick.** "Add open spaces" in the card shows the spaces open on this computer as a checklist with nothing ticked. Only the ones you tick are saved.

An open space is not a place until one of those happens. Nothing is read from pane titles, tab names or terminal contents, and no folder is listed or scanned.

- **Needs your tick.** Your home folder itself, a temporary folder, the downloads folder and a hidden folder (a name starting with a dot, anywhere below home) are not trusted from a launch alone. Such a place is kept, marked "needs your tick", and Auto never uses it until you tick it.
- **Remove and Never use.** Remove takes a place away; launching there again may save it again. Never use keeps the path as blocked: it is not saved, ticked or picked again. To undo it, open "Show 2 folders never used" in the card and press **Allow again**: the folder may then be saved by a launch or a tick like any other.
- **How many, how long.** At most 300 places. When the list is full, the unticked place used longest ago makes room. A ticked place is never dropped silently: if all 300 are ticked, the new one is not saved and the card says so. An unticked place not used for more than 13 months is dropped. A ticked one that old is kept and marked "not used for over a year", and Auto stops using it until you tick it again or remove it.
- **This computer only.** A launch on a paired machine saves no place, and while the target is on a paired machine Auto moves nothing.

### Naming a place so Auto moves

Start the draft with the place. Auto moves the target only then. Naming a place later in the draft does nothing yet.

| You type | What happens |
|---|---|
| `kestrel: fix the build` or `kestrel - fix the build` | Moves. The name, then a colon, or a dash with a space on both sides. |
| `in kestrel, fix the build` or `switch to kestrel and fix the build` | Moves. A cue, then the name: in, into, inside or within, then optionally the, my or our. Also "work on", "working on", "go to", "switch to" and "move to". Mind the comma: with a cue on one side only, a comma, a colon, a dash with a space on both sides, "and" or "then" has to follow, or nothing more at all. |
| `the kestrel repo: fix the build` | Moves. The name, then a cue: repo, repository, project, folder, app, site, codebase, space or directory. The same marks or words have to follow. |
| `in the kestrel repo fix the build` | Moves. With a cue on both sides nothing has to follow. |
| `birdhouse: fix the build`, with "birdhouse" a nickname of kestrel | Moves. A nickname works in each of these forms. |
| `in kestrel fix the build`, `the kestrel repo needs a lint pass` or `switch to vite for faster reloads`, with a folder called vite | Does nothing yet. There is one cue, and the sentence runs on, so the name may be part of what is said. |
| `fix the build in kestrel` or `Hi, in the kestrel repo there is a bug` | Does nothing yet. The place is not first. |
| `- kestrel: fix the build` | Does nothing yet. Even a bullet, a heading mark, a bracket or a quotation mark before the place counts as something before it. Spaces and empty lines do not. |
| `birdhouse needs a new roof` or `kestrel, fix the build` | Does nothing yet. The name is first, but no cue, colon or dash goes with it. |
| `kestrel: do not touch this week` or `kestrel - skip for this sprint` | Stays. One of the three words after the place says to leave it: not, never, no, without, ignore, skip, leave, avoid and the like, "hands off", "out of scope", "on hold", "last week" and the like, or "here" and "this repo". |
| `kestrel: copy the header from marigold` | Stays. Another of your places is named somewhere in the draft, on any line, and ZeroShot does not guess between two. |
| `in kestrel's demo, the menu is slow` or `work on kestrel? we froze that` | Does nothing yet. The first is about something of kestrel's, the second is a question about it. |
| `in web, fix the header`, with a folder called web | Stays. A common folder word such as web, app or docs moves only with a cue on both sides: "in the web project". So does a name made only of such words, like `web-app`, and any word ZeroShot reads as an agent, a model or an effort. `my-app` is a name of your own and moves like any other. |

- **One click instead.** When a draft does nothing, pick the place in the target list. That is a missed move. The rules are this strict because the other mistake, a session in the wrong folder, costs more.
- **A request that starts with a no stays too.** "kestrel: login doesn't work" has a no in its first three words, so it moves nothing. "kestrel: fix the login, it doesn't work" moves.
- **How far it reads.** The place has to be at the very start. For another place, ZeroShot reads the whole draft, up to the 64 KB an agent can be sent, quotes and code included. Names inside links, paths and email addresses do not count. A very long draft full of words that begin like your places' names is too much to check in time, so it stays.
- **Whole words.** A name is matched as whole words. Capitals, dashes, underscores and spaces do not matter: `my-app`, `my_app`, `myApp` and "my app" are one name. A trailing "'s" is dropped. A name inside a link, a path, an email address or a longer unbroken word does not count, so text written without spaces between words moves nothing. A name must have at least two letters or digits. Misspelled or mis-heard names are not matched.
- **English first.** The cues are English only. Names are read Latin-first: accents and marks that other scripts need are dropped before matching. In another language, start with the name or a nickname and a colon.
- **Nicknames.** One line, 3 to 40 characters, not a common word, and not another place's name or nickname. Settings refuses the rest and says why. If you later save a folder whose name is that nickname, the word names two places, so it moves nothing until you change one. A nickname is never written into a tab name, a prompt or anything an agent receives.
- **Work about a project opens in it.** "lantern: write the status email" opens in lantern unless you pick another target. "maya: can you look at this" opens in maya when you have a folder of that name: ZeroShot cannot tell it from the person. The **Launch** button says so.
- **Picking a target yourself is a hand pick.** Auto then leaves the place alone until **Reset**. Opening the list and closing it without choosing is not a pick.

Before a launch into a place Auto picked, ZeroShot checks that the folder is still there and is still the folder it saved. If not, nothing launches, the dialog says the place is gone, and your draft is kept. The check has two seconds. While it runs a second Enter does nothing and Esc cancels.

ZeroShot does not guess a place you did not name.

### Habits

A habit is a pick you made by hand on three different days running for one kind of job: an agent, a model or an effort.

- **Kind of job.** An area (interface, back end, fixing, tests, research, pictures, writing or general) and a size (small, medium or large), read from your draft on your machine, the same with Jev on or off. No habit forms or applies for "general". The reading is English-first: text in another language mostly reads as general, so there choose the agent Auto starts from instead.
- **A hand pick** is a click on a value in the dialog, the value Auto already shows included. Clicking a model picks that model and its agent. A typed setting word counts when it decided the value that launched.
- **Forming.** The same value by hand on three different days running, counted at most once a day. Six retries in one afternoon form nothing. A launch where Auto chose and you left it alone clears the count, so a few scattered overrides form nothing.
- **Ending.** Two hand picks running against a habit end it, the same day included.
- **Lapsing.** Each launch where the habit chose and you left it alone confirms it. A habit not confirmed for 180 days is no longer followed, and its row in the card says so. It is cleared from the file on the second day a launch finds it that old.
- **Per agent.** A model habit belongs to one agent. With one agent installed there are no agent habits, only model and effort.
- **The order, for each part:** your hand pick; typed setting words; for the model, your own model pin in Settings, for the size of work the pin is for; the habit for this kind of job; the agent Auto starts from; the built-in rules. An effort habit is lowered to what the model takes.
- **Not available.** A habit whose agent is missing or signed out, or whose model is no longer offered, is skipped for that launch, and the footer says "your usual … is not available".
- **The agent Auto starts from.** Turning Habits on asks "Until it learns my picks, Auto starts from:" with one button for each agent that is installed and signed in, and one for "ZeroShot's suggestions". Nothing is preselected, and with one agent the question is skipped. Until you answer, and with "ZeroShot's suggestions", Auto follows the built-in rules exactly as before. With an agent chosen, Auto uses it unless a hand pick, typed words or a habit says otherwise, and a team lead's helpers are that agent, with another signed-in agent as reviewer. Model and effort still follow the size of the job. You can change the answer in the same card.
- **Never touched by a habit or by that agent:** YOLO, who does the rewrite, the rewrite's own model and effort, and anything sent to the rewrite or to Jev. Who rewrites is its own setting. Picking an agent by hand still means that agent's company rewrites or nobody does, as before.
- **Frozen at Enter.** The kind of job and what a habit chose are the ones on screen when you press Enter. Nothing the rewrite or Jev says afterwards changes them.
- **A session counts as started when Herdr accepts the launch.** An agent that fails a moment later still counts for that day, and so does a pick you abandon seconds after launch, once.

There is no "do not learn from this launch" control. To pause, turn the Habits switch off and choose "Keep what it learned".

### The card

Settings, "Learning: what ZeroShot remembers". Until a switch is on, its first line reads "Learning is off".

- **The lists are folded:** "Show 12 places", "Show 3 habits", "Show 2 folders never used", 50 rows at a time. A pick on its way, or a habit too old to follow, is counted as a "saved pick", not as a habit. Names show without full paths until you open a row. Rows with the same name show their parent folder. A place whose folder is gone is marked "missing".
- **Each place:** nickname, Remove, Never use. **Each habit,** worded as your own picks, for example "Large fixes: you picked Codex, high effort, 3 days running", with Remove. Removing a habit clears its count too, so it starts again from nothing.
- **Each folder never used:** its name, the folder that holds it, and **Allow again**.
- **Turning a switch off** asks "Keep what it learned" or "Forget it". Forget it for Places clears the places and keeps the Never use list. Forget it for Habits clears the habits and keeps the agent Auto starts from.
- **Turning a switch on** when the file already holds something asks "Keep what it learned before" or "Start fresh", with the count.
- **A save that fails** is shown where it happened. It never fails or delays a launch.
- **Forget everything** is the last control in the card, below the lists. It names what will be lost, asks once more in place, deletes `learned.json` and turns both switches off. The agent Auto starts from is a setting and stays; the question says so when you chose one. It removes the file from this computer, not from backups.
- **A file it cannot trust** (a link, a folder, a file reached through a linked data folder, damaged, too large, or written by a newer version) is treated as empty and left untouched. Learning pauses, with a note in the card, until you press Forget. Forget removes a plain file only and reports anything else.

### Whose yes it is

Your yes is saved in the settings with this account's real home folder and the version of the wording you agreed to. A settings file from another account counts as not agreed: the learned file is not read, the card says it was learned elsewhere, and Forget is offered. With no yes to the current wording, no program is run for learning and the file is not read either. A later release that saves anything more asks again first. If you go back to 1.1.0 and save Settings there, the switches are dropped, and learning starts off when you come forward again.

### Limits

- The file is plain text. Anyone using your account can read it, and backup and sync tools may copy it.
- Any program running as you, another mod included, can change the file, or swap a folder during a long rewrite. ZeroShot checks the file's shape, not who wrote it. That is why the **Launch** button always says where work will open.
- One login is one person. ZeroShot cannot tell family members sharing an account apart.
- Two computers with the same account name that share one synced settings folder share the choice and the file.
- When you share your screen, the header shows the place work will open in. Give a place a nickname and the nickname is shown instead of the folder name.
- The agent you launch runs in the folder it opens in and can see it.
- Naming a place can change a job's size, because its name and the words around it are part of your text. So a habit that formed on drafts without a place may not apply when you name one.
- The agent Auto starts from is a setting, not something learned. It stays after **Forget everything**. You can change it while Habits is on.
- A folder you launched into once by a slip of the hand is a place until you remove it.
- A habit for an agent you uninstalled comes back if the agent returns within 180 days.
- The strip that asks can show the very first time you open the dialog.

### Tab names

For everyone, learning on or off: a tab title that would repeat one already open in that space, ignoring case, gains " (2)", " (3)" and so on. The title is shortened first so that title and number fit in 48 characters.

## What is sent, to whom, when

### The rewrite (Translate)

- **When:** after you press Enter, and only if the text is rough. A short clear ask, a pasted error trace or a written spec skips the rewrite and launches as typed.
- **To whom:** Claude Code or Pi, through its own command-line program: the agent you picked. With the agent on Auto, the first of the two that is installed and not signed out. One rewrite program per launch, never two: if it fails or runs out of time the other is not tried, and your text launches as typed with the reason in the toast. Nothing else does the rewrite. With Pi, which company gets the text depends on the model Pi is set to use.
- **Your choice in Settings:** the row `Who does the rewrite`. `Same as the agent` is the default; the others are models of Claude Code and Pi. It applies whatever agent you pick.
- **Antigravity never does the rewrite:** in Antigravity 1.6.1 we found no way to run it without tools or without it keeping a copy of your text.
- **Any agent but Claude Code or Pi picked, and no choice made in Settings:** no rewrite. Nothing switches to another company's model without that choice.
- **When there is no rewrite**, the text launches as typed and the toast says why, for example "Not rewritten (sent as typed): Antigravity cannot do the rewrite: in Settings, choose Claude Code or Pi for the rewrite".
- **What:** your text, the names of attached files, and four lines about the setup: that it runs in Herdr, which agents are ready, whether Jev is on, and a first guess of the mode. Not the files' contents or paths, not the space name, not the folder name, and nothing ZeroShot learned: that first guess is made as if nothing had been learned.
- **Where it runs:** in a new empty folder inside `~/.zeroshot-rewrite/`, not in the folder you launch into and never in a shared temporary folder. Launch into your home folder itself, or one above it, and the new folder is inside that. `~/.zeroshot-rewrite/` is set to mode 700 on every run, and your home is looked up in the account database, never read from `HOME`, `TMPDIR` or another variable. Afterwards the new folder is removed if it is still empty; only an empty folder is ever removed. There is no rewrite when your home is writable by other accounts, when your account name has a character other than an unaccented letter, a digit, `.`, `_`, `@` or `-`, when `~/.zeroshot-rewrite` is a link or a file, when making the folder takes more than 5 seconds, or when the path that comes back does not have exactly that shape. The toast names the cause, except for the account name and the path's shape: there it says only "could not make an empty folder to run the rewrite in". For a remote machine the same steps run on that machine; that has only been run against a stand-in.
- **How long:** the whole rewrite has 75 seconds: making its folder, the rewrite program and the Jev QA round share that time, and ZeroShot keeps the time itself. When it is over, the launch goes ahead: with the rewrite if one came back, otherwise with your text as typed. ZeroShot cannot stop a program. If Herdr does not stop it either, the program runs on in the background and its answer is thrown away; the launch does not wait for it. With Jev on, routing is a separate step before and after the rewrite, and each time it waits up to 10 seconds for the service, so a launch can take up to about 100 seconds in the worst case.
- **If it fails or no rewrite comes back in time**, your text launches as typed and the toast says "Not rewritten (sent as typed)". Nothing the program printed goes into the agent's prompt.
- **How each program is started.** The model and effort, the instructions and your text follow. A flag is a request to that program, not proof of what it does.
  - `claude --print --no-session-persistence --tools "" --safe-mode --setting-sources user`
  - `pi --no-tools --no-mcp --no-extensions --no-skills --no-context-files --no-session -p`
- **Claude Code:** `--safe-mode --setting-sources user` leaves the project's settings, hooks, tool servers and instruction files unread and keeps your sign-in. A Claude Code older than 2.1.169 does not know `--safe-mode`, so it cannot do the rewrite: your text launches as typed, on Auto too.
- **Meanwhile neither program has tools.** Asked in a test to write a file, neither could, and neither left your text on disk (Claude Code 2.1.358 and Pi 1.10.0, on a Mac). Codex returns when it has passed the same tests.
- **Not an operating-system sandbox.** Each program still runs as you, signed in as you.

### Jev (TypeSafe's router)

Off until you turn it on in Settings, next to a line that says your draft is sent as you type. A key in your shell files never turns it on. If the dialog opens and finds no key, Jev switches itself off and stays off until you turn it on again.

While on, your draft goes to `https://api.typesafe.ai/v1/systemone` each time you stop typing, and once more after a rewrite, together with the rewritten text. Jev QA sends the rewritten text there for a check.

Jev's reply is checked before it is used. An empty or out-of-range reply is dropped, the pick is made on your machine, and the toast warns.

The key is `TYPESAFE_API_KEY` or `JEV_TYPESAFE_API_KEY`. ZeroShot looks for it in `.env`, `~/.env`, `~/.zshrc`, `~/.zprofile`, `~/.bashrc`, `~/.config/fish/config.fish`, then your login shell. It never reads a project's `.env`.

### Blanked before sending

Best effort, by shape. Anything not on this list is sent as typed.

- Keys with a known start: `sk-`, `sk_live_`, `sk_test_`, `rk_live_`, `rk_test_`, `ghp_` and its siblings, `github_pat_`, `ts_`, `AIza`, `AKIA`, `ASIA`, `xoxb-` and its siblings, `npm_`, `SG.`, `hf_`, and Twilio ids
- JWTs and private key blocks
- `Authorization` headers and `Bearer` tokens
- The password inside a web address such as `postgres://user:password@host`
- The value given to a name ending in password, passphrase, secret, token or key: `DB_PASS=…`, `"client_secret": "…"`, `apiKey = "…"`, `AccountKey=…`
- A password glued to `-p` in a `mysql` command, and "the password is …" in a sentence
- A wallet recovery phrase, when the text calls it one
- Card numbers, and the digits after `cvc` or `cvv`
- Your home folder path, shortened to `~`

Known to get through:

- a password that is a plain word with no digit, written bare after a lower-case name, as in `password=hunter`
- a password after a flag: `--password …`, `curl -u user:password`
- a quoted passphrase with spaces in it
- a recovery phrase the text does not call one
- a random-looking string with no name in front and no known start

It also blanks some values that are not secrets, such as `CACHE_KEY=users-list`. Past about the first 16,000 characters nothing is blanked, because nothing past them is sent to the rewrite or to Jev.

### Never sent by ZeroShot

File contents, full paths, space and folder names, your launch history.

Anything it learned: your places, their paths and nicknames, your habits, the agent Auto starts from, and the learned file itself. "Sends none of it" covers what is learned. What you type still goes to the rewrite as before, project names you typed included.

The agent you launch gets your prompt and the full paths of attached files. No nickname or learned note is written into that prompt. The agent runs in the folder it opens in and can see it. That is the agent's own doing from there on.

## Every program it runs

| Program | Why | When |
|---|---|---|
| `claude auth status`, `codex login status`, `agy models`, `pi --list-models` | Which agents are signed in, and their models | When the dialog opens, for installed agents only |
| `claude --print`, `pi -p` | The rewrite | On Enter, when a rewrite is needed |
| `sh`, which runs `id`, `find`, `mkdir`, `chmod`, `rmdir` and `mktemp`; then `rmdir`. On Windows `powershell` for both | Makes the rewrite's new empty folder inside `~/.zeroshot-rewrite/`, clears empty ones older than a day, and removes the new one afterwards | Around each rewrite |
| `claude auth login`, `agy login`, `codex login` | Sign in, in a new tab | Only when you click Sign in |
| The agent itself | Your session, in a new tab or space | On launch |
| `mkdir`, or `cmd` on Windows | Makes its data folder | First save |
| `chmod` | Sets its data folder and its settings, draft, history and learned files readable by you alone. Not on Windows | When the dialog opens and after a write that makes a file |
| `osascript`, `wl-paste`, `xclip` or `powershell` | Saves a pasted screenshot | When you paste an image |
| `find` or `powershell` | Deletes pasted screenshots older than 7 days | When the dialog opens or you paste an image |
| `sh` or `powershell` | Checks a saved draft's screenshots still exist; looks for the Jev key in your login shell | When the dialog opens |
| `sh` | Finds real paths: of your home, the temporary folders and the folder that holds your downloads folder every time, and of the folders in question (the target and the open spaces, a launch's folder and its space's root, the spaces you ticked, or the places in the list). The folder travels as an argument, never inside the script, and none of your text goes with it | With Places or Habits on: when the dialog opens, and after each launch, which it never delays. Also when you turn a switch on, add ticked spaces or unfold the list of places, and when you open Settings while a yes is saved, even with both switches off |
| `sh` | The last check: the folder of a place Auto picked is still there and is still the one saved. Two seconds at most | On Enter, only when Auto moved the target |
| `sh`, which runs `rm` for **Forget everything** only | Confirms that `data/zeroshot/learned.json` is a plain file, and that neither it nor the folder that holds it is a link. For **Forget everything** it then removes that one file | Before the file is read: when the dialog opens with a switch on, when you open Settings while a yes is saved, and when you turn a switch on. Before every write to it, and on **Forget everything** |

The Windows commands in this table are written, not tried: nothing has been run on Windows.

ZeroShot adds no skip-permissions flag to a session unless you turn YOLO on in Settings. If your own Herdr launch line for an agent already carries one, the session starts with it whatever the switch says, and Settings names that agent. It knows four: `--dangerously-skip-permissions`, `--dangerously-bypass-approvals-and-sandbox`, `--yolo` and `--permission-mode bypassPermissions`. Any other in a custom launch line is not announced.

## Every file it touches

| Path | What | Kept until |
|---|---|---|
| `mods/zeroshot/` | The mod | You remove it |
| `keys.json` | One line: the shortcut | You remove it |
| `zeroshot.json` | Your settings | You remove it |
| `data/zeroshot/draft.json` | Unsent text and attachment paths | Launch, closing the dialog empty, or 24 hours |
| `data/zeroshot/history.jsonl` | Last 500 launches: time, which router answered, how long it took, its scores, one agent or a team, agent, model, effort, what you overrode. Never text, paths or titles | You remove it |
| `data/zeroshot/pasted/` | Pasted screenshots | 7 days |
| `data/zeroshot/learned.json` | Only with learning on. Places (real path, name, nicknames, ticked or not, month last used), the Never use list, one short state for each kind of job and part (the value being tried, days running, the habit, two dates), and the day it was last written. Never draft text, a log of launches or a time of day. With only Habits on it holds no folder names or paths | **Forget everything**, or you remove it. Single lines go by Remove, an unticked place after 13 months unused, a habit after 180 days unconfirmed |
| `shared.json`, eight entries: `zeroshot.draft.v1`, `zeroshot.known-agents.v1`, `zeroshot.discovery.v2`, `zeroshot.request.v1`, `zeroshot.runner-job.v2`, `zeroshot.runner-win.v2`, `zeroshot.job-status.v1`, `zeroshot.worker-heartbeat.v1` | The unsent draft, which agents and models were found, and short-lived launch bookkeeping | Same as the draft; the rest is overwritten |

Outside `~/.config/herdr-app`: `~/.zeroshot-rewrite/`. Each rewrite gets a new empty folder in it, named `rewrite.` and 12 characters, removed when the rewrite ends if it is still empty. An empty one left by a stopped run is removed after a day, when the next rewrite starts. On Windows the code uses `%LOCALAPPDATA%\.zeroshot-rewrite\` and does no such clearing; nothing of this has been run on Windows.

Read only: the key files listed under Jev. On Linux `~/.config/user-dirs.dirs`, to find the downloads folder, every time learning looks up real paths, with Habits on alone too (the table of programs above says when). Folders are never listed: for a place, only the real path of the folder itself is looked up.

The data folder and the settings, draft, history and learned files are set readable by you alone. The data folder is made so before the learned file is first created. The code skips this on Windows, where nothing has been run.

## Settings file

`zeroshot.json`. Settings writes it; you can edit it by hand.

```json
{
  "defaultLaunchMode": "translate",
  "translatorEffort": "medium",
  "focusOnLaunch": true,
  "yolo": false,
  "jevEnabled": false,
  "jevConsent": false,
  "authBypass": false,
  "slots": { "translator": "auto", "deep": "auto", "balanced": "auto", "fast": "auto" },
  "extraModels": [],
  "learnPlaces": false,
  "learnHabits": false,
  "learnStart": null,
  "learnStamp": null,
  "learnAsked": false,
  "learnForgotAt": 0
}
```

- `defaultLaunchMode`: `translate`, `raw` or `jev_qa`.
- `translatorEffort`: how hard the rewrite thinks. `low`, `medium`, `high` or `xhigh`.
- `jevEnabled`, `jevConsent`: Jev is on only when both are `true`. Settings sets `jevConsent` the one time you say yes to your draft being sent as you type. When no key is found, ZeroShot sets `jevEnabled` back to `false`.
- `authBypass`: set by Test & Continue, for agents signed in with an API key instead of a login.
- `slots`: pin a model for a job. `translator` is the `Who does the rewrite` row: `auto` means same as the agent, otherwise a Claude Code or Pi model such as `claude:opus`; a value naming any other agent is read as `auto`. `deep` takes hard tasks and team leads, `balanced` everyday work, `fast` small fixes; write `claude:opus` or just a model name.
- `learnPlaces`, `learnHabits`: the two learning switches. A switch counts only while it is `true` and `learnStamp` matches this account and the current wording.
- `learnStart`: the agent Auto starts from. `null` means not answered yet, `"builtin"` means ZeroShot's suggestions, otherwise an agent's id such as `"codex"`.
- `learnStamp`: whose yes it is: `null`, or `{ "home": … , "wording": 1 }` with this account's real home folder and the version of the wording agreed to.
- `learnAsked`: `true` once you pressed either button of the strip, so it asks once.
- `learnForgotAt`: when you last pressed Forget or turned a switch off, in milliseconds. A launch that started earlier saves nothing afterwards.
- What was learned is not in this file: it is in `data/zeroshot/learned.json`.
- `extraModels`: models ZeroShot does not know yet, for example `{ "id": "my-new-model", "harness": "claude", "label": "My Model", "tier": "flagship", "efforts": ["low", "medium", "high"] }`.

## Install by hand

1. Get the release: `git clone --depth 1 --branch v1.2.0 https://github.com/zeroshotordie/herdr-zeroshot`
2. Copy its `mods/zeroshot/` folder into `~/.config/herdr-app/mods/`.
3. Add the shortcut line from its `keys.json` to yours, under `global`: `"cmd-i": "mod.open:zeroshot"`.

Herdr picks up both without a restart.

## Remove it

Delete, under `~/.config/herdr-app`:

1. `mods/zeroshot/`
2. the `mod.open:zeroshot` line in `keys.json`
3. `zeroshot.json`
4. `data/zeroshot/`, which holds the learned file too
5. every entry starting `zeroshot.` in `shared.json`

And outside it:

6. `~/.zeroshot-rewrite/`
7. the same folder on a paired machine, if you ever launched into one

That is every place it wrote.

To remove only what it learned, press **Forget everything** in Settings. Backups and sync tools may still hold a copy of the file.

## Not tried yet

Built, used and tested on a Mac.

- **Windows:** nothing has been run there. Every Windows command on this page is written, not tried. Learning is not offered there.
- **Linux:** the automated tests only. The dialog has not been opened there, and finding the downloads folder from `user-dirs.dirs` has not been tried on a real one.
- **A remote machine:** not tried. The folder steps for one ran against a stand-in.

## Releases

Install by tag. `v1.2.0` is current. 1.0.0 and 1.0.1 are withdrawn: if you installed either, update to 1.2.0. What changed in each: [CHANGELOG.md](../CHANGELOG.md). What the review before 1.1.0 found, by number: [security-review.md](security-review.md). The rules made from it: [decisions.md](decisions.md).

## Development

The mod has no dependencies and no build step. Checking it needs Node 22 or newer for the tests, 24 or newer for every check. The commands and the rules for a change are in [CONTRIBUTING.md](../CONTRIBUTING.md).

`npm run test:engine` runs the parts of the mod that do not talk to Herdr inside Herdr's own engine, and eight whole launches, from the dialog's hand-over to the toast. It fails when one of them starts a different program, opens a different tab or space, shows a different toast or writes a different History line than the same launch does in Node. Herdr's own calls are stood in for there: no program really starts and no tab really opens.

```bash
npm test                                             # the tests, offline
node scripts/rebrand.mjs --check                     # names agree everywhere
node scripts/rebrand.mjs my-slug "My Name" --dry-run # what a rename would change
```
