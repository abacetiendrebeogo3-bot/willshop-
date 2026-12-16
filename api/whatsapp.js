// WillShop — connexion du WhatsApp de la commerciale par QR code (Evolution API).
// Réservé à la Direction (nom + PIN vérifiés auprès du Google Sheet).
// Les clés restent sur Vercel : EVOLUTION_API_URL, EVOLUTION_API_KEY (et WA_INSTANCE, facultatif).
// IMPORTANT : le numéro connecté est en LECTURE SEULE. Seul « test » envoie : depuis la puce de Cédric, au boss uniquement.
const BRIDGE = "https://script.google.com/macros/s/AKfycbxudwbiZxBeTqbPU5XxCkAx1KsCuzcA8Y3qEbTEERqQ8IB6XX4hDwH7Cs3o8l9Sv8G0/exec";

async function bridge(action, cred, p) {
  const r = await fetch(BRIDGE, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action, cred, p: p || {} }), redirect: "follow" });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || "Erreur du pont");
  return j.data;
}

function evo(inst) {
  let url = String(process.env.EVOLUTION_API_URL || "").trim().replace(/\/+$/, "");
  if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
  const key = String(process.env.EVOLUTION_API_KEY || process.env.AUTHENTICATION_API_KEY || "").trim();
  const instance = inst === "cedric" ? String(process.env.WA_INSTANCE_CEDRIC || "cedric").trim() : String(process.env.WA_INSTANCE || "willshop_commerciale").trim();
  if (!url || !key) throw Object.assign(new Error("Ajoute EVOLUTION_API_URL et EVOLUTION_API_KEY dans les variables Vercel du projet willshop-app."), { code: 503 });
  const call = async (path, method = "GET", body) => {
    const r = await fetch(url + path, { method, headers: { "Content-Type": "application/json", apikey: key }, body: body ? JSON.stringify(body) : undefined });
    const txt = await r.text();
    let data = null; try { data = JSON.parse(txt); } catch (e) { data = { raw: txt }; }
    return { ok: r.ok, status: r.status, data };
  };
  return { call, instance };
}

function webhookConfig(url) {
  return { enabled: true, url, byEvents: false, base64: false, events: ["MESSAGES_UPSERT"] };
}

async function state(E) {
  const r = await E.call(`/instance/connectionState/${E.instance}`);
  if (r.status === 404) return { state: "absent" };
  const raw = String((r.data && (r.data.instance?.state || r.data.state)) || "close").toLowerCase();
  let phone = "";
  const f = await E.call(`/instance/fetchInstances?instanceName=${E.instance}`);
  const inst = Array.isArray(f.data) ? f.data[0] : f.data;
  const owner = inst && (inst.ownerJid || inst.owner || inst.instance?.owner);
  if (owner) phone = "+" + String(owner).split("@")[0].split(":")[0].replace(/\D/g, "");
  return { state: raw === "open" ? "connecte" : raw === "connecting" ? "attente" : "deconnecte", phone, name: (inst && (inst.profileName || inst.instance?.profileName)) || "" };
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Méthode non autorisée" });
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  try {
    const me = await bridge("login", body.cred);
    if (me.role !== "ceo") return res.status(403).json({ error: "Réservé à la direction" });
    const ced = body.inst === "cedric"; // puce de Cédric : il n'écrit qu'au boss (api/agent.js)
    const E = evo(ced ? "cedric" : "");
    const action = body.action || "status";

    if (action === "status") return res.status(200).json(await state(E));

    // 16/12 : TEST d'envoi depuis la puce de Cédric vers le boss (numéro branché principal), réponse brute d'Evolution
    if (action === "test" && ced) {
      const M = evo("");
      const f = await M.call(`/instance/fetchInstances?instanceName=${M.instance}`);
      const mi = Array.isArray(f.data) ? f.data[0] : f.data;
      const ownerRaw = String((mi && (mi.ownerJid || mi.owner || mi.instance?.owner)) || "");
      const owner = ownerRaw.split("@")[0].split(":")[0].replace(/\D/g, "");
      const cs = await E.call(`/instance/connectionState/${E.instance}`);
      if (owner.length < 8) return res.status(200).json({ test: { ownerRaw, etat: cs.data, erreur: "numéro du boss introuvable" } });
      const heure = new Date().toISOString().slice(11, 16);
      const sTxt = await E.call(`/message/sendText/${E.instance}`, "POST", { number: owner, text: "🧪 Test de Cédric (" + heure + " GMT) : si tu lis ceci, la puce t'écrit bien." });
      // Le boss est-il connu de la puce sous un autre identifiant (LID, nouveau format WhatsApp) ?
      const wn = await E.call(`/chat/whatsappNumbers/${E.instance}`, "POST", { numbers: [owner] });
      const fc = await E.call(`/chat/findChats/${E.instance}`, "POST", {});
      const chats = (Array.isArray(fc.data) ? fc.data : []).filter(c => JSON.stringify(c).includes(owner)).slice(0, 5).map(c => ({ remoteJid: c.remoteJid, alt: c.lastMessage && c.lastMessage.key && (c.lastMessage.key.remoteJidAlt || c.lastMessage.key.senderPn) || "" }));
      const lid = (chats.find(c => /@lid$/.test(String(c.remoteJid || ""))) || {}).remoteJid || "";
      let envoiLid = null;
      if (lid) { const s2 = await E.call(`/message/sendText/${E.instance}`, "POST", { number: lid, text: "🧪 Test 2 de Cédric (" + heure + " GMT, par l'autre identifiant)." }); envoiLid = { vers: lid, status: s2.status, data: JSON.stringify(s2.data).slice(0, 300) }; }
      await new Promise(r => setTimeout(r, 4000));
      const fm = await E.call(`/chat/findMessages/${E.instance}`, "POST", { where: { key: { id: sTxt.data && sTxt.data.key && sTxt.data.key.id } } });
      const st1 = JSON.stringify(fm.data).match(/"status":"?([A-Z_]+)/g) || [];
      return res.status(200).json({ test: { vers: ownerRaw, etat: cs.data && cs.data.instance && cs.data.instance.state, envoi: { status: sTxt.status, statut: sTxt.data && sTxt.data.status }, statutApres4s: st1.slice(0, 4), numeros: JSON.stringify(wn.data).slice(0, 300), discussions: chats, envoiLid } });
    }

    if (action === "connect") {
      const { key, url } = await bridge("waKey", body.cred);
      const hook = `${url}?k=${key}${ced ? "&i=cedric" : ""}`;
      let st = await state(E);
      if (st.state === "absent") {
        const c = await E.call("/instance/create", "POST", {
          instanceName: E.instance, qrcode: true, integration: "WHATSAPP-BAILEYS",
          rejectCall: false, groupsIgnore: false, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: false,
          webhook: webhookConfig(hook)
        });
        if (!c.ok) throw new Error(`Evolution (création) ${c.status} : ${JSON.stringify(c.data).slice(0, 200)}`);
      }
      // Toujours (re)brancher le webhook vers le Google Sheet
      const w = await E.call(`/webhook/set/${E.instance}`, "POST", { webhook: webhookConfig(hook) });
      if (!w.ok) throw new Error(`Evolution (webhook) ${w.status} : ${JSON.stringify(w.data).slice(0, 200)}`);
      // Réglages de discrétion : ne jamais marquer lu, ne pas forcer « en ligne »
      await E.call(`/settings/set/${E.instance}`, "POST", { rejectCall: false, groupsIgnore: false, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: false }).catch(() => null);
      st = await state(E);
      if (st.state === "connecte") return res.status(200).json(st);
      const q = await E.call(`/instance/connect/${E.instance}`);
      const qr = q.data && (q.data.base64 || q.data.qrcode?.base64) || "";
      const pairing = q.data && (q.data.pairingCode || q.data.qrcode?.pairingCode) || "";
      if (!qr && !pairing) throw new Error(`QR code indisponible (${q.status}). Réessaie dans quelques secondes.`);
      return res.status(200).json({ state: "attente", qr, pairing });
    }

    if (action === "disconnect") {
      await E.call(`/instance/logout/${E.instance}`, "DELETE");
      return res.status(200).json(await state(E));
    }
    return res.status(400).json({ error: "Action inconnue" });
  } catch (e) {
    return res.status(e.code || 500).json({ error: e.message || "Erreur" });
  }
};
