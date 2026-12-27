# ZeroShot reference

Everything the [README](../README.md) leaves out. Paths are under `~/.config/herdr-app` unless they start with `~`.

## The dialog

| Control | What it does |
|---|---|
| Text box | Your idea. Enter launches, Shift+Enter adds a line. |
| Target (top left) | The space, folder or paired machine the session opens in. |
| Agent, Model, Effort | Leave on Auto, or pick. What you pick is never overridden. |
| Translate / Raw / Jev QA | Translate rewrites rough text first. Raw launches your words as typed. Jev QA also has Jev check the rewrite, and needs Jev on. |
| Paperclip | Attach up to 8 files. You can also drop files in or paste a screenshot. |
| Gear | Settings and the launch history. |

**Shortcut.** `⌘I` on a Mac. On Linux and Windows add this line to `keys.json` yourself, under `global`: `"ctrl-shift-i": "mod.open:zeroshot"`. That has not been tried: nothing has been run on Windows. The dialog is also in Herdr's command palette as ZeroShot.

**Setting words.** "max effort", "use codex" or "orchestrator" steer the pick only among the first six or the last six words of what you typed. In the middle of a pasted document they change nothing; a paste that itself starts or ends with such words still steers. They are read from what you typed, never from the rewrite.

**It will not launch** text with no letter or digit in it.

**Long text.** Only about the first 16,000 characters go to the rewrite and to Jev. Under a longer text the dialog says: "Long text: only about the first 16,000 characters go to the rewrite step and cloud routing, so put your request first. The rest is sent nowhere but to the agent you start." A text over that length that opens with one unbroken run, with no space in it, is not sent at all, because a cut inside it could split a secret: no rewrite program is started and Jev is not asked. It launches as typed, the plan is made on your machine, and the toast says "Not rewritten (sent as typed): none of this text can be sent safely for a rewrite. Put your request first, ahead of any long stretch without a space". The prompt handed to the agent is cut at 64 KB, and the toast then says the rest was not sent. Attach long logs as files.

**The plan for a long text.** For a text longer than about 8,000 characters, the plan (which agent, how much effort, one agent or a team) is made from the first and the last 4,000 characters. A request typed between two pastes is not read for the plan, with the rewrite on or off, so put your request first. The text itself still goes to the agent, request included. That is the local router. With Jev on, Jev reads about the first 16,000 characters.

**Other languages.** The local router reads English best. The same large request written in Japanese, Chinese, Korean or Arabic can get one agent and a lower effort where the English gets a team. What you pick in the dialog is never overridden, so pick the agent, model and effort yourself.

## What is sent, to whom, when

### The rewrite (Translate)

- **When:** after you press Enter, and only if the text is rough. A short clear ask, a pasted error trace or a written spec skips the rewrite and launches as typed.
- **To whom:** Claude Code or Pi, through its own command-line program: the agent you picked. With the agent on Auto, the first of the two that is installed and not signed out. One rewrite program per launch, never two: if it fails or runs out of time the other is not tried, and your text launches as typed with the reason in the toast. Nothing else does the rewrite. With Pi, which company gets the text depends on the model Pi is set to use.
- **Your choice in Settings:** the row `Who does the rewrite`. `Same as the agent` is the default; the others are models of Claude Code and Pi. It applies whatever agent you pick.
- **Antigravity never does the rewrite:** in Antigravity 1.6.1 we found no way to run it without tools or without it keeping a copy of your text.
- **Any agent but Claude Code or Pi picked, and no choice made in Settings:** no rewrite. Nothing switches to another company's model without that choice.
- **When there is no rewrite**, the text launches as typed and the toast says why, for example "Not rewritten (sent as typed): Antigravity cannot do the rewrite: in Settings, choose Claude Code or Pi for the rewrite".
- **What:** your text, the names of attached files, and four lines about the setup: that it runs in Herdr, which agents are ready, whether Jev is on, and a first guess of the mode. Not the files' contents or paths, not the space name, not the folder name.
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

The agent you launch gets your prompt and the full paths of attached files. That is the agent's own doing from there on.

## Every program it runs

| Program | Why | When |
|---|---|---|
| `claude auth status`, `codex login status`, `agy models`, `pi --list-models` | Which agents are signed in, and their models | When the dialog opens, for installed agents only |
| `claude --print`, `pi -p` | The rewrite | On Enter, when a rewrite is needed |
| `sh`, which runs `id`, `find`, `mkdir`, `chmod`, `rmdir` and `mktemp`; then `rmdir`. On Windows `powershell` for both | Makes the rewrite's new empty folder inside `~/.zeroshot-rewrite/`, clears empty ones older than a day, and removes the new one afterwards | Around each rewrite |
| `claude auth login`, `agy login`, `codex login` | Sign in, in a new tab | Only when you click Sign in |
| The agent itself | Your session, in a new tab or space | On launch |
| `mkdir`, or `cmd` on Windows | Makes its data folder | First save |
| `chmod` | Sets its data folder and its settings, draft and history files readable by you alone. Not on Windows | When the dialog opens and after a write that makes a file |
| `osascript`, `wl-paste`, `xclip` or `powershell` | Saves a pasted screenshot | When you paste an image |
| `find` or `powershell` | Deletes pasted screenshots older than 7 days | When the dialog opens or you paste an image |
| `sh` or `powershell` | Checks a saved draft's screenshots still exist; looks for the Jev key in your login shell | When the dialog opens |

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
| `shared.json`, eight entries: `zeroshot.draft.v1`, `zeroshot.known-agents.v1`, `zeroshot.discovery.v2`, `zeroshot.request.v1`, `zeroshot.runner-job.v2`, `zeroshot.runner-win.v2`, `zeroshot.job-status.v1`, `zeroshot.worker-heartbeat.v1` | The unsent draft, which agents and models were found, and short-lived launch bookkeeping | Same as the draft; the rest is overwritten |

Outside `~/.config/herdr-app`: `~/.zeroshot-rewrite/`. Each rewrite gets a new empty folder in it, named `rewrite.` and 12 characters, removed when the rewrite ends if it is still empty. An empty one left by a stopped run is removed after a day, when the next rewrite starts. On Windows the code uses `%LOCALAPPDATA%\.zeroshot-rewrite\` and does no such clearing; nothing of this has been run on Windows.

Read only: the key files listed under Jev.

The data folder and the settings, draft and history files are set readable by you alone. The code skips this on Windows, where nothing has been run.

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
  "extraModels": []
}
```

- `defaultLaunchMode`: `translate`, `raw` or `jev_qa`.
- `translatorEffort`: how hard the rewrite thinks. `low`, `medium`, `high` or `xhigh`.
- `jevEnabled`, `jevConsent`: Jev is on only when both are `true`. Settings sets `jevConsent` the one time you say yes to your draft being sent as you type. When no key is found, ZeroShot sets `jevEnabled` back to `false`.
- `authBypass`: set by Test & Continue, for agents signed in with an API key instead of a login.
- `slots`: pin a model for a job. `translator` is the `Who does the rewrite` row: `auto` means same as the agent, otherwise a Claude Code or Pi model such as `claude:opus`; a value naming any other agent is read as `auto`. `deep` takes hard tasks and team leads, `balanced` everyday work, `fast` small fixes; write `claude:opus` or just a model name.
- `extraModels`: models ZeroShot does not know yet, for example `{ "id": "my-new-model", "harness": "claude", "label": "My Model", "tier": "flagship", "efforts": ["low", "medium", "high"] }`.

## Install by hand

1. Get the release: `git clone --depth 1 --branch v1.1.0 https://github.com/zeroshotordie/herdr-zeroshot`
2. Copy its `mods/zeroshot/` folder into `~/.config/herdr-app/mods/`.
3. Add the shortcut line from its `keys.json` to yours, under `global`: `"cmd-i": "mod.open:zeroshot"`.

Herdr picks up both without a restart.

## Remove it

Delete, under `~/.config/herdr-app`:

1. `mods/zeroshot/`
2. the `mod.open:zeroshot` line in `keys.json`
3. `zeroshot.json`
4. `data/zeroshot/`
5. every entry starting `zeroshot.` in `shared.json`

And outside it:

6. `~/.zeroshot-rewrite/`
7. the same folder on a paired machine, if you ever launched into one

That is every place it wrote.

## Not tried yet

Built, used and tested on a Mac.

- **Windows:** nothing has been run there. Every Windows command on this page is written, not tried.
- **Linux:** the automated tests only. The dialog has not been opened there.
- **A remote machine:** not tried. The folder steps for one ran against a stand-in.

## Releases

Install by tag. `v1.1.0` is current. 1.0.0 and 1.0.1 are withdrawn: if you installed either, update to 1.1.0. What changed in each: [CHANGELOG.md](../CHANGELOG.md). What the review before 1.1.0 found, by number: [security-review.md](security-review.md). The rules made from it: [decisions.md](decisions.md).

## Development

The mod has no dependencies and no build step. Checking it needs Node 22 or newer for the tests, 24 or newer for every check. The commands and the rules for a change are in [CONTRIBUTING.md](../CONTRIBUTING.md).

`npm run test:engine` runs the parts of the mod that do not talk to Herdr inside Herdr's own engine, and eight whole launches, from the dialog's hand-over to the toast. It fails when one of them starts a different program, opens a different tab or space, shows a different toast or writes a different History line than the same launch does in Node. Herdr's own calls are stood in for there: no program really starts and no tab really opens.

```bash
npm test                                             # the tests, offline
node scripts/rebrand.mjs --check                     # names agree everywhere
node scripts/rebrand.mjs my-slug "My Name" --dry-run # what a rename would change
```
