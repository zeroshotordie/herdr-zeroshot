// Where a draft says the work should go.
// Pure ES module (zero "herdr" or UI imports), and no model: the draft is read here, on this
// computer, against the names of the places the person already uses.
//
// decidePlace() answers by rules alone. The answer is "move" (the draft starts with one place), "offer" (it names one in any other spot)
// or "stay". When in doubt a form is left out: a missed move costs one click, a wrong move
// costs a session in the wrong folder. Cues are English only, and a name is matched as whole
// words, so writing without spaces between words moves nothing.
//
// extractPlaceCandidates() answers nothing: it lists the places the person's own words name, for a
// model to judge. Pasted text, code, quotes and paths are no words of theirs.

import { isCommonName, LEARN_LIMITS, nameKey } from "./learn-core.js";
import {
  CARRY_ON_WORDS,
  CUE_AFTER_WORDS,
  CUE_ARTICLES,
  CUE_BEFORE_PAIRS,
  CUE_BEFORE_WORDS,
  EXPLICIT_PROJECT_NOUNS,
  EXPLICIT_STAY_PHRASES,
  HERE_HANDS_OVER_BEFORE,
  LEAVE_IT_PHRASES,
  LIKE_AS_A_WISH_AFTER,
  NEVER_WORDS,
  STAY_POINTERS,
  STAY_WORDS,
} from "./place-words.js";

/**
 * A place as the matcher takes it. Anything else on the object is left alone and handed back.
 * @typedef {object} Place
 * @property {string} path
 * @property {string} name
 * @property {string[]} [nicknames]
 */
/**
 * One way a key in a draft can name a place.
 * @typedef {object} KeyHit
 * @property {number} at the place's position in the index
 * @property {boolean} nickname the key is a nickname: the person made it, so it needs no cue
 * @property {boolean} common the key is a name too ordinary to move on one cue
 */
/**
 * A list of places with the keys of their names and nicknames worked out, once.
 * @typedef {object} PlaceIndex
 * @property {Place[]} places
 * @property {Map<string, KeyHit[]>} byKey
 * @property {Set<string>} stems how every key starts: its first character, its first two, up to eight
 */
/**
 * What the dialog knows when it asks.
 * @typedef {object} PlaceContext
 * @property {string | null} [current] the path of the place the target is in now
 * @property {boolean} [pairedMachine] the target is on a paired machine: nothing moves
 * @property {boolean} [handPicked] the person chose the target by hand: nothing moves
 */
/**
 * @typedef {object} PlaceDecision
 * @property {"move" | "offer" | "stay"} action
 * @property {Place | null} place the place to move to or to offer; null for stay
 * @property {string} reason one of PLACE_REASONS
 */
/**
 * One word of the draft, as the matcher reads it.
 * @typedef {object} Word
 * @property {string} key
 * @property {string} lastKey the key when the word ends a name: a trailing possessive is dropped
 * @property {boolean} skip a link, a path or an email address: never part of a name
 * @property {boolean} gap the word does not follow straight on the one before
 * @property {boolean} closes punctuation ends the word, so nothing follows straight on it
 * @property {boolean} dashAfter a dash follows the word
 * @property {boolean} never one of the never-words
 * @property {boolean} owns the word ends in a possessive: "kestrel's"
 * @property {boolean} asks a question mark follows the word
 * @property {number} from where the word starts in the draft
 * @property {number} to where the word ends in the draft
 */
/**
 * A run of words whose joined key is a place's.
 * @typedef {object} Mention
 * @property {number} start the first word
 * @property {number} end one past the last word
 * @property {KeyHit[]} hits
 */

/**
 * A place the draft names, for a judge.
 * @typedef {object} PlaceCandidate
 * @property {Place} place
 * @property {string} surface the name as the person typed it, without the possessive and the
 *   punctuation around it. This, and nothing else about the place, may be sent to a judge.
 * @property {boolean} isCurrent the target is in this place already
 */
/**
 * @typedef {object} PlaceCandidates
 * @property {PlaceCandidate[]} candidates in the order the draft names them
 * @property {PlaceCandidate[]} nonCurrent those of them the target is not in: with none there is
 *   nothing to ask
 * @property {string} reason one of PLACE_REASONS, or OVERFLOW_REASON
 */

/** Why the matcher answered as it did, as one word for the dialog and the tests. */
export const PLACE_REASONS = Object.freeze({
  // move
  start: "start",
  twoSided: "two-sided",
  cueBefore: "cue-before",
  cueAfter: "cue-after",
  nickname: "nickname",
  // offer
  mentioned: "mentioned",
  notLeading: "not-leading",
  inSentence: "in-a-sentence",
  // stay
  empty: "empty",
  pairedMachine: "paired-machine",
  handPicked: "hand-picked",
  stayWord: "stay-word",
  tie: "tie",
  neverWord: "never-word",
  leaveIt: "leave-it",
  commonWord: "common-word",
  alreadyThere: "already-there",
  noPlace: "no-place",
});

// However long the draft, no more of it than this is looked at: Herdr's engine takes about a
// millisecond and a half to step through a thousand characters, and the draft is read again on
// every change to it. A draft that runs on past this counts as having a boundary, so only its
// opening is read. Nothing is lost by that: 150 words, the most that is ever read, fit in it
// several times over.
const SCAN_CHARS = 8 * 1024;
// Words are kept up to here; the rest of the scan only looks for a boundary.
const KEPT_TOKENS = 4 * LEARN_LIMITS.paragraphWords;

const keysOf = (/** @type {readonly string[]} */ words) => new Set(words.map(nameKey));
const CUE_BEFORE = keysOf(CUE_BEFORE_WORDS);
const CUE_PAIRS = CUE_BEFORE_PAIRS.map(([first, second]) => [nameKey(first), nameKey(second)]);
const ARTICLES = keysOf(CUE_ARTICLES);
const CUE_AFTER = keysOf(CUE_AFTER_WORDS);
const NEVER = keysOf(NEVER_WORDS);
const CARRY_ON = keysOf(CARRY_ON_WORDS);
const WISH_BEFORE_LIKE = keysOf(LIKE_AS_A_WISH_AFTER);
const LEAVE_IT = LEAVE_IT_PHRASES.map((phrase) => phrase.split(" ").map(nameKey));
const LIKE = nameKey("like");
const STAY = keysOf(STAY_WORDS);
const POINTERS = keysOf(STAY_POINTERS);
/** @type {Set<number>} */
const NO_CLAUSE_ENDS = new Set();

/** @param {number} code */
function isLineBreak(code) {
  return code === 0x0a || code === 0x0d || code === 0x0b || code === 0x0c || code === 0x2028 || code === 0x2029;
}

/** @param {number} code */
function isSpace(code) {
  if (code === 0x20 || code === 0x09 || isLineBreak(code)) return true;
  if (code < 0xa0) return false;
  return (
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  );
}

// A mark that opens quoted text wherever it stands, and one that does so only at the start of a
// word or after a bracket: inside a word a straight or curly single mark is an apostrophe.
const QUOTE_ANYWHERE = new Set([
  0x22, 0x2018, 0x201a, 0x201b, 0x201c, 0x201d, 0x201e, 0x201f, 0x2039, 0xab, 0x300c, 0x300e,
]);
const APOSTROPHE = 0x27;
const CURLY_APOSTROPHE = 0x2019;
const OPEN_BRACKETS = new Set([0x28, 0x5b, 0x7b]);
const COLON = 0x3a;
const BACKTICK = 0x60;
const TILDE = 0x7e;
const EM_DASH = 0x2014;
const EN_DASH = 0x2013;
const DASH_TOKEN = "\u2014";
// A long dash with a word right against it joins two words ("kestrel\u2014based"): no word follows
// straight on, but it is not the dash of the start form.
const GAP_TOKEN = "";

/**
 * Cuts the start of a draft into its words, up to the first boundary: a line break, a colon
 * followed by a space or the end of the text, an opening quotation mark, a code fence, or an
 * unbroken run of more than forty characters. One pass, one character at a time, with no pattern,
 * over the first 8 KB at most, so a megabyte of pasted text costs no more than a long sentence.
 * @param {string} text
 * @returns {{ tokens: string[], ends: number[], boundary: "line" | "colon" | "quote" | "fence" | "run" | "length" | null }}
 *   `ends` says where each token ends in the text
 */
function readTokens(text) {
  const end = Math.min(text.length, SCAN_CHARS);
  // A copy of the part that is read: stepping through a short text is quicker than through a long one.
  const head = text.length > SCAN_CHARS + 2 ? text.slice(0, SCAN_CHARS + 2) : text;
  /** @type {string[]} */
  const tokens = [];
  /** @type {number[]} */
  const ends = [];
  let at = 0;
  while (at < end && isSpace(head.charCodeAt(at))) at += 1;
  let start = -1;
  /** @param {number} upTo */
  const close = (upTo) => {
    if (start >= 0 && upTo > start && tokens.length < KEPT_TOKENS) {
      tokens.push(head.slice(start, upTo));
      ends.push(upTo);
    }
    start = -1;
  };
  for (; at < end; at += 1) {
    const code = head.charCodeAt(at);
    // Most characters are a letter, a digit or plain punctuation inside a word: nothing to ask.
    const plain =
      code > 0x20 &&
      code < 0x7f &&
      code !== 0x22 &&
      code !== APOSTROPHE &&
      code !== COLON &&
      code !== BACKTICK &&
      code !== TILDE;
    if (!plain) {
      if (isSpace(code)) {
        close(at);
        if (isLineBreak(code)) return { tokens, ends, boundary: "line" };
        continue;
      }
      if (
        QUOTE_ANYWHERE.has(code) ||
        ((code === APOSTROPHE || code === CURLY_APOSTROPHE) &&
          (start < 0 || OPEN_BRACKETS.has(head.charCodeAt(at - 1))))
      ) {
        close(at);
        return { tokens, ends, boundary: "quote" };
      }
      if (code === COLON && (at + 1 >= text.length || isSpace(head.charCodeAt(at + 1)))) {
        close(at);
        return { tokens, ends, boundary: "colon" };
      }
      if (
        (code === BACKTICK || code === TILDE) &&
        head.charCodeAt(at + 1) === code &&
        head.charCodeAt(at + 2) === code
      ) {
        close(at);
        return { tokens, ends, boundary: "fence" };
      }
      if (code === EM_DASH || code === EN_DASH) {
        close(at);
        const apart = isSpace(head.charCodeAt(at - 1)) && (at + 1 >= text.length || isSpace(head.charCodeAt(at + 1)));
        if (tokens.length < KEPT_TOKENS) {
          tokens.push(apart ? DASH_TOKEN : GAP_TOKEN);
          ends.push(at + 1);
        }
        continue;
      }
    }
    if (start < 0) start = at;
    else if (at - start >= LEARN_LIMITS.boundaryRunChars) return { tokens, ends, boundary: "run" };
  }
  close(end);
  return { tokens, ends, boundary: end < text.length ? "length" : null };
}

const ONLY_DASHES = /^[-\u2013\u2014]+$/;
const TRAILING_CLOSERS = /[,.;:!?)\]}'"\u2019\u201d]+$/;
const ENDS_A_CLAUSE = /[,.;:!?)\]}]['"\u2019\u201d]*$/;
const OPENS_A_GROUP = /^[([{]/;
const POSSESSIVE = /['\u2019]s$/i;
const NOT_CONTRACTED = /n['\u2019]t$/i;
const EMAIL = /[^\s@]@[^\s@]/;
const WEB_ADDRESS = /^www\./i;

/**
 * @param {string} raw one word as typed
 * @returns {boolean} true for a link, a path or an email address
 */
function isAddress(raw) {
  return raw.includes("/") || raw.includes("\\") || raw.startsWith("~") || EMAIL.test(raw) || WEB_ADDRESS.test(raw);
}

/**
 * @param {string[]} tokens
 * @param {number} most how many words to make at most
 * @param {number[]} [ends] where each token ends in the draft
 * @returns {Word[]} the tokens that are words; dashes and other bare punctuation only leave a gap
 */
function toWords(tokens, most, ends = []) {
  /** @type {Word[]} */
  const words = [];
  let gap = false;
  for (const [at, raw] of tokens.entries()) {
    if (words.length >= most) break;
    const skip = isAddress(raw);
    const key = skip ? "" : nameKey(raw);
    if (!skip && !key) {
      // Punctuation on its own, or a picture: no word, and what stands on either side is apart.
      if (ONLY_DASHES.test(raw) && words.length && !gap) words[words.length - 1].dashAfter = true;
      gap = true;
      continue;
    }
    const stem = raw.replace(TRAILING_CLOSERS, "");
    const previous = words[words.length - 1];
    words.push({
      key,
      lastKey: !skip && POSSESSIVE.test(stem) ? nameKey(stem.slice(0, -2)) : key,
      skip,
      gap: gap || Boolean(previous?.closes) || OPENS_A_GROUP.test(raw),
      closes: ENDS_A_CLAUSE.test(raw) || raw.endsWith("-"),
      // Only a dash that stands apart: "cedar- or drift-like" has none after its first word.
      dashAfter: false,
      never: !skip && (NEVER.has(key) || NOT_CONTRACTED.test(stem)),
      owns: !skip && POSSESSIVE.test(stem),
      asks: raw.slice(stem.length).includes("?"),
      from: Math.max(0, (ends[at] ?? 0) - raw.length),
      to: ends[at] ?? 0,
    });
    gap = false;
  }
  return words;
}

// A line of a stack trace says where a program was, never where the work should go: a frame
// ("at run (file.js:4:2)", "at file.js:4:2"), or the line a Python or a debugger trace starts with.
const STACK_TRACE_LINES = [
  /^\s*at\s+\S+\s+\(.+:\d+(?::\d+)?\)\s*$/,
  /^\s*at\s+\S+:\d+:\d+\s*$/,
  /^\s*Traceback \(most recent call last\)/,
  /^\s*File\s+\S+,\s+line\s+\d+/,
  /^\s*#\d+\s+0x[0-9a-f]+\s+in\s/i,
];
const FIRST_LINE_CHARS = 240;

/** @param {string} text */
function startsWithStackTrace(text) {
  let end = 0;
  while (end < text.length && end < FIRST_LINE_CHARS && !isLineBreak(text.charCodeAt(end))) end += 1;
  const line = text.slice(0, end);
  return STACK_TRACE_LINES.some((shape) => shape.test(line));
}

const STEM_CHARS = 8;
/** @type {WeakMap<object, PlaceIndex>} */
const indexes = new WeakMap();

/**
 * Works out the key of every name and nickname, once for a list of places.
 * @param {unknown} places the places Auto may use
 * @returns {PlaceIndex}
 */
export function indexPlaces(places) {
  /** @type {PlaceIndex} */
  const index = { places: [], byKey: new Map(), stems: new Set() };
  /**
   * @param {unknown} name
   * @param {number} at
   * @param {boolean} nickname
   */
  const add = (name, at, nickname) => {
    const key = nameKey(name);
    // One character is too little to tell a name from a letter.
    if (key.length < 2) return;
    const hits = index.byKey.get(key) ?? [];
    const had = hits.find((hit) => hit.at === at);
    // A place whose nickname is its own name moves as a nickname does.
    if (had) had.nickname ||= nickname;
    else hits.push({ at, nickname, common: !nickname && isCommonName(name) });
    index.byKey.set(key, hits);
    for (let length = Math.min(STEM_CHARS, key.length); length > 0; length -= 1) index.stems.add(key.slice(0, length));
  };
  for (const place of Array.isArray(places) ? places : []) {
    if (!place || typeof place !== "object" || typeof place.path !== "string" || typeof place.name !== "string")
      continue;
    const at = index.places.push(place) - 1;
    add(place.name, at, false);
    for (const nickname of Array.isArray(place.nicknames) ? place.nicknames : []) add(nickname, at, true);
  }
  return index;
}

/**
 * @param {unknown} places a list of places, or the index of one
 * @returns {PlaceIndex}
 */
function indexFor(places) {
  if (places && typeof places === "object" && !Array.isArray(places)) {
    const given = /** @type {PlaceIndex} */ (places);
    return given.byKey instanceof Map && Array.isArray(given.places) ? given : indexPlaces(null);
  }
  if (!Array.isArray(places)) return indexPlaces(null);
  let index = indexes.get(places);
  if (!index) {
    index = indexPlaces(places);
    indexes.set(places, index);
  }
  return index;
}

/**
 * Every run of one to five whole words whose joined key is a place's. A run that lies inside a
 * longer one is dropped: "pebble v2" names the place pebble-v2, not the place pebble.
 * @param {Word[]} words
 * @param {PlaceIndex} index
 * @returns {Mention[]}
 */
function findMentions(words, index) {
  /** @type {Mention[]} */
  const found = [];
  for (let start = 0; start < words.length; start += 1) {
    let joined = "";
    for (let end = start; end < words.length && end - start < LEARN_LIMITS.mentionWords; end += 1) {
      const word = words[end];
      if (word.skip || (end > start && word.gap)) break;
      const hits = index.byKey.get(joined + word.lastKey);
      if (hits) found.push({ start, end: end + 1, hits });
      joined += word.key;
    }
  }
  return found.filter(
    (one) =>
      !found.some(
        (other) =>
          other !== one &&
          other.start <= one.start &&
          other.end >= one.end &&
          other.end - other.start > one.end - one.start,
      ),
  );
}

/**
 * Where the cue before a mention starts: "in", "into", "inside" or "within", or "work on",
 * "working on", "go to", "switch to" or "move to", then "the", "my" or "our" if the person wrote one.
 * @param {Word[]} words
 * @param {number} start the mention's first word
 * @returns {number} the cue's first word, or -1 when there is none
 */
function cueBefore(words, start) {
  let at = start - 1;
  if (at >= 0 && ARTICLES.has(words[at].key) && !words[start].gap) at -= 1;
  if (at < 0 || words[at + 1].gap) return -1;
  if (CUE_BEFORE.has(words[at].key)) return at;
  if (at < 1 || words[at].gap) return -1;
  return CUE_PAIRS.some(([first, second]) => words[at - 1].key === first && words[at].key === second) ? at - 1 : -1;
}

/**
 * @param {Word[]} words
 * @param {number} end one past the mention's last word
 * @returns {boolean} true when "repo", "project", "folder" or the like follows straight on
 */
function cueAfter(words, end) {
  return end < words.length && !words[end].gap && CUE_AFTER.has(words[end].key);
}

/**
 * True when one of the never-words stands in the four words before the mention, counted from
 * where its form starts, so that a cue does not use up the window. The window ends at an earlier
 * place whose name closes a clause: in "do not touch kestrel, work in marigold" the "not" is
 * about kestrel.
 * @param {Word[]} words
 * @param {number} formStart the first word of the cue, or of the mention when it has none
 * @param {Set<number>} clauseEnds the last words of other mentions that punctuation closes
 * @param {number} [reach] how many words before the form are read
 */
function hasNeverWord(words, formStart, clauseEnds, reach = LEARN_LIMITS.guardWords) {
  for (let at = formStart - 1; at >= 0 && at >= formStart - reach; at -= 1) {
    if (clauseEnds.has(at)) return false;
    const word = words[at];
    if (!word.never) continue;
    // "I would like you to go into kestrel" asks for something; it compares nothing.
    if (word.key === LIKE && at > 0 && WISH_BEFORE_LIKE.has(words[at - 1].key)) continue;
    return true;
  }
  return false;
}

/**
 * @param {Word[]} words
 * @param {number} at
 * @returns {boolean} true for "here", or "this" or "current" before "repo", "project" and the like
 */
function staysAt(words, at) {
  if (STAY.has(words[at].key)) return true;
  return POINTERS.has(words[at].key) && cueAfter(words, at + 1);
}

/** @param {Word[]} words */
const saysStay = (words) => words.some((_, at) => staysAt(words, at));

/**
 * @param {"move" | "offer" | "stay"} action
 * @param {string} reason
 * @param {Place | null} [place]
 * @returns {PlaceDecision}
 */
const decision = (action, reason, place = null) => ({ action, place, reason });

// How the rest of a draft is cut into words. Unlike the opening it is read to the end, whatever is
// in it: quotes, code and pasted lines too. Marks that glue two words together part them here.
const REST_TOKENS =
  /[^\s\u2013\u2014\u2026,;:|=+&"\u201c-\u201f\u00ab\u00bb()[\]{}<>`\u3000-\u3002]+[,;:|=+&"\u201d)\]}>`]?/g;
const ENDS_IN_GLUE = /[,;:|=+&")\]}>`\u201d]$/;

/**
 * Whether a form that stands at the start of a draft means the place itself. "In kestrel's, x" is
 * about something of kestrel's, and a question mark ("work on kestrel? we froze that") asks about
 * the place.
 * @param {Word[]} words
 * @param {number} end one past the name's last word
 * @param {boolean} after a cue follows the name
 */
function meansThePlace(words, end, after) {
  if (words[end - 1].asks || (after && words[end].asks)) return false;
  return after || !words[end - 1].owns;
}

// What may follow a place that has a cue on one side only, if the draft goes on: a comma, a colon, a
// dash with a space on both sides, "and" or "then". All on the same line, for a dash on the next
// line is a bullet.
const SETS_THE_PLACE_APART =
  /^(?:[^\S\r\n\u2028\u2029]*[,:](?:\s|$)|[^\S\r\n\u2028\u2029]+(?:[-\u2013\u2014]+(?:\s|$)|(?:and|then)(?![\p{L}\p{N}])))/iu;

/**
 * Whether the words after a place set it apart from what is said about it. In "switch to vite for
 * faster reloads" and "work on the stripe checkout" the name is part of the sentence.
 * @param {string} text
 * @param {number} end where the form's last word ends, its punctuation included
 */
function setApart(text, end) {
  if (text[end - 1] === ",") return true;
  const next = text.slice(end, end + SCAN_CHARS);
  return next.trim() ? SETS_THE_PLACE_APART.test(next) : end + SCAN_CHARS >= text.length;
}

/**
 * What the words just after the place that leads a draft say about it.
 * @param {string} text
 * @param {number} from where the form ends
 * @returns {string | null} the reason to stay: a never-word, a stay word or a "leave it" that
 *   starts within the first three words, or null
 */
function toldToLeave(text, from) {
  // A few words more than are asked about, for the phrases; none of them is long.
  const tokens = text.slice(from, from + 1024).match(REST_TOKENS) ?? [];
  const words = toWords(tokens, LEARN_LIMITS.leadGuardWords + 3);
  for (let at = 0; at < words.length && at < LEARN_LIMITS.leadGuardWords; at += 1) {
    if (hasNeverWord(words, at + 1, NO_CLAUSE_ENDS, 1)) return PLACE_REASONS.neverWord;
    if (staysAt(words, at)) return PLACE_REASONS.stayWord;
    if (LEAVE_IT.some((phrase) => phrase.every((key, k) => words[at + k]?.key === key))) return PLACE_REASONS.leaveIt;
  }
  return null;
}

// Herdr's engine must be done in a tenth of a second. Reading a word that could start a name is
// one piece of work. Looking at one that could not is a small part of it, more for letters beyond
// plain ASCII, and less for a word seen before.
const REST_WORK = 400;
const WORK_NEW_WORD = 0.04;
const WORK_ODD_LETTER = 0.025;
const WORK_SEEN_BEFORE = 0.35;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the range is ASCII, control characters included
const PLAIN_LETTERS = /^[\u0000-\u007f]*$/;

/**
 * Whether the rest of a draft names a place other than the one that leads it. Everything the agent
 * could be sent is read. A common word counts only with a cue beside it. A draft that takes too
 * much work to read to the end counts as naming one, so it stays: a missed move costs one click.
 * @param {string} text
 * @param {number} from where the form ends
 * @param {number} leader the leading place's position in the index
 * @param {PlaceIndex} index
 */
function namesAnother(text, from, leader, index) {
  const { byKey, stems } = index;
  /** @param {string} key */
  const startsName = (key) => key !== "" && stems.has(key.slice(0, STEM_CHARS));
  const tokens = text.slice(from, LEARN_LIMITS.wholeDraftChars).match(REST_TOKENS) ?? [];
  let work = 0;
  // Whether a word could start a name. Most cannot, and prose says the same ones again and again.
  /** @type {Map<string, boolean>} */
  const starters = new Map();
  /** @type {Map<string, Word | undefined>} */
  const read = new Map();
  /** @param {string} raw */
  const wordOf = (raw) => {
    if (!read.has(raw)) {
      work += 1;
      const [word] = toWords([raw], 1);
      if (word && ENDS_IN_GLUE.test(raw)) word.closes = true;
      read.set(raw, word);
    }
    return read.get(raw);
  };
  // A run that lies inside a longer one is dropped, as in the opening.
  let covered = 0;
  for (let start = 0; start < tokens.length; start += 1) {
    const raw = tokens[start];
    let starts = starters.get(raw);
    if (starts === undefined) {
      work += WORK_NEW_WORD + (PLAIN_LETTERS.test(raw) ? 0 : raw.length * WORK_ODD_LETTER);
      // The key of one endless word is a lot of work by itself. Past the limit it is not needed.
      const key = work > REST_WORK ? "" : nameKey(raw);
      // The last "s" may be a possessive, which is no part of a name.
      starts = startsName(key) || (key.endsWith("s") && startsName(key.slice(0, -1)));
      starters.set(raw, starts);
    }
    if (work > REST_WORK) return true;
    if (!starts) continue;
    work += WORK_SEEN_BEFORE;
    let joined = "";
    /** @type {KeyHit[]} */
    let hits = [];
    let end = start;
    for (let to = start; to < tokens.length && to - start < LEARN_LIMITS.mentionWords; to += 1) {
      const word = wordOf(tokens[to]);
      if (!word || word.skip) break;
      const found = byKey.get(joined + word.lastKey);
      if (found) [hits, end] = [found, to + 1];
      joined += word.key;
      if (word.closes || !startsName(joined)) break;
    }
    if (end <= covered) continue;
    covered = end;
    const others = hits.filter((hit) => hit.at !== leader);
    if (others.some((hit) => !hit.common)) return true;
    if (others.length === 0) continue;
    work += 1;
    const upTo = toWords(tokens.slice(Math.max(0, start - 3), start + 1), 4);
    if (cueBefore(upTo, upTo.length - 1) >= 0 || cueAfter(toWords(tokens.slice(end - 1, end + 1), 2), 1)) return true;
  }
  return false;
}

/** @param {string} draft */
const startsWithAWord = (draft) => /^\s*[\p{L}\p{N}]/u.test(draft.slice(0, SCAN_CHARS));

/**
 * Reads a draft for the place it starts with.
 *
 * The draft moves the target only when it leads with the place: "kestrel: fix the build",
 * "kestrel - fix the build", "in kestrel, fix the build" or "in the kestrel repo fix the build",
 * with nothing before it, not even a bullet or a quotation mark. With a cue on one side only, a
 * comma, a colon, a dash, "and", "then" or the end has to follow. In any other spot rules cannot
 * tell a destination from talk about a place, so the place is only offered. A leading place stays
 * when one of the three words after it says no ("kestrel: do not touch"), and when any other
 * place is named anywhere in the draft.
 *
 * What is read for a name: the opening, from the start to the first boundary and at most forty
 * words. Only in a draft with no boundary at all, words 41 to 150 too, for an offer.
 *
 * A name has one of these forms: a cue before it ("in kestrel"), a cue after it ("the kestrel
 * repo"), both, or at the very start before a colon or a dash ("kestrel: fix the build"). A common
 * folder word needs both cues. One of the never-words just before a name rules it out, and "here"
 * or "this repo" means stay. Two different places named is a tie: stay.
 *
 * @param {unknown} draft what the person has typed
 * @param {unknown} places the places Auto may use, or indexPlaces() of them. The keys of a list
 *   are worked out once and kept for as long as the same list is passed.
 * @param {PlaceContext} [context]
 * @returns {PlaceDecision}
 */
export function decidePlace(draft, places, context = {}) {
  const R = PLACE_REASONS;
  if (context?.pairedMachine === true) return decision("stay", R.pairedMachine);
  if (context?.handPicked === true) return decision("stay", R.handPicked);
  if (typeof draft !== "string" || !draft) return decision("stay", R.empty);
  const index = indexFor(places);
  if (!index.byKey.size || startsWithStackTrace(draft)) return decision("stay", R.noPlace);

  const { tokens, ends, boundary } = readTokens(draft);
  // With a boundary anywhere, only the opening counts. Without one the draft is one paragraph.
  const most = boundary ? LEARN_LIMITS.openingWords : LEARN_LIMITS.paragraphWords;
  // One word more than is read, to know whether a name at the start is all there is before a colon.
  const all = toWords(tokens, most + 1, ends);
  const words = all.slice(0, most);
  if (!words.length) return decision("stay", R.empty);
  if (saysStay(words)) return decision("stay", R.stayWord);

  const mentions = findMentions(words, index);
  const clauseEnds = new Set(mentions.filter((m) => words[m.end - 1].closes).map((m) => m.end - 1));
  // A place is named when a mention of it moves or would be offered. The strongest form counts.
  /** @type {Map<number, string>} */
  const moving = new Map();
  /** @type {Set<number>} */
  const mentioned = new Set();
  // The place the draft starts with, where its form ends in the text, and whether it stands apart
  // from the sentence.
  /** @type {{ at: number, to: number, apart: boolean } | null} */
  let leading = null;
  let ruledOut = false;
  let tooCommon = false;
  // The last ruled-out place that punctuation closes. "Or" or "nor" right after it carries the
  // "not" on: "do not touch kestrel, or work in marigold".
  let ruledOutEnd = -1;

  for (const mention of mentions) {
    const cueStart = cueBefore(words, mention.start);
    const before = cueStart >= 0;
    const after = cueAfter(words, mention.end);
    const carriedOn = ruledOutEnd >= 0 && ruledOutEnd < mention.start && CARRY_ON.has(words[ruledOutEnd + 1].key);
    if (carriedOn || hasNeverWord(words, before ? cueStart : mention.start, clauseEnds)) {
      ruledOut = true;
      if (clauseEnds.has(mention.end - 1)) ruledOutEnd = mention.end - 1;
      continue;
    }
    const late = mention.start >= LEARN_LIMITS.openingWords;
    const last = words[mention.end - 1];
    const atStart = mention.start === 0 && (last.dashAfter || (boundary === "colon" && mention.end === all.length));
    // The first word of the form. "The" or "my" may stand before a name with a cue after it.
    let first = before ? cueStart : mention.start;
    if (!before && after && first > 0 && ARTICLES.has(words[first - 1].key)) first -= 1;
    for (const hit of mention.hits) {
      let form = null;
      if (before && after) form = R.twoSided;
      else if (late) form = null;
      else if (hit.nickname) form = R.nickname;
      else if (hit.common) form = null;
      else if (atStart) form = R.start;
      else if (before) form = R.cueBefore;
      else if (after) form = R.cueAfter;

      if (form && first === 0 && (before || after || atStart) && meansThePlace(words, mention.end, after)) {
        const { to } = words[after ? mention.end : mention.end - 1];
        leading = { at: hit.at, to, apart: atStart || (before && after) || setApart(draft, to) };
      }
      if (form) moving.set(hit.at, moving.get(hit.at) ?? form);
      else if (hit.common) tooCommon = true;
      else mentioned.add(hit.at);
    }
  }

  const named = new Set([...moving.keys(), ...mentioned]);
  if (named.size > 1) return decision("stay", R.tie);
  if (named.size === 0) return decision("stay", ruledOut ? R.neverWord : tooCommon ? R.commonWord : R.noPlace);
  const [at] = named;
  const place = index.places[at];
  if (typeof context?.current === "string" && context.current === place.path) return decision("stay", R.alreadyThere);
  const form = moving.get(at);
  if (!form) return decision("offer", R.mentioned, place);
  if (leading?.at !== at || !startsWithAWord(draft)) return decision("offer", R.notLeading, place);
  const leave = toldToLeave(draft, leading.to);
  if (leave) return decision("stay", leave);
  if (namesAnother(draft, leading.to, at, index)) return decision("stay", R.tie);
  return leading.apart ? decision("move", form, place) : decision("offer", R.inSentence, place);
}

// ---- every place a draft names, for a judge ----

/** More places are named than a judge is asked about. */
export const OVERFLOW_REASON = "overflow";

const PROJECT_NOUNS = keysOf(EXPLICIT_PROJECT_NOUNS);
const HANDS_OVER = keysOf(HERE_HANDS_OVER_BEFORE);
const STAY_PHRASES = EXPLICIT_STAY_PHRASES.map((phrase) => phrase.split(" ").map(nameKey));
const FENCES = ["```", "~~~"];
const LINE_BREAKS = /[\n\r\v\f\u2028\u2029]/;
const LINE_BREAK_KEPT = /([\n\r\v\f\u2028\u2029])/;
const PASTED_HEADING = /^\s*#{1,6}\s/;
const BOLD_HEADING = /^\s*\*\*[^*\n]{1,80}\*\*:?\s*$/;
const QUOTED_LINE = /^\s*>/;
// Lines no person types: a line of a log, a command at a shell's prompt, indented code, a markdown
// heading, and the frames of a stack trace that do not start a draft. The start of a line is enough
// to tell, so no more of it is read.
const PASTED_LINES = [
  ...STACK_TRACE_LINES,
  PASTED_HEADING,
  /^\s*(?:ERROR|WARN|INFO|FATAL|DEBUG|\[\d{4}-|\d{4}-\d{2}-\d{2}[T ])/,
  /^\s*[[(]?(?:ERROR|WARN|WARNING|INFO|FATAL|DEBUG|TRACE)[\]):]\s?/i,
  /^\s*\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:\s|$)/,
  /^\s*(?:npm (?:ERR!|error\b)|(?:pnpm )?ERR_)/i,
  /^\s*[$%]\s+[a-zA-Z.~/]/,
  /^(?:\t| {4})[ \t]*\S/,
  /^\s*at\s+(?:async\s+|new\s+)?[^\s(]+\s*\((?:index \d+|[^()]*:\d+)\)/,
  /^\s*Caused by:\s/,
];
const PASTED_LINE_CHARS = 512;

/**
 * The text with its pasted lines blanked out. Every character keeps its place. A heading after a
 * line ending in a colon, a markdown one or a line all in bold, starts a pasted issue or document,
 * so everything from that heading on is blanked out too. A quotation in `>` lines goes on to the
 * next empty line, as markdown reads it, whether or not each of its lines has the mark.
 * @param {string} text
 */
function withoutPastedLines(text) {
  const parts = text.split(LINE_BREAK_KEPT);
  let afterColonLine = false;
  let pastedRest = false;
  let inQuote = false;
  return parts
    .map((line, at) => {
      if (line.length === 1 && LINE_BREAKS.test(line)) return line;
      // Between the two characters that end a line on Windows there is no line.
      if (!line && parts[at - 1] === "\r" && parts[at + 1] === "\n") return line;
      const start = line.slice(0, PASTED_LINE_CHARS);
      if (pastedRest) return " ".repeat(line.length);
      if (afterColonLine && (PASTED_HEADING.test(start) || BOLD_HEADING.test(start))) {
        pastedRest = true;
        return " ".repeat(line.length);
      }
      if (line.trim()) afterColonLine = /:\s*$/.test(line);
      if (!line.trim()) inQuote = false;
      else if (QUOTED_LINE.test(start)) inQuote = true;
      if (inQuote) return " ".repeat(line.length);
      return line.length > 1 && PASTED_LINES.some((shape) => shape.test(start)) ? " ".repeat(line.length) : line;
    })
    .join("");
}

// Each mark that opens a quotation, with the marks that close it. The marks that may also be an
// apostrophe are not here: singleQuoteEnd() reads those.
const QUOTE_ENDS = new Map([
  ['"', '"'],
  ["\u201c", "\u201d"],
  ["\u201d", "\u201d"],
  ["\u201e", "\u201c\u201d"],
  ["\u201f", "\u201d"],
  ["\u00ab", "\u00bb"],
  ["\u2039", "\u203a"],
  ["\u300c", "\u300d"],
  ["\u300e", "\u300f"],
]);
const MARKS = /["'`\u2018-\u201f\u00ab\u2039\u300c\u300e]/g;
const APOSTROPHES = /['\u2018\u2019]/g;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const DIGIT = /[0-9]/;

/**
 * @param {string} text
 * @param {number} at
 * @returns {boolean} true when a letter or a digit stands there
 */
const isWordChar = (text, at) => at >= 0 && at < text.length && LETTER_OR_DIGIT.test(text[at]);

/**
 * @param {string} text
 * @param {number} at
 * @returns {boolean} true when a blank, or nothing, stands there
 */
const isBlank = (text, at) => at < 0 || at >= text.length || isSpace(text.charCodeAt(at));

/**
 * Where a quotation in single marks ends. The same mark is an apostrophe: inside a word ("don't",
 * "kestrel's"), before one ("'90s") and after one ("the users' page"). So the last mark on the line
 * that can close it does, up to the next one that opens a quotation.
 * @param {string} text
 * @param {number} from the mark that opens it
 * @returns {{ end: number, reach: number }} the mark that closes it, or -1 when there is none and it
 *   is an apostrophe. Then no mark before `reach` has one either, and none of them is looked at again.
 */
function singleQuoteEnd(text, from) {
  let end = -1;
  let reach = text.length;
  APOSTROPHES.lastIndex = from + 1;
  for (let mark = APOSTROPHES.exec(text); mark; mark = APOSTROPHES.exec(text)) {
    const at = mark.index;
    if (end >= 0 && LINE_BREAKS.test(text.slice(end, at))) break;
    if (!isBlank(text, at - 1) && !isWordChar(text, at + 1)) end = at;
    else if (!isWordChar(text, at - 1) && isWordChar(text, at + 1)) {
      reach = at;
      break;
    }
  }
  return { end, reach };
}

/**
 * @param {string} text
 * @param {number} from
 * @param {string} ends the marks any of which closes the quotation
 * @returns {number} the first of them from there on, or -1
 */
function firstOf(text, from, ends) {
  const found = [...ends].map((mark) => text.indexOf(mark, from)).filter((at) => at >= 0);
  return found.length > 0 ? Math.min(...found) : -1;
}

/**
 * Where a code span ends: at a run of as many backticks as opened it.
 * @param {string} text
 * @param {number} from the first character after the opening run
 * @param {number} width how many backticks opened it
 * @returns {number} the first backtick of the closing run, or -1
 */
function codeSpanEnd(text, from, width) {
  let at = text.indexOf("`", from);
  while (at >= 0) {
    let end = at;
    while (text[end] === "`") end += 1;
    if (end - at === width) return at;
    at = text.indexOf("`", end);
  }
  return -1;
}

/**
 * The stretches of a text the person wrote themselves: outside quotation marks and code spans. A
 * quotation or a span that opens and never closes takes the rest of the text with it, as an open
 * code fence does. The other reading would let the end of a paste speak for the person.
 * @param {string} text
 * @returns {{ from: number, to: number }[]}
 */
function ownStretches(text) {
  /** @type {{ from: number, to: number }[]} */
  const stretches = [];
  let from = 0;
  let openUntil = 0;
  MARKS.lastIndex = 0;
  for (let found = MARKS.exec(text); found; found = MARKS.exec(text)) {
    const at = found.index;
    const [mark] = found;
    let inside = at + 1;
    let end = -1;
    let next = at + 1;
    if (mark === "`") {
      while (text[inside] === "`") inside += 1;
      // "don`t": typed for an apostrophe.
      if (inside === at + 1 && isWordChar(text, at - 1) && isWordChar(text, inside)) continue;
      end = codeSpanEnd(text, inside, inside - at);
      next = end + (inside - at);
    } else if (QUOTE_ENDS.has(mark)) {
      // The inches of a 27" screen, and a closing mark whose opening one is gone.
      if (mark === '"' && DIGIT.test(text[at - 1] ?? "")) continue;
      if (mark === "\u201d" && !isBlank(text, at - 1) && !OPEN_BRACKETS.has(text.charCodeAt(at - 1))) continue;
      end = firstOf(text, inside, QUOTE_ENDS.get(mark));
      next = end + 1;
    } else {
      if (at < openUntil || isWordChar(text, at - 1) || isBlank(text, inside)) continue;
      const closing = singleQuoteEnd(text, at);
      end = closing.end;
      if (end < 0) {
        openUntil = closing.reach;
        continue;
      }
      next = end + 1;
    }
    stretches.push({ from, to: at });
    if (end < 0) return stretches;
    from = next;
    MARKS.lastIndex = next;
  }
  stretches.push({ from, to: text.length });
  return stretches;
}

const FILE_ENDINGS = new Set(
  (
    "js ts mjs cjs jsx tsx vue svelte astro py ipynb rs go rb java kt kts swift m mm c cc cpp cxx h hpp cs fs php pl " +
    "lua r jl ex exs erl hs ml scala clj dart zig sh bash zsh fish ps1 bat cmd css scss sass less html htm xml svg " +
    "json jsonl json5 jsonc yaml yml toml ini cfg conf env lock lockb properties plist md mdx rst txt log csv tsv sql " +
    "db sqlite graphql gql proto tf tfvars gradle patch diff bak tmp map wasm png jpg jpeg gif webp avif ico bmp tiff " +
    "heic pdf doc docx xls xlsx ppt pptx key pages numbers psd ai fig sketch zip tar gz tgz bz2 xz 7z rar dmg pkg exe " +
    "dll so dylib jar mp3 mp4 m4a wav mov avi mkv webm ttf otf woff woff2"
  ).split(" "),
);
const LINE_IN_FILE = /(?::\d{1,7}){1,2}$/;
const LEADING_OPENERS = /^[([{<*_]+/;
// Longer than a folder's name can be: an unbroken run of something pasted.
const LONGEST_NAME = 255;
const ROOTED_PATH = /^(?:~|\.{1,2}|[A-Za-z]:)?[/\\][^/\\]/;
// How many words after the start of a path may still belong to it.
const PATH_REACH = 8;
/** Stands for a link, a path, a file or an address: toWords() never makes it part of a name. */
const ADDRESS_TOKEN = "/";

/** @param {string} raw one word as typed */
const bareWord = (raw) => raw.replace(LEADING_OPENERS, "").replace(TRAILING_CLOSERS, "");

/**
 * @param {string} raw one word as typed
 * @returns {boolean} true for a file's name, a line number after it or not: "schema.sql:12"
 */
function isFileName(raw) {
  const bare = bareWord(raw).replace(POSSESSIVE, "").replace(LINE_IN_FILE, "");
  const dot = bare.lastIndexOf(".");
  return dot > 0 && FILE_ENDINGS.has(bare.slice(dot + 1).toLowerCase());
}

/**
 * Which words of a line are links, paths, files or addresses. A path may have blanks in it: from a
 * word that starts one ("~/Downloads/old") up to a later word that goes on with it or ends it
 * ("repo/schema.sql"), every word is part of the path, unless punctuation ends it first.
 * @param {string[]} raws the words of one line, as typed
 * @returns {boolean[]}
 */
function addressesIn(raws) {
  const found = raws.map((raw) => raw.length > LONGEST_NAME || isAddress(raw) || isFileName(raw));
  let path = -1;
  for (const [at, raw] of raws.entries()) {
    if (raw.length > LONGEST_NAME) path = -1;
    else if (ROOTED_PATH.test(bareWord(raw))) path = at;
    else if (raw.includes("://") || EMAIL.test(raw)) path = -1;
    else if (path >= 0 && at - path <= PATH_REACH && found[at]) {
      found.fill(true, path, at);
      path = at;
    }
    if (path >= 0 && (at - path >= PATH_REACH || ENDS_A_CLAUSE.test(raw) || (path === at && isFileName(raw))))
      path = -1;
  }
  return found;
}

// Marks that part two words with no blank between them, dashes and dots that stand for a pause
// among them.
const PARTS_WORDS = /[^,;|\u2013\u2014\u2026\u3001\u3002\uff0c]+|[,;|\u2013\u2014\u2026\u3001\u3002\uff0c]+/g;
const BLANKS = /\s+/;
const PARTING_MARK = /^[,;|\u2013\u2014\u2026\u3001\u3002\uff0c]/;

/**
 * The words the person wrote themselves, in order, with where each ends in the text.
 * @param {string} text
 * @param {number} most how many words as typed are read, bullets and dashes among them
 * @returns {{ tokens: string[], ends: number[] }} as toWords() takes them, an empty token for a gap
 */
function ownTokens(text, most) {
  /** @type {string[]} */
  const tokens = [];
  /** @type {number[]} */
  const ends = [];
  /**
   * @param {string} token
   * @param {number} end
   */
  const push = (token, end) => {
    tokens.push(token);
    ends.push(end);
  };
  let left = most;
  for (const { from, to } of ownStretches(text)) {
    const stretch = text.slice(from, to);
    if (!stretch.trim()) continue;
    let at = from;
    for (const line of stretch.split(LINE_BREAKS)) {
      // Most lines of a long run of blank ones cost nothing: a gap stands after the last word already.
      if (line.trim()) {
        const raws = line.split(BLANKS, left + PATH_REACH);
        const addresses = addressesIn(raws);
        let start = at;
        for (const [k, raw] of raws.entries()) {
          if (!raw) continue;
          start = text.indexOf(raw, start);
          if (addresses[k]) push(ADDRESS_TOKEN, start + raw.length);
          else {
            for (const part of raw.matchAll(PARTS_WORDS)) {
              push(PARTING_MARK.test(part[0]) ? GAP_TOKEN : part[0], start + part.index + part[0].length);
            }
          }
          start += raw.length;
          left -= 1;
          if (left <= 0) return { tokens, ends };
        }
        push(GAP_TOKEN, start);
      }
      at += line.length + 1;
    }
  }
  return { tokens, ends };
}

/**
 * Whether the opening says the work stays where it is. As in decidePlace(), but a sentence that
 * starts with "here is" or "here are" hands something over and says nothing about where.
 * @param {string} text
 */
function openingSaysStay(text) {
  const { tokens, ends } = readTokens(text);
  const words = toWords(tokens, LEARN_LIMITS.openingWords + 1, ends);
  return words.slice(0, LEARN_LIMITS.openingWords).some((word, at) => {
    if (!staysAt(words, at)) return false;
    const next = words[at + 1];
    const handsOver = STAY.has(word.key) && next && !next.gap && HANDS_OVER.has(next.key);
    return !(handsOver && (at === 0 || word.gap));
  });
}

/**
 * @param {Word[]} words
 * @returns {boolean} true when one of the stay phrases stands anywhere in them
 */
function saysStayPhrase(words) {
  return words.some((_, at) =>
    STAY_PHRASES.some((phrase) =>
      phrase.every((key, k) => words[at + k]?.key === key && (k === 0 || !words[at + k].gap)),
    ),
  );
}

const FIRST_TO_LAST_LETTER = /[\p{L}\p{N}](?:.*[\p{L}\p{N}\p{M}])?/su;

/**
 * What the person typed for a name: from its first letter or digit to its last, without a
 * possessive.
 * @param {string} text
 * @param {Word} first
 * @param {Word} last
 * @returns {string}
 */
function surfaceOf(text, first, last) {
  const [typed] = FIRST_TO_LAST_LETTER.exec(text.slice(first.from, last.to)) ?? [""];
  return last.owns ? typed.slice(0, -2) : typed;
}

/**
 * The start of a draft that is read, without the word the cut went through: half a word could
 * read as another one.
 * @param {string} draft
 */
function readPart(draft) {
  let end = Math.min(draft.length, LEARN_LIMITS.placeScanChars);
  if (!isBlank(draft, end)) while (end > 0 && !isBlank(draft, end - 1)) end -= 1;
  return draft.slice(0, end);
}

/**
 * Lists the places a draft names, for a judge to say which of them, if any, it asks to work in.
 *
 * Only what the person wrote themselves is read, and at most 150 words of the first 4,096
 * characters. The draft is cut to that length before anything else is done with it. Left out are
 * everything from the first code fence on, code spans, quotations, quoted lines, log lines, shell
 * commands, indented code, headings and stack traces, and links, paths, files and addresses.
 *
 * There is nothing to ask when the target may not move, when the draft says to stay, when one name
 * stands for two places, or when more than five places are named. A place with a common name counts
 * only when the draft talks of a repo, a project or the like beside it; a nickname always counts.
 *
 * @param {unknown} draft what the person has typed
 * @param {unknown} places the places Auto may use, or indexPlaces() of them
 * @param {PlaceContext} [context]
 * @returns {PlaceCandidates}
 */
export function extractPlaceCandidates(draft, places, context = {}) {
  const R = PLACE_REASONS;
  /**
   * @param {string} reason
   * @returns {PlaceCandidates}
   */
  const none = (reason) => ({ candidates: [], nonCurrent: [], reason });
  const { current = null, pairedMachine = false, handPicked = false } = context ?? {};
  if (pairedMachine === true) return none(R.pairedMachine);
  if (handPicked === true) return none(R.handPicked);
  if (typeof draft !== "string" || !draft) return none(R.empty);
  const index = indexFor(places);
  if (!index.byKey.size) return none(R.noPlace);

  let text = readPart(draft);
  if (startsWithStackTrace(text.trimStart())) return none(R.noPlace);
  for (const fence of FENCES) if (text.includes(fence)) text = text.slice(0, text.indexOf(fence));
  text = withoutPastedLines(text);
  if (!text.trim()) return none(R.empty);
  if (openingSaysStay(text)) return none(R.stayWord);

  // A name's worth of words more than count, so that a name the limit cuts is not read as another.
  const most = LEARN_LIMITS.paragraphWords;
  const { tokens, ends } = ownTokens(text, most + LEARN_LIMITS.mentionWords);
  const words = toWords(tokens, most + LEARN_LIMITS.mentionWords, ends);
  const counted = words.slice(0, most);
  if (saysStayPhrase(counted)) return none(R.stayWord);

  const nouns = [...counted.keys()].filter((at) => PROJECT_NOUNS.has(counted[at].key));
  /** @type {Map<number, PlaceCandidate>} */
  const named = new Map();
  let tooCommon = false;
  for (const mention of findMentions(words, index)) {
    if (mention.end > most) continue;
    const [{ at }] = mention.hits;
    const ownKey = nameKey(index.places[at].name);
    // The name itself is no such word, wherever else in the draft it stands, and neither is one the
    // name only completes: "the project settings" are the settings of a project.
    const completes = words[mention.start].gap ? -1 : mention.start - 1;
    const besideNoun = nouns.some(
      (k) => (k < mention.start || k >= mention.end) && k !== completes && counted[k].key !== ownKey,
    );
    if (!besideNoun && mention.hits.every((hit) => hit.common && !hit.nickname)) {
      tooCommon = true;
      continue;
    }
    if (mention.hits.length > 1) return none(R.tie);
    if (named.has(at)) continue;
    const place = index.places[at];
    named.set(at, {
      place,
      surface: surfaceOf(text, words[mention.start], words[mention.end - 1]),
      isCurrent: place.path === current,
    });
  }
  if (named.size > LEARN_LIMITS.placeJudgeMaxCandidates) return none(OVERFLOW_REASON);
  if (named.size === 0) return none(tooCommon ? R.commonWord : R.noPlace);
  const candidates = [...named.values()];
  const nonCurrent = candidates.filter((candidate) => !candidate.isCurrent);
  return { candidates, nonCurrent, reason: nonCurrent.length > 0 ? R.mentioned : R.alreadyThere };
}
