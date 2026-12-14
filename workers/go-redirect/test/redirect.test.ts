import { afterEach, describe, expect, it, vi } from "vitest";
import * as entry from "../src/index";
import {
  CLICK_TIMEOUT_MS,
  HOME_URL,
  LINK_TOKEN,
  TRUNCATED_TOKEN,
  handleRequest,
  landingUrl,
  type ClickContext,
} from "../src/redirect";

const worker = entry.default;

const SECRET = "test-click-secret-value";
/** 22 characters, the length of Python secrets.token_urlsafe(16). */
const TOKEN = "abcDEF123_-xyz7890abcd";
const API = "https://web-production-aa173b.up.railway.app/track/click";
const USER_AGENT = "UA-TRACK-9f3a";
const LANDING = `https://practicalsupplychainplanning.com/start/plan-ahead/?utm_source=outreach&utm_medium=email&utm_campaign=plan-ahead&utm_content=intro-v1&ref=${TOKEN}`;

function env(overrides: { CLICK_API_URL?: string; CLICK_SECRET?: string } = {}): Env {
  return {
    CLICK_API_URL: (overrides.CLICK_API_URL ?? API) as Env["CLICK_API_URL"],
    CLICK_SECRET: overrides.CLICK_SECRET ?? SECRET,
  };
}

function trackingRequest(method = "GET", token = TOKEN): Request {
  return new Request(`https://go.getpracticalplanning.com/r/${token}`, {
    method,
    headers: { "user-agent": USER_AGENT },
  });
}

function withEdge(
  request: Request,
  edge: { ip?: string; asn?: number; asorg?: string },
): Request {
  const headers = new Headers(request.headers);
  if (edge.ip !== undefined) {
    headers.set("CF-Connecting-IP", edge.ip);
  }
  const next = new Request(request, { headers });
  if (edge.asn !== undefined || edge.asorg !== undefined) {
    Object.defineProperty(next, "cf", {
      value: { asn: edge.asn, asOrganization: edge.asorg },
    });
  }
  return next;
}

function waitUntilContext(): { ctx: ClickContext; pending: Promise<unknown>[] } {
  const pending: Promise<unknown>[] = [];
  return {
    pending,
    ctx: {
      waitUntil(promise: Promise<unknown>) {
        pending.push(promise);
      },
    },
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("landing url", () => {
  it("keeps an https url on the apex host", () => {
    expect(landingUrl(LANDING)).toBe(new URL(LANDING).href);
    expect(landingUrl("https://practicalsupplychainplanning.com")).toBe(HOME_URL);
    expect(landingUrl("https://PracticalSupplyChainPlanning.com/start/")).toBe(
      "https://practicalsupplychainplanning.com/start/",
    );
  });

  it("rejects every other target", () => {
    const rejected = [
      "https://evil.com/",
      "https://evil.com/?next=https://practicalsupplychainplanning.com/",
      "https://practicalsupplychainplanning.com.evil.com/",
      "https://www.practicalsupplychainplanning.com/",
      "https://notpracticalsupplychainplanning.com/",
      "http://practicalsupplychainplanning.com/",
      "https://user:pass@practicalsupplychainplanning.com/",
      "https://practicalsupplychainplanning.com:8443/",
      "https://practicalsupplychainplanning.com\\@evil.com",
      "javascript:alert(1)",
      "//practicalsupplychainplanning.com/",
      "https://practicalsupplychainplanning.com.evil.com/start",
    ];
    for (const value of rejected) {
      expect(landingUrl(value), value).toBeNull();
    }
  });
});

describe("go redirect", () => {
  it("accepts a 16 to 128 character url-safe token", () => {
    expect(TOKEN).toHaveLength(22);
    expect(TOKEN).toMatch(LINK_TOKEN);
    expect("a".repeat(16)).toMatch(LINK_TOKEN);
    expect("a".repeat(128)).toMatch(LINK_TOKEN);
    expect("a".repeat(15)).not.toMatch(LINK_TOKEN);
    expect("a".repeat(15)).toMatch(TRUNCATED_TOKEN);
    expect("a".repeat(8)).toMatch(TRUNCATED_TOKEN);
    expect("a".repeat(10)).toMatch(TRUNCATED_TOKEN);
    expect("a".repeat(7)).not.toMatch(TRUNCATED_TOKEN);
    expect("a".repeat(16)).not.toMatch(TRUNCATED_TOKEN);
    expect("a".repeat(129)).not.toMatch(LINK_TOKEN);
    expect("abcDEF123_-xyz789.abcd").not.toMatch(LINK_TOKEN);
    expect("not.a.token").not.toMatch(TRUNCATED_TOKEN);
    expect(CLICK_TIMEOUT_MS).toBe(2000);
    expect(Object.keys(entry).filter((key) => key !== "__esModule")).toEqual(["default"]);
  });

  it("sends the shortest and longest accepted tokens to the backend", async () => {
    for (const token of ["a".repeat(16), "a".repeat(128)]) {
      let seen = "";
      const response = await handleRequest(trackingRequest("GET", token), env(), {
        fetchImpl: async (_input, init) => {
          const body = (await new Request("https://example.com", init).json()) as { token: string };
          seen = body.token;
          return jsonResponse(200, { url: HOME_URL });
        },
      });
      expect(seen, token).toBe(token);
      expect(response.headers.get("Location"), token).toBe(HOME_URL);
    }
  });

  it("redirects a known token to the backend url", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => {
      logs.push(String(line));
    });
    let seen: Request | undefined;
    const response = await handleRequest(trackingRequest(), env(), {
      fetchImpl: async (input, init) => {
        seen = new Request(input, init);
        return jsonResponse(200, { url: LANDING, ignored: true });
      },
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(new URL(LANDING).href);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("content-type")).toBeNull();
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(await response.text()).toBe("");

    expect(seen?.method).toBe("POST");
    expect(seen?.url).toBe(API);
    expect(seen?.redirect).toBe("manual");
    expect(seen?.headers.get("x-click-secret")).toBe(SECRET);
    const body = (await seen?.json()) as {
      token: string;
      user_agent: string;
      clicked_at: string;
    };
    expect(body.token).toBe(TOKEN);
    expect(body.user_agent).toBe(USER_AGENT);
    expect(body.clicked_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(body).not.toHaveProperty("ip");
    expect(body).not.toHaveProperty("asn");
    expect(body).not.toHaveProperty("asorg");
    expect(body).not.toHaveProperty("truncated");

    const logged = logs.join("\n");
    expect(logged).toContain('"outcome":"redirect"');
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain(USER_AGENT);
    expect(response.headers.get("Location")).not.toContain(SECRET);
  });

  it("answers HEAD with the home page and does not record a click", async () => {
    let called = false;
    const response = await handleRequest(trackingRequest("HEAD"), env(), {
      fetchImpl: async () => {
        called = true;
        return jsonResponse(200, { url: LANDING });
      },
    });
    expect(called).toBe(false);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(HOME_URL);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("content-type")).toBeNull();
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(response.body).toBeNull();
  });

  it.each([
    [404, { url: HOME_URL }],
    [401, { error: "unauthorized" }],
    [503, { error: "secret unset" }],
  ])("falls back to home on backend %s", async (status, body) => {
    const response = await handleRequest(trackingRequest(), env(), {
      fetchImpl: async () => jsonResponse(status, body),
    });
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(HOME_URL);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("falls back when the backend redirects instead of returning JSON", async () => {
    const response = await handleRequest(trackingRequest(), env(), {
      fetchImpl: async () =>
        new Response(null, {
          status: 302,
          headers: { Location: "https://evil.com/" },
        }),
    });
    expect(response.headers.get("Location")).toBe(HOME_URL);
  });

  it("falls back on bad JSON and on a foreign host", async () => {
    const badJson = await handleRequest(trackingRequest(), env(), {
      fetchImpl: async () => new Response("{", { status: 200 }),
    });
    expect(badJson.headers.get("Location")).toBe(HOME_URL);

    const foreign = await handleRequest(trackingRequest(), env(), {
      fetchImpl: async () => jsonResponse(200, { url: "https://evil.com/phish" }),
    });
    expect(foreign.headers.get("Location")).toBe(HOME_URL);

    const missing = await handleRequest(trackingRequest(), env(), {
      fetchImpl: async () => jsonResponse(200, { ok: true }),
    });
    expect(missing.headers.get("Location")).toBe(HOME_URL);
  });

  it("falls back when the backend call exceeds the timeout", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => {
      logs.push(String(line));
    });
    const started = Date.now();
    const response = await handleRequest(trackingRequest(), env(), {
      timeoutMs: 30,
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) {
            reject(new Error("missing signal"));
            return;
          }
          const fail = () => reject(signal.reason);
          if (signal.aborted) {
            fail();
            return;
          }
          signal.addEventListener("abort", fail, { once: true });
        }),
    });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(response.headers.get("Location")).toBe(HOME_URL);
    expect(logs.join("\n")).toContain('"reason":"timeout"');
  });

  it("falls back on a network error", async () => {
    const response = await handleRequest(trackingRequest(), env(), {
      fetchImpl: async () => {
        throw new TypeError("connect failed");
      },
    });
    expect(response.headers.get("Location")).toBe(HOME_URL);
  });

  it("sends ip, asn, and asorg when Cloudflare provides them", async () => {
    let body: Record<string, unknown> | undefined;
    const request = withEdge(trackingRequest(), {
      ip: "203.0.113.10",
      asn: 64500,
      asorg: "Example Org",
    });
    const response = await handleRequest(request, env(), {
      fetchImpl: async (_input, init) => {
        body = (await new Request("https://example.com", init).json()) as Record<string, unknown>;
        return jsonResponse(200, { url: HOME_URL });
      },
    });
    expect(response.headers.get("Location")).toBe(HOME_URL);
    expect(body).toMatchObject({
      token: TOKEN,
      user_agent: USER_AGENT,
      ip: "203.0.113.10",
      asn: 64500,
      asorg: "Example Org",
    });
    expect(body).not.toHaveProperty("truncated");
  });

  it("redirects a truncated code home immediately and posts truncated:true", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => {
      logs.push(String(line));
    });
    const { ctx, pending } = waitUntilContext();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let body: Record<string, unknown> | undefined;
    const token = "a".repeat(10);
    const started = Date.now();
    const response = await handleRequest(
      withEdge(trackingRequest("GET", token), {
        ip: "203.0.113.10",
        asn: 64500,
        asorg: "Example Org",
      }),
      env(),
      {
        fetchImpl: async (_input, init) => {
          body = (await new Request("https://example.com", init).json()) as Record<string, unknown>;
          await gate;
          return jsonResponse(200, { url: LANDING });
        },
      },
      ctx,
    );
    expect(Date.now() - started).toBeLessThan(200);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(HOME_URL);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("content-type")).toBeNull();
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(pending).toHaveLength(1);
    release();
    await Promise.all(pending);
    expect(body).toMatchObject({
      token,
      user_agent: USER_AGENT,
      truncated: true,
      ip: "203.0.113.10",
      asn: 64500,
      asorg: "Example Org",
    });
    const logged = logs.join("\n");
    expect(logged).toContain('"reason":"truncated"');
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain(USER_AGENT);
    expect(logged).not.toContain("203.0.113.10");
    expect(logged).not.toContain("Example Org");
  });

  it("keeps the home redirect when the truncated post fails", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => {
      logs.push(String(line));
    });
    const { ctx, pending } = waitUntilContext();
    const response = await handleRequest(trackingRequest("GET", "a".repeat(10)), env(), {
      fetchImpl: async () => {
        throw new TypeError("connect failed");
      },
    }, ctx);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(HOME_URL);
    await Promise.all(pending);
    expect(logs.join("\n")).toContain('"reason":"network"');
    expect(logs.join("\n")).toContain('"reason":"truncated"');
  });

  it("posts every 8 to 15 character url-safe code as truncated, including not-a-token", async () => {
    const seen: { token: string; truncated: boolean; user_agent: string }[] = [];
    const { ctx, pending } = waitUntilContext();
    const tokens = ["a".repeat(8), "a".repeat(15), "not-a-token", "abcDEF12_-"];
    for (const token of tokens) {
      const response = await handleRequest(trackingRequest("GET", token), env(), {
        fetchImpl: async (_input, init) => {
          const body = (await new Request("https://example.com", init).json()) as {
            token: string;
            truncated: boolean;
            user_agent: string;
          };
          seen.push({
            token: body.token,
            truncated: body.truncated,
            user_agent: body.user_agent,
          });
          return jsonResponse(200, { url: LANDING });
        },
      }, ctx);
      expect(response.headers.get("Location"), token).toBe(HOME_URL);
    }
    await Promise.all(pending);
    expect(seen).toEqual(
      tokens.map((token) => ({ token, truncated: true, user_agent: USER_AGENT })),
    );
  });

  it("does not post a truncated code for HEAD or when the secret is missing", async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return jsonResponse(200, { url: LANDING });
    };
    const head = await handleRequest(trackingRequest("HEAD", "a".repeat(10)), env(), { fetchImpl });
    expect(head.headers.get("Location")).toBe(HOME_URL);
    const missing = await handleRequest(
      trackingRequest("GET", "not-a-token"),
      env({ CLICK_SECRET: "" }),
      { fetchImpl },
    );
    expect(missing.headers.get("Location")).toBe(HOME_URL);
    expect(called).toBe(false);
  });

  it("does not call the backend for a malformed token", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      calls.push(String(input));
      return jsonResponse(200, { url: LANDING });
    };
    const malformed = [
      "a".repeat(7),
      "short",
      "a".repeat(129),
      `${"a".repeat(9)}.`,
      `${"a".repeat(21)}.`,
      `${"a".repeat(10)} ${"a".repeat(11)}`,
      "person@example.com",
      "not.a.token",
    ];
    for (const token of malformed) {
      const response = await handleRequest(trackingRequest("GET", token), env(), { fetchImpl });
      expect(response.headers.get("Location"), token).toBe(HOME_URL);
    }
    expect(calls).toEqual([]);
  });

  it("sends every other path home without a backend call", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async () => {
      calls.push("called");
      return jsonResponse(200, { url: LANDING });
    };
    for (const path of ["/", "/r", "/r/", `/r/${TOKEN}/extra`, "/favicon.ico", "/start/plan-ahead/"]) {
      const response = await handleRequest(
        new Request(`https://go.getpracticalplanning.com${path}`),
        env(),
        { fetchImpl },
      );
      expect(response.status, path).toBe(302);
      expect(response.headers.get("Location"), path).toBe(HOME_URL);
      expect(response.headers.get("Referrer-Policy"), path).toBe("no-referrer");
    }
    const posted = await handleRequest(trackingRequest("POST"), env(), { fetchImpl });
    expect(posted.headers.get("Location")).toBe(HOME_URL);
    expect(calls).toEqual([]);
  });

  it("does not call the backend when the secret is missing", async () => {
    let called = false;
    const response = await handleRequest(trackingRequest(), env({ CLICK_SECRET: "" }), {
      fetchImpl: async () => {
        called = true;
        return jsonResponse(200, { url: LANDING });
      },
    });
    expect(called).toBe(false);
    expect(response.headers.get("Location")).toBe(HOME_URL);
    expect(await response.text()).not.toContain(SECRET);
  });

  it("serves the default export through global fetch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(200, { url: LANDING })),
    );
    const request = trackingRequest() as Parameters<NonNullable<typeof worker.fetch>>[0];
    const { ctx, pending } = waitUntilContext();
    const response = await worker.fetch(request, env(), ctx as ExecutionContext);
    expect(response.headers.get("Location")).toBe(new URL(LANDING).href);
    expect(vi.mocked(fetch)).toHaveBeenCalledOnce();
    expect(pending).toEqual([]);
  });
});
