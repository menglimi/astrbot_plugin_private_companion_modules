"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const STUDIO = path.join(__dirname, "..", "modules", "role-animation-studio");
const PAGE = fs.readFileSync(path.join(STUDIO, "studio.html"), "utf8");
const EDITOR_CSS = fs.readFileSync(path.join(STUDIO, "studio", "editor.css"), "utf8");
const LIBRARY_CSS = fs.readFileSync(path.join(STUDIO, "studio", "library.css"), "utf8");
const EDITOR_JS = fs.readFileSync(path.join(STUDIO, "studio", "editor.js"), "utf8");
const TASKS = fs.readFileSync(path.join(STUDIO, "studio", "tasks.js"), "utf8");
const LIBRARY = fs.readFileSync(path.join(STUDIO, "studio", "library.js"), "utf8");
const MANIFEST = JSON.parse(fs.readFileSync(path.join(STUDIO, "manifest.json"), "utf8"));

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
  const summary = EDITOR_JS.slice(
    EDITOR_JS.indexOf("function updateSummary()"),
    EDITOR_JS.indexOf("function renderEditor()")
  );
  const controls = [...summary.matchAll(/\$\("([^"]+)"\)/g)];
  assert.ok(controls.length > 0);
  for (const [, id] of controls) assert.ok(PAGE.includes('id="' + id + '"'), id);
});

test("inspector uses a 3-part layout so .config and #fullOutfit never collapse to 0px", () => {
  const bodyStart = PAGE.indexOf('<div class="inspector-body" id="inspectorBody">');
  const roleTypePos = PAGE.indexOf('id="roleTypeCard"');
  const fullOutfitPos = PAGE.indexOf('id="fullOutfit"');
  const submitPos = PAGE.indexOf('<footer class="submit">');
  assert.ok(bodyStart > 0 && bodyStart < roleTypePos, "inspector-body must wrap flow cards");
  assert.ok(roleTypePos < fullOutfitPos && fullOutfitPos < submitPos, "fullOutfit must live inside inspector-body before footer.submit");

  assert.match(EDITOR_CSS, /\.inspector\{[^}]*display:flex;[^}]*flex-direction:column;[^}]*overflow:hidden/);
  assert.match(EDITOR_CSS, /\.inspector-body\{[^}]*flex:1;[^}]*min-height:0;[^}]*overflow:auto/);
  const configRule = EDITOR_CSS.match(/\.config\{[^}]*\}/);
  assert.ok(configRule, ".config rule should exist");
  assert.doesNotMatch(configRule[0], /flex\s*:\s*1|overflow\s*:\s*auto/, ".config must not independently flex-shrink to 0px");
  assert.match(LIBRARY_CSS, /\.layout\s*\{[^}]*flex:\s*1;[^}]*min-height:\s*0/);
});

test(".ref .upload establishes a containing block so file inputs never cover #styles sliders", () => {
  assert.match(EDITOR_CSS, /\.ref \.upload\{[^}]*position:relative/);
});

test("manifest.json matches exact LF byte sizes and SHA-256 digests for all module files", () => {
  assert.equal(MANIFEST.schema, 1);
  assert.equal(MANIFEST.id, "role-animation-studio");
  assert.equal(MANIFEST.version, "1.0.3");
  let total = 0;
  const seen = new Set();
  for (const entry of MANIFEST.files) {
    assert.ok(!seen.has(entry.path), "duplicate manifest entry: " + entry.path);
    seen.add(entry.path);
    const buf = fs.readFileSync(path.join(STUDIO, entry.path));
    if (/\.(?:html|css|js|json|md|txt)$/i.test(entry.path)) {
      assert.equal(buf.indexOf("\r\n"), -1, "text asset must use LF line endings: " + entry.path);
    }
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    assert.equal(entry.size, buf.length, "size mismatch for " + entry.path);
    assert.equal(entry.sha256, sha, "sha256 mismatch for " + entry.path);
    total += buf.length;
  }
  assert.equal(MANIFEST.total_size, total);
  for (const req of [
    "studio.html", "studio/editor.css", "studio/library.css", "studio/room.webp",
    "studio/assets.js", "studio/editor.js", "studio/sheets.js", "studio/tasks.js",
    "studio/modules.js", "studio/library.js", "studio/vendor/lucide.min.js",
    "studio/pngjs.js", "studio/jszip.min.js"
  ]) {
    assert.ok(seen.has(req), "missing required file in manifest: " + req);
  }
});

function createStudioHarness(opts = {}) {
  const byId = new Map();
  const allNodes = [];
  const scrollCalls = [];
  const focusCalls = [];

  function makeClassList(initial = "") {
    const set = new Set(String(initial || "").split(/\s+/).filter(Boolean));
    return {
      add(...xs) { xs.forEach(x => set.add(x)); },
      remove(...xs) { xs.forEach(x => set.delete(x)); },
      contains(x) { return set.has(x); },
      toggle(x, force) {
        const next = force === undefined ? !set.has(x) : Boolean(force);
        if (next) set.add(x); else set.delete(x);
        return next;
      },
      toString() { return [...set].join(" "); }
    };
  }

  function makeEl(tag, attrs = {}) {
    const classList = makeClassList(attrs.class || "");
    const el = {
      tagName: String(tag || "div").toUpperCase(),
      id: attrs.id || "",
      dataset: { ...(attrs.dataset || {}) },
      attributes: { ...attrs },
      style: { setProperty() {} },
      children: [],
      parentNode: null,
      hidden: Boolean(attrs.hidden),
      disabled: false,
      checked: false,
      open: false,
      value: attrs.value || "",
      type: attrs.type || "",
      textContent: "",
      _innerHTML: "",
      options: attrs.options || [],
      selectedOptions: [],
      offsetWidth: 100,
      isConnected: true,
      classList,
      get className() { return classList.toString(); },
      set className(v) {
        for (const c of classList.toString().split(/\s+/).filter(Boolean)) classList.remove(c);
        for (const c of String(v || "").split(/\s+/).filter(Boolean)) classList.add(c);
      },
      get innerHTML() { return this._innerHTML; },
      set innerHTML(v) {
        this._innerHTML = String(v || "");
        this.children = [];
        if (this._innerHTML.includes("<input")) {
          const inp = makeEl("input", { type: this._innerHTML.includes('type="checkbox"') ? "checkbox" : "text" });
          this.append(inp);
        }
      },
      get firstChild() { return this.children[0] || null; },
      setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k === "id") { this.id = String(v); byId.set(this.id, this); }
      },
      getAttribute(k) { return this.attributes[k] ?? null; },
      append(...nodes) {
        for (const n of nodes) {
          if (!n || typeof n !== "object") continue;
          if (n.tagName === "FRAGMENT") {
            for (const c of n.children) { c.parentNode = this; this.children.push(c); }
          } else {
            n.parentNode = this;
            this.children.push(n);
            if (n.tagName === "OPTION") {
              this.options.push(n);
              if (!this.selectedOptions.length) this.selectedOptions = [n];
            }
          }
        }
      },
      prepend(n) { if (n && typeof n === "object") { n.parentNode = this; this.children.unshift(n); } },
      replaceChildren(...nodes) {
        this.children = [];
        if (this.tagName === "SELECT") { this.options = []; this.selectedOptions = []; }
        this.append(...nodes);
      },
      insertAdjacentHTML() {},
      scrollIntoView(arg) { scrollCalls.push({ id: this.id || this.className, arg }); },
      focus(arg) { focusCalls.push({ id: this.id || this.getAttribute("aria-label") || this.tagName, arg }); },
      select() {},
      showModal() { this.open = true; },
      close() { this.open = false; if (typeof this.onclose === "function") this.onclose(); },
      getContext() { return { clearRect() {}, drawImage() {} }; },
      toDataURL() { return "data:image/png;base64,iVBORw0KGgo="; },
      matches() { return false; },
      querySelector(sel) { return findAll(this, sel)[0] || null; },
      querySelectorAll(sel) { return findAll(this, sel); }
    };
    if (el.id) byId.set(el.id, el);
    allNodes.push(el);
    return el;
  }

  function matchesSel(el, sel) {
    if (sel.startsWith("#")) return el.id === sel.slice(1);
    if (sel.startsWith(".")) return el.classList.contains(sel.slice(1));
    const attrM = sel.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
    if (attrM) {
      const key = attrM[1];
      const val = attrM[2];
      const camel = key.startsWith("data-")
        ? key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
        : null;
      const actual = camel && camel in el.dataset ? el.dataset[camel] : el.attributes[key];
      return val === undefined ? actual !== undefined : String(actual) === val;
    }
    return el.tagName.toLowerCase() === sel.toLowerCase();
  }

  function findAll(root, sel) {
    const out = [];
    const parts = sel.trim().split(/\s+/);
    const visit = (node) => {
      for (const ch of node.children) {
        if (parts.length === 1) {
          if (matchesSel(ch, parts[0])) out.push(ch);
        } else if (matchesSel(ch, parts[parts.length - 1])) {
          let p = ch.parentNode;
          let matched = false;
          while (p) {
            if (matchesSel(p, parts[0])) { matched = true; break; }
            p = p.parentNode;
          }
          if (matched) out.push(ch);
        }
        visit(ch);
      }
    };
    visit(root);
    return out;
  }

  const docRoot = makeEl("body");
  for (const [, id] of PAGE.matchAll(/id="([^"]+)"/g)) {
    if (!byId.has(id)) {
      const tag = id === "scope" || id === "mode" || id === "outfits" || id === "rule" || id === "templates" || id === "imageModel" || id === "speed"
        ? "select"
        : id === "modal" ? "dialog" : "div";
      const el = makeEl(tag, { id });
      if (id === "scope") {
        ["selection", "clip", "set", "outfit", "all"].forEach(v => el.append(makeEl("option", { value: v })));
      }
      if (id === "templates") {
        const opt = makeEl("option", { value: "builtin" });
        opt.textContent = "内置模板";
        el.append(opt);
      }
      if (id === "queue") {
        el.append(makeEl("span"));
      }
      docRoot.append(el);
    }
  }
  for (const [, step] of PAGE.matchAll(/data-flow-step="([^"]+)"/g)) {
    docRoot.append(makeEl("button", { "data-flow-step": step, dataset: { flowStep: step } }));
  }
  for (const [, gt] of PAGE.matchAll(/data-generation-type="([^"]+)"/g)) {
    docRoot.append(makeEl("button", { "data-generation-type": gt, dataset: { generationType: gt } }));
  }
  for (const [, pane] of PAGE.matchAll(/data-pane="([^"]+)"/g)) {
    docRoot.append(makeEl("button", { "data-pane": pane, dataset: { pane } }));
  }
  for (const [, group] of PAGE.matchAll(/data-group="([^"]+)"/g)) {
    docRoot.append(makeEl("button", { "data-group": group, dataset: { group } }));
  }
  docRoot.append(makeEl("div", { class: "config" }));

  const clip = {
    id: "walk", label: "走路", set: "base", category: "移动", motion: "走路循环",
    fps: 8, loop: true, frame_ms: [125,125,125,125,125,125,125,125],
    anchor: { type: "ground", xy: [128, 224] }, context: "", return_to: "idle"
  };

  class FakeOption {
    constructor(text, value) {
      const o = makeEl("option", { value: String(value ?? "") });
      o.textContent = String(text ?? "");
      return o;
    }
  }

  const sandbox = {
    ASSETS: {
      manifest: { role: "薄荷邮差", clips: [clip], sets: [{ id: "base", clips: ["walk"] }], scenes: { 雨天: ["rain"] } },
      sheets: { walk: "data:image/png;base64,iVBORw0KGgo=" }
    },
    lucide: { createIcons() {} },
    performance: { now: () => 0 },
    requestAnimationFrame: () => 0,
    setTimeout: (fn) => 0,
    clearTimeout: () => {},
    structuredClone,
    Option: FakeOption,
    Blob,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL: () => {} },
    URLSearchParams,
    crypto,
    File: class FakeFile { constructor(parts, name, o) { this.name = name; this.type = o?.type || "image/png"; } },
    Image: class FakeImage { constructor() { this.width = 256; this.height = 256; } decode() { return Promise.resolve(); } },
    location: { search: "", pathname: "/studio.html" },
    document: {
      body: docRoot,
      hidden: false,
      getElementById: (id) => byId.get(id) || null,
      querySelector: (sel) => findAll(docRoot, sel)[0] || null,
      querySelectorAll: (sel) => findAll(docRoot, sel),
      createElement: (tag) => makeEl(tag),
      createDocumentFragment: () => makeEl("fragment"),
      addEventListener() {}
    },
    window: null,
    parent: null,
    fetch: async () => ({ blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }) }),
    console
  };
  sandbox.window = sandbox;
  sandbox.parent = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.matchMedia = () => ({ matches: true });
  sandbox.location = { search: "", pathname: "/studio.html" };

  vm.createContext(sandbox);
  vm.runInContext(EDITOR_JS, sandbox);
  vm.runInContext(TASKS, sandbox);

  // Extract gallery() from library.js without firing guard(start)
  const galleryStart = LIBRARY.indexOf("async function gallery()");
  const galleryEnd = LIBRARY.indexOf("function leave()");
  assert.ok(galleryStart > 0 && galleryEnd > galleryStart);
  sandbox.host = opts.host || (async () => []);
  sandbox.guard = async (fn) => fn();
  sandbox.downloadLink = (label, href, filename) => makeEl("a", { href, download: filename, label });
  sandbox.fresh = structuredClone(sandbox.state);
  vm.runInContext(LIBRARY.slice(galleryStart, galleryEnd), sandbox);

  // Seed loaded sheet and one available model so showTasks / renderEditor work cleanly
  vm.runInContext(`
    sheets.set("walk", { width: 1024, height: 512 });
    imageModels = [{ id: "online:test", name: "测试改图模型" }];
    state.imageModelId = "online:test";
    renderEditor();
  `, sandbox);

  return { sandbox, byId, scrollCalls, focusCalls };
}

test("outfit mode adapts Card #2, syncs #fullOutfit bidirectionally, and step-2 spotlights upload", () => {
  const { sandbox, byId, scrollCalls, focusCalls } = createStudioHarness();

  vm.runInContext('chooseGenerationType("outfit");', sandbox);
  assert.equal(byId.get("referenceCardTitle").textContent, "2. 选择服装参考");
  assert.equal(byId.get("openClosetDetails").hidden, false);
  assert.equal(byId.get("roleNameDetails").hidden, true);
  assert.equal(byId.get("closet").hidden, false);
  assert.equal(byId.get("identityStepState").textContent, "选服装参考");
  assert.equal(byId.get("identityCard").classList.contains("is-ready"), false);

  const cardInput = byId.get("identityRefs").querySelector("input");
  assert.ok(cardInput, "Card #2 must render a real file input in outfit mode");
  assert.equal(cardInput.getAttribute("aria-label"), "整套服装参考");

  // Clicking Step 2 ("选服装参考") scrolls Card #2 to start, spotlights upload box, and focuses input
  scrollCalls.length = 0;
  focusCalls.length = 0;
  const step2Btn = sandbox.document.querySelector('[data-flow-step="references"]');
  step2Btn.onclick();
  assert.ok(scrollCalls.some(c => c.id === "identityCard" && c.arg.block === "start"));
  assert.ok(byId.get("identityRefs").querySelector(".upload").classList.contains("is-spotlight"));
  assert.ok(focusCalls.some(c => c.id === "整套服装参考"));

  // Submitting before uploading outfit ref shows a clear Chinese warning
  vm.runInContext("showTasks(false);", sandbox);
  assert.match(byId.get("modalBody").innerHTML, /尚未上传服装参考图/);

  // Uploading a full outfit image onto untouched defaultOutfit creates a clean outfit without postman text leakage
  vm.runInContext('applyFullOutfitReference({ name: "连衣裙.png", src: "data:image/png;base64,QUFB", weight: 75 });', sandbox);
  assert.equal(byId.get("identityCard").classList.contains("is-ready"), true);
  assert.equal(byId.get("identityStepState").textContent, "已选图和模型");
  assert.match(byId.get("identityStatus").textContent, /连衣裙\.png/);
  assert.ok(byId.get("fullOutfit").querySelector(".upload").classList.contains("filled"));
  assert.ok(byId.get("identityRefs").querySelector(".upload").classList.contains("filled"));

  const job = vm.runInContext('makeJob(active());', sandbox);
  assert.ok(job.inputs.some(i => i.modelRole === "outfit" && i.src === "data:image/png;base64,QUFB"));
  assert.doesNotMatch(job.prompt, /薄荷猫耳兜帽/);

  // Submitting after uploading outfit ref no longer shows the missing-outfit warning
  vm.runInContext("showTasks(false);", sandbox);
  assert.doesNotMatch(byId.get("modalBody").innerHTML, /尚未上传服装参考图/);
});

test("gallery defaults to 'full' in outfit mode and tolerates missing references payload", async () => {
  const { sandbox, byId } = createStudioHarness({
    host: async (action) => {
      if (action === "references") {
        return [{ asset_id: "a1", label: "夏日私服", roles: ["identity"], role: "冬马和纱" }];
      }
      return "data:image/png;base64,iVBORw0KGgo=";
    }
  });

  vm.runInContext('chooseGenerationType("outfit");', sandbox);
  await sandbox.gallery();
  const select = byId.get("modalBody").querySelector("select");
  assert.ok(select, "gallery row should contain purpose select");
  assert.equal(select.value, "full", "outfit mode must default gallery purpose to full outfit");

  // Missing / non-array payload must not throw
  sandbox.host = async () => null;
  await sandbox.gallery();
  assert.match(byId.get("modalBody").innerHTML, /还没有可用参考图/);
});
