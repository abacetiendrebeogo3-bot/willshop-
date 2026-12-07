// WillShop — assistant IA. La clé Anthropic reste sur Vercel (variable ANTHROPIC_API_KEY), jamais dans le téléphone.
// Avant chaque question, on vérifie le nom et le PIN auprès du Google Sheet : seuls la direction et les commerciaux y ont accès.
const BRIDGE = "https://script.google.com/macros/s/AKfycbxudwbiZxBeTqbPU5XxCkAx1KsCuzcA8Y3qEbTEERqQ8IB6XX4hDwH7Cs3o8l9Sv8G0/exec";
// Haiku 5.5 : le moins cher (≈ 0,10 $ par million de mots-jetons lus), pour tenir longtemps avec peu de crédit.
const MODEL = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";
const MODEL_QUICK = process.env.ANTHROPIC_MODEL_QUICK || "claude-haiku-5-5";

const STATUTS = ["Prospect", "Nouvelle", "Confirmée", "En livraison", "Reprogrammée", "Injoignable", "Échec", "Livrée", "Annulée"];
const TAGS = ["VIP", "Fidèle", "Nouveau client", "Pressé", "Hésitant", "Ne pas relancer"];
const ligne = { type: "integer", description: "Numéro de ligne de la commande (colonne Ligne, sans le L)" };
const TOOLS = [
  { name: "stock_ajuster", description: "Changer le stock d'un produit. inventaire = mettre le stock à ce nombre exact (ex. « mets le stock à 40 »). entree = ajouter des unités reçues. perte = retirer des unités cassées ou perdues.",
    input_schema: { type: "object", properties: { produit: { type: "string", description: "Nom du produit tel qu'écrit dans le stock" }, type: { type: "string", enum: ["inventaire", "entree", "perte"] }, quantite: { type: "integer", minimum: 0 }, note: { type: "string" } }, required: ["produit", "type", "quantite"] } },
  { name: "commande_statut", description: "Changer le statut d'une commande.",
    input_schema: { type: "object", properties: { ligne, statut: { type: "string", enum: STATUTS } }, required: ["ligne", "statut"] } },
  { name: "commande_tag", description: "Ajouter ou retirer un tag sur une commande / un client.",
    input_schema: { type: "object", properties: { ligne, tag: { type: "string", enum: TAGS }, retirer: { type: "boolean" } }, required: ["ligne", "tag"] } },
  { name: "commande_note", description: "Ajouter une note à une commande (la note existante est gardée).",
    input_schema: { type: "object", properties: { ligne, note: { type: "string" } }, required: ["ligne", "note"] } },
  { name: "commande_creer", description: "Créer une commande vue dans une discussion WhatsApp (le client a clairement dit qu'il veut acheter ou être livré). Mets \"?\" pour un produit non dit et 0 pour un prix inconnu : n'invente rien.",
    input_schema: { type: "object", properties: { nom: { type: "string" }, tel: { type: "string", description: "Numéro du client, chiffres seulement" }, produit: { type: "string", description: "Nom du produit tel qu'écrit dans le stock, ou ?" }, qte: { type: "integer", minimum: 1 }, prix: { type: "integer", description: "Prix total en F, 0 si inconnu" }, lieu: { type: "string", description: "Quartier ou ville de livraison" }, jour: { type: "string", description: "Jour de livraison dit par le client (Aujourd'hui, Demain, lundi…)" }, preuve: { type: "string", description: "La phrase du client qui montre la commande" } }, required: ["nom", "tel", "produit", "qte", "prix", "preuve"] } },
  { name: "caisse_maj", description: "Enregistrer l'argent que Wilfried a sur lui maintenant (ex. « j'ai 15 000 F »). L'app calcule ensuite le partage en enveloppes.",
    input_schema: { type: "object", properties: { montant: { type: "integer", minimum: 0 } }, required: ["montant"] } },
  { name: "relance_faite", description: "Marquer comme faite la tâche du jour d'une commande (relance, rappel, message de livraison…).",
    input_schema: { type: "object", properties: { ligne }, required: ["ligne"] } }
];

async function whoIs(cred) {
  const r = await fetch(BRIDGE, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action: "login", cred }), redirect: "follow" });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || "PIN incorrect");
  return j.data;
}

module.exports = async function handler(req, res) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (req.method === "GET") return res.status(200).json({ ready: !!key });
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });
  if (!key) return res.status(503).json({ error: "Assistant pas encore activé : ajoute ANTHROPIC_API_KEY dans Vercel." });

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  let me;
  try { me = await whoIs(body.cred); } catch (e) { return res.status(401).json({ error: "Connexion refusée : " + e.message }); }
  if (me.role === "driver") return res.status(403).json({ error: "L'assistant est réservé à la direction et aux commerciaux." });

  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-14)
    .map(m => ({ role: m.role, content: m.content.slice(0, 60000) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") return res.status(400).json({ error: "Question manquante" });

  // Actions possibles : l'IA les PROPOSE seulement. L'app affiche « Confirmer » et c'est l'utilisateur qui valide.
  const tools = body.tools ? TOOLS.filter(t => me.role === "ceo" || (t.name !== "stock_ajuster" && t.name !== "caisse_maj")) : null;
  const toolRules = tools ? `\nTu peux proposer des changements avec tes outils (${tools.map(t => t.name).join(", ")}). Quand on te demande de modifier quelque chose, appelle l'outil au lieu d'expliquer comment faire. Une commande se désigne par son numéro de ligne (colonne Ligne, ex. L245). Si plusieurs commandes correspondent, demande laquelle avant d'agir. Ne dis jamais que c'est fait : l'app demande d'abord une confirmation. Ajoute une phrase courte qui résume ce que tu proposes.` : "";

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: body.quick ? MODEL_QUICK : MODEL,
        max_tokens: body.quick ? 800 : 2000,
        output_config: { effort: "low" },
        system: `Tu es l'assistant de WillShop, boutique en ligne à Ouagadougou. Tu parles à ${me.nom} (${me.role === "ceo" ? "la direction" : "commerciale"}). Réponds en français simple, montants en francs CFA (F). Réponses très courtes : 3 phrases ou 5 tirets au maximum, directement la réponse, sans introduction ni conclusion. Si une information n'est pas dans les données fournies, dis-le.` + toolRules,
        ...(tools ? { tools } : {}),
        messages
      })
    });
    const j = await r.json();
    if (!r.ok) {
      const msg = j && j.error && j.error.message || "Erreur de l'IA";
      return res.status(r.status === 429 ? 429 : 502).json({ error: /credit|balance/i.test(msg) ? "Crédit Anthropic épuisé : recharge ton compte." : msg });
    }
    if (j.stop_reason === "refusal") return res.status(200).json({ text: "Je ne peux pas répondre à cette demande." });
    const text = (j.content || []).filter(c => c.type === "text").map(c => c.text).join("\n").trim();
    const actions = tools ? (j.content || []).filter(c => c.type === "tool_use" && tools.some(t => t.name === c.name)).slice(0, 5).map(c => ({ name: c.name, input: c.input || {} })) : [];
    if (!text && !actions.length) return res.status(502).json({ error: "Réponse vide de l'IA. Réessaie." });
    return res.status(200).json({ text, actions });
  } catch (e) {
    return res.status(502).json({ error: "L'IA ne répond pas pour le moment." });
  }
}
