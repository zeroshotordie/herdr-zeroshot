// Undo closes a tab without asking, and an agent may be at work in it. So it closes only what is
// certain to be the tab this launch opened, checked again at the click, and it moves the person only
// when what closes is what they are looking at.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const { matchLaunchedTab, planUndoClose, UNDO_TOOLTIP } = await importMod("submit-core.js");

const TITLE = "Fix the footer";
const space = (id, ...tabs) => ({ id, tabs: tabs.map(([tabId, name]) => ({ id: tabId, name })) });

// ---- Which tab is it ----

const BEFORE = { beforeSpaces: new Set(["harbor", "kestrel"]), beforeTabs: new Set(["h1", "k1"]) };
const HARBOR = space("harbor", ["h1", "Notes"]);
const find = (afterSpaces, more = {}) =>
  matchLaunchedTab({
    ...BEFORE,
    afterSpaces,
    targetSpaceId: "kestrel",
    createNewSpace: false,
    tabTitle: TITLE,
    claimedTabIds: new Set(),
    ...more,
  });

test("the one new tab with the launch's title in the launch's space is it", () => {
  const after = [HARBOR, space("kestrel", ["k1", "Notes"], ["k2", TITLE])];
  assert.deepEqual(find(after), { tabId: "k2", spaceId: "kestrel", wasNewSpace: false });
  assert.deepEqual(find(after, { claimedTabIds: undefined }), find(after));
});

test("in a new space, the space must be new too", () => {
  const made = { createNewSpace: true, targetSpaceId: null };
  const fresh = [HARBOR, space("fresh", ["f1", TITLE])];
  assert.deepEqual(find(fresh, made), { tabId: "f1", spaceId: "fresh", wasNewSpace: true });
  assert.equal(find([space("harbor", ["h1", "Notes"], ["h2", TITLE])], made), null, "a tab in an older space");
});

test("a tab somebody else opened meanwhile is never taken", () => {
  const foreign = [
    [space("kestrel", ["k1", "Notes"], ["k9", "zsh"])],
    [space("kestrel", ["k1", "Notes"], ["k9", `${TITLE} (2)`])],
    [space("kestrel", ["k1", "Notes"], ["k9", TITLE.toLowerCase()])],
    [space("harbor", ["h1", "Notes"], ["h9", TITLE])],
    [space("fresh", ["f1", TITLE])],
    [space("kestrel", ["k1", TITLE])],
  ];
  for (const after of foreign) assert.equal(find(after), null, JSON.stringify(after));
  const beside = [space("kestrel", ["k1", "Notes"], ["k9", "zsh"], ["k2", TITLE])];
  assert.equal(find(beside).tabId, "k2", "it does not hide the launch's own tab either");
});

test("two launches at once each find their own tab, or none", () => {
  // Titles made unique for the space tell them apart.
  const numbered = [space("kestrel", ["k1", "Notes"], ["k2", TITLE], ["k3", `${TITLE} (2)`])];
  assert.equal(find(numbered).tabId, "k2");
  assert.equal(find(numbered, { tabTitle: `${TITLE} (2)` }).tabId, "k3");
  // Two of one title cannot be told apart until one of them is taken.
  const same = [space("kestrel", ["k1", "Notes"], ["k2", TITLE], ["k3", TITLE])];
  assert.equal(find(same), null);
  assert.equal(find(same, { claimedTabIds: new Set(["k2"]) }).tabId, "k3");
  assert.equal(find(same, { claimedTabIds: new Set(["k2", "k3"]) }), null);
});

test("two new spaces with a tab of that title are two matches, so there is no Undo", () => {
  const after = [space("fresh", ["f1", TITLE]), space("other", ["o1", TITLE])];
  assert.equal(find(after, { createNewSpace: true, targetSpaceId: null }), null);
});

test("without a list from before, a title or a list from after, nothing matches", () => {
  const after = [space("kestrel", ["k2", TITLE], ["k3", ""])];
  for (const missing of [
    { beforeTabs: null },
    { beforeSpaces: null },
    { tabTitle: "" },
    { afterSpaces: null },
    { afterSpaces: [] },
    { afterSpaces: [{ id: "kestrel" }] },
  ]) {
    assert.equal(find(after, missing), null, JSON.stringify(missing));
  }
});

// ---- What a click closes ----

const NOTHING = { closeKind: "none", closeId: null, restoreFocus: false, restoreSpaceId: null, restoreTabId: null };
const NEW_SPACE = {
  createdTabId: "f1",
  createdSpaceId: "fresh",
  wasNewSpace: true,
  focusedSpaceId: "fresh",
  focusedTabId: "f1",
  previousSpaceId: "harbor",
  previousTabId: "h1",
  wasBackground: false,
};
const NEW_TAB = {
  ...NEW_SPACE,
  createdTabId: "k2",
  createdSpaceId: "kestrel",
  wasNewSpace: false,
  focusedSpaceId: "kestrel",
  focusedTabId: "k2",
};
const KESTREL_AFTER = space("kestrel", ["k1", "Notes"], ["k2", TITLE]);
const plan = (afterSpaces, launch, more = {}) => planUndoClose({ afterSpaces, ...launch, ...more });
const back = { restoreFocus: true, restoreSpaceId: "harbor", restoreTabId: "h1" };

test("a new space goes as a whole while the launched tab is all it holds", () => {
  const after = [HARBOR, space("fresh", ["f1", TITLE])];
  assert.deepEqual(plan(after, NEW_SPACE), { closeKind: "space", closeId: "fresh", ...back });
});

test("a tab added to the new space before Undo stays: only the launched tab goes", () => {
  const after = [HARBOR, space("fresh", ["f1", TITLE], ["f2", "zsh"])];
  assert.deepEqual(plan(after, NEW_SPACE), { closeKind: "tab", closeId: "f1", ...back });
  // The person is at work in the tab they added, so they are left there.
  const there = plan(after, NEW_SPACE, { focusedTabId: "f2" });
  assert.deepEqual(there, { ...NOTHING, closeKind: "tab", closeId: "f1" });
});

test("a new space whose launched tab is gone is left alone, whatever it holds now", () => {
  for (const after of [[HARBOR, space("fresh", ["f2", "zsh"])], [HARBOR, space("fresh")], [HARBOR], [], null]) {
    assert.deepEqual(plan(after, NEW_SPACE), NOTHING, JSON.stringify(after));
  }
  assert.deepEqual(plan([HARBOR, space("fresh", ["f1", TITLE])], NEW_SPACE, { createdTabId: null }), NOTHING);
});

test("in a space that was open before, only the tab goes, also when it is the last one there", () => {
  assert.deepEqual(plan([HARBOR, KESTREL_AFTER], NEW_TAB), { closeKind: "tab", closeId: "k2", ...back });
  const last = plan([HARBOR, space("kestrel", ["k2", TITLE])], NEW_TAB);
  assert.deepEqual([last.closeKind, last.closeId], ["tab", "k2"]);
});

test("a launched tab that was moved to another space is still the one that goes", () => {
  const moved = [space("harbor", ["h1", "Notes"], ["f1", TITLE]), space("fresh", ["f2", "zsh"])];
  const found = plan(moved, NEW_SPACE);
  assert.deepEqual([found.closeKind, found.closeId], ["tab", "f1"]);
});

test("a launched tab somebody split a pane into is left open, and so is its new space", () => {
  const withPanes = (id, tab, panes) => ({ id, tabs: [{ id: tab, name: TITLE, panes }] });
  for (const panes of [2, 3]) {
    assert.deepEqual(plan([HARBOR, withPanes("fresh", "f1", panes)], NEW_SPACE), NOTHING);
    assert.deepEqual(plan([HARBOR, withPanes("kestrel", "k2", panes)], NEW_TAB), NOTHING);
  }
  assert.equal(plan([HARBOR, withPanes("fresh", "f1", 1)], NEW_SPACE).closeKind, "space");
  assert.equal(plan([HARBOR, withPanes("kestrel", "k2", 1)], NEW_TAB).closeKind, "tab");
  const other = [
    HARBOR,
    {
      id: "kestrel",
      tabs: [
        { id: "k1", panes: 4 },
        { id: "k2", name: TITLE, panes: 1 },
      ],
    },
  ];
  assert.equal(plan(other, NEW_TAB).closeKind, "tab", "panes of another tab are no matter");
});

test("the person is moved only when they look at what closes and did launch to look at it", () => {
  const after = [HARBOR, KESTREL_AFTER];
  const stays = { ...NOTHING, closeKind: "tab", closeId: "k2" };
  assert.deepEqual(plan(after, NEW_TAB, { wasBackground: true }), stays, "a background launch");
  assert.deepEqual(plan(after, NEW_TAB, { focusedTabId: "k1" }), stays, "another tab of that space");
  assert.deepEqual(plan(after, NEW_TAB, { focusedSpaceId: "harbor", focusedTabId: "h1" }), stays, "back already");
  const fresh = [HARBOR, space("fresh", ["f1", TITLE])];
  assert.equal(plan(fresh, NEW_SPACE, { focusedTabId: null }).restoreFocus, true, "the new space is on screen");
  assert.equal(plan(fresh, NEW_SPACE, { wasBackground: true }).restoreFocus, false);
});

test("nobody is taken to a space or a tab that is closed by now", () => {
  assert.deepEqual(plan([KESTREL_AFTER], NEW_TAB), { ...NOTHING, closeKind: "tab", closeId: "k2" });
  assert.equal(plan([HARBOR, KESTREL_AFTER], NEW_TAB, { previousSpaceId: null }).restoreFocus, false);
  const tabGone = plan([space("harbor", ["h2", "zsh"]), KESTREL_AFTER], NEW_TAB);
  assert.deepEqual([tabGone.restoreFocus, tabGone.restoreSpaceId, tabGone.restoreTabId], [true, "harbor", null]);
  const sameSpace = plan([KESTREL_AFTER], NEW_TAB, { previousSpaceId: "kestrel", previousTabId: "k1" });
  assert.deepEqual([sameSpace.restoreSpaceId, sameSpace.restoreTabId], ["kestrel", "k1"]);
});

test("the button says what Undo does not do", () => {
  assert.equal(
    UNDO_TOOLTIP,
    "Closes this session and brings your text back. Files the agent already changed stay changed.",
  );
});
