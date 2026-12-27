// One made-up key for every prefix the scrubber knows a key by, each standing alone: no name such
// as TOKEN= before it for another rule to catch it by. Round 4 of the red team deleted the rows
// for Stripe, npm and Hugging Face keys from the scrubber and every test still passed, because
// the fixture's keys of those kinds all came after a name.
//
// Each key is put together from pieces at load time: written out whole, the shapes would trip this
// repo's own clean-room scan and any secret scanner that guards a push.

const j = (...parts) => parts.join("");

const LETTERS_AND_DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** `length` characters of `chars`, the same for the same seed: a counter run through a fixed shuffle. */
function madeUp(length, seed, chars = LETTERS_AND_DIGITS) {
  let state = seed;
  let out = "";
  for (let i = 0; i < length; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    out += chars[state % chars.length];
  }
  return out;
}

const HEX = "0123456789abcdef";
const UPPER_AND_DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const BARE_KEYS = [
  { kind: "OpenAI", key: j("s", "k-", "proj-", madeUp(40, 1)) },
  { kind: "Anthropic", key: j("s", "k-", "ant-api03-", madeUp(60, 2)) },
  { kind: "Stripe secret, live", key: j("s", "k_", "live_", madeUp(24, 3)) },
  { kind: "Stripe secret, test", key: j("s", "k_", "test_", madeUp(24, 4)) },
  { kind: "Stripe restricted, live", key: j("r", "k_", "live_", madeUp(24, 5)) },
  { kind: "Stripe restricted, test", key: j("r", "k_", "test_", madeUp(24, 6)) },
  ...["p", "o", "u", "s", "r"].map((letter, i) => ({
    kind: `GitHub gh${letter}_`,
    key: j("gh", letter, "_", madeUp(36, 10 + i)),
  })),
  { kind: "GitHub fine-grained", key: j("github", "_pat_", madeUp(22, 20), "_", madeUp(59, 21)) },
  { kind: "Google", key: j("AI", "za", madeUp(35, 22)) },
  { kind: "AWS access key id", key: j("AK", "IA", madeUp(16, 23, UPPER_AND_DIGITS)) },
  { kind: "AWS temporary key id", key: j("AS", "IA", madeUp(16, 24, UPPER_AND_DIGITS)) },
  ...["a", "b", "e", "o", "p", "r", "s"].map((letter, i) => ({
    kind: `Slack xox${letter}-`,
    key: j("xo", "x", letter, "-", "2403948-88213944-", madeUp(24, 30 + i)),
  })),
  { kind: "npm", key: j("np", "m_", madeUp(36, 40)) },
  { kind: "SendGrid", key: j("S", "G.", madeUp(22, 41), ".", madeUp(43, 42)) },
  { kind: "Hugging Face", key: j("h", "f_", madeUp(34, 43)) },
  { kind: "Twilio key", key: j("S", "K", madeUp(32, 44, HEX)) },
  { kind: "Twilio account", key: j("A", "C", madeUp(32, 45, HEX)) },
  { kind: "TypeSafe", key: j("t", "s_", madeUp(40, 46)) },
  { kind: "web token", key: j("eyJ", madeUp(33, 47), ".eyJ", madeUp(60, 48), ".", madeUp(43, 49)) },
];

/** Ways a key gets into a request with nothing before it that says what it is. */
export const BARE_FRAMES = {
  "in a sentence": (key) => `the deploy broke after i rotated ${key} yesterday, can you look`,
  "in backticks": (key) => `it prints \`${key}\` in the log and then stops`,
  "after a label that is no secret's name": (key) => `the value: ${key}`,
  "in a curl line": (key) => `curl -u ${key}: https://api.example.invalid/v1/charges`,
  "on a line of its own": (key) => `this is what the vault gave me\n${key}\nand the call still fails`,
};
