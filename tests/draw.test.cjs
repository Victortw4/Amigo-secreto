const assert = require("node:assert/strict");
const test = require("node:test");
const { derange } = require("../lib/draw");

test("derange assigns every person exactly once and never to themselves", () => {
  for (const size of [2, 3, 4, 7, 12]) {
    const people = Array.from({ length: size }, (_, index) => `p${index}`);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const result = derange(people);
      assert.equal(result.length, size);
      assert.deepEqual(new Set(result), new Set(people));
      assert.ok(result.every((person, index) => person !== people[index]));
    }
  }
});

test("derange rejects fewer than two participants", () => {
  assert.throws(() => derange(["sozinho"]), error => error.status === 400);
});
