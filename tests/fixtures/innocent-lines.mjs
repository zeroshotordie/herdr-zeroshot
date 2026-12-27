// Ordinary text that names passwords, tokens and keys without containing one. The scrubber must
// hand every line back exactly as it came in: a rewrite step that sees mangled code or prose writes
// a worse brief.

export const INNOCENT_LINES = [
  // Prose that uses the words.
  "The password is wrong after the reset, please look at the login flow.",
  "Password reset emails arrive twice and the token is expired by the time the second one lands.",
  "Users forget their password: add a 'forgot password' link under the form.",
  "Rotate the session token every 15 minutes and keep the refresh token in an httpOnly cookie.",
  "Bearer tokens should go in the Authorization header, not in the query string.",
  "Docs say to send Authorization: Bearer <token> with every request.",
  "Authorization: users may edit only their own posts; admins may edit any.",
  "The secret is that the cache key includes the locale.",
  "Password must be 12 characters or more and the passphrase field is optional.",
  "The API key is missing from the staging config, so the client returns 401.",
  "Explain what the recovery phrase is and why we never store it.",
  "Tokenizer splits on whitespace; max_tokens=4096 is too low for this prompt.",

  // Code.
  "const token = await getToken();",
  'password = input("Password: ")',
  "db.connect(host=host, user=user, password=password)",
  "interface Credentials { username: string; password: string; token?: string }",
  '<input type="password" name="password" autocomplete="current-password">',
  'if (!token) throw new Error("missing token");',
  'headers = {"Authorization": f"Bearer {token}"}',
  'export API_KEY="$API_KEY"',
  'SECRET_KEY = os.environ["SECRET_KEY"]',
  "const { password, ...rest } = req.body;",
  'token_type: "bearer", expires_in: 3600',
  'cache_key = f"user:{user_id}:profile"',
  'primary_key=True, foreign_key="users.id"',
  "mysql -u root -p   # prompts for the password",
  // Split so this repo's own scan does not read the variable name as a key.
  ["ts", "_config_path = resolve(ts", '_project_root, "tsconfig.json")'].join(""),
  'git commit -m "rename password_hash column to password_digest"',
  'labels: { password: "Password", token: "Session token" }',
  "PWD=$(pwd) docker compose up --build",

  // Addresses with no credentials in them.
  "https://example.com/docs/getting-started#install",
  "http://localhost:3000/api/users/42?include=profile&sort=name",
  "https://example.com/home/pricing and https://example.com/Users/guide both load fine",
  "ssh://git@example.com/acme/storefront.git",
  "postgres://localhost:5432/app_dev and redis://cache:6379/0",

  // Commit ids, request ids, digests and plain numbers.
  "revert 9fceb02d0ae598e95dc970b74767f19372d61af8, it broke the build",
  "cherry-pick 3a1f9c2 and e83c516 onto the release branch",
  "request 123e4567-e89b-12d3-a456-426614174000 failed twice",
  "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "build 1735689600000 took 4111 ms and invoice 1000234500012 shipped on 2026-01-15",
];
