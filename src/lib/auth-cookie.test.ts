import assert from "node:assert/strict";
import test from "node:test";

import { parentAuthClearHeaders, sharedAuthCookieOptions, supabaseAuthCookieName, vendroHost } from "@/lib/auth-cookie";

test("vendro hosts share one parent domain", () => {
  assert.equal(vendroHost("vendro.rs"), true);
  assert.equal(vendroHost("savatrade.vendro.rs"), true);
  assert.equal(vendroHost("www.vendro.rs:443"), true);
  assert.equal(vendroHost("localhost"), false);
  assert.equal(vendroHost("vendro-app.netlify.app"), false);
});

test("only supabase auth cookies are cleared", () => {
  assert.equal(supabaseAuthCookieName("sb-abcdefghijklmnop-auth-token"), true);
  assert.equal(supabaseAuthCookieName("sb-abcdefghijklmnop-auth-token.0"), true);
  assert.equal(supabaseAuthCookieName("poruci_session"), false);
  const before = process.env.NEXT_PUBLIC_APP_URL;
  process.env.NEXT_PUBLIC_APP_URL = "https://vendro.rs";
  try {
    const header = "sb-abcdefghijklmnop-auth-token=secret-value; theme=dark";
    const clears = parentAuthClearHeaders(header);
    assert.equal(clears.length, 1);
    assert.match(clears[0] ?? "", /Max-Age=0/);
    assert.match(clears[0] ?? "", /Domain=\.vendro\.rs/);
    assert.equal((clears[0] ?? "").includes("secret-value"), false);
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = before;
  }
});

test("localhost keeps a host-only auth cookie", () => {
  const before = process.env.NEXT_PUBLIC_STORE_DOMAIN;
  process.env.NEXT_PUBLIC_STORE_DOMAIN = "vendro.rs";
  try {
    assert.equal(sharedAuthCookieOptions("localhost").domain, undefined);
    assert.equal(sharedAuthCookieOptions("127.0.0.1").domain, undefined);
    assert.equal(sharedAuthCookieOptions("bosch-veleprodaja.vendro.rs").domain, ".vendro.rs");
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_STORE_DOMAIN;
    else process.env.NEXT_PUBLIC_STORE_DOMAIN = before;
  }
});

test("production auth cookies are shared by vendro shop hosts", () => {
  const before = process.env.NEXT_PUBLIC_APP_URL;
  process.env.NEXT_PUBLIC_APP_URL = "https://vendro.rs";
  try {
    const options = sharedAuthCookieOptions();
    assert.equal(options.name, "vendro_auth");
    assert.equal(options.domain, ".vendro.rs");
    assert.equal(options.path, "/");
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = before;
  }
});
