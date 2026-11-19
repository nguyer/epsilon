import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeSvg, prepareSvg } from "../src/modules/svg.js";
test("SVG uploads preserve vector geometry, styles and transparency while removing active content", () => {
  const svg = Buffer.from(
    `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" onload="bad()"><style>.logo{fill:#fff;fill-opacity:.4}</style><script>bad()</script><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">unsafe</div></foreignObject><rect class="logo" width="100" height="100"/><use href="#logo"/><image href="https://example.com/tracker.png"/><set attributeName="href" to="javascript:bad()"/></svg>`,
  );
  assert.equal(looksLikeSvg(svg), true);
  const out = prepareSvg(svg).toString();
  assert.ok(out.includes('viewBox="0 0 100 100"'));
  assert.ok(out.includes("fill-opacity:.4"));
  assert.ok(out.includes('href="#logo"'));
  assert.ok(!/script|onload|foreignObject|https:\/\/example|<set/.test(out));
});
test("SVG validation rejects malformed XML, document entities, non-SVG roots and excessive files", () => {
  for (const source of [
    "<svg><broken></svg>",
    '<!DOCTYPE svg [<!ENTITY x "bad">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>',
    '<html xmlns="http://www.w3.org/1999/xhtml"><script/></html>',
    '<svg xmlns="https://example.com/other"/>',
  ])
    assert.throws(() => prepareSvg(Buffer.from(source)));
  assert.throws(() => prepareSvg(Buffer.alloc(5 * 1024 * 1024 + 1)));
  assert.throws(() => prepareSvg(Buffer.from([255])));
});
