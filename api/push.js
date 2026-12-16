// WillShop — notifications SONORES de l'app sur le téléphone (16/12), pour moins dépendre de WhatsApp.
// Web Push standard (VAPID + chiffrement aes128gcm), écrit avec le module crypto de Node : aucune dépendance.
// GET  /api/push            → { pub } : clé publique pour que l'app s'abonne
// GET  /api/push?cles=1     → génère une paire de clés à coller dans Vercel (seulement tant qu'elles ne sont pas posées)
// POST /api/push { k, subs, n:{title, body, tag, url} } → envoie la notification. Appelé UNIQUEMENT par le Sheet
//      (Code.gs, pushBoss_) avec la clé secrète du webhook, vérifiée auprès du Sheet comme dans api/agent.js.
// Clés dans Vercel : VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (jamais dans le code).
const crypto = require("crypto");
const BRIDGE = "https://script.google.com/macros/s/AKfycbxudwbiZxBeTqbPU5XxCkAx1KsCuzcA8Y3qEbTEERqQ8IB6XX4hDwH7Cs3o8l9Sv8G0/exec";
const OKKEY = { k: "", at: 0 };
const b64u = b => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");

function genKeys() {
  const e = crypto.createECDH("prime256v1"); e.generateKeys();
  return { VAPID_PUBLIC_KEY: b64u(e.getPublicKey()), VAPID_PRIVATE_KEY: b64u(e.getPrivateKey()) };
}
function vapidJwt(aud, pub, priv) {
  const P = unb64u(pub);
  const key = crypto.createPrivateKey({ key: { kty: "EC", crv: "P-256", x: b64u(P.subarray(1, 33)), y: b64u(P.subarray(33, 65)), d: priv }, format: "jwk" });
  const data = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" })) + "." + b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://willshop-app.vercel.app" }));
  return data + "." + b64u(crypto.sign("sha256", Buffer.from(data), { key, dsaEncoding: "ieee-p1363" }));
}
// RFC 8291 : chiffre le message pour ce téléphone (seul lui peut le lire)
function encrypt(sub, payload) {
  const ua = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const e = crypto.createECDH("prime256v1"); e.generateKeys();
  const as = e.getPublicKey(), shared = e.computeSecret(ua), salt = crypto.randomBytes(16);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, auth, Buffer.concat([Buffer.from("WebPush: info\0"), ua, as]), 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const c = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, ct]);
}
async function sendOne(sub, payload, pub, priv) {
  const u = new URL(sub.endpoint);
  const r = await fetch(sub.endpoint, { method: "POST", body: encrypt(sub, payload), headers: {
    "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "43200", Urgency: "high",
    Authorization: "vapid t=" + vapidJwt(u.origin, pub, priv) + ", k=" + pub } });
  return r.status;
}

module.exports = async function handler(req, res) {
  const pub = String(process.env.VAPID_PUBLIC_KEY || "").trim(), priv = String(process.env.VAPID_PRIVATE_KEY || "").trim();
  if (req.method === "GET") {
    res.setHeader("Cache-Control", "no-store");
    if (req.query && req.query.cles) return res.status(200).json(pub && priv ? { ok: false, error: "Les clés sont déjà posées dans Vercel." } : { ok: true, aColler: genKeys() });
    return res.status(200).json({ ok: !!pub, pub });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  if (!pub || !priv) return res.status(503).json({ ok: false, error: "🔑 Ajoute VAPID_PUBLIC_KEY et VAPID_PRIVATE_KEY dans Vercel." });
  const subs = Array.isArray(body.subs) ? body.subs.slice(0, 10) : [];
  if (!body.k || !subs.length || !body.n) return res.status(400).json({ error: "Requête incomplète" });
  try {
    if (!(OKKEY.k === String(body.k) && Date.now() - OKKEY.at < 30 * 60000)) {
      const v = await fetch(BRIDGE, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action: "agentOk", p: { k: String(body.k) } }), redirect: "follow" }).then(r => r.json());
      if (!v.ok || !v.data || !v.data.ok) return res.status(403).json({ error: "Clé refusée" });
      OKKEY.k = String(body.k); OKKEY.at = Date.now();
    }
    const n = body.n, payload = JSON.stringify({ title: String(n.title || "WillShop").slice(0, 80), body: String(n.body || "").slice(0, 400),
      tag: String(n.tag || "ws").slice(0, 40), url: /^(\/|https:\/\/)/.test(String(n.url || "")) ? String(n.url).slice(0, 200) : "/", fait: !!n.fait });
    const out = await Promise.all(subs.map(s => s && s.endpoint && /^https:\/\//.test(s.endpoint) && s.keys ? sendOne(s, payload, pub, priv).catch(() => 0) : Promise.resolve(410)));
    const gone = subs.filter((s, i) => out[i] === 404 || out[i] === 410).map(s => s && s.endpoint);
    return res.status(200).json({ ok: out.some(x => x >= 200 && x < 300), statuts: out, gone });
  } catch (e) { return res.status(500).json({ ok: false, error: String(e && e.message || e) }); }
};
