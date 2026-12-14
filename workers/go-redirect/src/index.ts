/**
 * Outreach tracking links for go.getpracticalplanning.com.
 *
 * GET /r/<token> asks the Potential Customers backend where to send the
 * visitor when the token is 16–128 URL-safe characters. An 8–15 character
 * URL-safe code is truncated: the visitor still goes home, and a best-effort
 * POST records truncated: true without delaying that redirect.
 * HEAD does not call the backend. A link scanner would inflate the click count.
 * Every other outcome, including a lost click, answers 302 to the home page.
 * Redirect targets are limited to https://practicalsupplychainplanning.com.
 *
 * The main module exports only the default fetch handler. workerd treats
 * other named exports as handlers and refuses to start.
 */

import { handleFetch } from "./redirect";

export default {
  async fetch(request, env, ctx): Promise<Response> {
    return handleFetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
