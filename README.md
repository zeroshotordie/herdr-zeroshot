# ZeroShot

**Type half an idea. ZeroShot rewrites it into a real prompt and starts an agent on it.**

A mod for [Herdr](https://herdr.dev). Stop thinking about which model, which effort, which window.

It launches Claude Code, Codex, Gemini (Antigravity), Pi or OpenCode. Want calibrated System One routing? Turn on TypeSafe Jev, Cloudflare Workers AI Clef (free daily tier, no local GPU needed), or free on-device Clef Flash via Ollama (needs ~11-12 GB disk and Apple Silicon 16 GB+ or a 12+ GB GPU) in Settings.

![ZeroShot](preview.png)

![What you type, next to what your agent gets](docs/before-after.png)

[Watch the first version get built.](https://youtu.be/ulPB3DrwgUI?t=789)

## Install

Paste into any agent in Herdr:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod at tag v1.6.0: https://github.com/zeroshotordie/herdr-zeroshot
Set up its ⌘I shortcut and pin its button at the top left of the sidebar: a 48 px block with { "mod": "zeroshot" } placed right below the top titlebar block (sidebar-top / window_drag, never above macOS traffic lights) and right above the spaces list.
If I use a layout that ships with Herdr, clone it to a personal layout first, switch Herdr to the copy, and add the block there.
```

## What shows up in Herdr

![What ZeroShot adds to Herdr: top-left sidebar button, centered compose window, and temporary corner pills](docs/ui-in-herdr.png)

Installing ZeroShot adds three visible pieces to Herdr and changes nothing else (your spaces, tabs, terminals, themes and other mods stay as they are):

- **Top-left sidebar button (`ZeroShot` with `⌘I` keycap).** A full-width accent-tinted button right below the window title bar, above your spaces list. It shows a **Draft** pill when an unsent draft is waiting, spins with live progress while a rewrite runs, and shrinks to a single spark icon when you fold the sidebar to a narrow rail.
- **Centered compose window (`760 × 540`).** Opens from that button, `⌘I` (`Ctrl+I` on Linux), or **ZeroShot** in the Command Palette. Top bar: target folder pill (marked `auto` when a named folder moves it), **Customize** (`⌘;`) to unfold agent/model/effort/mode, and **Settings** (gear icon, including History). Bottom bar: what will launch right now, clickable quota-switch or folder chips when relevant, a paperclip for files and screenshots, a bookmark (`⌘⇧S`) to save thoughts without launching, and **Launch ↵**.
- **Temporary corner pills.** A small progress pill at the top left while a rewrite runs (with 1-click **Raw ↵**), a 2-second folder preview pill if the rewrite chose a different folder, and an 8-second **Undo** pill after every launch or built-in save.

## Use

1. Press `⌘I`, or the ZeroShot button at the top left.
2. Type the idea. A fragment is fine. Name the folder if you like: "fix the build in kestrel".
3. Press Enter. It rewrites the idea, picks folder, agent, model and effort, and opens the session.

- **Just a screenshot.** Paste or attach a picture and press Enter, with no text at all. The agent is asked to look, say what it sees and propose, before it changes anything. Saving works with only a picture too.
- **Undo.** After each launch a small pill sits in the corner for 8 seconds and says where the work opened. **Undo** closes that session and brings your text back. Files the agent already changed stay changed.
- **Choose yourself.** **Customize** (`⌘;`, or `Ctrl+;` on Linux) opens agent, model, effort and mode. What you pick is never overridden.
- **Near a quota limit, Auto switches agents.** On macOS and Linux, ZeroShot reads how much quota your signed-in Claude Code, Codex and Antigravity have left and keeps a reserve for your own chats. When the agent Auto would take is at that reserve, the work goes to another signed-in agent with room. The footer says so before you launch, with **Use Claude Code anyway** beside it. On by default, off any time in Settings. An agent you picked yourself is never switched.
- **Save without launching.** The bookmark button, or `⌘⇧S` (`Ctrl+Shift+S` on Linux), keeps a thought in a plain `notes.md` on this computer and starts nothing. Or set your own save command in Settings, such as `my-notes add -- {text}`. [How saving works](docs/reference.md#save-without-launching)
- **Big jobs** go to a team lead, briefed to bring helpers.

### From a script

The same launch, from a terminal, a script or another agent:

```bash
node ~/.config/herdr-app/mods/zeroshot/cli.mjs "fix the login redirect"
node ~/.config/herdr-app/mods/zeroshot/cli.mjs --dry-run --json "fix the login redirect"
```

The first starts a session in the background. The second only prints the plan. This needs Node 22 or newer and no `npm install`; the window itself needs no Node. [Every flag, field and exit code](docs/reference.md#command-line-interface-schema-1)

The mod is free. The rewrite and every session use your own agent accounts.

## Learning

On from the start on a Mac and on Linux, saved in one file on this computer. Turn it off any time in Settings. If you said no in 1.2.0, turned it off or pressed Forget, it stays off.

- **Places.** It remembers the folders you launch into or add in Settings. While the dialog is open, the folders of your open spaces count too, and that is not saved. Name one anywhere in a draft and Auto can open the work there. When the draft starts with it ("kestrel: fix the build"), that happens at once. Anywhere else, Jev or the agent that rewrites your text is asked whether you mean it. With neither, you get a line to click.
- **Shown first.** The **Launch** button says where before you press Enter. When the rewrite decides, a pill shows the folder for 2 seconds before anything starts, with a button to stay.
- **Habits.** Pick the same agent, model or effort by hand on three days running for one kind of job (large fixes, for example), and Auto picks it too, until you pick differently twice.
- **Forget.** Settings shows what it remembers. Remove any line, or press **Forget everything**.

It is one plain file on this computer. Not on Windows yet. [How it works and its limits](docs/reference.md#learning)

## What leaves your machine

- **Translate sends your text to a model.** Only Claude Code or Pi rewrites: the one you picked, or on Auto the first signed in. No second try if it fails. On Enter it gets your text and attached file names.
- **Attached pictures go to the rewrite too, when it uses the same service as the session.** Up to four: PNG, JPEG, GIF or WebP, on macOS and Linux. This is on by default, and none goes before one line with a **Turn off** link was on screen. Settings also offers **Also another company** and **Never**.
- **Picture files go as they are,** hidden details such as a photo's location included. They are not blanked like text, and they are never sent to Jev or Clef.
- **What is read from a picture changes only the wording of the prompt.** Never the folder, the agent, the model or the effort.
- **Raw skips the rewrite.** With Jev off, your words go only to the agent you launch.
- **Save sends nothing.** The text goes into the notes file, or to the one program you set.
- **Secrets are blanked, best effort.** Some get through.
- **System One routers (Jev, Cloudflare Clef, local Ollama Clef) start off.** Nothing is sent to TypeSafe, Cloudflare, or Ollama until you switch a provider on in Settings. Local Ollama Clef keeps drafts on your computer (pinned to the origin you confirm), with secrets scrubbed before every send.
- **When your draft names one of your folders,** Jev or your rewrite agent is told which word of your draft that is, and asked whether you want to work there. It never gets the folder's path or your other folders. A short clear prompt, which is not rewritten, is sent for that one question too.
- **The rest of what it learns is sent nowhere.** A draft that names none of your folders goes out exactly as it would with learning off.

[Full list](docs/reference.md)

## Remove

**Keep your notes first.** What you saved without launching is in `data/zeroshot/notes.md` and `data/zeroshot/notes-files/`, inside a folder the next step deletes. Move both somewhere safe before you go on.

Then paste the same way:

```text
If ~/.config/herdr-app/data/zeroshot/ holds notes.md or notes-files/, first move them to a folder I choose. Then remove the ZeroShot mod and everything it wrote: the folder ~/.zeroshot-rewrite/, and in ~/.config/herdr-app: mods/zeroshot/, zeroshot.json, data/zeroshot/, its button in my layout, its keys.json line and its zeroshot.* entries in shared.json.
```

To remove only what it learned, press **Forget everything** in Settings. It deletes the file from this computer, not from your backups.

---

[Security](SECURITY.md) · [MIT License](LICENSE) · Zero Shot or Die (`325787040+zeroshotordie@users.noreply.github.com`)

<sub>A community mod. Not affiliated with Herdr, Anthropic, Google, OpenAI, TypeSafe or Pi.</sub>
