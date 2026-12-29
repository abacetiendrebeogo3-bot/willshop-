// WillShop — lien court de relance : https://wshop-r.vercel.app/ID → conversation WhatsApp avec le message prêt.
// Adresse à part (wshop-r.vercel.app) : l'app WillShop installée ne capture pas ce lien.
// Le Sheet (action publique « lien ») donne le numéro et le message. Rien d'autre n'est lu ni écrit.
const BRIDGE = "https://script.google.com/macros/s/AKfycbxudwbiZxBeTqbPU5XxCkAx1KsCuzcA8Y3qEbTEERqQ8IB6XX4hDwH7Cs3o8l9Sv8G0/exec";

module.exports = async function handler(req, res) {
  const id = String((req.query && req.query.i) || "").replace(/[^a-z0-9]/g, "").slice(0, 8);
  const page = (t) => { res.statusCode = 200; res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end('<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><p style="font:18px sans-serif;text-align:center;padding:40px">' + t + "</p>"); };
  if (id.length !== 6) return page("Lien invalide.");
  let url;
  try {
    const r = await fetch(BRIDGE, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action: "lien", p: { i: id } }), redirect: "follow" });
    const j = await r.json();
    url = j && j.ok && j.data && j.data.url;
  } catch (e) { return page("Pas de connexion. Réessaie."); }
  if (!url) return page("Lien expiré.");
  // Android : on ouvre WhatsApp Business directement (intent), sinon la page api.whatsapp.com.
  const u = new URL(url), ua = String(req.headers["user-agent"] || "");
  let dest = url;
  if (/Android/i.test(ua)) dest = "intent://send?phone=" + u.searchParams.get("phone") + "&text=" + encodeURIComponent(u.searchParams.get("text") || "") + "#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=" + encodeURIComponent(url) + ";end";
  res.statusCode = 302; res.setHeader("Location", dest); res.setHeader("Cache-Control", "no-store"); res.end();
};
