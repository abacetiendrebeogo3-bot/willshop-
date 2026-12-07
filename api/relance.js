// WillShop — Superviseur : rédige LE message de relance d'un prospect à partir de sa conversation WhatsApp.
// Utilise Claude Haiku 5.5 (ANTHROPIC_API_KEY, pas cher) ; OpenAI (OPENAI_API_KEY) seulement si la clé Anthropic manque. Les clés restent sur Vercel.
// L'IA écrit seulement : c'est la commerciale qui envoie depuis son WhatsApp.
const BRIDGE = "https://script.google.com/macros/s/AKfycbxudwbiZxBeTqbPU5XxCkAx1KsCuzcA8Y3qEbTEERqQ8IB6XX4hDwH7Cs3o8l9Sv8G0/exec";
const MODEL = process.env.OPENAI_SUPERVISOR_MODEL || "gpt-4o-mini";
const CLAUDE = process.env.ANTHROPIC_MODEL_RELANCE || "claude-haiku-5-5";
function parseOut(t) { t = String(t || ""); const m = t.match(/\{[\s\S]*\}/); try { return JSON.parse(m ? m[0] : t); } catch (e) { return { message: t.trim() }; } }

async function whoIs(cred) {
  const r = await fetch(BRIDGE, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action: "login", cred }), redirect: "follow" });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || "PIN incorrect");
  return j.data;
}

module.exports = async function handler(req, res) {
  const akey = process.env.ANTHROPIC_API_KEY, key = process.env.OPENAI_API_KEY;
  if (req.method === "GET") return res.status(200).json({ ready: !!(akey || key) });
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });
  if (!akey && !key) return res.status(503).json({ error: "IA pas encore activée : ajoute ANTHROPIC_API_KEY dans Vercel (projet willshop-app)." });

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  let me;
  try { me = await whoIs(body.cred); } catch (e) { return res.status(401).json({ error: "Connexion refusée : " + e.message }); }
  if (me.role === "driver") return res.status(403).json({ error: "Réservé à la direction et aux commerciaux." });

  const msgs = (Array.isArray(body.messages) ? body.messages : []).slice(-25)
    .map(m => `[${String(m.at || "").slice(0, 16)}] ${m.out ? "COMMERCIALE" : "CLIENT"}: ${String(m.text || "").slice(0, 400)}`)
    .join("\n");
  const commandes = (Array.isArray(body.orders) ? body.orders : []).slice(0, 5)
    .map(o => `- ${o.produit || "?"} · ${o.statut || "?"} · ${o.prix || "?"} F`).join("\n");

  const system = `Tu es le superviseur commercial de WillShop, boutique en ligne à Ouagadougou (Burkina Faso) : produits bien-être et cosmétiques (Kit Minceur, Kit Maca, etc.), paiement à la livraison, livraison 1 000 F partout à Ouaga.
Tu aides la commerciale à relancer ses prospects sur WhatsApp. Réponds UNIQUEMENT en JSON : {"resume": "...", "message": "..."}
- "resume" : une phrase : où en est le prospect et ce qui bloque.
- "message" : le message exact à envoyer. Court (2-3 phrases), chaleureux, naturel, français simple de Ouaga, vouvoiement, 1 emoji maximum. Il pousse vers une action claire (commander, fixer l'heure de livraison, répondre à sa question). N'invente jamais de prix, de promo ou d'information absente de la conversation.`;
  const user = `Situation détectée : ${String(body.situation || "").slice(0, 200)}
Client : ${String(body.nom || "inconnu").slice(0, 60)}
${commandes ? "Commandes dans le fichier :\n" + commandes + "\n" : "Aucune commande dans le fichier.\n"}
Conversation WhatsApp (heure GMT = heure de Ouaga) :
${msgs || "(vide)"}`;

  try {
    if (akey) {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": akey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: CLAUDE, max_tokens: 1000, output_config: { effort: "low" }, system, messages: [{ role: "user", content: user }] })
      });
      const j = await r.json();
      if (!r.ok) { const msg = (j.error && j.error.message) || String(r.status); return res.status(502).json({ error: /credit|balance/i.test(msg) ? "Crédit Anthropic épuisé : recharge ton compte." : "IA : " + msg }); }
      const out = parseOut((j.content || []).filter(c => c.type === "text").map(c => c.text).join("\n"));
      if (!out.message) return res.status(502).json({ error: "Réponse vide de l'IA. Réessaie." });
      return res.status(200).json({ resume: out.resume || "", message: out.message });
    }
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: MODEL, temperature: 0.5, max_tokens: 300, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] })
    });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: "OpenAI : " + ((j.error && j.error.message) || r.status) });
    let out = {}; try { out = JSON.parse(j.choices[0].message.content); } catch (e) { out = { message: j.choices?.[0]?.message?.content || "" }; }
    return res.status(200).json({ resume: out.resume || "", message: out.message || "" });
  } catch (e) {
    return res.status(500).json({ error: e.message || "Erreur IA" });
  }
};
