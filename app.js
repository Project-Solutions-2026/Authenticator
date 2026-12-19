const hub = window.SolutionsHub;
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

let accounts = [];
let settings = { hideCodes: false };
let pending = [];          // accounts found in the Add panel, waiting to be saved
let editing = null;        // id of the account whose edit box is open
let revealed = new Set();  // ids whose code is showing while "hide codes" is on
let restoreFile = null;
const codes = new Map();   // id -> { counter, code }

// ---------- Saving ----------
async function load() {
  accounts = (await hub.storage.getJSON("accounts", [])) || [];
  settings = Object.assign(settings, (await hub.storage.getJSON("settings", {})) || {});
  $("s-hide").checked = !!settings.hideCodes;
}
const saveAccounts = () => hub.storage.setJSON("accounts", accounts);
const saveSettings = () => hub.storage.setJSON("settings", settings);

function sameAccount(a, b) {
  return a.secret === b.secret && a.type === b.type && (a.issuer || "") === (b.issuer || "") && (a.name || "") === (b.name || "");
}

// ---------- The list ----------
function groupCode(c) {
  return c.length === 6 ? c.slice(0, 3) + " " + c.slice(3) : c.length === 8 ? c.slice(0, 4) + " " + c.slice(4) : c;
}

function render() {
  const list = $("list");
  list.textContent = "";
  const q = $("search").value.trim().toLowerCase();
  $("search").classList.toggle("hidden", accounts.length < 4);
  const panelOpen = !$("add").classList.contains("hidden") || !$("backup").classList.contains("hidden");
  $("empty").classList.toggle("hidden", accounts.length > 0 || panelOpen);

  const shown = accounts
    .filter((a) => !q || (a.issuer + " " + a.name).toLowerCase().includes(q))
    .sort((a, b) => (a.issuer || a.name).localeCompare(b.issuer || b.name, undefined, { sensitivity: "base" }));

  for (const a of shown) {
    const card = el("div", "acc");
    card.dataset.id = a.id;
    card.title = "Click to copy the code";

    const who = el("div", "who");
    who.append(el("div", "issuer", a.issuer || a.name), el("div", "name", a.issuer ? a.name : ""));
    const code = el("div", "code", "··· ···");
    const copied = el("div", "copied", "");
    card.append(who, copied, code);

    if (a.type === "totp") {
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", "0 0 30 30");
      svg.setAttribute("class", "ring");
      for (const cls of ["track", "bar"]) {
        const c = document.createElementNS(ns, "circle");
        c.setAttribute("cx", "15"); c.setAttribute("cy", "15"); c.setAttribute("r", "12");
        c.setAttribute("class", cls);
        if (cls === "bar") c.setAttribute("stroke-dasharray", "75.4");
        svg.append(c);
      }
      const t = document.createElementNS(ns, "text");
      t.setAttribute("x", "15"); t.setAttribute("y", "15");
      svg.append(t);
      card.append(svg);
    } else {
      const next = el("button", "next", "Next code");
      next.title = "Make the next code";
      next.onclick = async (e) => {
        e.stopPropagation();
        a.counter = (a.counter || 0) + 1;
        codes.delete(a.id);
        revealed.add(a.id);
        await saveAccounts();
        tick();
      };
      card.append(next);
    }

    const more = el("button", "more", "Edit");
    more.onclick = (e) => { e.stopPropagation(); editing = editing === a.id ? null : a.id; render(); };
    card.append(more);

    card.onclick = () => copyCode(a, card);
    list.append(card);
    if (editing === a.id) list.append(editBox(a));
  }
  tick();
}

function editBox(a) {
  const box = el("div", "edit");
  const li = el("label", null, "Website or service");
  const ii = el("input"); ii.value = a.issuer; ii.maxLength = 80;
  const ln = el("label", null, "Account");
  const ni = el("input"); ni.value = a.name; ni.maxLength = 120;
  const row = el("div", "row");
  const save = el("button", "hub-primary", "Save");
  const cancel = el("button", null, "Cancel");
  const del = el("button", "danger", "Delete");
  row.append(save, cancel, el("span", "grow"), del);
  const confirmText = el("p", "confirm hidden", "Delete this account? Make sure you've turned off two-factor sign-in on the website first, or you could be locked out.");
  const confirmRow = el("div", "row hidden");
  const yes = el("button", "danger", "Yes, delete it");
  const no = el("button", null, "Keep it");
  confirmRow.append(yes, no);

  save.onclick = async () => {
    a.issuer = ii.value.trim().slice(0, 80);
    a.name = ni.value.trim().slice(0, 120) || (a.issuer ? "" : "Account");
    editing = null;
    await saveAccounts();
    render();
  };
  cancel.onclick = () => { editing = null; render(); };
  del.onclick = () => { confirmRow.classList.remove("hidden"); confirmText.classList.remove("hidden"); row.classList.add("hidden"); };
  no.onclick = () => { confirmRow.classList.add("hidden"); confirmText.classList.add("hidden"); row.classList.remove("hidden"); };
  yes.onclick = async () => {
    accounts = accounts.filter((x) => x.id !== a.id);
    codes.delete(a.id);
    editing = null;
    await saveAccounts();
    render();
  };
  box.append(li, ii, ln, ni, row, confirmText, confirmRow);
  return box;
}

async function copyCode(a, card) {
  try {
    const c = codes.get(a.id) || { code: await OTP.codeFor(a) };
    await hub.copy(c.code);
    revealed.add(a.id);
    const tag = card.querySelector(".copied");
    tag.textContent = "Copied";
    setTimeout(() => { tag.textContent = ""; }, 1500);
    if (settings.hideCodes) setTimeout(() => { revealed.delete(a.id); tick(); }, 15000);
    tick();
  } catch (e) { hub.notify("Authenticator", e.message); }
}

// Updates the codes and countdowns once a second.
let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const now = Date.now();
    for (const card of document.querySelectorAll(".acc")) {
      const a = accounts.find((x) => x.id === card.dataset.id);
      if (!a) continue;
      const counter = a.type === "hotp" ? a.counter : OTP.totpCounter(a.period, now);
      let c = codes.get(a.id);
      if (!c || c.counter !== counter) {
        try { c = { counter, code: await OTP.codeFor(a, now) }; } catch (e) { c = { counter, code: "------" }; }
        codes.set(a.id, c);
      }
      const codeEl = card.querySelector(".code");
      const hide = settings.hideCodes && !revealed.has(a.id);
      let left = 99;
      if (a.type === "totp") {
        left = a.period - Math.floor(now / 1000) % a.period;
        const bar = card.querySelector(".bar");
        bar.setAttribute("stroke-dashoffset", String(75.4 * (1 - left / a.period)));
        bar.classList.toggle("soon", left <= 5);
        card.querySelector(".ring text").textContent = String(left);
      }
      codeEl.textContent = hide ? "••• •••" : groupCode(c.code);
      codeEl.classList.toggle("hidden-code", hide);
      codeEl.classList.toggle("soon", !hide && left <= 5);
    }
  } finally { ticking = false; }
}
setInterval(tick, 1000);
$("search").oninput = render;

// ---------- Panels ----------
function openPanel(id) {
  for (const p of ["add", "backup"]) $(p).classList.toggle("hidden", p !== id);
  if (id === "add") resetAdd();
  if (id === "backup") { say("b-status", ""); say("r-status", ""); }
  if (id) {
    $("empty").classList.add("hidden");
    if (editing) { editing = null; render(); }
    window.scrollTo(0, 0);
  }
}
function closePanels() { $("add").classList.add("hidden"); $("backup").classList.add("hidden"); render(); }
$("open-add").onclick = () => openPanel("add");
$("empty-add").onclick = () => openPanel("add");
$("open-backup").onclick = () => openPanel($("backup").classList.contains("hidden") ? "backup" : null);
for (const b of document.querySelectorAll("[data-close]")) b.onclick = closePanels;

for (const t of document.querySelectorAll(".tab")) {
  t.onclick = () => {
    for (const x of document.querySelectorAll(".tab")) x.classList.toggle("on", x === t);
    for (const p of document.querySelectorAll(".tabpane")) p.classList.toggle("hidden", p.dataset.pane !== t.dataset.tab);
    say("add-status", "");
  };
}

function say(id, text, kind) {
  $(id).textContent = text;
  $(id).className = "status" + (kind ? " " + kind : "");
}

// ---------- Adding ----------
function resetAdd() {
  pending = [];
  $("found").classList.add("hidden");
  say("add-status", "");
  $("link-text").value = "";
  for (const id of ["m-issuer", "m-name", "m-secret"]) $(id).value = "";
}

function showFound(found, skipped, sourceNote) {
  const fresh = found.filter((f) => !accounts.some((a) => sameAccount(a, f)));
  const dupes = found.length - fresh.length;
  pending = fresh;
  const notes = [];
  if (dupes) notes.push(dupes === 1 ? "1 is already in your list" : dupes + " are already in your list");
  if (skipped) notes.push(skipped === 1 ? "1 uses a kind of code Authenticator doesn't support" : skipped + " use a kind of code Authenticator doesn't support");
  if (!fresh.length) {
    $("found").classList.add("hidden");
    say("add-status", (found.length ? "Nothing new to add: " : "No accounts found") + (notes.length ? notes.join(", ") + "." : "."), found.length ? "" : "bad");
    return;
  }
  $("found-title").textContent = (fresh.length === 1 ? "Found 1 account" : "Found " + fresh.length + " accounts") + (sourceNote ? " " + sourceNote : "");
  const ul = $("found-list");
  ul.textContent = "";
  for (const f of fresh) ul.append(el("li", null, f.issuer ? f.issuer + " (" + f.name + ")" : f.name));
  $("found-save").textContent = fresh.length === 1 ? "Add it" : "Add all " + fresh.length;
  $("found").classList.remove("hidden");
  say("add-status", notes.length ? "Also: " + notes.join(", ") + "." : "");
}

function fromText(text, sourceNote) {
  try {
    const r = OTP.parseAny(text);
    showFound(r.accounts, r.skipped, sourceNote);
  } catch (e) {
    $("found").classList.add("hidden");
    say("add-status", e.message, "bad");
  }
}

$("found-save").onclick = async () => {
  if (!pending.length) return;
  const n = pending.length;
  accounts.push(...pending);
  pending = [];
  await saveAccounts();
  closePanels();
  render();
  hub.notify("Authenticator", n === 1 ? "Account added." : n + " accounts added.");
};

$("link-go").onclick = () => fromText($("link-text").value);

// Clear an old message as soon as the details are changed.
for (const id of ["link-text", "m-issuer", "m-name", "m-secret", "m-type", "m-digits", "m-alg", "m-period"]) {
  $(id).addEventListener("input", () => { say("add-status", ""); $("found").classList.add("hidden"); pending = []; });
}
for (const id of ["b-pw", "b-pw2"]) $(id).addEventListener("input", () => say("b-status", ""));
$("r-pw").addEventListener("input", () => { if ($("r-status").classList.contains("bad")) say("r-status", ""); });

$("manual-go").onclick = () => {
  try {
    const acc = OTP.normalise({
      type: $("m-type").value,
      issuer: $("m-issuer").value,
      name: $("m-name").value,
      secret: $("m-secret").value,
      algorithm: $("m-alg").value,
      digits: $("m-digits").value,
      period: $("m-period").value,
    });
    showFound([acc], 0);
  } catch (e) { say("add-status", e.message, "bad"); }
};

// QR codes from a screenshot file or the clipboard.
function decodeImage(source) {
  const tries = [];
  const w = source.width, h = source.height;
  const scale = Math.min(1, 1600 / Math.max(w, h));
  tries.push(scale);
  if (scale < 1) tries.push(1);
  for (const s of tries) {
    const cw = Math.max(1, Math.round(w * s)), ch = Math.max(1, Math.round(h * s));
    const canvas = document.createElement("canvas");
    canvas.width = cw; canvas.height = ch;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(source, 0, 0, cw, ch);
    const img = ctx.getImageData(0, 0, cw, ch);
    const r = jsQR(img.data, cw, ch, { inversionAttempts: "attemptBoth" });
    if (r && r.data) return r.data;
  }
  return null;
}

async function fromImageBlob(blob) {
  say("add-status", "Looking for a QR code...");
  let bmp;
  try { bmp = await createImageBitmap(blob); }
  catch (e) { say("add-status", "That picture couldn't be opened. Try a PNG or JPEG screenshot.", "bad"); return; }
  const text = decodeImage(bmp);
  if (!text) { say("add-status", "No QR code found in that picture. Try a closer, sharper screenshot of just the code.", "bad"); return; }
  say("add-status", "");
  fromText(text);
}

$("qr-open").onclick = async () => {
  try {
    const f = await hub.files.open({ as: "bytes", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"], title: "choose a screenshot of the QR code" });
    if (!f) return;
    await fromImageBlob(new Blob([f.bytes]));
  } catch (e) { say("add-status", e.message, "bad"); }
};

async function blobFromImg(imgEl) {
  try {
    const r = await fetch(imgEl.src);
    return await r.blob();
  } catch (e) { return null; }
}

async function handlePaste(e) {
  const cd = e.clipboardData;
  const items = [...(cd?.items || [])];
  const item = items.find((i) => i.kind === "file" && i.type.startsWith("image/"));
  const file = item ? item.getAsFile() : [...(cd?.files || [])].find((f) => f.type.startsWith("image/"));
  const text = (cd?.getData("text") || "").trim();
  const inZone = e.target === $("paste-zone") || $("paste-zone").contains(e.target);
  if (!inZone && !file && !/^otpauth(-migration)?:\/\//i.test(text)) return; // ordinary pasting into a text box
  if ($("add").classList.contains("hidden")) openPanel("add");
  if (file) { e.preventDefault(); await fromImageBlob(file); return; }
  if (text) { e.preventDefault(); fromText(text); return; }
  if (!inZone) return;
  // Some web engines only put a pasted picture into the page itself, so let the paste box
  // take it, then read the picture back out and empty the box.
  setTimeout(async () => {
    const zone = $("paste-zone");
    const imgEl = zone.querySelector("img");
    resetZone();
    if (!imgEl) { say("add-status", "There's no picture on the clipboard. Take a screenshot of the QR code first, then paste it here.", "bad"); return; }
    const blob = await blobFromImg(imgEl);
    if (blob) await fromImageBlob(blob);
    else say("add-status", "That picture couldn't be read. Save the screenshot and use Open a saved screenshot instead.", "bad");
  }, 150);
}

const ZONE_TEXT = "Click here, then press Ctrl+V to paste a screenshot";
function resetZone() { $("paste-zone").textContent = ZONE_TEXT; }
document.addEventListener("paste", handlePaste, true);
// Typing in the paste box does nothing; it only catches pastes and dropped pictures.
$("paste-zone").addEventListener("beforeinput", (e) => { if (e.inputType !== "insertFromPaste") e.preventDefault(); });
$("paste-zone").addEventListener("drop", async (e) => {
  e.preventDefault();
  const f = [...(e.dataTransfer?.files || [])].find((x) => x.type.startsWith("image/"));
  if (f) await fromImageBlob(f);
});
$("paste-zone").addEventListener("dragover", (e) => e.preventDefault());

// ---------- Backup ----------
$("b-save").onclick = async () => {
  const pw = $("b-pw").value, pw2 = $("b-pw2").value;
  if (!accounts.length) return say("b-status", "There's nothing to back up yet.", "bad");
  if (pw.length < 8) return say("b-status", "Use a backup password of at least 8 characters.", "bad");
  if (pw !== pw2) return say("b-status", "The two passwords don't match.", "bad");
  say("b-status", "Encrypting...");
  try {
    const bytes = await OTP.makeBackup(accounts, pw);
    const day = new Date().toISOString().slice(0, 10);
    const saved = await hub.files.save({ name: "authenticator-backup-" + day + ".authbackup", data: bytes });
    if (saved) {
      say("b-status", "Backup saved. Keep the password safe: without it the backup can't be opened.", "ok");
      $("b-pw").value = ""; $("b-pw2").value = "";
    } else say("b-status", "Not saved.");
  } catch (e) { say("b-status", e.message, "bad"); }
};

$("r-pick").onclick = async () => {
  try {
    const f = await hub.files.open({ as: "bytes", extensions: ["authbackup"], title: "choose a backup file" });
    if (!f) return;
    if (!OTP.isBackup(f.bytes)) { restoreFile = null; $("r-file").textContent = f.name; say("r-status", "This isn't an Authenticator backup file.", "bad"); }
    else { restoreFile = f.bytes; $("r-file").textContent = f.name; say("r-status", ""); }
  } catch (e) { say("r-status", e.message, "bad"); }
  $("r-go").disabled = !restoreFile;
};

$("r-go").onclick = async () => {
  if (!restoreFile) return;
  say("r-status", "Decrypting...");
  try {
    const r = await OTP.readBackup(restoreFile, $("r-pw").value);
    const fresh = r.accounts.filter((f) => !accounts.some((a) => sameAccount(a, f)));
    for (const f of fresh) { if (accounts.some((a) => a.id === f.id)) f.id = crypto.randomUUID(); }
    accounts.push(...fresh);
    await saveAccounts();
    render();
    const same = r.accounts.length - fresh.length;
    say("r-status", (fresh.length === 1 ? "Restored 1 account." : "Restored " + fresh.length + " accounts.") + (same ? " " + same + " were already here." : "") + (r.skipped ? " " + r.skipped + " couldn't be read." : ""), "ok");
    $("r-pw").value = "";
  } catch (e) { say("r-status", e.message, "bad"); }
};
$("r-pw").addEventListener("keydown", (e) => { if (e.key === "Enter" && !$("r-go").disabled) $("r-go").click(); });
$("b-pw2").addEventListener("keydown", (e) => { if (e.key === "Enter") $("b-save").click(); });
$("link-text").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("link-go").click(); } });

$("s-hide").onchange = async () => {
  settings.hideCodes = $("s-hide").checked;
  revealed.clear();
  await saveSettings();
  tick();
};

// ---------- Start ----------
(async () => {
  if (!(window.crypto && crypto.subtle)) {
    $("list").append(el("p", "status bad", "This version of Solutions Hub can't run Authenticator. Update the hub and try again."));
    return;
  }
  await hub.ready;
  try { await load(); } catch (e) { $("list").append(el("p", "status bad", "Couldn't load your accounts: " + e.message)); return; }
  render();
})();
