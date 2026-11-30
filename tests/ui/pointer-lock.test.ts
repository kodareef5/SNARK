import { expect, test } from "bun:test";
import { LOCK_FREE, LOCK_KEEP, LOCK_TAKE, LOST_ESCAPE, LOST_TO_FIELD, LOST_TO_SCREEN, LockRule, RAW_REFUSED } from "../../client/core/pointer-lock.ts";

test("The mouse is taken only after a click on the world", () => {
  const rule = new LockRule();
  expect(rule.step(true, false)).toBe(LOCK_KEEP);
  rule.click();
  expect(rule.step(true, false)).toBe(LOCK_TAKE);
});

test("Closing a screen by key takes the mouse back with no second click", () => {
  const rule = new LockRule();
  rule.click();
  expect(rule.step(true, false)).toBe(LOCK_TAKE);
  // The inventory opens: the mouse is given back.
  expect(rule.step(false, true)).toBe(LOCK_FREE);
  expect(rule.lost(false, false)).toBe(LOST_TO_SCREEN);
  expect(rule.escape(false, false, false)).toBe(false);
  // It closes by key: the lock is asked for again.
  expect(rule.step(true, false)).toBe(LOCK_TAKE);
});

test("A refused lock waits for the next click on the world", () => {
  const rule = new LockRule();
  rule.click();
  rule.refused();
  expect(rule.step(true, false)).toBe(LOCK_KEEP);
  rule.click();
  expect(rule.step(true, false)).toBe(LOCK_TAKE);
});

test("A request already out is not made twice", () => {
  const rule = new LockRule();
  rule.click();
  rule.pending = true;
  expect(rule.step(true, false)).toBe(LOCK_KEEP);
});

test("Escape frees the mouse and a fresh press reaches the menu", () => {
  const rule = new LockRule();
  rule.click();
  expect(rule.escape(true, true, false)).toBe(true);
  expect(rule.step(true, true)).toBe(LOCK_FREE);
  expect(rule.lost(true, true)).toBe(LOST_ESCAPE);
  expect(rule.escape(true, false, true)).toBe(true);
  expect(rule.step(true, false)).toBe(LOCK_KEEP);
  expect(rule.escape(true, false, false)).toBe(false);
  expect(rule.step(true, false)).toBe(LOCK_KEEP);
  rule.click();
  expect(rule.step(true, false)).toBe(LOCK_TAKE);
});

test("A native mouse release keeps the cursor free until a world click", () => {
  const rule = new LockRule();
  rule.click();
  expect(rule.lost(true, true)).toBe(LOST_ESCAPE);
  expect(rule.step(true, false)).toBe(LOCK_KEEP);
  expect(rule.escape(true, false, true)).toBe(true);
  expect(rule.escape(true, false, false)).toBe(false);
});

test("Escape can release a mouse request while the browser answers it", () => {
  const rule = new LockRule();
  rule.click();
  rule.pending = true;
  expect(rule.escape(true, false, false)).toBe(true);
  rule.pending = false;
  expect(rule.step(true, true)).toBe(LOCK_FREE);
  expect(rule.step(true, false)).toBe(LOCK_KEEP);
});

test("The dock borrows the mouse and the field takes it back", () => {
  const rule = new LockRule();
  rule.click();
  expect(rule.step(false, true)).toBe(LOCK_FREE);
  expect(rule.lost(false, true)).toBe(LOST_TO_FIELD);
  expect(rule.step(true, false)).toBe(LOCK_TAKE);
});

test("A browser with no raw mouse movement is asked again without it, in the same click", () => {
  const rule = new LockRule();
  rule.click();
  expect(rule.refused(true, RAW_REFUSED)).toBe(true);
  expect(rule.step(true, false)).toBe(LOCK_TAKE);
  // Any other refusal of a raw request waits for a click, as a plain request's does.
  expect(rule.refused(true, "NotAllowedError")).toBe(false);
  expect(rule.step(true, false)).toBe(LOCK_KEEP);
  rule.click();
  expect(rule.refused(false, RAW_REFUSED)).toBe(false);
  expect(rule.step(true, false)).toBe(LOCK_KEEP);
});
