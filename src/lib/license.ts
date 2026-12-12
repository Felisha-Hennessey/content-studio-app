// License codes for the for-sale version.
//
// The seller's own studio (SELLER_STUDIO set) holds a private signing key,
// made on first use and kept only in its database. Its "License codes" card
// signs a code for each buyer. A buyer's studio checks the code against the
// seller's PUBLIC key (src/lib/product.ts) without contacting anyone, then
// remembers it. Codes can't be forged without the private key, but the app's
// code is public, so a determined programmer could remove the check.
import { getSetting, setSetting } from "./db";
import { b64url } from "./sealCore";
import { PRODUCT } from "./product";

const ALG = { name: "Ed25519" } as const;
const enc = new TextEncoder();
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

export const isSellerStudio = () => !!process.env.SELLER_STUDIO?.trim();
export const licenseRequired = () => !!PRODUCT.sellerPublicKey && !isSellerStudio();

type Claims = { n: string; d: string; i: string };

/** Code format: CS1-<payload>.<signature> (both base64url). */
export async function checkCode(raw: string, publicKey = PRODUCT.sellerPublicKey): Promise<Claims | null> {
  const code = raw.replace(/\s+/g, "");
  const m = code.match(/^CS1-([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m || !publicKey) return null;
  try {
    const sig = unb64(m[2]);
    if (sig.length !== 64 || b64url(sig) !== m[2]) return null; // one exact spelling per code
    const key = await crypto.subtle.importKey("raw", unb64(publicKey), ALG, false, ["verify"]);
    if (!(await crypto.subtle.verify(ALG, key, sig, enc.encode(m[1])))) return null;
    const c = JSON.parse(new TextDecoder().decode(unb64(m[1])));
    return typeof c?.i === "string" ? c : null;
  } catch {
    return null;
  }
}

let cache: boolean | null = null;

export async function licensed(): Promise<boolean> {
  if (!licenseRequired()) return true;
  if (cache) return true;
  const saved = await getSetting("license");
  cache = !!saved && !!(await checkCode(saved));
  return cache;
}

export async function licenseInfo() {
  return { required: licenseRequired(), ok: await licensed(), support: PRODUCT.supportContact };
}

export async function activate(raw: string): Promise<{ ok: boolean; error?: string }> {
  if (!raw.trim()) return { ok: false, error: "Paste your license code." };
  if (!(await checkCode(raw))) return { ok: false, error: "That code didn't work. Copy the whole code from your purchase email (it starts with CS1-) and try again." };
  await setSetting("license", raw.replace(/\s+/g, ""));
  cache = true;
  return { ok: true };
}

// ---------- Seller side (only in the seller's own studio) ----------

async function sellerKeys(): Promise<{ priv: string; pub: string }> {
  const saved = await getSetting("seller_keys");
  if (saved) return JSON.parse(saved);
  const pair = (await crypto.subtle.generateKey(ALG, true, ["sign", "verify"])) as CryptoKeyPair;
  const priv = b64url(new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer));
  const pub = b64url(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  // Only the first one ever made counts, even if two requests race.
  await setSettingOnce("seller_keys", JSON.stringify({ priv, pub }));
  return JSON.parse((await getSetting("seller_keys"))!);
}

async function setSettingOnce(name: string, value: string) {
  if ((await getSetting(name)) === null) await setSetting(name, value);
}

export type Issued = { id: string; name: string; date: string };

export async function sellerInfo() {
  const { pub } = await sellerKeys();
  let issued: Issued[] = [];
  try { issued = JSON.parse((await getSetting("issued_codes")) || "[]"); } catch {}
  return { publicKey: pub, published: PRODUCT.sellerPublicKey === pub, issued };
}

export async function makeCode(buyer: string): Promise<{ code: string; entry: Issued }> {
  const name = buyer.trim().slice(0, 80);
  if (!name) throw new Error("Type the buyer's name or email");
  const { priv, pub } = await sellerKeys();
  const entry: Issued = { id: b64url(crypto.getRandomValues(new Uint8Array(6))), name, date: new Date().toISOString().slice(0, 10) };
  const payload = b64url(enc.encode(JSON.stringify({ n: name, d: entry.date, i: entry.id } satisfies Claims)));
  const key = await crypto.subtle.importKey("pkcs8", unb64(priv), ALG, false, ["sign"]);
  const code = `CS1-${payload}.${b64url(new Uint8Array(await crypto.subtle.sign(ALG, key, enc.encode(payload))))}`;
  if (!(await checkCode(code, pub))) throw new Error("Code check failed");
  let issued: Issued[] = [];
  try { issued = JSON.parse((await getSetting("issued_codes")) || "[]"); } catch {}
  issued.unshift(entry);
  await setSetting("issued_codes", JSON.stringify(issued.slice(0, 2000)));
  return { code, entry };
}
