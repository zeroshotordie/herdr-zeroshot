// Texts built to make the scrubber slow. Every one is made up and none holds a real secret.
//
// A text is a start (what a pattern looks for first), a fill repeated to the wanted length, and
// an ending. The fills and endings are what make a careless pattern reread the same characters:
// long runs of one character, blanks, dots, dashes, quotes, names glued to names. Five patterns
// did exactly that before this fixture existed, and 64 KB of some of these took one to three
// seconds in Node.
//
// Secret-shaped pieces are assembled at load time: written out whole they would trip this repo's
// own clean-room scan.

const j = (...parts) => parts.join("");

const STARTS = [
  j("t", "s_"),
  j("s", "k-"),
  j("s", "k_live_"),
  j("gh", "p_"),
  j("github", "_pat_"),
  j("AI", "za"),
  j("AK", "IA"),
  j("xo", "xb-"),
  "npm_",
  "SG.",
  "SG.aaaaaaaaaaaaaaaa.",
  "hf_",
  "SK",
  "eyJ",
  "eyJaaaaaaaa.",
  "eyJaaaaaaaa.aaaa.",
  "Authorization",
  "Authorization:",
  "Authorization: Bearer",
  "Authorization: Bearer ",
  "Proxy-Authorization=",
  "Bearer",
  "Bearer ",
  "https://",
  "ab://",
  "ab://u:",
  "password",
  "password=",
  "password:",
  "password: ",
  "password =",
  "PASSWORD=",
  "API_KEY=",
  "api_key",
  "api_key:",
  "token: string",
  "key",
  "secret='",
  'secret="',
  "secret=`",
  "mysql",
  "mysql ",
  "mysql -u root",
  "mysql -u root -p",
  "mariadb ",
  "password is",
  "password is ",
  "password is '",
  "seed phrase",
  "seed phrase:",
  "seed phrase: ",
  "seed phrase abandon",
  "recovery words are ",
  "4111",
  "4111 1111 1111 111",
  "cvc",
  "cvc:",
  j("-----BEGIN RSA PRIVATE", " KEY-----"),
  j("-----BEGIN RSA PRIVATE", " KEY-----\n"),
  "-----BEGIN ",
  j("/Us", "ers/"),
  j("/Us", "ers/a"),
  j("/ho", "me/"),
  j("C:\\Us", "ers\\"),
  "/root",
  "~",
  "https://example.com/",
  "x@",
  "",
];

const FILLS = [
  " ",
  "\t",
  "\n",
  "\r\n",
  " \n",
  "a",
  "A",
  "1",
  "-",
  "_",
  ".",
  "/",
  "\\",
  ":",
  "=",
  "@",
  "'",
  '"',
  "`",
  "a ",
  "a-",
  "a.",
  "a_",
  "a/",
  "a:",
  "a=",
  "1 ",
  "1-",
  "ab ",
  "abc ",
  "abcd ",
  "abandon ",
  "é",
  "é ",
  "-a",
  " -",
  " -p",
  "= ",
  ": ",
  "aaaa\n",
  "QUJDREVGR0hJSktMTU5PUFFSU1RVVldY\n",
  "; ",
  ", ",
  "&",
  "|",
  "a1",
  "[",
  "<",
  "$",
  // A line break written out, as a key block in an account file has them.
  "\\n",
  "QUJDREVGR0hJSktMTU5PUFFSU1RVVldY\\n",
];

const ENDINGS = ["", "=x"];

// Texts where nearly every word is something to mask: the cost here is the work done per match.
const DENSE = [
  "A_KEY=x ",
  "api_key=a1b2c3 ",
  "secret='a1' ",
  'password: "Password", ',
  j("s", "k-abcdefgh "),
  "eyJhbGciOiJI.eyJz.c2ln ",
  "ab://u:p4ssw0rd@h ",
  "Authorization: Bearer abc123def456\n",
  "Bearer abc123def456ghi ",
  "4111 1111 1111 1111 ",
  "cvc 123 ",
  "password is x1y2z3 ",
  "seed phrase: legal winner thank year wave sausage worth useful legal winner thank yellow\n",
  "mysql -pabc1 ",
  j("/Us", "ers/a "),
  "C:/Users/a ",
  j("-----BEGIN RSA PRIVATE", " KEY-----\n"),
  "key ",
  "password ",
  "1234 ",
  // A home folder glued to a web address: the result keeps changing, so every pass runs.
  j("/Us", "ers/.https://."),
  j("/ho", "me/=https://="),
  j("/Us", "ers/a/ho", "me/"),
  // Key blocks that end, never end, or end before they begin: past the cap the END lines are
  // looked for once more.
  j("-----END RSA PRIVATE", " KEY-----\n"),
  "-----END ",
  j("-----END RSA PRIVATE", " KEY-----", "-----BEGIN RSA PRIVATE", " KEY-----"),
  j("-----BEGIN RSA PRIVATE", " KEY-----", "-----END "),
  j("-----BEGIN RSA PRIVATE", " KEY-----\\n", "QUJDREVGR0hJSktMTU5PUFFSU1RVVldY\\n"),
  // The five that were quadratic.
  "eyJ-",
  j("eyJ", "s", "k-"),
  j("t", "s_-"),
  j("t", "s_a-"),
  j("eyJ-", "t", "s_-"),
];

const fill = (unit, length) => (unit ? unit.repeat(Math.ceil(length / unit.length)).slice(0, length) : "");

/** Every text, built to `length` characters, with a label that says how it was made. */
export function scrubberStallers(length) {
  const texts = [];
  for (const start of STARTS) {
    for (const unit of FILLS) {
      for (const ending of ENDINGS) {
        texts.push({
          label: `${JSON.stringify(start)} then ${JSON.stringify(unit)} repeated, ending ${JSON.stringify(ending)}`,
          text: start + fill(unit, length - start.length - ending.length) + ending,
        });
      }
      texts.push({ label: `${JSON.stringify(start + unit)} repeated`, text: fill(start + unit, length) });
    }
  }
  for (const unit of DENSE) texts.push({ label: `${JSON.stringify(unit)} repeated`, text: fill(unit, length) });
  texts.push({ label: "every dense unit in turn", text: fill(DENSE.join(""), length) });
  return texts;
}
