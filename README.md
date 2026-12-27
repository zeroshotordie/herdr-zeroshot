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
Read ~/.config/herdr-app/AGENTS.md, then add this mod at tag v1.1.0: https://github.com/zeroshotordie/herdr-zeroshot
```

## Use

1. Press `⌘I`.
2. Type the idea. A fragment is fine.
3. Press Enter. It rewrites the idea, picks agent, model and effort, and opens the session.

Big jobs go to a team lead, briefed to bring helpers. Or pick the agent, model and effort yourself.

The mod is free. The rewrite and every session use your own agent accounts.

## What leaves your machine

- **Translate sends your text to a model.** Only Claude Code or Pi rewrites: the one you picked, or on Auto the first signed in. No second try if it fails. On Enter it gets your text and attached file names.
- **Raw skips the rewrite.** With Jev off, your words go only to the agent you launch.
- **Secrets are blanked, best effort.** Some get through.
- **Jev (TypeSafe's router) is off.** On, your draft goes to TypeSafe as you type.

[Full list](docs/reference.md)

## Remove

Paste the same way:

```text
Remove the ZeroShot mod and everything it wrote: the folder ~/.zeroshot-rewrite/, and in ~/.config/herdr-app: mods/zeroshot/, zeroshot.json, data/zeroshot/, its keys.json line and its zeroshot.* entries in shared.json.
```

---

[Security](SECURITY.md) · [MIT License](LICENSE) · Zero Shot or Die (`325787040+zeroshotordie@users.noreply.github.com`)

<sub>A community mod. Not affiliated with Herdr, Anthropic, Google, OpenAI, TypeSafe or Pi.</sub>
