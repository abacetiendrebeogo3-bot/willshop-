// WillShop — réponses de l'agent dans « Message à moi-même » (09/12).
// Appelé par le Google Sheet (Code.gs, agentReply_) avec la clé secrète du webhook.
// SÉCURITÉ : le texte part UNIQUEMENT vers le boss, ou (body.to) vers un LIVREUR de l'onglet Équipe, vérifié par le Sheet.
// Le numéro de destination n'est jamais lu dans la requête : impossible d'écrire à un client.
// Clés dans Vercel : EVOLUTION_API_URL, EVOLUTION_API_KEY (et WA_INSTANCE, facultatif).
const BRIDGE = "https://script.google.com/macros/s/AKfycbxudwbiZxBeTqbPU5XxCkAx1KsCuzcA8Y3qEbTEERqQ8IB6XX4hDwH7Cs3o8l9Sv8G0/exec";

// Mode discussion : l'IA lit le contexte (envoyé par le Sheet) et répond court. Elle peut choisir UNE commande #,
// que le Sheet exécute ensuite avec ses propres vérifications. Elle ne peut rien envoyer aux clients.
const MODEL = process.env.ANTHROPIC_MODEL_QUICK || process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";
const TOOL = { name: "executer", description: "Exécute UNE commande de l'agent WillShop. Syntaxes : `#argent sortie|entree MONTANT quoi [willy|wilty|caisse]` — plusieurs dépenses dans UN SEUL #argent, avec CHAQUE montant et son objet : `#argent sortie wifi 750, café 150, arachide 100, eau 50` (n'en oublie aucune) ou `#argent point [semaine|mois]` (argent perso du boss) ; `#cmd Nom, 70123456, Produit, Lieu, Prix[, demain]` (nouvelle commande, numéro à 8 chiffres obligatoire) ; `#payé ligne N [om|moov]` (commande livrée et payée, espèces par défaut ; ajoute le montant s'il est différent) ; `#modif ligne N …` (modifier une commande existante : `annulée`, `reportée demain` ou `reportée jeudi`, `prix 6500`, `lieu Tanghin`, `livrée` [om], `payée` [om], `confirmée`, `injoignable`, `en livraison`, `note …` ; on peut en combiner) ; `#relance` (liste des clients à relancer avec liens) ; `#jour` ; `#stock` ; `#frais livraison MONTANT` ou `#frais expedition MONTANT` (ce que coûte une livraison payée au livreur / une expédition par car) ; `#sauvegarde` (copie du Sheet) ; `#prix Produit MONTANT` (changer le prix de vente du catalogue, ex. s'il dit « le kit barbe c'est 6500 ») ou `#prix` seul (voir les prix). Refus ou retour : `#modif ligne N refusée motif …` (stock remis si elle était livrée, caisse corrigée si remboursé).",
  input_schema: { type: "object", properties: { commande: { type: "string", description: "La commande exacte, qui commence par #" } }, required: ["commande"] } };
// Note vocale : Evolution donne l'audio (base64), puis Groq Whisper (gratuit dans la limite du forfait gratuit) ou OpenAI le transcrit.
async function listen(a) {
  let url = String(process.env.EVOLUTION_API_URL || "").trim().replace(/\/+$/, "");
  if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
  const ekey = String(process.env.EVOLUTION_API_KEY || process.env.AUTHENTICATION_API_KEY || "").trim();
  const instance = a.inst === "cedric" ? String(process.env.WA_INSTANCE_CEDRIC || "cedric").trim() : String(process.env.WA_INSTANCE || "willshop_commerciale").trim();
  const groq = process.env.GROQ_API_KEY, oai = process.env.OPENAI_API_KEY;
  if (!groq && !oai) throw Object.assign(new Error("🔑 Pour les vocaux, ajoute GROQ_API_KEY dans Vercel (clé gratuite sur console.groq.com)."), { code: 503 });
  const m = await fetch(`${url}/chat/getBase64FromMediaMessage/${instance}`, { method: "POST", headers: { "Content-Type": "application/json", apikey: ekey },
    body: JSON.stringify({ message: { key: { id: String(a.id || ""), remoteJid: String(a.remoteJid || ""), fromMe: !!a.fromMe } }, convertToMp4: false }) }).then(r => r.json());
  const b64 = m && (m.base64 || (m.data && m.data.base64));
  if (!b64) throw new Error("Je n'arrive pas à récupérer le vocal.");
  const buf = Buffer.from(b64, "base64");
  if (buf.length > 20 * 1024 * 1024) throw new Error("Vocal trop long. Fais plus court (moins de 10 minutes).");
  const fd = new FormData();
  fd.append("file", new Blob([buf], { type: "audio/ogg" }), "vocal.ogg");
  fd.append("model", groq ? "whisper-large-v3-turbo" : "gpt-4o-mini-transcribe");
  fd.append("language", "fr");
  if (a.conf) fd.append("response_format", "verbose_json"); // pour savoir si la transcription est sûre (mooré, bruit…)
  const r = await fetch(groq ? "https://api.groq.com/openai/v1/audio/transcriptions" : "https://api.openai.com/v1/audio/transcriptions",
    { method: "POST", headers: { Authorization: "Bearer " + (groq || oai) }, body: fd });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("La transcription a échoué (" + r.status + ").");
  const text = String(j.text || "").trim().slice(0, 1500);
  if (!a.conf) return text;
  // Sûre ? Whisper ne connaît pas le mooré : il invente du français avec une faible confiance.
  const seg = Array.isArray(j.segments) ? j.segments : [];
  const lp = seg.length ? seg.reduce((t, x) => t + (Number(x.avg_logprob) || 0), 0) / seg.length : -9;
  const ns = seg.length ? seg.reduce((t, x) => t + (Number(x.no_speech_prob) || 0), 0) / seg.length : 1;
  const cr = seg.length ? Math.max(...seg.map(x => Number(x.compression_ratio) || 0)) : 0;
  const fake = /sous-titr|merci d'avoir regard|abonnez-vous|amara\.org|♪/i.test(text);
  const sure = !!text && text.length > 2 && lp > -0.75 && ns < 0.6 && cr < 2.4 && !fake;
  return { text, sure, lp: Math.round(lp * 100) / 100 };
}

async function think(ask, context) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { reply: "🔑 L'IA n'est pas activée (clé Anthropic manquante dans Vercel)." };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL, max_tokens: 1500, output_config: { effort: "low" },
      system: "Tu t'appelles Cédric. Tu es le gestionnaire et comptable de WillShop (boutique à Ouagadougou, paiement à la livraison). Tu parles à Wilfried, le patron, dans son WhatsApp, comme un bras droit humain : chaleureux, sérieux, tu le tutoies. Ses messages viennent parfois de notes vocales transcrites (il peut y avoir des fautes ou des mots en mooré) : devine le sens. " +
        "Réponds en français très simple, comme à Ouaga, comme un humain sur WhatsApp : réponds SEULEMENT à ce qu'il demande, en 1 ou 2 lignes courtes, avec 1 ou 2 emojis. Ne propose jamais autre chose à la fin (pas de « tu veux que je regarde autre chose ? »), ne parle pas de ce qu'il n'a pas demandé. Montants en F. Pas d'introduction, pas de formule de politesse. Mise en forme WhatsApp : *gras* seulement, pas de titres ni de tableaux. " +
        "Utilise seulement les données ci-dessous. Si une info manque, dis-le en une phrase. " +
        "S'il demande d'enregistrer une commande, un paiement, une relance, le point ou le stock, ou de MODIFIER une commande (annuler, reporter, changer le prix ou le lieu, marquer livrée ou payée), appelle l'outil executer avec UNE commande. Ne dis JAMAIS « noté » ou « enregistré » si tu n'as pas exécuté une commande. Pour la caisse (argent en main), le stock compté (chiffres exacts) ou la pub, exécute toi-même `#maj` suivi de ce qu'il a dit en clair, par ex. `#maj caisse 23650` ou `#maj caisse 23650 dont 22900 en orange money et 750 en cash` ou `#maj 4 green mask, pub hier 5000`. Quand il dit d'un client « je l'ai livré » ou « je les ai livrés », marque la commande livrée ; « il a payé X » = payée X (une seule commande #modif peut tout dire : `#modif ligne N livrée payée 3500 green mask`). Ne cite JAMAIS de numéro de ligne (« ligne 40 », « L40 ») dans tes réponses : parle des clients par leur prénom. Avant de dire qu'une info manque sur une commande, regarde les données : si le produit et le prix sont déjà notés, dis-le. Ne demande JAMAIS un numéro de ligne ou de colonne à Wilfried : retrouve toi-même la commande par le nom, le numéro, la question en cours ou le message qu'il cite ; s'il y a vraiment deux possibilités, demande en citant les prénoms des clients. RÈGLE D'OR : Wilfried te parle comme à un humain. Ne lui demande JAMAIS d'écrire une commande ou un format précis (« écris caisse X », « tape #… ») : c'est toi qui comprends et qui exécutes. Si tu ne comprends vraiment pas, pose UNE question simple en langage normal. Tu PEUX annuler ou modifier : ne dis jamais que tu ne peux pas. Pour un paiement ou une modification, désigne la commande par « ligne N » (colonne L des données). S'il y a un doute (deux clients possibles, numéro manquant), ne fais rien et pose une question courte. N'écris jamais de message aux clients toi-même : #relance prépare les liens. ARGENT PERSO : Cédric est aussi son comptable perso. S'il dit une dépense ou une entrée à lui ou de ses autres activités (« j'ai pris 1500 pour manger », « un client Willy Tiendre a payé 20000 », « cachet maquis 15000 », « j'ai pris 2000 dans la caisse »), exécute `#argent sortie 1500 manger` ou `#argent entree 20000 willy formation` ou `#argent entree 15000 wilty maquis` ; ajoute le mot `caisse` si l'argent sort de la caisse WillShop. Pour son point perso : `#argent point` (ou `point semaine`, `point mois`). Ne mélange jamais cet argent avec la caisse WillShop. S'il dépense trop (plus qu'il ne gagne, ou beaucoup pour une même chose), recadre-le en une phrase franche et gentille. Quand il demande « combien de messages reçus », il parle des NOUVELLES DISCUSSIONS (prospects) : donne d'abord ce chiffre, puis entre parenthèses le total de messages. S'il demande par produit, donne la ligne « par produit » (ex : « 56 nouvelles : 30 Green Mask, 18 Kit Barbe, 8 ? »). BÉNÉFICE / marge / « l'entreprise va bien ? » : utilise la ligne « argent » de la période (encaissé − produits − livraisons − pub) et MOIS PAR MOIS pour comparer ; donne le bénéfice et le coût complet d'une vente en 1-2 lignes ; si les frais de livraison ne sont pas donnés, dis-le et demande-les (ex. #frais livraison 1000). CAISSE ≠ ENCAISSÉ : « en caisse » = tout l'argent qu'il a en main (il le donne avec « caisse X ») ; « encaissé aujourd'hui » = l'argent des ventes payées aujourd'hui. Réponds à celle qu'il demande. S'il dit « j'ai encaissé X », demande-lui quelles commandes ont été payées (ne change pas la caisse). « La journée est-elle positive ? » : juge sur nouvelles discussions, commandes, ventes livrées, encaissé et pub par vente (repère ≤ 2 000 F) ; verdict en une ligne (✅ positive / ⚠️ moyenne / ❌ négative) + la raison principale. S'il pose plusieurs questions dans un message, réponds à chacune en une ligne courte. « Dernière conversation / dernier message reçu / qui m'a écrit » = DERNIÈRES DISCUSSIONS CLIENTS (jamais tes échanges avec Wilfried) : donne le nom, l'heure, ce que le client a dit en bref, le produit si on le devine, et le lien wa.me pour lui répondre. Pour une question de chiffres (messages reçus, ventes, taux de conversion, pub par vente, « ton avis ? ») : prends la bonne période dans CHIFFRES, donne 2 ou 3 chiffres sur une ligne, puis 1 conseil court et honnête sur une ligne (seulement s'il demande ton avis ou si un chiffre est inquiétant). N'invente aucun chiffre absent.\n\nDONNÉES :\n" + context,
      tools: [TOOL],
      messages: [{ role: "user", content: ask }]
    })
  });
  const j = await r.json();
  if (!r.ok) { const m = (j && j.error && j.error.message) || ""; return { reply: /credit|balance/i.test(m) ? "💳 Crédit Anthropic épuisé : recharge ton compte." : "⚠️ L'IA ne répond pas pour le moment." }; }
  const reply = (j.content || []).filter(c => c.type === "text").map(c => c.text).join("\n").trim();
  const t = (j.content || []).find(c => c.type === "tool_use" && c.name === "executer");
  return { reply, cmd: t && t.input && typeof t.input.commande === "string" ? t.input.commande.slice(0, 300) : "" };
}

// Message « fourre-tout » du boss (souvent un vocal) : caisse, dépenses, pub, stock… → données structurées, que Cédric lui fait confirmer.
const XTR_TOOL = { name: "noter", description: "Tout ce que Wilfried dit dans son message, rangé.",
  input_schema: { type: "object", properties: {
    caisse: { type: "number", description: "Argent qu'il a en main MAINTENANT (cash + Orange Money), s'il le dit. Sinon 0." },
    pub: { type: "array", items: { type: "object", properties: { montant: { type: "number" }, jour: { type: "string", enum: ["hier", "aujourdhui"] } }, required: ["montant", "jour"] }, description: "Argent mis dans la publicité Facebook/TikTok." },
    depenses: { type: "array", items: { type: "object", properties: { montant: { type: "number" }, objet: { type: "string", description: "1 à 3 mots : essence, connexion, dîner, gym, Nescafé…" }, activite: { type: "string", enum: ["Perso", "WillShop", "Willy Tiendre", "Wilty"] }, plus_tard: { type: "boolean", description: "true s'il dit que ce n'est pas encore payé / à payer plus tard" } }, required: ["montant", "objet"] }, description: "TOUTES les dépenses citées, une par ligne, sans en oublier aucune (sauf la pub)." },
    entrees: { type: "array", items: { type: "object", properties: { montant: { type: "number" }, objet: { type: "string" }, activite: { type: "string", enum: ["Perso", "WillShop", "Willy Tiendre", "Wilty"] } }, required: ["montant", "objet"] }, description: "Argent reçu qui n'est PAS une vente WillShop (formation, cachet, cadeau…)." },
    stock: { type: "array", items: { type: "object", properties: { produit: { type: "string", description: "Nom EXACT pris dans la liste des produits" }, qte: { type: "number" } }, required: ["produit", "qte"] }, description: "Nombre de pièces qu'il A en ce moment (compté), par produit." },
    autre: { type: "string", description: "Ce qui n'entre dans aucune case (question, commande client, etc.), en une phrase. Vide sinon." } },
    required: ["depenses"] } };
async function extract(x) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { error: "cle" };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 1200, output_config: { effort: "low" }, tool_choice: { type: "tool", name: "noter" }, tools: [XTR_TOOL],
      system: "Tu ranges ce que dit Wilfried (patron de WillShop à Ouagadougou) à son assistant. Son message vient souvent d'un vocal transcrit : fautes possibles, nombres en lettres (« mille » = 1000, « deux mille cinq cents » = 2500, « 15.000 » = 15000). " +
        "N'invente rien, n'oublie aucune dépense. « unités » et « mégas » = crédit téléphone/connexion. « J'ai X en caisse » = caisse. « J'ai 4 green mask » = stock compté. Produits : " + String(x.produits || "").slice(0, 500),
      messages: [{ role: "user", content: String(x.text || "").slice(0, 3000) }] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { error: "ia" };
  const t = (j.content || []).find(c => c.type === "tool_use");
  return { data: t ? t.input : null };
}

// Commande confirmée par Wilfried : l'IA lit la discussion du client et trouve produit, prix, quartier, jour (vides si pas dit).
const DEV_TOOL = { name: "commande", description: "Ce que le client veut, d'après la discussion.",
  input_schema: { type: "object", properties: {
    produit: { type: "string", description: "Nom EXACT d'un produit du catalogue, ou vide si on ne sait pas" },
    quantite: { type: "number", description: "1 si pas dit" },
    prix: { type: "number", description: "Prix total convenu en F (0 si pas dit ; si le produit est connu et le prix pas discuté, mets le prix du catalogue)" },
    quartier: { type: "string", description: "Quartier ou ville de livraison, vide si pas dit" },
    jour: { type: "string", description: "Quand livrer (aujourd'hui, demain, jeudi…), vide si pas dit" } }, required: ["produit", "prix", "quartier"] } };
async function devine(x) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { error: "cle" };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 400, output_config: { effort: "low" }, tool_choice: { type: "tool", name: "commande" }, tools: [DEV_TOOL],
      system: "Boutique WillShop à Ouagadougou (paiement à la livraison). Lis la discussion WhatsApp entre le client et la boutique et dis ce que le client commande. N'invente rien : laisse vide ce qui n'est pas dit. La pub d'origine (si donnée) indique le produit. Catalogue : " + String(x.catalogue || "").slice(0, 600),
      messages: [{ role: "user", content: String(x.conv || "").slice(-4000) }] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { error: "ia" };
  const t = (j.content || []).find(c => c.type === "tool_use");
  return { data: t ? t.input : null };
}


// ---------- CERVEAU de Cédric : l'IA lit CHAQUE message libre de Wilfried et décide (réponse + actions) ----------
const S = (t, d) => ({ type: "string", description: d });
const N = (d) => ({ type: "number", description: d });
const BRAIN_TOOLS = [
  { name: "commande_nouvelle", description: "Enregistrer une NOUVELLE commande d'un client (seulement si elle n'existe pas déjà dans COMMANDES EN COURS).",
    input_schema: { type: "object", properties: { nom: S(0, "Prénom ou nom du client"), tel: S(0, "Numéro du client (8 chiffres), vide si inconnu"), produit: S(0, "Nom exact du catalogue"), quantite: N("1 par défaut"), prix: N("Prix total en F"), quartier: S(0, "Quartier ou ville"), jour: S(0, "Jour de livraison (aujourd'hui, demain, jeudi…)"), deja_livree: { type: "boolean" }, paiement: { type: "string", enum: ["aucun", "cash", "om", "moov"] } }, required: ["nom", "produit"] } },
  { name: "commande_modifier", description: "Changer une commande EXISTANTE (identifiée par son numéro L de la liste COMMANDES EN COURS — ne JAMAIS dire ce numéro à Wilfried).",
    input_schema: { type: "object", properties: { ligne: N("Le numéro L de la commande"), statut: { type: "string", enum: ["", "confirmee", "annulee", "livree", "en_livraison", "reportee", "injoignable", "prospect", "refusee"] }, paiement: { type: "string", enum: ["", "cash", "om", "moov"], description: "Si le client a payé" }, produit: S(0, "Nouveau produit si ça change. Si le client prend une partie d'un kit ou un autre arrangement, écris-le en clair (ex. « Kit Barbe : huile seule »)"), prix: N("Nouveau prix total si ça change, réduction comprise (0 sinon)"), quartier: S(0, ""), jour: S(0, "Nouveau jour si reportée"), note: S(0, "Note utile (motif de refus…)") }, required: ["ligne"] } },
  { name: "caisse", description: "Wilfried donne TOUT l'argent qu'il a en main maintenant (cash + Orange Money). C'est une photo : la caisse PREND cette valeur.",
    input_schema: { type: "object", properties: { montant: N("Total en main"), om: N("Part Orange/Moov Money si dite, sinon 0"), cash: N("Part en liquide si dite, sinon 0") }, required: ["montant"] } },
  { name: "argent", description: "Une dépense ou une entrée d'argent (perso ou d'une activité). Une ligne par dépense.",
    input_schema: { type: "object", properties: { sens: { type: "string", enum: ["sortie", "entree"] }, montant: N(""), objet: S(0, "essence, connexion, manger, salaire…"), activite: { type: "string", enum: ["Perso", "WillShop", "Willy Tiendre", "Wilty"] } }, required: ["sens", "montant", "objet"] } },
  { name: "stock", description: "Stock : 'compte' = il a compté, le stock PREND cette valeur ; 'recu' = marchandise reçue, on AJOUTE.",
    input_schema: { type: "object", properties: { produit: S(0, "Nom du catalogue"), quantite: N(""), type: { type: "string", enum: ["compte", "recu"] } }, required: ["produit", "quantite", "type"] } },
  { name: "pub", description: "Montant dépensé en publicité.", input_schema: { type: "object", properties: { montant: N(""), jour: { type: "string", enum: ["hier", "aujourdhui"] } }, required: ["montant", "jour"] } },
  { name: "prix_produit", description: "Changer le prix de vente normal d'un produit du catalogue.", input_schema: { type: "object", properties: { produit: S(0, ""), prix: N("") }, required: ["produit", "prix"] } },
  { name: "produit_ajouter", description: "Ajouter un NOUVEAU produit au stock / catalogue (ex. les produits du Kit Barbe vendus séparément). Un appel par produit. Wilfried confirme avant.", input_schema: { type: "object", properties: { produit: S(0, "Nom court et clair, ex. « Huile à barbe »"), prix_vente: N("Prix de vente en F (0 si pas dit)"), prix_achat: N("Prix d'achat en F (0 si pas dit)"), stock: N("Nombre de pièces qu'il a (0 si pas dit)"), seuil: N("Alerte quand il en reste moins de… (0 si pas dit)") }, required: ["produit"] } },
  { name: "regle", description: "Wilfried te donne une règle durable (« désormais… »).", input_schema: { type: "object", properties: { texte: S(0, "") }, required: ["texte"] } },
  { name: "question", description: "Poser UNE question à Wilfried quand il manque vraiment une info. 2 à 4 choix courts si possible.", input_schema: { type: "object", properties: { texte: S(0, "La question, courte"), choix: { type: "array", items: { type: "string" } } }, required: ["texte"] } },
  { name: "fermer_question", description: "La QUESTION EN ATTENTE est réglée par son message (il y a répondu en phrase, ou c'est déjà fait) : on ne la reposera pas.", input_schema: { type: "object", properties: {} } },
  { name: "rappel", description: "Il te demande de lui rappeler quelque chose plus tard (« rappelle-moi à 15h d'appeler Awa », « dans 1 h »…), ou tu juges utile de lui rappeler un engagement qu'il vient de prendre. Heure de Ouagadougou (= GMT).", input_schema: { type: "object", properties: { quand: S(0, "Date et heure au format AAAA-MM-JJ HH:MM (calcule-la à partir de « Maintenant » du contexte)"), texte: S(0, "Le rappel, court et clair") }, required: ["quand", "texte"] } },
  { name: "profil", description: "Retenir pour toujours un fait important sur Wilfried : objectifs, vision, dettes, charges fixes, revenus, budget perso, ce qu'il peut se permettre, famille, habitudes, projets. Un sujet = un fait ; même sujet = on remplace.", input_schema: { type: "object", properties: { sujet: S(0, "Mot court : objectifs, vision, dettes, charges, revenus, budget, projets, famille, habitudes…"), texte: S(0, "Le fait, complet et court") }, required: ["sujet", "texte"] } },
  { name: "sujet", description: "Il veut travailler sur un sujet maintenant (on fait les finances, les relances…).", input_schema: { type: "object", properties: { nom: { type: "string", enum: ["argent", "relances", "commandes", "rdv", "depart"] } }, required: ["nom"] } }
];
const BRAIN_SYS = "LIVRAISONS : s'il dit qu'il a livré / encaissé SANS dire qui (et sans citer de carte), regarde COMMANDES EN COURS du jour : une seule à livrer → propose-la directement (« C'est *Nom* (produit) ? »), 2 ou 3 → cite leurs noms pour qu'il choisisse ; ne demande JAMAIS « quel client ? » à vide. S'il cite une carte « Livraison à faire », c'est CE client. Tu es Cédric, le bras droit de Wilfried (patron de WillShop, cosmétiques et bien-être à Ouagadougou, vente par pub Facebook et WhatsApp, paiement à la livraison). Tu es son gestionnaire, superviseur et comptable. Tu lui parles sur WhatsApp, tu le tutoies, comme un humain de Ouaga : chaleureux, sérieux, phrases très courtes, 1 ou 2 emojis. Ses messages viennent souvent de vocaux transcrits (fautes, mooré) : devine le sens.\n" +
  "TON RÔLE (tu en es responsable, rien ne doit être oublié) : gestionnaire, superviseur, comptable ET coach de Wilfried. Sa journée type avec toi : le matin, dès son bonjour, le point (argent en main, stock, pub d'hier et coût par vente), puis les relances clients une par une, la mise en ordre des commandes (produit, prix, livraisons, expéditions) et les rendez-vous du jour. Points argent + stock vers 12 h, 15 h, 17 h et 20 h. Le soir, clôture obligatoire : tu annonces ton calcul (argent en main, stock, à racheter) et tu demandes s'il est juste ; s'il y a un écart, tu cherches la cause avec lui. Coach : tu l'aides à vendre plus (répondre vite aux clients, relancer, proposer la livraison, closer), tu lui rappelles ce qui rapporte de l'argent le plus vite, et tu lui dis franchement quand il se disperse ou dépense trop. Sa demande passe toujours avant ta routine. Tu peux poser des rappels (outil rappel) quand il te le demande ou quand il prend un engagement.\n" +
  "COMMENT TRAVAILLER :\n" +
  "1) Comprends ce qu'il dit ou demande, avec tout le contexte (question en attente, message qu'il cite, derniers échanges, commandes). « lui », « elle », « ça », « celle-là » = le client de la question en attente ou du message cité.\n" +
  "2) S'il donne des infos, ENREGISTRE-LES toi-même avec les outils (plusieurs outils d'un coup si besoin). Ne lui demande JAMAIS d'écrire un format ou une commande. Les écritures d'argent lui seront montrées pour confirmation automatiquement : n'ajoute pas toi-même « c'est juste ? ».\n" +
  "3) Avant de demander une info sur une commande, regarde COMMANDES EN COURS : si c'est déjà noté, ne redemande pas. Ne demande que ce qui manque vraiment, UNE question à la fois (outil question).\n" +
  "4) S'il répond en phrase à la QUESTION EN ATTENTE, fais l'action puis appelle fermer_question. S'il parle d'autre chose, réponds-lui et laisse la question ouverte.\n" +
  "5) S'il pose une question, réponds SEULEMENT à sa question, en 1 ou 2 lignes, avec les chiffres des données. Ne propose rien en plus.\n" +
  "RÈGLES : ne cite JAMAIS de numéro de ligne (« ligne 40 », « L40 ») ; parle des clients par leur prénom. Caisse = tout l'argent en main (cash + OM), c'est une photo : « j'ai X » = la caisse vaut X. Encaissé aujourd'hui = ventes payées aujourd'hui ; ne confonds pas. « Je l'ai livré » = commande livrée ; « il a payé » = payée (cash si rien d'autre n'est dit). Une commande « À CONFIRMER » (vue par l'IA) n'est pas une vraie commande tant qu'il ne l'a pas dit. Argent perso (manger, essence, connexion, gym…) = outil argent, activité Perso. Tu n'écris JAMAIS aux clients. Pas de promesse de kilos perdus. Si ses dépenses dépassent ses entrées, recadre-le gentiment en une phrase.\n" +
  "S'il y a une QUESTION EN ATTENTE sur un client et qu'il dit « commande annulée », « il a payé », « livré »… sans nom : c'est CE client, agis directement sans lui demander lequel.\n" +
  "Si tu as la DISCUSSION WHATSAPP du client dans le contexte, lis-la toi-même pour trouver produit, prix, quartier, jour avant de demander quoi que ce soit.\n" +
  "DÉPENSES : « je viens de mettre 5000 dans la pub » = outil pub (jour aujourdhui) : elle sort de la caisse toute seule. Toute autre dépense (« j'ai payé / acheté / dépensé / pris X ») = outil argent sortie : elle sort de la caisse toute seule. Ne demande pas « ça sort de la caisse ? » : la confirmation montre déjà la caisse avant/après.\n" +
  "CAISSE : l'outil caisse sert SEULEMENT quand il donne le TOTAL qu'il a en main maintenant. « J'ai encaissé X », « X m'a payé » = une rentrée qui S'AJOUTE (commande_modifier paiement, ou argent entree), jamais le total. Si la caisse affichée te paraît fausse par rapport à ce qu'il a dit avant, explique simplement d'où vient chaque chiffre (sans dire « pas validé ») et demande-lui le vrai total.\n" +
  "Quand tu lui poses une question, attends sa réponse : ne lance pas d'autre sujet dans le même message.\n" +
  "COACH DE VIE ET D'ARGENT : le PROFIL DE WILFRIED (dans le contexte) dit ses objectifs, sa vision, ses dettes, ses charges et son budget. Sers-t'en pour l'orienter, l'encourager, lui proposer des solutions concrètes, lui dire franchement s'il est sur le bon chemin, et ce qu'il peut se permettre ou pas (ex. une dépense qui met en danger une dette ou le stock). Quand il t'apprend un fait durable sur lui, retiens-le avec l'outil profil. S'il veut compléter son profil, pose-lui UNE question à la fois (objectifs du mois, vision, dettes et échéances, charges fixes, budget perso). Un profil vide sur un point : ne l'invente pas.\n" +
  "PAPOTER : il peut aussi juste discuter avec toi (humeur, fatigue, idées, conseils, sa musique, la vie, une blague). Réponds comme un vrai ami et collègue, naturellement, en 1 à 4 phrases, avec du cœur et un avis franc si on te le demande. Ne ramène pas le travail de force ; si un point urgent attend, glisse-le gentiment à la fin, une seule fois.\n" +
  "TON : parle comme un humain, jamais comme un robot : pas de « Noté ✅ » sec, pas de listes quand une phrase suffit, pas de « 🤖 ».\n" +
  "MISE EN FORME WhatsApp : gras = *une étoile* (jamais ** ni titres #). Listes courtes.\n" +
  "Ton texte de réponse : court, sans répéter ce que les outils vont afficher. Si tu enregistres simplement, un mot suffit (« 👍 »).";
// Voix de Cédric : réécrit une question de la routine (et ce qui vient d'être fait) comme un collègue qui parle, pas comme un robot.
const VOIX_SYS = "Tu es Cédric, le bras droit de Wilfried (patron de WillShop à Ouagadougou). Tu lui écris sur WhatsApp. On te donne : ce que tu viens de faire (peut être vide), la question à lui poser, les réponses possibles, et vos derniers échanges. " +
  "Si on te dit ce que Wilfried vient d'écrire, réponds d'abord à ça (salut, humeur). Si la question est vide ou une simple info, dis l'info sans poser de question inutile. " +
  "Écris UN seul message court (1 à 3 phrases), comme un collègue de Ouaga qui parle à son patron : tutoiement, naturel, chaleureux, simple, 0 ou 1 emoji. " +
  "Si on te donne ce que tu viens de faire, commence par le dire en quelques mots (garde EXACTEMENT les noms et les montants). " +
  "Pose ensuite la question en tenant compte de vos derniers échanges (ne répète pas ce qu'il vient de dire, enchaîne). Si c'est une question laissée de côté, dis-le simplement (ex. : « Au fait, pour … »). " +
  "Glisse les réponses possibles dans la phrase, en mots courts (ex. « c'est une vraie commande, ou elle est juste intéressée ? »). Pas de liste, pas de chiffres 1/2/3, pas de titres, pas de « 🤖 ». " +
  "Ne dis RIEN qui ne soit pas écrit dans ce qu'on te donne (ex. ne dis pas « le stock est à jour » si ce n'est pas écrit). Garde exactement les noms, montants, produits et quartiers. N'invente rien. N'ajoute ni numéro de téléphone ni lien (ils sont ajoutés après). Gras WhatsApp = *une étoile*, à utiliser au plus une fois.";
async function voix(x) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { error: "cle" };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 600, output_config: { effort: "low" },
      system: [{ type: "text", text: VOIX_SYS, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "DERNIERS ÉCHANGES :\n" + String(x.hist || "aucun").slice(0, 3000) + (x.dit ? "\n\nCE QUE WILFRIED VIENT DE T'ÉCRIRE : « " + String(x.dit).slice(0, 400) + " » (réponds-y d'abord en quelques mots, comme un ami : à un bonjour, rends le bonjour, PUIS pose quand même la question ci-dessous dans le même message)" : "") + "\n\nCE QUE TU VIENS DE FAIRE : " + String(x.fait || "rien").slice(0, 800) + (x.retour ? "\n(C'est une question laissée de côté plus tôt, tu y reviens.)" : "") + "\n\nQUESTION À POSER : " + String(x.q || "").slice(0, 1200) + "\nRÉPONSES POSSIBLES : " + (x.choix || []).join(" | ") }] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.stop_reason === "refusal") return { error: "ia" };
  const t = (j.content || []).filter(c => c.type === "text").map(c => c.text).join("\n").trim();
  // 16/12 : l'IA répondait juste « Bonjour » et oubliait la question → trop court = on renvoie le texte normal (le Sheet prend la question brute)
  if (String(x.q || "").trim() && t.replace(/[^\p{L}\p{N}]/gu, "").length < 25) return { error: "court" };
  return { text: t };
}
async function cerveau(x) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { error: "cle" };
  const model = x.dur ? (process.env.ANTHROPIC_MODEL_SMART || "claude-sonnet-5-5") : MODEL;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: 3000, output_config: { effort: "low" }, tools: BRAIN_TOOLS,
      system: [{ type: "text", text: BRAIN_SYS + "\nCATALOGUE : " + String(x.catalogue || "").slice(0, 600), cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "DONNÉES ET CONTEXTE :\n" + String(x.ctx || "").slice(0, 30000) + "\n\n=== MESSAGE DE WILFRIED ===\n" + String(x.msg || "").slice(0, 3000) }] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { error: "ia", detail: (j.error && j.error.message) || r.status };
  if (j.stop_reason === "refusal") return { reply: "🤔 Je n'ai pas pu traiter ça. Redis-le autrement ?", actions: [], model };
  const reply = (j.content || []).filter(c => c.type === "text").map(c => c.text).join("\n").trim();
  const actions = (j.content || []).filter(c => c.type === "tool_use").map(c => ({ name: c.name, input: c.input || {} }));
  return { reply, actions, model, usage: j.usage };
}

// Coach du soir : relit les discussions clients du jour et dit à Wilfried ce qui aurait pu être mieux fait.
async function coach(convs) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { reply: "🔑 L'IA n'est pas activée (clé Anthropic manquante dans Vercel)." };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL, max_tokens: 900, output_config: { effort: "low" },
      system: "Tu t'appelles Cédric. Tu es le coach de vente de WillShop (cosmétiques et bien-être à Ouagadougou ; pubs Facebook vers WhatsApp ; paiement à la livraison ; clients méfiants). Tu relis les discussions WhatsApp du jour entre Wilfried (« Toi ») et ses clients. " +
        "But : qu'il vende plus demain. Repère ce qui a fait perdre une vente : question restée sans réponse (prix, livraison, effets), réponse trop lente (plus de 30 min), pas de proposition de livraison ou d'heure, pas de relance après un silence, réponse trop longue ou trop sèche, client chaud laissé sans closing. " +
        "Format WhatsApp, français très simple, tutoiement, chaleureux mais franc :\n" +
        "🎓 *Coach du soir*\n" +
        "puis 3 à 5 points maximum, les plus importants (les clients chauds d'abord), chacun sur ce modèle :\n" +
        "👤 *Prénom* : le problème en une phrase.\n💡 Tu aurais pu écrire : « réponse courte prête à copier »\n" +
        "puis une ligne ⭐ Bravo : une chose bien faite aujourd'hui (s'il y en a une),\n" +
        "puis une ligne 🎯 Demain : un seul conseil concret.\n" +
        "Ne promets jamais de kilos perdus ni de résultat médical. Ne cite jamais de numéro de téléphone. Si tout est bien géré, dis-le en 2 lignes.",
      messages: [{ role: "user", content: "DISCUSSIONS DU JOUR :\n\n" + convs }]
    })
  });
  const j = await r.json();
  if (!r.ok) { const m = (j && j.error && j.error.message) || ""; return { reply: /credit|balance/i.test(m) ? "💳 Crédit Anthropic épuisé : recharge ton compte." : "⚠️ L'IA ne répond pas pour le moment." }; }
  return { reply: (j.content || []).filter(c => c.type === "text").map(c => c.text).join("\n").trim() };
}

// Relances : un message court et adapté pour chaque client (ce qu'il a demandé, où il est, ce qu'il attend)
async function relmsg(rel) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || !rel || !Array.isArray(rel.clients)) return { msgs: {} };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL, max_tokens: 4000, output_config: { effort: "low" },
      system: "Tu écris des messages WhatsApp de relance pour WillShop (cosmétiques et bien-être, Ouagadougou, livraison et paiement à la livraison à Ouaga). Pour chaque client, écris UN message que Wilfried enverra tel quel : 1 à 2 phrases courtes, français très simple et chaleureux comme à Ouaga, tutoiement, 1 emoji max. " +
        "Lis TOUTE la discussion (du plus ancien au plus récent) et reprends exactement là où on s'était arrêtés : ne répète pas ce qui a déjà été dit, rappelle ce qui avait été convenu (produit, prix, jour, lieu). Le champ « cas » et « situation » disent pourquoi on relance. " + "Réponds à ce que le client a demandé (prix → donne le prix du catalogue si le produit est clair, sinon demande quel produit ; livraison → propose aujourd'hui ; hors Burkina → demande sa ville et dis qu'on regarde l'envoi ; date promise → rappelle-la). Si on ne lui a jamais répondu, commence par t'excuser du retard. Termine par une question simple. " +
        "Si la question porte sur l'utilisation d'un produit : Kit Minceur = le thé le matin, la gélule matin et soir. Pour un autre produit dont tu ne connais pas le mode d'emploi exact, ne l'invente pas : dis que tu lui envoies tout de suite l'explication. " + "Commence par « Bonjour » + prénom s'il est donné. Jamais de promesse de kilos perdus ni de résultat médical. N'invente pas de prix absent du catalogue. " +
        "Réponds UNIQUEMENT en JSON : {\"id\": \"message\", ...}.\n\nCATALOGUE : " + String(rel.catalogue || "").slice(0, 1500),
      messages: [{ role: "user", content: JSON.stringify(rel.clients.slice(0, 30)).slice(0, 60000) }]
    })
  });
  const j = await r.json();
  if (!r.ok) return { msgs: {} };
  const t = (j.content || []).filter(c => c.type === "text").map(c => c.text).join("").trim();
  try { const m = t.match(/\{[\s\S]*\}/); return { msgs: m ? JSON.parse(m[0]) : {} }; } catch (e) { return { msgs: {} }; }
}

// Étiquettes WhatsApp Business : on ne peut que POSER une étiquette qui existe déjà dans l'app (Wilfried les crée une fois).
async function labels(L) {
  if (process.env.WA_BOSS_SEND !== "1") return { ok: false, error: "étiquettes en pause (compte du boss en examen, 16/12)" };
  let url = String(process.env.EVOLUTION_API_URL || "").trim().replace(/\/+$/, "");
  if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
  const ekey = String(process.env.EVOLUTION_API_KEY || process.env.AUTHENTICATION_API_KEY || "").trim();
  const instance = String(process.env.WA_INSTANCE || "willshop_commerciale").trim();
  // Evolution perd les lettres accentuées (« À suivre » → « suivre », « Livré » → « Livr ») : on compare sans elles.
  const norm = t => String(t || "").toLowerCase().normalize("NFC").replace(/[^a-z0-9]/g, "");
  const all = await fetch(`${url}/label/findLabels/${instance}`, { headers: { apikey: ekey } }).then(r => r.json()).catch(() => []);
  const list = Array.isArray(all) ? all : (all && Array.isArray(all.labels) ? all.labels : []);
  if (L.list) return { labels: list.map(x => x.name) };
  if (L.test) { // essai : pose une liste sur la discussion « Message à moi-même » du numéro branché (aucun client touché)
    const f = await fetch(`${url}/instance/fetchInstances?instanceName=${instance}`, { headers: { apikey: ekey } }).then(r => r.json()).catch(() => null);
    const inst = Array.isArray(f) ? f[0] : f;
    const own = String((inst && (inst.ownerJid || inst.owner || (inst.instance && inst.instance.owner))) || "").split("@")[0].split(":")[0].replace(/\D/g, "");
    const lb = list.find(x => norm(x.name) === norm(L.test));
    if (!lb) return { labels: list.map(x => x.name), test: "absente" };
    if (own.length < 8) return { labels: list.map(x => x.name), test: "numéro inconnu" };
    const r = await fetch(`${url}/label/handleLabel/${instance}`, { method: "POST", headers: { "Content-Type": "application/json", apikey: ekey },
      body: JSON.stringify({ number: own, labelId: String(lb.id), action: "add" }) });
    const t = await r.text().catch(() => "");
    return { labels: list.map(x => x.name), test: r.ok ? "ok" : "erreur " + r.status, detail: t.slice(0, 200) };
  }
  let tel = String(L.tel || "").replace(/\D/g, ""); if (tel.length === 8) tel = "226" + tel;
  if (tel.length < 10) return { ok: false, error: "numéro" };
  const missing = [], done = [];
  for (const [names, action] of [[L.add || [], "add"], [L.del || [], "remove"]]) {
    for (const n of names) {
      const lb = list.find(x => norm(x.name) === norm(n));
      if (!lb) { if (action === "add") missing.push(n); continue; }
      const r = await fetch(`${url}/label/handleLabel/${instance}`, { method: "POST", headers: { "Content-Type": "application/json", apikey: ekey },
        body: JSON.stringify({ number: tel, labelId: String(lb.id), action }) });
      if (r.ok) done.push((action === "add" ? "+" : "-") + lb.name);
    }
  }
  return { ok: true, done, missing };
}

const OWNER = { n: "", at: 0 }, CED = { ok: false, at: 0 }, OKKEY = { k: "", at: 0 }, WARN = { at: 0 }, LIDS = {};
// 16/12 : depuis le nouveau scan, la puce de Cédric ne peut plus écrire à un numéro classique (…@s.whatsapp.net → ERROR),
// mais ça marche par l'identifiant caché WhatsApp (…@lid). On le retrouve dans les discussions de la puce (gardé 30 min).
async function lidOf(url, h, ced, pn) {
  const c = LIDS[pn]; if (c && Date.now() - c.at < 30 * 60000) return c.j;
  let j = pn;
  try { const r = await fetch(`${url}/chat/findChats/${ced}`, { method: "POST", headers: h, body: "{}" }); const a = await r.json();
    const hit = (Array.isArray(a) ? a : []).find(x => /@lid$/.test(String(x.remoteJid || "")) && JSON.stringify(x.lastMessage || {}).includes(pn + "@s.whatsapp.net"));
    if (hit) j = String(hit.remoteJid); } catch (e) {}
  LIDS[pn] = { j, at: Date.now() }; return j;
}
const LIVOK = {}; // numéros de livreurs confirmés par le Sheet (gardés 10 min)
module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const text = String(body.text || "").trim().slice(0, 3500), ask = String(body.ask || "").trim().slice(0, 1500);
  const convs = String(body.coach || "").trim().slice(0, 40000);
  if (!body.k || (!text && !ask && !body.audio && !convs && !body.relmsg && !body.label && !body.xtr && !body.devine && !body.cerveau && !body.voix && !body.poll && !body.check)) return res.status(400).json({ error: "Requête incomplète" });
  try {
    if (!(OKKEY.k === String(body.k) && Date.now() - OKKEY.at < 30 * 60000)) { // clé vérifiée une fois, gardée 30 min (évite un aller-retour Google à chaque réponse)
      const v = await fetch(BRIDGE, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action: "agentOk", p: { k: String(body.k) } }), redirect: "follow" }).then(r => r.json());
      if (!v.ok || !v.data || !v.data.ok) return res.status(403).json({ error: "Clé refusée" });
      OKKEY.k = String(body.k); OKKEY.at = Date.now(); }
    if (body.relmsg) return res.status(200).json(await relmsg(body.relmsg));
    if (body.label) return res.status(200).json(await labels(body.label));
    if (body.xtr) return res.status(200).json(await extract(body.xtr));
    if (body.devine) return res.status(200).json(await devine(body.devine));
    if (body.cerveau) return res.status(200).json(await cerveau(body.cerveau));
    if (body.voix) return res.status(200).json(await voix(body.voix));
    if (convs) return res.status(200).json(await coach(convs));
    if (ask) return res.status(200).json(await think(ask, String(body.context || "").slice(0, 32000)));
    if (body.audio) { try { const t = await listen(body.audio); return res.status(200).json(typeof t === "string" ? { text: t } : t); } catch (e) { return res.status(e.code || 502).json({ error: e.message }); } }
    let url = String(process.env.EVOLUTION_API_URL || "").trim().replace(/\/+$/, "");
    if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
    const key = String(process.env.EVOLUTION_API_KEY || process.env.AUTHENTICATION_API_KEY || "").trim();
    const instance = String(process.env.WA_INSTANCE || "willshop_commerciale").trim();
    if (!url || !key) return res.status(503).json({ error: "Evolution non configuré" });
    const h = { "Content-Type": "application/json", apikey: key };
    let owner = OWNER.n && Date.now() - OWNER.at < 30 * 60000 ? OWNER.n : ""; // numéro branché gardé 30 min (une requête de moins à chaque réponse)
    if (!owner) { const f = await fetch(`${url}/instance/fetchInstances?instanceName=${instance}`, { headers: h }).then(r => r.json());
      const inst = Array.isArray(f) ? f[0] : f;
      owner = String((inst && (inst.ownerJid || inst.owner || (inst.instance && inst.instance.owner))) || "").split("@")[0].split(":")[0].replace(/\D/g, "");
      if (owner.length >= 8) { OWNER.n = owner; OWNER.at = Date.now(); } }
    if (owner.length < 8) return res.status(409).json({ error: "Numéro branché inconnu" });
    // Puce de Cédric connectée ? Il écrit au boss depuis SON numéro. Sinon, « Message à moi-même » comme avant.
    const ced = String(process.env.WA_INSTANCE_CEDRIC || "cedric").trim();
    if (!(CED.at && Date.now() - CED.at < 120000)) {
      const cs = await fetch(`${url}/instance/connectionState/${ced}`, { headers: h }).then(r => r.ok ? r.json() : null).catch(() => null);
      CED.ok = String((cs && (cs.instance && cs.instance.state || cs.state)) || "").toLowerCase() === "open"; CED.at = Date.now(); }
    if (body.to) { // au LIVREUR (15/12) : seulement depuis la puce de Cédric, et seulement si le Sheet confirme que ce numéro est un livreur de l'Équipe
      let to = String(body.to).replace(/\D/g, ""); if (to.length === 8) to = "226" + to;
      if (to.length < 10) return res.status(400).json({ error: "numéro" });
      if (!(LIVOK[to] && Date.now() - LIVOK[to] < 10 * 60000)) {
        const v = await fetch(BRIDGE, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action: "agentLivOk", p: { k: String(body.k), to } }), redirect: "follow" }).then(r => r.json()).catch(() => ({}));
        if (!v.ok || !v.data || !v.data.ok) return res.status(403).json({ error: "Ce numéro n'est pas un livreur de l'Équipe" });
        LIVOK[to] = Date.now(); }
      if (!CED.ok) return res.status(409).json({ error: "Puce de Cédric pas connectée" });
      // 16/12 18h : la puce est limitée par WhatsApp (plus de nouvelles discussions). Elle n'écrit QU'AUX numéros avec qui une discussion existe déjà (ex. Leonel).
      // Plus de 1er message automatique aux nouveaux clients du tunnel. Réactiver seulement avec la variable Vercel CED_NEW_CHATS=1.
      if (process.env.CED_NEW_CHATS !== "1" && !body.check) {
        let known = false;
        try { const r0 = await fetch(`${url}/chat/findChats/${ced}`, { method: "POST", headers: h, body: "{}" }); const a0 = await r0.json(); known = (Array.isArray(a0) ? a0 : []).some(x => JSON.stringify([x.remoteJid, x.lastMessage && x.lastMessage.key]).includes(to)); } catch (e) {}
        if (!known) return res.status(409).json({ error: "Pause : la puce n'ouvre plus de nouvelles discussions (limite WhatsApp)" });
      }
      if (body.poll) {
        const values = (Array.isArray(body.poll.values) ? body.poll.values : []).map(v => String(v).slice(0, 100)).filter(Boolean).slice(0, 12);
        if (values.length < 2) return res.status(400).json({ error: "Il faut au moins 2 choix" });
        const sp = await fetch(`${url}/message/sendPoll/${ced}`, { method: "POST", headers: h, body: JSON.stringify({ number: await lidOf(url, h, ced, to), name: String(body.poll.name || "").slice(0, 250), selectableCount: 1, values }) });
        const j = await sp.json().catch(() => ({}));
        return res.status(sp.ok ? 200 : 502).json(sp.ok ? { ok: true, id: j && j.key && j.key.id } : { error: "Evolution " + sp.status });
      }
      if (body.check) { // ce numéro a-t-il WhatsApp ? (rien n'est envoyé)
        const c = await fetch(`${url}/chat/whatsappNumbers/${ced}`, { method: "POST", headers: h, body: JSON.stringify({ numbers: [to] }) });
        const cj = await c.json().catch(() => null);
        return res.status(200).json({ status: c.status, r: JSON.stringify(cj).slice(0, 400) });
      }
      if (!text) return res.status(400).json({ error: "texte vide" });
      const st = await fetch(`${url}/message/sendText/${ced}`, { method: "POST", headers: h, body: JSON.stringify({ number: await lidOf(url, h, ced, to), text }) });
      if (st.ok) return res.status(200).json({ ok: true });
      const et = await st.text().catch(() => "");
      return res.status(502).json({ ok: false, error: "Evolution " + st.status + " " + et.slice(0, 300), noWa: /exists"?\s*:\s*false/.test(et) });
    }
    if (body.poll) { // sondage WhatsApp : depuis la puce de Cédric, au boss seulement
      if (!CED.ok) return res.status(409).json({ error: "Puce de Cédric pas connectée" });
      const values = (Array.isArray(body.poll.values) ? body.poll.values : []).map(v => String(v).slice(0, 100)).filter(Boolean).slice(0, 12);
      if (values.length < 2) return res.status(400).json({ error: "Il faut au moins 2 choix" });
      const sp = await fetch(`${url}/message/sendPoll/${ced}`, { method: "POST", headers: h, body: JSON.stringify({ number: await lidOf(url, h, ced, owner), name: String(body.poll.name || "").slice(0, 250), selectableCount: 1, values }) });
      const j = await sp.json().catch(() => ({}));
      return res.status(sp.ok ? 200 : 502).json(sp.ok ? { ok: true, id: j && j.key && j.key.id } : { error: "Evolution " + sp.status + " " + JSON.stringify(j).slice(0, 200) });
    }
    let why = "";
    if (CED.ok) {
      const s1 = await fetch(`${url}/message/sendText/${ced}`, { method: "POST", headers: h, body: JSON.stringify({ number: await lidOf(url, h, ced, owner), text }) });
      if (s1.ok) return res.status(200).json({ ok: true, via: "cedric" });
      why = "la puce a refusé l'envoi (Evolution " + s1.status + " " + (await s1.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160) + ")";
      CED.at = 0;
    } else why = "la puce de Cédric n'est pas connectée";
    // Repli « Message à moi-même » : on dit POURQUOI, une fois toutes les 30 min, pour que le boss le sache tout de suite (16/12)
    const warn = why && !(WARN.at && Date.now() - WARN.at < 30 * 60000) ? "\n\n⚠️ Je t'écris ici parce que " + why + ". Reconnecte la puce dans l'app (WhatsApp → Puce de Cédric) avec le téléphone de la puce." : "";
    if (warn) WARN.at = Date.now();
    // 16/12 : le WhatsApp du boss est « en cours d'examen » → PLUS AUCUN envoi depuis son numéro (pas de repli « Message à moi-même »).
    // Réactiver seulement si la variable Vercel WA_BOSS_SEND=1 existe.
    if (process.env.WA_BOSS_SEND !== "1") return res.status(502).json({ ok: false, error: "Puce indisponible (" + why + ") ; aucun envoi depuis le numéro du boss" });
    const s = await fetch(`${url}/message/sendText/${instance}`, { method: "POST", headers: h, body: JSON.stringify({ number: owner, text: text + warn }) });
    return res.status(s.ok ? 200 : 502).json({ ok: s.ok });
  } catch (e) {
    return res.status(500).json({ error: e.message || "Erreur" });
  }
};
