// Runs one task at a time per key, within this process: a second call with
// the same key waits until the first has finished. The rock upload uses it
// so a re-sent piece or submit can't run alongside the original
// (routes/uploadRock.js).
const tails = new Map();

async function withKeyLock(key, task) {
  const previous = tails.get(key) || Promise.resolve();
  let release;
  const done = new Promise((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => done);
  tails.set(key, tail);
  try {
    await previous;
    return await task();
  } finally {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  }
}

module.exports = withKeyLock;
