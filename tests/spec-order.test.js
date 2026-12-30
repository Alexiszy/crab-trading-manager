import assert from "node:assert/strict";
import test from "node:test";
import { sampleData } from "../src/ledger.js";
import { createLedgerStore } from "../src/main.js";
import { STORAGE_KEY } from "../src/store.js";

function memory() {
  let raw = JSON.stringify(sampleData());
  return {
    getItem: key => key === STORAGE_KEY ? raw : null,
    setItem(key, value) {
      assert.equal(key, STORAGE_KEY);
      raw = value;
    },
  };
}

test("moving specs persists both directions without editing records, shortcuts or drafts", () => {
  const storage = memory();
  const { actions, getSnapshot } = createLedgerStore({ storage });
  const [a, b, c, d, e] = getSnapshot().specs;
  actions.removeSpec(e);
  actions.typeSpec("新规格");
  actions.changeField("spec", b);
  const before = getSnapshot();
  actions.moveSpec(a, c);
  assert.deepEqual(getSnapshot().specs, [b, c, a, d]);
  assert.deepEqual(before.specs, [a, b, c, d]);
  actions.moveSpec(d, b);
  assert.deepEqual(getSnapshot().specs, [d, b, c, a]);
  assert.equal(getSnapshot().form, before.form);
  assert.equal(getSnapshot().specDraft, "新规格");
  assert.equal(getSnapshot().purchases, before.purchases);
  const reopened = createLedgerStore({ storage });
  assert.deepEqual(reopened.getSnapshot().specs, [d, b, c, a]);
  const saved = storage.getItem(STORAGE_KEY);
  actions.moveSpec(a, e);
  actions.moveSpec(e, b);
  actions.moveSpec(c, c);
  assert.equal(storage.getItem(STORAGE_KEY), saved);
});

test("failed spec moves use the write lock and leave the previous order in place", async () => {
  const storage = memory();
  let writes = 0;
  const { actions, getSnapshot } = createLedgerStore({
    storage,
    writeLock: (save) => {
      writes++;
      save();
    },
  });
  const { specs } = getSnapshot();
  storage.setItem = () => { throw new Error("disk full"); };
  await actions.moveSpec(specs[0], specs[1]);
  assert.equal(writes, 1);
  assert.equal(getSnapshot().specs, specs);
  assert.equal(getSnapshot().messageTone, "bad");
  assert.equal(getSnapshot().unsaved, false);
  assert.equal(getSnapshot().saving, false);
});
