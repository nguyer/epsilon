import { test } from "node:test";
import assert from "node:assert/strict";
import {
  matchesServiceType,
  readTypeSelection,
  toggleServiceType,
  noServiceType,
} from "../src/service-type-filter";
test("service type filters support multiple types, untyped services and clearing", () => {
  const a = "00000000-0000-4000-8000-000000000001",
    b = "00000000-0000-4000-8000-000000000002";
  let selection = toggleServiceType(null, a);
  assert.equal(matchesServiceType({ serviceTypeId: a }, selection), true);
  assert.equal(matchesServiceType({ serviceTypeId: b }, selection), false);
  assert.equal(matchesServiceType({}, selection), false);
  selection = toggleServiceType(selection, noServiceType);
  assert.equal(matchesServiceType({ serviceTypeId: null }, selection), true);
  selection = toggleServiceType(selection, a);
  assert.equal(matchesServiceType({ serviceTypeId: a }, selection), false);
  assert.equal(toggleServiceType(selection, noServiceType), null);
  assert.equal(matchesServiceType({ serviceTypeId: b }, null), true);
  assert.deepEqual(readTypeSelection(JSON.stringify([a, a])), [a]);
  for (const corrupt of ["bad", "{}", "[]", "[123]", '["invalid"]'])
    assert.equal(readTypeSelection(corrupt), null);
});
