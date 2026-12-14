# go.getpracticalplanning.com redirect Worker

Outreach emails link to `https://go.getpracticalplanning.com/r/<token>`. A browser opens that link with GET. This Worker asks the Potential Customers backend where that token should land, then answers **302**. If anything is wrong, it still sends the visitor to `https://practicalsupplychainplanning.com/`. A missed click is acceptable. A broken link is not.

HEAD goes straight to the home page and is not sent to the backend. Link scanners check a URL with HEAD, and those checks must not count as clicks. That includes a real token and a truncated code.

It is a separate Cloudflare Worker. It is not part of the Pages site. The site build does not read this folder.

The Worker only redirects to `https://practicalsupplychainplanning.com`. It does not set cookies. Responses send `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, and they do not send a content-type header.

A real link token is 16 to 128 characters from `A–Z`, `a–z`, `0–9`, `-` and `_`. Potential Customers creates that token with Python's `secrets.token_urlsafe(16)`, which is 22 characters, and the backend accepts that same 16–128 range. GET of a real token is sent to the backend. The answer is a 302 to the landing page, or to the home page if the click cannot be recorded.

An 8 to 15 character code from that same set is truncated. Microsoft Safe Links has been cutting codes to 10 characters since 10 December 2026. The visitor still gets a 302 to the home page, with the same headers as any other fallback. The Worker also POSTs that shortened code to `/track/click` with `truncated` set to `true`. The POST runs in the background (`ctx.waitUntil`), so the redirect is not delayed. The backend matches the prefix. If that POST fails, the visitor is still on the home page.

A click POST may also include `ip`, `asn`, and `asorg` when Cloudflare provides them. `ip` is the `CF-Connecting-IP` header. `asn` is `request.cf.asn`. `asorg` is `request.cf.asOrganization`. The backend accepts each of them as optional. They are left out when they are absent. Logs do not record them.

Anything else goes to the home page and is not sent to the backend. That includes a code shorter than 8 characters, longer than 128, a character outside the set above (such as `/r/not.a.token`), and any path that is not `/r/<code>`.

`CLICK_SECRET` is an encrypted secret text binding. It is not a var in `wrangler.jsonc`. It is not in this folder, and the Worker does not write it to logs or responses. Logs record an outcome only (redirect or fallback). They do not record the token, the user agent, the IP address, or the secret. Invocation logs are off, because those logs store the request URL, and the token is in that URL.

## What you do

Do this yourself after the pull request is merged. Do not put the secret in a file that gets committed. Commands run from this folder, so Wrangler uses `workers/go-redirect/wrangler.jsonc` and not the Pages config at the repo root.

1. Open a terminal in the website repo and go to this folder:

   ```powershell
   cd workers/go-redirect
   npm install
   ```

2. Log in to the Cloudflare account that already hosts `getpracticalplanning.com`, if this machine is not already logged in:

   ```powershell
   npx wrangler login
   ```

3. Set the secret to the **same value** as `CLICK_SECRET` on the Potential Customers service in Railway. Wrangler prompts for the value and does not print it. Type it at the prompt. Do not pass it on the command line.

   ```powershell
   npx wrangler secret put CLICK_SECRET
   ```

   That command stores the secret and deploys a version of the Worker. If it reports that the Worker does not exist yet, run step 4 once, then run this command again. Until the secret is stored, every link still goes to the home page.

4. Deploy the Worker. This publishes the script and attaches the custom domain `go.getpracticalplanning.com`. Cloudflare creates the DNS record for that hostname. Leave the mail records on `getpracticalplanning.com` as they are: MX, SPF, DKIM, and DMARC.

   ```powershell
   npx wrangler deploy
   ```

   If deploy stops because `CLICK_SECRET` is not set, finish step 3, then run deploy again.

5. In the Cloudflare dashboard, open **Workers & Pages**, then **go-redirect**, then **Domains** (or **Settings**, then **Domains & Routes**). Confirm `go.getpracticalplanning.com` is listed for this Worker.

6. Check a token that cannot be real. This must be a redirect to the home page, and it must not depend on a live click record:

   ```powershell
   curl.exe -I https://go.getpracticalplanning.com/r/not.a.token
   ```

   Expect `302`, `location: https://practicalsupplychainplanning.com/`, `cache-control: no-store`, and `referrer-policy: no-referrer`. The path contains a dot, so it is not a truncated code. `-I` sends HEAD, which is never posted to the backend. A GET of an 8 to 15 character URL-safe code also redirects to the home page.

## Offline tests

From this folder:

```powershell
npm test
```

The tests stub the backend call. They do not contact Railway or Cloudflare.
