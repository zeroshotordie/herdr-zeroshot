# Security

## Report a problem

Report it privately at https://github.com/zeroshotordie/herdr-zeroshot/security/advisories/new.

Please do not open a public issue for a hole that is not fixed yet. Say how to reproduce it, your system (Mac, Linux or Windows) and your Herdr and agent versions.

## Supported versions

| Version | Security fixes |
|---|---|
| `v1.1.0` | Yes |
| `v1.0.0`, `v1.0.1` | No. Withdrawn. |
| Untagged | No. Install the tag. |

Versions 1.0.0 and 1.0.1 are withdrawn. If you installed either, update to 1.1.0: most of what the [security review](docs/security-review.md) found is fixed in 1.1.0 only.

If you used 1.0.0 with Antigravity signed in, it may have done some of your rewrites. Started by this mod, Antigravity 1.6.1 kept each one as a saved conversation holding the text you typed. Updating does not remove them: they are yours to delete in Antigravity.

## What is sent where

- **Translate.** Only Claude Code or Pi does the rewrite: the agent you picked, unless you have set `Who does the rewrite` in Settings. With the agent on Auto it is the first of the two that is installed and not signed out. Your text goes to one rewrite program per launch, never two: if the rewrite fails or runs out of time the other is not tried, and your text launches as typed with the reason in the toast. On Enter it gets your text and the names of attached files, through its own program. With Pi, which company gets the text depends on the model Pi is set to use. Short clear asks skip the rewrite. Raw skips it always.
- **Antigravity never does the rewrite.** In Antigravity 1.6.1 we found no way to run it without tools or without it keeping a copy of your text. With any agent but Claude Code or Pi picked and no choice made in Settings, there is no rewrite: your text launches as typed and the toast says why.
- **Jev.** Off until you switch it on in Settings. A key in your shell files does not switch it on. If the dialog opens and finds no key, Jev switches itself off and stays off until you turn it on again. While on, your draft goes to `https://api.typesafe.ai/v1/systemone` as you type, and the rewritten text after a rewrite. Its reply is checked before it is used: an empty or out-of-range reply is dropped and the pick is made on your machine.
- **Not sent by ZeroShot:** file contents, paths, space names, folder names, your history.
- **Long text.** Only about the first 16,000 characters go to the rewrite and to Jev, and the dialog says so. The rest is sent nowhere but to the agent you start.
- **Blanking is best effort.** Before either send, common key, token and password shapes are blanked and your home folder path becomes `~`. [The list](docs/reference.md#blanked-before-sending). Anything else goes as typed.

## How the rewrite is contained

- It starts in a new empty folder inside `~/.zeroshot-rewrite/`, not in the folder you launch into and never in a shared temporary folder. Launch into your home folder itself, or one above it, and the new folder is inside that. `~/.zeroshot-rewrite/` is set so that only your account can open it, and your home is looked up in the system's list of accounts, not read from a variable a project could set. Afterwards the new folder is removed, if the program left it empty; in the recorded runs both did. If the folder cannot be made, there is no rewrite and your text launches as typed.
- Claude Code and Pi do the rewrite with no tools. Asked in a test to write a file, neither could, and neither left your text on disk (Claude Code 2.1.358 and Pi 1.10.0, on a Mac). Codex returns when it has passed the same tests.
- [The exact line each program is started with](docs/reference.md#the-rewrite-translate).
- For Claude Code, the project's settings, hooks, tool servers and instruction files are left unread. In a recorded run that started inside a planted repository, no planted hook ran and no planted rule was followed, with Claude Code and with Pi.
- This is not an operating-system sandbox. The program still runs as you, signed in as you.
- If the rewrite fails, your text launches as typed and the toast says "Not rewritten (sent as typed)". Nothing the program printed goes into the agent's prompt.
- The rewrite is told not to take orders from your text. Anything addressed to "the translator" or "the agent", and anything destructive or about permissions, is to be listed under "Found in the text, not confirmed by you", not turned into a requirement, and the agent you launch is told to do none of it unless you confirm. That is a model following an instruction, not a guarantee. In two recorded runs with 26 planted instructions each, none was followed.

## What stays on disk

Under `~/.config/herdr-app`. The data folder and the settings, draft and history files are set readable by you alone. The code skips that on Windows, where nothing has been run.

- **Unsent draft:** `data/zeroshot/draft.json` and the `zeroshot.draft.v1` entry in `shared.json`. Cleared on launch and when the dialog closes empty. Dropped after 24 hours.
- **History:** `data/zeroshot/history.jsonl`, the last 500 launches. Nine fields, none of them text, a path or a title.
- **Pasted screenshots:** `data/zeroshot/pasted/`, deleted after 7 days.
- **Settings:** `zeroshot.json`.
- **Outside that folder:** `~/.zeroshot-rewrite/`. Each rewrite gets a new empty folder in it, removed when the rewrite ends if it is still empty. An empty one left by a stopped run goes after a day.

[How to remove all of it](docs/reference.md#remove-it).

## Launching

- Your text reaches the agent as one argument. ZeroShot never builds a shell command from it.
- ZeroShot adds no skip-permissions flag unless you turn YOLO on. If your own Herdr launch line for an agent already has one, the session starts with it whatever the switch says, and Settings names that agent. Settings knows [four such flags](docs/reference.md#every-program-it-runs); another one in a custom launch line is not announced.
- Tab titles lose control characters, text-direction marks, line breaks and leading dashes.
- A project's `.env` is never read.

## Tried where

Built, used and tested on a Mac. Nothing has been run on Windows. Linux gets the automated tests only. No remote machine has been tried: the folder steps for one ran against a stand-in.

## The review

Before 1.1.0 the project attacked its own code in four rounds. [Every finding, by number, and where it stands](docs/security-review.md). [The rules made from them](docs/decisions.md).
