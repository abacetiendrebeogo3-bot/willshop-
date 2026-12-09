// WillShop — réponses de l'agent dans « Message à moi-même » (09/12).
// Appelé par le Google Sheet (Code.gs, agentReply_) avec la clé secrète du webhook.
// SÉCURITÉ : le texte part UNIQUEMENT vers le numéro branché lui-même (son propre chat).
// Le numéro de destination n'est jamais lu dans la requête : impossible d'écrire à un client.
// Clés dans Vercel : EVOLUTION_API_URL, EVOLUTION_API_KEY (et WA_INSTANCE, facultatif).
const BRIDGE = "https://script.google.com/macros/s/AKfycbxudwbiZxBeTqbPU5XxCkAx1KsCuzcA8Y3qEbTEERqQ8IB6XX4hDwH7Cs3o8l9Sv8G0/exec";

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const text = String(body.text || "").trim().slice(0, 3500);
  if (!body.k || !text) return res.status(400).json({ error: "Requête incomplète" });
  try {
    const v = await fetch(BRIDGE, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action: "agentOk", p: { k: String(body.k) } }), redirect: "follow" }).then(r => r.json());
    if (!v.ok || !v.data || !v.data.ok) return res.status(403).json({ error: "Clé refusée" });
    let url = String(process.env.EVOLUTION_API_URL || "").trim().replace(/\/+$/, "");
    if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
    const key = String(process.env.EVOLUTION_API_KEY || process.env.AUTHENTICATION_API_KEY || "").trim();
    const instance = String(process.env.WA_INSTANCE || "willshop_commerciale").trim();
    if (!url || !key) return res.status(503).json({ error: "Evolution non configuré" });
    const h = { "Content-Type": "application/json", apikey: key };
    const f = await fetch(`${url}/instance/fetchInstances?instanceName=${instance}`, { headers: h }).then(r => r.json());
    const inst = Array.isArray(f) ? f[0] : f;
    const owner = String((inst && (inst.ownerJid || inst.owner || (inst.instance && inst.instance.owner))) || "").split("@")[0].split(":")[0].replace(/\D/g, "");
    if (owner.length < 8) return res.status(409).json({ error: "Numéro branché inconnu" });
    const s = await fetch(`${url}/message/sendText/${instance}`, { method: "POST", headers: h, body: JSON.stringify({ number: owner, text }) });
    return res.status(s.ok ? 200 : 502).json({ ok: s.ok });
  } catch (e) {
    return res.status(500).json({ error: e.message || "Erreur" });
  }
};
