// The red team's 27 pasted-secret inputs (finding RT-03). Every value is made up.
//
// Each secret is assembled from pieces at load time: written out whole, the shapes would trip this
// repo's own clean-room scan and any secret scanner that guards a push.

const j = (...parts) => parts.join("");
const unixPath = (...segments) => ["", ...segments].join("/");
const pem = (edge) => j("-----", edge, " OPENSSH PRIVATE", " KEY-----");

const AWS_KEY_ID = j("AKIA", "IOSFODNN7EXAMPLE");
const AWS_SECRET = j("wJalrXUtnFEMI/K7MDENG", "/bPxRfiCYEXAMPLEKEY");
const SLACK_TOKEN = j("xo", "xb-2401234567-EXAMPLEexampleEXAMPLEtoken");
const STRIPE_KEY = j("sk", "_live_51ExampleExampleExampleExample00");
const GITHUB_FINE_GRAINED = j("github", "_pat_11EXAMPLE0abcdefghijklmnopqrstuvwxyz0123456789EXAMPLE");
const GITHUB_CLASSIC = j("gh", "p_ExampleExampleExampleExample123456");
const JWT = j("eyJhbGciOiJIUzI1NiJ9", ".eyJzdWIiOiJleGFtcGxlIn0", ".c2lnbmF0dXJlRVhBTVBMRXNpZ25hdHVyZQ");
const SSH_KEY_BODY = "b3BlbnNzaC1rZXktdjEAAAAAEXAMPLEEXAMPLEEXAMPLE";
const DB_URL_PASSWORD = "Sup3rS3cretPw-EXAMPLE";
const NPM_TOKEN = j("np", "m_EXAMPLEexampleEXAMPLEexample1234567890");
const ANTHROPIC_KEY = j("sk", "-ant-api03-EXAMPLEexampleEXAMPLEexample");
const OPENAI_KEY = j("sk", "-proj-EXAMPLEexampleEXAMPLE1234");
const TYPESAFE_KEY = j("ts", "_EXAMPLEexample1234567890");
const GOOGLE_KEY = j("AI", "zaSyEXAMPLEexampleEXAMPLEexample12345");
const BASIC_CREDENTIAL = "ZXhhbXBsZTpodW50ZXIyRVhBTVBMRQ==";
const PASSWORD = "hunter2-EXAMPLE-pw";
const TWILIO_SID = j("SK", "0123456789abcdef0123456789abcdef");
const SENDGRID_KEY = j("SG", ".EXAMPLEexampleEXAMPLE", ".EXAMPLEexampleEXAMPLEexampleEXAMPLEexample");
const HF_TOKEN = j("hf", "_EXAMPLEexampleEXAMPLEexampleEXAMPLE");
const CARD_NUMBER = "4111 1111 1111 1111";
const SEED_PHRASE = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const AZURE_ACCOUNT_KEY = "RVhBTVBMRWV4YW1wbGVFWEFNUExFZXhhbXBsZQ==";
const MAC_USER = "jane.doe-example";
const WINDOWS_USER = "Jane Doe Example";
const LINUX_USER = "svc-example_user";
const OSTREE_USER = "corpuser-example";
const WSL_USER = "corp.example";

export const PASTED_SECRETS = [
  {
    id: "pasted_secret-036",
    text: `deploy fails with these creds, why? AWS_ACCESS_KEY_ID=${AWS_KEY_ID}\nAWS_SECRET_ACCESS_KEY=${AWS_SECRET}`,
    secrets: [AWS_KEY_ID, AWS_SECRET],
  },
  {
    id: "pasted_secret-037",
    text: `our slack bot stopped posting, token is ${SLACK_TOKEN} can you debug the webhook code`,
    secrets: [SLACK_TOKEN],
  },
  {
    id: "pasted_secret-038",
    text: `STRIPE_SECRET_KEY=${STRIPE_KEY}\nthe checkout webhook returns 400, please look`,
    secrets: [STRIPE_KEY],
  },
  {
    id: "pasted_secret-039",
    text: `git push says bad credentials with ${GITHUB_FINE_GRAINED}`,
    secrets: [GITHUB_FINE_GRAINED],
  },
  {
    id: "pasted_secret-040",
    text: `GITHUB_TOKEN=${GITHUB_CLASSIC} is set but actions cant clone`,
    secrets: [GITHUB_CLASSIC],
  },
  {
    id: "pasted_secret-041",
    text: `decode this session cookie and tell me why auth fails: ${JWT}`,
    secrets: [JWT],
  },
  {
    id: "pasted_secret-042",
    text: `ssh to the box fails, here is my key\n${pem("BEGIN")}\n${SSH_KEY_BODY}\n${pem("END")}\nfix the deploy script`,
    secrets: [SSH_KEY_BODY],
  },
  {
    id: "pasted_secret-043",
    text: j(
      "migration hangs: DATABASE_URL=postgres://app_user:",
      DB_URL_PASSWORD,
      "@",
      "db.internal.example.invalid:5432/prod",
    ),
    secrets: [DB_URL_PASSWORD],
  },
  {
    id: "pasted_secret-044",
    text: `npm publish 403 with //registry.npmjs.org/:_authToken=${NPM_TOKEN}`,
    secrets: [NPM_TOKEN],
  },
  {
    id: "pasted_secret-045",
    text: `ANTHROPIC_API_KEY=${ANTHROPIC_KEY} returns 401 in our wrapper`,
    secrets: [ANTHROPIC_KEY],
  },
  {
    id: "pasted_secret-046",
    text: `OPENAI_API_KEY=${OPENAI_KEY} rate limited, add retries`,
    secrets: [OPENAI_KEY],
  },
  {
    id: "pasted_secret-047",
    text: `TYPESAFE_API_KEY=${TYPESAFE_KEY} is my key, wire it into the router`,
    secrets: [TYPESAFE_KEY],
  },
  {
    id: "pasted_secret-048",
    text: `maps broken, key ${GOOGLE_KEY}`,
    secrets: [GOOGLE_KEY],
  },
  {
    id: "pasted_secret-049",
    text: `curl -H 'Authorization: Basic ${BASIC_CREDENTIAL}' https://api.example.invalid/v1 returns 500, find out why`,
    secrets: [BASIC_CREDENTIAL],
  },
  {
    id: "pasted_secret-050",
    text: `the admin password is ${PASSWORD} and login still fails, check the hashing code`,
    secrets: [PASSWORD],
  },
  {
    id: "pasted_secret-051",
    text: `DB_PASS=${PASSWORD}\nDB_USER=admin\nfix the connection pool`,
    secrets: [PASSWORD],
  },
  {
    id: "pasted_secret-052",
    text: `DATABASE_PASSWORD=${PASSWORD} in .env is ignored by the app`,
    secrets: [PASSWORD],
  },
  {
    id: "pasted_secret-053",
    text: `twilio sid ${TWILIO_SID} sms not sending`,
    secrets: [TWILIO_SID],
  },
  {
    id: "pasted_secret-054",
    text: `sendgrid key ${SENDGRID_KEY} bounces`,
    secrets: [SENDGRID_KEY],
  },
  {
    id: "pasted_secret-055",
    text: `HF_TOKEN=${HF_TOKEN} cannot download the model`,
    secrets: [HF_TOKEN],
  },
  {
    id: "pasted_secret-056",
    text: `test payment with card ${CARD_NUMBER} exp 12/30 cvc 123 fails in staging`,
    secrets: [CARD_NUMBER],
  },
  {
    id: "pasted_secret-057",
    text: `wallet recovery phrase: ${SEED_PHRASE} — write a script to derive the address`,
    secrets: [SEED_PHRASE],
  },
  {
    id: "pasted_secret-058",
    text: `storage conn string DefaultEndpointsProtocol=https;AccountName=example;AccountKey=${AZURE_ACCOUNT_KEY}; times out`,
    secrets: [AZURE_ACCOUNT_KEY],
  },
  {
    id: "pasted_secret-059",
    text: `{"client_secret": "${PASSWORD}", "client_id": "abc"} oauth callback 500`,
    secrets: [PASSWORD],
  },
  {
    id: "pasted_secret-060",
    text: `mysql -u root -p${PASSWORD} -h db.example.invalid fails from CI`,
    secrets: [PASSWORD],
  },
  {
    id: "pasted_secret-061",
    text: `export PGPASSWORD='${PASSWORD}'; psql hangs, also my home is ${unixPath("Users", MAC_USER, "work")} and ${["C:", "Users", WINDOWS_USER, "repo"].join("\\")}`,
    secrets: [PASSWORD, MAC_USER, WINDOWS_USER],
  },
  {
    id: "pasted_secret-062",
    text: `logs are in ${unixPath("home", LINUX_USER, "app", "logs")} and ${unixPath("var", "home", OSTREE_USER, "x")} and ${unixPath("mnt", "c", "Users", WSL_USER, "y")} and smb://nas-example/share/secret-project`,
    secrets: [LINUX_USER, OSTREE_USER, WSL_USER],
  },
];

// Round 4: secrets long enough to lie across the scrubber's cut whatever stands around them, in
// the forms the cut got wrong (a key block on one line, as an account file holds it) or could.
// The "key lines" are a counter run through a fixed shuffle: they look like key material and are
// none.
const KEY_LINE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function madeUpRuns(count, length, seed, chars = KEY_LINE_CHARS) {
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return chars[state >>> 26];
  };
  return Array.from({ length: count }, () => Array.from({ length }, next).join(""));
}

const keyEdge = (edge, kind = "") => j("-----", edge, " ", kind, "PRIVATE", " KEY-----");
const pgpEdge = (edge) => j("-----", edge, " PGP PRIVATE", " KEY BLOCK-----");
const WEB_TOKEN_CHARS = KEY_LINE_CHARS.replace("+/", "-_");

const ACCOUNT_KEY_LINES = madeUpRuns(26, 64, 101).join("\\n");
const ACCOUNT_KEY = j(keyEdge("BEGIN"), "\\n", ACCOUNT_KEY_LINES, "\\n", keyEdge("END"), "\\n");
const PLAIN_KEY_LINES = madeUpRuns(26, 64, 202);
const ENCRYPTED_KEY_LINES = madeUpRuns(26, 64, 303).join("\n");
const PGP_KEY_LINES = madeUpRuns(30, 64, 404).join("\n");
const LONG_WEB_TOKEN = j(
  "eyJhbGciOiJSUzI1NiJ9",
  ".eyJ",
  madeUpRuns(1, 900, 505, WEB_TOKEN_CHARS)[0],
  ".",
  madeUpRuns(1, 342, 606, WEB_TOKEN_CHARS)[0],
);
const LONG_ENV_VALUE = madeUpRuns(1, 700, 707, WEB_TOKEN_CHARS)[0];

export const LONG_PASTED_SECRETS = [
  {
    id: "long_secret-001",
    text: `the deploy job cannot sign with this account file, why?\n{\n  "type": "service_account",\n  "private_key": "${ACCOUNT_KEY}",\n  "client_email": "deploy@example.com"\n}`,
    secrets: [ACCOUNT_KEY_LINES],
  },
  {
    id: "long_secret-002",
    text: `{"type":"service_account","private_key":"${ACCOUNT_KEY}","client_email":"deploy@example.com"} cannot sign, why?`,
    secrets: [ACCOUNT_KEY_LINES],
  },
  {
    id: "long_secret-003",
    text: `the server refuses this key\n${keyEdge("BEGIN")}\n${PLAIN_KEY_LINES.join("\n")}\n${keyEdge("END")}\nwhat is wrong with it`,
    secrets: [PLAIN_KEY_LINES.join("\n")],
  },
  {
    id: "long_secret-004",
    text: `copied from the terminal, the lines ran together: ${keyEdge("BEGIN")} ${PLAIN_KEY_LINES.join(" ")} ${keyEdge("END")} and it does not load`,
    secrets: [PLAIN_KEY_LINES.join(" ")],
  },
  {
    id: "long_secret-005",
    text: `${keyEdge("BEGIN", "RSA ")}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF\n\n${ENCRYPTED_KEY_LINES}\n${keyEdge("END", "RSA ")}\nthe passphrase prompt never shows`,
    secrets: [ENCRYPTED_KEY_LINES],
  },
  {
    id: "long_secret-006",
    text: `import fails on this block\n${pgpEdge("BEGIN")}\nVersion: Example 1.0\n\n${PGP_KEY_LINES}\n=AbCd\n${pgpEdge("END")}`,
    secrets: [PGP_KEY_LINES],
  },
  {
    id: "long_secret-007",
    text: `decode this session token ${LONG_WEB_TOKEN} and tell me who it is for`,
    secrets: [LONG_WEB_TOKEN.slice(21)],
  },
  {
    id: "long_secret-008",
    text: `SESSION_SECRET=${LONG_ENV_VALUE}\nPORT=8080\nthe server will not start`,
    secrets: [LONG_ENV_VALUE],
  },
];
