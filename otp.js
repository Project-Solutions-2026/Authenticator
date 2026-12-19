// One-time codes (TOTP, RFC 6238, and HOTP, RFC 4226), setup links, Google Authenticator
// exports, and encrypted backup files. Everything uses the encryption built into the hub's
// web engine.

const OTP = (() => {
  const ALGS = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" };

  // ---- Base32 (RFC 4648), as used by setup links and secret keys ----
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

  function base32Decode(text) {
    const clean = String(text).toUpperCase().replace(/[\s-]/g, "").replace(/=+$/, "");
    if (!clean) throw new Error("The secret key is empty.");
    let bits = 0, value = 0;
    const out = [];
    for (const ch of clean) {
      const v = B32.indexOf(ch);
      if (v < 0) throw new Error("The secret key can only contain the letters A to Z and the numbers 2 to 7.");
      value = (value << 5) | v;
      bits += 5;
      if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
    }
    if (out.length < 5) throw new Error("The secret key is too short.");
    return new Uint8Array(out);
  }

  function base32Encode(bytes) {
    let bits = 0, value = 0, out = "";
    for (const b of bytes) {
      value = (value << 8) | b;
      bits += 8;
      while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
    }
    if (bits > 0) out += B32[(value << (5 - bits)) & 31];
    return out;
  }

  // ---- Codes ----
  async function hotp(secretBytes, counter, digits = 6, algorithm = "SHA1") {
    const key = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: ALGS[algorithm] || "SHA-1" }, false, ["sign"]);
    const msg = new Uint8Array(8);
    let c = counter;
    for (let i = 7; i >= 0; i--) { msg[i] = c % 256; c = Math.floor(c / 256); }
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
    const off = mac[mac.length - 1] & 15;
    const bin = ((mac[off] & 127) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
    return String(bin % 10 ** digits).padStart(digits, "0");
  }

  function totpCounter(period = 30, now = Date.now()) {
    return Math.floor(now / 1000 / period);
  }

  async function codeFor(acc, now = Date.now()) {
    const secret = base32Decode(acc.secret);
    if (acc.type === "hotp") return hotp(secret, acc.counter || 0, acc.digits, acc.algorithm);
    return hotp(secret, totpCounter(acc.period, now), acc.digits, acc.algorithm);
  }

  // ---- Checking and tidying an account ----
  function normalise(a) {
    const acc = {
      id: a.id || crypto.randomUUID(),
      type: a.type === "hotp" ? "hotp" : "totp",
      issuer: String(a.issuer || "").trim().slice(0, 80),
      name: String(a.name || "").trim().slice(0, 120),
      secret: String(a.secret || "").toUpperCase().replace(/[\s-]/g, "").replace(/=+$/, ""),
      algorithm: ["SHA1", "SHA256", "SHA512"].includes(String(a.algorithm || "SHA1").toUpperCase()) ? String(a.algorithm || "SHA1").toUpperCase() : null,
      digits: Number(a.digits || 6),
      period: Number(a.period || 30),
      counter: Math.max(0, Math.floor(Number(a.counter || 0))),
      added: a.added || Date.now(),
    };
    if (!acc.algorithm) throw new Error("This account uses a kind of code Authenticator doesn't support.");
    if (![6, 7, 8].includes(acc.digits)) throw new Error("Codes must be 6, 7 or 8 digits.");
    if (!(acc.period >= 10 && acc.period <= 300)) throw new Error("The code period must be between 10 and 300 seconds.");
    if (!acc.issuer && !acc.name) acc.name = "Account";
    base32Decode(acc.secret); // throws a clear message if the key is bad
    return acc;
  }

  // ---- Setup links: otpauth://totp/Issuer:name?secret=...&issuer=... ----
  function parseLink(text) {
    const s = String(text).trim();
    if (!/^otpauth:\/\//i.test(s)) throw new Error("This isn't a setup link. Setup links start with otpauth://");
    let u;
    try { u = new URL(s); } catch (e) { throw new Error("This setup link is damaged."); }
    const type = u.host.toLowerCase();
    if (type !== "totp" && type !== "hotp") throw new Error("This setup link is for a kind of code Authenticator doesn't support.");
    let label = decodeURIComponent(u.pathname.replace(/^\//, ""));
    let issuer = "", name = label;
    const colon = label.indexOf(":");
    if (colon >= 0) { issuer = label.slice(0, colon).trim(); name = label.slice(colon + 1).trim(); }
    const p = u.searchParams;
    if (p.get("issuer")) issuer = p.get("issuer");
    if (!p.get("secret")) throw new Error("This setup link has no secret key in it.");
    return normalise({
      type, issuer, name,
      secret: p.get("secret"),
      algorithm: p.get("algorithm") || "SHA1",
      digits: p.get("digits") || 6,
      period: p.get("period") || 30,
      counter: p.get("counter") || 0,
    });
  }

  function makeLink(acc) {
    const label = encodeURIComponent(acc.issuer ? acc.issuer + ":" + acc.name : acc.name);
    const p = new URLSearchParams({ secret: acc.secret, algorithm: acc.algorithm, digits: String(acc.digits) });
    if (acc.issuer) p.set("issuer", acc.issuer);
    if (acc.type === "hotp") p.set("counter", String(acc.counter)); else p.set("period", String(acc.period));
    return "otpauth://" + acc.type + "/" + label + "?" + p.toString();
  }

  // ---- Google Authenticator export: otpauth-migration://offline?data=<protobuf, base64> ----
  function readVarint(b, pos) {
    let result = 0, mult = 1, byte;
    do {
      if (pos.i >= b.length) throw new Error("bad");
      byte = b[pos.i++];
      result += (byte & 127) * mult;
      mult *= 128;
    } while (byte & 128);
    return result;
  }

  function readMessage(b) {
    const fields = [];
    const pos = { i: 0 };
    while (pos.i < b.length) {
      const tag = readVarint(b, pos);
      const field = Math.floor(tag / 8), wire = tag & 7;
      if (wire === 0) fields.push([field, readVarint(b, pos)]);
      else if (wire === 2) {
        const len = readVarint(b, pos);
        if (pos.i + len > b.length) throw new Error("bad");
        fields.push([field, b.subarray(pos.i, pos.i + len)]);
        pos.i += len;
      } else if (wire === 1) pos.i += 8;
      else if (wire === 5) pos.i += 4;
      else throw new Error("bad");
    }
    return fields;
  }

  function parseMigration(text) {
    let u;
    try { u = new URL(String(text).trim()); } catch (e) { throw new Error("This export code is damaged."); }
    const data = u.searchParams.get("data");
    if (!data) throw new Error("This export code is damaged.");
    const bin = atob(data.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, ""));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const dec = new TextDecoder();
    const out = [];
    let skipped = 0;
    let fields;
    try { fields = readMessage(bytes); } catch (e) { throw new Error("This export code is damaged."); }
    for (const [f, v] of fields) {
      if (f !== 1 || !(v instanceof Uint8Array)) continue;
      const a = { algorithm: "SHA1", digits: 6, type: "totp", counter: 0 };
      for (const [g, w] of readMessage(v)) {
        if (g === 1) a.secret = base32Encode(w);
        else if (g === 2) a.name = dec.decode(w);
        else if (g === 3) a.issuer = dec.decode(w);
        else if (g === 4) a.algorithm = { 1: "SHA1", 2: "SHA256", 3: "SHA512" }[w] || "UNSUPPORTED";
        else if (g === 5) a.digits = w === 2 ? 8 : 6;
        else if (g === 6) a.type = w === 1 ? "hotp" : "totp";
        else if (g === 7) a.counter = w;
      }
      if (a.issuer && a.name && a.name.startsWith(a.issuer + ":")) a.name = a.name.slice(a.issuer.length + 1).trim();
      try { out.push(normalise(a)); } catch (e) { skipped++; }
    }
    if (!out.length && !skipped) throw new Error("This export code has no accounts in it.");
    return { accounts: out, skipped };
  }

  // Works out what some pasted or scanned text is, and returns the accounts in it.
  function parseAny(text) {
    const s = String(text || "").trim();
    if (/^otpauth-migration:\/\//i.test(s)) return parseMigration(s);
    if (/^otpauth:\/\//i.test(s)) return { accounts: [parseLink(s)], skipped: 0 };
    throw new Error("That isn't a sign-in setup code. Look for a QR code or link on the website's two-factor setup page.");
  }

  // ---- Encrypted backups ----
  //   bytes 0-7    "AUTHBAK1"
  //   bytes 8-11   PBKDF2-SHA256 rounds, big-endian
  //   bytes 12-27  salt (random, 16 bytes)
  //   bytes 28-39  nonce (random, 12 bytes)
  //   bytes 40-    AES-256-GCM ciphertext of a JSON list of accounts, with bytes 0-39 as additional data
  const MAGIC = new TextEncoder().encode("AUTHBAK1");
  const ROUNDS = 600000;

  async function backupKey(password, salt, rounds) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }

  async function makeBackup(accounts, password) {
    const header = new Uint8Array(40);
    header.set(MAGIC, 0);
    new DataView(header.buffer).setUint32(8, ROUNDS);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    header.set(salt, 12);
    header.set(iv, 28);
    const plain = new TextEncoder().encode(JSON.stringify({ version: 1, accounts }));
    const key = await backupKey(password, salt, ROUNDS);
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: header }, key, plain));
    const out = new Uint8Array(40 + sealed.length);
    out.set(header, 0);
    out.set(sealed, 40);
    return out;
  }

  function isBackup(bytes) {
    if (bytes.length < 56) return false;
    for (let i = 0; i < 8; i++) if (bytes[i] !== MAGIC[i]) return false;
    return true;
  }

  async function readBackup(bytes, password) {
    if (!isBackup(bytes)) throw new Error("This isn't an Authenticator backup file.");
    const header = bytes.slice(0, 40);
    const rounds = new DataView(header.buffer).getUint32(8);
    if (rounds < 100000 || rounds > 10000000) throw new Error("This backup file looks damaged.");
    const key = await backupKey(password, header.slice(12, 28), rounds);
    let plain;
    try {
      plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: header.slice(28, 40), additionalData: header }, key, bytes.slice(40));
    } catch (e) {
      throw new Error("Wrong password, or the backup file has been changed.");
    }
    const data = JSON.parse(new TextDecoder().decode(plain));
    const accounts = [];
    let skipped = 0;
    for (const a of data.accounts || []) {
      try { accounts.push(normalise(a)); } catch (e) { skipped++; }
    }
    return { accounts, skipped };
  }

  return { base32Decode, base32Encode, hotp, codeFor, totpCounter, normalise, parseLink, makeLink, parseMigration, parseAny, makeBackup, readBackup, isBackup };
})();
