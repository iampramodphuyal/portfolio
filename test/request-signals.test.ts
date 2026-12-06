import { test } from "node:test";
import assert from "node:assert/strict";

import { parseUa, readRequestSignals, terminalSafe } from "../util/request-signals";

test("terminalSafe strips escapes, C1 and bidi but keeps real Unicode", () => {
  assert.equal(terminalSafe("São Paulo"), "São Paulo");
  assert.equal(terminalSafe("Sunny \\033[31m\u202e\u009b\x1b"), "Sunny 033[31m");
  assert.equal(terminalSafe("São", { ascii: true }), "So");
  assert.equal(terminalSafe("x".repeat(200)).length, 124);
});

test("readRequestSignals rejects malformed ja4 and coordinates", () => {
  const s = readRequestSignals(
    new Headers({
      "x-vercel-ja4-digest": "t13d1516h2 $(rm -rf)",
      "x-vercel-ip-latitude": "27.7",
      "x-vercel-ip-longitude": "east",
    }),
  );
  assert.equal(s.ja4, null);
  assert.equal(s.lat, 27.7);
  assert.equal(s.lon, null);
  assert.equal(s.userAgent, null);
});

test("parseUa splits tool and version", () => {
  assert.deepEqual(parseUa("curl/8.7.1"), { tool: "curl", version: "8.7.1" });
  assert.deepEqual(parseUa("curl"), { tool: "curl", version: null });
});
