/**
 * The Worker's secrets (`wrangler secret put`, SPEC §14), declared here because `wrangler types`
 * types them only from a local `.dev.vars`: a fresh copy has none, and its `npm run check`, so
 * `npm run build` and `npm run deploy`, failed on the Worker's code. The types are the ones
 * `wrangler types` writes from `.dev.vars`, so where one exists the two declarations merge.
 * tests/fresh-copy.test.ts holds this list to what the Worker reads.
 *
 * Not `secrets.required` in wrangler.jsonc (experimental in wrangler 4.86): a first deploy
 * then fails until every listed secret is set, and the AI key is optional.
 */
declare namespace Cloudflare {
  interface Env {
    /** The recovery token: creates the password, or resets it (§5). */
    AUTH_TOKEN: string;
    /** Turns the AI on; unset, every AI route answers that it is off (§6). */
    ANTHROPIC_API_KEY: string;
  }
}
