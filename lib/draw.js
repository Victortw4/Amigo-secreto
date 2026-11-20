const { randomInt } = require("node:crypto");

function shuffle(items) {
  const copy = items.slice();
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = randomInt(index + 1);
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

function derange(items) {
  if (!Array.isArray(items) || items.length < 2) {
    const error = new Error("São necessários pelo menos dois participantes.");
    error.status = 400;
    throw error;
  }

  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = shuffle(items);
    if (candidate.every((item, index) => item !== items[index])) {
      return candidate;
    }
  }

  return items.map((_, index) => items[(index + 1) % items.length]);
}

module.exports = { derange };
