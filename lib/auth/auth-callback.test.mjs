import assert from "node:assert/strict";
import test from "node:test";

import { createAuthCallbackHandler } from "./auth-callback.ts";

function createSupabase(overrides = {}) {
  return {
    auth: {
      exchangeCodeForSession: async () => ({ error: null, ...overrides.exchange }),
      verifyOtp: async () => ({ error: null, ...overrides.verify }),
    },
  };
}

test("auth callback PKCE code success redirects to next", async () => {
  const handler = createAuthCallbackHandler({ supabase: createSupabase() });
  const response = await handler(new Request("http://localhost/auth/callback?code=abc&next=/reset-password"));
  assert.equal(response.status, 302);
  assert.equal(new URL(response.headers.get("location")).pathname, "/reset-password");
});

test("auth callback recovery token_hash success redirects to reset password", async () => {
  const handler = createAuthCallbackHandler({ supabase: createSupabase() });
  const response = await handler(new Request("http://localhost/auth/callback?token_hash=token&type=recovery"));
  assert.equal(response.status, 302);
  assert.equal(new URL(response.headers.get("location")).pathname, "/reset-password");
});

test("auth callback missing parameters redirects to recovery error", async () => {
  const handler = createAuthCallbackHandler({ supabase: createSupabase() });
  const response = await handler(new Request("http://localhost/auth/callback"));
  assert.equal(response.status, 302);
  assert.equal(new URL(response.headers.get("location")).search, "?error=recovery");
});

test("auth callback invalid token verification redirects to recovery error", async () => {
  const handler = createAuthCallbackHandler({ supabase: createSupabase({ verify: { error: new Error("bad token") } }) });
  const response = await handler(new Request("http://localhost/auth/callback?token_hash=token&type=recovery&next=/reset-password"));
  assert.equal(response.status, 302);
  assert.equal(new URL(response.headers.get("location")).search, "?error=recovery");
});

test("auth callback invalid next redirect is sanitized", async () => {
  const handler = createAuthCallbackHandler({ supabase: createSupabase() });
  const response = await handler(new Request("http://localhost/auth/callback?code=abc&next=//evil.com"));
  assert.equal(response.status, 302);
  assert.equal(new URL(response.headers.get("location")).pathname, "/dashboard");
});
