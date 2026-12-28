// Runs the real dialog (main.js) under plain Node: stand-ins for the two UI packages record what
// is drawn, a host object answers the app's calls, and time moves only when a test says so. A test
// can then type, press Enter and click a button by its id, and read what the dialog did.
import { createModSandbox, memoryHost, SANDBOX_HOME } from "./mod-sandbox.mjs";

const UI_KEY = "__dialogHarnessUi";

// Every builder call returns the same element, so any chain the dialog writes is accepted. Only
// what a test reads is kept: ids, handlers, children and text.
const UI_KIT = `const ui = () => globalThis[${JSON.stringify(UI_KEY)}];
export function element(kind) {
  const node = { kind, id: null, handlers: {}, kids: [] };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key === "node") return target;
      if (typeof key === "symbol" || key === "then") return undefined;
      return (...args) => {
        if (key === "id") {
          target.id = args[0];
          ui()?.elements.set(args[0], target);
        } else if (key === "tab_index") target.tab = args[0];
        else if (key === "tooltip") target.tip = args[0];
        else if (key.startsWith("on_")) target.handlers[key.slice(3)] = args.at(-1);
        else if (key === "child" || key === "content") target.kids.push(args[0]?.node ?? args[0]);
        else if (key === "children") target.kids.push(...args[0].map((kid) => kid?.node ?? kid));
        else if (key === "when" && args[0]) args[1](proxy);
        return proxy;
      };
    },
  });
  return proxy;
}
export class View {}
export const div = () => element("div");
export const image = () => element("image");
export const svg = () => element("svg");
`;

const UI_BASE = `import { element } from "gpui-kit";
export const h_flex = () => element("h_flex");
export const v_flex = () => element("v_flex");
export const Input = { new: () => element("input") };
// A one-line text box: what a test types goes in with set_value().
export const InputState = {
  new({ value = "", placeholder = "" } = {}) {
    const state = {
      text: value,
      placeholder,
      listeners: {},
      on: (name, fn) => { state.listeners[name] = fn; },
      value: () => state.text,
      set_value: (next) => { state.text = next; },
      focus: () => {},
      release: () => true,
    };
    return state;
  },
};
export const ScrollHandle = {
  new() {
    const handle = { shown: [], scroll_to_item: (index) => { handle.shown.push(index); } };
    return handle;
  },
};
export const Popover = { new: (id) => element("popover").id(id) };
export const Textarea = { new: () => element("textarea") };
export const TextareaState = {
  new({ value = "", placeholder = "" } = {}) {
    const listeners = {};
    const state = {
      text: value,
      placeholder,
      listeners,
      on: (name, fn) => { listeners[name] = fn; },
      value: () => state.text,
      set_value: (next) => { state.text = next; },
      replace: (insert) => { state.text += insert; },
      set_soft_wrap: () => {},
      focus: () => {},
    };
    return state;
  },
};
`;

export function createDialogSandbox(label, edits = {}) {
  return createModSandbox(label, { "gpui-kit": UI_KIT, "gpui-base": UI_BASE }, edits);
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Opens one dialog (or corner runner, with props.role "runner") against a fresh in-memory host.
 * @returns the view plus the levers a test pulls
 */
export async function openDialog(
  sandbox,
  View,
  { files = {}, props = {}, agents = ["claude"], shared = {}, host: extra = {} } = {},
) {
  const sharedState = new Map(Object.entries(shared));
  const timers = [];
  const opened = new Set();
  let windows = 0;
  let now = 0;
  const ui = { elements: new Map() };
  globalThis[UI_KEY] = ui;

  const host = sandbox.setHost({
    ...memoryHost({ files }),
    overlays: [],
    closedOverlays: [],
    commands: [],
    props: () => ({ overlay: "overlay-1", ...props }),
    shared: (key) => sharedState.get(key) ?? null,
    setShared: (key, value) =>
      value === null || value === undefined ? sharedState.delete(key) : sharedState.set(key, value),
    spaces: () => [{ id: "space-1", name: "sandbox", active: true, machine: null, folder: "/srv/sandbox/project" }],
    focused: () => null,
    panes: () => [],
    machines: () => [],
    keys: () => [],
    layout: () => null,
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: (_target, key) => String(key) }),
    // An agent is given by its id, or as the full entry of Herdr's agent table.
    knownAgents: async () =>
      agents.map((agent) =>
        typeof agent === "string" ? { key: agent, name: agent, run: [agent], installed: true } : agent,
      ),
    nextCommand: () => new Promise(() => {}),
    pickFiles: async () => [],
    pickFolder: async () => null,
    openOverlay: (spec) => host.overlays.push(spec),
    closeOverlay: (id) => host.closedOverlays.push(id),
    run: (name, args) => host.commands.push({ name, args }),
    ...extra,
  });
  host.sharedState = sharedState;

  const cx = {
    notify: () => {},
    stop_propagation: () => {},
    focus_handle: () => ({}),
    write_to_clipboard: () => {},
    spawn: (fn) => Promise.resolve().then(() => fn(cx)),
    sleep: (ms) => new Promise((resolve) => timers.push({ at: now + ms, fn: resolve })),
    timer: {
      after(ms, fn) {
        const timer = {
          at: now + ms,
          fn: () => fn(cx),
          cancelled: false,
          cancel: () => {
            timer.cancelled = true;
          },
        };
        timers.push(timer);
        return timer;
      },
      every: () => ({ cancel: () => {} }),
    },
  };

  /** Lets everything already started run to a standstill. */
  async function settle() {
    for (let i = 0; i < 12; i++) await turn();
  }

  /** Moves the clock forward, firing each timer that comes due, in order. */
  async function advance(ms) {
    const until = now + ms;
    for (;;) {
      await settle();
      const due = timers.filter((t) => !t.cancelled && t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      now = Math.max(now, due.at);
      due.fn();
    }
    now = until;
    await settle();
  }

  const textOf = (node) => (node && typeof node === "object" ? node.kids.map(textOf).join(" ") : String(node ?? ""));

  /**
   * Opens one window of the mod on this host and this clock.
   * @param {object | null} own the props of a window opened beside the first one; null for the first
   */
  async function mount(own) {
    const mine = own ? { elements: new Map() } : ui;
    const view = new View();
    if (own) {
      // A window knows itself by its props. The stand-in host has one set of them, so a second
      // window is given its own while it starts, and is told apart when it closes itself.
      const asItself = (work) => {
        const first = host.props;
        host.props = () => own;
        try {
          return work();
        } finally {
          host.props = first;
        }
      };
      asItself(() => view.init({}, cx));
      view.closeSelfOverlay = () => asItself(() => View.prototype.closeSelfOverlay.call(view));
    } else view.init({}, cx);
    await settle();
    return levers(view, mine);
  }

  const levers = (view, ui) => {
    const draw = () => {
      globalThis[UI_KEY] = ui;
      ui.elements.clear();
      return view.render(cx).node;
    };
    return {
      view,
      cx,
      host,
      /** Opens the window an openOverlay() call asked for. */
      openBeside: (spec, overlay = `beside-${++windows}`) => mount({ ...spec.props, overlay }),
      /** The Undo pills launched so far, opened as Herdr would, the oldest first. */
      async openPills() {
        const asked = host.overlays.filter((spec) => spec.props?.role === "undo" && !opened.has(spec));
        const pills = [];
        for (const spec of asked) {
          opened.add(spec);
          pills.push(await mount({ ...spec.props, overlay: `pill-${++windows}` }));
        }
        return pills;
      },
      /** Lets every Undo pill run out unpressed: what was launched is learned from then. */
      async letPillsGo() {
        const pills = await this.openPills();
        await advance(9000);
        return pills;
      },
      settle,
      advance,
      /** Everything on screen as one string. */
      screenText: () => textOf(draw()),
      /** The ids of everything on screen. */
      ids() {
        draw();
        return [...ui.elements.keys()];
      },
      /** The text inside the element with this id, or null when it is not on screen. */
      textIn(id) {
        draw();
        return ui.elements.has(id) ? textOf(ui.elements.get(id)) : null;
      },
      /** The element with this id as last drawn, or null when it is not on screen. */
      find(id) {
        draw();
        return ui.elements.get(id) ?? null;
      },
      async click(id) {
        draw();
        const target = ui.elements.get(id);
        if (!target?.handlers.click) throw new Error(`nothing to click with id ${id}`);
        target.handlers.click({}, cx);
        await settle();
      },
      async type(text) {
        view.editor.set_value(text);
        view.editor.listeners.change({}, cx);
        await settle();
      },
      async pressEnter() {
        view.editor.listeners.submit({}, cx);
        await settle();
      },
      /** Sends a key to the window, as the host does for one no text box took. */
      async pressKey(key, modifiers = {}) {
        view.onKeyDown({ key, modifiers }, cx);
        await settle();
      },
      /** Moves the pointer onto the element with this id, or off it. */
      hover(id, hovered) {
        draw();
        ui.elements.get(id).handlers.hover(hovered, cx);
      },
      async close() {
        await view.close(cx);
        await settle();
      },
    };
  };
  return mount(null);
}

// Herdr never gives an id twice, and every window of the mod remembers the tabs it took for its own.
let idsGiven = 0;

/**
 * Spaces and tabs that change as Herdr's do: a launch opens a tab and looks at it, a close takes one
 * away. `open` is the list as it is now, for a test to look at and to change.
 * @param {object[]} open the spaces at the start, each with its tabs
 * @param {{ space: string, tab: string }} at what the person looks at; `made` lists the tabs opened
 */
export function liveSpaces(open, at) {
  const state = { open, at, commands: [], made: [] };
  const addTab = (space, name) => {
    const tab = { id: `new-tab-${++idsGiven}`, name };
    state.made.push(tab.id);
    space.tabs.push(tab);
    return tab;
  };
  state.run = (name, args = {}) => {
    state.commands.push({ name, args });
    if (name === "tab.new" || name === "space.new") {
      let space = state.open.find((one) => one.id === args.space);
      if (name === "space.new") {
        space = { id: `new-space-${++idsGiven}`, name: args.name, machine: null, folder: args.folder, tabs: [] };
        state.open.push(space);
      }
      const tab = addTab(space, name === "space.new" ? args.tab : args.name);
      if (args.focus !== false) state.at = { space: space.id, tab: tab.id };
    } else if (name === "space.close") state.open = state.open.filter((space) => space.id !== args.id);
    else if (name === "tab.close") {
      for (const space of state.open) space.tabs = space.tabs.filter((tab) => tab.id !== args.id);
    }
  };
  /** What the mod asked of Herdr, by name, without the launches. */
  state.asked = () => state.commands.filter(({ name }) => !name.endsWith(".new"));
  state.launches = () => state.commands.filter(({ name }) => name === "tab.new" || name === "space.new");
  state.tabIds = () => state.open.flatMap((space) => space.tabs.map((tab) => tab.id));
  state.host = { spaces: () => state.open, focused: () => state.at, run: state.run };
  return state;
}

export { SANDBOX_HOME };
