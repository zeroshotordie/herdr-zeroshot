# Security review

Before 1.1.0 went out, the project attacked its own code in four rounds: the first release twice, the 1.0.1 hotfix before it shipped, and the build that became 1.1.0. Every finding got a number (RT is short for red team). The change log and the tests cite those numbers. This page says what each one was and where it stands.

**Versions 1.0.0 and 1.0.1 are withdrawn.** If you installed either, update to 1.6.0: most of the fixes below came with 1.1.0.

**If you used 1.0.0 with Antigravity signed in,** it may have done some of your rewrites. Started by this mod, Antigravity 1.6.1 kept each one as a saved conversation holding the text you typed (RT-33). Updating does not remove them: they are yours to delete in Antigravity.

- **New since the review:** from 1.6.0 on attached pictures can go to the rewrite, and a picture with no text can be launched. That came after the four rounds and has no finding here. Its rules are D112 and D113 in [decisions.md](decisions.md), and what they hold is in [SECURITY.md](../SECURITY.md#pictures-in-the-rewrite): a picture is copied into the private folder first and only the copy is checked and sent, it goes through a file and never in an argument, text in it is material and never an instruction, nothing read from it reaches Jev, Clef or the choice of folder and agent, the copies are deleted by fixed names, and a picture alone is never an order to change something. Its hidden details, a photo's location among them, are sent along.
- **Not tested:** Windows, Linux beyond the automated tests, a remote machine, Codex as the rewrite program, and a launch in a live Herdr window (a stand-in took Herdr's place).
- **Found something new?** [Report it privately](../SECURITY.md#report-a-problem).
- **How bad:** P0 means a stranger can be harmed or misled today. P1: fix within the week. P2: should be fixed. P3: small.
- **Now:** fixed, with the release that fixed it, open, or kept. Open means a limit the reference page states, and the link goes there. Kept means the project chose to leave it as it is. A fix made in 1.0.1 is in 1.1.0 too.

42 findings: 1 P0, 5 P1, 12 P2, 24 P3. 37 are fixed. 4 are open: one P2 and three P3. 1 is kept as it was: a P2.

| No. | What was wrong | How bad | Now |
|---|---|---|---|
| RT-01 | The rewrite ran inside your project folder, where a downloaded project's own settings could make it run that project's commands, with no trust prompt. | P0 | Fixed in 1.0.1 |
| RT-02 | The page told people to report a hole through GitHub's private form, and that form was switched off. | P1 | Fixed: switched on. It is a setting of the repository, so it holds for every version. |
| RT-03 | The blanking of secrets missed most common shapes, 20 of 27 tried, while the pages promised it. | P1 | Fixed in 1.1.0. Still best effort: [what gets through](reference.md#blanked-before-sending). |
| RT-04 | The pages said nothing leaves your machine without a key. The rewrite sends your text to a model, and not always the model of the agent you picked. | P1 | Fixed in 1.0.1 (the pages say it) and in 1.1.0 (no switch to another company's model unless you choose one). |
| RT-05 | The rewrite sometimes turned an instruction hidden in pasted text into a requirement of yours: 3 of 26 tries. | P2 | Fixed in 1.1.0: such text is listed, not obeyed. That is a model following an instruction, [not a guarantee](../SECURITY.md#how-the-rewrite-is-contained). |
| RT-06 | A request in Japanese or Chinese was counted as one word and got the plan of a small job. | P2 | Open, narrower since 1.1.0: such a request can still get a smaller plan than the same one in English. [Other languages](reference.md#the-dialog). |
| RT-07 | An unsent draft stayed on disk as typed, and the removal steps did not name its file. | P2 | Fixed in 1.1.0 |
| RT-08 | The install line took whatever the main branch held that minute: no tag, nothing to pin or go back to. | P2 | Fixed in 1.1.0 |
| RT-09 | The gallery card showed a slogan and other companies' logos instead of the mod. | P2 | Kept. The project chose to keep that card. The description beside it now says what the mod does. |
| RT-10 | A very large prompt could fail to start while the toast said it had started. | P2 | Fixed in 1.1.0 |
| RT-11 | Jev switched itself on when it found a key in your shell files, and your draft was sent as you typed. | P2 | Fixed in 1.1.0 |
| RT-12 | A tab title could begin with a dash or carry terminal control codes and text-direction marks. | P3 | Fixed in 1.1.0 |
| RT-13 | Text with nothing to act on, such as a lone dash, still started a session. | P3 | Fixed in 1.1.0 |
| RT-14 | Settings said "Safe Default" even when your own launch line for the agent already skipped permission prompts. | P3 | Open, narrower since 1.1.0: Settings knows four such flags and announces no other. [The four](reference.md#every-program-it-runs). |
| RT-15 | A space name with a line break in it could forge header lines in what the rewrite read. | P3 | Fixed in 1.1.0: the space name is no longer sent. |
| RT-16 | The README promised Node 18 and newer, and nothing tested that. | P3 | Fixed in 1.1.0: Node 22 or newer, tested on 22, 24 and 26. |
| RT-17 | Words that name an agent, a model or an effort steered the route from anywhere in the text, a pasted document included. | P3 | Open, narrower since 1.1.0: they count only at the very start or end of your text, so a paste that starts or ends with such words still steers. [Setting words](reference.md#the-dialog). |
| RT-18 | The rewrite also read your own global Claude Code instructions, so your private rules ended up in prompts. | P3 | Fixed in 1.0.1 |
| RT-19 | Leftovers in the shipped files: an old prefix on the dialog's element names, and five icon names that looked like missing files. | P3 | Fixed in 1.1.0: the prefix is gone, and the icons are Herdr's own. |
| RT-20 | The tests did not hold the safety promises: of 90 bugs planted one at a time, 58 passed the whole suite. | P1 | Fixed in 1.1.0: 390 bugs were planted one at a time then, 770 in 1.2.0, 928 in 1.3.0, 991 in 1.4.0, 1,218 in 1.5.0, and 1,304 since 1.5.0, and the tests catch every one. |
| RT-21 | When the rewrite failed, whatever its program had printed went into the agent's prompt, with no limit. | P2 | Fixed in 1.1.0 |
| RT-22 | An empty or nonsense reply from Jev was taken as a routing decision. | P2 | Fixed in 1.1.0 |
| RT-23 | Rewrite programs that hung could hold one launch for more than four minutes. | P3 | Fixed in 1.1.0: 75 seconds for the whole rewrite. |
| RT-24 | The toast said success when the rewrite had failed. | P3 | Fixed in 1.1.0 |
| RT-25 | History lost lines when four or more launches finished together. | P3 | Fixed in 1.1.0 |
| RT-26 | Nothing below the dialog stopped the same launch from running twice. | P3 | Fixed in 1.1.0 |
| RT-27 | When the computer's clock moved back, a remembered key stayed in use past its 60 seconds. | P3 | Fixed in 1.1.0 |
| RT-28 | In the first 1.0.1 candidate, on Linux, the rewrite's folder sat in the shared temporary folder. Started with the flags this mod gave it, Antigravity 1.6.1 ran the hooks and tool servers of a repository its start folder sat inside, so commands planted above that folder ran. Found with the Linux folder layout rebuilt on a Mac. | P1 | Fixed in 1.0.1, before it shipped: Antigravity no longer does the rewrite. Since 1.1.0 the folder is inside your home. |
| RT-29 | Started with the flags this mod gave it and asked plainly to write, Antigravity 1.6.1 wrote files, in its start folder and outside it, while the pages said that step could not write. Through the rewrite's own instructions it wrote nothing in 9 tries. | P2 | Fixed in 1.0.1 |
| RT-30 | Whatever path the folder step printed was believed, not only a new empty folder. | P3 | Fixed in 1.0.1 |
| RT-31 | On a machine where the rewrite's folder could not be made there was never a rewrite, and the toast still said success. | P3 | Fixed in 1.1.0: the toast says why. |
| RT-32 | The folder steps of 1.0.1 made the longest wait before a launch longer still. | P3 | Fixed in 1.1.0, with RT-23. |
| RT-33 | Started with the flags this mod gave it, Antigravity 1.6.1 kept each rewrite as a saved conversation holding the typed text, while the pages said the rewrite left nothing behind. | P3 | Fixed in 1.0.1. Conversations saved under 1.0.0 stay in Antigravity until you delete them there. |
| RT-34 | Settings offered models for the rewrite that could never do it. | P3 | Fixed in 1.1.0 |
| RT-35 | When a rewrite was refused, advice meant for you was put where the launched agent read it. | P3 | Fixed in 1.1.0 |
| RT-36 | The pages said as a fact what another company's program cannot do, instead of what was found. | P3 | Fixed in 1.1.0. Most of it in 1.0.1. |
| RT-37 | A private key written on one line was sent in part when it lay across the cut of a long text. | P2 | Fixed in 1.1.0, before release. |
| RT-38 | A yes to Jev stayed stored after its key was gone, so Jev came back by itself when a key turned up again. | P3 | Fixed in 1.1.0, before release. |
| RT-39 | The checks for Herdr's engine did not know that `Buffer` there is not Node's, and none of them ran the launch path inside the engine. A bug that shows only there could pass every check. | P3 | Fixed in 1.1.0, before release: `Buffer` is refused in the mod's code, and `npm run test:engine` runs eight whole launches inside the engine and compares each with Node. |
| RT-40 | The rewrite's 75 seconds relied on Herdr stopping the program. Where it did not, the launch waited. | P3 | Fixed in 1.1.0, before release. |
| RT-41 | In a text over about 8,000 characters, a request typed between two pastes does not shape the plan, and nothing said so. | P3 | Open, and now stated: put your request first. [The plan for a long text](reference.md#the-dialog). |
| RT-42 | The 1.1.0 change log named nothing a person would notice, the pages lagged behind the build, and the install line named a tag not yet made. | P2 | Fixed in 1.1.0, before release. |

The rules the project made from these findings: [decisions.md](decisions.md).
