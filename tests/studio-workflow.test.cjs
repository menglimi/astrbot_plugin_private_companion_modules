"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const STUDIO = path.join(__dirname, "..", "modules", "role-animation-studio");
const PAGE = fs.readFileSync(path.join(STUDIO, "studio.html"), "utf8");
const TASKS = fs.readFileSync(path.join(STUDIO, "studio", "tasks.js"), "utf8");
const LIBRARY = fs.readFileSync(path.join(STUDIO, "studio", "library.js"), "utf8");

test("the studio includes the character-generation review flow", () => {
  assert.match(PAGE, /id="template-bar"/);
  assert.match(PAGE, /data-flow-step="type"/);
  assert.match(PAGE, /data-flow-step="references"/);
  assert.match(PAGE, /data-flow-step="template"/);
  assert.match(PAGE, /data-flow-step="review"/);
  assert.match(PAGE, /data-flow-step="audit"/);
  assert.ok(TASKS.includes("recoverKnownRejectedRequests"));
});

test("animation generation sends the source before identity references", () => {
  const sourceIndex = TASKS.indexOf('add("当前动作，四列两行');
  const identityIndex = TASKS.indexOf('add("身份参考，锁定脸');
  assert.ok(sourceIndex >= 0 && identityIndex > sourceIndex);
  assert.ok(TASKS.includes('job.status="failed"'));
});

test("user templates use scoped documents", () => {
  assert.ok(LIBRARY.includes('documentValue("template-"+id)'));
  assert.ok(LIBRARY.includes('documentValue("index"'));
});

test("the summary updates only controls present on the studio page", () => {
  const editor = fs.readFileSync(path.join(STUDIO, "studio", "editor.js"), "utf8");
  const summary = editor.slice(editor.indexOf("function updateSummary()"), editor.indexOf("function renderEditor()"));
  const controls = [...summary.matchAll(/\$\("([^"]+)"\)/g)];
  assert.ok(controls.length > 0);
  for (const [, id] of controls) assert.ok(PAGE.includes('id="' + id + '"'), id);
});
