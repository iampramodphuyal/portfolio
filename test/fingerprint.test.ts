import { test } from "node:test";
import assert from "node:assert/strict";

import { botVerdict, type BotInputs } from "../util/bot-verdict";
import { hashId } from "../util/fingerprint";

const chrome =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const human: BotInputs = {
  webdriver: false,
  userAgent: chrome,
  uaBrands: [{ brand: "Google Chrome", version: "131" }],
  serverUa: chrome,
  hasWindowChrome: true,
  plugins: 5,
  outerSize: [1440, 900],
  touchPoints: 0,
  languages: 2,
  notificationMismatch: false,
};

test("botVerdict: clean desktop Chrome is human-ish", () => {
  assert.equal(botVerdict(human).verdict, "human-ish");
});

test("botVerdict: any strong tell means looks automated", () => {
  assert.equal(botVerdict({ ...human, webdriver: true }).verdict, "looks automated");
  const headless = chrome.replace("Chrome/", "HeadlessChrome/");
  assert.equal(botVerdict({ ...human, userAgent: headless, serverUa: headless }).verdict, "looks automated");
  assert.equal(botVerdict({ ...human, serverUa: chrome.replace("131", "120") }).verdict, "looks automated");
});

test("botVerdict: weak tells are suspicious on desktop Chromium, n/a elsewhere", () => {
  assert.equal(botVerdict({ ...human, plugins: 0 }).verdict, "suspicious");
  const iphone =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  const safari = botVerdict({
    ...human,
    userAgent: iphone,
    serverUa: iphone,
    uaBrands: null,
    hasWindowChrome: false,
    plugins: 0,
  });
  assert.equal(safari.verdict, "human-ish");
  assert.equal(safari.tells.noWindowChrome, "n/a");
});

test("botVerdict: missing server view leaves the mismatch tell unevaluated", () => {
  const v = botVerdict({ ...human, serverUa: null });
  assert.equal(v.tells.serverUaMismatch, "n/a");
  assert.equal(v.verdict, "human-ish");
});

test("hashId is stable and 8 hex chars", () => {
  assert.equal(hashId("same"), hashId("same"));
  assert.notEqual(hashId("same"), hashId("diff"));
  assert.match(hashId("x"), /^[0-9a-f]{8}$/);
});

test("botVerdict: Android WebView (Version/4.0 + Chrome/) is not a UA mismatch", () => {
  const webview =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.39 Mobile Safari/537.36 Instagram 300.0";
  const v = botVerdict({
    ...human,
    userAgent: webview,
    serverUa: webview,
    uaBrands: [{ brand: "Chromium", version: "131" }],
    hasWindowChrome: false,
    plugins: 0,
  });
  assert.equal(v.tells.uaDataMismatch, "clear");
  assert.equal(v.verdict, "human-ish");
});

test("botVerdict: Android 'Desktop site' mode (desktop UA, touch, no plugins) isn't suspicious", () => {
  const desktopMode = chrome.replace("Macintosh; Intel Mac OS X 10_15_7", "X11; Linux x86_64");
  const v = botVerdict({ ...human, userAgent: desktopMode, serverUa: desktopMode, plugins: 0, touchPoints: 5 });
  assert.equal(v.tells.noPlugins, "n/a");
  assert.equal(v.verdict, "human-ish");
});
