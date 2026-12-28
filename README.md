# ZeroShot

**Type half an idea. ZeroShot rewrites it into a real prompt and starts an agent on it.**

A mod for [Herdr](https://herdr.dev). Stop thinking about which model, which effort, which window.

It launches Claude Code, Codex, Gemini (Antigravity), Pi or OpenCode. Use Jev, TypeSafe's router? Switch it on in Settings.

![ZeroShot](preview.png)

![What you type, next to what your agent gets](docs/before-after.png)

[Watch the first version get built.](https://youtu.be/ulPB3DrwgUI?t=789)

## Install

Paste into any agent in Herdr:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod at tag v1.2.0: https://github.com/zeroshotordie/herdr-zeroshot
```

## Use

1. Press `⌘I`.
2. Type the idea. A fragment is fine.
3. Press Enter. It rewrites the idea, picks agent, model and effort, and opens the session.

Big jobs go to a team lead, briefed to bring helpers. Or pick the agent, model and effort yourself.

The mod is free. The rewrite and every session use your own agent accounts.

## Learning

Off until you turn it on in Settings. Nothing is saved before that.

- **Places.** It saves the folders you launch into or tick. Start a draft with one and Auto opens the work there: "kestrel: fix the build", "in kestrel, fix the build" (mind the comma), or the same with a nickname you gave it. A place named later in the draft moves nothing. The **Launch** button says where before you press Enter.
- **Habits.** Pick the same agent, model or effort by hand on three days running for one kind of job (large fixes, for example), and Auto picks it too, until you pick differently twice.
- **Forget.** Settings shows what it remembers. Remove any line, or press **Forget everything**.

It is one plain file on this computer. Not on Windows yet. [How it works and its limits](docs/reference.md#learning)

## What leaves your machine

- **Translate sends your text to a model.** Only Claude Code or Pi rewrites: the one you picked, or on Auto the first signed in. No second try if it fails. On Enter it gets your text and attached file names.
- **Raw skips the rewrite.** With Jev off, your words go only to the agent you launch.
- **Secrets are blanked, best effort.** Some get through.
- **Jev (TypeSafe's router) is off.** On, your draft goes to TypeSafe as you type.
- **What it learns is sent nowhere.** Places and habits stay in a file on this computer. What you type still goes to the rewrite as before, project names you typed included.

[Full list](docs/reference.md)

## Remove

Paste the same way:

```text
Remove the ZeroShot mod and everything it wrote: the folder ~/.zeroshot-rewrite/, and in ~/.config/herdr-app: mods/zeroshot/, zeroshot.json, data/zeroshot/, its keys.json line and its zeroshot.* entries in shared.json.
```

To remove only what it learned, press **Forget everything** in Settings. It deletes the file from this computer, not from your backups.

---

[Security](SECURITY.md) · [MIT License](LICENSE) · Zero Shot or Die (`325787040+zeroshotordie@users.noreply.github.com`)

<sub>A community mod. Not affiliated with Herdr, Anthropic, Google, OpenAI, TypeSafe or Pi.</sub>
