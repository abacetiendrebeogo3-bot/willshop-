// WillShop — pont sécurisé entre l'app WillShop (Vercel) et le Google Sheet des tunnels.
// L'app envoie { action, cred: { nom, pin }, p } en POST ; la réponse est du JSON.
var SHEET_ID = "1pTd-mhmjUVUYX1tDb37XChKd23ATgKYhuW9rpLq2Flo";

// Ancienne page Équipe (gardée pour les liens déjà envoyés)
function page_() {
  var it = DriveApp.getFilesByName("willshop-equipe.html"), best = null;
  while (it.hasNext()) { var f = it.next(); if (!f.isTrashed() && (!best || f.getLastUpdated() > best.getLastUpdated())) best = f; }
  if (!best) return "<p>Fichier willshop-equipe.html introuvable dans le Drive.</p>";
  return best.getBlob().getDataAsString("UTF-8");
}
function doGet() {
  return HtmlService.createHtmlOutput(page_())
    .setTitle("WillShop Équipe")
    .addMetaTag("viewport", "width=device-width, initial-scale=1, viewport-fit=cover");
}

// API JSON pour l'app WillShop
function doPost(e) {
  // Webhook Evolution API (WhatsApp de la commerciale) : ?k=<clé secrète>
  if (e && e.parameter && e.parameter.k) {
    var res;
    try { res = waWebhook_(e); } catch (err) { res = { ok: false, error: String(err && err.message || err) }; }
    waLabelFlush_();
    return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
  }
  var out;
  try {
    var body = JSON.parse(e.postData.contents);
    out = { ok: true, data: api(body.action, body.cred, body.p || {}) };
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  waLabelFlush_();
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function ss_() { return SpreadsheetApp.openById(SHEET_ID); }
function stamp_() { return Utilities.formatDate(new Date(), "GMT", "dd/MM/yyyy HH:mm:ss"); }
function roleOf_(r) { r = String(r || ""); return /direct|ceo|patron/i.test(r) ? "ceo" : /livr/i.test(r) ? "driver" : "sales"; }

function team_() {
  var sh = ss_().getSheetByName("Équipe");
  var n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, 5).getDisplayValues().map(function (r, i) {
    return { row: i + 2, nom: String(r[0]).trim(), role: String(r[1]), tel: String(r[2]), actif: !/^non/i.test(r[3]), pin: String(r[4]).trim() };
  }).filter(function (t) { return t.nom; });
}

function names() {
  return team_().filter(function (m) { return m.actif && m.pin; }).map(function (m) { return { nom: m.nom }; });
}

// Vérifie le PIN ; bloque 15 minutes après 6 erreurs sur le même nom
var AGENT_CRED_ = null, AGENT_ME_ = null, AGENT_IN_ = null, AGENT_NOQ_ = false; // identité interne (groupe Agent), jamais reçue de l'extérieur
function auth_(cred) {
  if (AGENT_CRED_ && cred === AGENT_CRED_) return AGENT_ME_;
  if (!cred || !cred.nom || !cred.pin) throw new Error("PIN incorrect");
  var cache = CacheService.getScriptCache(), key = "fail_" + String(cred.nom).slice(0, 60);
  var fails = Number(cache.get(key) || 0);
  if (fails >= 6) throw new Error("Trop d'essais. Réessaie dans 15 minutes.");
  var me = team_().filter(function (m) { return m.nom === cred.nom && m.actif && m.pin && m.pin === String(cred.pin).trim(); })[0];
  if (!me) { cache.put(key, String(fails + 1), 900); Utilities.sleep(700); throw new Error("PIN incorrect"); }
  return me;
}

// Colonnes que chaque rôle peut modifier (numéro de colonne dans « Commandes »)
// ---------- Stock ----------
// Onglet « Stock » : Produit | Stock actuel | Seuil | Prix d'achat | Prix de vente | Mise à jour
// Onglet « Mouvements » : Date | Produit | Type | Quantité | Stock après | Par | Note
function stockRows_() {
  var sh = ss_().getSheetByName("Stock"); if (!sh) return [];
  var n = sh.getLastRow(); if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, 7).getDisplayValues().map(function (r, i) {
    return { row: i + 2, produit: String(r[0]).trim(), stock: Number(String(r[1]).replace(/[^0-9-]/g, "")) || 0, seuil: Number(String(r[2]).replace(/\D/g, "")) || 0,
      achat: Number(String(r[3]).replace(/\D/g, "")) || 0, vente: Number(String(r[4]).replace(/\D/g, "")) || 0, maj: r[5], photo: String(r[6] || "").trim() };
  }).filter(function (x) { return x.produit; });
}
// « Green Mask Stick x2 » avec quantité 1 = 2 unités du produit « Green Mask Stick »
function stockFor_(produit, qte) {
  var name = String(produit || "").toLowerCase(), best = null;
  stockRows_().forEach(function (x) { var k = x.produit.toLowerCase(); if (name.indexOf(k) === 0 && (!best || k.length > best.produit.length)) best = x; });
  if (!best) return null;
  var m = /x\s*(\d+)\s*$/i.exec(produit || ""), mult = m ? Number(m[1]) : 1;
  return { item: best, units: (Number(qte) || 1) * mult };
}
function moveStock_(item, delta, type, by, note) {
  var sh = ss_().getSheetByName("Stock"), after = item.stock + delta;
  sh.getRange(item.row, 2).setValue(after);
  sh.getRange(item.row, 6).setValue(stamp_());
  ss_().getSheetByName("Mouvements").appendRow([stamp_(), item.produit, type, delta, after, by, String(note || "").slice(0, 200)]);
  var seuil = item.seuil > 0 ? item.seuil : 3; // Ajout C : alerte quand le stock atteint le seuil (3 par défaut)
  if (delta < 0 && after <= seuil && item.stock > seuil) try { pushBoss_("📦 Stock bas", "Stock " + item.produit + " : plus que " + after + ". Prévois l'achat avec la caisse Stock.", "stockbas", "/?noter=achat"); } catch (e) {}
  item.stock = after;
  return after;
}

// ---------- Journal (suivi en direct) ----------
function journal_(qui, action, row, client, detail) {
  try { ss_().getSheetByName("Journal").appendRow([stamp_(), qui, action, row || "", client ? "'" + client : "", String(detail || "").slice(0, 200)]); } catch (e) {}
}
// ---------- Caisse : remises d'espèces des livreurs ----------
// Onglet « Caisse » : Déclaré le | Livreur | Montant | Commandes (lignes) | Statut | Validé par | Validé le | Note
function remises_() {
  var sh = ss_().getSheetByName("Caisse"), n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, 8).getDisplayValues().map(function (r, i) {
    return { id: i + 2, date: r[0], livreur: r[1], montant: Number(String(r[2]).replace(/\D/g, "")) || 0, lignes: String(r[3]), statut: r[4], par: r[5], le: r[6] };
  });
}

var FIELDS = {
  ceo:    { expe: 29, conv: 28, frais: 27, paye: 0, produit: 2, qte: 3, prix: 4, zone: 5, statut: 9, note: 10, relances: 11, derniere: 12, livreur: 15, paiement: 16, livreeLe: 17, jour: 8, lieu: 6, source: 22, type: 23, dateRelance: 24, creePar: 25, nom: 26 },
  sales:  { paye: 0, produit: 2, qte: 3, prix: 4, zone: 5, statut: 9, note: 10, relances: 11, derniere: 12, livreur: 15, jour: 8, lieu: 6, source: 22, type: 23, dateRelance: 24, creePar: 25, nom: 26 },
  driver: { paye: 0, statut: 9, note: 10, paiement: 16, livreeLe: 17, jour: 8, prix: 4, frais: 27 } // frais : ce que le livreur garde (19/12) // prix : « Combien as-tu encaissé ? » (Ajout C)
};

// ---------- Tâches de la commerciale ----------
// Onglet « Tâches » : Date | Qui | Type | Clé | Faite à | Note | Ajoutée par
// Types : statuts · contact (clé = numéro) · cr (clé = heure du compte-rendu) · libre (clé = identifiant)
function tasksSheet_() {
  var ss = ss_(), sh = ss.getSheetByName("Tâches");
  if (!sh) { sh = ss.insertSheet("Tâches"); sh.appendRow(["Date", "Qui", "Type", "Clé", "Faite à", "Note", "Ajoutée par"]); sh.setFrozenRows(1); sh.getRange("A:D").setNumberFormat("@"); }
  return sh;
}
function day_(d) { return Utilities.formatDate(d || new Date(), "GMT", "dd/MM/yyyy"); }
function tasks_(days) {
  var sh = tasksSheet_(), n = sh.getLastRow();
  if (n < 2) return [];
  var keep = {}; for (var i = 0; i < days; i++) keep[day_(new Date(Date.now() - i * 86400000))] = 1;
  return sh.getRange(2, 1, n - 1, 7).getDisplayValues().map(function (r, i) {
    return { id: i + 2, date: r[0], qui: r[1], type: r[2], cle: r[3], faite: r[4], note: r[5], par: r[6] };
  }).filter(function (t) { return keep[t.date] || (t.type === "libre" && !t.faite); });
}

// ---------- WhatsApp (Superviseur) ----------
// Onglet « Messages » : Date (ISO) · Tél · Nom · Sens (IN/OUT) · Texte · Type · ID
// Onglet « Suivi WA » : Tél · État (perso / pause) · Jusqu'à (ISO) · Par · Le
function waKey_() {
  var pr = PropertiesService.getScriptProperties(), k = pr.getProperty("WA_KEY");
  if (!k) { k = Utilities.getUuid().replace(/-/g, ""); pr.setProperty("WA_KEY", k); }
  return k;
}
function msgSheet_() {
  var ss = ss_(), sh = ss.getSheetByName("Messages");
  if (!sh) { sh = ss.insertSheet("Messages"); sh.appendRow(["Date", "Tél", "Nom", "Sens", "Texte", "Type", "ID"]); sh.setFrozenRows(1); sh.getRange("A:B").setNumberFormat("@"); }
  return sh;
}
function suiviSheet_() {
  var ss = ss_(), sh = ss.getSheetByName("Suivi WA");
  if (!sh) { sh = ss.insertSheet("Suivi WA"); sh.appendRow(["Tél", "État", "Jusqu'à", "Par", "Le"]); sh.setFrozenRows(1); sh.getRange("A:A").setNumberFormat("@"); }
  return sh;
}
function waText_(m) {
  if (!m) return null;
  if (m.ephemeralMessage) m = m.ephemeralMessage.message || m;
  if (m.viewOnceMessage) m = m.viewOnceMessage.message || m;
  if (m.conversation) return { t: m.conversation, k: "texte" };
  if (m.extendedTextMessage) return { t: m.extendedTextMessage.text || "", k: "texte" };
  if (m.imageMessage) return { t: "[Photo] " + (m.imageMessage.caption || ""), k: "image" };
  if (m.videoMessage) return { t: "[Vidéo] " + (m.videoMessage.caption || ""), k: "video" };
  if (m.audioMessage) return { t: "[Vocal]", k: "audio" };
  if (m.documentMessage) return { t: "[Document] " + (m.documentMessage.fileName || ""), k: "document" };
  if (m.stickerMessage) return { t: "[Sticker]", k: "sticker" };
  if (m.contactMessage) return { t: "[Contact]", k: "contact" };
  if (m.locationMessage) return { t: "[Position]", k: "position" };
  if (m.buttonsResponseMessage) return { t: m.buttonsResponseMessage.selectedDisplayText || "", k: "texte" };
  if (m.listResponseMessage) return { t: m.listResponseMessage.title || "", k: "texte" };
  return null; // réactions, messages supprimés, protocole… : ignorés
}
function waWebhook_(e) {
  if (String(e.parameter.k) !== waKey_()) return { ok: false, error: "clé" };
  var body = JSON.parse((e.postData && e.postData.contents) || "{}");
  var ev = String(body.event || "").toLowerCase().replace(/_/g, ".");
  if (ev && ev !== "messages.upsert" && ev !== "send.message") return { ok: true, ignored: ev };
  try { agentRappels_(); } catch (e) {}
  try { agentTunnelChk_(); } catch (e) {}
  try { var lc = CacheService.getScriptCache(); if (!lc.get("liv_tick")) { lc.put("liv_tick", "1", 120); livTick_(); } } catch (e) {} // livreur : commandes confirmées, 8 h, 20 h
  if (String(e.parameter.i || "") === "cedric") return waCedric_(body); // puce de Cédric : seuls les messages du boss sont lus
  var list = body.data && body.data.messages ? body.data.messages : (Array.isArray(body.data) ? body.data : [body.data]);
  var rows = [], cache = CacheService.getScriptCache();
  var owner = last8_(String(body.sender || "").split("@")[0].split(":")[0]); // numéro branché
  var wpr = PropertiesService.getScriptProperties(), ced = wpr.getProperty("CEDRIC_TEL") || "";
  if (owner && wpr.getProperty("WA_OWNER") !== owner) wpr.setProperty("WA_OWNER", owner);
  list.forEach(function (d) {
    if (!d || !d.key) return;
    var jid = String(d.key.remoteJid || "");
    if (/@g\.us$/.test(jid)) { agentMsg_(d, jid, owner); return; } // groupes : seul le groupe Agent est lu
    if (/@lid$/.test(jid)) jid = String(d.key.remoteJidAlt || d.key.senderPn || d.senderPn || "");
    if (owner && d.key.fromMe && last8_(jid.split("@")[0].split(":")[0]) === owner) { agentUnParUn_(function () { agentMsg_(d, "moi", owner); try { agentCartes_(); } catch (e) {} }); return; } // « Message à moi-même » = agent
    if (!/@s\.whatsapp\.net$/.test(jid)) return; // groupes, statuts, chaînes : ignorés
    var tel = jid.split("@")[0].split(":")[0].replace(/\D/g, "");
    if (tel.length < 8) return;
    if (ced && last8_(tel) === ced) return; // discussion avec Cédric (sa puce) : pas un client
    var x = waText_(d.message); if (!x) return;
    if (/^\u2063/.test(String(x.t || ""))) return; // message de Cédric reçu sur le numéro du boss
    var id = String(d.key.id || "");
    if (id && cache.get("wa_" + id)) return;
    if (id) cache.put("wa_" + id, "1", 21600);
    if (x.k === "audio") x = { t: waVocal_(d, jid), k: "audio" }; // vocal client (ou le tien à un client) : transcrit pour que Cédric comprenne
    var ts = Number(d.messageTimestamp) ? new Date(Number(d.messageTimestamp) * 1000) : new Date();
    var out = !!d.key.fromMe, ci = d.contextInfo || {}, mm0 = d.message || {};
    Object.keys(mm0).forEach(function (k) { if (mm0[k] && mm0[k].contextInfo && !ci.externalAdReply) ci = mm0[k].contextInfo; });
    var adr = ci.externalAdReply || null, ad = adr ? String(adr.title || adr.body || adr.sourceUrl || "pub").replace(/\s+/g, " ").slice(0, 120) : "";
    rows.push([ts.toISOString(), tel, out ? "" : String(d.pushName || "").slice(0, 60), out ? "OUT" : "IN", String(x.t).slice(0, 1000), x.k, id, ad]);
  });
  if (!rows.length) return { ok: true, saved: 0 };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { var sh = msgSheet_(); if (sh.getRange(1, 8).getValue() !== "Pub") sh.getRange(1, 8).setValue("Pub"); sh.getRange(sh.getLastRow() + 1, 1, rows.length, 8).setValues(rows); }
  finally { lock.releaseLock(); }
  try { agentPointFixe_(); } catch (e) {} // 15 h, 17 h… : le déclencheur ne passe que toutes les 2 h, le premier message reçu après l'heure lance le point
  try { agentVeille_(rows); } catch (e) {}
  rows.forEach(function (r) { if (r[3] !== "IN") return; var dv = agentRdvDate_(r[4], r[0]), d0 = new Date(String(r[0]).slice(0, 10) + "T00:00:00Z").getTime();
    if (dv > d0) LBL_TODO_.push([r[1], [dv - d0 === 86400000 ? "Demain" : "RDV"], []]); }); // « je prends demain » / « jeudi »
  return { ok: true, saved: rows.length };
}
// ---------- Groupe WhatsApp « Agent WillShop » (09/12) ----------
// Un groupe dédié (toi, la commerciale, le numéro branché). Seuls ses messages sont lus, et seulement
// ceux qui commencent par #cmd, #payé ou #agent, envoyés par un membre de l'équipe (numéro dans « Équipe »).
// Rien n'est JAMAIS envoyé dans le groupe : la confirmation s'affiche dans l'app (tuile 🤖) et l'onglet « Agent ».
// Onglet « Agent » : Date (ISO) · Qui · Message · Résultat · Ligne · ID
function agentSheet_() {
  var ss = ss_(), sh = ss.getSheetByName("Agent");
  if (!sh) { sh = ss.insertSheet("Agent"); sh.appendRow(["Date", "Qui", "Message", "Résultat", "Ligne", "ID"]); sh.setFrozenRows(1); }
  return sh;
}
function agentData_() {
  var g = PropertiesService.getScriptProperties().getProperty("AGENT_GROUP") || "";
  var sh = agentSheet_(), n = sh.getLastRow();
  var rows = n < 2 ? [] : sh.getRange(Math.max(2, n - 29), 1, Math.min(30, n - 1), 5).getDisplayValues();
  return { branche: !!g, rows: rows };
}
function noAcc_(t) { return String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
// Lien WhatsApp direct (wa.me) avec le message déjà écrit : il s'ouvre dans WhatsApp, pas dans l'app WillShop.
// t = numéro (8 chiffres = Burkina, sinon numéro complet avec indicatif). k : s, n, i, m, p, r, l, d (voir r/index.html)
var WA_FULL_ = {};
function waLink_(t, k, c, p) {
  var d = String(t || "").replace(/\D/g, ""); d = WA_FULL_[d] || d; if (d.length === 8) d = "226" + d;
  c = String(c || "").replace(/[^A-Za-zÀ-ÿ' -]/g, "").trim(); if (c.length < 3 || c.length > 20) c = ""; else c = c.charAt(0).toUpperCase() + c.slice(1).toLowerCase();
  var hasP = !!p; p = p || "notre produit";
  var bj = "Bonjour" + (c ? " " + c : "") + " 👋 C'est WillShop.\n";
  var msg = k === "n" ? bj + "On a bien reçu ta commande de " + p + " 🙏\nOn te livre à quelle heure aujourd'hui ?"
    : k === "i" ? bj + "On a essayé de t'appeler pour ton " + p + ".\nTu es disponible aujourd'hui pour la livraison ? 🛵"
    : k === "s" ? (hasP ? bj + "Je reviens vers toi pour le " + p + " 😊\nTu es toujours intéressé(e) ? On peut te livrer aujourd'hui 🛵" : bj + "Tu as pu voir mon message ? 😊")
    : k === "l" ? bj + "On devait te livrer ton " + p + " 🙏\nOn passe aujourd'hui ? Dis-moi l'heure qui t'arrange 🛵"
    : k === "d" ? bj + "Comme convenu, petit rappel pour aujourd'hui 😊\nTu as pu faire le dépôt ? Dis-moi quand c'est fait 🙏"
    : k === "r" ? bj + "Désolé pour le retard 🙏 Je suis là maintenant.\n" + (hasP ? "Tu veux toujours le " + p + " ? On peut te livrer aujourd'hui 🛵" : "Comment je peux t'aider ? 😊")
    : k === "c" ? bj + "Je reviens vers toi pour ton " + p + " 😊\nTu as une question ? Je suis là pour t'aider 🙏"
    : k === "x" ? bj + "Pour t'envoyer ton " + p + ", fais le dépôt Orange Money (produit + 1 000 F d'expédition) et on expédie aujourd'hui même 🚌\nTu es dans quelle ville ?"
    : k === "e" ? bj + "Ton " + p + " est parti 🚌 Tu as pu récupérer ton colis à la gare ? 😊"
    : k === "t" ? bj + "Tu as laissé ton numéro sur notre page pour le " + p + " 😊\nIl ne reste plus qu'à valider ta commande. On te livre aujourd'hui ? 🛵"
    : k === "m" ? bj + "Comme on avait dit, je reviens vers toi pour le " + p + " 😊\nOn te le livre aujourd'hui ?"
    : bj + "Tu as regardé le " + p + " sur notre page.\nTu as une question ? On peut te livrer aujourd'hui même 🛵";
  return lienCourt_(d, msg);
}
// Lien court : https://<alias>/r/?i=ab12cd → la page /r/ demande au Sheet le numéro + le message, puis ouvre WhatsApp.
// L'alias (autre adresse du même site Vercel) n'est pas capturé par l'app installée, contrairement à willshop-app.vercel.app.
var SHORT_BASE_ = "https://wshop-r.vercel.app"; // adresse à part : l'app installée ne la capture pas (lien = base + "/" + ID → api/r.js)
function lienSheet_() {
  var ss = ss_(), sh = ss.getSheetByName("Liens");
  if (!sh) { sh = ss.insertSheet("Liens"); sh.appendRow(["ID", "Tél", "Message", "Créé le"]); sh.setFrozenRows(1); sh.getRange("A:B").setNumberFormat("@"); }
  return sh;
}
function lienCourt_(tel, msg) {
  var d = String(tel || "").replace(/\D/g, ""); if (d.length === 8) d = "226" + d;
  var c = CacheService.getScriptCache(), h = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, d + "|" + msg, Utilities.Charset.UTF_8)).slice(0, 16), id = c.get("lk_" + h);
  if (!id) {
    var ab = "abcdefghijkmnpqrstuvwxyz23456789"; id = ""; for (var i = 0; i < 6; i++) id += ab.charAt(Math.floor(Math.random() * ab.length));
    lienSheet_().appendRow([id, d, String(msg).slice(0, 1000), stamp_()]);
    c.put("lk_" + h, id, 21600);
  }
  var base = PropertiesService.getScriptProperties().getProperty("SHORT_BASE") || SHORT_BASE_;
  return base + "/" + id;
}
function lienOuvrir_(id) {
  id = String(id || "").replace(/[^a-z0-9]/g, "").slice(0, 8); if (id.length !== 6) throw new Error("Lien invalide");
  var sh = lienSheet_(), n = sh.getLastRow(), from = Math.max(2, n - 3000);
  var rows = n < 2 ? [] : sh.getRange(from, 1, n - from + 1, 3).getDisplayValues();
  for (var i = rows.length - 1; i >= 0; i--) if (rows[i][0] === id) return { url: "https://api.whatsapp.com/send?phone=" + rows[i][1] + "&text=" + encodeURIComponent(rows[i][2]) };
  throw new Error("Lien expiré");
}
function last8_(t) { var d = String(t || "").replace(/\D/g, ""); return d.length >= 8 ? d.slice(-8) : ""; }
// Prénom WhatsApp court : le 1er mot, ou les 2 premiers si le 1er est trop court (« Le Boss », « AD Kabore »)
function nomCourt_(n) {
  var w = String(n || "").trim().split(/\s+/).filter(String);
  return (w[0] && w[0].length <= 3 && w[1] ? w[0] + " " + w[1] : w[0] || "").slice(0, 30);
}
function agentWho_(d, owner) {
  var t = team_().filter(function (m) { return m.actif; });
  if (d.key.fromMe || d._boss) { // numéro branché (ou le boss qui écrit à la puce de Cédric) : le membre de l'équipe qui a ce numéro, sinon la Direction
    return (owner && t.filter(function (m) { return last8_(m.tel) === owner; })[0]) || t.filter(function (m) { return roleOf_(m.role) === "ceo"; })[0] || null;
  }
  var c = [d.key.participantAlt, d.key.participantPn, d.participantPn, d.key.participant, d.participant].map(String)
    .filter(function (x) { return /@s\.whatsapp\.net$/.test(x); })[0] || "";
  var tel = last8_(c.split("@")[0].split(":")[0]);
  if (!tel) return null;
  return t.filter(function (m) { return last8_(m.tel) === tel; })[0] || null;
}
var AGENT_KW_ = /^#\s*(cmd|commande|paye|payer|encaisse|agent|jour|stock|aide|relances?|modif|annule|annuler|argent|frais|sauvegarde|listes?|prix|regles?|maj|cerveau)\b/;
// Exécute une commande # (déjà vérifiée) et renvoie { res (pour l'onglet Agent), info (réponse WhatsApp), row }
function agentRun_(kw, txt) {
  var body = String(txt).replace(/^#\s*\S+\s*/, "");
  if (kw === "jour") return { res: "✅ Point du jour envoyé", info: agentJour_() };
  if (kw === "stock") return { res: "✅ Stock envoyé", info: agentStock_() };
  if (kw === "aide") return { res: "✅ Aide envoyée", info: AGENT_AIDE_ };
  if (kw === "argent") { var ag = agentArgent_(body); return { res: ag, info: ag }; }
  if (kw === "cerveau") { var on = !/\boff|stop|non|arret/.test(noAcc_(body)); PropertiesService.getScriptProperties().setProperty("AGENT_CERVEAU", on ? "1" : "0"); var cv = on ? "🧠 Nouveau cerveau ALLUMÉ : je comprends tout ce que tu me dis." : "🧠 Nouveau cerveau éteint : je reviens à l'ancienne façon."; return { res: cv, info: cv }; }
  if (kw === "maj") { var mj0 = agentMaj_(body, agentPending_()); if (mj0 && mj0.skip) agentSkip_(mj0.skip); var cz0 = !mj0 ? agentCashParse_(body, false) : null; if (cz0) { var cs0 = agentCashSet_(cz0); return { res: cs0, info: cs0 }; } var r0 = mj0 ? mj0.msg : "🤔 Je n'ai rien trouvé à mettre à jour."; return { res: r0, info: r0 }; }
  if (kw === "frais") { var fs0 = agentFraisSet_(body); return { res: fs0, info: fs0 }; }
  if (/^regle/.test(kw)) { var rg = agentRegles_(); return { res: "✅ Règles listées", info: rg }; }
  if (kw === "prix") { var px = agentPrix_(body); return { res: px, info: px }; }
  if (/^liste/.test(kw)) { var li = agentListes_(); return { res: "✅ Listes vérifiées", info: li }; }
  if (kw === "sauvegarde") { var u0 = agentSauvegarde_(); return { res: "✅ Sauvegarde faite", info: "💾 Sauvegarde faite : " + u0 }; }
  if (/^relance/.test(kw)) return { res: "✅ Relances envoyées", info: agentRelance_() };
  if (kw === "modif" || /^annul/.test(kw)) { var mo = agentModif_(/^annul/.test(kw) ? body + " annulée" : body); return { res: mo.res, info: mo.msg, row: mo.row }; }
  var r;
  try { r = kw === "cmd" || kw === "commande" ? (function () { try { return agentCmd_(body); } catch (e) { if (!e.dup) throw e; var mj = agentMajCmd_(e.dup, body); if (!mj) throw e; return { res: mj, msg: mj, row: e.dup }; } })() : agentPaye_(body); }
  catch (e) { if (/^(cmd|commande)$/.test(kw) && /pas reconnu|manque le prix/i.test(String(e && e.message))) { var c = agentChat_("Crée cette commande : " + body); return { res: c.res, info: c.info, row: c.row || "" }; } throw e; } // l'IA comprend les commandes mal écrites
  return { res: r.res, info: r.msg || r.res, row: r.row || "" };
}
// Message cité (il glisse sur un message pour y répondre) : le texte du message cité, ou "".
var AGENT_CITE_ = "", AGENT_ECART_TODO_ = 0, AGENT_DRY_ = null; // AGENT_DRY_ = tableau : essai à blanc (rien envoyé, rien écrit)
function agentCite_(d) {
  var m = d.message || {}, ci = d.contextInfo || null;
  if (m.ephemeralMessage) m = m.ephemeralMessage.message || m;
  Object.keys(m).forEach(function (k) { if (!ci && m[k] && m[k].contextInfo && m[k].contextInfo.quotedMessage) ci = m[k].contextInfo; });
  var q = ci && ci.quotedMessage; if (!q) return "";
  var w = waText_(q); return w ? String(w.t || "") : "";
}
// La commande en cours d'un client (par son numéro), ou null
function agentCliRow_(tel) {
  var t = last8_(tel); if (!t) return null;
  return agentRows_().filter(function (r) { return last8_(r[6]) === t && !/^(livr|annul|echec|échec)/i.test(r[8]); }).slice(-1)[0] || null;
}
// Il répond en citant une question de Cédric sur un client (« Tu parles avec *Fils* (62 65 33 47) ») : cette question redevient la question en cours
// Carte « Livraison à faire » : une par commande confirmée, envoyée dans la discussion avec Cédric.
// Wilfried glisse la carte et dit « livré payé » : la citation (nom + numéro) dit à Cédric de quel client il s'agit.
function agentCarte_(r) {
  var nm = cli_(r) || "Client", tel = last8_(r[6]), p = prix_(r);
  return "📦 *Livraison à faire*\n*" + nm + "*" + (tel ? " (" + telTxt_(tel) + ")" : "") + "\n" + r[1] + (Number(r[2]) > 1 ? " x" + r[2] : "") + (p ? " · " + p.toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ") + " F" : "") +
    (r[5] ? "\n📍 " + r[5] : "") + (r[7] ? " · 📅 " + jourDit_(r) : "") + "\n\n↩️ Quand c'est fait, glisse ce message et dis-moi « livré payé » (ou ce qui s'est passé).";
}
function agentCartes_() {
  if (AGENT_DRY_) return;
  var pr = PropertiesService.getScriptProperties(), o = null;
  try { o = JSON.parse(pr.getProperty("AGENT_CARTES") || "null"); } catch (e) {}
  var rows = agentRows_().filter(function (r) { return /^(confirm|en cours|en livr|a livrer|à livrer|exp)/i.test(r[8]) && !iaWait_(r) && last8_(r[6]); });
  var key = function (r) { return r.row + ":" + last8_(r[6]); };
  if (!o) { // première fois : seulement les commandes des 3 derniers jours (5 au plus), pas tout l'historique
    var lim = Date.now() - 3 * 86400000;
    var recent = rows.filter(function (r) { var d = new Date(String(r[0]).replace(" ", "T")); return !isNaN(d) && d.getTime() > lim; }).slice(-5);
    o = { k: rows.filter(function (r) { return recent.indexOf(r) < 0; }).map(key) };
    rows = recent;
  } else rows = rows.filter(function (r) { return o.k.indexOf(key(r)) < 0; });
  rows.slice(0, 5).forEach(function (r) { agentReply_(agentCarte_(r)); o.k.push(key(r)); });
  o.k = o.k.slice(-300); pr.setProperty("AGENT_CARTES", JSON.stringify(o));
}
// ---------- Tunnel chat → Cédric (12/12, choix de Wilfried : A + B + C) ----------
// A. Commande du tunnel : Cédric prévient tout de suite (produit, quartier, jour, prix, lien). Wilfried appelle puis dit « confirmée », « injoignable » ou « annulée ».
//    Confirmée → elle part dans les cartes « 📦 Livraison à faire ». Pas de réponse → pas de rappel : elle revient dans la liste groupée du matin.
// B. Numéro laissé sans commander : alerte 2 min après (le temps de voir s'il finit), avec un message de relance prêt.
// C. Chiffres du tunnel du jour dans les points 12 h / 15 h / 17 h / 20 h (agentTunnelChiffres_).
// Vérifié à chaque message WhatsApp reçu (le client écrit juste après sa commande) et toutes les 5 min (déclencheur agentTunnel).
var TUN_ATTENTE_MIN_ = 2; // minutes avant d'alerter pour un numéro laissé sans commander
function agentTunnel() { try { agentTunnelChk_(true); } catch (e) {} try { jourJ_(); } catch (e) {} try { suiviJour_(); } catch (e) {} try { livTick_(); } catch (e) {} try { pushInsist_(); } catch (e) {} try { comTick_(); } catch (e) {} try { bilan21_(); } catch (e) {} try { toutNoterTick_(); } catch (e) {} }
function installerTunnel() { // à lancer UNE fois depuis l'éditeur (ou tout seul au premier tour)
  if (ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === "agentTunnel"; })) return "déjà installé";
  ScriptApp.newTrigger("agentTunnel").timeBased().everyMinutes(5).create(); return "installé : toutes les 5 min";
}
function agentTunnelRows_(nb) { // les dernières lignes de Commandes venues d'un tunnel (colonne M « Session » remplie, Source vide ou « Tunnel »)
  var cm = ss_().getSheetByName("Commandes"), n = cm.getLastRow(); if (n < 2) return [];
  var from = Math.max(2, n - (nb || 80) + 1), v = cm.getRange(from, 1, n - from + 1, 26).getValues(), dv = cm.getRange(from, 1, n - from + 1, 26).getDisplayValues();
  return dv.map(function (r, i) { r.row = from + i; r.at = v[i][0] instanceof Date ? v[i][0].getTime() : new Date(String(r[0]).replace(" ", "T")).getTime() || 0; return r; })
    .filter(function (r) { return r[12] && !/^MANUEL/i.test(r[12]) && (!r[21] || /tunnel/i.test(r[21])) && last8_(r[6]); });
}
// 1er message de confirmation d'une commande du tunnel (Wilfried l'envoie lui-même avec le lien) : produit, prix, quartier, jour, et une question simple
function tunConfMsg_(r) {
  var c = String(cli_(r) || "").replace(/[^A-Za-zÀ-ÿ' -]/g, "").trim(); c = c.length >= 3 && c.length <= 20 ? c.charAt(0).toUpperCase() + c.slice(1).toLowerCase() : "";
  var p = prix_(r), q = Number(r[2]) > 1 ? r[2] + " " : "", lieu = String(r[5] || r[4] || "").trim(), j = String(r[7] || "").trim();
  return "Bonjour" + (c ? " " + c : "") + " 👋 C'est WillShop.\nOn a bien reçu ta commande sur notre page 🙏\n\n🛍️ " + q + r[1] + (p ? " · " + fmtF_(p) : "") +
    (lieu ? "\n📍 " + lieu : "") + (j ? "\n📅 " + j : "") + "\n\nTu paies à la livraison. Tu confirmes ? On te livre à quelle heure ? 🛵";
}
// Cédric ENVOIE lui-même ce 1er message au client, depuis sa puce (choix de Wilfried, 15/12). Une seule fois par commande, rien d'autre.
// api/agent.js n'accepte ce numéro que s'il est marqué ici (cache tunok_, 10 min). La réponse du client est transmise au boss (tunCliRep_).
function tunConfEnvoi_(r, tel, conf) {
  if (AGENT_DRY_) { AGENT_DRY_.push("[→ client] " + conf); return true; }
  var t8 = last8_(tel); if (!t8) return false;
  CacheService.getScriptCache().put("tunok_" + t8, "1", 600);
  var u = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true, payload: JSON.stringify({ k: waKey_(), to: "226" + t8, text: conf }) });
  var ok = u.getResponseCode() === 200;
  agentLog_("🛒 Confirmation envoyée", t8 + " L" + r.row, ok ? conf : "échec " + u.getResponseCode() + " " + u.getContentText().slice(0, 200));
  if (ok) { var pr = PropertiesService.getScriptProperties(), m = {}; try { m = JSON.parse(pr.getProperty("TUN_CLI") || "{}"); } catch (e) {}
    m[t8] = { row: r.row, at: Date.now(), nom: cli_(r) || "" }; Object.keys(m).forEach(function (k) { if (Date.now() - m[k].at > 3 * 86400000) delete m[k]; }); pr.setProperty("TUN_CLI", JSON.stringify(m)); }
  if (!ok && /noWa"\s*:\s*true/.test(u.getContentText())) TUN_NOWA_[t8] = 1;
  return ok;
}
var TUN_NOWA_ = {};
// Test (éditeur Apps Script) : ce numéro a-t-il WhatsApp ? Rien n'est envoyé.
function testNumeroWhatsApp() { var t8 = "76433278"; CacheService.getScriptCache().put("tunok_" + t8, "1", 600);
  var u = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true, payload: JSON.stringify({ k: waKey_(), to: "226" + t8, check: 1 }) });
  Logger.log(u.getResponseCode() + " " + u.getContentText()); return u.getContentText(); }
// Un client du tunnel répond sur la puce de Cédric → transmis au boss avec le lien pour lui répondre. true = traité.
function tunCliRep_(d, t8) {
  var m = {}; try { m = JSON.parse(PropertiesService.getScriptProperties().getProperty("TUN_CLI") || "{}"); } catch (e) {}
  var c = m[t8]; if (!c || Date.now() - c.at > 3 * 86400000) return false;
  var x = waText_(d.message); if (!x) return true;
  var t = x.k === "audio" ? "🎤 Vocal (écoute-le sur la puce de Cédric)" : String(x.t || "");
  agentReply_("💬 *" + (c.nom || telTxt_(t8)) + "* (commande du tunnel) a répondu à Cédric :\n« " + t.slice(0, 500) + " »\n👉 " + waLink_(t8, "n", c.nom, "") + "\n\nDis-moi : *confirmée*, *injoignable* ou *annulée*.");
  agentLog_("🛒 Réponse client", t8 + " L" + c.row, t.slice(0, 500));
  return true;
}
function agentTunnelChk_(force) {
  if (AGENT_DRY_) return;
  var c = CacheService.getScriptCache(); if (!force && c.get("tun_chk")) return; c.put("tun_chk", "1", 40);
  var h = Number(Utilities.formatDate(new Date(), "GMT", "H")); if (h < 7 || h >= 22) return; // la nuit : on garde pour 7 h
  var lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return;
  try {
    var pr = PropertiesService.getScriptProperties(), o = null, now = Date.now(), M = 60000;
    try { o = JSON.parse(pr.getProperty("AGENT_TUN") || "null"); } catch (e) {}
    var rows = agentTunnelRows_(80);
    if (!o) { o = { c: {}, p: {} }; rows.forEach(function (r) { if (now - r.at > 30 * M) { o.c[r.row] = [now, 9]; o.p[r.row] = 1; } }); } // 1re fois : pas tout l'historique
    var nm = function (r) { return cli_(r) || "Client du tunnel"; };
    var info = function (r) { var p = prix_(r); return r[1] + (Number(r[2]) > 1 ? " x" + r[2] : "") + (p ? " · " + fmtF_(p) : "") + (r[5] ? "\n📍 " + r[5] : r[4] ? "\n📍 " + r[4] : "") + (r[7] ? " · 📅 " + jourDit_(r) : ""); };
    var envoye = 0;
    rows.forEach(function (r) {
      if (envoye >= 3 || now - r.at > 12 * 3600000) return;
      var tel = last8_(r[6]), st = String(r[8]);
      if (/^nouv/i.test(st)) { // ----- A. commande du tunnel -----
        if (o.c[r.row]) return; // 24/12 : un seul message par commande, la suite est dans la liste du matin
        var conf = tunConfMsg_(r), txt = "🛒 *Nouvelle commande du tunnel !*\n*" + nm(r) + "* (" + telTxt_(tel) + ")\n" + info(r) +
          (tunConfEnvoi_(r, tel, conf) ? "\n\n✅ Je lui ai envoyé le message de confirmation depuis mon numéro. Je te transmets sa réponse." : (TUN_NOWA_[tel] ? "\n\n⚠️ *Ce numéro n'a pas WhatsApp* : appelle-le directement." : "\n\n✍️ *1er message (pas pu l'envoyer, envoie-le toi) :*\n" + conf + "\n👉 " + lienCourt_(tel, conf))) +
          (agentWaitOn_() ? "\n\n📞 Appelle si besoin, puis dis-moi : *confirmée*, *injoignable* ou *annulée*." : "\n\n📞 Appelle si besoin, puis réponds au sondage 👇");
        pushBoss_("🛒 Nouvelle commande du tunnel !", nm(r) + " · " + info(r).replace(/\n/g, " · "), "tun" + r.row, "/?row=" + r.row); // 19/12 : le clic ouvre la commande
        try { pushCom_("🛒 Nouvelle commande !", nm(r) + " · " + info(r).replace(/\n/g, " · "), "tun" + r.row, "/?row=" + r.row); } catch (e) {}
        agentReply0_(txt); envoye++; o.c[r.row] = [now, 1]; o.p[r.row] = 1; agentSkip_("call" + r.row); // la question « Tu as eu … ? » ferait doublon : c'est le rappel du tunnel qui s'en charge
        if (!agentWaitOn_()) { var pq = agentPending_(), q = { key: "tun" + r.row, row: r.row, at: now, cli: { t: tel, who: nm(r) }, t: txt,
          o: [{ l: "Confirmée", a: { row: r.row, statut: "Confirmée" } }, { l: "Injoignable", a: { row: r.row, statut: "Injoignable" } }, { l: "Annulée", a: { row: r.row, statut: "Annulée" } }, { l: "Pas encore appelé", a: { say: "👌 Je te la rappelle dans 1 h." } }, { l: "Autre : j'écris une note ✍️", a: { wait: "note", x: { row: r.row, who: nm(r) }, say: "✍️ Écris ta note pour la commande de " + nm(r) + ". Je l'ajoute sur la commande." } }] };
          if (pq && !/^tun/.test(pq.key)) q.prev = pq; pr.setProperty("AGENT_Q", JSON.stringify(q));
          if (!agentSondage_(nm(r) + " · " + r[1] + " 👉 c'est confirmé ?", q.o.map(function (x, k) { return (k + 1) + ". " + x.l; }))) agentReply0_("Réponds : 1 confirmée · 2 injoignable · 3 annulée · 4 pas encore appelé · 5 autre (note)"); } // sondage (choix de Wilfried, 15/12) ; le vote = le chiffre
        agentLog_("🛒 Tunnel", "Commande L" + r.row + " " + r[1] + " " + tel, txt);
      } else if (/^prosp/i.test(st) && !o.p[r.row] && now - r.at >= TUN_ATTENTE_MIN_ * M) { // ----- B. numéro laissé sans commander -----
        var tx2 = "📲 *Numéro laissé sans commander*\n*" + nm(r) + "* (" + telTxt_(tel) + ")\n" + info(r) + "\nIl s'est arrêté avant « Commander », il y a " + Math.round((now - r.at) / M) + " min." +
          "\n👉 " + waLink_(tel, "t", cli_(r), r[1]) + "\n\n🔥 Écris-lui vite, le message est déjà prêt.";
        // Cédric ralentit sur WhatsApp (16/12) : si l'app sonne, le numéro laissé arrive seulement en notification
        if (!pushBoss_("📲 Numéro laissé sans commander", nm(r) + " · " + info(r).replace(/\n/g, " · ") + " · il y a " + Math.round((now - r.at) / M) + " min. Touche ici : le message est prêt.", "pro" + r.row, waLink_(tel, "t", cli_(r), r[1]))) agentReply_(tx2); else if (bossApp_()) filCedric_("Cédric", tx2);
        envoye++; o.p[r.row] = 1; agentLog_("📲 Tunnel", "Prospect L" + r.row + " " + r[1] + " " + tel, tx2);
      }
    });
    var keep = {}; rows.forEach(function (r) { keep[r.row] = 1; }); // on oublie les vieilles lignes
    Object.keys(o.c).forEach(function (k) { if (!keep[k]) delete o.c[k]; }); Object.keys(o.p).forEach(function (k) { if (!keep[k]) delete o.p[k]; });
    pr.setProperty("AGENT_TUN", JSON.stringify(o));
  } finally { lock.releaseLock(); }
}
// Point tunnel toutes les 2 h (10, 12, 14, 16, 18 h) et bilan du soir à 20 h (demande de Wilfried, 12/12).
// Visiteurs, étape où l'on décroche le plus, numéros laissés sans arriver sur WhatsApp, commandes ; le soir : ventes tunnel / WhatsApp.
var TUN_CHAINE_ = [["Arrivée", "ouvrent la page"], ["Veut le produit", "disent oui"], ["Ville", "choisissent la ville"], ["Quartier", "donnent le quartier"], ["Jour", "choisissent le jour"], ["Numéro donné", "laissent leur numéro"], ["Commande", "appuient sur Commander"]];
var TUN_ORDRE_ = ["Arrivée", "Question", "Étape 1", "Étape 2", "Étape 3", "Étape 4", "Étape 5", "Étape 6", "Raccourci commande", "Veut le produit", "Ville", "Quartier", "Jour", "Numéro donné", "Offre vue", "Commande"];
// Un tunnel = un produit (colonne B de Visites, colonne B de Commandes). Clé courte pour regrouper « Green Mask » et « Green Mask Stick ».
function tunCle_(p) { return noAcc_(p).replace(/[^a-z0-9 ]/g, " ").trim().split(/\s+/).slice(0, 2).join(" ") || "?"; }
// Point tunnel : les chiffres de CHAQUE tunnel séparément (demande de Wilfried, 15/12)
function agentTunnelRapport_(soir) {
  var ss = ss_(), D = Utilities.formatDate(new Date(), "GMT", "yyyyMMdd"), d1 = Utilities.formatDate(new Date(), "GMT", "yyyy-MM-dd"), d2 = Utilities.formatDate(new Date(), "GMT", "dd/MM/yyyy");
  var auj = function (v) { return v instanceof Date ? Utilities.formatDate(v, "GMT", "yyyyMMdd") === D : String(v).indexOf(d1) >= 0 || String(v).indexOf(d2) >= 0; };
  var T = {}, get = function (p) { var k = tunCle_(p); return T[k] || (T[k] = { nom: String(p || "?").trim(), steps: [], rows: [], c: 0, l: 0, lf: 0 }); };
  // 1. Visiteurs et décrochage (onglet Visites : une ligne par visiteur, B = produit du tunnel, D = étape la plus avancée)
  var vs = ss.getSheetByName("Visites"), vn = vs ? vs.getLastRow() : 0, nVis = 0;
  if (vn >= 2) { var f = Math.max(2, vn - 1500); vs.getRange(f, 1, vn - f + 1, 4).getValues().forEach(function (r) { if (auj(r[0])) { get(r[1]).steps.push(TUN_ORDRE_.indexOf(String(r[3]))); nVis++; } }); }
  // 2. Numéros et commandes du tunnel ; qui a vraiment écrit sur WhatsApp aujourd'hui
  var rows = agentTunnelRows_(300).filter(function (r) { return Utilities.formatDate(new Date(r.at), "GMT", "yyyyMMdd") === D; });
  rows.forEach(function (r) { get(r[1]).rows.push(r); });
  var ecrit = {}; try { var ms = msgSheet_(), mn = ms.getLastRow(); if (mn >= 2) { var g = Math.max(2, mn - 3000); ms.getRange(g, 1, mn - g + 1, 4).getDisplayValues().forEach(function (m) { if (m[3] === "IN" && auj(m[0])) ecrit[last8_(m[1])] = 1; }); } } catch (e) {}
  var sansWa = rows.filter(function (r) { return !ecrit[last8_(r[6])]; });
  if (!nVis && !rows.length && !soir) return "";
  var court = { "Arrivée": "visiteurs", "Veut le produit": "oui", "Ville": "ville", "Quartier": "quartier", "Jour": "jour", "Numéro donné": "numéros", "Commande": "commandes" };
  var w = { t: 0, l: 0 };
  if (soir) { // ventes du jour : chaque tunnel contre WhatsApp (les autres commandes : WhatsApp direct, notées par l'IA, à la main)
    var tun = {}; agentTunnelRows_(400).forEach(function (r) { tun[r.row] = 1; });
    agentRows_().forEach(function (r) { var o = tun[r.row] ? get(r[1]) : null;
      if (auj(r[0]) && !/^(prosp|annul|promesse)/i.test(r[8]) && !iaWait_(r)) { if (o) o.c++; else w.t++; }
      if (/^livr/i.test(r[8]) && auj(r[16])) { if (o) { o.l++; o.lf += prix_(r); } else w.l++; } });
  }
  var t = soir ? "🌙 *Tunnels du jour*" : "🌐 *Tunnels " + Utilities.formatDate(new Date(), "GMT", "H") + " h*";
  Object.keys(T).sort(function (x, y) { return T[y].steps.length - T[x].steps.length; }).forEach(function (k) {
    var o = T[k]; if (!o.steps.length && !o.rows.length && !(soir && (o.c || o.l))) return;
    var reach = TUN_CHAINE_.map(function (c) { var i = TUN_ORDRE_.indexOf(c[0]); return o.steps.filter(function (s) { return s >= i; }).length; });
    var cmd = o.rows.filter(function (r) { return !/^prosp/i.test(r[8]); }).length, nNum = Math.max(reach[5], o.rows.length), v = o.steps.length;
    t += "\n\n*" + o.nom + "*\n👀 " + v + " visiteur" + (v > 1 ? "s" : "") + " → " + reach[1] + " oui → " + nNum + " numéro" + (nNum > 1 ? "s" : "") + " → *" + cmd + "* commande" + (cmd > 1 ? "s" : "") + (v ? " (" + Math.round(cmd * 100 / v) + " %)" : "");
    var pire = -1, perte = 0; for (var i = 1; i < reach.length; i++) if (reach[i - 1] - reach[i] > perte) { perte = reach[i - 1] - reach[i]; pire = i; }
    if (pire > 0) t += "\n📉 Ils décrochent avant « " + court[TUN_CHAINE_[pire][0]] + " » (" + perte + " sur " + reach[pire - 1] + ")";
    if (soir) t += "\n💰 " + o.l + " livrée" + (o.l > 1 ? "s" : "") + (o.lf ? " · " + fmtF_(o.lf) : "");
  });
  if (sansWa.length) t += "\n\n⚠️ " + sansWa.length + " pas venu" + (sansWa.length > 1 ? "s" : "") + " sur WhatsApp : " + sansWa.slice(0, 3).map(function (r) { return telTxt_(last8_(r[6])) + " (" + r[1] + ")"; }).join(", ") + (sansWa.length > 3 ? "…" : "");
  if (soir) t += "\n\n💬 WhatsApp direct : " + w.t + " commande" + (w.t > 1 ? "s" : "") + " · " + w.l + " livrée" + (w.l > 1 ? "s" : "");
  return t;
}
function agentTunnelPoint_(h) {
  if (AGENT_DRY_ || [12, 15, 18, 20].indexOf(h) < 0) return; // 16/12 : 5 rendez-vous fixes (8, 12, 15, 18, 20 h)
  var pr = PropertiesService.getScriptProperties(), cle = agentToday_() + "-" + h; if (pr.getProperty("TUN_RAP") === cle) return;
  pr.setProperty("TUN_RAP", cle); var t = agentTunnelRapport_(h === 20); if (t) { agentReply_(t); agentLog_("🌐 Tunnel", "Point " + h + " h", t); }
}
// C. « 🌐 Tunnel aujourd'hui : 40 visites · 6 numéros · 3 commandes (Green Mask 2, Kit Barbe 1) »
function agentTunnelChiffres_() {
  var ss = ss_(), d = Utilities.formatDate(new Date(), "GMT", "yyyyMMdd"), jour = function (v) { return v instanceof Date && Utilities.formatDate(v, "GMT", "yyyyMMdd") === d; };
  var T = {}, get = function (p) { var k = tunCle_(p); return T[k] || (T[k] = { nom: String(p || "?").trim(), vis: 0, num: 0, cmd: 0 }); };
  var vs = ss.getSheetByName("Visites"), vn = vs ? vs.getLastRow() : 0;
  if (vn >= 2) { var f = Math.max(2, vn - 1500); vs.getRange(f, 1, vn - f + 1, 2).getValues().forEach(function (r) { if (jour(r[0])) get(r[1]).vis++; }); }
  agentTunnelRows_(300).forEach(function (r) { if (Utilities.formatDate(new Date(r.at), "GMT", "yyyyMMdd") !== d) return; var o = get(r[1]); o.num++; if (!/^prosp/i.test(r[8])) o.cmd++; });
  var k = Object.keys(T); if (!k.length) return "🌐 Tunnels aujourd'hui : personne pour l'instant.";
  return "🌐 Tunnels aujourd'hui, CHAQUE tunnel séparé (un tunnel = un produit) :\n" + k.map(function (x) { var o = T[x];
    return "- " + o.nom + " : *" + o.vis + "* visite" + (o.vis > 1 ? "s" : "") + " · *" + o.num + "* numéro" + (o.num > 1 ? "s" : "") + " · *" + o.cmd + "* commande" + (o.cmd > 1 ? "s" : "") + (o.vis ? " · " + Math.round(o.cmd * 100 / o.vis) + " % achètent" : ""); }).join("\n");
}
function agentCiteQ_(cite) {
  var mt = String(cite).match(/\((\d{2} \d{2} \d{2} \d{2})\)/); if (!mt) return;
  var tel = mt[1].replace(/\D/g, ""), pq = agentPending_(); if (pq && pq.cli && last8_(pq.cli.t) === tel) return;
  var found = null; agentVeilleQs_(function (q) { if (!found && q.cli && last8_(q.cli.t) === tel) found = q; });
  if (!found) { var nm = (String(cite).match(/\*([^*]+)\*/) || [])[1] || telTxt_(tel); found = { key: "cite" + tel, t: "👀 " + nm + " (" + telTxt_(tel) + ")", cli: { t: tel, who: nm }, o: [{ l: "Oui", a: { say: "👍" } }, { l: "Non", a: { say: "👌" } }] }; }
  found.at = Date.now(); if (pq && !/^(veil|cite)/.test(pq.key)) found.prev = pq;
  PropertiesService.getScriptProperties().setProperty("AGENT_Q", JSON.stringify(found));
}
// « Oui, c'est une commande » : Cédric lit la discussion du client (et la pub d'origine) et propose produit · prix · quartier · jour.
// Tout est trouvé → « C'est juste ? » ; sinon il demande UNE chose qui manque. Renvoie true s'il a pris la main.
// La discussion WhatsApp d'un client (30 derniers messages), pour que le cerveau la lise lui-même.
function agentConvTel_(tel0) {
  var tel = last8_(tel0), sh = msgSheet_(), n = sh.getLastRow(); if (!tel || n < 2) return "";
  var from = Math.max(2, n - 4000), rows = sh.getRange(from, 1, n - from + 1, 8).getDisplayValues().filter(function (r) { return last8_(r[1]) === tel; }).slice(-30);
  if (!rows.length) return "";
  var pub = rows.map(function (r) { return r[7]; }).filter(String).slice(-1)[0] || "";
  return (pub ? "Pub d'origine : " + pub + "\n" : "") + rows.map(function (r) { return String(r[0]).slice(5, 16) + " " + (r[3] === "IN" ? "Client : " : "Boutique : ") + String(r[4]).slice(0, 300); }).join("\n");
}
function agentDevineData_(tel0) {
  var tel = last8_(tel0), sh = msgSheet_(), n = sh.getLastRow(); if (!tel || n < 2) return null;
  var from = Math.max(2, n - 4000), rows = sh.getRange(from, 1, n - from + 1, 8).getDisplayValues().filter(function (r) { return last8_(r[1]) === tel; }).slice(-30);
  if (!rows.length) return null;
  var pub = rows.map(function (r) { return r[7]; }).filter(String).slice(-1)[0] || "";
  var conv = (pub ? "Pub d'origine : " + pub + "\n" : "") + rows.map(function (r) { return (r[3] === "IN" ? "Client : " : "Boutique : ") + r[4]; }).join("\n");
  var cat = stockRows_().map(function (s) { return s.produit + (s.vente ? " : " + s.vente + " F" : ""); }).join(" ; ");
  var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true, payload: JSON.stringify({ k: waKey_(), devine: { conv: conv, catalogue: cat } }) });
  var j = {}; try { j = JSON.parse(r.getContentText() || "{}"); } catch (e) {}
  var x = j.data; if (!x) return null;
  var p = x.produit ? agentProd_(x.produit) : null, qte = Math.max(1, Math.round(Number(x.quantite) || 1));
  var prix = Math.round(Number(x.prix) || 0); if (!prix && p && p.vente) prix = p.vente * qte;
  var quart = String(x.quartier || "").trim(), jour = String(x.jour || "").trim();
  return { p: p, qte: qte, prix: prix, quart: quart, jour: jour };
}
function agentDevine_(wx) {
  var tel = last8_(wx.t), dv = agentDevineData_(tel); if (!dv) return false;
  var p = dv.p, qte = dv.qte, prix = dv.prix, quart = dv.quart, jour = dv.jour, who = wx.who || telTxt_(tel);
  var pre = [p ? (qte > 1 ? qte + " " : "") + p.produit : "", prix ? String(prix) : "", quart, jour].filter(String).join(" ");
  var vu = [p ? (qte > 1 ? qte + " " : "") + p.produit : "", prix ? fmtF_(prix) : "", quart ? "📍 " + quart : "", jour ? "🗓 " + jour : ""].filter(String).join(" · ");
  var pr = PropertiesService.getScriptProperties();
  if (p && quart) {
    var q = { key: "dev" + tel, t: "🛒 *" + who + "* : " + vu + "\nC'est juste ?", o: [{ l: "Oui, enregistre", a: { cmdx: { x: wx, txt: pre } } }, { l: "Non, je corrige", a: { wait: "cmd", x: wx, say: "👍 Dis-moi ce qui change." } }], at: Date.now() };
    pr.setProperty("AGENT_Q", JSON.stringify(q)); agentReply_(agentQTxt_(q)); return true;
  }
  var wx2 = JSON.parse(JSON.stringify(wx)); wx2.pre = pre;
  pr.setProperty("AGENT_WAIT", JSON.stringify({ w: "cmd", at: Date.now(), x: wx2 }));
  agentReply_((vu ? "🛒 *" + who + "* : " + vu + "\n" : "") + (!p ? "❓ Quel produit veut *" + who + "* ?" : "📍 Quel quartier pour *" + who + "* ?"));
  return true;
}
// Une question en attente est-elle PÉRIMÉE ? (déjà réglée dans le Sheet : produit et prix notés, commande livrée, annulée, validée…) → on ne la repose jamais.
function agentQPerime_(q) {
  if (!q) return true;
  try {
    var row = q.fix || q.row; if (!row || /^(deja|xtr|ec|dev)/.test(q.key)) return false;
    var r = agentRows_().filter(function (x) { return String(x.row) === String(row); })[0];
    if (!r) return true;
    if (/^(annul|echec|échec)/i.test(r[8])) return true;
    if (/^(mpp|mver)/.test(q.key) && !agentNoProd_(r[1]) && prix_(r)) return true;
    if (/^(liv|mliv|mrdl|call|mcmd|mia)/.test(q.key) && /^livr/i.test(r[8])) return true;
    if (/^mia/.test(q.key) && !iaWait_(r)) return true;
    if (/^veil/.test(q.key) && q.cli) return false;
  } catch (e) {}
  return false;
}

// ================= CERVEAU (v97) : l'IA lit chaque message libre de Wilfried, répond et agit avec des outils =================
// Garde-fous codés : rien n'est envoyé aux clients ; tout ce qui touche l'argent (caisse, dépenses, pub, paiements, annulations) est montré avant (1 Oui / 2 Non).
function agentCerveauOn_() { return PropertiesService.getScriptProperties().getProperty("AGENT_CERVEAU") === "1"; } // éteint tant que l'essai n'est pas validé (#cerveau on)
// Les cas simples restent au code (rapides, sans IA) : un chiffre de réponse, un montant attendu, bonjour, pause, point, règles…
function agentDeterministe_(txt, low) {
  low = String(low || "").trim();
  var bq = Number(PropertiesService.getScriptProperties().getProperty("AGENT_BRAINQ") || 0);
  if (bq && Date.now() - bq < 10 * 60000 && !/^\s*[1-5](️?⃣)?\s*$/.test(low)) return false; // Cédric (le cerveau) vient de lui poser une question : sa réponse (« oui 35500f ») va au cerveau, pas à une vieille question
  if (/^\s*([1-5](️?⃣)?|oui|non|ok|okay|ouais|pas encore|plus tard|c'?est fait|fait|envoye|go|vas[ -]y|pret|deja|merci)\b[\s\S]{0,14}$/i.test(low)) return true;
  if (/^\s*[1-5](️?⃣)?[\s.,;:!)\-]/.test(low)) return true; // « 1, déjà livrée » : le choix + détails
  var pr = PropertiesService.getScriptProperties(), wt = null; try { wt = JSON.parse(pr.getProperty("AGENT_WAIT") || "null"); } catch (e) {}
  if (wt && Date.now() - wt.at < 30 * 60000) {
    if (/^(caisse|clo)$/.test(wt.w) && agentCashParse_(txt, true)) return true;
    if (/^pubj?$/.test(wt.w) && agentUnMontant_(txt)) return true;
    if (/^(dep|ecdep|ecent|ecnote|stock|inv|refus|cmd)$/.test(wt.w)) return true;
  }
  var pq = agentPending_(); if (pq && /^(mcash|tenc|clocash)/.test(pq.key) && agentCashParse_(txt, true)) return true;
  if (/^(bonjour|bonsoir|salut|slt|bjr|bsr|hello|coucou|yo)\b[\s\S]{0,25}$/.test(low)) return true;
  if (/^\s*(pause|stop|on reprend|reprenons|point|fais le point|matin|coach|on travaille|je te consacre)\b/.test(low)) return true;
  if (/desormais|dorenavant|retiens (bien )?que|nouvelle regle|oublie la regle|mise au point|nouveau depart|nouveau debut/.test(low)) return true;
  try { if (low.split(/\s+/).length <= 6 && !/\bpas\b|\btu\b|pourquoi|deja|encore/.test(low) && agentDemande_(txt)) return true; } catch (e) {} // « on fait les relances » ; une plainte (« tu me parles de relance ») va au cerveau
  return false;
}
var AGENT_ARGENT_OUTILS_ = { caisse: 1, argent: 1, pub: 1, produit_ajouter: 1 }; // à confirmer (« C'est juste ? ») avant de faire
function agentCbArgent_(a) { var i = a.input || {}; return !!AGENT_ARGENT_OUTILS_[a.name] || (a.name === "commande_modifier" && (i.paiement || /annul|livr|refus/.test(i.statut || "") || Number(i.prix) > 0)) || (a.name === "commande_nouvelle" && (i.deja_livree || (i.paiement && i.paiement !== "aucun"))); }
function agentCbNom_(ligne) { try { var r = agentRows_().filter(function (x) { return String(x.row) === String(ligne); })[0]; if (!r) return "?"; var n = cli_(r); return n && !/^client\b/i.test(n) ? n : telTxt_(last8_(r[6])); } catch (e) { return "?"; } }
function agentCbTxt_(a) {
  var i = a.input || {}, P = { cash: "cash", om: "Orange Money", moov: "Moov Money" };
  if (a.name === "caisse") return "💵 En main : *" + fmtF_(i.montant) + "*" + agentCashTxt_({ om: Number(i.om) || null, cash: Number(i.cash) || null });
  if (a.name === "argent") return (i.sens === "entree" ? "➕ " : "➖ ") + i.objet + " " + fmtF_(i.montant) + (i.activite && i.activite !== "Perso" ? " · " + i.activite : "");
  if (a.name === "pub") { var cn = null; try { cn = agentCaisseNow_(); } catch (e) {} return "📣 Pub " + (i.jour === "aujourdhui" ? "d'aujourd'hui" : "d'hier") + " : " + fmtF_(i.montant) + (i.jour === "aujourdhui" && cn && !cn.app ? "\n💵 Elle sort de la caisse : " + fmtF_(cn.now) + " → *" + fmtF_(cn.now - Math.round(Number(i.montant) || 0)) + "*" : ""); }
  if (a.name === "commande_nouvelle") return "🛒 Nouvelle commande : *" + i.nom + "* · " + (Number(i.quantite) > 1 ? i.quantite + " " : "") + i.produit + (i.prix ? " · " + fmtF_(i.prix) : "") + (i.quartier ? " · 📍 " + i.quartier : "") + (i.jour ? " · 🗓 " + i.jour : "") + (i.deja_livree ? " · ✅ livrée" : "") + (i.paiement && i.paiement !== "aucun" ? " · 💰 payée " + P[i.paiement] : "");
  if (a.name === "commande_modifier") return "✏️ *" + agentCbNom_(i.ligne) + "* : " + [i.statut ? ({ confirmee: "confirmée", annulee: "annulée", livree: "livrée", en_livraison: "en livraison", reportee: "reportée" + (i.jour ? " à " + i.jour : ""), injoignable: "injoignable", prospect: "pas une commande", refusee: "refusée" })[i.statut] : "", i.paiement ? "payée " + P[i.paiement] : "", i.produit ? i.produit : "", Number(i.prix) > 0 ? fmtF_(i.prix) : "", i.quartier ? "📍 " + i.quartier : "", i.note ? "📝 " + i.note : ""].filter(String).join(" · ");
  if (a.name === "stock") return "📦 " + i.produit + (i.type === "recu" ? " : +" + i.quantite + " reçus" : " : " + i.quantite + " comptés");
  if (a.name === "prix_produit") return "🏷 " + i.produit + " : " + fmtF_(i.prix);
  if (a.name === "produit_ajouter") { var ex0 = agentProd_(i.produit); return "➕ Nouveau produit : *" + i.produit + "*" + (Number(i.prix_vente) > 0 ? " · vente " + fmtF_(i.prix_vente) : "") + (Number(i.prix_achat) > 0 ? " · achat " + fmtF_(i.prix_achat) : "") + (Number(i.stock) > 0 ? " · stock " + Math.round(i.stock) : "") + (ex0 && noAcc_(ex0.produit) === noAcc_(i.produit) ? " _(existe déjà : je mets à jour)_" : ""); }
  if (a.name === "regle") return "📘 Règle : " + i.texte;
  if (a.name === "profil") return "📒 " + i.sujet + " : " + i.texte;
  if (a.name === "rappel") return "⏰ Rappel : " + i.texte + " (" + i.quand + ")";
  return "";
}
// Exécute UNE action. Renvoie le texte du résultat.
function agentCbFait_(a) {
  var i = a.input || {}, pr = PropertiesService.getScriptProperties();
  if (a.name === "caisse") { var cn0 = null; try { cn0 = agentCaisseNow_(); } catch (e) {}
    var c = { m: Math.round(Number(i.montant) || 0), om: Number(i.om) || null, cash: Number(i.cash) || null }; var t = agentCashSet_(c);
    if (cn0 && cn0.app) return Math.abs(cn0.now - c.m) < 100 ? "👌 Ça colle avec les caisses de l'app : *" + fmtF_(cn0.now) + "*." : "🤔 Les caisses de l'app disent *" + fmtF_(cn0.now) + "*, tu me dis *" + fmtF_(c.m) + "*." + CAIS_HINT_;
    if (cn0 && !cn0.old && Math.abs(cn0.now - c.m) >= 100) pr.setProperty("AGENT_ECART_PENDING", JSON.stringify({ e: c.m - cn0.now, at: Date.now() }));
    return t; }
  if (a.name === "argent") return agentArgent_((i.sens === "entree" ? "entree " : "sortie ") + Math.round(Number(i.montant) || 0) + " " + (i.activite && i.activite !== "Perso" ? i.activite + " " : "") + i.objet).split("\n💵")[0];
  if (a.name === "pub" && i.jour === "aujourdhui" && !i._fin) { i._fin = 1; try { agentArgent_("sortie " + Math.round(Number(i.montant) || 0) + " WillShop pub Facebook"); } catch (e) {} } // la pub payée maintenant sort de la caisse
  if (a.name === "pub") { var auj = i.jour === "aujourdhui"; api("pubSet", AGENT_CRED_, { date: Utilities.formatDate(new Date(Date.now() - (auj ? 0 : 86400000)), "GMT", "dd/MM/yyyy"), montant: Math.round(Number(i.montant) || 0), campagne: "Total (agent)" }); agentSkip_(auj ? "tpub" : "mpub"); return "📣 Pub notée : " + fmtF_(i.montant); }
  if (a.name === "commande_nouvelle") { var P = { cash: "payée cash", om: "payée om", moov: "payée moov" };
    var rc = agentCmd_([i.nom || "Client", i.tel || "", (Number(i.quantite) > 1 ? i.quantite + " " : "") + i.produit + (i.prix ? " " + Math.round(i.prix) : "") + (i.quartier ? " " + i.quartier : "") + (i.jour ? " " + i.jour : "")].filter(String).join(", "));
    var t2 = rc.msg || rc.res || "✅ Commande notée";
    if (rc.row && (i.deja_livree || (i.paiement && i.paiement !== "aucun"))) { try { var dd = agentModif_("ligne " + rc.row + " " + (i.deja_livree ? "livrée " : "") + (P[i.paiement] || "")).msg; if (dd) t2 += "\n" + dd.split("\n👤")[0]; } catch (e) {} }
    if (rc.row) pr.setProperty("AGENT_LAST", JSON.stringify({ row: rc.row, at: Date.now() }));
    return t2; }
  if (a.name === "commande_modifier") { var L = i.ligne, out = [], S = { confirmee: "confirmée", annulee: "annulée", livree: "livrée", en_livraison: "en livraison", reportee: "reportée", injoignable: "injoignable", prospect: "pas une commande", refusee: "refusée" };
    if (i.produit || Number(i.prix) > 0) { try { out.push(agentFix_(L, [i.produit || "", Number(i.prix) > 0 ? Math.round(i.prix) : ""].join(" ").trim())); } catch (e) { out.push("❌ " + (e.message || e)); } }
    if (i.produit) { var pc0 = agentProd_(i.produit); if (!pc0 || noAcc_(pc0.produit) !== noAcc_(i.produit)) try { // ex. « juste l'huile du Kit Barbe » : le détail reste écrit sur la commande
      var nb0 = ss_().getSheetByName("Commandes").getRange(L, 10).getDisplayValue(); api("update", AGENT_CRED_, { row: L, patch: { note: (nb0 ? nb0 + " · " : "") + "[Changé : " + String(i.produit).slice(0, 120) + (Number(i.prix) > 0 ? " à " + Math.round(i.prix) + " F" : "") + "]" } }); out.push("📝 Noté : " + i.produit); } catch (e) {} }
    var w = [i.statut ? S[i.statut] : "", i.statut === "reportee" && i.jour ? "à " + i.jour : "", i.paiement ? "payée " + i.paiement : "", i.quartier ? "quartier " + i.quartier : "", i.note ? "note " + i.note : ""].filter(String).join(" ");
    if (w) { var mo = agentModif_("ligne " + L + " " + w); out.push((mo.msg || mo.res).split("\n👤")[0]); }
    pr.setProperty("AGENT_LAST", JSON.stringify({ row: L, at: Date.now() }));
    return out.filter(String).join("\n") || "👍"; }
  if (a.name === "stock") { var p = agentProd_(i.produit); if (!p) return "❓ Produit pas reconnu : " + i.produit;
    var r = api("stockMove", AGENT_CRED_, { produit: p.produit, qte: Math.round(Number(i.quantite) || 0), type: i.type === "recu" ? "entree" : "inventaire", note: "Agent (cerveau)" }); return "📦 " + p.produit + " : " + r.stock; }
  if (a.name === "prix_produit") return agentPrix_(i.produit + " " + Math.round(Number(i.prix) || 0));
  if (a.name === "produit_ajouter") { var nm0 = String(i.produit || "").trim().slice(0, 60); if (!nm0) return "❓ Nom du produit manquant";
    var ex1 = stockRows_().filter(function (x) { return noAcc_(x.produit) === noAcc_(nm0); })[0];
    api("stockProduct", AGENT_CRED_, { produit: ex1 ? ex1.produit : nm0, seuil: Number(i.seuil) > 0 ? i.seuil : (ex1 ? ex1.seuil : 1), achat: Number(i.prix_achat) > 0 ? i.prix_achat : (ex1 ? ex1.achat : 0), vente: Number(i.prix_vente) > 0 ? i.prix_vente : (ex1 ? ex1.vente : 0) });
    if (Number(i.stock) > 0) api("stockMove", AGENT_CRED_, { produit: ex1 ? ex1.produit : nm0, qte: Math.round(Number(i.stock)), type: "inventaire", note: "Agent : nouveau produit" });
    return (ex1 ? "✅ Mis à jour : " : "✅ Ajouté au stock : ") + nm0 + (Number(i.prix_vente) > 0 ? " · " + fmtF_(i.prix_vente) : "") + (Number(i.stock) > 0 ? " · " + Math.round(i.stock) + " en stock" : ""); }
  if (a.name === "profil") { var pf = {}; try { pf = JSON.parse(pr.getProperty("AGENT_PROFIL") || "{}"); } catch (e) {}
    pf[String(i.sujet || "divers").toLowerCase().slice(0, 30)] = String(i.texte || "").slice(0, 500); pr.setProperty("AGENT_PROFIL", JSON.stringify(pf)); return "📒 Retenu (" + i.sujet + ")"; }
  if (a.name === "rappel") { var lr0 = []; try { lr0 = JSON.parse(pr.getProperty("AGENT_RAPPELS") || "[]"); } catch (e) {}
    var mq = String(i.quand || "").match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/); if (!mq) return "❓ Je n'ai pas compris l'heure du rappel.";
    var at = Date.UTC(+mq[1], +mq[2] - 1, +mq[3], +mq[4], +mq[5]); lr0.push({ at: at, t: String(i.texte).slice(0, 300) }); pr.setProperty("AGENT_RAPPELS", JSON.stringify(lr0.slice(-50)));
    return "⏰ Je te le rappelle le " + mq[3] + "/" + mq[2] + " à " + mq[4] + "h" + mq[5] + "."; }
  if (a.name === "regle") { var lr = agentReglesList_(); lr.push(String(i.texte).slice(0, 300)); pr.setProperty("AGENT_REGLES", JSON.stringify(lr.slice(-40))); return "📘 Retenu (règle " + lr.length + ")"; }
  return "";
}
function agentCbTout_(acts) {
  var out = [];
  if (AGENT_DRY_) return acts.map(function (a) { return "[FAIT " + a.name + "] " + (agentCbTxt_(a) || JSON.stringify(a.input)); }).join("\n");
  acts.forEach(function (a) { try { var t = agentCbFait_(a); if (t) out.push(t); } catch (e) { out.push("❌ " + String(e && e.message || e).replace(/^[^\wÀ-ÿ]+/, "")); } });
  return out.join("\n");
}
// Le cerveau : contexte complet → IA (Haiku, ou Sonnet si c'est dur) → réponse + actions
function agentCerveau_(txt, vocal) {
  var t0 = Date.now(), pr = PropertiesService.getScriptProperties(), pq = agentPending_();
  var nMont = (noAcc_(txt).replace(/(\d)[\s.](?=\d{3}(?!\d))/g, "$1").match(/\d{3,7}/g) || []).length;
  var dur = (vocal && txt.length > 160) || nMont >= 3 || txt.length > 350 || /ecart|bilan|mise au point|nouveau depart/.test(noAcc_(txt));
  var msg = (AGENT_CITE_ ? "[Il répond en citant ton message : « " + AGENT_CITE_.slice(0, 400).replace(/\n/g, " ") + " »]\n" : "") + (vocal ? "[Vocal transcrit] " : "") + txt;
  var ctx = agentProfilTxt_() + agentReglesTxt_() + agentCtx_() + agentAttenteTxt_() + (pq ? "\n\nQUESTION EN ATTENTE (posée par toi) : " + pq.t.replace(/\n/g, " ") + (pq.cli ? " [client : " + pq.cli.who + ", tél " + last8_(pq.cli.t) + "]" : "") : "\n\nAucune question en attente.");
  var telQ = pq ? (pq.cli && pq.cli.t) || (pq.row ? ((agentRows_().filter(function (x) { return String(x.row) === String(pq.row); })[0] || [])[6]) : "") : "";
  if (telQ) { var cvq = ""; try { cvq = agentConvTel_(telQ); } catch (e) {} ctx += "\n\nDISCUSSION WHATSAPP AVEC LE CLIENT DE LA QUESTION EN ATTENTE (" + (pq.cli && pq.cli.who || "") + ", tél " + last8_(telQ) + ") :\n" + (cvq || "aucun message trouvé"); }
  var cat = stockRows_().map(function (s) { return s.produit + (s.vente ? " : " + s.vente + " F" : ""); }).join(" ; ");
  var t1 = Date.now();
  var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true, payload: JSON.stringify({ k: waKey_(), cerveau: { msg: msg, ctx: ctx, catalogue: cat, dur: dur } }) });
  var j = {}; try { j = JSON.parse(r.getContentText() || "{}"); } catch (e) {}
  if (r.getResponseCode() !== 200 || j.error) { agentLog_("Wilfried", txt, "🧠 erreur : " + (j.error || r.getResponseCode()) + " " + (j.detail || "")); return false; } // l'ancienne façon prend le relais
  if (AGENT_DRY_) AGENT_DRY_.push("[⏱ contexte " + Math.round((t1 - t0) / 100) / 10 + " s · IA " + Math.round((Date.now() - t1) / 100) / 10 + " s · " + (j.model || "?") + "]");
  var acts = j.actions || [], reply = String(j.reply || "").trim(), now = [], argent = [], ferme = false, quest = null, sujet = "";
  acts.forEach(function (a) {
    if (a.name === "fermer_question") ferme = true;
    else if (a.name === "question") quest = a.input || {};
    else if (a.name === "sujet") sujet = (a.input || {}).nom || "";
    else if (agentCbArgent_(a)) argent.push(a); else now.push(a);
  });
  var fait = now.length ? agentCbTout_(now) : "";
  if (ferme) { var wf = null; try { wf = JSON.parse(pr.getProperty("AGENT_WAIT") || "null"); } catch (e) {} if (wf && wf.w === "cmd") pr.deleteProperty("AGENT_WAIT"); }
  if (ferme && pq) { agentSkip_(pq.key); pr.deleteProperty("AGENT_Q"); pq = null; }
  agentLog_("Wilfried", txt, "🧠 " + (j.model || "") + " · " + (reply || "") + (acts.length ? " | " + acts.map(function (a) { return a.name; }).join(", ") : ""));
  var dire = [reply, fait].filter(String).join("\n");
  if (/\?\s*\S{0,4}\s*$|dis[ -](le[ -])?moi|confirme|redis/i.test(reply) && !argent.length && !quest) pr.setProperty("AGENT_BRAINQ", String(Date.now())); else pr.deleteProperty("AGENT_BRAINQ");
  if (argent.length) { // l'argent : on montre avant d'écrire
    var dlt = 0, cnw = null; argent.forEach(function (a) { var ii = a.input || {}, v = Math.round(Number(ii.montant) || 0); if (a.name === "argent") dlt += ii.sens === "entree" ? v : -v; });
    try { cnw = agentCaisseNow_(); } catch (e) {}
    var q = { key: "cb" + Date.now(), t: "📝 *Je note :*\n" + argent.map(agentCbTxt_).filter(String).join("\n") + (dlt && cnw && !cnw.app && !argent.some(function (a) { return a.name === "caisse"; }) ? "\n💵 Caisse : " + fmtF_(cnw.now) + " → *" + fmtF_(cnw.now + dlt) + "*" : "") + "\n\nC'est juste ?", o: [{ l: "Oui", a: { cb: argent } }, { l: "Non, je corrige", a: { say: "👍 Redis-moi ce qui change." } }], at: Date.now() };
    if (pq && !/^cb/.test(pq.key)) q.prev = pq;
    pr.setProperty("AGENT_Q", JSON.stringify(q)); if (dire && dire !== "👍") agentReply_(dire); agentReply_(agentQTxt_(q)); return true; }
  if (quest && quest.texte) {
    var ch = (quest.choix || []).filter(String).slice(0, 4), q2 = { key: "cq" + Date.now(), t: "❓ " + quest.texte, o: ch.length ? ch.map(function (c) { return { l: String(c).slice(0, 40), a: { brain: quest.texte, rep: String(c) } }; }) : [{ l: "Plus tard", a: { say: "👌" } }], at: Date.now() };
    if (pq && !/^cq/.test(pq.key)) q2.prev = pq;
    pr.setProperty("AGENT_Q", JSON.stringify(q2)); agentReply_([dire && dire !== "👍" ? dire : "", quest.texte + (ch.length ? "\n_(" + ch.join(" · ") + ")_" : "") + (agentQTel_(q2) || "")].filter(String).join("\n\n")); return true; }
  if (sujet) { if (dire && dire !== "👍") agentReply_(dire); agentFocus_(sujet); return true; }
  if (dire) agentReply_(dire); else agentReply_("👍");
  if (!acts.length) return true; // simple discussion (papoter, question) : on ne relance pas la routine de force
  if (!pq && (agentMatinOn_() || agentFocusOn_() || agentDejaQ_())) { agentAsk_(null, ""); return true; }
  var parleDe = pq && pq.cli && pq.cli.who && dire.toLowerCase().indexOf(String(pq.cli.who).toLowerCase()) >= 0 || /\?\s*\S{0,4}\s*$|dis[ -](le[ -])?moi|confirme|redis/i.test(dire); // il vient de parler de ce client, ou il attend SA réponse : on ne pose rien d'autre // il vient de parler de ce client : pas besoin de reposer la question tout de suite
  if (pq && !ferme && !parleDe && !(pq.rv && Date.now() - pq.rv < 4 * 60000) && Date.now() - (pq.at || 0) > 60000 && !agentQPerime_(pq)) { pq.at = Date.now(); pq.rv = Date.now(); pr.setProperty("AGENT_Q", JSON.stringify(pq)); agentReply_(agentDit_(pq, "", true)); }
  else if (pq && agentQPerime_(pq)) { agentSkip_(pq.key); pr.deleteProperty("AGENT_Q"); if (agentMatinOn_() || agentFocusOn_()) agentAsk_(null, ""); }
  return true;
}
// REMISE À ZÉRO du 16/12 (« repartir propre ») : à lancer UNE FOIS depuis l'éditeur (Exécuter → remiseAZero).
// Le Sheet a été vidé (copie complète : « Archive WillShop jusqu'au 16/12 » dans le Drive). Les lignes de Commandes ont bougé :
// on efface la mémoire de Cédric qui pointe vers des numéros de ligne, et on pose la nouvelle base (caisse 28 000 F).
// On GARDE les réglages : clés, puce, cerveau, règles, profil du boss, rappels, frais, notifications.
// Remise à zéro (16/12, puis 18/12 « on repart à zéro, tout »). À lancer depuis l'éditeur APRÈS avoir fait une copie du Sheet.
// Vide : commandes, journal, mouvements de stock, remises, 4 caisses, défi, idées, pub, dépenses, tâches. Stock remis à 0 (produits gardés).
// Garde : Équipe, Reglages, Stock (produits), Visites, Suivi WA, Liens, Agent, Fil Cédric, Clients Pub.
// Vide seulement les discussions WhatsApp lues (onglet Messages) : le compteur « X attendent ta réponse » repart de 0.
// Copie avant : « Archive WillShop jusqu'au 18/12 ». Les nouveaux messages continuent d'arriver normalement.
// Supprime les lignes 2+ (Google refuse de supprimer TOUTES les lignes non figées : on en ajoute une vide avant).
function viderLignes_(sh) {
  var n = sh.getLastRow(); if (n < 2) return;
  if (n >= sh.getMaxRows()) sh.insertRowAfter(n);
  sh.deleteRows(2, n - 1);
}
function viderWhatsApp() {
  var sh = msgSheet_(), n = sh.getLastRow(); viderLignes_(sh);
  try { agentSheet_().appendRow([new Date().toISOString(), "🧹 WhatsApp vidé", "Nouveau départ", (n - 1) + " messages retirés (copie : Archive WillShop jusqu'au 18/12).", "", ""]); } catch (e) {}
  Logger.log("WhatsApp vidé : " + Math.max(0, n - 1) + " messages retirés.");
  return "ok";
}
function remiseAZero() {
  var ss = ss_();
  ["Commandes", "Journal", "Mouvements", "Caisse", "Mouvements caisses", "Defi30", "Idees", "Pub", "Dépenses", "Tâches", "Messages"].forEach(function (nom) {
    var sh = ss.getSheetByName(nom); if (sh) viderLignes_(sh);
  });
  var st = ss.getSheetByName("Stock"); if (st && st.getLastRow() > 1) { var k = st.getLastRow() - 1; st.getRange(2, 2, k, 1).setValues(Array(k).fill([0])); st.getRange(2, 6, k, 1).setValue(stamp_()); }
  var pr = PropertiesService.getScriptProperties();
  ["AGENT_Q", "AGENT_WAIT", "AGENT_LAST", "AGENT_FOCUS", "AGENT_SKIP", "AGENT_ECART_PENDING", "AGENT_MATIN", "AGENT_DEJA", "AGENT_POLL",
   "AGENT_VEILLE", "AGENT_CARTES", "AGENT_TUN", "AGENT_VER", "AGENT_BRAINQ", "AGENT_LBLMISS", "AGENT_FINH", "AGENT_RELMSG",
   "LIV", "TUN_CLI", "TUN_RAP", "PUSH_DONE", "BILAN21"].forEach(function (k) { pr.deleteProperty(k); });
  pr.setProperty("AGENT_CAISSE", JSON.stringify({ m: 0, j: Utilities.formatDate(new Date(), "GMT", "dd/MM HH'h'mm"), at: Date.now(), x: [] }));
  pr.setProperty("AGENT_DEPART", String(Date.now()));
  pr.setProperty("CAIS_DEBUT", Utilities.formatDate(new Date(), "GMT", "yyyy-MM-dd"));
  try { agentSheet_().appendRow([new Date().toISOString(), "🧹 Remise à zéro", "Nouveau départ", "Tout vidé (copie : Archive WillShop jusqu'au 18/12). Caisse 0 F, stock 0, aucune commande.", "", ""]); } catch (e) {}
  Logger.log("Remise à zéro faite : tout est vide.");
  return "ok";
}
// AVANT / APRÈS de la voix de Cédric (à lancer depuis l'éditeur). Rien n'est envoyé.
function agentTestVoix() {
  var pr = PropertiesService.getScriptProperties(), K = ["AGENT_Q", "AGENT_WAIT", "AGENT_LAST", "AGENT_FOCUS", "AGENT_SKIP", "AGENT_CAISSE", "AGENT_ECART_PENDING", "AGENT_MATIN", "AGENT_CERVEAU"], snap = {};
  K.forEach(function (k) { snap[k] = pr.getProperty(k); }); pr.setProperty("AGENT_CERVEAU", "1");
  var out = [];
  try {
    AGENT_CRED_ = {}; AGENT_ME_ = team_().filter(function (m) { return m.actif && roleOf_(m.role) === "ceo"; })[0] || null;
    var V = [{ l: "Oui, il a confirmé" }, { l: "Pas encore, juste intéressé" }, { l: "Non, annule" }];
    var cas = [
      ["Question laissée de côté", { key: "veilleT", t: "🤖 L'IA pense que *Yassi ♥️shop* a commandé (11/12)\n📱 64 11 53 22\nproduit ? · prix ? · Zone 1, Ouagadougou\n💬 « D'accord sans soucis je vous ferai parvenir dès que possible »\n\nC'est une vraie commande ?", cli: { t: "22664115322", who: "Yassi ♥️shop" }, o: V }, "", true],
      ["Après une réponse", { key: "mppT", t: "📦 *Mariam Ouattara* : d'après la discussion, *Kit Minceur* à *8 500 F*.\nC'est juste ? _(sinon dis-moi le bon produit et le prix)_", o: [{ l: "Oui, c'est ça" }, { l: "Je ne sais pas encore" }] }, "✅ ✅ Commande confirmée.", false]
    ];
    var nq = null; try { nq = agentNextQ_(); } catch (e) {} if (nq) cas.push(["Prochaine question de la routine", nq, "", false]);
    cas.forEach(function (c) {
      var avant = (c[2] ? c[2] + "\n\n" : "") + (c[3] ? "↩️ On revient à ça 👇\n\n" : "") + "🤖 " + agentQTxt_(c[1]);
      var apres = agentDit_(c[1], c[2], c[3]);
      out.push("━━ " + c[0] + "\n❌ AVANT :\n" + avant + "\n\n✅ APRÈS :\n" + apres);
    });
    AGENT_DRY_ = []; pr.deleteProperty("AGENT_Q");
    agentCerveau_("franchement je suis fatigué aujourd'hui, les ventes ne bougent pas trop, tu penses quoi ?", false);
    out.push("━━ Papoter\n🗣 franchement je suis fatigué aujourd'hui, les ventes ne bougent pas trop, tu penses quoi ?\n✅ " + AGENT_DRY_.filter(function (x) { return !/^\[⏱/.test(x); }).join("\n"));
  } finally {
    AGENT_DRY_ = null; AGENT_CRED_ = null; AGENT_ME_ = null;
    K.forEach(function (k) { if (snap[k] == null) pr.deleteProperty(k); else pr.setProperty(k, snap[k]); });
  }
  Logger.log(out.join("\n\n"));
  try { agentSheet_().appendRow([new Date().toISOString(), "🧪 Essai voix", "avant/après", out.join("\n\n").slice(0, 45000), "", ""]); } catch (e) {}
  return out.join("\n\n");
}
// Mesure ce qui ralentit le contexte du cerveau (à lancer depuis l'éditeur).
function agentTestCtx() {
  AGENT_CRED_ = {}; AGENT_ME_ = team_().filter(function (m) { return m.actif && roleOf_(m.role) === "ceo"; })[0] || null;
  var out = [], f = { rows: function () { agentRows_(); }, rows2: function () { agentRows_(); }, caisse: function () { agentCaisseNow_(); }, fin: function () { agentFin_("jour"); agentFin_("semaine"); agentFin_("mois"); },
    jour: function () { agentJour_(); }, mois: function () { agentMois_(); }, stats: function () { agentStats_(); }, stock: function () { agentStock_(); }, discus: function () { agentDiscus_(); }, tout: function () { agentCtx_(); } };
  try { for (var k in f) { var t0 = Date.now(), e = ""; try { f[k](); } catch (x) { e = " ❌ " + x; } out.push(k + " : " + (Date.now() - t0) + " ms" + e); } }
  finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
  Logger.log(out.join("\n")); return out.join("\n");
}
// ESSAI À BLANC du cerveau sur les conversations ratées du 11/12. À lancer depuis l'éditeur (Exécuter → agentTestCerveau), lire le journal.
// Rien n'est envoyé sur WhatsApp, rien n'est écrit dans le Sheet ; l'état de Cédric est remis comme avant.
function agentTestCerveau() {
  var pr = PropertiesService.getScriptProperties(), K = ["AGENT_Q", "AGENT_WAIT", "AGENT_LAST", "AGENT_FOCUS", "AGENT_SKIP", "AGENT_CAISSE", "AGENT_ECART_PENDING", "AGENT_MATIN"], snap = {};
  K.forEach(function (k) { snap[k] = pr.getProperty(k); });
  var rows = agentRows_(), trouve = function (re) { return rows.filter(function (r) { return re.test(noAcc_(cli_(r) + " " + r[9])); }).pop(); };
  var qCli = function (r, t, nom) { var q = { key: "veille" + (r ? r.row : nom), t: t.replace("X", r ? (cli_(r) || telTxt_(last8_(r[6]))) : nom), o: [{ l: "Oui" }, { l: "Non" }], at: Date.now() - 120000 };
    q.cli = { t: r ? String(r[6]) : "", who: r ? cli_(r) : nom }; if (r) q.row = r.row; return q; };
  var ouo = trouve(/ouobay/), fil = trouve(/\bfils\b/), sil = trouve(/silver/), sid = trouve(/sidikidoul/);
  var cas = [
    ["ouobay81 : détail en phrase", qCli(ouo, "👀 X : c'est une commande ?", "ouobay81"), "Oui lui il a commandé green mask il a payé par orange money"],
    ["ouobay81 : déjà répondu", qCli(ouo, "📦 X : quel produit et quel prix ?", "ouobay81"), "je t'ai déjà dit green mask 3500 il a payé"],
    ["Fils : annulation mal écrite", qCli(fil, "📦 X : livrée ?", "Fils"), "Commande anuller"],
    ["Silver : produit + prix", qCli(sil, "📦 X : quel produit et quel prix ?", "Silver"), "kit barbe 6500 à Tampouy demain"],
    ["sidikidoul : vérifier d'abord", qCli(sid, "📦 X : quel produit et quel prix ?", "sidikidoulcom"), "regarde dans la discussion toi même"],
    ["Caisse en phrase", { key: "mcash", t: "💵 Combien tu as en main maintenant ?", o: [{ l: "Je te dis" }], at: Date.now() - 120000 }, "J'ai en tout 23.650f dont 22900f en orange money et 750f en cash"],
    ["Vocal dépenses", null, "[vocal] bon aujourd'hui j'ai pris essence 1000 francs, j'ai payé le crédit 500 et j'ai donné 2000 au livreur pour son transport"],
    ["Question chiffres", null, "combien de clients attendent leur livraison ?"],
    ["Paiement après caisse", null, "Awa a payé 3500 par orange money"],
    ["Bavardage", null, "Cédric tu es là ? ça va ?"]
  ];
  var out = [];
  try {
    cas.forEach(function (c) {
      K.forEach(function (k) { if (snap[k] == null) pr.deleteProperty(k); else pr.setProperty(k, snap[k]); });
      if (c[1]) pr.setProperty("AGENT_Q", JSON.stringify(c[1])); else pr.deleteProperty("AGENT_Q");
      AGENT_DRY_ = []; AGENT_CRED_ = {}; AGENT_ME_ = team_().filter(function (m) { return m.actif && roleOf_(m.role) === "ceo"; })[0] || null; AGENT_CITE_ = "";
      var ok, err = "";
      try { ok = agentCerveau_(c[2].replace(/^\[vocal\] /, ""), /^\[vocal\]/.test(c[2])); } catch (e) { err = String(e && e.message || e); }
      out.push("━━ " + c[0] + (c[1] ? "\n❓ Question en attente : " + c[1].t : "") + "\n🗣 Wilfried : " + c[2] + "\n" + (err ? "❌ " + err : ok === false ? "❌ cerveau injoignable" : AGENT_DRY_.map(function (t) { return "🤖 " + t; }).join("\n")));
    });
  } finally {
    AGENT_DRY_ = null; AGENT_CRED_ = null; AGENT_ME_ = null;
    K.forEach(function (k) { if (snap[k] == null) pr.deleteProperty(k); else pr.setProperty(k, snap[k]); });
  }
  Logger.log(out.join("\n\n"));
  try { agentSheet_().appendRow([new Date().toISOString(), "🧪 Essai cerveau", "10 cas", out.join("\n\n").slice(0, 45000), "", ""]); } catch (e) {}
  return out.join("\n\n");
}
// Deux messages envoyés vite (« lui il a commandé… » puis « green mask il a payé… ») : on les traite L'UN APRÈS L'AUTRE, sinon le 2e ne voit pas ce que le 1er a fait.
function agentUnParUn_(fn) {
  var c = CacheService.getScriptCache(), t0 = Date.now();
  while (c.get("ag_busy") && Date.now() - t0 < 45000) Utilities.sleep(700);
  c.put("ag_busy", "1", 60);
  try { fn(); } finally { c.remove("ag_busy"); }
}
// Puce de Cédric (instance Evolution « cedric ») : le boss écrit à Cédric comme à une personne. Pour l'instant, seuls les messages du boss sont traités.
var AGENT_SRC_ = "";
function waCedric_(body) {
  var pr = PropertiesService.getScriptProperties();
  var me = last8_(String(body.sender || "").split("@")[0].split(":")[0]);
  if (me && pr.getProperty("CEDRIC_TEL") !== me) pr.setProperty("CEDRIC_TEL", me);
  var boss = pr.getProperty("WA_OWNER") || "";
  var list = body.data && body.data.messages ? body.data.messages : (Array.isArray(body.data) ? body.data : [body.data]);
  var c = CacheService.getScriptCache(), n = 0;
  list.forEach(function (d) {
    if (!d || !d.key || d.key.fromMe) return;
    var jid = String(d.key.remoteJid || "");
    if (!/@(s\.whatsapp\.net|lid)$/.test(jid)) return;
    if (/@lid$/.test(jid)) jid = String(d.key.remoteJidAlt || d.key.senderPn || d.senderPn || "");
    var s8 = last8_(jid.split("@")[0].split(":")[0]);
    var id = String(d.key.id || "");
    if (!boss || s8 !== boss) { // le livreur (rôle Livreur dans Équipe) : ses réponses aux sondages et le montant pris. Personne d'autre.
      if (id && c.get("cd_" + id)) return;
      var lv = s8 ? livreurDe_(s8) : null;
      if (!lv) { if (s8) { if (id) c.put("cd_" + id, "1", 21600); try { tunCliRep_(d, s8); } catch (e) {} } return; } // client du tunnel qui répond à Cédric
      if (id) c.put("cd_" + id, "1", 21600);
      var plv = d.message && d.message.pollUpdateMessage; AGENT_SRC_ = "cedric";
      agentUnParUn_(function () { try { if (plv) livVote_(plv, d, lv); else livMsg_(d, lv); } catch (e) { agentLog_("🛵 Livreur", "erreur", String(e && e.message || e)); } }); return; }
    if (id && c.get("cd_" + id)) return;
    if (id) c.put("cd_" + id, "1", 21600);
    d._boss = true; AGENT_SRC_ = "cedric"; n++;
    try { if (livBoss_(d)) return; } catch (e) { agentLog_("🛵 Dépôt", "erreur", String(e && e.message || e)); }
    var pu = d.message && d.message.pollUpdateMessage; // vote à un sondage de Cédric
    if (pu) { try { agentSondageVote_(pu, d, boss); } catch (e) { agentLog_("🗳️ Sondage", "erreur", String(e && e.message || e)); } return; }
    var tx = waText_(d.message);
    if (tx && /^\s*(test\s+)?sondage\s*$/i.test(noAcc_(tx.t))) { agentSondage_("Test 🗳️ Tu vois bien ce sondage ? Touche une réponse.", ["Oui, je le vois ✅", "Non, ça bloque ❌", "Je teste encore 🔄"], true); return; }
    if (tx && tx.t && bossApp_()) filCedric_("Moi", tx.t); // écrit sur WhatsApp : visible aussi dans le fil de l'app
    agentUnParUn_(function () { agentMsg_(d, "moi", boss); try { agentCartes_(); } catch (e) {} });
  });
  return { ok: true, cedric: n };
}
// ---------- Livreur (15/12) : Cédric envoie les commandes au livreur, demande « livré ? » par sondage, prévient le boss, bilan du soir ----------
// Le livreur = membre de l'onglet Équipe avec le rôle « Livreur », actif, numéro rempli. Il ne voit JAMAIS la caisse ni les chiffres de la boutique.
// Liste du matin à 8 h (par quartier), chaque commande confirmée envoyée tout de suite (8 h à 20 h), bilan à 20 h. Payé 1 000 F par livraison, remise le soir par Orange Money.
// État dans la propriété LIV : s = commandes suivies {row: {d: 1er jour envoyé, r: jour de la dernière réponse, x: dernière réponse, m: montant pris, ok: jour livré}},
// p = sondages {id: row}, w = montant attendu {tel8: {row, at}}, k = lignes déjà vues, b = remise du soir attendue par le boss.
var LIV_PAIE_ = 1000;
var LIV_CHOIX_ = ["1. Livré ✅", "2. Pas livré ❌", "3. Reporté 📅", "4. Annulé 🚫"];
function livreurs_() { try { return team_().filter(function (m) { return roleOf_(m.role) === "driver" && m.actif && last8_(m.tel); }); } catch (e) { return []; } }
function livreurDe_(t8) { return livreurs_().filter(function (m) { return last8_(m.tel) === t8; })[0] || null; }
function livGet_() { var o = null; try { o = JSON.parse(PropertiesService.getScriptProperties().getProperty("LIV") || "null"); } catch (e) {} return o || { s: {}, p: {}, w: {}, k: {} }; }
function livSet_(o) {
  var ids = Object.keys(o.p || {}); if (ids.length > 60) ids.slice(0, ids.length - 60).forEach(function (i) { delete o.p[i]; });
  var ks = Object.keys(o.k || {}); if (ks.length > 400) ks.sort(function (a, b) { return a - b; }).slice(0, ks.length - 400).forEach(function (i) { delete o.k[i]; });
  PropertiesService.getScriptProperties().setProperty("LIV", JSON.stringify(o));
}
// Envoi au livreur depuis la puce de Cédric (api/agent.js vérifie que le numéro est bien un livreur de l'Équipe). poll → renvoie l'id du sondage.
function livEnvoi_(tel, text, poll) {
  if (AGENT_DRY_) { AGENT_DRY_.push("[→ livreur] " + (text || poll.name)); return poll ? "essai" + Math.random() : true; }
  var p = { k: waKey_(), to: "226" + last8_(tel) }; if (poll) p.poll = poll; else p.text = AGENT_MARK_ + String(text).slice(0, 3500);
  var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true, payload: JSON.stringify(p) });
  var ok = r.getResponseCode() === 200, j = {}; try { j = JSON.parse(r.getContentText() || "{}"); } catch (e) {}
  if (!ok) agentLog_("🛵 Livreur", String(text || poll.name).slice(0, 200), "échec " + r.getResponseCode() + " " + r.getContentText().slice(0, 200));
  try { livPush_(tel, poll ? poll.name + "\n" + (poll.values || []).join(" · ") : text); } catch (e) {}
  return poll ? (ok ? String(j.id || "") || "?" : "") : ok;
}
// Mise à jour d'une commande au nom de quelqu'un (le livreur : seulement statut, note, jour ; le boss : tout)
function livApi_(me, row, patch) { var c0 = AGENT_CRED_, m0 = AGENT_ME_; AGENT_CRED_ = {}; AGENT_ME_ = me; try { return api("update", AGENT_CRED_, { row: row, patch: patch }); } finally { AGENT_CRED_ = c0; AGENT_ME_ = m0; } }
function livBossMe_() { return team_().filter(function (m) { return m.actif && roleOf_(m.role) === "ceo"; })[0] || { nom: "Cédric", role: "Direction" }; }
// Commandes à livrer : confirmées / en livraison / reportées, à Ouaga (les expéditions par car ne passent pas par le livreur)
function livAFaire_(r, nom) {
  var m = String(r[0]).match(/(\d{4})-(\d{2})-(\d{2})|(\d{2})\/(\d{2})\/(\d{4})/), t = m ? (m[1] ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : Date.UTC(+m[6], +m[5] - 1, +m[4])) : 0;
  if (t && Date.now() - t > 14 * 86400000) return false; // plus de 2 semaines : vieille commande, pas pour le livreur
  return /^(confirm|en livraison|reprogramm|report)/i.test(r[8]) && !/\[Expédiée/.test(r[9]) && !(r[4] && !/ouaga/i.test(r[4])) && last8_(r[6]) && (!r[14] || r[14] === nom);
}
// Commandes suivies par le livreur : Cédric ne demande plus au boss « livrée ? » / « payée ? » (c'est le livreur qui répond, et le dépôt du soir paie)
function livLignes_(all) { var n = {}, o = {}; livreurs_().forEach(function (m) { n[m.nom] = 1; }); (all || []).forEach(function (r) { if (r[14] && n[r[14]] && !r[18]) o[r.row] = 1; }); return o; }
function livQ_(key, LV) { var m = String(key || "").match(/^(m?liv|m?pay)(\d+)$/); return !!(m && LV[m[2]]); }
function livNom_(r) { var n = cli_(r); return n && !/^client\b/i.test(n) ? n : "Client " + telTxt_(last8_(r[6])).slice(-5); }
function livCarte_(r, mention) {
  var p = prix_(r);
  return "📦 *" + livNom_(r) + "* · 📞 " + telTxt_(last8_(r[6])) + "\n🛍️ " + r[1] + (Number(r[2]) > 1 ? " x" + r[2] : "") + (p ? " · 💰 *" + fmtF_(p) + "* à prendre" : "") +
    "\n📍 " + (r[5] || r[4] || "quartier ?") + (r[7] ? " · 📅 " + jourDit_(r) : "") + (mention ? "\n" + mention : "");
}
function livSondage_(o, liv, r) {
  var id = livEnvoi_(liv.tel, null, { name: (livNom_(r) + " · " + r[1]).slice(0, 200) + " 👉 c'est livré ?", values: LIV_CHOIX_ });
  if (id) o.p[id] = r.row; return !!id;
}
// Toutes les 5 min (et à chaque message reçu) : nouvelles commandes confirmées → au livreur ; 8 h liste du matin ; 20 h bilan
// ---------- Jour J (15/12) : chaque commande avec un jour (« demain », « jeudi », « 22/12 ») est rappelée au boss CE jour-là, à 8 h ----------
function cmdJourTs_(r) { // minuit (UTC = Ouaga) du jour de livraison prévu ; 0 si pas de jour
  var j = String(r[7] || ""); if (!j.trim()) return 0;
  var m = String(r[0]).match(/(\d{4})-(\d{2})-(\d{2})|(\d{2})\/(\d{2})\/(\d{4})/); if (!m) return 0;
  var iso = m[1] ? m[1] + "-" + m[2] + "-" + m[3] : m[6] + "-" + m[5] + "-" + m[4];
  var dm = j.match(/\b([0-3]?\d)\s*\/\s*([01]?\d)\b/); // « mardi 22/12 » : la date écrite d'abord
  if (dm) { var y = +iso.slice(0, 4), t = Date.UTC(y, +dm[2] - 1, +dm[1]), c0 = Date.UTC(y, +iso.slice(5, 7) - 1, +iso.slice(8, 10)); if (t < c0 - 86400000) t = Date.UTC(y + 1, +dm[2] - 1, +dm[1]); return t; }
  // 24/12 : le jour (« demain matin », « dimanche après-midi ») passe avant « matin / après-midi »
  var t2 = noAcc_(j).toLowerCase(), c = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  if (/apres.?demain/.test(t2)) return c + 2 * 86400000;
  if (/\bdemain\b/.test(t2)) return c + 86400000;
  var js = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
  for (var i = 0; i < 7; i++) if (new RegExp("\\b" + js[i] + "\\b").test(t2)) return c + ((i - new Date(c).getUTCDay() + 7) % 7) * 86400000; // comme dans l'app
  if (/aujourd|ce soir|apres.?midi|matin|maintenant/.test(t2)) return c;
  return agentRdvDate_(j, iso);
}
function jourDit_(r) { // « jeudi 24/12, le soir » au lieu du mot choisi le jour de la commande (« aujourd'hui », « demain »)
  var j = String(r[7] || "").trim(), t = j ? cmdJourTs_(r) : 0; if (!t) return j;
  var d = new Date(t), m = noAcc_(j).toLowerCase().match(/avant midi|apres.?midi|matin|soir/);
  return ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"][d.getUTCDay()] + " " + Utilities.formatDate(d, "GMT", "dd/MM") + (m ? ", " + (/apres/.test(m[0]) ? "après-midi" : m[0]) : "");
}
function jourJ_() {
  var pr = PropertiesService.getScriptProperties(), d = agentToday_(), h = Number(Utilities.formatDate(new Date(), "GMT", "H"));
  if (h < 8 || h >= 21 || pr.getProperty("JOURJ") === d) return; pr.setProperty("JOURJ", d);
  var n0 = new Date(), t0 = Date.UTC(n0.getUTCFullYear(), n0.getUTCMonth(), n0.getUTCDate()), J = 86400000, auj = [], ret = [];
  agentRows_().forEach(function (r) {
    if (!/^(confirm|en livr|reprog|report|nouv|injoign)/i.test(r[8]) || iaWait_(r)) return;
    var t = cmdJourTs_(r); if (!t) return;
    if (t === t0) auj.push(r); else if (t < t0 && t >= t0 - 7 * J) ret.push(r);
  });
  var vu = {}, unique = function (r) { var k = last8_(r[6]) + "|" + r[1]; return vu[k] ? false : (vu[k] = 1); }; // même client, même produit : une ligne
  auj = auj.filter(unique); ret = ret.filter(unique);
  if (!auj.length && !ret.length) return;
  var ligne = function (r) { var tel = last8_(r[6]), c = String(cli_(r) || "").split(" ")[0], p = prix_(r);
    var msg = "Bonjour" + (c && !/^client/i.test(c) ? " " + c : "") + " 👋 C'est WillShop.\nComme convenu, on te livre ton " + r[1] + " aujourd'hui 🛵\nTu es disponible à quelle heure ? Et tu es où exactement ?";
    return "• *" + (c && !/^client/i.test(c) ? c : telTxt_(tel)) + "* · " + r[1] + (p ? " · " + fmtF_(p) : "") + (r[5] || r[4] ? " · 📍 " + (r[5] || r[4]) : "") + (/^(nouv|injoign)/i.test(r[8]) ? " · ⚠️ pas encore confirmée" : "") + "\n  👉 " + lienCourt_(tel, msg); };
  var t = "📅 *Livraisons prévues aujourd'hui : " + auj.length + "*" + (auj.length ? "\n" + auj.slice(0, 15).map(ligne).join("\n") : "") +
    (ret.length ? "\n\n⏰ *Jour passé, pas encore livrées : " + ret.length + "*\n" + ret.slice(0, 10).map(function (r) { return ligne(r) + "\n  _(prévue " + jourDit_(r) + ")_"; }).join("\n") : "") +
    "\n\nLe lien ouvre WhatsApp avec le message prêt. Ensuite dis-moi : *livrée*, *reportée* ou *annulée*.";
  agentReply_(t); agentLog_("📅 Jour J", auj.length + " aujourd'hui, " + ret.length + " en retard", t);
}
// Le livreur ne reçoit une commande que le jour prévu (ou tout de suite si aucun jour n'est noté)
function livJourOk_(r) { var t = cmdJourTs_(r), n = new Date(); return !t || t <= Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()); }
// ---------- Suivi du jour (15/12) : fidélisation des clients livrés (J+3, J+14, J+25) + prospects du tunnel jamais venus sur WhatsApp (J1→J21) ----------
// Un message au boss à 10 h, avec le message prêt pour chaque client (il l'envoie depuis son numéro). Chaque étape n'est proposée qu'une fois (propriété FID).
var FID_SEQ_ = [3, 14, 25], TUNREL_SEQ_ = [1, 2, 3, 7, 14, 21];
function fidMsg_(step, c, p) { var bj = "Bonjour" + (c ? " " + c : "") + " 👋 C'est WillShop.\n";
  return step === 3 ? bj + "Tu as bien commencé ton " + p + " ? Tout se passe bien ? 😊" : step === 14 ? bj + "Ça donne quoi avec ton " + p + " après 2 semaines ? Dis-moi, ça m'intéresse 🙏" : bj + "Ton " + p + " doit bientôt finir. Tu veux qu'on t'en livre un autre ? 🛵"; }
function tunRelMsg_(step, c, p) { var bj = "Bonjour" + (c ? " " + c : "") + " 👋 C'est WillShop.\n";
  return step <= 3 ? bj + "Tu as laissé ton numéro sur notre page pour le " + p + " 😊\nTu veux qu'on te le livre ? Tu paies à la livraison 🛵" : step <= 7 ? bj + "Je reviens vers toi pour le " + p + " 😊 Tu es toujours intéressé(e) ? On peut te livrer aujourd'hui." : bj + "Petit rappel pour le " + p + " 😊 Si tu veux toujours, dis-moi juste ton quartier et on te livre 🛵"; }
function suiviJour_() {
  var pr = PropertiesService.getScriptProperties(), d = agentToday_(), h = Number(Utilities.formatDate(new Date(), "GMT", "H"));
  if (h < 8 || h >= 20 || pr.getProperty("SUIVI_J") === d) return; // 16/12 : avec le rendez-vous de 8 h pr.setProperty("SUIVI_J", d);
  var F = {}; try { F = JSON.parse(pr.getProperty("FID") || "{}"); } catch (e) {}
  var J = 86400000, n0 = new Date(), t0 = Date.UTC(n0.getUTCFullYear(), n0.getUTCMonth(), n0.getUTCDate());
  var jr = function (v) { var m = String(v || "").match(/(\d{4})-(\d{2})-(\d{2})|(\d{2})\/(\d{2})\/(\d{4})/); return m ? (m[1] ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : Date.UTC(+m[6], +m[5] - 1, +m[4])) : 0; };
  var prenom = function (r) { var c = String(cli_(r) || "").split(" ")[0]; return c && !/^client/i.test(c) ? c : ""; };
  var all = agentRows_(), fid = [], tun = [], vu = {};
  // 1. Fidélisation : livrées il y a 3, 14 ou 25 jours (une fois par client et par étape)
  all.forEach(function (r) { if (!/^livr/i.test(r[8])) return; var dl = jr(r[16]); if (!dl) return; var age = Math.round((t0 - dl) / J), tel = last8_(r[6]); if (!tel || vu[tel]) return;
    var step = FID_SEQ_.filter(function (x) { return x <= age && age <= x + 2; }).pop(), k = "f" + r.row; if (!step || (F[k] || 0) >= step) return;
    vu[tel] = 1; F[k] = step; fid.push({ r: r, step: step, tel: tel }); });
  // 2. Prospects du tunnel jamais venus sur WhatsApp (ou pas commandé) : J1, J2, J3, J7, J14, J21
  var ecrit = {}; try { var ms = msgSheet_(), mn = ms.getLastRow(); if (mn >= 2) { var g = Math.max(2, mn - 6000); ms.getRange(g, 2, mn - g + 1, 3).getDisplayValues().forEach(function (m) { if (m[2] === "IN") ecrit[last8_(m[0])] = 1; }); } } catch (e) {}
  var ouvert = {}; all.forEach(function (r) { if (/^(confirm|en livr|reprog|livr)/i.test(r[8])) ouvert[last8_(r[6])] = 1; });
  agentTunnelRows_(400).forEach(function (r) { var tel = last8_(r[6]); if (!tel || vu[tel] || ecrit[tel] || ouvert[tel] || !/^(prosp|nouv|injoign)/i.test(r[8])) return;
    var age = Math.round((t0 - Date.UTC(new Date(r.at).getUTCFullYear(), new Date(r.at).getUTCMonth(), new Date(r.at).getUTCDate())) / J);
    var step = TUNREL_SEQ_.filter(function (x) { return x <= age && age <= x + 2; }).pop(), k = "t" + r.row; if (!step || (F[k] || 0) >= step) return;
    vu[tel] = 1; F[k] = step; tun.push({ r: r, step: step, tel: tel }); });
  Object.keys(F).forEach(function (k) { if (!all.some(function (r) { return String(r.row) === k.slice(1); })) delete F[k]; });
  pr.setProperty("FID", JSON.stringify(F));
  if (!fid.length && !tun.length) return;
  var L = function (x, msg, lab) { var c = prenom(x.r); return "• *" + (c || telTxt_(x.tel)) + "* · " + x.r[1] + " · " + lab + "\n  👉 " + lienCourt_(x.tel, msg); };
  var t = "🔁 *Suivi du jour*" +
    (fid.length ? "\n\n💛 *Clients livrés (fidélisation) : " + fid.length + "*\n" + fid.slice(0, 12).map(function (x) { return L(x, fidMsg_(x.step, prenom(x.r), x.r[1]), "livré il y a " + x.step + " j"); }).join("\n") : "") +
    (tun.length ? "\n\n🌐 *Prospects du tunnel pas venus sur WhatsApp : " + tun.length + "*\n" + tun.slice(0, 12).map(function (x) { return L(x, tunRelMsg_(x.step, prenom(x.r), x.r[1]), "J" + x.step); }).join("\n") : "") +
    "\n\nChaque lien ouvre WhatsApp avec le message prêt. Si le numéro n'a pas WhatsApp, appelle.";
  agentReply_(t); agentLog_("🔁 Suivi du jour", fid.length + " fidélisation, " + tun.length + " tunnel", t);
}
var LIV_DEBUT_ = "20261216"; // Leonel commence le 16/12 (choix de Wilfried) : rien ne part au livreur avant
function livTick_() {
  if (!livreurs_().length || agentToday_() < LIV_DEBUT_) return;
  var h = Number(Utilities.formatDate(new Date(), "GMT", "H")), pr = PropertiesService.getScriptProperties(), d = agentToday_();
  var lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return;
  try {
    var o = livGet_(), first = !o.init;
    if (first) { var fr = agentFrais_(); if (!fr.ok) pr.setProperty("AGENT_FRAIS", JSON.stringify({ liv: LIV_PAIE_, exp: fr.exp })); } // 1 000 F par livraison (choix de Wilfried)
    if (h >= 8 && h < 20 && pr.getProperty("LIV_MATIN") !== d) { pr.setProperty("LIV_MATIN", d); o.init = 1; livMatin_(o); }
    else if (h >= 20 && pr.getProperty("LIV_BILAN") !== d) { pr.setProperty("LIV_BILAN", d); o.init = 1; livBilan_(o); }
    else if (h >= 8 && h < 20) livNouvelles_(o, first);
    else if (first) livNouvelles_(o, true);
    o.init = 1; livSet_(o);
  } finally { lock.releaseLock(); }
}
function livNouvelles_(o, first) {
  var liv = livreurs_()[0], n = 0, d = agentToday_();
  agentRows_().slice(-300).forEach(function (r) {
    if (!livAFaire_(r, liv.nom) || o.k[r.row] || !livJourOk_(r)) return; // jour pas encore arrivé : elle partira dans la liste de ce matin-là
    o.k[r.row] = 1; if (first || n >= 5) return; // 1re fois : rien d'ancien, tout part dans la liste de demain matin
    if (!r[14]) livApi_(livBossMe_(), r.row, { livreur: liv.nom });
    if (!livEnvoi_(liv.tel, "🛵 *Nouvelle livraison !*\n" + livCarte_(r))) return;
    livSondage_(o, liv, r); o.s[r.row] = o.s[r.row] || { d: d }; n++;
    agentReply_("🛵 Commande de *" + livNom_(r) + "* envoyée à " + liv.nom + ".");
  });
}
function livMatin_(o) {
  var d = agentToday_(), J = 86400000, hier = Utilities.formatDate(new Date(Date.now() - J), "GMT", "yyyyMMdd");
  livreurs_().forEach(function (liv, i) {
    var rows = agentRows_().filter(function (r) { return livAFaire_(r, liv.nom) && (i === 0 || r[14] === liv.nom) && livJourOk_(r); });
    if (!rows.length) { livEnvoi_(liv.tel, "☀️ Bonjour " + liv.nom.split(" ")[0] + " ! Pas de livraison pour le moment. Je t'envoie les commandes dès qu'elles arrivent 🛵"); return; }
    var q = {}, sans = [];
    rows.forEach(function (r) { var z = String(r[5] || r[4] || "Quartier ?").trim(); (q[z] = q[z] || []).push(r); });
    var t = "☀️ *Bonjour " + liv.nom.split(" ")[0] + " !* Tes livraisons d'aujourd'hui : *" + rows.length + "*\n", k = 0;
    Object.keys(q).sort().forEach(function (z) { t += "\n📍 *" + z + "*"; q[z].forEach(function (r) {
      var s = o.s[r.row], men = "";
      if (s && s.d < d && !(s.r && /^(rep)/.test(s.x || ""))) { men = s.x === "pas" ? "❌ pas livrée hier" : "⚠️ d'hier, pas encore de réponse"; if (!s.x) sans.push(livNom_(r)); }
      else if (s && s.x === "rep") men = "📅 reportée";
      t += "\n" + (++k) + ". " + livCarte_(r, men).replace(/\n/g, "\n   ");
      if (!r[14]) livApi_(livBossMe_(), r.row, { livreur: liv.nom });
      o.k[r.row] = 1; o.s[r.row] = s || { d: d }; if (/^(rep|pas)$/.test(o.s[r.row].x || "")) delete o.s[r.row].x; }); t += "\n"; });
    if (!livEnvoi_(liv.tel, t + "\nPour chaque commande, réponds au sondage 👇")) return;
    rows.forEach(function (r) { livSondage_(o, liv, r); });
    agentReply_("☀️ Liste du matin envoyée à " + liv.nom + " : *" + rows.length + "* livraison" + (rows.length > 1 ? "s" : "") + "." + (sans.length ? "\n⚠️ D'hier, sans réponse : " + sans.join(", ") + "." : ""));
  });
  var b = o.b; // remise d'hier pas encore reçue
  if (b && b.du && !b.fin) livRemiseQ_(o, "⏰ *Dépôt de " + b.liv + " pas encore reçu* (" + (b.d === hier ? "hier" : "le " + b.d.slice(6) + "/" + b.d.slice(4, 6)) + ")");
}
// Réponse du livreur à un sondage
function livVote_(pu, d, liv) {
  var sel = (pu.vote && pu.vote.selectedOptions) || [], nm = (Array.isArray(sel) ? sel : []).filter(function (x) { return typeof x === "string" && x; })[0];
  agentLog_("🛵 Vote " + liv.nom, nm || "(vide)", JSON.stringify(pu).slice(0, 300));
  if (!nm) { if (pu.vote && pu.vote.encPayload) livEnvoi_(liv.tel, "Je n'arrive pas à lire ta réponse 😕 Écris-moi : *livré*, *pas livré*, *reporté* ou *annulé* avec le nom du client."); return; }
  var o = livGet_(), pid = pu.pollCreationMessageKey && pu.pollCreationMessageKey.id, row = o.p[pid];
  if (!row) { livEnvoi_(liv.tel, "Ce sondage est ancien 🙂 Réponds à celui de la liste d'aujourd'hui."); return; }
  var k = LIV_CHOIX_.indexOf(nm) + 1 || Number((String(nm).match(/^(\d)/) || [])[1]) || 0;
  var r = agentRows_().filter(function (x) { return x.row === row; })[0]; if (!r || !k) return;
  var dd = agentToday_(), s = o.s[row] || (o.s[row] = { d: dd }), qui = liv.nom.split(" ")[0], who = "*" + livNom_(r) + "* (" + r[1] + ")", jm = Utilities.formatDate(new Date(), "GMT", "dd/MM");
  if (/^livr/i.test(r[8]) && k !== 1) { livEnvoi_(liv.tel, "👌 " + livNom_(r) + " est déjà notée livrée."); return; }
  if (k === 1) { o.w[last8_(liv.tel)] = { row: row, at: Date.now() }; livSet_(o); livEnvoi_(liv.tel, "👍 Bravo ! Tu as pris *combien* chez " + livNom_(r) + " ? Écris juste le montant (ex : " + (prix_(r) || 3500) + ")."); return; }
  if (k === 2) { s.x = "pas"; livApi_(liv, row, { note: (r[9] ? r[9] + " · " : "") + "[Pas livrée " + jm + "]" }); livEnvoi_(liv.tel, "👌 Noté. Elle revient demain matin dans ta liste. Si tu sais pourquoi, écris-le moi en 2 mots."); agentReply_("❌ " + qui + " : " + who + " pas livrée aujourd'hui."); }
  if (k === 3) { s.x = "rep"; s.r = dd; livApi_(liv, row, { statut: "Reprogrammée", jour: Utilities.formatDate(new Date(Date.now() + 86400000), "GMT", "dd/MM") }); livEnvoi_(liv.tel, "📅 Noté : reportée à demain."); agentReply_("📅 " + qui + " : " + who + " reportée à demain."); }
  if (k === 4) { delete o.s[row]; livApi_(liv, row, { statut: "Annulée", note: (r[9] ? r[9] + " · " : "") + "[Annulée par le client, dit " + qui + " " + jm + "]" }); livEnvoi_(liv.tel, "🚫 Noté : annulée."); agentReply_("🚫 " + qui + " : " + who + " a annulé."); }
  o.w[last8_(liv.tel)] = k === 2 ? { row: row, at: Date.now(), pq: 1 } : undefined; livSet_(o);
}
// Message écrit du livreur : le montant pris (après « Livré »), ou la raison d'un « pas livré »
function livMsg_(d, liv) {
  var x = waText_(d.message), t8 = last8_(liv.tel); if (!x) return;
  if (x.k !== "texte") { livEnvoi_(liv.tel, "🙏 Écris-moi plutôt en texte, je ne lis pas encore " + (x.k === "audio" ? "les vocaux" : "ce type de message") + "."); return; }
  var o = livGet_(), w = o.w[t8], txt = String(x.t || "").trim(), low = noAcc_(txt);
  agentLog_("🛵 " + liv.nom, txt.slice(0, 300), "");
  if (w && Date.now() - w.at < 12 * 3600000) {
    var r = agentRows_().filter(function (z) { return z.row === w.row; })[0];
    if (r && w.pq) { delete o.w[t8]; livSet_(o); livApi_(liv, w.row, { note: (r[9] ? r[9] + " · " : "") + "[Pas livrée : " + txt.slice(0, 80) + "]" }); livEnvoi_(liv.tel, "👍 Merci."); agentReply_("❌ " + liv.nom.split(" ")[0] + " : " + livNom_(r) + " pas livrée → « " + txt.slice(0, 120) + " »"); return; }
    var mm = txt.replace(/(\d)[\s.](?=\d{3}\b)/g, "$1").match(/\b(\d{3,6})\b/);
    if (r && mm) {
      var m = Number(mm[1]), p = prix_(r), s = o.s[w.row] || (o.s[w.row] = { d: agentToday_() }); delete o.w[t8];
      s.x = "livre"; s.ok = agentToday_(); s.m = m; s.r = s.ok; livSet_(o);
      livApi_(liv, w.row, { statut: "Livrée", livreeLe: "now", note: (r[9] ? r[9] + " · " : "") + "[" + liv.nom.split(" ")[0] + " a pris " + m + " F]" });
      livEnvoi_(liv.tel, "✅ Merci ! Noté : *" + fmtF_(m) + "* pour " + livNom_(r) + ".");
      agentReply_("✅ " + liv.nom.split(" ")[0] + " a livré *" + livNom_(r) + "* (" + r[1] + ") · " + fmtF_(m) + " pris." + (p && m !== p ? "\n⚠️ Le prix noté était " + fmtF_(p) + "." : ""));
      return;
    }
    if (r) { livEnvoi_(liv.tel, "Écris juste le montant pris chez " + livNom_(r) + " (ex : " + (p || 3500) + ") 🙏"); return; }
  }
  if (/\b(merci|ok|d'?accord|bien recu|recu)\b/.test(low) && txt.length < 30) return;
  livEnvoi_(liv.tel, "🙏 Pour chaque commande, réponds au sondage sous la commande. Si tu as un souci, appelle le boss.");
  agentReply_("💬 " + liv.nom.split(" ")[0] + " m'a écrit : « " + txt.slice(0, 200) + " »");
}
// Bilan du soir (20 h) : argent pris, part du livreur, ce qu'il doit déposer ; le boss confirme le dépôt par sondage
function livBilan_(o) {
  var d = agentToday_(), all = agentRows_();
  livreurs_().forEach(function (liv, i) {
    var fait = all.filter(function (r) { var s = o.s[r.row]; return s && s.ok === d && (!r[14] || r[14] === liv.nom); });
    var sans = all.filter(function (r) { var s = o.s[r.row]; return s && !s.r && livAFaire_(r, liv.nom) && (i === 0 || r[14] === liv.nom); });
    var tot = fait.reduce(function (t, r) { return t + (o.s[r.row].m || 0); }, 0), part = fait.length * LIV_PAIE_, du = Math.max(0, tot - part), qui = liv.nom.split(" ")[0];
    var sansTxt = sans.length ? "\n⏳ Sans réponse : " + sans.map(livNom_).join(", ") : "";
    if (!fait.length && !sans.length) return;
    livEnvoi_(liv.tel, "🌙 *Bilan du jour, " + qui + "*\n✅ Livrées : *" + fait.length + "*" + (fait.length ? "\n💰 Argent pris : " + fmtF_(tot) + "\n🛵 Ta part : " + fmtF_(part) + " (" + fait.length + " × " + fmtF_(LIV_PAIE_) + ")\n📲 À déposer au boss par Orange Money : *" + fmtF_(du) + "*" : "") +
      (sans.length ? "\n\n⏳ Pas encore de réponse pour : " + sans.map(livNom_).join(", ") + ". Réponds aux sondages, sinon elles reviennent demain matin." : "") + "\n\nMerci pour ta journée 🙏");
    if (!fait.length) { agentReply_("🌙 *Bilan livreur – " + qui + "* : aucune livraison confirmée aujourd'hui." + sansTxt); return; }
    agentReply_("🌙 *Bilan livreur – " + qui + "*\n✅ " + fait.length + " livrée" + (fait.length > 1 ? "s" : "") + " · " + fmtF_(tot) + " pris\n🛵 Sa part : " + fmtF_(part) + "\n📲 Il doit te déposer *" + fmtF_(du) + "* par Orange Money." + sansTxt);
    o.b = { d: d, liv: liv.nom, du: du, part: part, tot: tot, rows: fait.map(function (r) { return [r.row, o.s[r.row].m || 0]; }) };
    livRemiseQ_(o, "");
  });
}
function livRemiseQ_(o, intro) {
  var b = o.b; if (!b) return;
  var id = ""; if (!bossApp_()) try { var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
    payload: JSON.stringify({ k: waKey_(), poll: { name: (intro ? intro + "\n" : "") + "Tu as reçu le dépôt de " + b.liv.split(" ")[0] + " (" + fmtF_(b.du) + ") ?", values: ["1. Oui, tout reçu ✅", "2. Pas encore ⏳", "3. Un autre montant"] } }) });
    if (r.getResponseCode() === 200) id = String((JSON.parse(r.getContentText() || "{}") || {}).id || ""); } catch (e) {}
  if (AGENT_DRY_) { AGENT_DRY_.push("[sondage boss] dépôt " + b.du); id = "essai"; }
  b.pid = id || "?"; if (!id) agentReply_((intro ? intro + "\n" : "") + "Tu as reçu le dépôt de " + b.liv.split(" ")[0] + " (" + fmtF_(b.du) + ") ? Dis-moi *reçu* ou le montant.");
}
function livRemiseVote_(o, k) {
  var b = o.b; if (k === 1) return livRemise_(o, b.du);
  if (k === 2) { agentReply_("👌 Je te redemande demain matin."); return; }
  o.bw = Date.now(); livSet_(o); agentReply_("Combien tu as reçu de " + b.liv.split(" ")[0] + " ? Écris juste le montant.");
}
// Dépôt reçu : les commandes passent payées (Orange Money), la part du livreur en dépense WillShop → la caisse monte exactement du dépôt.
function livRemise_(o, recu) {
  var b = o.b, me = livBossMe_(), jm = Utilities.formatDate(new Date(), "GMT", "dd/MM/yyyy");
  b.rows.forEach(function (x) { var r = agentRows_().filter(function (z) { return z.row === x[0]; })[0]; if (!r || r[18]) return;
    var patch = { paye: "Orange Money" }; if (x[1] && x[1] !== prix_(r)) patch.prix = x[1]; livApi_(me, x[0], patch); });
  var pr = PropertiesService.getScriptProperties(), dj = []; try { dj = JSON.parse(pr.getProperty("AGENT_DEJA") || "[]"); } catch (e) {}
  var rs = b.rows.map(function (x) { return x[0]; }); pr.setProperty("AGENT_DEJA", JSON.stringify(dj.filter(function (e) { return rs.indexOf(e.row) < 0; }))); // pas de « j'ajoute ? » pour chaque commande
  var fin = finSheet_();
  if (b.part) fin.appendRow(["'" + jm, "Sortie", b.part, "WillShop", "livreur", b.liv + " : " + b.rows.length + " livraison(s) × " + LIV_PAIE_ + " F", new Date().toISOString()]);
  var ec = b.du - recu;
  if (ec > 0) fin.appendRow(["'" + jm, "Sortie", ec, "WillShop", "manque livreur", b.liv + " : dépôt " + recu + " F au lieu de " + b.du + " F", new Date().toISOString()]);
  b.fin = 1; delete o.bw; livSet_(o);
  var nc = null; try { nc = agentCaisseNow_(); } catch (e) {}
  agentReply_("✅ Dépôt noté : *" + fmtF_(recu) + "*. " + b.rows.length + " commande" + (b.rows.length > 1 ? "s payées" : " payée") + ", la part de " + b.liv.split(" ")[0] + " (" + fmtF_(b.part) + ") est en dépense." +
    (ec > 0 ? "\n⚠️ Il manque *" + fmtF_(ec) + "*. Demande-lui." : ec < 0 ? "\nℹ️ " + fmtF_(-ec) + " de plus que prévu : corrige la caisse au prochain point." : "") + (nc && !nc.old ? "\n💵 En main : *" + fmtF_(nc.now) + "*" : ""));
  agentLog_("🛵 Dépôt " + b.liv, fmtF_(recu) + " reçu / " + fmtF_(b.du) + " dû", "");
}
// Messages du boss liés au livreur (vote au sondage du dépôt, montant reçu). true = traité ici.
function livBoss_(d) {
  var o = livGet_(), b = o.b; if (!b || b.fin) return false;
  var pu = d.message && d.message.pollUpdateMessage;
  if (pu) { var pid = pu.pollCreationMessageKey && pu.pollCreationMessageKey.id; if (!pid || pid !== b.pid) return false;
    var sel = ((pu.vote && pu.vote.selectedOptions) || []).filter(function (x) { return typeof x === "string" && x; })[0]; if (!sel) return true;
    livRemiseVote_(o, Number((sel.match(/^(\d)/) || [])[1]) || 0); return true; }
  var x = waText_(d.message), t = x && x.k === "texte" ? noAcc_(String(x.t || "").trim()) : "";
  if (!t || !o.bw || Date.now() - o.bw > 3 * 3600000) return false;
  var m = t.replace(/(\d)[\s.](?=\d{3}\b)/g, "$1").match(/^(?:j'?ai\s+)?(?:recu\s+)?(\d{2,7})\s*(?:f|fcfa|francs?)?\s*$/);
  if (!m) return false; livRemise_(o, Number(m[1])); return true;
}
// Sondages WhatsApp (réponse en un toucher). Envoyés depuis la puce de Cédric, au boss seulement pour l'instant (test du 15/12).
function agentSondage_(question, choix, test) {
  if (AGENT_DRY_ || bossApp_()) return false; // 16/12 : tout passe par l'app, plus de sondage WhatsApp au boss
  var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
    payload: JSON.stringify({ k: waKey_(), poll: { name: String(question).slice(0, 250), values: choix } }) });
  var ok = r.getResponseCode() === 200, j = {}; try { j = JSON.parse(r.getContentText() || "{}"); } catch (e) {}
  if (ok) PropertiesService.getScriptProperties().setProperty("AGENT_POLL", JSON.stringify({ id: j.id || "", v: choix, at: Date.now(), test: !!test }));
  else agentLog_("🗳️ Sondage", question, "échec " + r.getResponseCode() + " " + r.getContentText().slice(0, 300));
  if (!ok && test) agentReply_("Je n'ai pas pu envoyer le sondage 😕 (" + r.getContentText().slice(0, 120) + ")");
  return ok;
}
// Un message de Cédric qui finit par un menu 1️⃣ 2️⃣ 3️⃣ → { txt: le message sans le menu, l: les choix }. Sinon null.
function agentMenu_(t) {
  var L = String(t).split("\n"), i0 = -1, l = [];
  for (var i = 0; i < L.length; i++) { var m = L[i].match(/^\s*([1-9])\uFE0F?\u20E3\s*(.+)$/);
    if (m && Number(m[1]) === l.length + 1 && (i0 < 0 || i === i0 + l.length)) { if (i0 < 0) i0 = i; l.push(m[2].replace(/[*_~]/g, "").trim()); }
    else if (i0 >= 0) break; }
  if (l.length < 2) return null;
  var txt = L.slice(0, i0).concat(L.slice(i0 + l.length)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { txt: txt, l: l.map(function (x, k) { return ((k + 1) + ". " + x).slice(0, 100); }) };
}
function agentSondageVote_(pu, d, boss) {
  var sel = (pu.vote && pu.vote.selectedOptions) || [];
  var noms = (Array.isArray(sel) ? sel : []).filter(function (x) { return typeof x === "string" && x; });
  agentLog_("🗳️ Vote", noms.join(", ") || "(vide)", JSON.stringify(pu).slice(0, 600));
  if (!noms.length) { if (pu.vote && pu.vote.encPayload) agentReply_("J'ai vu ton vote, mais je n'arrive pas à lire ton choix 😕 Écris-moi le chiffre."); return; } // vote retiré : rien
  var P = null; try { P = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_POLL") || "null"); } catch (e) {}
  var pid = pu.pollCreationMessageKey && pu.pollCreationMessageKey.id;
  if (!P || (P.id && pid && pid !== P.id)) { agentReply_("Ce sondage est ancien 🙂 Réponds au dernier que je t'ai envoyé."); return; }
  if (P.test) { agentReply_("Bien reçu 👌 Tu as choisi : *" + noms.join(", ") + "*"); return; }
  var k = P.v.indexOf(noms[0]) + 1; if (!k) k = Number((String(noms[0]).match(/^(\d)/) || [])[1]) || 0;
  if (!k) return;
  PropertiesService.getScriptProperties().deleteProperty("AGENT_POLL"); // un seul vote compte
  var f = { key: { fromMe: false, id: String(d.key.id || Date.now()) + "_vote" }, message: { conversation: String(k) }, _boss: true };
  agentMsg_(f, "moi", boss); // comme s'il avait écrit le chiffre
  try { agentCartes_(); } catch (e) {}
}
function agentMsg_(d, gjid, owner) {
  var x = waText_(d.message), self = gjid === "moi";
  if (!x || (x.k !== "texte" && !(self && x.k === "audio"))) return;
  var vocal = x.k === "audio", txt = vocal ? "" : String(x.t || "").trim(), low = noAcc_(txt);
  if (vocal) { // note vocale dans « Message à moi-même » : transcrite par Vercel (api/agent.js), puis traitée comme un message écrit
    var did = String(d.key.id || ""), c0 = CacheService.getScriptCache();
    if (!did || c0.get("ag_" + did)) return;
    c0.put("ag_" + did, "1", 21600);
    try { txt = agentEcoute_(d.key); } catch (e) { agentReply_("🎤 " + String(e && e.message || e)); return; }
    if (!txt) { agentReply_("🎤 Je n'ai rien entendu. Réessaie ?"); return; }
    d = { key: { fromMe: d.key.fromMe, id: did + "_txt" }, message: { conversation: txt }, _boss: d._boss };
    low = noAcc_(txt);
  }
  AGENT_CITE_ = self ? agentCite_(d) : "";
  if (self && txt && !agentEstMoi_(txt)) { var wpre = null; try { wpre = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_WAIT") || "null"); } catch (e) {} // il donne ce qui manquait (« Koulba ») : on le colle à ce que Cédric a déjà trouvé
    if (wpre && wpre.w === "cmd" && wpre.x && wpre.x.pre && Date.now() - wpre.at < 30 * 60000 && txt.length < 80 && !/\?/.test(txt) && !AGENT_KW_.test(low)) {
      txt = wpre.x.pre + " " + txt; var pp0 = agentProd_(txt); if (!/\d{3}/.test(txt) && pp0 && pp0.vente) txt += " " + pp0.vente; low = noAcc_(txt);
      wpre.x.pre = ""; PropertiesService.getScriptProperties().setProperty("AGENT_WAIT", JSON.stringify(wpre)); } }
  if (self && AGENT_CITE_ && !agentEstMoi_(txt)) { try { agentCiteQ_(AGENT_CITE_); } catch (e) {} }
  if (!txt || agentEstMoi_(txt)) return; // nos propres réponses : jamais retraitées (évite une boucle)
  var m = low.match(AGENT_KW_);
  if (self && !m && AGENT_MAP_RE_.test(low) || self && !m && /en main|caisse/.test(low) && /\d{3}/.test(low) && /compris|inclus|dedans|deja (compte|dans)/.test(low)) { // « mise au point » : photo de la caisse + du stock + commandes déjà livrées
    var dmp = String(d.key.id || ""), cmp = CacheService.getScriptCache();
    if (dmp && cmp.get("ag_" + dmp)) return;
    if (dmp) cmp.put("ag_" + dmp, "1", 21600);
    var mep = agentWho_(d, owner); if (!mep) return;
    var rmp; AGENT_CRED_ = {}; AGENT_ME_ = mep;
    try { rmp = agentMAP_(txt); } catch (e) { rmp = "❌ " + String(e && e.message || e); } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
    agentLog_("Wilfried", "Mise au point : " + txt, rmp); agentReply_(rmp); return;
  }
  if (self && !m && !AGENT_NOQ_ && agentCerveauOn_() && !agentDeterministe_(txt, low)) { // 🧠 tout message libre : le cerveau comprend, répond et agit
    var dcv = String(d.key.id || ""), ccv = CacheService.getScriptCache();
    if (dcv && ccv.get("ag_" + dcv)) return;
    var mcv = agentWho_(d, owner);
    if (mcv) { if (dcv) ccv.put("ag_" + dcv, "1", 21600); var okcv = false; AGENT_CRED_ = {}; AGENT_ME_ = mcv; AGENT_IN_ = { d: d, owner: owner, gjid: gjid };
      try { okcv = agentCerveau_(txt, vocal); } catch (e) { agentLog_("Wilfried", txt, "🧠 ❌ " + String(e && e.message || e)); } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
      if (okcv) { try { AGENT_CRED_ = {}; AGENT_ME_ = mcv; agentCtxRefresh_(); } catch (e) {} finally { AGENT_CRED_ = null; AGENT_ME_ = null; } return; } if (dcv) ccv.remove("ag_" + dcv); } // en panne : l'ancienne façon prend le relais
  }
  if (self && !m && agentXtrOk_(txt)) { // caisse + dépenses + pub + stock dans un même message (souvent un vocal) : récap, puis « c'est juste ? »
    var dx0 = String(d.key.id || ""), cx0 = CacheService.getScriptCache();
    if (dx0 && cx0.get("agx_" + dx0)) return;
    if (dx0) cx0.put("agx_" + dx0, "1", 21600);
    var mex = agentWho_(d, owner);
    if (mex && agentXtr_(txt)) { agentLog_("Wilfried", txt, "📝 Récap envoyé"); return; }
  }
  if (self && !m && !AGENT_NOQ_ && agentLate_(txt, vocal, d, owner)) return; // détail ajouté juste après un « 1 » (écrit ou vocal) : « je l'ai déjà livrée, payé OM »
  var pq0 = self && !m && !AGENT_NOQ_ ? agentPending_() : null;
  if (pq0 && (pq0.fix || pq0.row || pq0.cli || /^\s*([1-5](\ufe0f?\u20e3)?|oui|non|ok|ouais|pas encore)\s*\S{0,10}$/i.test(txt) || /^\s*([1-5](\ufe0f?\u20e3)?(?=[\s.,;:!)\-])|oui\b|non\b|ouais\b|pas encore\b)/i.test(low))) { // pq0.fix : il peut écrire la correction (produit, prix)
    var did0 = String(d.key.id || ""), c1 = CacheService.getScriptCache();
    if (did0 && c1.get("ag_" + did0)) return;
    var me0 = agentWho_(d, owner);
    if (me0) { AGENT_CRED_ = {}; AGENT_ME_ = me0; AGENT_IN_ = { d: d, owner: owner, gjid: gjid }; try { if (agentAnswer_(txt)) { if (did0) c1.put("ag_" + did0, "1", 21600); return; } } finally { AGENT_CRED_ = null; AGENT_ME_ = null; } }
  }
  if (self && !m) { var pwr = PropertiesService.getScriptProperties(), wr = null; try { wr = JSON.parse(pwr.getProperty("AGENT_WAIT") || "null"); } catch (e) {}
    if (wr && wr.w === "refus" && wr.x && Date.now() - wr.at < 3 * 3600000) { var mer = agentWho_(d, owner), sr = "";
      if (mer) { AGENT_CRED_ = {}; AGENT_ME_ = mer; try { sr = agentModif_("ligne " + wr.x.row + " refusée motif " + txt).msg; } catch (e) { sr = "❌ " + String(e && e.message || e); } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
        pwr.deleteProperty("AGENT_WAIT"); agentLog_("Wilfried", "Refus : " + txt, sr); agentAsk_(null, sr); return; } }
    if (wr && wr.w === "note" && wr.x && txt && Date.now() - wr.at < 3 * 3600000) { var men = agentWho_(d, owner), sn = ""; // « 5. Autre, j'écris une note » (15/12)
      if (men) { AGENT_CRED_ = {}; AGENT_ME_ = men; try { var nb = ss_().getSheetByName("Commandes").getRange(wr.x.row, 10).getDisplayValue(); api("update", AGENT_CRED_, { row: wr.x.row, patch: { note: (nb ? nb + " · " : "") + "[Note : " + txt.replace(/\n+/g, " ").slice(0, 300) + "]" } }); sn = "ok"; } catch (e) { sn = "❌ " + String(e && e.message || e); } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
        pwr.deleteProperty("AGENT_WAIT"); agentLog_("Wilfried", "Note L" + wr.x.row + " : " + txt, sn); agentAsk_(null, "📝 Note ajoutée sur la commande" + (wr.x.who ? " de " + wr.x.who : "") + "."); return; } } }
  if (self && !m && /\d/.test(txt)) { // réponse à « 📦 Écris ce que tu as reçu »
    var pw0 = PropertiesService.getScriptProperties(), wt = null;
    try { wt = JSON.parse(pw0.getProperty("AGENT_WAIT") || "null"); } catch (e) {}
    if (wt && wt.w === "clo" && Date.now() - wt.at < 3 * 3600000 && /[a-z]{4,}/i.test(noAcc_(txt).replace(/fcfa|francs?|caisse/g, ""))) {
      var mec = agentWho_(d, owner);
      if (mec) { AGENT_CRED_ = {}; AGENT_ME_ = mec; var scl = null;
        try { scl = agentMaj_(txt, { key: "clocash" }); if (!scl) { var si = agentStockIn_(txt, true); if (si) scl = { msg: si }; } } catch (e) { scl = { msg: "❌ " + String(e && e.message || e) }; } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
        if (scl) { pw0.deleteProperty("AGENT_WAIT"); agentLog_("Wilfried", "Clôture : " + txt, scl.msg); agentReply_(scl.msg); return; } }
    }
    if (wt && /^ec(dep|ent)$/.test(wt.w) && wt.x && Date.now() - wt.at < 2 * 3600000) { // explication d'un écart de caisse
      var mex2 = agentWho_(d, owner);
      if (mex2) { AGENT_CRED_ = {}; AGENT_ME_ = mex2; var sx = "", av = 0;
        try { var lt0 = noAcc_(txt).replace(/(\d)[\s.](?=\d{3}(?!\d))/g, "$1"); (lt0.match(/\d{2,9}/g) || []).forEach(function (n) { av += Number(n); });
          sx = agentArgent_((wt.w === "ecdep" ? "sortie " : "entree ") + txt); } catch (e) { sx = "❌ " + String(e && e.message || e); } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
        pw0.deleteProperty("AGENT_WAIT");
        var cc0 = {}; try { cc0 = JSON.parse(pw0.getProperty("AGENT_CAISSE") || "{}"); } catch (e) {} cc0.at = Date.now() + 1000; pw0.setProperty("AGENT_CAISSE", JSON.stringify(cc0)); // l'explication est AVANT le compte : elle ne le change pas
        var reste = wt.x.e + (wt.w === "ecdep" ? av : -av); // e < 0 : il manque de l'argent ; une dépense oubliée le comble
        agentLog_("Wilfried", "Écart : " + txt, sx);
        if (Math.abs(reste) >= 100) { agentEcartQ_(reste, sx.split("\n💵")[0]); return; }
        var fin0 = sx.split("\n💵")[0] + "\n✅ *Écart expliqué !*";
        if (agentMatinOn_() || agentFocusOn_()) agentAsk_(null, fin0); else agentReply_(fin0); return; }
    }
    if (wt && wt.w === "dep" && Date.now() - wt.at < 2 * 3600000 && !/^\s*[1-5]\s*$|^\s*(plus tard|pas maintenant|apres)\b/i.test(noAcc_(txt))) {
      var mdp = agentWho_(d, owner);
      if (mdp) { AGENT_CRED_ = {}; AGENT_ME_ = mdp; var sdp = "";
        try { sdp = agentArgent_("sortie " + txt); } catch (e) { sdp = "❌ " + String(e && e.message || e); } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
        pw0.deleteProperty("AGENT_WAIT"); agentSkip_("mdep"); agentWaitFin_("dep"); agentLog_("Wilfried", "Dépenses : " + txt, sdp); agentAsk_(null, sdp); return; }
    }
    var pqc = agentPending_(), cpz = null; // réponse libre à « combien en main ? » : « j'ai en tout 23.650f dont 22900 en OM et 750 cash », « 23 650 », « caisse 23650f »…
    if (wt && (wt.w === "caisse" || wt.w === "clo") && Date.now() - wt.at < 2 * 3600000 || pqc && /^(mcash|tenc|clocash)/.test(pqc.key)) cpz = agentCashParse_(txt, true);
    if (cpz) { var mm = [0, String(cpz.m)];
      if (mm) { var cn0 = null; try { var fo0 = agentFocusOn_(); if (!(fo0 && fo0.s === "depart")) cn0 = agentCaisseNow_(); } catch (e) {} /* nouveau départ : pas d'écart, c'est la nouvelle base */ var mt0 = Number(mm[1].replace(/\D/g, "")), cp = {}; try { cp = JSON.parse(pw0.getProperty("AGENT_CAISSE") || "{}"); } catch (e) {}
        pw0.setProperty("AGENT_CAISSE", JSON.stringify({ m: mt0, om: cpz.om, cash: cpz.cash, j: Utilities.formatDate(new Date(), "GMT", "dd/MM HH'h'mm"), at: Date.now(), x: [] }));
        pw0.deleteProperty("AGENT_WAIT"); agentSkip_("mcash"); if (pqc && /^(mcash|tenc|clocash)/.test(pqc.key)) { agentSkip_(pqc.key); pw0.deleteProperty("AGENT_Q"); }
        var sc = "✅ Noté : *" + fmtF_(mt0) + "* en main." + agentCashTxt_(cpz) + (cn0 && !cn0.old ? (Math.abs(cn0.now - mt0) < 100 ? "\n👌 Ça colle avec mon calcul." : "\n🤔 " + (cn0.app ? "Les caisses de l'app disent *" + fmtF_(cn0.now) + "*." + CAIS_HINT_ : "D'après moi tu devais avoir *" + fmtF_(cn0.now) + "*.")) : (cp.m !== undefined ? "\n_Avant (" + cp.j + ") : " + fmtF_(cp.m) + "_" : ""));
        agentLog_("Wilfried", "Caisse : " + txt, sc);
        if (cn0 && !cn0.old && !cn0.app && Math.abs(cn0.now - mt0) >= 100) { agentEcartQ_(mt0 - cn0.now, sc); return; } // un écart : Cédric cherche à comprendre avant de continuer
        if (agentMatinOn_() || agentFocusOn_()) agentAsk_(null, sc); else agentReply_(sc); return; }
    }
    var autreNum = wt && wt.w === "cmd" && wt.x ? (function () { var mn = txt.match(/(?:\+?226[\s.]*)?\b(\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2})\b/); return mn && last8_(mn[1]) !== last8_(wt.x.t) ? mn[1] : ""; })() : "";
    if (autreNum) { pw0.deleteProperty("AGENT_WAIT"); wt = null; } // un autre numéro : c'est un AUTRE client, pas la réponse à la question d'avant
    if (/(?:\+?226[\s.]*)?\b\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2}\b/.test(txt) && agentProd_(txt) && !(wt && wt.w === "cmd")) { // « +226 63 72 38 45 veut kit minceur demain » : nouvelle commande (ou on complète la sienne)
      var me5 = agentWho_(d, owner);
      if (me5) { var sc5 = ""; AGENT_CRED_ = {}; AGENT_ME_ = me5;
        try { sc5 = agentCmdOuMaj_(txt); } catch (e) { sc5 = "❌ Je n'ai pas pu l'enregistrer : " + String(e && e.message || e).replace(/^[^\wÀ-ÿ]+/, ""); } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
        agentLog_("Wilfried", txt, sc5); if (sc5.indexOf("❌") === 0) agentReply_(sc5); else agentAsk_(null, sc5); return; } }
    if (wt && wt.w === "cmd" && wt.x && Date.now() - wt.at < 30 * 60000 && agentProd_(txt)) {
      var me4 = agentWho_(d, owner);
      if (me4) { var sc4 = "";
        AGENT_CRED_ = {}; AGENT_ME_ = me4;
        try { var rc;
          try { rc = agentCmd_((wt.x.who || "Client") + ", " + wt.x.t + ", " + txt.replace(/(?:\b(?:d[eé]j[aà]|aussi|m[eê]me)\s+)*(?:\b(?:je\s+)?l'?ai\s+)?(?:\b(?:d[eé]j[aà]|m[eê]me)\s+)*\b(?:livr[\wÀ-ÿ]*|pa[yi][eé][\wÀ-ÿ]*|pay[eé]|r[eé]gl[eé]|encaiss[\wÀ-ÿ]*)(?:\s+(?:par|en|avec))?(?:\s+(?:om|orange(?:\s+money)?|moov(?:\s+money)?|cash|esp[eè]ces?)\b)?/gi, " ").replace(/\s+(et|,)\s*(?=,|$)/g, "").replace(/\s+,/g, ",")); }
          catch (ed) { if (!ed.dup) throw ed; var mj = agentMajCmd_(ed.dup, [txt, wt.x.extra || ""].join(" ")); if (!mj) throw ed; rc = { msg: mj }; } // déjà une commande : on la complète
          sc4 = rc.msg || rc.res;
          var dx = noAcc_([txt, wt.x.extra || ""].join(" ")).match(DETAIL_ST_); if (rc.row && dx) { var dd = agentDetail_(rc.row, dx.join(" "), true); if (dd) sc4 += "\n" + dd; }
          if (rc.row) pw0.setProperty("AGENT_LAST", JSON.stringify({ row: rc.row, at: Date.now() })); } catch (e) { sc4 = "❌ Je n'ai pas pu l'enregistrer : " + String(e && e.message || e).replace(/^[^\wÀ-ÿ]+/, "") + "\nRedis-moi pour *" + (wt.x.who || "ce client") + "* : le produit, le prix, le quartier et le jour."; }
        finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
        if (sc4.indexOf("❌") !== 0) pw0.deleteProperty("AGENT_WAIT");
        agentLog_("Wilfried", txt, sc4); if (sc4.indexOf("❌") === 0) agentReply_(sc4); else agentAsk_(null, sc4); return; }
    }
    if (wt && /^pubj?$/.test(wt.w) && Date.now() - wt.at < 2 * 3600000 && agentUnMontant_(txt)) { // « c'était 5000f hier », « 5 000 », « j'ai mis 5000 » : un seul montant = la réponse
      var mpb = [0, String(agentUnMontant_(txt))], me3 = agentWho_(d, owner);
      if (mpb && me3) { var mt3 = Number(mpb[1].replace(/\D/g, "")), sp = "";
        AGENT_CRED_ = {}; AGENT_ME_ = me3;
        try { api("pubSet", AGENT_CRED_, { date: Utilities.formatDate(new Date(Date.now() - (wt.w === "pubj" ? 0 : 86400000)), "GMT", "dd/MM/yyyy"), montant: mt3, campagne: "Total (agent)" }); sp = "✅ Pub " + (wt.w === "pubj" ? "d'aujourd'hui" : "d'hier") + " notée : *" + fmtF_(mt3) + "*"; }
        catch (e) { sp = "❌ " + String(e && e.message || e); } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
        pw0.deleteProperty("AGENT_WAIT"); agentWaitFin_(wt.w); agentLog_("Wilfried", "Pub : " + txt, sp); if (agentMatinOn_() || agentFocusOn_()) agentAsk_(null, sp); else agentReply_(sp); return; }
    }
    if (wt && (wt.w === "stock" || wt.w === "inv") && Date.now() - wt.at < 2 * 3600000) {
      var me2 = agentWho_(d, owner);
      if (me2) { AGENT_CRED_ = {}; AGENT_ME_ = me2; var so = "";
        STK_ECART_ = [];
        try { so = agentStockIn_(txt, wt.w === "inv"); } catch (e) { so = "❌ " + String(e && e.message || e); } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
        if (so && STK_ECART_.length) { pw0.deleteProperty("AGENT_WAIT"); agentLog_("Wilfried", txt, so); var ec = STK_ECART_[0], dif = ec.apres - ec.avant; // un écart de stock : Cédric cherche à comprendre
          var qs = { key: "secart" + Date.now(), at: Date.now(), t: "🔎 *" + ec.p + "* : l'app disait " + ec.avant + ", tu en as " + ec.apres + " → " + (dif < 0 ? "il en manque " + (-dif) : "il y en a " + dif + " en plus") + ".\nÇa vient d'où ?",
            o: dif < 0 ? [{ l: "Vendu, pas noté", a: { say: "👍 Écris-moi la vente : le nom, le numéro, le prix. Je l'enregistre." } }, { l: "Donné / cadeau / essai", a: { say: "👌 Noté : donné." } }, { l: "Abîmé ou perdu", a: { say: "👌 Noté : perte." } }, { l: "Je ne sais pas", a: { say: "📝 Je le note, on regarde à la clôture." } }]
              : [{ l: "Marchandise reçue pas notée", a: { say: "👌 Noté : entrée de stock." } }, { l: "Une vente annulée / retour", a: { say: "👍 Dis-moi laquelle (le nom), je la corrige." } }, { l: "Je ne sais pas", a: { say: "📝 Je le note, on regarde à la clôture." } }] };
          pw0.setProperty("AGENT_Q", JSON.stringify(qs)); agentReply_(so + "\n\n" + qs.t + "\n\n" + qs.o.map(function (x, i) { return ["1️⃣", "2️⃣", "3️⃣", "4️⃣"][i] + " " + x.l; }).join("\n")); return; }
        if (so) { pw0.deleteProperty("AGENT_WAIT"); agentLog_("Wilfried", txt, so); if (agentMatinOn_() || agentFocusOn_()) agentAsk_(null, so); else agentReply_(so); return; } }
    }
  }
  if (self && !m && /^\s*(le\s+)?coach(\s+du\s+soir)?\s*[!.?]*\s*$/.test(low)) { // « coach » : le coach du soir tout de suite
    var dc = String(d.key.id || ""), cc = CacheService.getScriptCache();
    if (dc && cc.get("ag_" + dc)) return;
    if (dc) cc.put("ag_" + dc, "1", 21600);
    if (agentWho_(d, owner)) agentCoach();
    return;
  }
  if (self && !m && low.length < 40 && (/^\s*(bonjour|bjr|bonsoir|salut|slt|cc|coucou|hello|hi)\b/.test(low) || /^\s*(on (reprend|continue)|reprenons|continuons|je suis (la|de retour)|me revoila|on peut continuer)/.test(low) || /^\s*(pause|stop|on (arrete|stop|fait une pause)|je (dois|vais) (aller|partir|livrer)|je reviens)/.test(low))) {
    var dg = String(d.key.id || ""), cg = CacheService.getScriptCache();
    if (dg && cg.get("ag_" + dg)) return;
    if (dg) cg.put("ag_" + dg, "1", 21600);
    if (!agentWho_(d, owner)) return;
    agentLog_("Wilfried", txt, "👋");
    if (/^\s*(pause|stop|on (arrete|stop|fait une pause)|je (dois|vais) (aller|partir|livrer)|je reviens)/.test(low)) { agentPause_(); agentReply_(agentNat_("Pause notée. Quand il revient, il te dit qu'on reprend et on continue au même endroit.", txt) || "⏸️ OK, pause. Bonne route 🛵\nÉcris *on reprend* quand tu reviens : on continue au même endroit."); return; }
    if (/^\s*(on (reprend|continue)|reprenons|continuons|je suis (la|de retour)|me revoila|on peut continuer)/.test(low)) { agentReprise_("💪 On reprend là où on s'était arrêtés."); return; }
    agentBonjour_(txt); return;
  }
  if (self && !m && (/^\s*(desormais|dorenavant|a partir de maintenant|a l'?avenir|nouvelle regle|retiens (que|bien|ca)|regle\s*:)/.test(low) || /\b(desormais|dorenavant)\b/.test(low) && low.length < 400) || self && !m && /^\s*(oublie|supprime|retire|enleve) (la )?regle\s*(n°|numero|no)?\s*\d+/.test(low)) {
    var drg = String(d.key.id || ""), crg = CacheService.getScriptCache();
    if (drg && crg.get("ag_" + drg)) return;
    if (drg) crg.put("ag_" + drg, "1", 21600);
    if (!agentWho_(d, owner)) return;
    var mo2 = low.match(/^\s*(?:oublie|supprime|retire|enleve) (?:la )?regle\s*(?:n°|numero|no)?\s*(\d+)/);
    if (mo2) { var lr2 = agentReglesList_(), n2 = Number(mo2[1]); if (n2 >= 1 && n2 <= lr2.length) { var vieille = lr2.splice(n2 - 1, 1)[0]; PropertiesService.getScriptProperties().setProperty("AGENT_REGLES", JSON.stringify(lr2)); agentReply_("🗑️ Règle oubliée : « " + vieille + " »"); } else agentReply_("🤔 Je n'ai pas de règle " + n2 + ". Écris *#règles* pour voir la liste."); return; }
    var regle = String(txt).replace(/^\s*(désormais|dorénavant|desormais|dorenavant|à partir de maintenant|a partir de maintenant|nouvelle règle|retiens( que| bien| ça)?|règle\s*:)\s*,?\s*/i, "").trim();
    regle = regle.charAt(0).toUpperCase() + regle.slice(1);
    var pq2 = agentPending_(), qr = { key: "regle" + Date.now(), at: Date.now(), t: "📘 Nouvelle règle :\n« " + regle.slice(0, 300) + " »\n\nJe la retiens pour toujours ?", o: [{ l: "Oui, retiens", a: { regle: regle } }, { l: "Non, laisse", a: { say: "👌 Pas retenu." } }] };
    PropertiesService.getScriptProperties().setProperty("AGENT_Q", JSON.stringify(qr)); agentLog_("Wilfried", txt, "📘 Règle proposée");
    agentReply_(qr.t + "\n\n1️⃣ Oui, retiens\n2️⃣ Non, laisse"); return;
  }
  var sujet0 = self && !m ? (/nouveau depart|nouveau debut|(on )?repar(t|tir|tons) (de|a) zero|remise a zero|on recommence (tout|a zero)/.test(low) ? "depart" : agentDemande_(txt)) : "";
  if (sujet0) { // « on fait X » : la demande du boss passe AVANT le parcours ; Cédric fait X jusqu'au bout, puis reprend
    var dfo = String(d.key.id || ""), cfo = CacheService.getScriptCache();
    if (dfo && cfo.get("ag_" + dfo)) return;
    if (dfo) cfo.put("ag_" + dfo, "1", 21600);
    if (agentWho_(d, owner)) { agentLog_("Wilfried", txt, "🎯 Sujet : " + sujet0); agentFocus_(sujet0); }
    return;
  }
  if (self && !m && /(je te consacre|on (travaille|bosse)|mode travail|au travail|on se met au travail|travaillons)/.test(low) && low.length < 120) { // mode travail, à toute heure
    var dw = String(d.key.id || ""), cw = CacheService.getScriptCache();
    if (dw && cw.get("ag_" + dw)) return;
    if (dw) cw.put("ag_" + dw, "1", 21600);
    var hh = (low.match(/(\d)\s*h/) || [])[1];
    if (agentWho_(d, owner)) agentTravail(hh ? Number(hh) : 0);
    return;
  }
  if (self && !m && /^\s*(routine du |relances? du )?matin\s*[!.?]*\s*$/.test(low)) { // « matin » : relance la routine du matin à toute heure
    var dm = String(d.key.id || ""), cm = CacheService.getScriptCache();
    if (dm && cm.get("ag_" + dm)) return;
    if (dm) cm.put("ag_" + dm, "1", 21600);
    if (agentWho_(d, owner)) agentMatin(true);
    return;
  }
  if (self && !m && /^\s*(on\s+)?(fais|faire|fait)?\s*(le\s+)?point\s*[!.?]*\s*$/.test(low)) { // « point » : le tour de questions démarre tout de suite, à toute heure
    var did1 = String(d.key.id || ""), c2 = CacheService.getScriptCache();
    if (did1 && c2.get("ag_" + did1)) return;
    if (did1) c2.put("ag_" + did1, "1", 21600);
    if (agentWho_(d, owner)) agentAsk_(null, "📋 On fait le point.");
    return;
  }
  if (!m && !self) return; // dans un groupe : seulement les # ; sans # = discussion avec l'IA, seulement dans « Message à moi-même »
  var pr = PropertiesService.getScriptProperties(), g = pr.getProperty("AGENT_GROUP") || "";
  if (m && !self && m[1] !== "agent" && gjid !== g) return; // autre groupe : ignoré, rien n'est enregistré
  if (self && m && m[1] === "agent") return;
  var id = String(d.key.id || ""), cache = CacheService.getScriptCache();
  if (id && cache.get("ag_" + id)) return;
  if (id) cache.put("ag_" + id, "1", 21600);
  var me = agentWho_(d, owner), res = "", ligne = "", info = "";
  try {
    if (!me) throw new Error("Numéro pas dans l'équipe. Ajoute son téléphone dans l'onglet Équipe.");
    if (roleOf_(me.role) === "driver") throw new Error("Réservé à la direction et à la commerciale.");
    AGENT_CRED_ = {}; AGENT_ME_ = me;
    var mj = !m && self ? agentMaj_(txt, agentPending_()) : null;
    if (mj && mj.skip) { agentSkip_(mj.skip); }
    if (mj) { res = mj.msg; info = mj.msg; }
    else if (!m) { var c = agentChat_(txt); res = c.res; info = c.info; ligne = c.row || ""; }
    else if (m[1] === "agent") {
      if (g && g !== gjid && roleOf_(me.role) !== "ceo") throw new Error("Seule la direction peut changer de groupe.");
      pr.setProperty("AGENT_GROUP", gjid); res = "✅ Groupe Agent branché";
    } else { var r = agentRun_(m[1], txt); res = r.res; info = r.info; ligne = r.row || ""; }
  } catch (err) { res = "❌ " + String(err && err.message || err); info = ""; }
  finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { agentSheet_().appendRow([new Date().toISOString(), me ? me.nom : "?", txt.slice(0, 500), res.slice(0, 300), ligne, id]); }
  finally { lock.releaseLock(); }
  if (self && mj) { try { PropertiesService.getScriptProperties().deleteProperty("AGENT_WAIT"); } catch (e) {} }
  if (self && mj && (mj.skip || ((agentMatinOn_() || agentFocusOn_()) && !agentPending_()))) { agentAsk_(null, info); return; }
  var pq1 = self ? agentPending_() : null; // en pleine routine
  if (pq1 && pq1.cli && ligne) { var rw1 = agentRows_().filter(function (r) { return String(r.row) === String(ligne); })[0];
    if (rw1 && last8_(rw1[6]) === last8_(pq1.cli.t)) { // il a répondu en phrase sur CE client et c'est fait : la question est close, on ne la repose pas
      agentSkip_(pq1.key); PropertiesService.getScriptProperties().deleteProperty("AGENT_Q"); PropertiesService.getScriptProperties().setProperty("AGENT_LAST", JSON.stringify({ row: rw1.row, at: Date.now() }));
      if (agentMatinOn_() || agentFocusOn_()) { agentAsk_(null, info || res); return; } pq1 = null; } }
  if (self && ligne && !agentPending_() && agentDejaQ_()) { agentAsk_(null, info || res); return; } // paiement noté après le compte de caisse : Cédric demande tout de suite s'il l'ajoute // : on répond COURT, puis un 2e petit message « On reprend ? » (la fiche revient seulement après « oui »)
  if (self) agentReply_(info || res);
  if (pq1 && /^back/.test(pq1.key)) pq1 = pq1.o[0].a.back;
  if (pq1 && agentQPerime_(pq1)) { agentSkip_(pq1.key); PropertiesService.getScriptProperties().deleteProperty("AGENT_Q"); if (agentMatinOn_() || agentFocusOn_()) agentAsk_(null, ""); pq1 = null; } // déjà réglée : on passe à la suite, sans la reposer
  if (pq1 && pq1.rv && Date.now() - pq1.rv < 4 * 60000) pq1 = null; // déjà ramenée il y a moins de 4 min : pas de « On revient à ça » en double
  if (pq1) {
    if (low.length >= 25 || /\d/.test(low)) { pq1.at = Date.now(); pq1.rv = Date.now(); PropertiesService.getScriptProperties().setProperty("AGENT_Q", JSON.stringify(pq1)); // la question en cours revient tout de suite, sans « On reprend ? »
      agentReply_(agentDit_(pq1, "", true)); } } // réponse directe dans « Message à moi-même » seulement (la transcription du vocal reste dans l'onglet Agent)
}
// Vocal d'une discussion client → « [Vocal] texte » ; « [Vocal pas clair] … » si la transcription n'est pas sûre (mooré, bruit) : Cédric demande alors à Wilfried.
function waVocal_(d, jid) {
  var am = (d.message && (d.message.audioMessage || (d.message.ephemeralMessage && d.message.ephemeralMessage.message && d.message.ephemeralMessage.message.audioMessage))) || {};
  var sec = Number(am.seconds) || 0; if (sec > 300) return "[Vocal] (" + Math.round(sec / 60) + " min, trop long pour être écouté)";
  try {
    var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
      payload: JSON.stringify({ k: waKey_(), audio: { id: d.key.id, remoteJid: d.key.remoteJid || jid, fromMe: !!d.key.fromMe, conf: 1 } }) });
    if (r.getResponseCode() !== 200) return "[Vocal]";
    var j = JSON.parse(r.getContentText() || "{}"), t = String(j.text || "").replace(/\s+/g, " ").trim();
    if (!t) return "[Vocal]";
    return (j.sure === false ? "[Vocal pas clair] " : "[Vocal] ") + t.slice(0, 900);
  } catch (e) { return "[Vocal]"; }
}
function agentEcoute_(key) {
  var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
    payload: JSON.stringify({ k: waKey_(), audio: { id: key.id, remoteJid: key.remoteJid, fromMe: !!key.fromMe, inst: AGENT_SRC_ } }) });
  var j = {}; try { j = JSON.parse(r.getContentText()); } catch (e) {}
  if (r.getResponseCode() !== 200) throw new Error(j.error || "Je n'arrive pas à écouter le vocal pour le moment.");
  return String(j.text || "").trim();
}
// Message sans # : l'IA (Vercel, api/agent.js, Claude Haiku) lit le point du jour et répond ; si besoin elle choisit UNE commande # que l'on exécute ici.
// ---------- Coach du soir (déclencheur « agentCoach », tous les jours 20 h-21 h, ou « coach » dans Message à moi-même) ----------
function agentCoach() {
  var w = waData_(1), conv = {}, order = [], pause = {}, team = {};
  w.suivi.forEach(function (x) { if (/perso/i.test(x[1])) pause[last8_(x[0])] = 1; });
  try { team_().forEach(function (m) { if (m.tel) team[last8_(m.tel)] = 1; }); } catch (e) {}
  var today = Utilities.formatDate(new Date(), "GMT", "yyyy-MM-dd");
  w.msgs.forEach(function (m) {
    var t = last8_(m[1]); if (!t || pause[t] || team[t] || String(m[0]).slice(0, 10) !== today) return;
    var c = conv[t]; if (!c) { c = conv[t] = { nom: "", l: [], inN: 0 }; order.push(t); }
    if (m[2] && m[3] === "IN") c.nom = String(m[2]).split(" ")[0];
    if (m[3] === "IN") c.inN++;
    c.l.push("[" + String(m[0]).slice(11, 16) + "] " + (m[3] === "IN" ? "Client" : "Toi") + " : " + String(m[4] || "").replace(/\s+/g, " ").slice(0, 220));
  });
  var cmdT = {}; agentRows_().forEach(function (r) { if (isToday_(r[0])) cmdT[last8_(r[6])] = r[1] + " (" + r[8] + ")"; });
  var keep = order.filter(function (t) { return conv[t].inN > 0; }).slice(-25);
  if (!keep.length) { agentReply_("🎓 *Coach du soir*\nPas de discussion client aujourd'hui."); return; }
  var txt = keep.map(function (t) { var c = conv[t];
    return "### " + (c.nom || "Client") + (cmdT[t] ? " → commande créée : " + cmdT[t] : " → pas de commande") + "\n" + c.l.slice(-14).join("\n"); }).join("\n\n");
  var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
    payload: JSON.stringify({ k: waKey_(), coach: txt.slice(0, 40000) }) });
  var j = {}; try { j = JSON.parse(r.getContentText()); } catch (e) {}
  var out = String(j.reply || "").trim() || "⚠️ Le coach ne répond pas pour le moment.";
  agentReply_(out);
  agentLog_("🤖 Coach", keep.length + " discussions relues", "💬 " + out);
}
// Tout ce que Cédric doit savoir pour répondre (caisse, stock, chiffres, commandes en cours, derniers échanges, question en attente)
// Les résumés lents (stats des messages ~16 s, bénéfice du mois ~6 s) : gardés en mémoire, et rafraîchis APRÈS la réponse (agentCtxRefresh_), sinon Cédric met 25 s à répondre.
var AGENT_CTX_SLOW_ = { stats: function () { return agentStats_(); }, mois: function () { return agentMois_(); } };
function agentCtxCache_(k) {
  var c = CacheService.getScriptCache(), v = null; try { v = JSON.parse(c.get("ctx_" + k) || "null"); } catch (e) {}
  if (v && Date.now() - v.at < 60 * 60000) return v.t;
  return agentCtxRefresh1_(k);
}
function agentCtxRefresh1_(k) { var t = ""; try { t = String(AGENT_CTX_SLOW_[k]() || ""); } catch (e) {} try { CacheService.getScriptCache().put("ctx_" + k, JSON.stringify({ t: t.slice(0, 90000), at: Date.now() }), 21600); } catch (e) {} return t; }
function agentCtxRefresh_() { // après la réponse : on remet à jour ce qui a plus de 8 min
  var c = CacheService.getScriptCache();
  for (var k in AGENT_CTX_SLOW_) { var v = null; try { v = JSON.parse(c.get("ctx_" + k) || "null"); } catch (e) {} if (!v || Date.now() - v.at > 8 * 60000) agentCtxRefresh1_(k); }
}
// Profil de départ (12/12) : ce qu'on sait déjà. Wilfried le complète en parlant à Cédric (outil profil).
function agentProfilSeed() {
  var pr = PropertiesService.getScriptProperties(), pf = {}; try { pf = JSON.parse(pr.getProperty("AGENT_PROFIL") || "{}"); } catch (e) {}
  var base = { "qui": "Wilfried Tiendrébeogo, entrepreneur à Ouagadougou. 4 casquettes : WillShop (e-commerce bien-être et cosmétique depuis 2021), Willy Tiendre (media buyer et formateur en marketing digital), Wilty (artiste afrobeat/RnB, chante aussi en orchestre dans les maquis), vibe coding (apps et SaaS avec l'IA).",
    "willshop": "Vente par pubs Facebook vers WhatsApp, paiement à la livraison à Ouaga, expéditions en province. Produits : Green Mask 3 500 F, Kit Barbe 6 500 F, Kit Minceur, Kit Maca. Green Mask : marge ~2 500 F, viser ≤ 1 000 F de pub par vente livrée.",
    "priorites": "Plan du 11/12 : 1) rendre Cédric fiable, 2) relancer les ventes avec le tunnel chat, 3) recruter une commerciale et un livreur. Objectif : redonner vie à WillShop. Il lance beaucoup d'idées à la fois : l'aider à prioriser ce qui rapporte vite.",
    "argent": "Moyens limités, un seul porte-monnaie (perso et WillShop mélangés). Suivre chaque dépense." };
  for (var k in base) if (!pf[k]) pf[k] = base[k];
  pr.setProperty("AGENT_PROFIL", JSON.stringify(pf)); Logger.log(JSON.stringify(pf));
}
function agentProfilTxt_() { var pf = {}; try { pf = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_PROFIL") || "{}"); } catch (e) {} var k = Object.keys(pf); return "PROFIL DE WILFRIED (ce que tu sais de lui, pour le coacher) :\n" + (k.length ? k.map(function (x) { return "- " + x + " : " + pf[x]; }).join("\n") : "vide pour l'instant") + "\n\n"; }
function agentAttenteTxt_() { var w = null; try { w = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_WAIT") || "null"); } catch (e) {} if (!w || Date.now() - w.at > 30 * 60000) return ""; return w.w === "cmd" && w.x ? "\n\nEN ATTENTE : tu attends les détails de la commande de " + (w.x.who || "?") + " (produit, prix, quartier, jour). AUCUNE commande n'est encore créée pour ce client. S'il dit que ce n'est pas une commande : fermer_question suffit." : ""; }
function agentCtx_() {
  var open = agentRows_().filter(function (r) { return !/^(livr|annul|echec|échec)/i.test(r[8]) || isToday_(r[16]); }).slice(-60);
  var lignes = open.map(function (r) { return "L" + r.row + " | " + (cli_(r) || "?") + " | " + last8_(r[6]) + " | " + r[1] + " x" + r[2] + " | " + prix_(r) + " F | " + r[5] + " | " + (iaWait_(r) ? "À CONFIRMER (vue par l'IA, PAS validée par Wilfried, ne pas compter)" : r[8]) + " | jour: " + r[7] + (r[14] ? " | livreur: " + r[14] : "") + (r[15] ? " | payé: " + r[15] : "") + " | créée: " + String(r[0]).slice(0, 10); });
  var hist = [], sh = agentSheet_(), n = sh.getLastRow();
  if (n >= 2) sh.getRange(Math.max(2, n - 5), 1, Math.min(6, n - 1), 4).getDisplayValues().forEach(function (h) { hist.push("Wilfried : " + h[2] + "\nAgent : " + h[3]); });
  var pq = agentPending_();
  var cai0 = {}; try { cai0 = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_CAISSE") || "{}"); } catch (e) {}
  var cn0 = null; try { cn0 = agentCaisseNow_(); } catch (e) {}
  var caisseTxt = "EN CAISSE MAINTENANT (tout l'argent qu'il a en main, cash + Orange Money) : " + (cn0 && cn0.app ? "*" + fmtF_(cn0.now) + "* = les caisses de l'app. Donne CE chiffre seulement, sans autre calcul. Une dépense dite ici ne change pas les caisses : pour ça, app → Argent." : cn0 ? "*" + fmtF_(cn0.now) + "* = dernier compte " + fmtF_(cn0.base) + " (" + cn0.j + ")" + (cn0.enc ? " + ventes encaissées depuis " + fmtF_(cn0.enc) : "") + (cn0.sort ? " − dépenses notées depuis " + fmtF_(cn0.sort) : "") + (cn0.ent ? " + revenus notés depuis " + fmtF_(cn0.ent) : "") + ". Donne CE chiffre (« maintenant »), avec le calcul en une ligne ; la pub et les achats de stock ne sont déduits que s'il les a notés en dépense." : "pas encore donné") + "\nENCAISSÉ AUJOURD'HUI (argent des ventes payées aujourd'hui, d'après les commandes) : voir « encaissé aujourd'hui » ci-dessous. Ce sont DEUX choses différentes : ne les confonds jamais.";
  var ctx = caisseTxt + "\n\n" + (pq ? "QUESTION EN ATTENTE posée à Wilfried (il peut l'ignorer et te demander autre chose : réponds alors à SA question) : " + pq.t.replace(/\n/g, " ") + "\n\n" : "") + "Maintenant : " + Utilities.formatDate(new Date(), "GMT", "dd/MM/yyyy HH:mm") + " (Ouagadougou)\n\n" + agentJour_() + "\n\n" + agentStock_() + "\n\n" + agentCtxCache_("stats") + "\n\n" + agentCtxCache_("mois") +
    "\n\nARGENT PERSO DU BOSS (séparé de la caisse WillShop) :\n" + (function () { try { return agentFin_("jour") + "\n" + agentFin_("semaine") + "\n" + agentFin_("mois"); } catch (e) { return "rien"; } })() + "\n\nCOMMANDES EN COURS (et livrées aujourd'hui). Une ligne « À CONFIRMER » n'est PAS une commande : ne la compte jamais comme commande reçue ni confirmée.\n" + (lignes.join("\n") || "aucune") + "\n\n" + (function () { try { return agentDiscus_(); } catch (e) { return ""; } })() + "\n\nDERNIERS ÉCHANGES ENTRE TOI (Cédric) ET WILFRIED (ce ne sont PAS des clients) :\n" + hist.join("\n");
  try { var tc = CacheService.getScriptCache(), tt = tc.get("tun_ctx"); if (!tt) { tt = agentTunnelRapport_(true) || "personne aujourd'hui"; tc.put("tun_ctx", tt, 300); }
    ctx += "\n\nTUNNEL DE VENTE AUJOURD'HUI (pages Green Mask, Kit Barbe… ; visiteurs → oui → numéros → commandes, où ils décrochent, qui n'est pas venu sur WhatsApp, ventes tunnel / WhatsApp). Quand Wilfried parle du « tunnel » (ou de la page, du site), réponds avec CES chiffres-là, pas avec les stats WhatsApp :\n" + tt.replace(/[*_]/g, ""); } catch (e) {}
  return ctx;
}
function agentChat_(txt) {
  var pq = agentPending_(), ctx = agentCtx_();
  var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
    payload: JSON.stringify({ k: waKey_(), ask: (AGENT_CITE_ ? "[Il répond en citant ce message : « " + AGENT_CITE_.slice(0, 300).replace(/\n/g, " ") + " ». « ça », « lui », « celle-là » = ce message.] " : "") + (pq && pq.cli ? "[Il répond à ta question sur le client " + pq.cli.who + " (tél " + last8_(pq.cli.t) + ") : « lui », « elle », « il a payé »… = CE client. Cherche sa commande par ce numéro.] " : "") + txt.slice(0, 1500), context: (agentReglesTxt_() + ctx).slice(0, 32000) }) });
  var j = {}; try { j = JSON.parse(r.getContentText()); } catch (e) {}
  if (r.getResponseCode() !== 200) throw new Error(j.error || "L'IA ne répond pas pour le moment.");
  var reply = String(j.reply || "").trim(), cmd = String(j.cmd || "").trim(), out = { res: "💬 " + reply, info: reply, row: "" };
  var km = noAcc_(cmd).match(AGENT_KW_);
  if (km && km[1] !== "agent" && km[1] !== "aide") {
    var x = agentRun_(km[1], cmd);
    out = { res: x.res + " (via l'IA : " + cmd + ")", info: (reply ? reply + "\n\n" : "") + x.info, row: x.row || "" };
  }
  if (!out.info && !agentChat_.again) { agentChat_.again = true; try { return agentChat_(txt + "\n(Réponds en texte, en 1 ou 2 lignes.)"); } finally { agentChat_.again = false; } }
  if (!out.info) out.info = "🤔 Je n'ai pas bien saisi. Tu peux reformuler ?";
  return out;
}
var AGENT_AIDE_ = "🤖 *Cédric, ton agent WillShop*\n\n💬 Parle-moi normalement !\nOu raccourcis :\n📅 #jour → le point du jour\n📦 #stock → le stock\n🔁 #relance → clients à relancer\n🛒 #cmd Awa 70123456 Kit Minceur Tanghin\n💰 #payé Awa (ou #payé Awa om)\n✏️ #modif ligne 30 annulée / reportée demain / prix 6500 / lieu Tanghin\n🔄 Mise à jour : « caisse 25500, 4 green mask, 3 barbe, pub hier 5000 »\n🏷️ #prix → les prix (#prix kit barbe 6500 pour changer)\n💪 « on travaille 2 h » → je te guide tâche par tâche";
// Envoie le texte via Vercel (api/agent.js), qui l'envoie UNIQUEMENT au numéro branché lui-même.
var AGENT_MARK_ = "\u2063"; // signe invisible au début de chaque message de Cédric (remplace le « 🤖 ») : ses propres messages ne sont jamais retraités
function agentSentKey_(t) { return "sent_" + noAcc_(String(t)).replace(/^[\s\u2063🤖]+/, "").replace(/\s+/g, "").slice(0, 120); }
function agentEstMoi_(t) { t = String(t || ""); if (/^(🤖|\u2063)/.test(t)) return true; try { return !!CacheService.getScriptCache().get(agentSentKey_(t).slice(0, 240)); } catch (e) { return false; } }
function agentReply_(text) {
  if (AGENT_DRY_) { AGENT_DRY_.push(String(text)); return; }
  var t = String(text).replace(/^🤖\s*/, "").slice(0, 3500);
  var mn = AGENT_SRC_ === "cedric" || PropertiesService.getScriptProperties().getProperty("CEDRIC_TEL") ? agentMenu_(t) : null; // choix → sondage WhatsApp (un toucher)
  if (mn && mn.txt) { agentReply0_(mn.txt); if (agentSondage_("Ta réponse 👇", mn.l)) return; agentReply0_(mn.l.join("\n")); return; }
  agentReply0_(t);
}
// ---------- Alertes sonores de l'app (16/12) ----------
// Les téléphones abonnés (Direction) sont gardés dans PUSH_SUBS. api/push.js chiffre et envoie. Jamais bloquant.
var PUSH_QUIET_ = 0;
// Canal du boss : « app » dès qu'un téléphone est abonné aux alertes (propriété BOSS_CANAL = "wa" pour revenir à WhatsApp)
function bossApp_() { return PropertiesService.getScriptProperties().getProperty("BOSS_CANAL") !== "wa"; } // 18/12 : même sans téléphone abonné, on reste dans l'app (fil), plus de retour silencieux vers WhatsApp
// Fil Cédric ↔ boss dans l'app (onglet « Fil Cédric » : Date ISO · De · Texte)
function filSheet_() { var ss = ss_(), sh = ss.getSheetByName("Fil Cédric"); if (!sh) { sh = ss.insertSheet("Fil Cédric"); sh.appendRow(["Date", "De", "Texte"]); sh.setFrozenRows(1); } return sh; }
function filCedric_(de, t) { if (AGENT_DRY_) return; try { var v = String(t || "").slice(0, 3500); if (/^[=+\-@]/.test(v)) v = "'" + v; filSheet_().appendRow([new Date().toISOString(), de, v]); } catch (e) {} }
function filGet_(n) { var sh = filSheet_(), L = sh.getLastRow(); if (L < 2) return []; var f = Math.max(2, L - (n || 40) + 1); return sh.getRange(f, 1, L - f + 1, 3).getDisplayValues().map(function (r, i) { return { i: f + i, at: r[0], de: r[1], t: r[2] }; }); }
function pushSubs_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty("PUSH_SUBS") || "[]"); } catch (e) { return []; } }
function pushOn_() { return pushSubs_().length > 0; }
// 18/12 : chaque abonnement porte r = "driver" pour un livreur (sinon = Direction). Le boss et le livreur ne reçoivent que LEURS alertes.
function pushBoss_(title, body, tag, url, fait) {
  var ps = pushSubs_().filter(function (x) { return x.r !== "driver" && x.r !== "sales"; }); if (!ps.length || AGENT_DRY_) return false;
  PUSH_QUIET_ = Date.now(); // les messages de Cédric qui suivent tout de suite vont dans le fil sans re-sonner
  return pushSend_(ps, title, body, tag, url, fait);
}
function pushTo_(nom, title, body, tag, url) {
  var ps = pushSubs_().filter(function (x) { return x.r === "driver" && x.nom === nom; }); if (!ps.length || AGENT_DRY_) return false;
  return pushSend_(ps, title, body, tag, url, false);
}
// 31/12 : alertes de la commerciale (abonnements r = "sales", seulement les membres encore actifs)
function pushComSubs_() {
  var ok = {}; team_().forEach(function (m) { if (m.actif && roleOf_(m.role) === "sales") ok[m.nom] = 1; });
  return pushSubs_().filter(function (x) { return x.r === "sales" && ok[x.nom]; });
}
function pushCom_(title, body, tag, url) { var ps = pushComSubs_(); if (!ps.length || AGENT_DRY_) return false; return pushSend_(ps, title, body, tag, url, false); }
// Toutes les 5 min (agentTunnel) : rappel des nouvelles commandes pas contactées (toutes les 10 min, 2 h max), puis points de 8 h, 13 h, 17 h.
function comTick_() {
  if (AGENT_DRY_) return;
  var h = Number(Utilities.formatDate(new Date(), "GMT", "H")); if (h < 7 || h >= 21 || !pushComSubs_().length) return;
  var now = Date.now(), M = 60000, jour = Utilities.formatDate(new Date(), "GMT", "dd/MM"), c = CacheService.getScriptCache(), pr = PropertiesService.getScriptProperties();
  var repondu = function (r) { return String(r[10]).indexOf("Rép " + jour) >= 0; }, envoye = function (r) { return String(r[10]).indexOf("Envoyé " + jour) >= 0; };
  if (!c.get("com_rap")) {
    var att = agentTunnelRows_(80).filter(function (r) { return /^nouv/i.test(String(r[8])) && now - r.at >= 10 * M && now - r.at <= 120 * M && !repondu(r) && !envoye(r); });
    if (att.length) { c.put("com_rap", "1", 540); att.slice(-2).forEach(function (r) {
      pushCom_("⏰ Appelle ce client", (cli_(r) || "Client") + " · " + r[1] + " · il attend depuis " + Math.round((now - r.at) / M) + " min", "tun" + r.row, "/?row=" + r.row); }); }
  }
  var rdv = h === 8 ? 8 : h === 13 ? 13 : h === 17 ? 17 : 0, cle = agentToday_() + "-" + rdv;
  if (!rdv || pr.getProperty("COM_RDV") === cle) return;
  pr.setProperty("COM_RDV", cle);
  var n0 = new Date(), t0 = Date.UTC(n0.getUTCFullYear(), n0.getUTCMonth(), n0.getUTCDate()), J = 86400000, liv = 0, appel = 0, attend = 0;
  agentRows_().forEach(function (r) {
    var st = String(r[8]), t = cmdJourTs_(r);
    if (/^(confirm|en livr|reprog|report)/i.test(st)) { if (t === t0) liv++; }
    else if (/^(nouv|injoig)/i.test(st) && !iaWait_(r) && (!t || (t <= t0 && t >= t0 - 4 * J))) {
      if (envoye(r) || /Rép \d\d\/\d\d( \d\dh\d\d)? (rien|hors)/.test(String(r[10]))) attend++; else if (!repondu(r)) appel++; }
  });
  var s = function (n, t) { return n + " " + t + (n > 1 ? "s" : ""); }, L = [];
  if (rdv === 8) { if (liv) L.push(s(liv, "livraison") + " aujourd'hui"); if (appel) L.push(s(appel, "client") + " à appeler"); if (attend) L.push(s(attend, "client") + " à relancer"); L.push("Publie ton statut du matin"); }
  else { if (appel) L.push(s(appel, "client") + " à appeler"); if (attend) L.push(s(attend, "client") + " sans réponse"); if (rdv === 17) L.push("Vérifie « Mes tâches »"); }
  if (L.length) pushCom_(rdv === 8 ? "☀️ Ta journée" : rdv === 13 ? "📞 Ils n'ont pas répondu" : "✅ Ce qui reste à faire", L.join(" · "), "com" + rdv, "/");
}
function pushSend_(ps, title, body, tag, url, fait) {
  try {
    var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/push", { method: "post", contentType: "application/json", muteHttpExceptions: true,
      payload: JSON.stringify({ k: waKey_(), subs: ps, n: { title: String(title), body: String(body || "").replace(/\*/g, ""), tag: tag || "ws", url: url || "/", fait: !!fait } }) });
    var j = JSON.parse(r.getContentText() || "{}");
    if (j.gone && j.gone.length) { try { agentLog_("🔔 Alertes", "Abonnement expiré retiré", j.gone.length + " · statuts " + JSON.stringify(j.statuts)); } catch (e) {} var keep = pushSubs_().filter(function (x) { return j.gone.indexOf(x.endpoint) < 0; }); PropertiesService.getScriptProperties().setProperty("PUSH_SUBS", JSON.stringify(keep)); }
    return !!j.ok;
  } catch (e) { return false; }
}
// ---------- Alerte qui insiste (16/12, demande de Wilfried) ----------
// Tant qu'une tâche n'est pas faite, le téléphone re-sonne toutes les 5 min (déclencheur agentTunnel), de 7 h à 22 h.
// Fini SEULEMENT sur preuve (demande de Wilfried) : commande plus « Nouvelle », caisse comptée aujourd'hui, question de Cédric répondue.
function pushDoneGet_() { var d = Utilities.formatDate(new Date(), "GMT", "yyyyMMdd"), o = {}; try { o = JSON.parse(PropertiesService.getScriptProperties().getProperty("PUSH_DONE") || "{}"); } catch (e) {} return o.d === d ? o : { d: d, k: {} }; }
function pushDoneSet_(k) { if (!k) return; var o = pushDoneGet_(); o.k[k.slice(0, 40)] = 1; PropertiesService.getScriptProperties().setProperty("PUSH_DONE", JSON.stringify(o)); }
// Livreur dans l'app (18/12) : chaque message de Cédric au livreur sonne aussi sur son téléphone, et re-sonne toutes les 5 min
// tant qu'il n'a pas ouvert l'app (preuve : action pushVu envoyée par l'app à l'ouverture), 2 h max.
function livPush_(tel, text) {
  var lv = livreurDe_(last8_(tel)); if (!lv) return;
  var t = String(text || "").replace(/^[\u2063\s]+/, "").replace(/\*/g, "").slice(0, 300);
  if (!pushTo_(lv.nom, "🛵 Cédric", t, "liv", "/?tab=runs")) return;
  var pr = PropertiesService.getScriptProperties(), o = {}; try { o = JSON.parse(pr.getProperty("LIV_PUSH") || "{}"); } catch (e) {}
  o[lv.nom] = { at: Date.now(), t: t }; pr.setProperty("LIV_PUSH", JSON.stringify(o));
}
function livInsist_() {
  var pr = PropertiesService.getScriptProperties(), o = {}, vu = {}, now = Date.now();
  try { o = JSON.parse(pr.getProperty("LIV_PUSH") || "{}"); vu = JSON.parse(pr.getProperty("LIV_VU") || "{}"); } catch (e) {}
  Object.keys(o).forEach(function (nom) { var x = o[nom];
    if (x && x.at > (vu[nom] || 0) && now - x.at > 5 * 60000 && now - x.at < 2 * 3600000) pushTo_(nom, "🛵 Cédric attend ta réponse", x.t, "liv", "/?tab=runs"); });
}
function pushInsist_() {
  if (!pushOn_() || AGENT_DRY_) return;
  var c = CacheService.getScriptCache(); if (c.get("push_ins")) return; c.put("push_ins", "1", 240); // au plus une fois toutes les 4-5 min
  var h = Number(Utilities.formatDate(new Date(), "GMT", "H")); if (h < 7 || h >= 22) return;
  try { livInsist_(); } catch (e) {}
  var done = pushDoneGet_().k, now = Date.now(), M = 60000, n = 0;
  // 1. Bilan du matin (argent + stock) : à partir de 8 h, tant que la caisse n'est pas comptée aujourd'hui
  if (h >= 8 && !done.matin) {
    var cai = {}; try { cai = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_CAISSE") || "{}"); } catch (e) {}
    var auj = cai.at && Utilities.formatDate(new Date(cai.at), "GMT", "yyyyMMdd") === Utilities.formatDate(new Date(), "GMT", "yyyyMMdd");
    if (!auj) { pushBoss_("☀️ Bilan du matin pas encore fait", "Compte l'argent en main et le stock. Touche ici : l'écran Argent s'ouvre.", "matin", "/?tab=argent"); n++; }
  }
  // 2. Commandes du tunnel pas encore appelées (statut encore « Nouvelle »), au moins 5 min après l'alerte
  agentTunnelRows_(80).forEach(function (r) {
    if (n >= 3 || done["tun" + r.row] || !/^nouv/i.test(String(r[8])) || now - r.at < 5 * M || now - r.at > 12 * 3600000) return;
    var p = prix_(r); pushBoss_("📞 Appelle ce client : commande pas confirmée", (cli_(r) || "Client du tunnel") + " · " + r[1] + (p ? " · " + fmtF_(p) : "") + " · depuis " + Math.round((now - r.at) / M) + " min", "tun" + r.row, "/?row=" + r.row); n++;
  });
  // 3. Cédric attend une réponse (question en cours) depuis plus de 5 min : on insiste jusqu'à la réponse (2 h max)
  var q = null; try { q = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_Q") || "null"); } catch (e) {}
  if (q && q.at && !/^tun/.test(String(q.key || "")) && now - q.at > 5 * M && now - q.at < 2 * 3600000) pushBoss_("⏳ Cédric attend ta réponse", String(q.t || "").replace(/^[\u2063\s]+/, "").slice(0, 200), "attente", "/?cedric=1");
}
function agentReply0_(t) {
  if (bossApp_()) { // 16/12 : Cédric parle au boss dans l'APP (fil + notification), plus sur WhatsApp
    var tt = String(t).replace(/^[\u2063\s]+/, ""); filCedric_("Cédric", tt);
    if (Date.now() - PUSH_QUIET_ > 4000) { pushBoss_("💬 Cédric", tt.slice(0, 300), "ced" + Utilities.formatDate(new Date(), "GMT", "HH"), "/?cedric=1"); PUSH_QUIET_ = Date.now() - 3000; }
    return;
  }
  try { CacheService.getScriptCache().put(agentSentKey_(t).slice(0, 240), "1", 1800); } catch (e) {}
  try {
    UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
      payload: JSON.stringify({ k: waKey_(), text: AGENT_MARK_ + t }) });
  } catch (e) {}
}
// Étiquettes WhatsApp Business posées par Cédric (sur le numéro branché). add / del = noms d'étiquettes. Jamais bloquant.
var LBL_TODO_ = []; // étiquettes à poser APRÈS la réponse (hors verrou)
function waLabelFlush_() { var t = LBL_TODO_; LBL_TODO_ = []; t.forEach(function (x) { waLabel_(x[0], x[1], x[2]); }); }
var LBL_PROD_ = { "green mask": "Green Mask", "kit barbe": "Kit Barbe", "kit minceur": "Kit Minceur", "kit maca": "Kit Maca" };
function waLabel_(tel, add, del) {
  try {
    if (!tel || !waKey_()) return;
    var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
      payload: JSON.stringify({ k: waKey_(), label: { tel: String(tel), add: add || [], del: del || [] } }) });
    var j = JSON.parse(r.getContentText() || "{}");
    if (j.missing && j.missing.length) { // une étiquette n'existe pas encore : on le dit une fois par jour
      var pr = PropertiesService.getScriptProperties(), d = Utilities.formatDate(new Date(), "GMT", "yyyyMMdd"), o = {};
      try { o = JSON.parse(pr.getProperty("AGENT_LBLMISS") || "{}"); } catch (e) {}
      if (o.d !== d) o = { d: d, n: [] };
      var neuf = j.missing.filter(function (n) { return o.n.indexOf(n) < 0; });
      if (neuf.length) { o.n = o.n.concat(neuf); pr.setProperty("AGENT_LBLMISS", JSON.stringify(o));
        agentReply_("🏷️ Crée " + (neuf.length > 1 ? "ces étiquettes" : "l'étiquette") + " dans WhatsApp Business : " + neuf.map(function (n) { return "*" + n + "*"; }).join(", ") + "\nJe les mettrai tout seul ensuite."); }
    }
  } catch (e) {}
}
// Un message qui mélange plusieurs infos d'argent / de stock (au moins 2 montants, ou un montant + un mot d'argent)
// « J'ai en tout 23.650f dont 22900f en orange money et 750f en cash » → { m: 23650, om: 22900, cash: 750 }. force = une question de caisse est en cours.
function agentCashParse_(txt, force) {
  var t = noAcc_(String(txt)).toLowerCase().replace(/(\d)[\s.](?=\d{3}(?!\d))/g, "$1");
  if (/^\s*#/.test(t) || /\?/.test(t) || agentProd_(txt) || /(?:\+?226[\s.]*)?\b\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2}\b/.test(String(txt))) return null;
  if (/\b(depense|depenses|achete|paye|payer|pris|mis|envoye|donne|pubs?|publicite|retire|stock|vendu)\b|encaiss|recu\b|gagne/.test(t)) return null; // « je viens d'encaisser 6500 » = une rentrée, JAMAIS le compte de caisse
  var all = (t.match(/\d{2,9}/g) || []).filter(function (v) { return Number(v) >= 50; });
  if (!all.length || all.length > 3) return null; // trop de chiffres : l'IA s'en charge (récap « J'ai compris »)
  if (!force && !/caisse|en main|en tout|au total|total|orange|\bom\b|mobile money|moov|\bcash\b|liquide|espece/.test(t)) return null;
  var OM = /orange|\bom\b|mobile|moov|momo|sur (le|mon) (tel|telephone|compte)/, CA = /\bcash\b|liquide|espece|en poche|billets?|monnaie/, TOT = /en tout|au total|total|\btout\b/;
  var om = null, cash = null, tot = null;
  t.split(/\s*(?:\bdont\b|\bet\b|\bplus\b|[,;+()\n])\s*/).forEach(function (seg) { var mv = seg.match(/\d{2,9}/); if (!mv || Number(mv[0]) < 50) return; var v = Number(mv[0]);
    if (OM.test(seg) && om === null) om = v; else if (CA.test(seg) && cash === null) cash = v; else if (tot === null) tot = v; });
  if (tot === null && om === null && cash === null) return null;
  if (tot === null) tot = (om || 0) + (cash || 0);
  return { m: tot, om: om, cash: cash };
}
function agentCashTxt_(c) { return c.om !== null && c.om !== undefined || c.cash !== null && c.cash !== undefined ? " _(" + [c.om != null ? "📱 Orange Money " + fmtF_(c.om) : "", c.cash != null ? "💵 cash " + fmtF_(c.cash) : ""].filter(String).join(" · ") + ")_" : ""; }
// Enregistre la caisse (photo à l'instant T) + la répartition OM / cash si donnée.
function agentCashSet_(c) {
  var pr = PropertiesService.getScriptProperties();
  pr.setProperty("AGENT_CAISSE", JSON.stringify({ m: c.m, om: c.om, cash: c.cash, j: Utilities.formatDate(new Date(), "GMT", "dd/MM HH'h'mm"), at: Date.now(), x: [] }));
  agentSkip_("mcash"); return "✅ Noté : *" + fmtF_(c.m) + "* en main." + agentCashTxt_(c);
}
// Une question « montant » vient d'avoir sa réponse : on la range (plus de boutons « Je te dis » à cliquer)
function agentUnMontant_(txt) {
  var t = noAcc_(String(txt)).replace(/(\d)[\s.](?=\d{3}(?!\d))/g, "$1");
  if (/\?/.test(t) || agentProd_(txt) || /(?:\+?226[\s.]*)?\b\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2}\b/.test(String(txt))) return 0;
  var n = (t.match(/\d{2,9}/g) || []).filter(function (v) { return Number(v) >= 50; });
  return n.length === 1 && t.length < 120 ? Number(n[0]) : 0;
}
function agentWaitFin_(w) { var q = agentPending_(); if (q && q.o && q.o[0] && q.o[0].a && q.o[0].a.wait === w) { agentSkip_(q.key); PropertiesService.getScriptProperties().deleteProperty("AGENT_Q"); } }
// Texte d'une question. Question « montant » : pas de bouton « Je te dis », il répond directement (écrit ou vocal, comme il veut).
// Numéro + lien de la discussion, pour toute question sur un client (il peut aller vérifier). Reste dans son chat privé.
function agentQTel_(q) {
  if (/wshop-r|wa\.me/.test(q.t)) return "";
  var tel = q.cli && q.cli.t;
  var rw = q.row || q.fix || ((q.o || []).filter(function (x) { return x.a && x.a.row; })[0] || { a: {} }).a.row || (String(q.key).match(/^(?:liv|pay|call|mpp|mia|mliv|mrdl|mcmd|mexp|mexr|mexs|mver)(\d+)$/) || [])[1];
  if (!tel && rw) try { var r = agentRows_().filter(function (x) { return String(x.row) === String(rw); })[0]; if (r) tel = r[6]; } catch (e) {}
  tel = last8_(tel || ""); if (!tel) return "";
  var lk = ""; try { lk = lienCourt_(tel, ""); } catch (e) {}
  if (q.t.indexOf(telTxt_(tel)) >= 0) return lk ? "\n💬 " + lk : "";
  return "\n📱 " + telTxt_(tel) + (lk ? " · 💬 " + lk : "");
}
// Voix de Cédric : la question (et ce qu'il vient de faire) réécrite par l'IA comme un collègue qui parle. Menus 1/2/3 gardés seulement pour l'argent.
function agentArgentQ_(q) { return /^(cb|mcash|tenc|clocash|caj|deja|mcai|mpub|mdep|tpub|ecart|ec)/.test(q.key || "") || /💰|💵|caisse|en main|encaiss|j'ajoute|dépense|depense/i.test(q.t || ""); }
function agentHist_(n) { try { var sh = agentSheet_(), m = sh.getLastRow(); if (m < 2) return ""; return sh.getRange(Math.max(2, m - n + 1), 2, Math.min(n, m - 1), 3).getDisplayValues().filter(function (h) { return !/Essai/.test(h[0]); }).map(function (h) { return /Question|Coach/.test(h[0]) ? "Toi (Cédric) : " + String(h[2]).replace(/^💬\s*/, "").slice(0, 300) : "Wilfried : " + String(h[1]).slice(0, 300) + "\nToi (Cédric) : " + String(h[2]).slice(0, 300); }).join("\n"); } catch (e) { return ""; } }
function agentDit_(q, fait, retour, dit, force) {
  var brut = agentQTxt_(q); // fixe aussi l'attente d'une réponse écrite si besoin
  if ((agentArgentQ_(q) && !force) || !agentCerveauOn_()) return (fait ? fait + "\n\n" : "") + (retour ? "Au fait, on revient à ça 👇\n\n" : "") + brut;
  try {
    var t0 = String(q.t || ""), mt = t0.match(/📱\s*([\d ]{8,14})/), ml = t0.match(/https:\/\/(?:wshop-r\.vercel\.app|wa\.me)\/\S+/);
    var tl = mt || ml ? "\n📱 " + (mt ? mt[1].trim() : "") + (ml ? (mt ? " · " : "") + "💬 " + ml[0] : "") : (agentQTel_(q) || "");
    var qt = t0.replace(/\n?📱[^\n]*/g, "").replace(/\n?💬\s*https?:\/\/\S+/g, "").replace(/^🤖\s*/, "");
    var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
      payload: JSON.stringify({ k: waKey_(), voix: { q: qt, choix: (q.o || []).map(function (o) { return o.l; }), fait: fait || "", retour: !!retour, hist: agentHist_(6), dit: dit || "" } }) });
    var j = JSON.parse(r.getContentText() || "{}");
    if (r.getResponseCode() === 200 && j.text) return j.text + tl;
  } catch (e) {}
  return (fait ? fait + "\n\n" : "") + (retour ? "Au fait, on revient à ça 👇\n\n" : "") + brut;
}
function agentQTxt_(q) {
  var o0 = q.o && q.o[0], tl = agentQTel_(q); if (tl) q = JSON.parse(JSON.stringify(q)), q.t = q.t + tl;
  if (o0 && o0.l === "Je te dis" && o0.a && typeof o0.a.wait === "string") {
    PropertiesService.getScriptProperties().setProperty("AGENT_WAIT", JSON.stringify({ w: o0.a.wait, at: Date.now() }));
    return q.t + "\n\n✍️ Réponds comme tu veux, écrit ou vocal." + (q.o[1] ? "\n_(ou 2 = " + q.o[1].l.toLowerCase() + ")_" : "");
  }
  return q.t + "\n\n" + q.o.map(function (x, i) { return ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"][i] + " " + x.l; }).join("\n");
}
function agentXtrOk_(txt) {
  var t = noAcc_(txt).replace(/(\d)[\s.](?=\d{3}(?!\d))/g, "$1");
  if (/^\s*#/.test(t) || /(?:\+?226[\s.]*)?\b\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2}\b/.test(String(txt))) return false; // commande client (numéro)
  var n = (t.match(/(?:^|\D)\d{3,7}(?!\d)|\bmille\b/g) || []).length;
  var mots = /caisse|en main|depens|essence|carburant|connexion|unites?\b|megas?\b|credit|manger|diner|dejeuner|petit.?dej|achete|nescafe|cafe|transport|taxi|loyer|gym|\bpub\b|publicite/.test(t);
  return t.length > 25 && (n >= 2 && mots || n >= 1 && mots && t.length > 60);
}
function agentXtr_(txt) {
  var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
    payload: JSON.stringify({ k: waKey_(), xtr: { text: String(txt), produits: stockRows_().map(function (s) { return s.produit; }).join(", ") } }) });
  var j = {}; try { j = JSON.parse(r.getContentText() || "{}"); } catch (e) {}
  var x = j.data; if (!x) return false;
  var L = [], num = function (v) { return Math.round(Number(v) || 0); };
  var dep = (x.depenses || []).filter(function (e) { return num(e.montant) > 0; }), ent = (x.entrees || []).filter(function (e) { return num(e.montant) > 0; });
  var pub = (x.pub || []).filter(function (e) { return num(e.montant) > 0; });
  var stk = (x.stock || []).map(function (e) { var p = agentProd_(e.produit); return p && num(e.qte) >= 0 ? { produit: p.produit, qte: num(e.qte) } : null; }).filter(String);
  pub.forEach(function (e) { L.push("📣 Pub " + (e.jour === "aujourdhui" ? "d'aujourd'hui" : "d'hier") + " : *" + fmtF_(num(e.montant)) + "*"); });
  dep.forEach(function (e) { L.push((e.plus_tard ? "⏳ " : "➖ ") + e.objet + " " + fmtF_(num(e.montant)) + (e.plus_tard ? " _(à payer plus tard, pas compté)_" : "") + (e.activite && e.activite !== "Perso" ? " · " + e.activite : "")); });
  ent.forEach(function (e) { L.push("➕ " + e.objet + " " + fmtF_(num(e.montant)) + (e.activite ? " · " + e.activite : "")); });
  if (stk.length) L.push("📦 " + stk.map(function (e) { return e.produit + " : *" + e.qte + "*"; }).join(" · "));
  if (x.caisse !== null && x.caisse !== undefined && num(x.caisse) > 0) L.push("💵 En main maintenant : *" + fmtF_(num(x.caisse)) + "*");
  if (!L.length) return false;
  var data = { c: x.caisse ? num(x.caisse) : null, p: pub, d: dep, e: ent, s: stk }, pq = agentPending_();
  var q = { key: "xtr" + Date.now(), t: "📝 *J'ai compris :*\n" + L.join("\n") + (x.autre ? "\n💬 " + String(x.autre).slice(0, 150) : "") + "\n\nC'est juste ?",
    o: [{ l: "Oui, enregistre", a: { xtr: data } }, { l: "Non, je corrige", a: { wait: 1, say: "👍 Redis-moi tout, corrigé (écrit ou vocal)." } }], at: Date.now() };
  if (pq && !/^xtr/.test(pq.key)) q.prev = pq; // la question d'avant revient juste après
  PropertiesService.getScriptProperties().setProperty("AGENT_Q", JSON.stringify(q));
  agentReply_(q.t + "\n\n1️⃣ " + q.o[0].l + "\n2️⃣ " + q.o[1].l);
  return true;
}
function agentXtrApply_(x) {
  var out = [], now = new Date(), J = 86400000;
  (x.p || []).forEach(function (e) { var auj = e.jour === "aujourdhui"; api("pubSet", AGENT_CRED_, { date: Utilities.formatDate(new Date(now.getTime() - (auj ? 0 : J)), "GMT", "dd/MM/yyyy"), montant: Math.round(e.montant), campagne: "Total (agent)" }); agentSkip_(auj ? "tpub" : "mpub"); out.push("📣 Pub " + fmtF_(e.montant)); });
  var lignes = (x.d || []).filter(function (e) { return !e.plus_tard; }).map(function (e) { return { v: Math.round(e.montant), sens: "Sortie", act: e.activite || "Perso", lab: String(e.objet).slice(0, 40) }; })
    .concat((x.e || []).map(function (e) { return { v: Math.round(e.montant), sens: "Entrée", act: e.activite || "Perso", lab: String(e.objet).slice(0, 40) }; }));
  if (lignes.length) { var lock = LockService.getScriptLock(); lock.waitLock(20000);
    try { var sh = finSheet_(), d = "'" + Utilities.formatDate(now, "GMT", "dd/MM/yyyy"); sh.getRange(sh.getLastRow() + 1, 1, lignes.length, 7).setValues(lignes.map(function (l) { return [d, l.sens, l.v, l.act, l.lab, "Agent (vocal/récap)", now.toISOString()]; })); }
    finally { lock.releaseLock(); }
    agentSkip_("mdep"); out.push("💸 " + lignes.length + " ligne" + (lignes.length > 1 ? "s" : "") + " dans tes finances"); }
  (x.s || []).forEach(function (e) { var r = api("stockMove", AGENT_CRED_, { produit: e.produit, qte: e.qte, type: "inventaire", note: "Agent WhatsApp (compté)" }); out.push("📦 " + e.produit + " : " + r.stock); });
  if (x.s && x.s.length) { agentSkip_("minv"); agentSkip_("mstk"); }
  if (x.c) { Utilities.sleep(1000); PropertiesService.getScriptProperties().setProperty("AGENT_CAISSE", JSON.stringify({ m: x.c, j: Utilities.formatDate(new Date(), "GMT", "dd/MM HH'h'mm"), at: Date.now(), x: [] })); agentSkip_("mcash"); out.push("💵 Caisse : " + fmtF_(x.c)); }
  else { var cn = agentCaisseNow_(); if (cn && !cn.old) out.push("💵 En main d'après moi : " + fmtF_(cn.now)); }
  return "✅ Enregistré\n" + out.join("\n");
}
// Règles apprises : « désormais, quand je dis X, fais Y ». Gardées dans AGENT_REGLES, données à l'IA à chaque message.
function agentReglesList_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_REGLES") || "[]"); } catch (e) { return []; } }
function agentReglesTxt_() { var l = agentReglesList_(); return l.length ? "RÈGLES DONNÉES PAR WILFRIED (à suivre TOUJOURS, elles passent avant tes habitudes) :\n" + l.map(function (r, i) { return (i + 1) + ". " + r; }).join("\n") + "\n\n" : ""; }
function agentRegles_() { var l = agentReglesList_(); return l.length ? "📘 *Mes règles*\n" + l.map(function (r, i) { return (i + 1) + ". " + r; }).join("\n") + "\n\nPour en retirer une : *oublie la règle* et son numéro." : "📘 Pas encore de règle. Dis-moi « désormais… » et je retiens."; }
// « #prix kit barbe 6500 » : change le prix de vente du catalogue (onglet Stock). Sans montant : la liste des prix.
function agentPrix_(body) {
  var t = noAcc_(body).replace(/(\d)[\s.](?=\d{3}\b)/g, "$1"), m = t.match(/(\d{3,7})/), p = agentProd_(body);
  if (!m || !p) return "🏷️ *Prix du catalogue*\n" + stockRows_().map(function (x) { return "• " + x.produit + " : *" + fmtF_(x.vente) + "*"; }).join("\n") + "\n\nPour changer : *#prix* puis le produit et le nouveau prix.";
  api("stockProduct", AGENT_CRED_, { produit: p.produit, seuil: p.seuil, achat: p.achat, vente: Number(m[1]) });
  return "✅ " + p.produit + " : *" + fmtF_(Number(m[1])) + "* (avant " + fmtF_(p.vente) + ")";
}
// « #listes » : Cédric vérifie qu'il voit les listes WhatsApp Business et en pose une (« Client ») sur ta discussion avec toi-même, pour essai.
function agentListes_() {
  var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
    payload: JSON.stringify({ k: waKey_(), label: { test: "Client" } }) });
  var j = {}; try { j = JSON.parse(r.getContentText() || "{}"); } catch (e) {}
  var vues = j.labels || [], voulues = ["À relancer", "Demain", "RDV", "Commande", "Livré", "Client"];
  var manque = voulues.filter(function (n) { var k = function (t) { return String(t || "").toLowerCase().replace(/[^a-z0-9]/g, ""); }; return !vues.some(function (v) { return k(v) === k(n); }); });
  var m = "🏷️ Je vois " + vues.length + " liste" + (vues.length > 1 ? "s" : "") + (vues.length ? " : " + vues.join(", ") : "") + ".";
  m += manque.length ? "\n❌ Il me manque : " + manque.join(", ") + "." : "\n✅ Les 6 sont là.";
  if (j.test === "ok") m += "\n🧪 J'ai mis *Client* sur ta discussion avec toi-même. Tu la vois dans la liste Client ?";
  else if (j.test) m += "\n⚠️ Essai raté (" + j.test + ").";
  return m;
}
function waLabelProd_(produit) { var p = noAcc_(produit); for (var k in LBL_PROD_) if (p.indexOf(k) >= 0) return LBL_PROD_[k]; return ""; }
// Relancé 1 → Relancé 2 → Relancé 3 (on retient combien de relances chaque numéro a reçues)
function waLabelRel_(tel) {
  var pr = PropertiesService.getScriptProperties(), o = {}, t = last8_(tel);
  try { o = JSON.parse(pr.getProperty("AGENT_RELN") || "{}"); } catch (e) {}
  var n = Math.min(3, (o[t] || 0) + 1); o[t] = n;
  var ks = Object.keys(o); if (ks.length > 600) ks.slice(0, ks.length - 600).forEach(function (k) { delete o[k]; });
  pr.setProperty("AGENT_RELN", JSON.stringify(o));
  waLabel_(tel, ["Relancé " + n], n > 1 ? ["Relancé " + (n - 1)] : []);
}
function fmtF_(n) { return String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " F"; }
function isToday_(v) {
  var d = new Date(), a = Utilities.formatDate(d, "GMT", "dd/MM/yyyy"), b = Utilities.formatDate(d, "GMT", "yyyy-MM-dd");
  v = String(v || ""); return v.indexOf(a) >= 0 || v.indexOf(b) >= 0;
}
function agentRows_() {
  var cm = ss_().getSheetByName("Commandes"), n = cm.getLastRow();
  var from = Math.max(2, n - 1500);
  return n < 2 ? [] : cm.getRange(from, 1, n - from + 1, 26).getDisplayValues().map(function (r, i) { r.row = from + i; return r; });
}
function iaWait_(r) { return /IA à vérifier/i.test(r[9]) && !/^(livr|annul|echec|échec|prosp)/i.test(r[8]); } // commande vue par l'IA, pas encore validée par Wilfried
function cli_(r) { return r[25] || ((r[9].match(/\[Client:\s*([^\]]+)\]/) || [])[1] || ""); }
function prix_(r) { return Number(String(r[3]).replace(/\D/g, "")) || 0; }
// Chiffres pour les questions libres (« combien de messages cette semaine ? », « mon taux de conversion ? »)
// Les dernières discussions CLIENTS (jamais le chat avec Cédric), la plus récente d'abord
function agentDiscus_() {
  var msgs = []; try { msgs = waData_(2).msgs; } catch (e) {}
  var perso = {}; try { var su = suiviSheet_(); if (su.getLastRow() > 1) su.getRange(2, 1, su.getLastRow() - 1, 2).getDisplayValues().forEach(function (x) { if (x[1] === "perso") perso[last8_(x[0])] = 1; }); } catch (e) {}
  var by = {};
  msgs.forEach(function (r) { var t = last8_(r[1]); if (!t || perso[t]) return; var c = by[t] || (by[t] = { full: String(r[1]).replace(/\D/g, ""), nom: "", l: [], lastIn: "" });
    if (r[3] === "IN") { if (r[2]) c.nom = r[2]; c.lastIn = r[0]; } c.l.push((r[3] === "IN" ? "Client" : "Toi") + " " + String(r[0]).slice(11, 16) + " : « " + String(r[4]).replace(/\s+/g, " ").slice(0, 90) + " »"); });
  var list = Object.keys(by).filter(function (t) { return by[t].lastIn; }).sort(function (a, b) { return by[a].lastIn < by[b].lastIn ? 1 : -1; }).slice(0, 12);
  return "DERNIÈRES DISCUSSIONS CLIENTS (WhatsApp, la plus récente en premier ; heures GMT = Ouaga) :\n" + (list.map(function (t) { var c = by[t];
    return "• " + String(c.lastIn).slice(0, 10).split("-").reverse().slice(0, 2).join("/") + " " + String(c.lastIn).slice(11, 16) + " " + (c.nom || "?") + " (" + telTxt_(t) + ") https://wa.me/" + (c.full.length === 8 ? "226" + c.full : c.full) + "\n   " + c.l.slice(-3).join("\n   "); }).join("\n") || "aucune");
}
// Frais de livraison (payés au livreur) et d'expédition (car) : « #frais livraison 1000 » / « #frais expedition 1500 »
function agentFrais_() { try { var o = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_FRAIS") || "{}"); return { liv: Number(o.liv) || 0, exp: Number(o.exp) || 0, ok: o.liv !== undefined }; } catch (e) { return { liv: 0, exp: 0, ok: false }; } }
function agentFraisSet_(body) {
  var t = noAcc_(body), m = t.match(/(\d{1,3}(?:[ .]\d{3})+|\d{2,6})/); if (!m) throw new Error("💸 Ex : *#frais livraison 1000* ou *#frais expedition 1500*");
  var v = Number(m[1].replace(/\D/g, "")), o = {}; try { o = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_FRAIS") || "{}"); } catch (e) {}
  if (/exped|car\b|gare|province/.test(t)) o.exp = v; else o.liv = v;
  PropertiesService.getScriptProperties().setProperty("AGENT_FRAIS", JSON.stringify(o));
  return "✅ Noté : " + (/exped|car\b|gare|province/.test(t) ? "expédition" : "livraison à Ouaga") + " = *" + fmtF_(v) + "* par commande.";
}
// Coût d'une commande livrée : produit (prix d'achat × unités) + livraison (ou expédition)
function agentCoutCmd_(r, st, fr) {
  var it = null, units = 1; try { var sf = stockFor_(r[1], r[2]); if (sf) { it = sf.item; units = sf.units; } } catch (e) {}
  var prod = it && it.achat ? it.achat * units : 0, exp = (r[4] && !/ouaga/i.test(r[4])) || /\[Expédiée/.test(r[9]);
  return { prod: prod, liv: exp ? fr.exp : fr.liv, sansPrix: !(it && it.achat), nom: it ? it.produit : (agentNoProd_(r[1]) ? "?" : r[1]) };
}
// Bénéfice d'une période [a, b[ : encaissé − produits − livraisons − pub
function agentBenef_(rows, pubs, a, b, fr) {
  var frd = function (v) { var m = String(v || "").match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : 0; };
  var inP = function (t) { return t >= a && t < b; }, o = { n: 0, ca: 0, prod: 0, liv: 0, pub: 0, ret: 0, sp: 0, par: {} };
  rows.forEach(function (r) {
    if (/^livr/i.test(r[8]) && inP(frd(r[18] || r[16]))) { var c = agentCoutCmd_(r, null, fr), p = prix_(r); o.n++; o.ca += p; o.prod += c.prod; o.liv += c.liv; if (c.sansPrix) o.sp++;
      var k = o.par[c.nom] || (o.par[c.nom] = { n: 0, ca: 0, prod: 0, liv: 0 }); k.n++; k.ca += p; k.prod += c.prod; k.liv += c.liv; }
    if (/^(echec|échec)/i.test(r[8]) && inP(frd(r[17].replace(/^.*·\s*/, "") || r[0]))) o.ret++;
  });
  pubs.forEach(function (x) { if (inP(frd(String(x[0]).replace(/^'/, "")))) o.pub += Number(String(x[2]).replace(/\D/g, "")) || 0; });
  o.benef = o.ca - o.prod - o.liv - o.pub;
  return o;
}
function agentBenefTxt_(o, fr) {
  if (!o.n && !o.pub) return "aucune vente";
  var par = Object.keys(o.par).sort(function (x, y) { return o.par[y].ca - o.par[x].ca; }).map(function (k) { var v = o.par[k], m = v.ca - v.prod - v.liv; return k + " : " + v.n + " vente" + (v.n > 1 ? "s" : "") + ", marge avant pub " + fmtF_(m) + " (" + fmtF_(v.n ? Math.round(m / v.n) : 0) + "/vente)"; }).join(" ; ");
  return "encaissé " + fmtF_(o.ca) + " − produits " + fmtF_(o.prod) + " − livraisons " + fmtF_(o.liv) + (fr.ok ? "" : " (frais de livraison PAS ENCORE DONNÉS : demande-les, ex. #frais livraison 1000)") + " − pub " + fmtF_(o.pub) + " = BÉNÉFICE " + fmtF_(o.benef) +
    (o.n ? " ; coût complet d'une vente livrée (produit + livraison + pub) " + fmtF_(Math.round((o.prod + o.liv + o.pub) / o.n)) + ", bénéfice par vente " + fmtF_(Math.round(o.benef / o.n)) : "") + (o.ret ? " ; " + o.ret + " refus/retours" : "") + (o.sp ? " ; ⚠️ " + o.sp + " vente(s) sans prix d'achat connu" : "") + (par ? "\n   marge par produit : " + par : "");
}
// 6 derniers mois, mois par mois : commandes, ventes, encaissé, pub, stock acheté, bénéfice
function agentMois_() {
  var rows = agentRows_().filter(function (r) { return !iaWait_(r); }), pubs = []; try { pubs = pubRows_(); } catch (e) {}
  var fr = agentFrais_(), now = new Date(), out = [], achat = {};
  try { stockRows_().forEach(function (x) { achat[noAcc_(x.produit)] = x.achat; }); } catch (e) {}
  var mv = []; try { var ms = ss_().getSheetByName("Mouvements"), mn = ms.getLastRow(); if (mn > 1) mv = ms.getRange(Math.max(2, mn - 3000), 1, Math.min(mn - 1, 3001), 4).getDisplayValues(); } catch (e) {}
  var frd = function (v) { var m = String(v || "").match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : 0; };
  var NOMS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  for (var i = 5; i >= 0; i--) {
    var a = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1), b = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 1), d = new Date(a);
    var o = agentBenef_(rows, pubs, a, b, fr), cmd = rows.filter(function (r) { var t = frd(r[0]); return t >= a && t < b && !/^(prosp|annul|promesse)/i.test(r[8]); }).length;
    var stk = mv.filter(function (x) { var t = frd(x[0]); return t >= a && t < b && /entr|achat|reçu|recu/i.test(x[2]) && Number(x[3]) > 0; }).reduce(function (s0, x) { return s0 + Number(x[3]) * (achat[noAcc_(x[1])] || 0); }, 0);
    if (!cmd && !o.n && !o.pub && !stk) continue;
    out.push("• " + NOMS[d.getUTCMonth()] + " " + d.getUTCFullYear() + (i === 0 ? " (en cours)" : "") + " : " + cmd + " commandes, " + o.n + " ventes, encaissé " + fmtF_(o.ca) + ", pub " + fmtF_(o.pub) + ", stock acheté ~" + fmtF_(stk) + ", bénéfice " + fmtF_(o.benef) + (o.ret ? ", " + o.ret + " refus/retours" : ""));
  }
  return "MOIS PAR MOIS (6 derniers mois, d'après le Sheet ; les messages WhatsApp ne sont gardés en détail que ~45 jours) :\n" + (out.join("\n") || "pas encore de données") + "\nPour dire si l'entreprise va bien : compare le bénéfice et le nombre de ventes d'un mois à l'autre (en hausse = bien), et la pub par vente (≤ 2 000 F).";
}
function agentStats_() {
  var J = 86400000, now = new Date(), d0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  var wd = (now.getUTCDay() + 6) % 7, per = [["Aujourd'hui", d0], ["Hier", d0 - J, d0], ["Cette semaine (depuis lundi)", d0 - wd * J], ["7 derniers jours", d0 - 6 * J], ["Ce mois", Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)], ["30 derniers jours", d0 - 29 * J]];
  var fr = function (v) { var m = String(v || "").match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : 0; };
  var msgs = [], first = {}; try { msgs = waData_(45).msgs; } catch (e) {}
  var perso = {}; try { suiviSheet_().getRange(2, 1, Math.max(1, suiviSheet_().getLastRow() - 1), 2).getDisplayValues().forEach(function (x) { if (x[1] === "perso") perso[last8_(x[0])] = 1; }); } catch (e) {}
  var PUBRE = /puis-je (en savoir plus|avoir le prix)|can i get more info|more info on this|interesse par (ce|votre) (produit|article)/;
  var PRODK = [["Kit Barbe", /barbe|shampo|pomm?ade|baume|6 ?500|les 3 a|kit 3 produit/, 3], ["Kit Minceur", /minceur|maigrir|ventre|kilo|grossir|gelule|the minceur/, 3], ["Kit Maca", /maca|fesse|hanche|forme/, 3], ["Green Mask", /green|mask|masque|stick|point noir|bouton|tache|pores|3 ?500|2 ?500|flacon|visage/, 1]];
  var tx = {}, adOf = {};
  msgs.forEach(function (r) { var t = last8_(r[1]); tx[t] = (tx[t] || "") + " " + noAcc_(r[4]); if (r[5] && !adOf[t]) adOf[t] = noAcc_(r[5]); });
  var prodOf = function (t) { var best = "?", sc = 0, src = adOf[t] || ""; PRODK.forEach(function (p) { if (src && p[1].test(src)) { best = p[0]; sc = 99; } });
    var NOMS = { "Kit Barbe": /kit barbe|produit barbe|la barbe/g, "Green Mask": /green mask|masque vert/g, "Kit Minceur": /kit minceur/g, "Kit Maca": /kit maca|maca/g }; // nom écrit dans la légende de la photo → sûr
    if (sc < 99) PRODK.forEach(function (p) { var m = (tx[t] || "").match(new RegExp(p[1].source, "g")), n = NOMS[p[0]] ? ((tx[t] || "").match(NOMS[p[0]]) || []).length : 0, v = (m ? m.length * p[2] : 0) + n * 10; if (v > sc) { sc = v; best = p[0]; } }); return best; };
  var prodCmd = function (pr) { var n0 = noAcc_(pr); for (var i = 0; i < PRODK.length; i++) if (PRODK[i][1].test(n0) || n0.indexOf(noAcc_(PRODK[i][0]).split(" ").pop()) >= 0) return PRODK[i][0]; return "?"; };
  msgs = msgs.map(function (r) { return { at: new Date(r[0]).getTime(), t: last8_(r[1]), inn: r[3] === "IN", pub: r[3] === "IN" && PUBRE.test(noAcc_(r[4])) }; }).filter(function (m) { return m.at && m.t && !perso[m.t]; });
  msgs.forEach(function (m) { if (!(m.t in first) || m.at < first[m.t]) first[m.t] = m.at; });
  var rows = agentRows_().filter(function (r) { return !iaWait_(r); }), pubs = []; try { pubs = pubRows_(); } catch (e) {}
  var frais = agentFrais_();
  var out = per.map(function (p) {
    var a = p[1], b = p[2] || Infinity, inP = function (t) { return t >= a && t < b; };
    var mi = msgs.filter(function (m) { return m.inn && inP(m.at); }), cl = {}, nv = {}, pb = {}; mi.forEach(function (m) { cl[m.t] = 1; if (inP(first[m.t])) nv[m.t] = 1; if (m.pub) pb[m.t] = 1; });
    var nCl = Object.keys(cl).length, nNv = Object.keys(nv).length, nPb = Object.keys(pb).length;
    var cmd = rows.filter(function (r) { return inP(fr(r[0])) && !/^(prosp|annul|promesse)/i.test(r[8]); }).length;
    var liv = rows.filter(function (r) { return /^livr/i.test(r[8]) && inP(fr(r[16] || r[18])); }), enc = rows.filter(function (r) { return inP(fr(r[18])) && !/^annul/i.test(r[8]); }).reduce(function (x, r) { return x + prix_(r); }, 0);
    var pub = pubs.filter(function (x) { return inP(fr(String(x[0]).replace(/^'/, ""))); }).reduce(function (x, r) { return x + (Number(String(r[2]).replace(/\D/g, "")) || 0); }, 0);
    var pc = function (x, y) { return y ? Math.round(x * 1000 / y) / 10 + " %" : "—"; };
    var bp = {}; Object.keys(pb).forEach(function (t) { var k = prodOf(t); bp[k] = bp[k] || { d: 0, c: 0, v: 0 }; bp[k].d++; });
    rows.forEach(function (r) { var k = prodCmd(r[1]); if (inP(fr(r[0])) && !/^(prosp|annul|promesse)/i.test(r[8])) { bp[k] = bp[k] || { d: 0, c: 0, v: 0 }; bp[k].c++; } if (/^livr/i.test(r[8]) && inP(fr(r[16] || r[18]))) { bp[k] = bp[k] || { d: 0, c: 0, v: 0 }; bp[k].v++; } });
    var parP = Object.keys(bp).sort(function (x, y) { return bp[y].d - bp[x].d; }).map(function (k) { return k + " " + bp[k].d + " discussions, " + bp[k].c + " cmd, " + bp[k].v + " ventes" + (bp[k].d ? " (" + pc(bp[k].v, bp[k].d) + ")" : ""); }).join(" ; ");
    return "• " + p[0] + " : " + nPb + " nouvelles discussions venues de la pub (message automatique « Puis-je en savoir plus »), " + nNv + " nouveaux contacts en tout, " + nCl + " personnes ont écrit, " + mi.length + " messages reçus au total (une personne envoie souvent plusieurs messages), " + cmd + " commandes, " + liv.length + " ventes livrées, encaissé " + fmtF_(enc) + ", pub " + (pub ? fmtF_(pub) : "non notée") +
      " | conversion nouveaux contacts → commandes " + pc(cmd, nNv) + ", nouveaux contacts → ventes " + pc(liv.length, nNv) + ", coût par nouvelle discussion pub " + (pub && nPb ? fmtF_(Math.round(pub / nPb)) : "—") + ", commandes → livrées " + pc(liv.length, cmd) + (pub && liv.length ? ", pub par vente " + fmtF_(Math.round(pub / liv.length)) : "") + (parP ? "\n   par produit : " + parP : "") + "\n   argent : " + agentBenefTxt_(agentBenef_(rows, pubs, p[1], p[2] || Infinity, frais), frais);
  });
  return "CHIFFRES (messages WhatsApp clients des 45 derniers jours, sans les contacts perso ; commandes vues par l'IA et non validées exclues) :\n" + out.join("\n") + "\n(Produit d'une discussion : titre de la pub si connu, sinon deviné d'après la conversation, « ? » si on ne sait pas.)\nRepères : pub par vente ≤ 2 000 F (Green Mask : viser ≤ 1 000 F, marge ~2 500 F) ; Kit Minceur marge ~4 000 F.";
}
function agentJour_() {
  var all = agentRows_(), ia = all.filter(iaWait_); all = all.filter(function (r) { return !iaWait_(r); });
  var recues = all.filter(function (r) { return isToday_(r[0]) && !/^(prospect|annul)/i.test(r[8]); });
  var nouv = all.filter(function (r) { return /^nouv/i.test(r[8]); });
  var aLivrer = all.filter(function (r) { return /^(confirm|en livr|reprog)/i.test(r[8]); });
  var livrees = all.filter(function (r) { return /^livr/i.test(r[8]) && isToday_(r[16]); });
  var cash = all.filter(function (r) { return isToday_(r[18]) && !/^annul/i.test(r[8]); }).reduce(function (s, r) { return s + prix_(r); }, 0);
  var line = function (r) { return "👉 " + (cli_(r) || "Client") + " · " + r[1] + (r[5] ? " · " + r[5] : ""); };
  var t = ["📅 *Point de " + Utilities.formatDate(new Date(), "GMT", "HH'h'mm") + "*",
    "🛒 " + recues.length + " reçue" + (recues.length > 1 ? "s" : "") + " · ✅ " + livrees.length + " livrée" + (livrees.length > 1 ? "s" : "") + " · 💰 encaissé aujourd'hui " + fmtF_(cash)];
  if (nouv.length) { t.push("", "📞 *À appeler : " + nouv.length + "*"); nouv.slice(-5).forEach(function (r) { t.push(line(r)); }); if (nouv.length > 5) t.push("… +" + (nouv.length - 5)); }
  if (aLivrer.length) { t.push("", "🛵 *À livrer : " + aLivrer.length + "*"); aLivrer.slice(-5).forEach(function (r) { t.push(line(r)); }); if (aLivrer.length > 5) t.push("… +" + (aLivrer.length - 5)); }
  if (ia.length) t.push("", "🤖 *Vues par l'IA, à valider : " + ia.length + "* (pas comptées)");
  if (!nouv.length && !aLivrer.length) t.push("", "😎 Rien en attente");
  return t.join("\n");
}
function agentStock_() {
  var st = stockRows_();
  if (!st.length) return "📦 Stock vide";
  return ["📦 *Stock*"].concat(st.map(function (x) { return (x.stock <= 0 ? "🔴 " : x.stock <= x.seuil ? "🟠 " : "🟢 ") + x.produit + " : " + x.stock; })).join("\n");
}
// #relance : clients à relancer, chacun avec un lien WhatsApp et un message déjà écrit. Wilfried clique et envoie lui-même.
function agentRelance_() {
  var all = agentRows_(), now = Date.now(), seen = {}, list = [];
  var when = function (v) { var m = String(v || "").match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : 0; };
  for (var i = all.length - 1; i >= 0 && list.length < 8; i--) {
    var r = all[i], st = String(r[8]), tel = last8_(r[6]);
    if (!tel || seen[tel]) continue;
    if (isToday_(r[11])) { seen[tel] = 1; continue; } // déjà relancé aujourd'hui
    var age = now - when(r[0]), k = "";
    if (/^nouv/i.test(st) && age > 3600000) k = "nouv";
    else if (/^(injoign|reprog)/i.test(st)) k = "injoi";
    else if (/^promesse/i.test(st)) { var dr = when(r[23]); if (!dr || dr <= now) k = "prom"; }
    else if (/^prospect/i.test(st) && age < 3 * 86400000) k = "prosp";
    seen[tel] = 1;
    if (k) list.push({ r: r, k: k, tel: tel });
  }
  if (!list.length) return "🔁 Personne à relancer pour le moment 👍";
  var ic = { nouv: "📞", injoi: "📵", prom: "🤝", prosp: "👀" }, code = { nouv: "n", injoi: "i", prom: "m", prosp: "p" };
  var lb = { nouv: "pas confirmée", injoi: "injoignable", prom: "a promis", prosp: "numéro laissé" };
  var enc = function (v) { return encodeURIComponent(v).replace(/%20/g, "+"); };
  var t = ["🔁 *" + list.length + " à relancer* · touche le lien 👇"];
  list.forEach(function (x, n) {
    var nom = cli_(x.r), p = String(x.r[1] || "").replace(/\s*\(.*\)\s*$/, ""), pre = nom && !/^client/i.test(nom) ? nom.split(" ")[0] : "";
    var who = pre || x.tel.replace(/(\d{2})(?=\d)/g, "$1 ");
    t.push("", ic[x.k] + " *" + who + "* · " + p + " · _" + lb[x.k] + "_",
      waLink_(x.tel, code[x.k], pre, p));
  });
  return t.join("\n");
}
// ---------- Tour de l'agent (09/12) : UNE question à la fois, réponses par chiffre (1, 2, 3) ----------
// Toutes les 2 h de 8 h à 21 h (déclencheur agentTour). Règles simples, sans IA (gratuit).
// Une question en attente est gardée dans la propriété AGENT_Q ; Wilfried répond « 1 », « 2 »… et la suivante arrive tout de suite.
// Points argent + stock à heures fixes (choix de Wilfried, 11/12) : 12 h, 15 h, 17 h, 20 h. Appelé par le tour ET à chaque message reçu.
function agentPointFixe_() {
  var h = Number(Utilities.formatDate(new Date(), "GMT", "H")), q = agentPending_();
  var pr0 = PropertiesService.getScriptProperties(), cle = agentToday_() + "-" + h;
  if ([12, 15, 18, 20].indexOf(h) < 0 || pr0.getProperty("AGENT_FINH") === cle || !agentMatinDay_() || agentWaitOn_() || agentFocusOn_() || (q && Date.now() - q.at < 10 * 60000)) return false;
  pr0.setProperty("AGENT_FINH", cle); agentFocus_("argent", "⏰ *Point argent et stock de " + h + " h*", true); return true; // les chiffres du tunnel : point séparé toutes les 2 h (agentTunnelPoint_)
}
// Rappels posés par le cerveau : vérifiés à chaque message WhatsApp reçu (les clients écrivent souvent) et à chaque tour.
function agentRappels_() {
  var pr = PropertiesService.getScriptProperties(), l = []; try { l = JSON.parse(pr.getProperty("AGENT_RAPPELS") || "[]"); } catch (e) {}
  if (!l.length) return; var now = Date.now(), dus = l.filter(function (r) { return r.at <= now; }); if (!dus.length) return;
  var c = CacheService.getScriptCache(); if (c.get("rap_busy")) return; c.put("rap_busy", "1", 30);
  pr.setProperty("AGENT_RAPPELS", JSON.stringify(l.filter(function (r) { return r.at > now; })));
  dus.forEach(function (r) { agentReply_("⏰ " + r.t); });
}
function agentTour() {
  try { agentRappels_(); } catch (e) {}
  try { if (!PropertiesService.getScriptProperties().getProperty("TUN_TRIG")) { installerTunnel(); PropertiesService.getScriptProperties().setProperty("TUN_TRIG", "1"); } } catch (e) {}
  try { agentTunnelChk_(true); } catch (e) {}
  var h = Number(Utilities.formatDate(new Date(), "GMT", "H"));
  try { agentGarde_(h); } catch (e) {}
  if (h < 8 || h > 21) return;
  try { agentTunnelPoint_(h); } catch (e) {} // point tunnel toutes les 2 h, bilan du soir à 20 h
  var q = agentPending_();
  // Points argent + stock à heures fixes (choix de Wilfried, 11/12) : 12 h, 15 h, 17 h, 20 h. Déclencheur agentTour : TOUTES LES HEURES.
  if (agentPointFixe_()) return;
  if (h % 2) return; // les autres tours : heures paires seulement
  if (q && Date.now() - q.at < 2 * 3600000) return; // il n'a pas encore répondu : on n'en rajoute pas
  if (agentWaitOn_()) return;
  if (h >= 9 && !agentMatinDay_()) { agentMatin(); return; }
  if (!agentFocusOn_() && agentAvantMatin_()) return; // avant son bonjour : rien // secours si le réveil de 8 h 30 n'a pas sonné
  agentAsk_(q && q.key);
}
// ---------- Plan B (10/12) : alerte si WhatsApp ne reçoit plus rien, sauvegarde du Sheet chaque semaine ----------
function agentGarde_(h) {
  var pr = PropertiesService.getScriptProperties(), now = Date.now();
  if (h >= 9 && h <= 21) {
    var sh = msgSheet_(), n = sh.getLastRow(), last = n > 1 ? new Date(sh.getRange(n, 1).getDisplayValue()).getTime() : 0, min = last ? Math.round((now - last) / 60000) : 0;
    var down = pr.getProperty("AGENT_DOWN");
    if (last && min >= 90 && !down) { pr.setProperty("AGENT_DOWN", String(now)); agentReply_("🚨 *WhatsApp : plus aucun message reçu depuis " + (min >= 120 ? Math.round(min / 60) + " h" : min + " min") + ".*\nVérifie : 1) le téléphone a internet, 2) l'app WillShop → WhatsApp → Connecter (QR), 3) Railway (Evolution) est en marche."); }
    else if (last && min < 30 && down) { pr.deleteProperty("AGENT_DOWN"); agentReply_("✅ WhatsApp remarche : les messages arrivent de nouveau."); }
  }
  var bk = Number(pr.getProperty("AGENT_BACKUP") || 0);
  if (now - bk > 7 * 86400000) agentSauvegarde_();
}
// Copie de toutes les feuilles dans un nouveau fichier « Sauvegarde WillShop jj-mm-aaaa » (dans ton Google Drive)
function agentSauvegarde_() {
  var src = ss_(), d = Utilities.formatDate(new Date(), "GMT", "dd-MM-yyyy"), dst = SpreadsheetApp.create("Sauvegarde WillShop " + d);
  src.getSheets().forEach(function (sh) { var c = sh.copyTo(dst); c.setName(sh.getName()); });
  var f = dst.getSheets()[0]; if (dst.getSheets().length > 1 && f.getLastRow() === 0) dst.deleteSheet(f);
  PropertiesService.getScriptProperties().setProperty("AGENT_BACKUP", String(Date.now()));
  return dst.getUrl();
}
// ---------- Routine du matin (8 h 30) : relances d'abord, puis stock et caisse ----------
// Réveil : déclencheur « agentMatin », tous les jours entre 8 h et 9 h (créé dans Déclencheurs).
function agentToday_() { return Utilities.formatDate(new Date(), "GMT", "yyyyMMdd"); }
function agentMatinDay_() { try { var o = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_MATIN") || "{}"); return o.d === agentToday_() ? o : null; } catch (e) { return null; } }
function agentMatinOn_() { var o = agentMatinDay_(); return !!(o && o.on); }
function agentMatin(force) {
  if (!force && agentMatinDay_()) return; // déjà fait aujourd'hui
  var pr = PropertiesService.getScriptProperties();
  pr.setProperty("AGENT_MATIN", JSON.stringify({ d: agentToday_(), on: true, ph: 1 }));
  pr.deleteProperty("AGENT_RELMSG");
  pr.deleteProperty("AGENT_Q");
  var boss = "";
  try { boss = (team_().filter(function (m) { return /direct|ceo/i.test(m.role) && m.actif !== false; })[0] || {}).nom || ""; } catch (e) {}
  boss = String(boss).split(" ")[0];
  if (!force) { pr.setProperty("AGENT_MATIN", JSON.stringify({ d: agentToday_(), on: false, wait: true })); return; } // 11/12 : le matin commence quand WILFRIED écrit « bonjour » (rien avant)
  agentAsk_(null, "");
}
var AGENT_PH_ = { 1: "", 2: "", 3: "", 4: "" }; // 1 le point (argent, pub, stock) · 2 relances · 3 ordre · 4 rendez-vous
// Date visée par un message client (« demain », « jeudi », « ce soir »…) ; 0 si rien
function agentRdvDate_(txt, atIso) {
  var t = noAcc_(txt), d = new Date(String(atIso).slice(0, 10) + "T00:00:00Z").getTime(), J = 86400000;
  if (!d) return 0;
  if (/apres.?demain/.test(t)) return d + 2 * J;
  if (/\bdemain\b/.test(t)) return d + J;
  var jours = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
  for (var i = 0; i < 7; i++) if (new RegExp("\\b" + jours[i] + "\\b").test(t)) { var w = new Date(d).getUTCDay(), k = (i - w + 7) % 7; return d + (k || 7) * J; }
  if (/\b(ce soir|cet apres.?midi|aujourd'?hui|tout a l'heure)\b/.test(t)) return d;
  var md = t.match(/\b(?:le\s+)?([0-3]?\d)\s*\/\s*([01]?\d)\b(?!\s*\/?\s*\d)/); // « le 15/12 »
  if (md && +md[1] >= 1 && +md[1] <= 31 && +md[2] >= 1 && +md[2] <= 12) { var y = new Date(d).getUTCFullYear(), dd = Date.UTC(y, +md[2] - 1, +md[1]); if (dd < d) dd = Date.UTC(y + 1, +md[2] - 1, +md[1]); if (dd > d && dd - d < 60 * J) return dd; }
  return 0;
}
// Toutes les questions du matin, dans l'ordre. ph = étape (1 relances, 2 mise en ordre, 3 rendez-vous)
function agentMatinList_(phs) { // phs : seulement ces étapes (plus rapide) ; rien = toutes
  var need2 = !phs || phs.indexOf(2) >= 0, need3 = !phs || phs.indexOf(3) >= 0;
  var now = Date.now(), all = agentRows_(), skip = agentSkip_(), out = [], seen = {}, allIa = all; all = all.filter(function (r) { return !iaWait_(r); });
  var when = function (v) { var m = String(v || "").match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : 0; };
  var d0 = new Date(); var today0 = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate()), J = 86400000;
  var jours = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"], jourAuj = jours[d0.getUTCDay()];
  var nm = function (r) { var c = cli_(r); return c ? c.split(" ")[0] : telTxt_(last8_(r[6])); };
  var lien = waLink_;
  var fait = [{ l: "Message envoyé ✅", a: { say: "👍" } }, { l: "Pas besoin", a: { say: "👌" } }];
  var MSGK = { l: "on passe le livrer aujourd'hui ?", n: "confirmer la commande", i: "on a essayé d'appeler", r: "excuses pour le retard", m: "comme promis, on livre aujourd'hui ?", s: "tu es toujours intéressé ?", d: "rappel du jour convenu" };
  // Fiche claire : qui, quoi, ce qui s'est passé, puis le lien avec le message déjà écrit
  var fiche = function (ico, who, t, info, quoi, k, p) {
    var c0 = L[t] || {}; if (!pend[t]) pend[t] = { t: t, who: who, k: k, p: p, cv: (c0.cv || []).slice(-15), quoi: quoi };
    return ico + " *" + who + "*" + (info ? " · " + info : "") + "\n" + quoi + "\n👉 {{L" + t + "}}";
  };
  var LV = livLignes_(all);
  var add = function (q) { if (livQ_(q.key, LV)) return; if (skip.indexOf(q.key) < 0 && !seen[q.key]) { seen[q.key] = 1; out.push(q); } };
  var openTel = {}, rdvRow = {}, pend = {}, L = {}; // pend : liens à écrire à la fin (message adapté par l'IA)
  all.forEach(function (r) { if (!/^(livr|annul|echec|échec|prospect)/i.test(r[8])) openTel[last8_(r[6])] = 1; });
  // Commandes dont la livraison est prévue aujourd'hui (« Demain » créée hier, « jeudi », « 10/12 »)
  var auj = Utilities.formatDate(d0, "GMT", "dd/MM");
  all.forEach(function (r) {
    if (!/^(confirm|en livr|reprog|nouv)/i.test(r[8])) return;
    var j = noAcc_(r[7]);
    if ((/demain/.test(j) && when(r[0]) >= today0 - J && when(r[0]) < today0) || j.indexOf(jourAuj) >= 0 || String(r[7]).indexOf(auj) >= 0) rdvRow[r.row] = 1;
  });
  if (need2) { // ===== Étape 1 : relances de messages (WhatsApp des 3 derniers jours, une seule par client) =====
  var w = waData_(25), pause = {}, iso = function (ms) { return new Date(now - ms).toISOString(); }; // 25 jours : relances J1 → J21
  w.suivi.forEach(function (x) { if (/perso|stop/i.test(x[1]) || (/pause/i.test(x[1]) && x[2] > new Date().toISOString())) pause[last8_(x[0])] = 1; });
  w.msgs.forEach(function (m) { var t = last8_(m[1]); if (!t || pause[t]) return;
    var fd = String(m[1]).replace(/\D/g, ""); if (fd.length > 8) WA_FULL_[t] = fd;
    var x = L[t] || (L[t] = { tel: t, nom: "", ins: [], insAt: [], out: 0 }); if (m[2] && m[3] === "IN") x.nom = m[2]; x.at = m[0]; x.sens = m[3];
    (x.cv || (x.cv = [])).push((m[3] === "IN" ? "Client : " : "Toi : ") + String(m[4] || "").replace(/\s+/g, " ").slice(0, 160));
    if (m[3] === "IN") { x.ins.push(String(m[4] || "")); x.insAt.push(m[0]); } else { x.out++; x.lastOut = m[0]; } });
  var prods = stockRows_().map(function (s) { return s.produit; });
  var chaud = /(livr|command|je (le |la )?(veux|prends)|combien|prix|quartier|envoy|disponible|dispo\b|payer|interess)/i;
  var court = function (s) { s = String(s).replace(/\s+/g, " ").trim(); return s.length > 70 ? s.slice(0, 67) + "…" : s; };
  var merciRe = /^\s*(ok|okay|merci|d.?accord|dac|bien re[cç]u|👍|🙏|❤️)[\s!.]*\S{0,12}\s*$/i;
  var cats = { pub: [], oubli: [], stop: [] }, rdv = [], livTel = {}, jcand = []; // livTel : clients déjà livrés → suivi (SAV), pas une vente
  all.forEach(function (r) { if (/^livr/i.test(r[8])) livTel[last8_(r[6])] = agentNoProd_(r[1]) ? "ton produit" : r[1]; });
  Object.keys(L).forEach(function (t) {
    var x = L[t], who = x.nom ? x.nom.split(" ")[0] : telTxt_(t), txt = x.ins.join(" "), last = x.ins[x.ins.length - 1] || "";
    var p = prods.filter(function (pp) { return noAcc_(txt).indexOf(noAcc_(pp).split(" ").slice(-1)[0]) >= 0; })[0] || "";
    var hot = chaud.test(txt) ? "🔥 " : "", c = { hot: !!hot, at: x.at };
    // rendez-vous : un message du client qui vise aujourd'hui
    for (var i = x.ins.length - 1; i >= 0; i--) {
      var dv = agentRdvDate_(x.ins[i], x.insAt[i]);
      if (dv === today0 && String(x.insAt[i]).slice(0, 10) < new Date(today0).toISOString().slice(0, 10)) {
        var dep = /(depot|payer|paye|envoy|transf|orange|moov|argent|l'?argent)/i.test(noAcc_(x.ins[i])), dem = today0 - new Date(String(x.insAt[i]).slice(0, 10) + "T00:00:00Z").getTime() === J;
        if (x.lastOut && x.lastOut.slice(0, 10) === new Date(today0).toISOString().slice(0, 10)) return; // déjà écrit aujourd'hui
        rdv.push({ ph: 2, rel: 1, dem: dem, key: "mrdv" + t, t: fiche(dem ? "🌅" : dep ? "💰" : "📅", who, t, p, (dem ? "*Demain* · avait dit hier" : "*RDV* · avait dit le " + String(x.insAt[i]).slice(8, 10) + "/" + String(x.insAt[i]).slice(5, 7)) + " : « " + court(x.ins[i]) + " »\nC'est aujourd'hui !", dep ? "d" : "m", p),
          o: [{ l: "C'est fait ✅", a: { chk: [{ t: t, who: who, rdv: 1 }] } }, { l: "Déjà fait", a: { say: "👌", lbl: [t, [], ["Demain", "RDV"]] } }, { l: "Pas besoin", a: { say: "👌" } }] });
        return;
      }
    }
    if (openTel[t]) return; // déjà une commande en cours : on la traite à l'étape 2
    var cl = livTel[t]; if (cl) p = cl;
    var merci = merciRe.test(last) || (/\b(merci|bien re[cç]u|j'?ai re[cç]u)\b/i.test(last) && !/\?/.test(last));
    if (x.at < iso(3 * J)) { if (!cl) jcand.push({ t: t, who: who, p: p, x: x, hot: !!hot, last: last }); return; } // plus vieux : séquence J1 → J21
    if (x.sens === "IN" && !x.out && x.at < iso(30 * 60000) && !merci) {
      c.i = { t: t, who: who, k: cl ? "c" : "r", p: p, cv: x.cv.slice(-15), l: (cl ? "🧴 " : hot) + "📣 *" + who + "* : « " + court(last) + " »" }; cats.pub.push(c);
    } else if (x.sens === "IN" && x.at < iso(30 * 60000) && !merci) {
      c.i = { t: t, who: who, k: cl ? "c" : "r", p: p, cv: x.cv.slice(-15), l: (cl ? "🧴 " : hot) + "💬 *" + who + "* : « " + court(last) + " »" }; cats.oubli.push(c);
    } else if (!cl) jcand.push({ t: t, who: who, p: p, x: x, hot: !!hot, last: last }); // silence : séquence J1 → J21 (une cliente livrée qui ne répond plus : pas de relance)
  });
  var tri = function (a, b) { return (b.hot - a.hot) || (a.at < b.at ? 1 : -1); }, n1 = 0;
  var its = [];
  ["pub", "oubli", "stop"].forEach(function (k) { cats[k].sort(tri).forEach(function (c) { if (its.length < 15) its.push(c.i); }); });
  // Séquence de relance des prospects : J1, J2, J3, J7, J14, J21 après le 1er message (jusqu'à ce qu'il achète)
  var SEQ = [1, 2, 3, 7, 14, 21], inIts = {}, rdvT = {}, jits = [];
  its.forEach(function (x) { inIts[x.t] = 1; }); rdv.forEach(function (q) { rdvT[q.key.slice(4)] = 1; });
  jcand.forEach(function (c) {
    var x = c.x; if (inIts[c.t] || rdvT[c.t] || openTel[c.t] || !x.insAt.length) return;
    var d1 = new Date(String(x.insAt[0]).slice(0, 10) + "T00:00:00Z").getTime(), age = Math.round((today0 - d1) / J);
    if (age < 1 || age > 28) return;
    var dep0 = Number(PropertiesService.getScriptProperties().getProperty("AGENT_DEPART") || 0); if (dep0 && d1 < dep0 - 7 * J) return; // nouveau départ : les prospects d'avant (plus de 7 jours) sont archivés, plus relancés
    var step = SEQ.filter(function (s) { return s <= age; }).pop(), due = d1 + step * J;
    if (x.lastOut && new Date(String(x.lastOut).slice(0, 10) + "T00:00:00Z").getTime() >= due) return; // déjà relancé à cette étape
    jits.push({ t: c.t, who: c.who, k: "j", p: c.p, cv: x.cv.slice(-15), step: step, hot: c.hot, quoi: "Relance J" + step + " (1er message le " + String(x.insAt[0]).slice(8, 10) + "/" + String(x.insAt[0]).slice(5, 7) + "), pas encore acheté",
      l: (c.hot ? "🔥 " : "") + "🔁 *" + c.who + "* · *J" + step + "*" + (c.last ? " : « " + court(c.last) + " »" : "") });
  });
  jits.sort(function (a, b) { return (a.step - b.step) || (b.hot - a.hot); });
  jits.slice(0, Math.max(0, 30 - its.length - rdv.length)).forEach(function (x) { its.push(x); });
  its = its.filter(function (x) { return skip.indexOf("mrel" + x.t) < 0; });
  rdv.sort(function (a, b) { return (b.dem ? 1 : 0) - (a.dem ? 1 : 0); }).forEach(add); // « Demain » d'abord, puis les RDV du jour
  its.forEach(function (x) { if (!pend[x.t]) pend[x.t] = x;
    add({ ph: 2, key: "mrel" + x.t, rel: 1, t: x.l + (/\d/.test(x.who) ? "" : "\n📱 " + telTxt_(x.t)) + "\n👉 {{L" + x.t + "}}\n\nTouche le lien, envoie, puis dis-moi 👇",
      o: [{ l: "C'est fait ✅", a: { chk: [{ t: x.t, who: x.who, c: x.k === "c" ? 1 : 0 }] } }, { l: "Pas besoin", a: { say: "👌" } }].concat(x.k === "j" || x.k === "s" ? [{ l: "Plus intéressé 🛑", a: { stop: x.t } }] : []).concat([{ l: "Pause ⏸️", a: { pause: 1 } }]) }); });
  } // fin relances
  if (need3) { // ===== Étape 2 : mettre de l'ordre =====
  agentVeilleQs_(add, 3); // « c'est une commande ? » : APRÈS le point argent (choix de Wilfried, 11/12)
  agentIaQs_(allIa, add, 3);
  agentVerQs_(all, add, 3);
  var expe = function (r) { return (r[4] && !/ouaga/i.test(r[4])) || /\b(bobo|koudougou|ouahigouya|kaya|banfora|fada|tenkodogo|dedougou|dori|gaoua|ziniare|pouytenga|koupela|lome|abidjan|niamey|bamako|accra|cotonou|togo|ghana|mali|niger|benin|cote d.?ivoire)\b/.test(noAcc_(r[5])); };
  // ----- Expéditions (hors Ouaga) : dépôt d'avance → expédiée (compagnie) → colis récupéré -----
  all.filter(function (r) { return expe(r) && !/^(livr|annul|echec|échec|prosp)/i.test(r[8]) && when(r[0]) < today0 && now - when(r[0]) < 10 * J; })
    .forEach(function (r) { var t = last8_(r[6]), ville = r[5] || r[4], info = r[1] + " · " + fmtF_(prix_(r)) + " · 🚌 " + ville, ship = (String(r[9]).match(/\[Expédiée ([^\]]+)\]/) || [])[1];
      if (ship) add({ ph: 3, key: "mexr" + r.row, row: r.row, t: fiche("🚌", nm(r), t, info, "Expédiée (" + ship + ") : il a récupéré son colis ?", "e", r[1]),
        o: [{ l: "Oui, colis récupéré ✅", a: { row: r.row, recu: 1 } }, { l: "Message envoyé", a: { say: "👍" } }, { l: "Pas encore", a: { say: "👌" } }] });
      else if (r[18]) add({ ph: 3, key: "mexs" + r.row, row: r.row, t: "🚌 *" + nm(r) + "* · " + info + "\n✅ Payé d'avance : à expédier. Par quelle compagnie ?",
        o: [{ l: "STAF", a: { row: r.row, ship: "STAF", n0: r[9] } }, { l: "TSR", a: { row: r.row, ship: "TSR", n0: r[9] } }, { l: "Rahimo", a: { row: r.row, ship: "Rahimo", n0: r[9] } }, { l: "Autre compagnie", a: { row: r.row, ship: "autre", n0: r[9] } }, { l: "Pas encore expédiée", a: { say: "👌 Je te redemande demain." } }] });
      else add({ ph: 3, key: "mexp" + r.row, row: r.row, t: fiche("🚌", nm(r), t, info, "Expédition : attend son dépôt (" + fmtF_(prix_(r)) + " + 1 000 F).", "x", r[1]),
        o: [{ l: "Dépôt reçu (Orange Money)", a: { row: r.row, mode: "Orange Money" } }, { l: "Message envoyé ✅", a: { say: "👍" } }, { l: "Pas une vraie commande", a: { row: r.row, statut: "Prospect" } }, { l: "Annulée", a: { row: r.row, statut: "Annulée" } }] });
    });
  all.filter(function (r) { return !rdvRow[r.row] && !expe(r) && /^(confirm|en livr|reprog)/i.test(r[8]) && when(r[0]) < today0 && !(/demain/i.test(r[7]) && when(r[0]) >= today0 - J); })
    .forEach(function (r) { var t = last8_(r[6]);
      var parIA = agentNoProd_(r[1]) || /IA à vérifier/i.test(r[9]);
      add({ ph: 3, key: "mliv" + r.row, row: r.row, t: fiche("🛵", nm(r), t, r[1] + " · " + fmtF_(prix_(r)) + (r[5] ? " · " + r[5] : ""), parIA ? "🤖 Notée par l'IA le " + String(r[0]).slice(0, 5) + " : vraie commande ou juste intéressé ?" : "Commande du " + String(r[0]).slice(0, 5) + ", pas encore livrée.", "l", r[1]),
      o: [{ l: "Message envoyé, on livre aujourd'hui", a: { say: "👍 Je la garde pour aujourd'hui." } }, { l: "Déjà livrée, payée cash", a: { row: r.row, livre: 1, mode: "Espèces" } },
          { l: "Déjà livrée, payée Orange Money", a: { row: r.row, livre: 1, mode: "Orange Money" } }, { l: "Annulée", a: { row: r.row, statut: "Annulée" } }, { l: "Pas une vraie commande", a: { row: r.row, statut: "Prospect" } }] }); });
  all.filter(function (r) { return !rdvRow[r.row] && !expe(r) && /^(nouv|injoign)/i.test(r[8]) && now - when(r[0]) > 12 * 3600000 && now - when(r[0]) < 4 * J; })
    .forEach(function (r) { var inj = /^injoign/i.test(r[8]), t = last8_(r[6]);
      add({ ph: 3, key: "mcmd" + r.row, row: r.row, t: fiche("📞", nm(r), t, r[1] + " · " + fmtF_(prix_(r)) + (r[5] ? " · " + r[5] : ""), inj ? "Commande du " + String(r[0]).slice(0, 5) + " : injoignable au téléphone." : "A commandé le " + String(r[0]).slice(0, 5) + ", pas encore confirmé.", inj ? "i" : "n", r[1]),
        o: [{ l: "Message envoyé ✅", a: { say: "👍" } }, { l: "Annulée", a: { row: r.row, statut: "Annulée" } }, { l: "Pas une vraie commande", a: { row: r.row, statut: "Prospect" } }, { l: "Plus tard", a: { say: "👌" } }] }); });
  } // fin mise en ordre
  add({ ph: 1, key: "mstk", t: "📦 Tu as reçu de la marchandise depuis hier ?", o: [{ l: "Oui", a: { wait: "stock", say: "👍 Dis-moi ce que tu as reçu, comme tu veux (écrit ou vocal)." } }, { l: "Non", a: { say: "👌" } }] });
  var st = stockRows_().filter(function (x) { return x.stock > 0 || x.stock <= x.seuil; });
  if (st.length) add({ ph: 1, key: "minv", t: "📦 L'app dit que tu as :\n" + st.map(function (x) { return (x.stock <= 0 ? "🔴 " : x.stock <= x.seuil ? "🟠 " : "🟢 ") + x.produit + " : *" + x.stock + "*"; }).join("\n") + "\n\nC'est ce que tu as vraiment ?",
    o: [{ l: "Oui, c'est juste", a: { say: "👌 Stock OK." } }, { l: "Non, je corrige", a: { wait: "inv", say: "👍 Dis-moi les bons chiffres, comme tu veux." } }] });
  var hier = Utilities.formatDate(new Date(now - J), "GMT", "dd/MM/yyyy"), hp = all.filter(function (r) { return String(r[18]).indexOf(hier) >= 0 && !/^annul/i.test(r[8]); });
  var tot = hp.reduce(function (s2, r) { return s2 + prix_(r); }, 0);
  var recu = all.filter(function (r) { return String(r[0]).indexOf(hier) === 0 && !/^prosp/i.test(r[8]); }).length;
  var pubH = 0, pubOk = false; try { pubRows_().forEach(function (x) { if (String(x[0]).replace(/^'/, "") === hier) { pubOk = true; pubH += Number(String(x[2]).replace(/\D/g, "")) || 0; } }); } catch (e) {}
  var bas = stockRows_().filter(function (x) { return x.stock <= x.seuil; }).map(function (x) { return (x.stock <= 0 ? "🔴 " : "🟠 ") + x.produit + " " + x.stock; });
  add({ ph: 1, key: "mcai", t: "📊 *Le point d'hier*\n💰 Encaissé : *" + fmtF_(tot) + "* (" + hp.length + " vente" + (hp.length > 1 ? "s" : "") + ")\n🛒 Commandes reçues : *" + recu + "*\n📣 Pub : " + (pubOk ? "*" + fmtF_(pubH) + "*" + (hp.length ? " → " + fmtF_(Math.round(pubH / hp.length)) + " par vente" + (pubH / hp.length > 2000 ? " ⚠️" : " ✅") : " → 0 vente ⚠️") : "pas notée") + (bas.length ? "\n📦 Stock bas : " + bas.join(" · ") : "\n📦 Stock : OK") + "\n\nL'encaissé est juste ?", o: [{ l: "Oui, c'est juste", a: { say: "👌" } }, { l: "Non, il manque", a: { wait: 1, say: "👍 Dis-moi qui a payé et combien." } }] });
  if (!pubOk) add({ ph: 1, key: "mpub", t: "📣 Combien tu as dépensé en pub hier (en F) ?", o: [{ l: "Je te dis", a: { wait: "pub", say: "👍 Dis-moi combien, comme tu veux (écrit ou vocal)." } }, { l: "Pas de pub hier", a: { say: "👌" } }] });
  add({ ph: 1, key: "mdep", t: "💸 Tes dépenses depuis le dernier compte ?\n_(tout, même petit : essence, crédit, manger…)_", o: [{ l: "Je te dis", a: { wait: "dep", say: "👍 Dis-les toutes (écrit ou vocal)." } }, { l: "Rien dépensé", a: { say: "👌" } }] });
  var cprev = {}; try { cprev = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_CAISSE") || "{}"); } catch (e) {}
  add({ ph: 1, key: "mcash", t: "💵 Combien tu as en main " + (Number(Utilities.formatDate(new Date(), "GMT", "H")) < 12 ? "ce matin" : "maintenant") + " (cash + Orange Money) ?" + (cprev.m !== undefined ? "\n_Dernier compte (" + cprev.j + ") : " + fmtF_(cprev.m) + "_" : ""), o: [{ l: "Je te dis", a: { wait: "caisse", say: "👍 Dis-moi combien, comme tu veux (écrit ou vocal)." } }, { l: "Plus tard", a: { say: "👌" } }] });
  var skp = agentSkip_();
  if (skp.indexOf("mcash") >= 0 && (skp.indexOf("minv") >= 0 || !st.length)) { var cnb = agentCaisseNow_(), bas2 = stockRows_().filter(function (x) { return x.stock <= x.seuil; });
    add({ ph: 1, key: "mbase", t: "🌅 *Base " + (Number(Utilities.formatDate(new Date(), "GMT", "H")) >= 16 ? "de ce soir" : "du jour") + "*\n💵 En main : *" + fmtF_(cnb ? cnb.now : 0) + "*\n📦 " + stockRows_().map(function (x) { return x.produit + " " + x.stock; }).join(" · ") + (bas2.length ? "\n🛒 À racheter : " + bas2.map(function (x) { return x.produit; }).join(", ") : ""), o: [{ l: "OK 👍", a: { say: "👌" } }, { l: "Non, je corrige", a: { wait: 1, say: "👍 Dis-moi ce qui est faux." } }] }); }
  // ===== Étape 3 : rendez-vous du jour =====
  all.filter(function (r) { return rdvRow[r.row]; }).forEach(function (r) { var t = last8_(r[6]);
    add({ ph: 4, key: "mrdl" + r.row, row: r.row, t: fiche("📅", nm(r), t, r[1] + " · " + fmtF_(prix_(r)) + (r[5] ? " · " + r[5] : ""), "Livraison prévue *aujourd'hui*" + (/demain/i.test(r[7]) ? " (commandée hier pour demain)." : " (" + r[7] + ")."), "l", r[1]),
      o: [{ l: "Message envoyé, on livre", a: { row: r.row, statut: "En livraison" } }, { l: "Déjà livrée, payée cash", a: { row: r.row, livre: 1, mode: "Espèces" } }, { l: "Reportée", a: { wait: 1, say: "👍 Reportée à quand ? Ex : *ligne " + r.row + " reportée samedi*" } }, { l: "Annulée", a: { row: r.row, statut: "Annulée" } }] }); });
  var nrel = out.filter(function (q) { return q.rel; }).length, irel = 0;
  out.forEach(function (q) { if (q.rel) { irel++; q.t = "💬 *Relance " + irel + "/" + nrel + "*\n" + q.t; } });
  var GATE = { 2: "💬 On passe aux *relances* (" + nrel + ") ? Tu es prêt ?", 3: "🧹 On met de l'ordre dans les *commandes et livraisons* ?", 4: "📅 On regarde les *rendez-vous du jour* ?" };
  [2, 3, 4].forEach(function (ph) { if (out.some(function (q) { return q.ph === ph; }) && skip.indexOf("mgo" + ph) < 0) out.push({ ph: ph, key: "mgo" + ph, gate: 1, t: GATE[ph], o: [{ l: "Oui, on y va 💪", a: { say: "💪" } }, { l: "Pause ⏸️", a: { pause: 1 } }] }); });
  var rang = { mcai: 0, mpub: 1, mdep: 2, mcash: 3, mstk: 4, minv: 5, mbase: 6 };
  out = out.map(function (q, i) { return { q: q, i: i }; }).sort(function (a, b) { return (a.q.ph - b.q.ph) || ((b.q.gate ? 1 : 0) - (a.q.gate ? 1 : 0)) || ((a.q.ph === 1 ? (rang[a.q.key] || 0) - (rang[b.q.key] || 0) : 0)) || (a.i - b.i); }).map(function (x) { return x.q; });
  // Liens « message prêt » : seulement pour la question qui va être posée (les autres seront faits à leur tour) — bien plus rapide
  var q0 = out[0], need = q0 ? Object.keys(pend).filter(function (t) { return q0.t.indexOf("{{L" + t + "}}") >= 0; }) : [];
  var ia = need.length ? agentRelMsgs_(need.map(function (t) { return pend[t]; })) : {}, done = {};
  if (q0) q0.t = q0.t.replace(/\{\{L(\d+)\}\}/g, function (_, t) { var x = pend[t] || { t: t };
    return done[t] || (done[t] = ia[t] ? lienCourt_(WA_FULL_[t] || t, ia[t]) : lien(t, x.k, x.who, x.p)); });
  out.slice(1).forEach(function (q) { q.t = q.t.replace(/\{\{L\d+\}\}/g, "…"); });
  return out;
}
// Messages de relance adaptés à ce que chaque client a dit (IA, 1 appel pour toute la liste, gardés pour la journée)
function agentRelMsgs_(its) {
  var pr = PropertiesService.getScriptProperties(), o = {};
  try { o = JSON.parse(pr.getProperty("AGENT_RELMSG") || "{}"); } catch (e) {}
  if (o.d !== agentToday_()) o = { d: agentToday_(), m: {} };
  o.e = o.e || {};
  var miss = its.filter(function (x) { return !o.m[x.t] && !o.e[x.t]; });
  miss.forEach(function (x) { o.e[x.t] = 1; }); pr.setProperty("AGENT_RELMSG", JSON.stringify(o)); // une seule tentative par client et par jour
  if (miss.length) {
    try {
      var cat = stockRows_().map(function (s) { return s.produit + (s.vente ? " : " + s.vente + " F" : ""); }).join(" ; ");
      var r = UrlFetchApp.fetch("https://willshop-app.vercel.app/api/agent", { method: "post", contentType: "application/json", muteHttpExceptions: true,
        payload: JSON.stringify({ k: waKey_(), relmsg: { catalogue: cat, clients: miss.map(function (x) { return { id: x.t, nom: /\d/.test(x.who) ? "" : x.who, cas: ({ s: "ne répond plus depuis un moment", r: "il attend notre réponse", l: "commande pas encore livrée : on veut la livrer aujourd'hui", n: "a commandé mais pas encore confirmé", i: "commande : on n'arrive pas à le joindre au téléphone", m: "on avait convenu de livrer aujourd'hui", d: "il avait promis de faire un dépôt aujourd'hui", c: "CLIENTE DÉJÀ LIVRÉE (elle a acheté le produit indiqué) : c'est du suivi / service après-vente, PAS une vente. Réponds à sa vraie question (mode d'emploi, résultat, souci). Ne propose pas de livrer ni d'acheter", x: "expédition hors Ouaga : il doit d'abord payer par Orange Money le produit + 1 000 F d'expédition, puis on envoie par car (STAF, TSR, Rahimo) ; rassure-le (il récupère à la gare de sa ville)", e: "colis expédié par car : demande s'il l'a bien récupéré à la gare", p: "a laissé son numéro", j: "prospect qui n'a pas encore acheté : relance de suivi (le jour est dans « situation »). Reprends le produit qui l'intéressait et donne une raison simple de le prendre maintenant, sans forcer ni répéter les relances d'avant" })[x.k] || "relance", produit: x.p || "", situation: x.quoi || "", discussion: (x.cv || []).join("\n") }; }) } }) });
      var j = JSON.parse(r.getContentText() || "{}");
      if (j.msgs) Object.keys(j.msgs).forEach(function (k) { if (j.msgs[k]) o.m[k] = String(j.msgs[k]).slice(0, 400); });
      pr.setProperty("AGENT_RELMSG", JSON.stringify(o));
    } catch (e) {}
  }
  return o.m;
}
// Vérification après « livrée » : le bon produit et le bon prix (une question, il peut écrire la correction)
function agentVerAdd_(row) {
  var pr = PropertiesService.getScriptProperties(), v = {}; try { v = JSON.parse(pr.getProperty("AGENT_VER") || "{}"); } catch (e) {}
  if (v.d !== agentToday_()) v = { d: agentToday_(), r: [] };
  if (v.r.indexOf(row) < 0) v.r.push(row); pr.setProperty("AGENT_VER", JSON.stringify(v));
}
function agentVerQs_(all, add, ph) {
  var v = {}; try { v = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_VER") || "{}"); } catch (e) {}
  var rows = v.d === agentToday_() ? v.r || [] : [];
  // + les commandes livrées des 3 derniers jours dont le produit est encore « ? »
  var rec = function (v) { var m = String(v || "").match(/(\d{2})\/(\d{2})\/(\d{4})/); return m && Date.now() - Date.UTC(+m[3], +m[2] - 1, +m[1]) < 4 * 86400000; };
  all.forEach(function (r) { if (/^livr/i.test(r[8]) && rec(r[0]) && agentNoProd_(r[1]) && rows.indexOf(r.row) < 0 && rows.length < 10) rows.push(r.row); });
  rows.forEach(function (row) {
    var r = all.filter(function (x) { return x.row === row; })[0]; if (!r) return;
    var who = cli_(r) ? cli_(r).split(" ")[0] : telTxt_(last8_(r[6]));
    var q = agentNoProd_(r[1])
      ? { key: "mver" + row, fix: row, t: "🔎 *" + who + "* : quel produit, et combien payé ?\n✍️ Dis-le-moi, comme tu veux.", o: [{ l: "Plus tard", a: { say: "👌" } }] }
      : { key: "mver" + row, fix: row, t: "🔎 *" + who + "* : c'était bien *" + r[1] + "* payé *" + fmtF_(prix_(r)) + "* ?\n_Sinon dis-moi la correction._", o: [{ l: "Oui, c'est juste", a: { say: "👌" } }, { l: "Plus tard", a: { say: "👌" } }] };
    if (ph) q.ph = ph; add(q);
  });
}
function agentNoProd_(p) { return !String(p || "").trim() || /^\?|a compl[eé]ter/i.test(String(p)); }
// « Kit Minceur 6500 » / « 3500 » / « Green Mask » → corrige la commande
function agentFix_(row, txt) {
  var lt = noAcc_(txt), best = "", patch = {}, dit = [];
  stockRows_().forEach(function (x) { var n = noAcc_(x.produit); if (n && lt.indexOf(n) >= 0 && n.length > best.length) best = x.produit; });
  if (!best) { var pp0 = agentProd_(txt); if (pp0) best = pp0.produit; }
  var mp = String(txt).match(/\b(\d{1,3}(?:[ .]\d{3})+|\d{3,6})(?:\s*(?:f|fcfa|francs?))?\b/i), prix = mp ? Number(mp[1].replace(/\D/g, "")) : 0;
  if (!best && !/^\s*(le )?(prix|c'?est|a)?\s*:?\s*\d{1,3}(?:[ .]?\d{3})*\s*(f|fcfa|francs?)?\s*[.!]*\s*$/.test(lt)) return ""; // « caisse 16000 », « pub 5000 »… : pas une correction de commande
  if (best) { patch.produit = best; dit.push("📦 " + best); }
  if (prix >= 100) { patch.prix = prix; dit.push("💰 " + fmtF_(prix)); }
  if (!dit.length) return "";
  api("update", AGENT_CRED_, { row: row, patch: patch });
  return "✅ Corrigé : " + dit.join(" · ");
}
// Produit du Stock le plus proche d'un bout de texte (« kit green mask » → « Green Mask Stick »)
function agentProd_(seg) {
  var lt = noAcc_(seg), sc = stockRows_().map(function (s) { var w = noAcc_(s.produit).split(/\s+/).filter(function (x) { return x.length > 2 && !/^(kit|pack|pot|x\d)$/.test(x); }); return { s: s, n: w.filter(function (x) { return lt.indexOf(x) >= 0; }).length }; })
    .filter(function (x) { return x.n > 0; }).sort(function (a, b) { return b.n - a.n || a.s.produit.length - b.s.produit.length; });
  return sc.length && (sc.length === 1 || sc[0].n > sc[1].n || sc[0].s.produit.length < sc[1].s.produit.length) ? sc[0].s : null;
}
var AGENT_MAP_RE_ = /mise au point|commence (la journee|ma journee|aujourd'?hui) avec|mise a jour generale|etat actuel|situation actuelle|voici (l'?|mon |ma )(etat|situation)/;
// « Mise au point » : Wilfried décrit l'état MAINTENANT (argent en main, stock compté, commandes déjà livrées et comprises dans cet argent).
// 1) ces commandes passent Livrée + payée, 2) caisse et stock prennent les valeurs données (photo à l'instant T) → rien n'est compté deux fois.
function agentMAP_(txt) {
  var lt = noAcc_(txt).replace(/(\d)[\s.](?=\d{3}(?!\d))/g, "$1"), out = [], liv = [];
  var cai = (lt.match(/(\d{3,9})\s*(?:f|fcfa|francs?)?\s*(?:en main|en caisse|dans (?:la|ma) caisse)/) || lt.match(/(?:caisse|en main)\D{0,20}?(\d{3,9})/) || [])[1];
  var mode = /\b(om|orange)\b/.test(lt) ? "Orange Money" : /moov/.test(lt) ? "Moov Money" : "Espèces";
  if (/livr|compris|inclus|dedans|pay/.test(lt)) {
    var vus = {}, rows = agentRows_().slice(-300).reverse();
    rows.forEach(function (r) {
      if (/^(annul|echec|échec)/i.test(r[8]) || (/^livr/i.test(r[8]) && r[18])) return;
      var nom = noAcc_(cli_(r)).split(/[\s.]+/).filter(function (w) { return w.length >= 3; })[0]; if (!nom || vus[nom]) return;
      if (!new RegExp("\\b" + nom.replace(/[^a-z0-9]/g, "") + "\\b").test(lt) || agentProd_(nom)) return;
      vus[nom] = 1;
      var patch = /^livr/i.test(r[8]) ? { paye: mode } : { statut: "Livrée", paye: mode };
      api("update", AGENT_CRED_, { row: r.row, patch: patch });
      var cm = ss_().getSheetByName("Commandes"); if (!cm.getRange(r.row, 17).getDisplayValue()) cm.getRange(r.row, 17).setValue(stamp_());
      liv.push(cli_(r) || r[1]);
    });
  }
  var mj = null; try { mj = agentMaj_(txt.replace(/(\d)[\s.](?=\d{3}(?!\d))/g, "$1"), null); } catch (e) {}
  var pr = PropertiesService.getScriptProperties();
  if (cai) { pr.setProperty("AGENT_CAISSE", JSON.stringify({ m: Number(cai), j: Utilities.formatDate(new Date(), "GMT", "dd/MM HH'h'mm"), at: Date.now(), x: [] })); pr.deleteProperty("AGENT_DEJA"); }
  var stk = mj ? mj.msg.split("\n").filter(function (l) { return l.indexOf("📦") === 0; }).map(function (l) { return l.replace(/^📦\s*/, "").replace(/\s*:\s*/, " ").replace(/\*/g, ""); }) : [];
  if (cai) out.push("💵 En main : *" + fmtF_(Number(cai)) + "*" + (stk.length ? " · 📦 " + stk.join(", ") : ""));
  else if (stk.length) out.push("📦 " + stk.join(", "));
  if (liv.length) out.push("🛵 Livrées, déjà dans la caisse : " + liv.join(", "));
  if (!out.length) return "🤔 Je n'ai rien compris à mettre à jour. Dis-moi l'argent en main, le stock et les commandes déjà livrées.";
  var fin = "✅ Mise au point faite\n" + out.join("\n");
  if (cai && !liv.length) { // il n'a pas cité les commandes : Cédric demande si les ventes payées aujourd'hui sont déjà dans ce montant
    var auj = Utilities.formatDate(new Date(), "GMT", "dd/MM/yyyy"), pj = agentRows_().filter(function (r) { return String(r[18]).indexOf(auj) >= 0 && !/^(annul|echec|échec)/i.test(r[8]); });
    var tot = pj.reduce(function (t, r) { return t + prix_(r); }, 0);
    if (pj.length && tot) {
      var noms = pj.slice(0, 6).map(function (r) { return cli_(r) || r[1]; }).join(", ") + (pj.length > 6 ? "…" : "");
      var q = { key: "mapdeja", t: "🛵 Les ventes payées aujourd'hui (" + noms + " · " + fmtF_(tot) + ") sont déjà dans tes " + fmtF_(Number(cai)) + " ?", o: [{ l: "Oui, déjà dedans", a: { say: "👌 Parfait." } }, { l: "Non, ajoute-les", a: { caiPlus: tot } }], at: Date.now() };
      pr.setProperty("AGENT_Q", JSON.stringify(q));
      fin += "\n\n" + q.t + "\n\n1️⃣ " + q.o[0].l + "\n2️⃣ " + q.o[1].l;
    }
  }
  return fin;
}
// « j'ai 25500 dans la caisse, 4 kit green mask, 3 kit barbe, pub d'hier 5000 » → met à jour (valeurs EXACTES, pas des ajouts)
function agentMaj_(txt, pq) {
  var lt = noAcc_(txt).replace(/(\d)[\s.](?=\d{3}\b)/g, "$1"), out = [], skip = "", m;
  var montant = /^\s*(\d{2,9})\s*(f|fcfa|francs?)?\s*[!.]*\s*$/.exec(lt);
  var wt = null; try { wt = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_WAIT") || "null"); } catch (e) {}
  var pubQ = pq && /^(mpub|tpub)/.test(pq.key) ? pq.key : "", pubW = wt && /^pubj?$/.test(wt.w) && Date.now() - wt.at < 2 * 3600000 ? wt.w : "";
  var cashQ = pq && /^(mcash|tenc|clocash)/.test(pq.key);
  var motPub = /\bpubs?\b|publicite|facebook|\bfb\b|meta|campagne/.test(lt), depense = /\b(mis|mise?|depense|paye|payer|envoye|recharge|pris|prendre|retire|enleve|sorti|achete|donne|manger|gagne|recu|encaisse|encaisser)\b/.test(lt), motCai = /caisse|en main/.test(lt);
  var unMontant = (m = lt.match(/(\d{2,9})/)) ? m[1] : "", prodIn = !!agentProd_(txt);
  var cai = "", pub = "";
  // 1) la question en cours décide : pub en cours → le montant est la pub ; caisse en cours → la caisse (sauf si « pub » est écrit)
  var autreSujet = /manger|nourriture|pris|retire|enleve|encaiss|perso|achete|transport|loyer|famille|willy|wilty|client|stock|combien|\?/.test(lt);
  if ((pubQ || pubW) && montant && !motCai && !prodIn && !autreSujet) pub = montant[1]; // la question en cours ne décide que pour un montant SEUL (« essence 1000 » n'est pas la pub)
  else if (cashQ && montant && !motPub && !depense && !prodIn && !autreSujet) cai = montant[1];
  // 2) sinon, les mots décident
  if (!pub && (m = lt.match(/\bpubs?\D{0,25}?(\d{2,9})|(\d{2,9})\s*(?:f|fcfa|francs?)?\s*(?:en|de|pour la|pour|dans la|sur la) (?:pubs?|publicite|facebook|fb)/))) pub = m[1] || m[2];
  if (!cai && !depense && (m = lt.match(/caisse\D{0,20}?(\d{2,9})|(\d{2,9})\s*\w{0,3}\s*(?:f|fcfa|francs?)?\s*(?:dans la |en )caisse/))) cai = m[1] || m[2];
  if (!cai && !pub && !motPub && !depense && (m = lt.match(/(?:en main|j'?\s?ai)\D{0,12}?(\d{3,9})\s*(?:f|fcfa|francs?)\b/))) cai = m[1];
  var pubAuj = pubW === "pubj" || /^tpub/.test(pubQ) || /aujourd/.test(lt);
  if (cai) { var pr = PropertiesService.getScriptProperties(); pr.setProperty("AGENT_CAISSE", JSON.stringify({ m: Number(cai), j: Utilities.formatDate(new Date(), "GMT", "dd/MM HH'h'mm"), at: Date.now(), x: [] })); out.push("💵 Caisse : *" + fmtF_(Number(cai)) + "*"); agentSkip_("mcash"); if (cashQ) skip = pq.key; }
  if (pub) { api("pubSet", AGENT_CRED_, { date: Utilities.formatDate(new Date(Date.now() - (pubAuj ? 0 : 86400000)), "GMT", "dd/MM/yyyy"), montant: Number(pub), campagne: "Total (agent)" }); out.push("📣 Pub " + (pubAuj ? "d'aujourd'hui" : "d'hier") + " : *" + fmtF_(Number(pub)) + "*"); agentSkip_(pubAuj ? "tpub" : "mpub"); if (pubQ) skip = pubQ; if (pubW) PropertiesService.getScriptProperties().deleteProperty("AGENT_WAIT"); }
  if (cai || pub) montant = montant || (!prodIn ? [unMontant, unMontant] : null);
  if (!montant) String(txt).split(/[\n,;]+|\bet\b/).forEach(function (seg) {
    if (/caisse|\bpub\b|f\b|fcfa/i.test(noAcc_(seg)) && !agentProd_(seg)) return;
    var p = agentProd_(seg), mq = noAcc_(seg).match(/(?:^|\D)(\d{1,4})(?!\d)/); if (!p || !mq || Number(mq[1]) > 300 || /demain|aujourd|livr|ce soir|quartier|client/.test(noAcc_(seg))) return; // « Green Mask 3500 Saaba » = une commande, pas du stock
    var r = api("stockMove", AGENT_CRED_, { produit: p.produit, qte: Number(mq[1]), type: "inventaire", note: "Agent WhatsApp (compté)" });
    out.push("📦 " + p.produit + " : *" + r.stock + "*");
  });
  if (out.some(function (x) { return x.indexOf("📦") === 0; }) && pq && /^(minv|mstk)$/.test(pq.key)) skip = pq.key;
  return out.length ? { msg: "✅ Mis à jour\n" + out.join("\n"), skip: skip } : null;
}
// « je te consacre 2 h, on travaille » : plan selon ce qui reste, puis on avance tâche par tâche (même moteur que le matin)
function agentTravail(h) {
  var pr = PropertiesService.getScriptProperties(), o = {};
  try { o = JSON.parse(pr.getProperty("AGENT_SKIP") || "{}"); } catch (e) {}
  if (o.k) { o.k = o.k.filter(function (k) { return !/^mgo/.test(k); }); pr.setProperty("AGENT_SKIP", JSON.stringify(o)); } // nouvelles relances depuis le matin
  pr.setProperty("AGENT_MATIN", JSON.stringify({ d: agentToday_(), on: true, ph: 0 }));
  pr.deleteProperty("AGENT_Q"); pr.deleteProperty("AGENT_RELMSG");
  var l = agentMatinList_(), c = { 1: 0, 2: 0, 3: 0, 4: 0 }; l.forEach(function (q) { c[q.ph] = (c[q.ph] || 0) + (q.gate ? 0 : 1); });
  var plan = "💪 *On travaille" + (h ? " " + h + " h" : "") + " !* Voici le plan :\n" + [c[1] ? "📊 Mettre les infos à jour (" + c[1] + ")" : "", c[2] ? "💬 Relances (" + c[2] + ")" : "", c[3] ? "🧹 Commandes et livraisons (" + c[3] + ")" : "", c[4] ? "📅 Rendez-vous du jour (" + c[4] + ")" : ""].filter(String).map(function (x, i) { return (i + 1) + ". " + x; }).join("\n");
  if (!l.length) { agentReply_("💪 Tout est à jour 👌 Réponds à tes nouveaux messages, je te préviens s'il y a du nouveau."); return; }
  agentAsk_(null, plan + "\n\nOn y va 👇");
}
function agentPause_() { var pr = PropertiesService.getScriptProperties(), o = agentMatinDay_() || { d: agentToday_() }; o.on = false; o.pause = true; pr.setProperty("AGENT_MATIN", JSON.stringify(o)); pr.deleteProperty("AGENT_Q"); }
function agentReprise_(prefix) { var pr = PropertiesService.getScriptProperties(), o = agentMatinDay_() || { d: agentToday_(), ph: 0 }; o.on = true; o.pause = false; pr.setProperty("AGENT_MATIN", JSON.stringify(o)); agentAsk_(null, prefix); }
function agentBoss_() { var b = ""; try { b = (team_().filter(function (m) { return /direct|ceo/i.test(m.role) && m.actif !== false; })[0] || {}).nom || ""; } catch (e) {} return String(b).split(" ")[0]; }
// « Bonjour » : on salue, puis on démarre (ou on reprend) la routine, une question à la fois
// Phrase simple dite avec la voix de Cédric (IA) quand le cerveau est allumé ; "" sinon (on garde alors le texte tout fait).
function agentNat_(info, dit) {
  if (!agentCerveauOn_()) return "";
  try { var t = agentDit_({ key: "nat", t: info, o: [] }, "", false, dit || ""); return /\n1️⃣/.test(t) ? "" : t; } catch (e) { return ""; }
}
function agentBonjour_(dit) {
  var o = agentMatinDay_(), pr = PropertiesService.getScriptProperties(), b = agentBoss_();
  var q = o && (o.pause || o.on) ? { key: "hello", t: "👋 Re" + (b ? " " + b : "") + " ! On reprend là où on s'était arrêtés ?", o: [{ l: "Oui 💪", a: { go: 1 } }, { l: "Pas maintenant", a: { say: "👌 Écris *on reprend* quand tu es prêt." } }] }
    : o && !o.on && !o.pause && !o.wait ? null
    : { key: "hello", t: (Number(Utilities.formatDate(new Date(), "GMT", "H")) >= 16 ? "🌙 Bonsoir" + (b ? " " + b : "") + " ! On fait le point argent avant de continuer ?" : "☀️ Bonjour" + (b ? " " + b : "") + " ! C'est Cédric. Bien réveillé ? 😊"), o: [{ l: "Oui 💪", a: { go: 1, neuf: !o || !!o.wait } }, { l: "Pas encore 😴", a: { say: "😄 OK, écris-moi quand tu es prêt." } }] };
  if (!q) { agentReply_(agentNat_("La routine du jour est déjà faite. S'il veut avancer encore (relances, commandes), tu es prêt.", dit) || "👋 Salut" + (b ? " " + b : "") + " ! La routine du jour est faite ✅\nÉcris *on travaille* si tu veux qu'on avance encore."); return; }
  q.at = Date.now(); pr.setProperty("AGENT_Q", JSON.stringify(q));
  if (agentCerveauOn_()) { // Cédric naturel : il répond au salut et dit concrètement où on en est
    var suite = ""; try { var l0 = agentMatinList_().filter(function (x) { return !x.gate; })[0]; if (l0) suite = String(l0.t || "").replace(/\n?📱[^\n]*/g, "").replace(/\n?💬\s*https?:\/\/\S+/g, "").slice(0, 300); } catch (e) {}
    var q2 = JSON.parse(JSON.stringify(q)); if (suite && (o && (o.pause || o.on))) q2.t += " (La suite : " + suite + ")";
    agentReply_(agentDit_(q2, "", false, dit, true)); return;
  }
  agentReply_(q.t + "\n\n" + q.o.map(function (x, i) { return ["1️⃣", "2️⃣"][i] + " " + x.l; }).join("\n"));
}
// Cédric suit les discussions en direct : une commande possible → il demande tout de suite à Wilfried (une fois par client et par jour)
var VEILLE_RE_ = /(je (le |la |les )?(veux|prends|commande)|je vais (le |la |les )?prendre|livr(e|ez|er)[- ]?(moi|nous)|envoy(ez|er)[- ]?(moi|nous)|je confirme|ok pour (la |le )?(commande|livraison)|c'?est bon pour moi|on fait comme ca|je suis (a|au|vers|derriere|pres)|mon quartier|(on|je) (vous|te) livre|livraison (demain|aujourd'?hui|ce soir))/;
function agentVeille_(rows) {
  var h = Number(Utilities.formatDate(new Date(), "GMT", "H")); if (h < 7) return; // après 21 h on continue (choix de Wilfried, 11/12)
  var pr = PropertiesService.getScriptProperties(), c = CacheService.getScriptCache(), v = [];
  try { v = JSON.parse(pr.getProperty("AGENT_VEILLE") || "[]"); } catch (e) {}
  var open = null, neuf = 0;
  rows.forEach(function (r) {
    var flou = r[3] === "IN" && /^\[vocal pas clair\]/.test(noAcc_(r[4]));
    var t = last8_(r[1]); if (!t || !(VEILLE_RE_.test(noAcc_(r[4])) || flou) || c.get("veil_" + t)) return;
    if (!open) { open = {}; agentRows_().forEach(function (o) { if (!/^(livr|annul|echec|échec|prosp)/i.test(o[8])) open[last8_(o[6])] = 1; }); }
    if (open[t]) return;
    c.put("veil_" + t, "1", 21600);
    v = v.filter(function (x) { return x.t !== t; }); v.push({ t: t, full: String(r[1]).replace(/\D/g, ""), who: r[3] === "IN" && r[2] ? nomCourt_(r[2]) : "", txt: String(r[4]).slice(0, 120), out: r[3] === "OUT", at: Date.now() }); neuf++;
  });
  if (!neuf) return;
  pr.setProperty("AGENT_VEILLE", JSON.stringify(v.slice(-15)));
  var q = agentPending_(); if (q && Date.now() - q.at < 15 * 60000) return; // il est occupé : la question viendra juste après
  if (agentWaitOn_()) return; // il est en train de donner les détails d'une autre commande : on ne l'interrompt pas
  if (agentAvantMatin_()) return; // le matin commence par l'argent : la question viendra dans la routine
  agentAsk_(null, "");
}
// Écart entre le compte de Wilfried et le calcul de Cédric : il cherche à comprendre, une question à la fois. e < 0 = il manque, e > 0 = surplus.
function agentEcartQ_(e, prefix) {
  var moins = e < 0, v = fmtF_(Math.abs(e));
  var q = { key: "ecart" + Date.now(), at: Date.now(), t: "🔎 Il " + (moins ? "manque" : "y a") + " *" + v + "*" + (moins ? "" : " en plus") + " par rapport à mon calcul. On cherche ensemble.\n" + (moins ? "Ça vient d'où ?" : "Cet argent vient d'où ?"),
    o: moins ? [{ l: "Une dépense oubliée", a: { wait: "ecdep", x: { e: e }, say: "👍 Laquelle ? (quoi et combien)" } }, { l: "Une vente notée payée mais pas encaissée", a: { say: "👍 Dis-moi laquelle (le nom), je la remets en attente de paiement." } }, { l: "Je ne sais pas", a: { ecnote: e } }, { l: "Mon compte est juste, on garde", a: { say: "👌 On garde ton chiffre." } }]
      : [{ l: "Une vente payée pas notée", a: { say: "👍 Dis-moi qui a payé (le nom ou la commande) et combien." } }, { l: "Argent reçu d'ailleurs", a: { wait: "ecent", x: { e: e }, say: "👍 C'est quoi ? (quoi et combien)" } }, { l: "Je ne sais pas", a: { ecnote: e } }, { l: "Mon compte est juste, on garde", a: { say: "👌 On garde ton chiffre." } }] };
  PropertiesService.getScriptProperties().setProperty("AGENT_Q", JSON.stringify(q));
  agentReply_((prefix ? prefix + "\n\n" : "") + q.t + "\n\n" + q.o.map(function (x, i) { return ["1️⃣", "2️⃣", "3️⃣", "4️⃣"][i] + " " + x.l; }).join("\n"));
}
// Une réponse écrite est attendue (détails d'une commande, montant…) depuis moins de 30 min
// Mode argent (« on met de l'ordre dans les finances ») : seulement les questions d'argent et de stock, aucune question client, jusqu'au bout.
function agentFocusOn_() { try { var f = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_FOCUS") || "null"); return f && Date.now() - f.at < 3 * 3600000 ? f : null; } catch (e) { return null; } }
var AGENT_SUJETS_ = { argent: { ph: 1, re: /financ|argent|caisse|compta|\bcomptes?\b|depense|\bstock/, go: "💰 OK, on met de l'ordre dans l'argent.", fin: "✅ *L'argent est en ordre !*" },
  relances: { ph: 2, re: /relanc|prospect/, go: "💬 OK, on fait les relances.", fin: "✅ *Relances finies !*" },
  commandes: { ph: 3, re: /commande|livraison|livr|expedi|colis/, go: "🛵 OK, on s'occupe des commandes et livraisons.", fin: "✅ *Commandes et livraisons en ordre !*" },
  rdv: { ph: 4, re: /rendez|\brdv\b/, go: "📅 OK, on regarde les rendez-vous.", fin: "✅ *Rendez-vous vus !*" },
  depart: { ph: [1, 3], re: /^$/, go: "🆕 *Nouveau départ !* On fait le tour : l'argent, le stock, puis chaque commande ouverte. Ensuite on part de là.", fin: "🆕 *C'est notre base de départ.* Tout ce qui est avant ne compte plus dans mes calculs (l'historique reste gardé)." } };
// « on fait les relances », « occupons-nous des livraisons », « d'abord les finances » → le sujet demandé (sinon "")
function agentDemande_(txt) {
  var low = noAcc_(txt);
  if (low.length > 160 || /\?\s*$/.test(low) || /\d{3}/.test(low) || agentProd_(txt)) return ""; // une question, ou une commande / un montant : pas un changement de sujet
  return /(ordre|on (commence|fait|regarde|va|passe|s'?occupe|gere|se concentre)|travaill|bosse|d'?abord|commenc|faisons|passons|occupons|occupe|concentr|point|regl|organis|mettre a jour|fais|gere|lance|vo(ir|ie|yons)|regarde|je veux qu.?on)/.test(low) ? agentSujet_(low) : "";
}
function agentSujet_(low) { for (var k in AGENT_SUJETS_) if (AGENT_SUJETS_[k].re.test(low)) return k; return ""; }
function agentFocus_(sujet, intro, court) {
  if (AGENT_DRY_) { AGENT_DRY_.push("[il passe au sujet : " + sujet + "]"); return []; }
  var pr = PropertiesService.getScriptProperties(), o = {}, S = AGENT_SUJETS_[sujet] || AGENT_SUJETS_.argent;
  try { o = JSON.parse(pr.getProperty("AGENT_SKIP") || "{}"); } catch (e) {}
  if (o.d !== agentToday_()) o = { d: agentToday_(), k: [] };
  var phs = [].concat(S.ph);
  if (phs.indexOf(1) >= 0) { o.k = o.k.filter(function (k) { return ["mcai", "mpub", "mdep", "mcash", "mstk", "minv", "mbase"].indexOf(k) < 0; }); // on refait tout le point argent
    if (court || sujet === "depart") o.k.push("mcai", "mpub"); // pas besoin de reparler d'hier
    if (sujet === "depart") o.k.push("mdep", "mstk"); // nouveau départ : on compte ce qu'il y a, sans revenir sur les dépenses passées
    pr.setProperty("AGENT_SKIP", JSON.stringify(o)); }
  o.k = o.k.filter(function (k) { return phs.map(function (p) { return "mgo" + p; }).indexOf(k) < 0; }); pr.setProperty("AGENT_SKIP", JSON.stringify(o));
  if (!agentMatinList_(phs).some(function (x) { return phs.indexOf(x.ph) >= 0 && !x.gate; })) { agentReply_("👌 Rien en attente pour " + (sujet === "argent" ? "l'argent" : sujet === "rdv" ? "les rendez-vous" : "les " + sujet) + " en ce moment."); return; }
  if (sujet === "depart") pr.setProperty("AGENT_DEPART", String(Date.now())); // la nouvelle base : les calculs partent d'ici (rien n'est effacé)
  pr.setProperty("AGENT_FOCUS", JSON.stringify({ s: sujet, ph: S.ph, at: Date.now() }));
  pr.deleteProperty("AGENT_Q"); pr.deleteProperty("AGENT_WAIT");
  agentAsk_(null, intro || S.go + " Rien d'autre tant que ce n'est pas fini.");
}
function agentWaitOn_() { var w = null; try { w = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_WAIT") || "null"); } catch (e) {} return !!(w && Date.now() - w.at < 30 * 60000); }
// Le matin : tant que le point argent n'est pas fait, aucune autre question (après 7 h). Lance le bonjour s'il n'est pas encore parti.
function agentAvantMatin_() {
  var h = Number(Utilities.formatDate(new Date(), "GMT", "H")); if (agentFocusOn_()) return true;
  if (h < 7 || h >= 12) return false;
  var o = agentMatinDay_();
  if (!o) { agentMatin(); return true; }
  if (o.wait || o.pause) return true;
  if (o.on && (o.ph || 0) <= 1) return true;
  return false;
}
function agentVeilleQs_(add, ph) {
  var v = []; try { v = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_VEILLE") || "[]"); } catch (e) {}
  v.filter(function (x) { return Date.now() - x.at < 86400000; }).forEach(function (x) {
    var who = x.who || telTxt_(x.t), q = { key: "veil" + x.t, t: "👀 Tu parles avec *" + who + "* (" + telTxt_(x.t) + ")\n" + (/^\[Vocal pas clair\]/.test(x.txt) ? "🎤 Il/elle a envoyé un vocal que je n'ai pas bien compris (mooré ?)" : (x.out ? "Tu as écrit" : "Il/elle a écrit") + " : « " + x.txt.replace(/^\[Vocal\]\s*/, "🎤 ") + " »") + "\n\nC'est une commande ?", cli: { t: x.t, who: who },
      o: [{ l: "Oui", a: { wait: "cmd", x: { t: x.full.length > 8 ? x.full : x.t, who: x.who }, say: "👍 Super ! Pour *" + (x.who || "ce client") + "*, c'est quel produit, à quel prix, dans quel quartier, et tu livres quand ?" } }, { l: "Non, pas encore", a: { say: "👌 Je surveille.", lbl: [x.full.length > 8 ? x.full : x.t, ["À relancer"], []] } }, { l: "Déjà notée", a: { say: "👌" } }] };
    try { var orw = agentCliRow_(x.t); if (orw) q.row = orw.row; } catch (e) {} // il a déjà une commande : une réponse en phrase (« annulée », « livrée »…) s'applique à elle
    if (ph !== undefined) q.ph = ph; add(q); });
}
// Commandes créées par l'IA : Wilfried valide une par une. Puis, si besoin, produit + prix.
function agentIaQs_(all, add, ph) {
  var now = Date.now();
  all.forEach(function (r) {
    var age = now - (function (v) { var m = String(v || "").match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : 0; })(r[0]);
    if (age > 5 * 86400000) return;
    var c = cli_(r) || telTxt_(last8_(r[6])), pv = (String(r[9]).match(/«\s*([\s\S]{0,160})/) || [])[1] || "", info = (agentNoProd_(r[1]) ? "produit ?" : r[1]) + " · " + (prix_(r) ? fmtF_(prix_(r)) : "prix ?") + (r[5] ? " · " + r[5] : ""), q;
    if (iaWait_(r)) q = { key: "mia" + r.row, row: r.row, fix: r.row, t: "🤖 L'IA pense que *" + c + "* a commandé (" + String(r[0]).slice(0, 5) + ")\n📱 " + telTxt_(last8_(r[6])) + "\n" + info + (pv ? "\n💬 « " + pv.replace(/»\s*$/, "").trim() + " »" : "") + "\n\nC'est une vraie commande ?",
      o: [{ l: "Oui, il a confirmé", a: { row: r.row, iaok: 1, n0: r[9] } }, { l: "Pas encore, juste intéressé", a: { row: r.row, statut: "Prospect" } }, { l: "Non, annule", a: { row: r.row, statut: "Annulée" } }] };
    else if (/^(confirm|nouv)/i.test(r[8]) && /Créée par l'IA/i.test(r[9]) && (agentNoProd_(r[1]) || !prix_(r))) q = { key: "mpp" + r.row, row: r.row, fix: r.row, t: "📦 *" + c + "* : quel produit et quel prix ?\n_(le produit et le prix)_", o: [{ l: "Je ne sais pas encore", a: { say: "👌 Je te redemande plus tard." } }] };
    if (!q) return; if (ph !== undefined) q.ph = ph; add(q);
  });
}
function agentMatinQ_() { return agentMatinList_([1])[0] || agentMatinList_()[0] || null; } // l'argent d'abord, et sans calculer les relances tant qu'il reste une question d'argent
// Réponse à « 📦 Écris ce que tu as reçu » : « 10 Kit Minceur, 5 Green Mask » → entrées de stock
var STK_ECART_ = [];
function agentStockIn_(txt, inv) {
  var res = [], vu = {};
  String(txt).split(/[\n,;]+|\bet\b/i).forEach(function (seg) { // « 2 green mask, kit barbe 3 » : chaque morceau = un produit et son nombre
    var s = agentProd_(seg), m = noAcc_(seg).match(/(?:^|\D)(\d{1,4})(?!\d)/); if (!s || !m || vu[s.produit]) return; vu[s.produit] = 1;
    var q = Number(m[1]); if (q > 500) return;
    if (inv && q >= 0) { var r0 = api("stockMove", AGENT_CRED_, { produit: s.produit, qte: q, type: "inventaire", note: "Agent WhatsApp (compté)" }); res.push("✏️ " + s.produit + " → " + r0.stock); if (q !== s.stock) STK_ECART_.push({ p: s.produit, avant: s.stock, apres: q }); }
    else if (q > 0) { var r = api("stockMove", AGENT_CRED_, { produit: s.produit, qte: q, type: "entree", note: "Agent WhatsApp" }); res.push("➕ " + q + " " + s.produit + " → " + r.stock); }
  });
  return res.length ? "✅ Stock mis à jour\n" + res.join("\n") : "";
}
function telTxt_(t) { return String(t).replace(/(\d{2})(?=\d)/g, "$1 "); }
function agentPending_() { try { var q = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_Q") || "null"); if (q && /^deja/.test(q.key)) return null; if (q && q.prev && /^deja/.test(q.prev.key)) delete q.prev; return q; } catch (e) { return null; } }
function agentSkip_(key) {
  var pr = PropertiesService.getScriptProperties(), d = Utilities.formatDate(new Date(), "GMT", "yyyyMMdd"), o = {};
  try { o = JSON.parse(pr.getProperty("AGENT_SKIP") || "{}"); } catch (e) {}
  if (o.d !== d) o = { d: d, k: [] };
  if (key && o.k.indexOf(key) < 0) { o.k.push(key); pr.setProperty("AGENT_SKIP", JSON.stringify(o)); }
  return o.k;
}
// Pose la prochaine question (ou rien). again = clé de la question déjà posée, qu'on peut reposer.
function agentAsk_(again, prefix) {
  if (AGENT_DRY_) { AGENT_DRY_.push((prefix ? prefix + "\n" : "") + "[question suivante de la routine]"); return; }
  var pr = PropertiesService.getScriptProperties(), matin = agentMatinOn_(), q = null, foc = agentFocusOn_(); try { q = agentDejaQ_(); } catch (e) {}
  if (!q && foc) { var fph = [].concat(foc.ph || 1); q = agentMatinList_(fph).filter(function (x) { return fph.indexOf(x.ph) >= 0 && !x.gate; })[0] || null;
    if (!q) { pr.deleteProperty("AGENT_FOCUS"); pr.deleteProperty("AGENT_Q"); agentReply_((prefix ? prefix + "\n\n" : "") + (AGENT_SUJETS_[foc.s] || AGENT_SUJETS_.argent).fin + (matin ? "\n↩️ On reprend la routine." : "\nÉcris *point* quand tu veux qu'on continue.")); if (!matin) return; prefix = ""; } }
  if (!q) q = matin ? agentMatinQ_() : agentNextQ_();
  if (!q && matin) {
    pr.setProperty("AGENT_MATIN", JSON.stringify({ d: agentToday_(), on: false }));
    pr.deleteProperty("AGENT_Q");
    agentReply_((prefix ? prefix + "\n\n" : "") + "✅ *Matin bouclé !*\nMaintenant, réponds à tes nouveaux messages 💬");
    return;
  }
  if (!q) { pr.deleteProperty("AGENT_Q"); if (prefix) agentReply_(prefix + "\n\n👌 C'est tout pour le moment."); return; }
  if (matin && q.ph) { var mo = agentMatinDay_() || {}; if (q.ph !== mo.ph) {
    if (AGENT_PH_[q.ph]) prefix = (prefix ? prefix + "\n\n" : "") + AGENT_PH_[q.ph];
    pr.setProperty("AGENT_MATIN", JSON.stringify({ d: agentToday_(), on: true, ph: q.ph })); } }
  if (/^mpp/.test(q.key) && q.fix) try { // produit/prix manquants : Cédric lit d'abord la discussion et propose
    var rq = agentRows_().filter(function (x) { return String(x.row) === String(q.fix); })[0], dq = rq ? agentDevineData_(rq[6]) : null;
    if (dq && dq.p && dq.prix) { var pre0 = (dq.qte > 1 ? dq.qte + " " : "") + dq.p.produit + " " + dq.prix + (dq.quart ? " " + dq.quart : "");
      q.t = "📦 *" + (cli_(rq) || telTxt_(last8_(rq[6]))) + "* : d'après la discussion, *" + (dq.qte > 1 ? dq.qte + " " : "") + dq.p.produit + "* à *" + fmtF_(dq.prix) + "*" + (dq.quart ? " · 📍 " + dq.quart : "") + ".\nC'est juste ? _(sinon dis-moi le bon produit et le prix)_";
      q.o = [{ l: "Oui, c'est ça", a: { fixtxt: pre0 } }, { l: "Je ne sais pas encore", a: { say: "👌 Je te redemande plus tard." } }]; } } catch (e) {}
  q.at = Date.now();
  pr.setProperty("AGENT_Q", JSON.stringify(q));
  var txt;
  if (agentCerveauOn_() && !agentArgentQ_(q)) { txt = agentDit_(q, prefix || ""); agentReply_(txt);
    var oq = q.o || []; if (oq.length >= 2 && !agentMenu_(txt) && !(oq[0].a && typeof oq[0].a.wait === "string" && oq[0].l === "Je te dis")) agentSondage_("Ta réponse 👇", oq.map(function (x, k) { return ((k + 1) + ". " + String(x.l).replace(/[*_~]/g, "")).slice(0, 100); })); } // un seul message, naturel
  else { if (prefix) agentReply_(prefix); txt = agentQTxt_(q); agentReply_(txt); } // la réponse d'abord, seule ; la question suivante dans un 2e message
  agentLog_("🤖 Question", q.t.replace(/\n/g, " "), "💬 " + txt);
}
function agentLog_(qui, msg, res) {
  if (AGENT_DRY_) return;
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  var safe = function (v) { v = String(v); return /^[=+\-@]/.test(v) ? "'" + v : v; };
  try { agentSheet_().appendRow([new Date().toISOString(), qui, safe(String(msg).slice(0, 500)), safe(String(res).slice(0, 1500)), "", ""]); }
  finally { lock.releaseLock(); }
}
// Réponse « 1 », « 2 »… (ou oui / non) à la question en attente. Renvoie true si c'était une réponse.
function agentAnswer_(txt) {
  var q = agentPending_(); if (!q) return false;
  var low = noAcc_(txt).trim(), k = (low.match(/^([1-5])(️?⃣)?[\s.,;:!)]*$/) || [])[1], extra = "";
  if (!k && /^ok+\s*(merci|mrc|thanks)\b/.test(low)) return false; // « ok merci » : politesse, pas un « oui »
  if (agentDemande_(txt)) return false; // « on fait les relances » : un changement de sujet, pas une réponse
  if (agentXtrOk_(txt)) return false; // « Non, j'ai 15 000 en caisse, essence 1000… » : c'est une mise à jour, pas la réponse
  if (!k && low.length < 50 && /\bdeja\b/.test(low)) q.o.forEach(function (x, i) { if (!k && /d[ée]j[àa]/i.test(x.l)) k = String(i + 1); }); // « c'est déjà créé »
  if (!k && low.length < 60) q.o.forEach(function (x, i) { // il répond avec les mots du choix (« pas encore », « juste intéressé », « annule »), sans chiffre
    var lb = noAcc_(x.l).replace(/[^a-z0-9 ]/g, " ").trim(), w = lb.split(/\s+/).slice(0, 2).join(" ");
    if (!k && w.length >= 4 && !/^(oui|non)$/.test(w) && (low.indexOf(w) === 0 || (lb.length > 6 && low.indexOf(lb) >= 0))) k = String(i + 1); });
  if (!k && /^(oui|ok|yes|ouais|c'?est fait|fait|envoye|c fait|done|pret|on y va|vas[ -]y|go)\b/.test(low)) k = "1";
  if (!k && /^(non|no|pas encore|plus tard|pas maintenant|apres)\b/.test(low)) k = String(q.o.length);
  // « 1, et je l'ai déjà livrée, payé OM 3500 » : le choix + des détails
  var mx = String(txt).trim().match(/^\s*([1-5])(?:\ufe0f?\u20e3)?[\s.,;:!)\-]+([\s\S]*[a-zA-ZÀ-ÿ][\s\S]*)$/) || (k ? String(txt).trim().match(/^\s*(?:oui|ok|ouais|non|pas encore)\b[\s.,;:!\-]*([\s\S]*[a-zA-ZÀ-ÿ][\s\S]*)$/i) : null);
  if (mx) { if (mx.length === 3) { var k2 = mx[1], o2 = q.o[k2 - 1], ex2 = mx[2].trim();
      if (!o2 || (/^\s*(?:kit\b|green|masque|maca|minceur|barbe)/.test(noAcc_(ex2)) && !q.fix && !(o2.a && o2.a.wait === "cmd"))) return false; // « 2 Kit Minceur » = du stock, pas le choix 2
      if (/^\s*[1-5]\s+[a-zA-ZÀ-ÿ]/.test(txt) && !/^\s*[1-5]\s+(et|mais|puis|aussi|il|elle|je|j'|j’|on|c'|c’|en fait|deja|déjà|oui|non|kit\b|green|masque|maca|minceur|barbe)/i.test(txt)) return false; // « 2 clients m'ont appelé » : pas une réponse
      if (q.fix && !(o2.a && o2.a.row)) { txt = ex2; k = undefined; } // « 1 Green Mask 3500 » sur « quel produit ? » = la correction
      else { k = k2; extra = ex2.replace(/^(et|puis|aussi)\s+/i, ""); } }
    else if (!/^(oui|ok|ouais)\s+(merci|d'?accord)\b/i.test(noAcc_(txt))) extra = mx[1].trim().replace(/^(et|puis|aussi|mais)\s+/i, ""); }
  if (!k && q.fix && !/\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2}/.test(txt)) { var fx = agentFix_(q.fix, txt); if (fx) { agentSkip_(q.key); agentLog_("Wilfried", txt, fx); agentAsk_(null, fx); return true; } }
  if (!k && q.cli && !q.row && /an+ul+|pas (une )?commande|laisse (tomber|ca)|oublie|c'?est rien|(ne )?veut plus|pas interess|plus interess/.test(low)) { agentSkip_(q.key); agentLog_("Wilfried", txt, "Pas de commande : " + q.cli.who); agentAsk_(null, "👌 Noté : pas de commande pour *" + q.cli.who + "*."); return true; } // « commande annulée » sur un client sans commande : ce n'est pas une commande
  if (!k && q.row) txt = String(txt).replace(/\ban+ul+(e|er|ee|é|ée)?\b/gi, "annulée"); // « anuller » (faute) = annulée
  if (!k && q.row && !/\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2}/.test(txt)) { var mo; try { mo = agentModif_("ligne " + q.row + " " + txt); } catch (e) { mo = null; } // réponse écrite : « c'était pas une commande », « reportée jeudi », « prix 6000 »…
    if (mo) { agentSkip_(q.key); agentLog_("Wilfried", txt, mo.res); agentAsk_(null, mo.msg); return true; } }
  if (!k || !q.o[k - 1]) return false;
  var o = q.o[k - 1], out = "", row0 = (o.a && o.a.row) || q.row || (q.o.filter(function (x) { return x.a && x.a.row; })[0] || { a: {} }).a.row;
  if (o.a && o.a.brain) { agentSkip_(q.key); var pb = PropertiesService.getScriptProperties(); if (q.prev) { q.prev.at = Date.now(); pb.setProperty("AGENT_Q", JSON.stringify(q.prev)); } else pb.deleteProperty("AGENT_Q"); // réponse à une question du cerveau : il la reçoit et continue
    if (agentCerveau_("[Réponse à ta question « " + o.a.brain + " » : " + o.a.rep + "]" + (extra ? " " + extra : ""), false)) return true; }
  try { out = agentDo_(o.a, q); } catch (e) { out = "❌ " + String(e && e.message || e); }
  agentSkip_(q.key);
  if (AGENT_ECART_TODO_) { var ee0 = AGENT_ECART_TODO_; AGENT_ECART_TODO_ = 0; PropertiesService.getScriptProperties().deleteProperty("AGENT_Q"); agentEcartQ_(ee0, out); return true; } // caisse donnée en phrase : s'il y a un écart, Cédric cherche à comprendre
  if (q.o[0] && q.o[0].l === "Je te dis" && !(o.a && o.a.wait)) PropertiesService.getScriptProperties().deleteProperty("AGENT_WAIT"); // « plus tard » sur une question montant
  agentLog_("Wilfried", txt + " (" + o.l + ")", (out && out.indexOf("❌") === 0 ? "" : "✅ ") + (out || o.l));
  if (row0 && !(o.a && (o.a.wait || o.a.back || o.a.pause))) PropertiesService.getScriptProperties().setProperty("AGENT_LAST", JSON.stringify({ row: row0, at: Date.now() }));
  if (extra && row0) { // les détails vont sur la même commande (sauf si elle vient d'être annulée / n'en était pas une)
    if (out.indexOf("❌") !== 0 && !/^(Annul|Prospect)/.test((o.a && o.a.statut) || "")) { var dt = agentDetail_(row0, extra); if (dt) { out = (out && out !== "👍" ? out + "\n" : "") + dt; agentLog_("Wilfried", "Détail : " + extra, dt); } }
    extra = ""; }
  if (o.a && o.a.back) { var bq = o.a.back; bq.at = Date.now(); PropertiesService.getScriptProperties().setProperty("AGENT_Q", JSON.stringify(bq)); agentReply_(bq.t + "\n\n" + bq.o.map(function (x, i) { return ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"][i] + " " + x.l; }).join("\n")); return true; }
  if (o.a && o.a.pause) { agentPause_(); agentReply_("⏸️ OK, pause. Va gérer tes livraisons tranquille 🛵\nQuand tu reviens, écris *on reprend* : on continue au même endroit."); return true; }
  if (o.a && o.a.cmdx) { var pc = PropertiesService.getScriptProperties(); pc.deleteProperty("AGENT_Q"); pc.setProperty("AGENT_WAIT", JSON.stringify({ w: "cmd", at: Date.now(), x: o.a.cmdx.x })); agentRedo_(o.a.cmdx.txt + (extra ? " " + extra : ""), false); return true; } // « Oui, enregistre » : la commande devinée est créée
  if (o.a && o.a.wait) { var pw = PropertiesService.getScriptProperties(); pw.deleteProperty("AGENT_Q"); var wx = o.a.x || null;
    if (o.a.wait === "cmd" && wx && !wx.pre && !extra && !/^dev/.test(q.key)) { var dv = false; try { dv = agentDevine_(wx); } catch (e) {} if (dv) return true; } // Cédric cherche lui-même produit, prix, quartier
    if (extra && wx && o.a.wait === "cmd" && !agentProd_(extra)) { wx.extra = extra; extra = ""; } // « 1, déjà livrée » : on garde l'info pour quand il donnera le produit
    if (typeof o.a.wait === "string") pw.setProperty("AGENT_WAIT", JSON.stringify({ w: o.a.wait, at: Date.now(), x: wx }));
    if (extra) { agentRedo_(extra, false); return true; } // « 1 Green Mask 3500 Saaba demain » : on traite la suite tout de suite
    agentReply_(out); return true; } // on attend sa réponse écrite
  if (extra) { var t0 = Date.now(); if (out && out !== "👍") agentReply_(out); agentRedo_(extra, true); var nq = agentPending_(); if (!(nq && nq.at >= t0)) agentAsk_(null, ""); return true; }
  if (q.prev && !agentMatinOn_() && !agentFocusOn_()) { var pv = q.prev, cur = agentPending_(); if ((!cur || cur.key === q.key) && !agentQPerime_(pv) && !agentDejaQ_()) { pv.at = Date.now(); pv.rv = Date.now(); PropertiesService.getScriptProperties().setProperty("AGENT_Q", JSON.stringify(pv)); agentReply_(agentDit_(pv, out || "", true)); return true; } } // la question d'avant revient
  agentAsk_(null, out);
  return true;
}
// Le reste d'une réponse (« 1, hier j'ai mis 5000 en pub ») : traité comme un message à part, sans le prendre pour la réponse à une question.
function agentRedo_(extra, noq) {
  var I = AGENT_IN_; if (!I) return;
  var cr = AGENT_CRED_, me = AGENT_ME_; AGENT_NOQ_ = !!noq;
  try { agentMsg_({ key: { fromMe: I.d.key.fromMe, id: String(I.d.key.id || "") + "_x" }, message: { conversation: extra }, _boss: I.d._boss }, I.gjid, I.owner); } // _boss : un vote du sondage (« Oui, enregistre ») reste le boss
  finally { AGENT_NOQ_ = false; AGENT_CRED_ = cr; AGENT_ME_ = me; AGENT_IN_ = I; }
}
var DETAIL_ST_ = /(?:deja |aussi |meme )*(?:(?:l'?ai |il a ete |elle a ete |a ete |c'?est )?(?:deja |meme )*livr\w*|pa(?:ye|ie)\w*|regle|encaiss\w*)(?:\s+(?:par |en |avec )?(?:om|orange(?: money)?|moov(?: money)?|cash|especes?))?/g;
// Ajoute des détails (livrée, payée, prix, lieu, report…) à la commande de la ligne row. Rien de compris → gardé en note.
function agentDetail_(row, extra, noNote) {
  var e = noAcc_(extra).replace(/\bpas (encore |ete |été )*livr\w*/g, " "), b = " " + e + " ";
  var tel = /\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2}/.test(e), mp = !/\bprix\b/.test(e) && !tel ? e.match(/\b(\d{1,3}(?:[ .]\d{3})+|\d{3,6})\s*(?:f|fcfa|francs?)?\b/) : null;
  if (/\b(om|orange|moov)\b/.test(e) && !/livr|pay|paie|regle|encaiss/.test(e)) b += " paye";
  var fx = "";
  if (agentProd_(extra)) { try { fx = agentFix_(row, extra).replace(/^✅ Corrigé : /, ""); } catch (e0) {} }
  if (mp && !fx) { var v = Number(mp[1].replace(/\D/g, "")); if (v >= 500 && v <= 300000) b += " prix " + v; }
  try { return (fx ? fx + "\n" : "") + agentModif_("ligne " + row + " " + b).msg.split("\n👤")[0]; }
  catch (err) {
    if (fx || noNote) return fx;
    try { return agentModif_("ligne " + row + " note " + String(extra).slice(0, 180)).msg.split("\n👤")[0]; } catch (e2) { return ""; }
  }
}
// Un détail qui arrive juste après une réponse chiffrée (écrit ou vocal) : on l'ajoute à la commande dont on vient de parler.
function agentLate_(txt, vocal, d, owner) {
  var pr = PropertiesService.getScriptProperties(), la = null;
  try { la = JSON.parse(pr.getProperty("AGENT_LAST") || "null"); } catch (e) {}
  if (!la || Date.now() - la.at > 3 * 60000) return false;
  var low = noAcc_(txt).trim();
  if (/^\s*[1-5]\b/.test(low) || /^(oui|non|ok|ouais|pas encore)\b/.test(low)) return false;
  if (!/livr|pay|paie|regle|encaiss|\bom\b|orange|moov|cash|espece|prix|report|annul|quartier|lieu|injoign/.test(low)) return false;
  if (!vocal && !/\b(deja|aussi|en plus|meme|d'?ailleurs|en fait|l'?ai|il a|elle a|et (il|elle)|pour (lui|elle)|sa commande)\b/.test(low)) return false;
  var did = String(d.key.id || ""), c = CacheService.getScriptCache();
  if (did && c.get("ag_" + did)) return true;
  var me = agentWho_(d, owner); if (!me) return false;
  AGENT_CRED_ = {}; AGENT_ME_ = me; var dt = "";
  try { dt = agentDetail_(la.row, txt); } finally { AGENT_CRED_ = null; AGENT_ME_ = null; }
  if (!dt) return false;
  if (did) c.put("ag_" + did, "1", 21600);
  pr.deleteProperty("AGENT_LAST");
  if (/Livr/.test(dt)) agentSkip_("liv" + la.row); if (/[Pp]ay/.test(dt)) agentSkip_("pay" + la.row);
  agentLog_("Wilfried", "Détail : " + txt, dt);
  var pq = agentPending_();
  if ((pq && pq.row === la.row) || (!pq && agentDejaQ_())) agentAsk_(null, "➕ " + dt); else agentReply_("➕ " + dt); // un paiement après le compte de caisse : « j'ajoute, ou c'est déjà dedans ? »
  return true;
}
function agentDo_(a, q) {
  if (!a) return "👍";
  if (a.xtr) return agentXtrApply_(a.xtr);
  if (a.fixtxt && q && q.fix) return agentFix_(q.fix, a.fixtxt);
  if (a.cb) { var rcb = agentCbTout_(a.cb), pe = null; try { pe = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_ECART_PENDING") || "null"); } catch (e) {} PropertiesService.getScriptProperties().deleteProperty("AGENT_ECART_PENDING"); if (pe && Date.now() - pe.at < 600000) { AGENT_ECART_TODO_ = pe.e; } return rcb; } // « Oui, c'est ça » : le produit et le prix trouvés dans la discussion
  if (a.lbl) LBL_TODO_.push(a.lbl);
  if (a.regle) { var lr = agentReglesList_(); lr.push(String(a.regle).slice(0, 300)); PropertiesService.getScriptProperties().setProperty("AGENT_REGLES", JSON.stringify(lr.slice(-40))); return "📘 Retenu (règle " + lr.length + "). Écris *#règles* pour les voir."; }
  if (a.ecnote) { agentLog_("🔎 Écart", "Écart de caisse non expliqué : " + fmtF_(a.ecnote), "à revoir à la clôture"); return "📝 Je le note. On le recherche ensemble à la clôture du soir."; }
  if (a.caiPlus) { var pc = PropertiesService.getScriptProperties(), cc = {}; try { cc = JSON.parse(pc.getProperty("AGENT_CAISSE") || "{}"); } catch (e) {}
    if (cc.m !== undefined) { cc.m += Number(a.caiPlus) || 0; pc.setProperty("AGENT_CAISSE", JSON.stringify(cc)); }
    var nc = agentCaisseNow_(); return "👍 Ajouté." + (nc && !nc.old ? "\n💵 En main : *" + fmtF_(nc.now) + "*" : ""); }
  if (a.deja) { var pd = PropertiesService.getScriptProperties(), dd = [], cd = {}; try { dd = JSON.parse(pd.getProperty("AGENT_DEJA") || "[]"); cd = JSON.parse(pd.getProperty("AGENT_CAISSE") || "{}"); } catch (e) {}
    pd.setProperty("AGENT_DEJA", JSON.stringify(dd.filter(function (e) { return e.row !== a.deja; })));
    if (a.ok && cd.m !== undefined) { cd.x = (cd.x || []).concat([a.deja]); pd.setProperty("AGENT_CAISSE", JSON.stringify(cd)); }
    var nd = agentCaisseNow_(); return (a.ok ? "👌 OK, déjà compté." : "👍 Ajouté.") + (nd && !nd.old ? "\n💵 En main : *" + fmtF_(nd.now) + "*" : ""); }
  if (a.stop) { suiviSheet_().appendRow([a.stop, "stop", "", "Cédric", stamp_()]); LBL_TODO_.push([a.stop, [], ["À relancer", "Demain", "RDV"]]); return "🛑 OK, je ne le relance plus."; }
  if (a.go) { var pr = PropertiesService.getScriptProperties(), o = agentMatinDay_();
    if (a.neuf || !o) { pr.setProperty("AGENT_MATIN", JSON.stringify({ d: agentToday_(), on: true, ph: 0 })); pr.deleteProperty("AGENT_RELMSG"); }
    else { o.on = true; o.pause = false; pr.setProperty("AGENT_MATIN", JSON.stringify(o)); }
    return "💪 C'est parti !"; }
  if (a.chk) { // relances : on vérifie dans WhatsApp qui a vraiment reçu un message depuis la liste
    var since = new Date(q.at || 0).toISOString(), sent = {};
    waData_(1).msgs.forEach(function (m) { if (m[3] === "OUT" && m[0] >= since) sent[last8_(m[1])] = 1; });
    var ok = a.chk.filter(function (x) { return sent[x.t]; }), ko = a.chk.filter(function (x) { return !sent[x.t]; });
    ok.forEach(function (x) { if (!x.c) LBL_TODO_.push([x.t, ["À relancer"], x.rdv ? ["Demain", "RDV"] : []]); });
    return "✅ " + ok.length + "/" + a.chk.length + " relances envoyées." + (ko.length ? "\n⏳ Pas encore : " + ko.map(function (x) { return x.who; }).slice(0, 8).join(", ") + (ko.length > 8 ? "…" : "") : " Bravo 👏");
  }
  if (a.say) return a.say;
  if (a.row && a.ship) {
    api("update", AGENT_CRED_, { row: a.row, patch: { statut: "En livraison", note: (a.n0 ? a.n0 + " · " : "") + "[Expédiée " + (a.ship === "autre" ? "" : a.ship + " ") + Utilities.formatDate(new Date(), "GMT", "dd/MM") + "]" } });
    return "🚌 Noté : expédiée" + (a.ship === "autre" ? "" : " par " + a.ship) + ". Je te demanderai s'il a récupéré son colis.";
  }
  if (a.row && a.recu) {
    api("update", AGENT_CRED_, { row: a.row, patch: { statut: "Livrée" } });
    var cm0 = ss_().getSheetByName("Commandes"); if (!cm0.getRange(a.row, 17).getDisplayValue()) cm0.getRange(a.row, 17).setValue(stamp_());
    return "✅ Colis récupéré : commande terminée.";
  }
  if (a.row) {
    if (a.iaok) { api("update", AGENT_CRED_, { row: a.row, patch: { statut: "Confirmée", note: String(a.n0 || "").replace(/\s*\[Tags:\s*IA à vérifier\]\s*/i, " ").replace(/\s+/g, " ").trim() } }); return "✅ Commande confirmée."; }
    var patch = a.livre ? { statut: "Livrée", paye: a.mode } : a.mode ? { paye: a.mode } : { statut: a.statut };
    api("update", AGENT_CRED_, { row: a.row, patch: patch });
    if (a.livre) agentVerAdd_(a.row);
    if (a.livre) { var cm = ss_().getSheetByName("Commandes"); if (!cm.getRange(a.row, 17).getDisplayValue()) cm.getRange(a.row, 17).setValue(stamp_()); }
    return a.livre ? "✅ Livrée et payée (" + a.mode + ")." : a.mode ? "✅ Paiement noté (" + a.mode + ")." : a.statut === "Prospect" ? "🙋 OK, pas une commande. Je le garde comme prospect à relancer." : "✅ Noté : " + a.statut + ".";
  }
  return "👍";
}
// La prochaine question à poser, dans l'ordre d'importance. Une question = { key, t (texte), o: [{ l (libellé), a (action) }] }
function agentNextQ_() {
  var now = Date.now(), all = agentRows_(), skip = agentSkip_(), cands = [], allIa = all; all = all.filter(function (r) { return !iaWait_(r); });
  var when = function (v) { var m = String(v || "").match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : 0; };
  var nm = function (r) { var c = cli_(r); return c ? c.split(" ")[0] : telTxt_(last8_(r[6])); };
  var LV = livLignes_(all);
  var add = function (q) { if (!livQ_(q.key, LV) && skip.indexOf(q.key) < 0) cands.push(q); };
  var openTel = {};
  all.forEach(function (r) { if (!/^(livr|annul|echec|échec)/i.test(r[8])) openTel[last8_(r[6])] = 1; });
  agentVeilleQs_(add);
  agentIaQs_(allIa, add);
  agentVerQs_(all, add);
  // 1. Livré ?
  all.filter(function (r) { return String(r[9]).indexOf("[Expédiée") < 0 && (/^en livr/i.test(r[8]) && now - when(r[17] || r[0]) > 3 * 3600000) || (/^confirm/i.test(r[8]) && (now - when(r[0]) > 20 * 3600000 || (/aujourd|ce soir/i.test(r[7]) && now - when(r[0]) > 4 * 3600000))); })
    .forEach(function (r) { add({ key: "liv" + r.row, t: "🛵 *" + nm(r) + "* est livrée ?\n_" + r[1] + " · " + fmtF_(prix_(r)) + "_",
      o: [{ l: "Oui, payé cash", a: { row: r.row, livre: 1, mode: "Espèces" } }, { l: "Oui, payé Orange Money", a: { row: r.row, livre: 1, mode: "Orange Money" } }, { l: "Refusée 🚫", a: { wait: "refus", x: { row: r.row }, say: "😕 Pourquoi elle a été refusée ?\nEx : *pas d'argent*, *a changé d'avis*, *injoignable sur place*" } }, { l: "Pas encore", a: { say: "👌 OK, je te redemande plus tard." } }] }); });
  // 2. Payé ?
  all.filter(function (r) { return /^livr/i.test(r[8]) && !r[18] && now - when(r[16]) < 3 * 86400000; })
    .forEach(function (r) { add({ key: "pay" + r.row, t: "💰 *" + nm(r) + "* a payé ses " + fmtF_(prix_(r)) + " ?",
      o: [{ l: "Oui, cash", a: { row: r.row, mode: "Espèces" } }, { l: "Oui, Orange Money", a: { row: r.row, mode: "Orange Money" } }, { l: "Pas encore", a: { say: "👌 OK." } }] }); });
  // 3. Pas encore appelés
  all.filter(function (r) { return /^nouv/i.test(r[8]) && now - when(r[0]) > 3600000; })
    .forEach(function (r) { add({ key: "call" + r.row, t: "📞 Tu as eu *" + nm(r) + "* ?\n_" + r[1] + (r[5] ? " · " + r[5] : "") + "_",
      o: [{ l: "Oui, c'est confirmé", a: { row: r.row, statut: "Confirmée" } }, { l: "Injoignable", a: { row: r.row, statut: "Injoignable" } }, { l: "Pas encore", a: { say: "👌 OK." } }] }); });
  // 4. WhatsApp
  var w = waData_(3), last = {}, pause = {};
  w.suivi.forEach(function (x) { if (/perso|stop/i.test(x[1]) || (/pause/i.test(x[1]) && x[2] > new Date().toISOString())) pause[last8_(x[0])] = 1; });
  w.msgs.forEach(function (m) { var t = last8_(m[1]); if (!t || pause[t]) return; var L = last[t] || (last[t] = { tel: t, nom: "", inTxt: "" }); if (m[2]) L.nom = m[2]; L.at = m[0]; L.sens = m[3]; if (m[3] === "IN") { L.inTxt = (L.inTxt + " " + m[4]).slice(-300); L.inAt = m[0]; L.lastIn = String(m[4]); } });
  var iso = function (ms) { return new Date(now - ms).toISOString(); }, attend = [];
  Object.keys(last).forEach(function (t) {
    var L = last[t], who = L.nom ? L.nom.split(" ")[0] : telTxt_(t);
    if (L.inAt && L.inAt > iso(86400000) && !openTel[t] && /(livr|command|je (le |la )?(veux|prends)|combien|prix|quartier|envoy|disponible|dispo\b|payer)/i.test(L.inTxt))
      add({ key: "cmdp" + t, t: "🛒 *" + who + "* a écrit :\n_« " + L.inTxt.trim().slice(-80) + " »_\nC'est une commande ?", cli: { t: t, who: who },
        o: [{ l: "Oui", a: { wait: 1, say: "👍 Dis-moi le produit, le prix et le quartier de " + who + " (" + telTxt_(t) + ")." } }, { l: "Non", a: { say: "👌 OK." } }] });
    if (L.sens === "IN" && L.at < iso(30 * 60000) && !/^\s*(ok|okay|merci|d.?accord|dac|bien re[cç]u|👍|🙏|❤️)[\s!.]*\S{0,12}\s*$/i.test(L.lastIn || "")) attend.push(who);
    if (L.sens === "OUT" && L.at < iso(4 * 3600000) && L.at > iso(3 * 86400000))
      add({ key: "sil" + t, t: "🔁 *" + who + "* n'a pas répondu à ton message. Je te prépare une relance ?",
        o: [{ l: "Oui", a: { say: "👉 Touche ici, puis envoie :\n" + waLink_(t, "s") } }, { l: "Non", a: { say: "👌 OK." } }] });
  });
  if (attend.length) add({ key: "att" + attend.length + "_" + attend.slice(0, 3).join(""), t: "💬 " + attend.slice(0, 3).join(", ") + (attend.length > 3 ? " et " + (attend.length - 3) + " autre(s)" : "") + (attend.length > 1 ? " attendent" : " attend") + " ta réponse.", o: [{ l: "OK, j'y vais", a: { say: "👍" } }] });
  // 5. Stock bas
  stockRows_().filter(function (x) { return x.stock <= x.seuil; }).forEach(function (x) {
    add({ key: "stk" + x.produit, t: (x.stock <= 0 ? "🔴 *" + x.produit + "* est épuisé." : "🟠 Plus que *" + x.stock + "* " + x.produit + ".") + " Tu as racheté ?",
      o: [{ l: "Oui", a: { wait: 1, say: "👍 Combien tu as reçu ? Mets à jour le stock dans l'app (onglet Stock)." } }, { l: "Pas encore", a: { say: "👌 OK." } }] }); });
  // 6. Le point systématique toutes les 2 h (rien ne doit être oublié), une question à la fois
  var hh = Number(Utilities.formatDate(new Date(), "GMT", "H")), slot = "_" + agentToday_() + "_" + Math.floor(hh / 2);
  var auj = Utilities.formatDate(new Date(), "GMT", "dd/MM/yyyy");
  var recuJ = all.filter(function (r) { return String(r[0]).indexOf(auj) === 0 && !/^prosp/i.test(r[8]); }).length;
  var livJ = all.filter(function (r) { return String(r[16]).indexOf(auj) >= 0 && /^livr/i.test(r[8]); });
  var encJ = all.filter(function (r) { return String(r[18]).indexOf(auj) >= 0 && !/^annul/i.test(r[8]); }).reduce(function (t, r) { return t + prix_(r); }, 0);
  var pubJ = false; try { pubRows_().forEach(function (x) { if (String(x[0]).replace(/^'/, "") === auj) pubJ = true; }); } catch (e) {}
  add({ key: "tcmd" + slot, t: "🛒 Aujourd'hui j'ai *" + recuJ + "* commande" + (recuJ > 1 ? "s" : "") + ". Tu en as reçu d'autres pas encore notées ?", o: [{ l: "Oui, je te les donne", a: { wait: 1, say: "👍 Envoie-les (ex : *Awa 70123456 Green Mask Saaba*)." } }, { l: "Non, c'est tout", a: { say: "👌" } }] });
  add({ key: "tliv" + slot, t: "🛵 *" + livJ.length + "* livrée" + (livJ.length > 1 ? "s" : "") + " notée" + (livJ.length > 1 ? "s" : "") + " aujourd'hui. Tu as livré d'autres clients ?", o: [{ l: "Oui", a: { wait: 1, say: "👍 Dis-moi qui et comment il a payé (ex : *Awa livrée cash*)." } }, { l: "Non", a: { say: "👌" } }] });
  var cnt = null; try { cnt = agentCaisseNow_(); } catch (e) {}
  if (cnt && !cnt.old) add({ key: "tenc" + slot, t: "💰 D'après moi : *" + fmtF_(cnt.now) + "* en main (ventes payées aujourd'hui : " + fmtF_(encJ) + "). C'est juste ?", o: [{ l: "Oui", a: { say: "👌" } }, { l: "Non, je corrige", a: { wait: "clo", say: "👍 Dis-moi juste le bon montant." } }] });
  else add({ key: "tenc" + slot, t: "💰 Encaissé aujourd'hui d'après l'app : *" + fmtF_(encJ) + "*. Combien tu as en main maintenant ?", o: [{ l: "Je te dis", a: { wait: "caisse", say: "👍 Dis-moi combien, comme tu veux (écrit ou vocal)." } }, { l: "Plus tard", a: { say: "👌" } }] });
  if (!pubJ) add({ key: "tpub" + slot, t: "📣 La pub d'aujourd'hui est payée ? Combien (en F) ?", o: [{ l: "Je te dis", a: { wait: "pubj", say: "👍 Dis-moi combien, comme tu veux (écrit ou vocal)." } }, { l: "Pas encore", a: { say: "👌 Je te redemande plus tard." } }, { l: "Pas de pub aujourd'hui", a: { say: "👌", nopub: 1 } }] });
  add({ key: "tstk" + slot, t: "📦 Tu as pris ou reçu du stock depuis le dernier point ?", o: [{ l: "Oui", a: { wait: "stock", say: "👍 Dis-moi ce que tu as reçu, comme tu veux (écrit ou vocal)." } }, { l: "Non", a: { say: "👌" } }] });
  // 7. Clôture du soir : on ne finit pas la journée sans tout noter
  if (hh >= 20) {
    var cnc = null; try { cnc = agentCaisseNow_(); } catch (e) {}
    if (cnc && !cnc.old) { // Cédric a suivi la journée : il annonce SON calcul, Wilfried corrige seulement si c'est faux
      var stk0 = stockRows_(), basS = stk0.filter(function (x) { return x.stock <= x.seuil; });
      add({ key: "clo_" + agentToday_(), t: "🌙 *Clôture* · D'après moi :\n💵 *" + fmtF_(cnc.now) + "* en main\n📦 " + stk0.map(function (x) { return x.produit + " " + x.stock; }).join(" · ") + (basS.length ? "\n⚠️ À racheter : " + basS.map(function (x) { return x.produit; }).join(", ") : "") + "\n\nC'est juste ?", o: [{ l: "Oui", a: { say: "👌 Journée bouclée ✅" } }, { l: "Non, je corrige", a: { wait: "clo", say: "👍 Dis-moi seulement ce qui est faux (l'argent ou le stock)." } }] });
    } else
    add({ key: "clocash_" + agentToday_(), t: "🌙 *Clôture du jour*\nCombien tu as en main ce soir (cash + Orange Money) ?", o: [{ l: "Je te dis", a: { wait: "caisse", say: "👍 Dis-moi combien, comme tu veux (écrit ou vocal)." } }, { l: "Plus tard", a: { say: "👌" } }] });
    var stc = stockRows_();
    if (!(cnc && !cnc.old)) add({ key: "clostk_" + agentToday_(), t: "🌙 *Clôture* · Stock d'après l'app :\n" + stc.map(function (x) { return "• " + x.produit + " : *" + x.stock + "*"; }).join("\n") + "\n\nC'est ce que tu as vraiment ?", o: [{ l: "Oui, c'est juste", a: { say: "👌" } }, { l: "Non, je corrige", a: { wait: "inv", say: "👍 Écris les bons chiffres. _(le produit puis le bon nombre)_" } }] });
  }
  return cands[0] || null;
}
// À lancer une fois dans l'éditeur pour autoriser l'envoi vers Vercel (UrlFetchApp)
function autoriser() { UrlFetchApp.fetch("https://willshop-app.vercel.app/manifest.webmanifest", { muteHttpExceptions: true }); }

// #cmd Awa, 70 12 34 56, Kit Minceur, Tanghin, 7500 (demain) — l'ordre des morceaux est libre
// Villes hors Ouaga (expédition par car)
function agentVille_(t) {
  var m = noAcc_(t).match(/\b(bobo(?:-dioulasso)?|koudougou|ouahigouya|kaya|banfora|fada(?: n'?gourma)?|tenkodogo|dedougou|dori|gaoua|ziniare|pouytenga|koupela|diebougou|reo|yako|manga|leo|boromo|kongoussi|djibo|nouna|tougan|hounde|solenzo|orodara|diapaga|kombissiri|sapone|boulsa|zorgho|niangoloko|dano|batie|titao|seguenega|gourcy|sindou|kantchari|bogande|garango|koupéla|lome|abidjan|niamey|bamako|accra|cotonou)\b/);
  return m ? m[1].replace(/^./, function (c) { return c.toUpperCase(); }) : "";
}
// Une commande existe déjà pour ce client : on la complète avec ce que Wilfried vient d'écrire (produit, prix, ville, livrée…), au lieu de refuser
function agentMajCmd_(row, txt) {
  var cm = ss_().getSheetByName("Commandes"), b = cm.getRange(row, 1, 1, 26).getDisplayValues()[0], nm = cli_(b) || "Client", out = [];
  var t = String(txt).replace(/(?:\+?226[\s.]*)?\b\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2}\b/g, " ");
  var patch = {};
  if (/IA à vérifier/i.test(b[9])) { patch.statut = /^(nouv|confirm)/i.test(b[8]) ? "Confirmée" : b[8]; patch.note = String(b[9]).replace(/\s*\[Tags:\s*IA à vérifier\]\s*/i, " ").replace(/\s+/g, " ").trim(); out.push("✅ Confirmée"); }
  var vil = agentVille_(t); if (vil) { patch.zone = vil; patch.lieu = vil; out.push("🚌 " + vil + " (expédition)"); }
  if (/\bdemain\b/i.test(t)) { patch.jour = "Demain"; out.push("📅 Demain"); }
  if (agentNoProd_(b[1]) && Number(b[2]) > 1 && agentProd_(t) && !/\b\d{1,2}\s*(x|kits?|pots?|boites?|pieces?)\b|\bx\s*\d/i.test(noAcc_(t))) patch.qte = 1; // « Les 3 à 6500 » = 1 kit, pas 3
  if (Object.keys(patch).length) api("update", AGENT_CRED_, { row: row, patch: patch });
  var fx = ""; try { fx = agentFix_(row, t); } catch (e) {} if (fx) out.push(fx.replace(/^✅ Corrigé : /, ""));
  var pr0 = agentProd_(t); if (pr0 && pr0.vente && !Number(String(b[3]).replace(/\D/g, "")) && !/\b\d{3,6}/.test(t)) { api("update", AGENT_CRED_, { row: row, patch: { prix: pr0.vente * (Number(b[2]) || 1) } }); out.push("💰 " + fmtF_(pr0.vente * (Number(b[2]) || 1)) + " (prix du catalogue, dis-moi si c'est différent)"); }
  var st = noAcc_(t).match(DETAIL_ST_); if (st) { var dd = agentDetail_(row, st.join(" "), true); if (dd) out.push(dd); }
  if (!out.length) return "";
  PropertiesService.getScriptProperties().setProperty("AGENT_LAST", JSON.stringify({ row: row, at: Date.now() }));
  return "✏️ Commande de *" + nm + "* complétée (ligne " + row + ")\n" + out.join("\n");
}
function agentCmdOuMaj_(txt) {
  try { var rc = agentCmd_(txt); if (rc.row) PropertiesService.getScriptProperties().setProperty("AGENT_LAST", JSON.stringify({ row: rc.row, at: Date.now() })); return rc.msg || rc.res; }
  catch (e) { if (!e.dup) throw e; var mj = agentMajCmd_(e.dup, txt); if (!mj) throw e; return mj; }
}
function agentCmd_(body) {
  body = String(body).replace(/\+?226[\s.]*(?=\d{8}\b)/g, " ");
  var rest = " " + body + " ", tel = "", prix = 0, qte = 1, jour = "Aujourd'hui";
  var mt = rest.match(/(?:\+?226[\s.]*)?\b(\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2})\b/);
  if (mt) { tel = mt[1].replace(/\D/g, ""); rest = rest.replace(mt[0], " "); }
  if (!tel) throw new Error("📵 Il manque le numéro du client.");
  var mp = rest.match(/\b(\d{1,3}(?:[ .]\d{3})+|\d{3,6})\s*(?:f\b|fcfa\b|francs?\b)?/i);
  if (mp) { prix = Number(mp[1].replace(/\D/g, "")); rest = rest.replace(mp[0], " "); }
  var mq = rest.match(/\b(?:x\s*(\d{1,2})|(\d{1,2})\s*(?:x|kits?|pots?|boites?|boîtes?|pieces?|pièces?)\b)/i);
  if (mq) qte = Number(mq[1] || mq[2]) || 1;
  if (/\bdemain\b/i.test(rest)) { jour = "Demain"; rest = rest.replace(/\bdemain\b/i, " "); }
  rest = rest.replace(/\baujourd'?hui\b/i, " ");
  // produit : le nom du Stock le plus long dont tous les mots sont dans le message
  var lr = noAcc_(rest), best = null;
  stockRows_().forEach(function (s) {
    var w = noAcc_(s.produit).split(/\s+/).filter(function (x) { return x.length > 1; });
    if (w.length && w.every(function (x) { return lr.indexOf(x) >= 0; }) && (!best || s.produit.length > best.produit.length)) best = s;
  });
  if (!best) { // « Green mask » pour « Green Mask Stick » : le produit qui a le plus de mots du message (un seul gagnant)
    var sc = stockRows_().map(function (s) { var w = noAcc_(s.produit).split(/\s+/).filter(function (x) { return x.length > 2 && !/^(kit|pack|pot)$/.test(x); }); return { s: s, n: w.filter(function (x) { return lr.indexOf(x) >= 0; }).length }; }).filter(function (x) { return x.n > 0; }).sort(function (a, b) { return b.n - a.n || a.s.produit.length - b.s.produit.length; });
    if (sc.length && (sc.length === 1 || sc[0].n > sc[1].n || sc[0].s.produit.length < sc[1].s.produit.length)) best = sc[0].s;
  }
  if (mq) rest = rest.replace(mq[0], " ");
  if (!best) throw new Error("🤔 Produit pas reconnu. Écris son nom (ex. le nom du kit).");
  noAcc_(best.produit).split(/\s+/).forEach(function (x) { var i = noAcc_(rest).indexOf(x); if (i >= 0) rest = rest.slice(0, i) + rest.slice(i + x.length); });
  if (!prix) prix = best.vente * qte;
  if (!prix) throw new Error("💰 Il manque le prix.");
  rest = rest.replace(/\b(veut|voudrait|prend|prends|souhaite|a command[ée]e?|commande)\b/gi, " ").replace(/\b(elle|il)\s+(est|habite|vit|se trouve)\s+(a|à|au)\b/gi, ",");
  var parts = rest.split(/[,;\n]+/).map(function (p) { return p.replace(/\s+/g, " ").trim(); }).filter(function (p) { return p && /[a-zA-ZÀ-ÿ]/.test(p); });
  var nom = "", lieu = "";
  if (parts.length > 1) { nom = parts[0]; lieu = parts.slice(1).join(", "); }
  else if (parts.length === 1 && /^(a|à|au|vers|sur)\s+/i.test(parts[0])) lieu = parts[0].replace(/^(a|à|au|vers|sur)\s+/i, "");
  else if (parts.length === 1) { var w = parts[0].split(" "); nom = w[0]; lieu = w.slice(1).join(" ").replace(/^(a|à|au|vers|sur)\s+/i, ""); }
  nom = nom || "Client";
  // anti-doublon : même numéro avec une commande en cours
  var cm = ss_().getSheetByName("Commandes"), n = cm.getLastRow();
  var all = n < 2 ? [] : cm.getRange(2, 1, n - 1, 9).getDisplayValues();
  for (var i = all.length - 1; i >= Math.max(0, all.length - 400); i--) {
    if (last8_(all[i][6]) === last8_(tel) && !/^(livr|annul|echec|échec|prospect)/i.test(all[i][8])) {
      var de = new Error("📌 Ce client a déjà une commande en cours (ligne " + (i + 2) + " : " + (agentNoProd_(all[i][1]) ? "produit pas encore noté" : all[i][1]) + ", " + all[i][8] + ")."); de.dup = i + 2; throw de; }
  }
  var vil = agentVille_(body);
  var r = api("addOrder", AGENT_CRED_, { nom: nom, tel: tel, produit: best.produit, qte: qte, prix: prix, zone: vil || "Ouagadougou", lieu: lieu || vil, jour: jour, source: "Groupe Agent", type: "commande", note: "Envoyée dans le groupe Agent" });
  return { res: "✅ Commande ajoutée : " + nom + " · " + (qte > 1 ? qte + " × " : "") + best.produit + " · " + prix + " F" + (lieu ? " · " + lieu : "") + " · " + jour, row: r.row,
    msg: "✅ Commande ajoutée\n👤 " + nom + "\n📦 " + (qte > 1 ? qte + " × " : "") + best.produit + " · " + fmtF_(prix) + "\n🛵 " + (lieu ? lieu + " · " : "") + jour.toLowerCase() };
}
// #payé Awa 7500 · #payé 70123456 om · #payé ligne 45 — marque livrée et encaissée
// #modif ligne 30 annulée | reportée demain | prix 6500 | lieu Tanghin | livrée om | payée | confirmée | injoignable | en livraison | note …
function agentModif_(body) {
  var low = noAcc_(body), ml = low.match(/\bl(?:igne)?\s*(\d+)\b/);
  if (!ml) throw new Error("🔢 Dis-moi la ligne de la commande (ex : ligne 30).");
  var row = Number(ml[1]), cm = ss_().getSheetByName("Commandes");
  if (!(row >= 2 && row <= cm.getLastRow())) throw new Error("🔍 Ligne " + row + " introuvable.");
  var b = cm.getRange(row, 1, 1, 26).getDisplayValues()[0], nm = cli_(b) || "Client", rest = String(body).replace(/\bl(?:igne)?\s*\d+\b/i, " ");
  var lr = noAcc_(rest).replace(/\bpas (encore |ete |été )*livr\w*/g, " "), mode = /\b(om|orange)\b/.test(lr) ? "Orange Money" : /\bmoov\b/.test(lr) ? "Moov Money" : "Espèces", modeDit = /\b(om|orange|moov|cash|especes?)\b/.test(lr);
  var patch = {}, dit = [], m;
  if (/pas (une |de )?(vraie |vrai )?commande|pas (encore )?confirm|juste (interess|besoin|demand|renseign)|prospect|simple interet|il a juste/.test(lr)) { patch.statut = "Prospect"; dit.push("🙋 Pas une commande : gardé comme prospect à relancer"); }
  else if (/\brefus|\bretour|\bretourn|renvoy|rend(u|ue)? le produit|a rendu|rembours/.test(lr)) { // refus à la livraison / retour après livraison
    var retour = /^livr/i.test(b[8]), mot = (rest.match(/(?:car|parce que|motif|raison|pcq|pck)\s*:?\s*([^\n]{2,120})/i) || [])[1] || rest.replace(/\b(refus[ée]*e?s?|retour(n[ée]*e?s?)?|a refus[ée]|il a|elle a|le client|la cliente|produit)\b/gi, " ").replace(/\s+/g, " ").trim();
    patch.statut = "Échec"; if (b[18] && /rembours|retour|rend/.test(lr)) patch.paye = ""; patch.note = (b[9] ? b[9] + " · " : "") + "[" + (retour ? "Retour" : "Refus") + (mot ? " : " + mot.slice(0, 120) : "") + "]";
    dit.push((retour ? "↩️ Retour" : "🚫 Refusée à la livraison") + (mot ? " : " + mot.slice(0, 60) : "") + (retour ? " · stock remis" : ""));
    if (patch.paye === "") { var rb = prix_(b); finSheet_().appendRow(["'" + Utilities.formatDate(new Date(), "GMT", "dd/MM/yyyy"), "Sortie", rb, "WillShop", "remboursement " + nm, "Retour ligne " + row, new Date().toISOString()]); dit.push("💵 −" + fmtF_(rb) + " (remboursé)"); } }
  else if (/\bannul/.test(lr)) { patch.statut = "Annulée"; dit.push("❌ Annulée"); }
  else if (/\blivr[ee]e?s?\b|\blivre\b/.test(lr) && !/en livraison/.test(lr)) { patch.statut = "Livrée"; if (!b[18] || modeDit) patch.paye = mode; dit.push("✅ Livrée" + (patch.paye ? " et payée (" + mode + ")" : "")); }
  else if (/\b(paye|paie|regle|encaiss)/.test(lr)) { patch.paye = mode; dit.push("💰 Payée (" + mode + ")"); }
  else if (/en livraison/.test(lr)) { patch.statut = "En livraison"; dit.push("🛵 En livraison"); }
  else if (/\bconfirm/.test(lr)) { patch.statut = "Confirmée"; dit.push("✅ Confirmée"); }
  else if (/injoign/.test(lr)) { patch.statut = "Injoignable"; dit.push("📵 Injoignable"); }
  if ((m = rest.match(/\b(?:report[ée]e?s?|reprogramm[ée]e?s?|jour)\s*(?:a|à|au|pour)?\s*(.{0,30})/i))) {
    var j = m[1].replace(/[,;.].*$/, "").replace(/\s*\b(prix|lieu|adresse|quartier|note|livr|pay).*$/i, "").trim() || "Demain"; patch.jour = /^demain/i.test(j) ? "Demain" : j.slice(0, 30); patch.statut = patch.statut || "Reprogrammée"; dit.push("📅 Reportée : " + patch.jour);
  }
  if ((m = rest.match(/\bprix\s*(?:a|à|de)?\s*(\d[\d .]{2,})/i))) { patch.prix = Number(m[1].replace(/\D/g, "")); dit.push("💰 Prix : " + fmtF_(patch.prix)); }
  if ((m = rest.match(/\b(?:lieu|adresse|quartier)\s*:?\s*([^,;\n]{2,60})/i))) { patch.lieu = m[1].trim(); dit.push("📍 Lieu : " + patch.lieu); }
  if ((m = rest.match(/\bnote\s*:?\s*(.{2,200})/i))) { patch.note = (b[9] ? b[9] + " · " : "") + m[1].trim(); dit.push("📝 Note ajoutée"); }
  if (!dit.length) throw new Error("🤔 Je n'ai pas compris quoi changer. Ex : ligne 30 annulée / reportée demain / prix 6500.");
  api("update", AGENT_CRED_, { row: row, patch: patch });
  if (patch.statut === "Livrée" && !cm.getRange(row, 17).getDisplayValue()) cm.getRange(row, 17).setValue(stamp_());
  return { row: row, res: dit.join(" · ") + " : " + nm + " (ligne " + row + ")", msg: dit.join("\n") + "\n👤 " + nm + " · " + b[1] + " · " + fmtF_(prix_(b)) };
}
function agentPaye_(body) {
  body = String(body).replace(/\+?226[\s.]*(?=\d{8}\b)/g, " ");
  var low = noAcc_(body), mode = /\b(om|orange)\b/.test(low) ? "Orange Money" : /\bmoov\b/.test(low) ? "Moov Money" : "Espèces";
  var cm = ss_().getSheetByName("Commandes"), n = cm.getLastRow();
  var all = n < 2 ? [] : cm.getRange(2, 1, n - 1, 26).getDisplayValues();
  var open = function (r) { return !/^(livr|annul|echec|échec|prospect)/i.test(r[8]); };
  var hits = [], ml = low.match(/\bligne\s*(\d+)/), mt = body.match(/(?:\+?226[\s.]*)?\b(\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2})\b/);
  var rest = body;
  if (ml) { var k = Number(ml[1]); if (k >= 2 && all[k - 2] && open(all[k - 2])) hits = [k]; rest = rest.replace(/ligne\s*\d+/i, " "); }
  else if (mt) { var t8 = last8_(mt[1]); all.forEach(function (r, i) { if (open(r) && last8_(r[6]) === t8) hits.push(i + 2); }); rest = rest.replace(mt[0], " "); }
  var mp = rest.match(/\b(\d{1,3}(?:[ .]\d{3})+|\d{3,6})\b/), prix = mp ? Number(mp[1].replace(/\D/g, "")) : 0;
  if (!ml && !mt) {
    var words = noAcc_(rest).replace(/\d+/g, " ").replace(/\b(om|orange|money|moov|especes|cash|f|fcfa|francs?)\b/g, " ").split(/\s+/).filter(function (w) { return w.length >= 3; });
    if (!words.length) throw new Error("👤 Écris le nom ou le numéro du client.");
    all.forEach(function (r, i) {
      if (!open(r)) return;
      var who = noAcc_(r[25] + " " + ((r[9].match(/\[Client:\s*([^\]]+)\]/) || [])[1] || ""));
      if (words.every(function (w) { return who.indexOf(w) >= 0; })) hits.push(i + 2);
    });
    if (hits.length > 1 && prix) { var hp = hits.filter(function (k) { return Number(String(all[k - 2][3]).replace(/\D/g, "")) === prix; }); if (hp.length) hits = hp; }
  }
  if (!hits.length) throw new Error("🔍 Aucune commande en cours pour « " + body.trim().slice(0, 40) + " ».");
  if (hits.length > 1) throw new Error("👥 " + hits.length + " commandes trouvées. Ajoute le numéro du client.");
  var row = hits[0], before = all[row - 2], patch = { statut: "Livrée", paye: mode };
  if (prix && prix !== Number(String(before[3]).replace(/\D/g, ""))) patch.prix = prix;
  api("update", AGENT_CRED_, { row: row, patch: patch });
  if (!cm.getRange(row, 17).getDisplayValue()) cm.getRange(row, 17).setValue(stamp_());
  var nm = before[25] || ((before[9].match(/\[Client:\s*([^\]]+)\]/) || [])[1] || "Client");
  return { res: "✅ Livrée et encaissée : " + nm + " · " + before[1] + " · " + (patch.prix || before[3]) + " F en " + mode, row: row,
    msg: "✅ Livrée et payée\n👤 " + nm + " · " + before[1] + "\n💰 " + fmtF_(Number(String(patch.prix || before[3]).replace(/\D/g, ""))) + " · " + mode };
}
function waData_(days) {
  var sh = msgSheet_(), n = sh.getLastRow(), since = new Date(Date.now() - days * 86400000).toISOString();
  var from = Math.max(2, n - 8000);
  var msgs = n < 2 ? [] : sh.getRange(from, 1, n - from + 1, 8).getDisplayValues().filter(function (r) { return r[0] >= since; })
    .map(function (r) { return [r[0], r[1], r[2], r[3], r[4], r[7] || ""]; });
  var su = suiviSheet_(), sn = su.getLastRow();
  var suivi = sn < 2 ? [] : su.getRange(2, 1, sn - 1, 3).getDisplayValues();
  var last = msgs.length ? msgs[msgs.length - 1][0] : "";
  return { msgs: msgs, suivi: suivi, last: last, total: Math.max(0, n - 1) };
}

// ---------- Campagne pub ----------
// Onglet « Pub » : Date · Campagne · Dépense (F) · Saisi par · Le · Note (une ligne par jour et par campagne)
// ---------- Argent du boss (perso + autres activités), séparé de la caisse WillShop ----------
// Onglet « Finances » : Date · Sens · Montant · Activité · Catégorie · Note · Saisi le
function finSheet_() {
  var ss = ss_(), sh = ss.getSheetByName("Finances");
  if (!sh) { sh = ss.insertSheet("Finances"); sh.appendRow(["Date", "Sens", "Montant (F)", "Activité", "Catégorie", "Note", "Saisi le"]); sh.setFrozenRows(1); sh.getRange("A:A").setNumberFormat("@"); }
  return sh;
}
var FIN_ACT_ = [["Willy Tiendre", /willy|tiendre|formation|starter|coaching|media ?buy|client pub/], ["Wilty", /wilty|musique|concert|maquis|orchestre|show|cachet|chant/], ["WillShop", /willshop|boutique/], ["Perso", /perso|maison|famille|manger|nourriture|repas|transport|essence|carburant|credit|loyer|sante/]];
// #argent sortie 1500 manger [caisse] · #argent entree 20000 willy formation · #argent point [semaine|mois]
function agentArgent_(body) {
  var lt = noAcc_(body).replace(/(?:\+?226[\s.]*)?\b\d{2}[\s.]\d{2}[\s.]\d{2}[\s.]\d{2}\b/g, " ").replace(/(\d)[\s.](?=\d{3}(?!\d))/g, "$1"), now = new Date();
  if (!/\d{2,9}/.test(lt) || /^\s*(point|bilan|resume)/.test(lt)) return agentFin_(/mois/.test(lt) ? "mois" : /semaine/.test(lt) ? "semaine" : "jour");
  // Plusieurs montants dans un message = plusieurs lignes (« wifi 750, café 150 et arachide 100 »)
  var re = /(\d{2,9})\s*(?:f\b|fcfa\b|francs?\b|frs?\b)?/g, ms = [], m;
  while ((m = re.exec(lt))) ms.push({ v: Number(m[1]), a: m.index, b: m.index + m[0].length });
  var glob = /\bentree|\brecu\b|\bgagne|encaiss|paye par|m'?a paye|\ba paye|rentre|vendu/.test(lt) && !/\bsortie|depense|\bpris\b|retire|achete|donne/.test(lt);
  var caisse = !glob && /caisse/.test(lt);
  var STOP = /#?argent|\bsortie\b|\bentree\b|depense[sr]?|\bcaisse\b|\bwillshop\b|dans la|de la|\bpour\b|j'?ai|\bje\b|\bpris\b|\bprendre\b|retire|achete|\bun\b|\bune\b|\bdu\b|\bde\b|\bdes\b|\ble\b|\bla\b|\bl'|\bles\b|\bet\b|\ba\b|\bà\b|toute ?suite|maintenant|aujourd'?hui|\bf\b|fcfa|francs?|\bfrs?\b|[,;:.+!?]/g;
  var clean = function (t) { return t.replace(STOP, " ").replace(/\s+/g, " ").trim(); };
  var apres = ms.length && !clean(lt.slice(0, ms[0].a)); // « 2000 taxi, 1500 repas » : l'objet vient APRÈS le montant
  var items = ms.map(function (x, k) {
    var before = lt.slice(k ? ms[k - 1].b : 0, x.a), after = lt.slice(x.b, k + 1 < ms.length ? ms[k + 1].a : lt.length);
    var lab = apres ? clean(after.split(/\bet\b|,|;/)[0]) : clean(before); if (!lab) lab = apres ? clean(before) : clean(after.split(/\bet\b|,|;/)[0]);
    var ctx = before + " " + after, entree = glob || (/\brecu\b|\bgagne|m'?a paye|\ba paye|rentre/.test(ctx) && !/\bpris\b|achete|depense/.test(ctx));
    var act = "Perso"; for (var i = 0; i < FIN_ACT_.length; i++) if (FIN_ACT_[i][1].test(ctx + " " + lt)) { act = FIN_ACT_[i][0]; break; }
    if (!entree && act !== "Perso" && !/pour (willy|wilty|willshop|la formation|le concert)/.test(ctx)) act = "Perso";
    return { v: x.v, lab: (lab || (entree ? "revenu" : "divers")).slice(0, 40), entree: entree, act: act };
  }).filter(function (x) { return x.v >= 10 && x.v <= 5000000; });
  if (!items.length) return agentFin_("jour");
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { var sh = finSheet_(), d = "'" + Utilities.formatDate(now, "GMT", "dd/MM/yyyy");
    sh.getRange(sh.getLastRow() + 1, 1, items.length, 7).setValues(items.map(function (x) { return [d, x.entree ? "Entrée" : "Sortie", x.v, x.act, x.lab, caisse ? "Pris dans la caisse WillShop (sortie boss)" : "", now.toISOString()]; })); }
  finally { lock.releaseLock(); }
  var sum = items.reduce(function (t, x) { return t + (x.entree ? x.v : -x.v); }, 0), lignes;
  if (items.length === 1) lignes = items[0].entree ? "✅ +" + fmtF_(items[0].v) + " · " + items[0].act : "✅ -" + fmtF_(items[0].v) + " · " + items[0].lab;
  else lignes = "✅ Noté (" + items.length + ") :\n" + items.map(function (x) { return (x.entree ? "➕ " : "➖ ") + x.lab + " " + fmtF_(x.v); }).join("\n") + "\n= *" + (sum < 0 ? "−" : "+") + fmtF_(Math.abs(sum)) + "*";
  var cn = agentCaisseNow_(), plus = cn && cn.app ? "\n_Noté dans ton cahier. Les caisses de l'app n'ont pas bougé._" + CAIS_HINT_ : cn && !cn.old ? "\n💵 En main maintenant : *" + fmtF_(cn.now) + "*" : "";
  var f = agentFinCalc_("mois"), alerte = f.sortPerso > f.entTot && (f.entTot > 0 || f.sortPerso >= 20000) ? "\n⚠️ Ce mois tu dépenses plus (" + fmtF_(f.sortPerso) + ") que tu ne gagnes (" + fmtF_(f.entTot) + ")." : "";
  return lignes + plus + alerte;
}
// Argent en main MAINTENANT = dernier compte donné (« caisse X ») + ventes encaissées depuis − dépenses notées depuis (+ revenus perso notés depuis).
// Un seul porte-monnaie (AGENT_WALLET ≠ "2") : toute dépense perso sort de cet argent.
// Les comptes donnés avant cette heure n'avaient pas la liste x : les paiements notés avant elle étaient déjà dans le compte (Wilfried, 10/12)
var CAISSE_FIX_ = Date.UTC(2026, 11, 10, 18, 50);
// Un paiement noté APRÈS le dernier compte de caisse : était-il déjà dedans (livré avant le compte, confirmé après) ?
function agentDejaAdd_(row, before, prix) {
  var pr = PropertiesService.getScriptProperties(), c = {}; try { c = JSON.parse(pr.getProperty("AGENT_CAISSE") || "{}"); } catch (e) {}
  if (c.m === undefined || !c.at || Date.now() - c.at > 86400000) return;
  var v = Math.round(Number(prix) || 0) || prix_(before); if (!v) return;
  var d = []; try { d = JSON.parse(pr.getProperty("AGENT_DEJA") || "[]"); } catch (e) {}
  if (d.some(function (e) { return e.row === row; })) return;
  d.push({ row: row, v: v, nom: cli_(before) || before[1] || "", at: Date.now() }); pr.setProperty("AGENT_DEJA", JSON.stringify(d.slice(-20)));
}
function agentDejaQ_() {
  var pr = PropertiesService.getScriptProperties(), d = [], c = {};
  try { if (caisMvSheet_().getLastRow() > 1) { pr.deleteProperty("AGENT_DEJA"); return null; } } catch (e) {} // les caisses comptent déjà chaque vente try { d = JSON.parse(pr.getProperty("AGENT_DEJA") || "[]"); c = JSON.parse(pr.getProperty("AGENT_CAISSE") || "{}"); } catch (e) {}
  d = d.filter(function (e) { return c.at && e.at > c.at && (c.x || []).indexOf(e.row) < 0; });
  if (!d.length) { pr.deleteProperty("AGENT_DEJA"); return null; }
  var e = d[0], cn = agentCaisseNow_(), base = cn ? cn.now : c.m;
  return { key: "deja" + e.row, t: "💰 Caisse : *" + fmtF_(base) + "*\nJ'ajoute les " + fmtF_(e.v) + (e.nom ? " de " + e.nom : "") + " → *" + fmtF_(base + e.v) + "* ?", o: [{ l: "Oui, ajoute", a: { deja: e.row } }, { l: "Non, déjà dans les " + fmtF_(base), a: { deja: e.row, ok: 1 } }] };
}
// 24/12 (« Cédric mélange tout ») : un seul chiffre, celui de l'écran Argent de l'app = total des 6 caisses moins l'argent encore chez le livreur
var CAIS_HINT_ = "\n👉 Pour changer les caisses : app → Argent.";
function caisEnMain_() {
  var mv = caisMv_(); if (!mv.length) return null;
  var so = caisSoldes_(mv), tot = 0; Object.keys(so).forEach(function (k) { tot += so[k]; });
  var chez = 0, cfg = caisCfg_(), deb = String(PropertiesService.getScriptProperties().getProperty("CAIS_DEBUT") || "");
  var drivers = team_().filter(function (m) { return roleOf_(m.role) === "driver"; }).map(function (m) { return m.nom; });
  var num = function (v) { v = String(v || "").replace(/\s/g, ""); return v !== "" && !isNaN(Number(v)) ? Number(v) : null; };
  var jour = function (v) { var m = String(v || "").match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? m[3] + "-" + m[2] + "-" + m[1] : String(v || "").slice(0, 10); };
  var nrm = function (x) { return noAcc_(String(x || "")).toLowerCase().trim(); };
  var cm = ss_().getSheetByName("Commandes"), n = cm.getLastRow(), from = Math.max(2, n - 1500);
  var rows = n < 2 ? [] : cm.getRange(from, 1, n - from + 1, Math.min(29, cm.getMaxColumns())).getDisplayValues();
  rows.forEach(function (r) {
    if (/^annul/i.test(r[8]) || String(r[20] || "").trim()) return;
    var expd = /exp[ée]d/i.test(r[14]), f = num(r[26]);
    if (f === null && !expd) f = num(r[27]);
    if (f === null) f = /autre ville/i.test(r[4]) || expd ? cfg.exp : cfg.ql.some(function (q) { return nrm(q) && nrm(r[5] || r[4]).indexOf(nrm(q)) >= 0; }) ? cfg.qlF : 1000;
    var paye = r[18] || (/^livr/i.test(r[8]) && r[15] ? r[16] : "");
    if (paye && drivers.indexOf(r[19]) >= 0 && (!deb || jour(paye) >= deb)) chez += prix_(r) - f;
    if (r[28] === "retenu" && r[14]) chez -= f;
  });
  var dt = {}; try { dt = JSON.parse(PropertiesService.getScriptProperties().getProperty("LIV_DETTE") || "{}"); } catch (e) {}
  Object.keys(dt).forEach(function (k) { if (dt[k] && dt[k].m > 0) chez += dt[k].m; });
  return { now: tot - chez, base: tot - chez, j: "caisses de l'app", enc: 0, sort: 0, nS: 0, ent: 0, app: 1, chez: chez };
}
function agentCaisseNow_() {
  try { var a = caisEnMain_(); if (a) return a; } catch (e) {}
  var c = {}; try { c = JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_CAISSE") || "{}"); } catch (e) {}
  if (c.m === undefined) return null;
  var at = Number(c.at) || 0;
  if (!at) { var mj = String(c.j || "").match(/(\d{2})\/(\d{2})(?:\/(\d{4}))?\s+(\d{2})\s*[h:]\s*(\d{2})/); if (mj) at = Date.UTC(mj[3] ? +mj[3] : new Date().getUTCFullYear(), +mj[2] - 1, +mj[1], +mj[4], +mj[5]); }
  if (!at) return { now: c.m, base: c.m, j: c.j, enc: 0, sort: 0, ent: 0, old: 1 };
  var un = PropertiesService.getScriptProperties().getProperty("AGENT_WALLET") !== "2", enc = 0, sort = 0, ent = 0, nS = 0;
  var fr = function (v) { var m = String(v || "").match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : 0; };
  var x = (c.x || []).slice(), fix = c.x === undefined ? CAISSE_FIX_ : 0; try { JSON.parse(PropertiesService.getScriptProperties().getProperty("AGENT_DEJA") || "[]").forEach(function (e) { x.push(e.row); }); } catch (e) {} // en attente de sa réponse : pas encore ajouté // c.x : ventes déjà dans le compte (Wilfried a dit « oui, déjà comptées »)
  try { agentRows_().forEach(function (r) { var tp = fr(r[18]); if (r[18] && tp > at && tp > fix && x.indexOf(r.row) < 0 && !/^(annul|echec|échec)/i.test(r[8])) enc += prix_(r); }); } catch (e) {}
  try { var sh = finSheet_(), n = sh.getLastRow(); if (n > 1) sh.getRange(2, 1, n - 1, 7).getDisplayValues().forEach(function (r) {
    var t = new Date(r[6]).getTime(); if (!(t > at)) return; var v = Number(String(r[2]).replace(/\D/g, "")) || 0;
    if (r[1] === "Sortie" && (un || /caisse/i.test(r[5]) || r[3] === "WillShop")) { sort += v; nS++; } else if (r[1] === "Entrée" && un && r[3] !== "WillShop") ent += v; }); } catch (e) {}
  return { now: c.m + enc - sort + ent, base: c.m, j: c.j, enc: enc, sort: sort, nS: nS, ent: ent };
}
function agentFinCalc_(per) {
  var J = 86400000, now = new Date(), d0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), a = per === "mois" ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) : per === "semaine" ? d0 - ((now.getUTCDay() + 6) % 7) * J : d0;
  var sh = finSheet_(), n = sh.getLastRow(), rows = n < 2 ? [] : sh.getRange(2, 1, n - 1, 6).getDisplayValues(), o = { ent: {}, sort: {}, entTot: 0, sortPerso: 0, caisse: 0 };
  rows.forEach(function (r) { var m = String(r[0]).replace(/^'/, "").match(/(\d{2})\/(\d{2})\/(\d{4})/); if (!m || Date.UTC(+m[3], +m[2] - 1, +m[1]) < a) return;
    var v = Number(String(r[2]).replace(/\D/g, "")) || 0;
    if (r[1] === "Entrée") { o.ent[r[3]] = (o.ent[r[3]] || 0) + v; o.entTot += v; } else if (r[3] !== "WillShop") { o.sort[r[4]] = (o.sort[r[4]] || 0) + v; o.sortPerso += v; if (/caisse/i.test(r[5])) o.caisse += v; } });
  return o;
}
function agentFin_(per) {
  var o = agentFinCalc_(per), lab = per === "mois" ? "ce mois" : per === "semaine" ? "cette semaine" : "aujourd'hui";
  var e = Object.keys(o.ent).map(function (k) { return k + " " + fmtF_(o.ent[k]); }).join(", "), s = Object.keys(o.sort).sort(function (x, y) { return o.sort[y] - o.sort[x]; }).slice(0, 4).map(function (k) { return k + " " + fmtF_(o.sort[k]); }).join(", ");
  return "💰 *Ton argent " + lab + "*\n➕ " + (e || "0 F") + "\n➖ " + (s || "0 F") + (o.caisse ? " (dont " + fmtF_(o.caisse) + " pris dans la caisse WillShop)" : "") + "\n= " + fmtF_(o.entTot - o.sortPerso);
}
// ---------- 6 caisses (18/12) : Stock, Pub, Charges, Croissance, Moi, Dettes ----------
// Onglet « Reglages » : Produit | Prix de vente | Part Stock | Part Pub | % Moi | % Dettes | Budget pub/jour | Frais livreur | Part Charges | Part Croissance
// Charges = loyer, électricité, transport. Croissance = nouveau produit, étagère, matériel (demande de Wilfried, 18/12 soir).
// Onglet « Mouvements caisses » : Date | ID commande | Produit | Caisse | Type | Montant | Motif | Par
// (« Mouvements » existe déjà pour le stock : on ne le touche pas.) Rien n'est supprimé : une erreur = mouvement inverse.
var CAISSES_ = ["Stock", "Pub", "Charges", "Croissance", "Moi", "Dettes"];
function caisReg_() {
  var ss = ss_(), sh = ss.getSheetByName("Reglages");
  if (!sh) {
    sh = ss.insertSheet("Reglages");
    sh.appendRow(["Produit", "Prix de vente", "Part Stock", "Part Pub", "% Moi", "% Dettes", "Budget pub/jour"]);
    sh.appendRow(["Kit Barbe", 6500, 1900, 1500, 50, 50, 3000]);
    sh.appendRow(["Green Mask", 3500, 1000, 1000, 50, 50, 2000]);
    sh.setFrozenRows(1);
    PropertiesService.getScriptProperties().setProperty("CAIS_DEBUT", Utilities.formatDate(new Date(), "GMT", "yyyy-MM-dd"));
  }
  var n = sh.getLastRow();
  if (sh.getRange(1, 8).getValue() !== "Frais livreur") sh.getRange(1, 8, 1, 3).setValues([["Frais livreur", "Part Charges", "Part Croissance"]]);
  if (sh.getRange(1, 9).getValue() !== "Part Charges") sh.getRange(1, 9, 1, 2).setValues([["Part Charges", "Part Croissance"]]);
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, 10).getValues().filter(function (r) { return String(r[0]).trim(); }).map(function (r) {
    var moi = Number(r[4]); if (!(moi >= 0 && moi <= 100)) moi = 50;
    return { n: String(r[0]).trim(), prix: Number(r[1]) || 0, st: Number(r[2]) || 0, pub: Number(r[3]) || 0, moi: moi, pj: Number(r[6]) || 0, liv: r[7] === "" || r[7] === null ? 1000 : Number(r[7]) || 0, ch: Number(r[8]) || 0, cr: Number(r[9]) || 0 };
  });
}
function caisMvSheet_() {
  var ss = ss_(), sh = ss.getSheetByName("Mouvements caisses");
  if (!sh) { sh = ss.insertSheet("Mouvements caisses"); sh.appendRow(["Date", "ID commande", "Produit", "Caisse", "Type", "Montant", "Motif", "Par"]); sh.setFrozenRows(1); sh.getRange("B:B").setNumberFormat("@"); }
  return sh;
}
function caisMv_() {
  var sh = caisMvSheet_(), n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, 8).getDisplayValues().map(function (r) {
    var m = Number(String(r[5]).replace(/[^\d]/g, "")) || 0;
    return { d: r[0], id: r[1], p: r[2], k: r[3], t: r[4], m: /sortie/i.test(r[4]) ? -m : m, mo: r[6], par: r[7] };
  });
}
function caisSoldes_(mv) { var s = {}; CAISSES_.forEach(function (k) { s[k] = 0; }); mv.forEach(function (x) { if (s[x.k] !== undefined) s[x.k] += x.m; }); return s; }
// ---------- Enveloppes de la caisse Moi (18/12 soir, demande de Wilfried) ----------
// Tout ce qui entre dans Moi est partagé : Besoins 60 % (maison, famille, nourriture, essence, mégas), Plaisir 20 %, Épargne 20 % (réglable, propriété ENV_PCT).
// Onglet « Enveloppes » : Date | Enveloppe | Type | Montant | Motif | Par. Les dépenses passent par l'action envMove
// (ligne « Enveloppe X · motif » dans Mouvements caisses). Tout autre mouvement de Moi (ventes, retours…) est partagé selon les %.
var ENV_ = ["Besoins", "Plaisir", "Épargne"];
function envPct_() {
  var d = { "Besoins": 60, "Plaisir": 20, "Épargne": 20 };
  try { var o = JSON.parse(PropertiesService.getScriptProperties().getProperty("ENV_PCT") || "null"); if (o && ENV_.every(function (k) { return o[k] >= 0; })) return o; } catch (e) {}
  return d;
}
function envSheet_() {
  var ss = ss_(), sh = ss.getSheetByName("Enveloppes");
  if (!sh) { sh = ss.insertSheet("Enveloppes"); sh.appendRow(["Date", "Enveloppe", "Type", "Montant", "Motif", "Par"]); sh.setFrozenRows(1); }
  return sh;
}
function envMv_() {
  var sh = envSheet_(), n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, 6).getDisplayValues().map(function (r) { var m = Number(String(r[3]).replace(/[^\d]/g, "")) || 0; return { d: r[0], e: r[1], m: /sortie/i.test(r[2]) ? -m : m, mo: r[4] }; });
}
function envSoldes_(mv) { var s = {}; ENV_.forEach(function (k) { s[k] = 0; }); mv.forEach(function (x) { if (s[x.e] !== undefined) s[x.e] += x.m; }); return s; }
function envSync_(mv) { // partage dans les enveloppes ce qui a bougé dans Moi depuis la dernière fois (sous verrou)
  var lk = LockService.getScriptLock(), held = lk.hasLock(); if (!held && !lk.tryLock(5000)) return;
  try {
    mv = caisMv_();
    var tot = 0; mv.forEach(function (x) { if (x.k === "Moi" && !/^Enveloppe /.test(x.mo)) tot += x.m; });
    var pr = PropertiesService.getScriptProperties(), base = Number(pr.getProperty("ENV_BASE") || 0), d = tot - base; if (!d) return;
    var pc = envPct_(), now = stamp_(), rows = [], reste = Math.abs(d);
    ENV_.forEach(function (k, i) { var v = i < ENV_.length - 1 ? Math.round(Math.abs(d) * pc[k] / 100) : reste; reste -= i < ENV_.length - 1 ? v : 0; if (v) rows.push([now, k, d > 0 ? "Entrée" : "Sortie", v, d > 0 ? "Part de Moi" : "Retiré de Moi (retour / correction)", "App"]); });
    if (rows.length) { var sh = envSheet_(); sh.getRange(sh.getLastRow() + 1, 1, rows.length, 6).setValues(rows); }
    pr.setProperty("ENV_BASE", String(tot));
  } finally { if (!held) lk.releaseLock(); }
}
function envData_() { var mv = envMv_(); return { pct: envPct_(), soldes: envSoldes_(mv), mv: mv.slice(-20) }; }
function caisData_() {
  try { envSync_(); } catch (e) {}
  var reg = caisReg_(), mv = caisMv_(), so = caisSoldes_(mv), defi = null, env = null;
  try { env = envData_(); } catch (e) {}
  try { defi = defiData_(reg, mv, so); } catch (e) { defi = null; }
  var livDette = {}; try { livDette = JSON.parse(PropertiesService.getScriptProperties().getProperty("LIV_DETTE") || "{}"); } catch (e) {}
  var obj = null; try { obj = objList_(); } catch (e) {}
  return { obj: obj, livDette: livDette, reg: reg, cfg: caisCfg_(), mv: mv.slice(-300), soldes: so, avance: caisAvance_(mv), defi: defi, env: env, debut: PropertiesService.getScriptProperties().getProperty("CAIS_DEBUT") || "",
    faites: mv.reduce(function (o, x) { if (x.id) o[x.id] = (o[x.id] || 0) + x.m; return o; }, {}) };
}
function caisId_(row, tel) { return "L" + row + "-" + String(tel || "").replace(/\D/g, "").slice(-8); }
// Parts d'une vente : items = [{produit, q}] ; prix payé (hors livraison) peut baisser le reste si remise
function caisParts_(reg, items) {
  var lignes = [];
  items.forEach(function (it) {
    var p = reg.filter(function (x) { return x.n.toLowerCase() === String(it.produit || "").toLowerCase(); })[0], q = Math.round(Number(it.q) || 0);
    if (!p) throw new Error("Produit « " + it.produit + " » absent des Réglages");
    if (q < 1 || q > 50) throw new Error("Quantité invalide");
    var reste = p.prix - p.st - p.pub - p.ch - p.cr, moi = Math.round(reste * p.moi / 100);
    lignes.push({ p: p.n, Stock: p.st * q, Pub: p.pub * q, Charges: p.ch * q, Croissance: p.cr * q, Moi: moi * q, Dettes: (reste - moi) * q });
  });
  return lignes;
}
// 18/12 : le prix de vente comprend la livraison (ex. Kit Barbe 6 500 F). Livré par le livreur : il garde ses frais (1 000 F),
// on les retire de Moi et Dettes. Livré par le boss : les frais restent chez nous et vont dans Moi (propriété CAIS_LIVBOSS = "Moi"),
// ou restent partagés Moi / Dettes (CAIS_LIVBOSS = "partage"). Stock et Pub ne changent jamais.
function caisLivAdj_(lignes, reg, parLivreur) {
  if (!lignes.length) return lignes;
  var l = lignes[0], p = reg.filter(function (x) { return x.n === l.p; })[0]; if (!p || !p.liv) return lignes;
  var f = p.liv, fm = Math.round(f * p.moi / 100);
  if (parLivreur) { // le livreur garde ses frais : pris dans Moi et Dettes, puis (si ça ne suffit pas) dans Croissance et Charges
    var manque = 0, a = Math.min(fm, l.Moi), b = Math.min(f - fm, l.Dettes); l.Moi -= a; l.Dettes -= b; manque = f - a - b;
    if (manque > 0 && l.Moi > 0) { var c0 = Math.min(manque, l.Moi); l.Moi -= c0; manque -= c0; }
    if (manque > 0 && l.Dettes > 0) { var c1 = Math.min(manque, l.Dettes); l.Dettes -= c1; manque -= c1; }
    ["Croissance", "Charges"].forEach(function (k) { if (manque > 0 && l[k] > 0) { var c = Math.min(manque, l[k]); l[k] -= c; manque -= c; } });
    l.liv = f; }
  else if ((PropertiesService.getScriptProperties().getProperty("CAIS_LIVBOSS") || "Moi") === "Moi") { var dx = Math.min(f - fm, l.Dettes); l.Dettes -= dx; l.Moi += dx; }
  return lignes;
}
// 18/12 : nouveau produit dans le Stock → ses parts sont créées toutes seules dans Réglages (modifiables ensuite) :
// Stock = prix d'achat, Pub = 25 % du prix, Charges et Croissance = 8 % du prix chacune (arrondis à 100 F),
// le reste partagé Moi / Dettes 50/50, frais livreur 1 000 F.
function caisRegAuto_(nom, achat, vente) {
  if (!(vente > 0)) return false;
  var nrm = function (x) { return String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }, t = nrm(nom);
  if (caisReg_().some(function (p) { var w = nrm(p.n).split(/\s+/); return w.every(function (x) { return t.indexOf(x) >= 0; }) || nrm(nom).split(/\s+/).every(function (x) { return nrm(p.n).indexOf(x) >= 0; }); })) return false;
  var pub = Math.round(vente * 0.25 / 100) * 100, st = Math.min(achat || 0, vente - pub), h = Math.round(vente * 0.08 / 100) * 100;
  h = Math.max(0, Math.min(h, Math.floor((vente - pub - st) / 2 / 100) * 100));
  ss_().getSheetByName("Reglages").appendRow([nom, vente, st, pub, 50, 50, 0, 1000, h, h]);
  journal_("App", "Réglages des caisses : " + nom + " ajouté (stock " + st + " · pub " + pub + " · charges " + h + " · croissance " + h + ")", "", "", "");
  return true;
}
// La commande a-t-elle été livrée par un livreur ?
function caisParLivreur_(r) { // 18/12 : on suit le CHOIX « qui livre » (colonne Livreur), sinon « Encaissé par »
  var qui = String(r[14] || r[19] || "").trim(); if (!qui) return false;
  return team_().some(function (m) { return m.nom === qui && roleOf_(m.role) === "driver"; });
}
// ---------- Défi 30 jours + boîte à idées (18/12, lot 2) ----------
// Onglet « Defi30 » : Date | Pub a tourné (oui/non) | Kits livrés du jour ; onglet « Idees » : Date | Idée | Statut
function defiSheet_(nom, entete) {
  var ss = ss_(), sh = ss.getSheetByName(nom);
  if (!sh) { sh = ss.insertSheet(nom); sh.appendRow(entete); sh.setFrozenRows(1); sh.getRange("A:A").setNumberFormat("@"); }
  return sh;
}
function jourStr_(d) { return Utilities.formatDate(d, "GMT", "dd/MM/yyyy"); }
// Kits livrés par jour = parts Stock des ventes rangées ÷ part Stock du produit (retours déduits)
function kitsParJour_(mv, reg) {
  var out = {};
  mv.forEach(function (x) {
    if (x.k !== "Stock" || !x.id) return;
    var p = reg.filter(function (r) { return r.n === x.p; })[0]; if (!p || !p.st) return;
    var j = String(x.d).slice(0, 10); out[j] = (out[j] || 0) + x.m / p.st;
  });
  return out;
}
function defiData_(reg, mv, soldes) {
  var sh = defiSheet_("Defi30", ["Date", "Pub a tourné", "Kits livrés du jour"]), n = sh.getLastRow();
  var rows = n < 2 ? [] : sh.getRange(2, 1, n - 1, 4).getDisplayValues(), pub = {}, note = 0, noteAuj = false;
  var deb = PropertiesService.getScriptProperties().getProperty("CAIS_DEBUT") || "", now = new Date(), today = jourStr_(now);
  rows.forEach(function (r) {
    var dj = String(r[0]).replace(/^'/, ""), ymd = dj.slice(6, 10) + "-" + dj.slice(3, 5) + "-" + dj.slice(0, 2);
    if (String(r[1]).trim()) pub[dj] = /^oui/i.test(r[1]) ? 1 : 0;
    if (/^oui/i.test(r[3]) && (!deb || ymd >= deb)) { note++; if (dj === today) noteAuj = true; }
  });
  // 23/12 : la série vient des dépenses pub notées dans la caisse Pub (« · N jours »), plus de question le soir
  var pj = pubJours_(mv, deb); Object.keys(pj.jours).forEach(function (j) { pub[j] = 1; });
  var serie = 0, d = new Date(now.getTime());
  if (pub[today] !== 1) d.setUTCDate(d.getUTCDate() - 1); // aujourd'hui pas encore couvert : la série d'hier compte
  for (var i = 0; i < 400; i++) {
    var j = jourStr_(d); if (deb && Utilities.formatDate(d, "GMT", "yyyy-MM-dd") < deb) break;
    if (pub[j] !== 1) break; serie++; d.setUTCDate(d.getUTCDate() - 1);
  }
  var kj = kitsParJour_(mv, reg), tot = 0, dd = new Date(now.getTime());
  for (var k = 0; k < 7; k++) { tot += kj[jourStr_(dd)] || 0; dd.setUTCDate(dd.getUTCDate() - 1); }
  var fonds = (soldes.Stock || 0) + (soldes.Pub || 0), moy = Math.round(tot / 7 * 10) / 10;
  var ish = defiSheet_("Idees", ["Date", "Idée", "Statut"]), inb = ish.getLastRow();
  var idees = inb < 2 ? [] : ish.getRange(2, 1, inb - 1, 3).getDisplayValues().map(function (r, x) { return { i: x + 2, d: String(r[0]).replace(/^'/, ""), t: r[1], s: r[2] }; });
  return { serie: serie, pubAuj: pub[today] === undefined ? null : pub[today], fonds: fonds, moy: moy, kitsAuj: Math.round((kj[today] || 0) * 10) / 10,
    vert: serie >= 30 && fonds >= 50000 && moy >= 5, idees: idees, note: note, noteAuj: noteAuj, sansJours: pj.sans, couvertJusqua: pj.fin };
}
// Dépenses pub (sorties de la caisse Pub notées par le boss) : « · N jour(s) » dans le motif = la pub tourne N jours à partir de la date.
// Un jour futur ne compte qu'une fois arrivé (la série s'arrête à aujourd'hui). Sans « jours » : listées pour que l'app le demande une fois.
function pubJours_(mv, deb) {
  var jours = {}, sans = [], fin = "", today = Utilities.formatDate(new Date(), "GMT", "yyyy-MM-dd");
  mv.forEach(function (x, i) {
    if (x.k !== "Pub" || x.m >= 0 || x.id || x.par === "App" || x.par === "Claude" || /^(Déplacé|Écart|Nouvelle base|Correction|Refait|Retour)/.test(x.mo)) return;
    var dj = String(x.d).slice(0, 10), ymd = dj.slice(6, 10) + "-" + dj.slice(3, 5) + "-" + dj.slice(0, 2); if (deb && ymd < deb) return;
    var m = /·\s*(\d+)\s*jours?/i.exec(x.mo); if (!m) { sans.push({ r: i + 2, d: dj, m: -x.m, mo: x.mo }); return; }
    var d0 = new Date(ymd + "T12:00:00Z");
    for (var k = 0; k < Math.min(60, Number(m[1])); k++) { var dd = new Date(d0.getTime() + k * 86400000), y = Utilities.formatDate(dd, "GMT", "yyyy-MM-dd"); if (y > fin) fin = y; if (y <= today) jours[jourStr_(dd)] = 1; }
  });
  return { jours: jours, sans: sans.slice(-5), fin: fin };
}
// ---------- Objectifs par étapes (29/12) ----------
// Onglet « Objectifs » : ID | Ordre | Nom | Statut | Etapes (JSON) | Fini le. Un seul objectif actif : le premier pas fini.
var OBJ_HEAD_ = ["ID", "Ordre", "Nom", "Statut", "Etapes", "Fini le"];
function objSheet_() {
  var sh = ss_().getSheetByName("Objectifs"); if (sh) return sh;
  sh = defiSheet_("Objectifs", OBJ_HEAD_);
  var kit = function (e, n, prod, q, pu, k) { return { e: e, n: n, type: "kits", prod: prod, q: q, pu: pu, m: 0, k: k, fait: [] }; };
  var som = function (e, n, m, k) { return { e: e, n: n, type: "somme", prod: "", q: 1, pu: 0, m: m, k: k, fait: [] }; };
  [["Positionner le Kit Barbe", [kit("a", "10 Kit Barbe en stock", "Kit Barbe", 10, 1900, "Stock"), som("b", "Pub 20 $", 11500, "Pub")]],
   ["Lancer le Kit Minceur", [kit("a", "10 Kit Minceur en stock", "Kit Minceur", 10, 2500, "Croissance"), som("b", "Pub", 20000, "Pub")]],
   ["Embaucher une commerciale", [som("a", "Wifi", 0, "Croissance"), som("b", "Changer la serrure", 0, "Croissance"), som("c", "Arranger le téléphone", 0, "Croissance")]]
  ].forEach(function (o, i) { sh.appendRow(["O" + (i + 1), i + 1, o[0], "", JSON.stringify(o[1]), ""]); });
  return sh;
}
function objList_() {
  var sh = objSheet_(), n = sh.getLastRow(); if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, 6).getValues().map(function (r, i) {
    var et = []; try { et = JSON.parse(r[4] || "[]"); } catch (e) {}
    return { row: i + 2, id: String(r[0]), ordre: Number(r[1]) || 0, nom: String(r[2]), fini: String(r[3]) === "fini", etapes: et };
  }).filter(function (o) { return o.id; }).sort(function (a, b) { return a.ordre - b.ordre; });
}
function objAction_(action, p, me) {
  var sh = objSheet_(), L = objList_(), o = L.filter(function (x) { return x.id === String(p.id || ""); })[0];
  var N0 = function (v) { return Math.max(0, Math.min(50000000, Math.round(Number(v) || 0))); };
  var ecrire = function (x) { sh.getRange(x.row, 5).setValue(JSON.stringify(x.etapes)); };
  if (action === "objSave") {
    var nom = String(p.nom || "").trim().slice(0, 80); if (!nom) throw new Error("Écris le nom de l'objectif");
    var anc = {}; (o ? o.etapes : []).forEach(function (x) { anc[x.e] = x; });
    var et = (p.etapes || []).slice(0, 15).map(function (x, i) {
      var kits = x.type === "kits", prod = String(x.prod || "").trim().slice(0, 60), a = anc[x.e];
      var nomE = String(x.n || "").trim().slice(0, 80) || (kits && prod ? N0(x.q) + " " + prod + " en stock" : "");
      if (!nomE) return null;
      if (kits && !prod) throw new Error("Écris le nom du produit : " + nomE);
      return { e: a ? a.e : "e" + Date.now().toString(36) + i, n: nomE, type: kits ? "kits" : "somme", prod: kits ? prod : "", q: kits ? Math.max(1, N0(x.q)) : 1, pu: kits ? N0(x.pu) : 0, m: kits ? 0 : N0(x.m),
        k: CAISSES_.indexOf(x.k) >= 0 ? x.k : "Croissance", fait: a ? a.fait : [] };
    }).filter(Boolean);
    if (!et.length) throw new Error("Ajoute au moins une étape");
    if (o) { sh.getRange(o.row, 3).setValue(nom); sh.getRange(o.row, 5).setValue(JSON.stringify(et)); }
    else sh.appendRow(["O" + Date.now().toString(36), L.reduce(function (m, x) { return Math.max(m, x.ordre); }, 0) + 1, nom, "", JSON.stringify(et), ""]);
    return;
  }
  if (!o) throw new Error("Objectif introuvable");
  if (action === "objDel") { sh.deleteRow(o.row); return; }
  if (action === "objMove") {
    var ouv = L.filter(function (x) { return !x.fini; }), i = ouv.map(function (x) { return x.id; }).indexOf(o.id), v = ouv[i + (Number(p.sens) < 0 ? -1 : 1)];
    if (v) { sh.getRange(o.row, 2).setValue(v.ordre); sh.getRange(v.row, 2).setValue(o.ordre); }
    return;
  }
  if (action === "objDone") { sh.getRange(o.row, 4).setValue("fini"); sh.getRange(o.row, 6).setValue("'" + jourStr_(new Date())); journal_(me.nom, "Objectif atteint : " + o.nom, "", "", ""); return; }
  var e = o.etapes.filter(function (x) { return x.e === p.e; })[0]; if (!e) throw new Error("Étape introuvable");
  var kits = e.type === "kits";
  var item = function () { return stockRows_().filter(function (x) { return x.produit.toLowerCase() === e.prod.toLowerCase(); })[0]; };
  if (action === "objBuy") {
    var q = kits ? Math.round(Number(p.qte) || 0) : 1, mt = Math.round(Number(p.montant) || 0), k = p.k === "hors" || CAISSES_.indexOf(p.k) >= 0 ? p.k : e.k;
    if (!(q > 0) || q > 10000) throw new Error("Quantité invalide");
    if (!(mt > 0) || mt > 50000000) throw new Error("Écris le montant payé");
    if (kits && e.fait.reduce(function (a, f) { return a + f.q; }, 0) >= e.q) throw new Error("Cette étape est déjà finie");
    if (!kits && e.fait.length) throw new Error("Cette étape est déjà finie");
    var motif = "Objectif · " + (kits ? q + " " + e.prod : e.n);
    if (k !== "hors") { var sol = caisSoldes_(caisMv_())[k]; if (mt > sol) throw new Error("La caisse " + k + " n'a que " + sol + " F"); }
    if (kits) {
      var it = item();
      if (!it) { var pa = Math.round(mt / q); ss_().getSheetByName("Stock").appendRow([e.prod, 0, 1, pa, "", stamp_(), ""]); try { caisRegAuto_(e.prod, pa, 0); } catch (x) {} it = item(); }
      moveStock_(it, q, "Achat", me.nom, motif + " (" + mt + " F)");
    }
    if (k !== "hors") caisMvSheet_().appendRow([stamp_(), "", kits ? e.prod : "", k, "Sortie", mt, motif, me.nom]);
    e.fait.push({ d: jourStr_(new Date()), q: q, m: mt, k: k }); ecrire(o); return;
  }
  if (action === "objUndo") {
    var f = e.fait[e.fait.length - 1]; if (!f) throw new Error("Rien à annuler");
    if (kits) { var it2 = item(); if (!it2 || it2.stock < f.q) throw new Error("Le stock est déjà plus bas : corrige dans l'écran Stock"); moveStock_(it2, -f.q, "Achat annulé", me.nom, "Objectif " + o.nom); }
    if (f.k !== "hors") caisMvSheet_().appendRow([stamp_(), "", kits ? e.prod : "", f.k, "Entrée", f.m, "Correction · achat annulé (" + e.n + ")", me.nom]);
    e.fait.pop(); ecrire(o); return;
  }
  throw new Error("Action inconnue");
}
// ---------- Bilan automatique de 21 h (18/12, lot 3) ----------
// Une fois par jour, entre 21 h et 22 h (déclencheur agentTunnel, toutes les 5 min) : notification + message dans le fil Cédric de l'app.
// Rien à remplir. Pas de WhatsApp (numéros restreints depuis le 16/12).
function bilan21Texte_() {
  var today = jourStr_(new Date()), cs = ss_().getSheetByName("Commandes"), n = cs.getLastRow();
  var v = n < 2 ? [] : cs.getRange(2, 1, n - 1, 18).getDisplayValues();
  var recues = 0, livrees = 0, annulees = 0, ouvertes = 0, enLiv = 0;
  v.forEach(function (r) {
    var st = String(r[8]), duJour = String(r[0]).slice(0, 10) === today, modifJour = String(r[17]).indexOf(today) >= 0;
    if (duJour && !/^prospect/i.test(st)) recues++;
    if (/^livr/i.test(st) && String(r[16]).slice(0, 10) === today) livrees++;
    if (/^annul/i.test(st) && (duJour || modifJour)) annulees++;
    if (/^en livraison/i.test(st)) enLiv++;
    else if (duJour && /^(nouvelle|confirm)/i.test(st)) ouvertes++;
  });
  var pub = 0; try { pubRows_().forEach(function (r) { if (String(r[0]).replace(/^'/, "") === today) pub += Number(String(r[2]).replace(/\D/g, "")) || 0; }); } catch (e) {}
  var cd = caisData_(), s = cd.soldes, d = cd.defi, f = function (x) { return fmtF_(x || 0); };
  var t = "📊 *Bilan du " + today + "*\n\n🛒 Commandes reçues : " + recues + " · livrées : " + livrees + " · annulées : " + annulees +
    "\n📣 Pub dépensée : " + (pub ? f(pub) : "pas notée") + (pub && livrees ? " · " + f(Math.round(pub / livrees)) + " par vente livrée" : pub ? " · aucune vente livrée" : "") +
    "\n\n💰 Caisses : 📦 Stock " + f(s.Stock) + " · 📣 Pub " + f(s.Pub) + " · 🏠 Charges " + f(s.Charges) + " · 🌱 Croissance " + f(s.Croissance) + " · 🙋 Moi " + f(s.Moi) + " · 🧾 Dettes " + f(s.Dettes);
  try {
    var dp = depPersoJour_(today);
    t += "\n\n🧾 Dépenses perso : " + (dp.tot ? f(dp.tot) + " (" + dp.n + ")" : "aucune notée") + (dp.hors.length ? "\n🔴 Sorties d'une autre caisse que Moi : " + dp.hors.join(", ") : "");
  } catch (e) {}
  if (enLiv + ouvertes) t += "\n\n⚠️ Pas encore marquées « livrée » ou « annulée » : " + (enLiv ? enLiv + " en livraison" : "") + (enLiv && ouvertes ? " · " : "") + (ouvertes ? ouvertes + " reçue" + (ouvertes > 1 ? "s" : "") + " aujourd'hui pas traitée" + (ouvertes > 1 ? "s" : "") : "") + ".";
  return { t: t, court: recues + " reçues · " + livrees + " livrées · Pub " + (pub ? f(pub) : "pas notée") + " · Stock + Pub " + f(s.Stock + s.Pub) + (enLiv + ouvertes ? " · ⚠️ " + (enLiv + ouvertes) + " à mettre à jour" : "") };
}
function bilan21_() {
  if (AGENT_DRY_) return;
  var h = Number(Utilities.formatDate(new Date(), "GMT", "H")); if (h !== 21) return;
  var pr = PropertiesService.getScriptProperties(), today = jourStr_(new Date()); if (pr.getProperty("BILAN21") === today) return;
  pr.setProperty("BILAN21", today);
  var b = bilan21Texte_();
  filCedric_("Cédric", b.t);
  pushBoss_("📊 Bilan du jour", b.court, "bilan21", "/?cedric=1");
}
// ---------- Ajout C « tout noter » (18/12) ----------
// Onglet « Depenses_Perso » : Date | Heure | Montant | Motif | Caisse utilisée
function depPersoSheet_() { return defiSheet_("Depenses_Perso", ["Date", "Heure", "Montant", "Motif", "Caisse utilisée"]); }
function depPersoJour_(jour) {
  var sh = depPersoSheet_(), n = sh.getLastRow(), tot = 0, nb = 0, hors = [];
  (n < 2 ? [] : sh.getRange(2, 1, n - 1, 5).getDisplayValues()).forEach(function (r) {
    if (String(r[0]).replace(/^'/, "") !== jour) return; var m = Number(String(r[2]).replace(/\D/g, "")) || 0; tot += m; nb++;
    if (r[4] && r[4] !== "Moi") hors.push(fmtF_(m) + " " + r[3] + " (caisse " + r[4] + ")");
  });
  return { tot: tot, n: nb, hors: hors };
}
// « dd/MM/yyyy HH:mm:ss » → Date (GMT = heure de Ouaga)
function stampDate_(s) { var m = /(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(String(s || "")); return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0))) : null; }
// Produits d'une commande d'après les noms des Réglages (même règle que l'app : l'offre Green Mask = 2 sticks)
function caisGuess_(reg, produit, qte) {
  var nrm = function (x) { return String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }, t = nrm(produit);
  return reg.filter(function (p) { return p.n && nrm(p.n).split(/\s+/).every(function (w) { return t.indexOf(w) >= 0; }); }).map(function (p) {
    var q = Math.max(1, Math.round(Number(qte) || 1)); if (/green/i.test(p.n) && !/x\s*2/i.test(produit)) q = Math.max(1, Math.round(q / 2));
    return { produit: p.n, q: q };
  });
}
// Range tout seul l'argent des ventes livrées (depuis CAIS_DEBUT) et retire les parts d'une commande qui n'est plus livrée.
// À appeler sous verrou. Renvoie les ventes rangées.
function caisAuto_() {
  var reg = caisReg_(); if (!reg.length) return [];
  var net = {}, netKP = {}, kind = {}; caisMv_().forEach(function (x) { if (!x.id) return; net[x.id] = (net[x.id] || 0) + x.m; var kk = x.id + "|" + x.k + "|" + x.p; netKP[kk] = (netKP[kk] || 0) + x.m;
    if (/· livreur$/.test(x.mo)) kind[x.id] = "L"; else if (/· (livrée par toi|expédition payée)$/.test(x.mo)) kind[x.id] = "B"; else if (/^Livrée par toi : frais/.test(x.mo)) kind[x.id] = "B"; });
  var deb = PropertiesService.getScriptProperties().getProperty("CAIS_DEBUT") || "", cs = ss_().getSheetByName("Commandes"), n = cs.getLastRow();
  if (n < 2) return [];
  var now = stamp_(), out = [], faits = [];
  cs.getRange(2, 1, n - 1, Math.min(28, cs.getMaxColumns())).getDisplayValues().forEach(function (r, i) {
    var row = i + 2, id = caisId_(row, r[6]);
    // 18/12 (demande de Wilfried) : on répartit dès que la commande est PAYÉE, ou livrée. Annulée / échec / prospect = on retire.
    var expe = String(r[18]).trim() && !/^(annul|[ée]chec|prosp)/i.test(r[8]);
    if (/^livr/i.test(r[8]) || expe) {
      if (id in net) {
        if (!(net[id] > 0)) return;
        // 19/12 : prix payé, livreur ou frais changés après la répartition → on retire et on refait (seulement les 3 derniers jours,
        // pour ne jamais réécrire l'histoire quand on change les Réglages)
        var d0 = stampDate_(r[16]) || stampDate_(r[18]) || stampDate_(String(r[17]).split("·").pop());
        if (!d0 || new Date() - d0 > 3 * 86400000) return;
        var neuf = caisVenteRows_(reg, r, id, now); if (!neuf.length) return;
        // 29/12 : changer les parts dans les Réglages ne réécrit plus les ventes déjà rangées.
        // On refait seulement si le total rangé ou le produit a changé (prix payé, frais, livreur, produit corrigé).
        var tot = 0, pn = {}, pa = {}; neuf.forEach(function (x) { tot += x[5]; if (x[5]) pn[x[2]] = 1; });
        Object.keys(netKP).forEach(function (kk) { var a = kk.split("|"); if (a[0] === id && netKP[kk]) pa[a[2]] = 1; });
        var diff = tot !== net[id] || Object.keys(pn).sort().join("|") !== Object.keys(pa).sort().join("|");
        if (!diff) return;
        Object.keys(netKP).forEach(function (kk) { var a = kk.split("|"); if (a[0] === id && netKP[kk] > 0) out.push([now, id, a[2], a[1], "Sortie", netKP[kk], "Refait : prix, livreur ou frais changés (auto)", "App"]); });
      }
      var dl = stampDate_(r[16]) || (expe ? stampDate_(r[18]) : null) || stampDate_(String(r[17]).split("·").pop()); if (!dl) return;
      if (deb && Utilities.formatDate(dl, "GMT", "yyyy-MM-dd") < deb) return;
      var items = caisGuess_(reg, r[1], r[2]); if (!items.length) return;
      caisVenteRows_(reg, r, id, now).forEach(function (x) { out.push(x); });
      faits.push({ row: row, produit: r[1] });
    } else if ((net[id] || 0) > 0) {
      Object.keys(netKP).forEach(function (kk) { var a = kk.split("|"); if (a[0] + "|" + a[1] === id + "|" + a[1] && a[0] === id && netKP[kk] > 0) out.push([now, id, a[2], a[1], "Sortie", netKP[kk], "Retour / annulée (auto)", "App"]); });
    }
  });
  if (out.length) { var msh = caisMvSheet_(); msh.getRange(msh.getLastRow() + 1, 1, out.length, 8).setValues(out); }
  try { caisRembStock_(); } catch (e) {}
  return faits;
}
// 21/12 : avance faite au Stock par une autre caisse (achat plus cher que la caisse Stock).
// Dette = sorties « (manque de la caisse Stock) » − entrées « Remboursement avance Stock ». Remboursée dès que Stock a de l'argent.
function caisAvance_(mv) {
  var d = {}; mv.forEach(function (x) {
    if (x.m < 0 && /\(manque de la caisse Stock\)/.test(x.mo)) d[x.k] = (d[x.k] || 0) - x.m;
    else if (x.m > 0 && /^Remboursement avance Stock/.test(x.mo)) d[x.k] = (d[x.k] || 0) - x.m;
  }); Object.keys(d).forEach(function (k) { if (d[k] <= 0) delete d[k]; }); return d;
}
function caisRembStock_() {
  var mv = caisMv_(), d = caisAvance_(mv), st = caisSoldes_(mv).Stock, now = stamp_(), rows = [];
  ["Moi", "Dettes", "Pub", "Charges", "Croissance"].forEach(function (k) { if (!d[k] || st <= 0) return; var v = Math.min(d[k], st); st -= v;
    rows.push([now, "", "", "Stock", "Sortie", v, "Rembourse l'avance de " + k, "App"], [now, "", "", k, "Entrée", v, "Remboursement avance Stock", "App"]); });
  if (rows.length) { var sh = caisMvSheet_(); sh.getRange(sh.getLastRow() + 1, 1, rows.length, 8).setValues(rows); }
}
// 19/12 : frais réglables dans Réglages (app) : expédition = compagnie + déplacement du livreur jusqu'à la gare ;
// quartiers où le livreur prend 1 500 F (au lieu des frais du produit).
function caisCfg_() {
  var pr = PropertiesService.getScriptProperties(), ql = [];
  try { ql = JSON.parse(pr.getProperty("CAIS_QL") || "[\"Pisy\"]"); } catch (e) {} // Pisy : dit par Wilfried le 19/12
  var ex = Number(pr.getProperty("CAIS_EXP")); return { exp: pr.getProperty("CAIS_EXP") === null ? 2000 : (ex >= 0 ? ex : 2000), ql: ql, qlF: Number(pr.getProperty("CAIS_QLF") || 1500) };
}
function caisFrais_(r, mode, p, cfg) {
  if (mode !== "B" && String(r[26] || "").trim() !== "" && !isNaN(Number(String(r[26]).replace(/\s/g, "")))) return Math.max(0, Number(String(r[26]).replace(/\s/g, ""))); // frais tapés par le livreur
  if (mode === "E") return cfg.exp;
  if (mode !== "L") return 0;
  if (String(r[27] || "").trim() !== "" && !isNaN(Number(String(r[27]).replace(/\s/g, "")))) return Math.max(0, Number(String(r[27]).replace(/\s/g, ""))); // 23/12 : course convenue à « Qui livre ? »
  var nrm = function (x) { return String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(); }, lieu = nrm(r[5]);
  return cfg.ql.some(function (q) { q = nrm(q); return q && lieu.indexOf(q) >= 0; }) ? cfg.qlF : p.liv;
}
function caisVenteRows_(reg, r, id, now) {
  var items = caisGuess_(reg, r[1], r[2]), lv = caisParLivreur_(r), out = []; if (!items.length) return out;
  var expe = !lv && (/exp[ée]d/i.test(String(r[14])) || /autre ville/i.test(String(r[4])));
  var paid = Number(String(r[3]).replace(/\D/g, "")) || 0, lignes = caisParts_(reg, items);
  if (lignes.length === 1 && paid > 0) caisPaye_(lignes[0], reg, lv ? "L" : expe ? "E" : "B", paid, r); else caisLivAdj_(lignes, reg, lv);
  lignes.forEach(function (l) { CAISSES_.forEach(function (k) { if (l[k]) out.push([now, id, l.p, k, "Entrée", l[k], (/^livr/i.test(r[8]) ? "Vente livrée (auto)" : "Vente payée (auto)") + (lv ? " · livreur" : expe ? " · expédition payée" : " · livrée par toi"), "App"]); }); });
  return out;
}
// 19/12 : on part du PRIX VRAIMENT PAYÉ (colonne D). Le prix des Réglages = prix payé à Ouaga, livraison comprise
// (Kit Barbe 6 500, Green Mask 4 500 = 3 500 + 1 000). Livreur (L) ou expédition (E) : 1 000 F partent (livreur / compagnie).
// Livré par le boss (B) : rien ne part. Ce qui dépasse la part normale va dans Moi ; une remise est prise sur Dettes puis Moi.
function caisPaye_(l, reg, mode, paid, r) {
  var p = reg.filter(function (x) { return x.n === l.p; })[0]; if (!p) return l;
  var q = p.st ? Math.round(l.Stock / p.st) : 1; q = Math.max(1, q || 1);
  var f = p.liv, base = p.prix * q, fixe = l.Stock + l.Pub + l.Charges + l.Croissance;
  var std = Math.max(0, base - f - fixe), mo = Math.round(std * p.moi / 100);
  l.Moi = mo; l.Dettes = std - mo;
  var fr = caisFrais_(r || [], mode, p, caisCfg_()), net = paid - fr, extra = net - (fixe + std); // 22/12 : jamais plus que ce que le client a payé (avant : base - f, faux si fixe > base - f)
  if (extra > 0) {
    if ((PropertiesService.getScriptProperties().getProperty("CAIS_LIVBOSS") || "Moi") === "Moi") l.Moi += extra;
    else { var em = Math.round(extra * p.moi / 100); l.Moi += em; l.Dettes += extra - em; }
  } else if (extra < 0) {
    var manque = -extra;
    ["Dettes", "Moi", "Croissance", "Charges", "Pub", "Stock"].forEach(function (k) { if (manque > 0 && l[k] > 0) { var c = Math.min(manque, l[k]); l[k] -= c; manque -= c; } });
  }
  l.liv = fr;
  return l;
}
// 18/12 soir : passage à 6 caisses. À lancer UNE fois dans l'éditeur : chaque vente déjà rangée est retirée puis refaite avec les nouvelles parts.
function passer6Caisses() {
  var lk = LockService.getScriptLock(); lk.waitLock(10000);
  try {
    var reg = caisReg_(), netKP = {}, net = {}; caisMv_().forEach(function (x) { if (!x.id) return; net[x.id] = (net[x.id] || 0) + x.m; var kk = x.id + "|" + x.k + "|" + x.p; netKP[kk] = (netKP[kk] || 0) + x.m; });
    var cs = ss_().getSheetByName("Commandes"), n = cs.getLastRow(), now = stamp_(), out = [];
    cs.getRange(2, 1, n - 1, 20).getDisplayValues().forEach(function (r, i) {
      var id = caisId_(i + 2, r[6]); if (!(net[id] > 0)) return;
      var neuf = caisVenteRows_(reg, r, id, now); if (!neuf.length) return;
      Object.keys(netKP).forEach(function (kk) { var a = kk.split("|"); if (a[0] === id && netKP[kk] > 0) out.push([now, id, a[2], a[1], "Sortie", netKP[kk], "Passage à 6 caisses", "App"]); });
      neuf.forEach(function (x) { x[6] = x[6].replace(/^Vente (livrée|payée) \(auto\)/, "Vente $1 (6 caisses)"); out.push(x); });
    });
    if (out.length) { var msh = caisMvSheet_(); msh.getRange(msh.getLastRow() + 1, 1, out.length, 8).setValues(out); }
    Logger.log(JSON.stringify(out)); Logger.log(JSON.stringify(caisSoldes_(caisMv_())));
  } finally { lk.releaseLock(); }
}
// Rappels liés aux actions + 2 questions (12 h, 20 h 30). Déclencheur agentTunnel (toutes les 5 min).
function toutNoterTick_() {
  if (AGENT_DRY_) return;
  var lk = LockService.getScriptLock(); if (lk.tryLock(5000)) { try { caisAuto_(); } catch (e) {} finally { lk.releaseLock(); } }
  var now = new Date(), h = Number(Utilities.formatDate(now, "GMT", "H")), mi = Number(Utilities.formatDate(now, "GMT", "m")), pr = PropertiesService.getScriptProperties(), today = jourStr_(now);
  if (h === 12 && pr.getProperty("TN12") !== today) { pr.setProperty("TN12", today); pushBoss_("🧾 Dépenses perso", "As-tu des dépenses perso depuis ce matin ? Touche pour les noter.", "tn12", "/?noter=perso"); }
  if (h === 20 && mi >= 30 && pr.getProperty("TN2030") !== today) {
    pr.setProperty("TN2030", today); var dd = null; try { dd = defiData_(caisReg_(), caisMv_(), caisSoldes_(caisMv_())); } catch (e) {}
    if (!dd || !dd.noteAuj) pushBoss_("📝 Dernière chance", "Dépenses perso, achats stock ou livraisons pas encore notés ? Réponds « Tout est noté » dans l'app.", "tn2030", "/?noter=fin");
  }
  if (h < 7 || h >= 22) return;
  var cs = ss_().getSheetByName("Commandes"), n = cs.getLastRow(); if (n < 2) return;
  var vu = {}; try { vu = JSON.parse(pr.getProperty("CONF6") || "{}"); } catch (e) {}
  var lst = [];
  cs.getRange(2, 1, n - 1, 18).getDisplayValues().forEach(function (r, i) {
    if (!/^(confirm|en livr)/i.test(r[8])) return; var dm = stampDate_(String(r[17]).split("·").pop()); if (!dm || now - dm < 6 * 3600000) return;
    var id = caisId_(i + 2, r[6]); if (vu[id]) return; vu[id] = today; lst.push((r[5] || r[4] || "client") + " (" + r[1] + ")");
  });
  if (lst.length) {
    pushBoss_("⏳ Livrée ou annulée ?", (lst.length === 1 ? "Commande " + lst[0] : lst.length + " commandes : " + lst.slice(0, 3).join(", ") + (lst.length > 3 ? "…" : "")) + " : livrée ou annulée ? Confirmée depuis plus de 6 h.", "conf6", "/?tab=orders");
    var ks = Object.keys(vu); if (ks.length > 300) ks.slice(0, ks.length - 300).forEach(function (k) { delete vu[k]; });
    pr.setProperty("CONF6", JSON.stringify(vu));
  }
}
function photoProduit_(nom, dataUrl) {
  try {
    var m = /^data:(image\/\w+);base64,(.+)$/.exec(dataUrl); if (!m) return "";
    var it = DriveApp.getFoldersByName("WillShop photos produits"), dir = it.hasNext() ? it.next() : DriveApp.createFolder("WillShop photos produits");
    var f = dir.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], nom.replace(/[^\w -]/g, "") + "-" + Date.now() + ".jpg"));
    try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
    return f.getId();
  } catch (e) { return ""; }
}
function testCaisAuto() { var r = caisAuto_(); Logger.log("Rangées : " + JSON.stringify(r)); return r; }
function testBilan21() { var t = bilan21Texte_().t; Logger.log(t); return t; } // essai depuis l'éditeur : n'envoie rien
function pubSheet_() {
  var ss = ss_(), sh = ss.getSheetByName("Pub");
  if (!sh) { sh = ss.insertSheet("Pub"); sh.appendRow(["Date", "Campagne", "Dépense (F)", "Saisi par", "Le", "Note"]); sh.setFrozenRows(1); sh.getRange("A:A").setNumberFormat("@"); }
  return sh;
}
function pubRows_() {
  var sh = pubSheet_(), n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, 6).getDisplayValues();
}

function api(action, cred, p) {
  if (action === "names") return names();
  if (action === "lien") return lienOuvrir_(p && p.i); // page /r/ : lien court → WhatsApp (public, ID aléatoire)
  if (action === "agentOk") return { ok: !!p && String(p.k || "") === waKey_() }; // pour api/agent.js
  if (action === "agentLivOk") return { ok: !!p && String(p.k || "") === waKey_() && (!!livreurDe_(last8_(p.to)) || !!CacheService.getScriptCache().get("tunok_" + last8_(p.to))) }; // api/agent.js : n'écrit qu'aux livreurs de l'Équipe, ou au client du tunnel juste marqué (1er message)
  var me = auth_(cred), role = roleOf_(me.role);
  if (action === "login") return { nom: me.nom, role: role };
  // Alertes sonores de l'app (16/12) : le téléphone de la Direction s'abonne, le Sheet lui envoie les alertes.
  if (action === "cedricFil" || action === "cedric") { // 16/12 : parler à Cédric depuis l'app (Direction)
    if (role !== "ceo") throw new Error("Réservé à la Direction");
    if (action === "cedric") {
      var ct = String(p && p.text || "").trim().slice(0, 1500), cid = String(p && p.id || "").replace(/[^a-z0-9]/gi, "").slice(0, 30);
      if (!ct) throw new Error("Message vide");
      var cc = CacheService.getScriptCache(); if (cid && cc.get("app_" + cid)) return { fil: filGet_(40) }; if (cid) cc.put("app_" + cid, "1", 21600);
      filCedric_("Moi", ct); AGENT_SRC_ = "cedric";
      var cd = { key: { fromMe: false, id: "app" + (cid || Date.now()) }, message: { conversation: ct }, _boss: true }, cboss = PropertiesService.getScriptProperties().getProperty("WA_OWNER") || "";
      PUSH_QUIET_ = Date.now() + 600000; // il est dans l'app : pas de notification pour la réponse
      agentUnParUn_(function () { agentMsg_(cd, "moi", cboss); try { agentCartes_(); } catch (e) {} });
    }
    return { fil: filGet_(40) };
  }
  if (action === "pushDone") { if (role !== "ceo") throw new Error("Réservé à la Direction"); pushDoneSet_(String(p && p.k || "")); return { ok: true }; }
  if (action === "pushVu") { if (role === "driver") { var vu = {}; try { vu = JSON.parse(PropertiesService.getScriptProperties().getProperty("LIV_VU") || "{}"); } catch (e) {} vu[me.nom] = Date.now(); PropertiesService.getScriptProperties().setProperty("LIV_VU", JSON.stringify(vu)); } return { ok: true }; }
  if (action === "pushSub" || action === "pushOff" || action === "pushTest") {
    if (action === "pushTest" && role === "sales") return { ok: pushCom_("🔔 Test WillShop", "Ça marche ! Ton téléphone sonnera comme ça pour chaque nouvelle commande.", "test", "/") };
    if (action === "pushTest" && role === "driver") return { ok: pushTo_(me.nom, "🔔 Test WillShop", "Ça marche ! Ton téléphone sonnera comme ça pour chaque commande à livrer.", "test") };
    if (action === "pushTest") return { ok: pushBoss_("🔔 Test WillShop", "Ça marche ! Ton téléphone sonnera comme ça pour chaque nouvelle commande.", "test") };
    var ps = pushSubs_(), ep = String(p && (p.endpoint || p.sub && p.sub.endpoint) || "");
    ps = ps.filter(function (x) { return x.endpoint !== ep; });
    if (action === "pushSub") { var sb = p.sub || {}; if (!/^https:\/\//.test(ep) || !sb.keys || !sb.keys.p256dh || !sb.keys.auth) throw new Error("Abonnement invalide");
      ps.push({ endpoint: ep, keys: { p256dh: String(sb.keys.p256dh), auth: String(sb.keys.auth) }, nom: me.nom, r: role === "ceo" ? "" : role, at: Date.now() }); ps = ps.slice(-10); }
    PropertiesService.getScriptProperties().setProperty("PUSH_SUBS", JSON.stringify(ps));
    return { ok: true, n: ps.length };
  }

  if (action === "data") {
    var ss = ss_(), sh = ss.getSheetByName("Commandes"), n = sh.getLastRow();
    if (sh.getMaxColumns() < 26) sh.insertColumnsAfter(sh.getMaxColumns(), 26 - sh.getMaxColumns());
    var h = sh.getRange(1, 1, 1, 26).getValues()[0];
    var headers = ["Date", "Produit", "Qté", "Prix", "Zone", "Lieu", "Tél", "Jour", "Statut", "Note", "Relances", "Dernière relance", "Session", "Étape", "Livreur", "Paiement", "Livrée le", "Modifié par", "Payé le", "Encaissé par", "Remis à la caisse le", "Source", "Type", "Date relance", "Créé par", "Nom client"];
    for (var colIdx = 21; colIdx < 26; colIdx++) {
      if (!h[colIdx]) sh.getRange(1, colIdx + 1).setValue(headers[colIdx]);
    }
    var rows = n < 2 ? [] : sh.getRange(2, 1, n - 1, Math.min(29, sh.getMaxColumns())).getDisplayValues();
    var out = rows.map(function (r, i) { return { row: i + 2, v: r }; });
    if (role === "driver") out = out.filter(function (x) { return x.v[14] === me.nom; });
    var t = team_();
    var res = { convOk: 1, memOk: 1, livCfg: caisCfg_(), rows: out, drivers: t.filter(function (m) { return /livr/i.test(m.role) && m.actif; }).map(function (m) { return m.nom; }) };
    if (role !== "driver") res.stock = stockRows_().map(function (x) { return { produit: x.produit, stock: x.stock, seuil: x.seuil, achat: role === "ceo" ? x.achat : 0, vente: x.vente, maj: x.maj, photo: x.photo }; });
    var rem = remises_();
    if (role === "driver") res.remises = rem.filter(function (x) { return x.livreur === me.nom; }).slice(-10);
    if (role !== "driver") { try { res.agent = agentData_(); } catch (e) { res.agent = null; } }
    if (role !== "driver") { var tk = tasks_(7); res.tasks = role === "ceo" ? tk : tk.filter(function (x) { return x.qui === me.nom; }); }
    if (role === "ceo") {
      res.remises = rem.slice(-40);
      var js = ss.getSheetByName("Journal"), jn = js.getLastRow();
      res.journal = jn < 2 ? [] : js.getRange(Math.max(2, jn - 59), 1, Math.min(60, jn - 1), 6).getDisplayValues().reverse();
      var ms = ss.getSheetByName("Mouvements"), mn = ms ? ms.getLastRow() : 0;
      res.moves = mn < 2 ? [] : ms.getRange(Math.max(2, mn - 60), 1, Math.min(61, mn - 1), 7).getDisplayValues().reverse();
      var vs = ss.getSheetByName("Visites"), vn = vs.getLastRow();
      var from = Math.max(2, vn - 3000);
      res.visits = vn < 2 ? [] : vs.getRange(from, 1, vn - from + 1, 4).getDisplayValues();
      try { res.pub = pubRows_(); } catch (e) { res.pub = []; }
      try { var lka = LockService.getScriptLock(); if (lka.tryLock(5000)) { try { caisAuto_(); } finally { lka.releaseLock(); } } } catch (e) {}
      try { res.caisses = caisData_(); } catch (e) { res.caisses = null; }
      res.team = t.map(function (m) { return { nom: m.nom, role: m.role, tel: m.tel, actif: m.actif, pin: !!m.pin }; });
    }
    return res;
  }

  if (action === "addOrder") {
    if (role === "driver") throw new Error("Réservé à la commerciale et à la direction");
    var nom = String(p.nom || "").trim().slice(0, 100);
    var tel = String(p.tel || "").trim().slice(0, 30);
    if (!nom) throw new Error("Nom du client obligatoire");
    if (!tel) throw new Error("Téléphone obligatoire");
    var produit = String(p.produit || "").trim().slice(0, 100);
    if (!produit) throw new Error("Produit obligatoire");
    var qte = Math.max(1, Math.round(Number(p.qte) || 1));
    var prix = Math.max(0, Math.round(Number(p.prix) || 0));
    var zone = String(p.zone || "Ouagadougou").trim().slice(0, 50);
    var lieu = String(p.lieu || "").trim().slice(0, 100);
    var source = String(p.source || "WhatsApp direct").trim().slice(0, 50);
    var type = String(p.type || "commande").toLowerCase();
    var isProm = type === "promesse";
    var dateRelance = isProm ? String(p.dateRelance || "").trim().slice(0, 30) : "";
    var jour = isProm ? "À convenir" : String(p.jour || "Aujourd'hui").trim().slice(0, 50);
    var note = String(p.note || "").trim().slice(0, 400);
    var statut = isProm ? "Promesse" : /IA à vérifier/i.test(note) ? "Nouvelle" : "Confirmée"; // vue par l'IA : jamais confirmée toute seule
    if (nom) note = ("[Client: " + nom + "] " + note).trim();

    var lkAdd = LockService.getScriptLock();
    lkAdd.waitLock(10000);
    try {
      var shCmd = ss_().getSheetByName("Commandes");
      if (shCmd.getMaxColumns() < 26) shCmd.insertColumnsAfter(shCmd.getMaxColumns(), 26 - shCmd.getMaxColumns());
      var hCmd = shCmd.getRange(1, 1, 1, 26).getValues()[0];
      var headersCmd = ["Date", "Produit", "Qté", "Prix", "Zone", "Lieu", "Tél", "Jour", "Statut", "Note", "Relances", "Dernière relance", "Session", "Étape", "Livreur", "Paiement", "Livrée le", "Modifié par", "Payé le", "Encaissé par", "Remis à la caisse le", "Source", "Type", "Date relance", "Créé par", "Nom client"];
      for (var colIdx = 21; colIdx < 26; colIdx++) {
        if (!hCmd[colIdx]) shCmd.getRange(1, colIdx + 1).setValue(headersCmd[colIdx]);
      }
      var nowStr = stamp_();
      var newRow = [
        nowStr,
        produit,
        qte,
        prix,
        zone,
        lieu,
        "'" + tel,
        jour,
        statut,
        note,
        "",
        "",
        "MANUEL-" + Date.now(),
        isProm ? "Promesse d'achat" : "Commande manuelle",
        "",
        "",
        "",
        me.nom + " · " + nowStr,
        "",
        "",
        "",
        source,
        type,
        dateRelance,
        me.nom,
        nom
      ];
      shCmd.appendRow(newRow);
      var rowNum = shCmd.getLastRow();
      journal_(me.nom, "Nouvelle " + (isProm ? "promesse" : "commande") + " (" + source + ")", rowNum, tel, produit + " · " + (nom || lieu));
      if (/^confirm/i.test(statut)) LBL_TODO_.push([tel, ["Commande"], ["À relancer", "Demain", "RDV"]]);
      return { ok: true, row: rowNum };
    } finally {
      lkAdd.releaseLock();
    }
  }

  if (action === "update") {
    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      var sh2 = ss_().getSheetByName("Commandes");
      if (sh2.getMaxColumns() < 29) sh2.insertColumnsAfter(sh2.getMaxColumns(), 29 - sh2.getMaxColumns());
      if (sh2.getRange(1, 29).getValue() !== "Frais expédition") sh2.getRange(1, 29).setValue("Frais expédition"); // « envoi » (boss les envoie) ou « retenu » (pris sur son argent chez le livreur)
      if (sh2.getRange(1, 27).getValue() !== "Frais livreur") sh2.getRange(1, 27).setValue("Frais livreur");
      if (sh2.getRange(1, 28).getValue() !== "Course convenue") sh2.getRange(1, 28).setValue("Course convenue");
      var row = Number(p && p.row);
      if (!(row >= 2 && row <= sh2.getLastRow())) throw new Error("Commande introuvable");
      if (role === "driver" && sh2.getRange(row, 15).getDisplayValue() !== me.nom) throw new Error("Cette livraison n'est pas à toi");
      var allowed = FIELDS[role], patch = (p && p.patch) || {};
      var before = sh2.getRange(row, 1, 1, 26).getDisplayValues()[0], wasDelivered = /^livr/i.test(before[8]);
      var client = before[6], notes = [], paidNow = false;
      // 23/12 « Il a déjà pris » + argent déjà compté : Livrée (datée d'hier), le stock sort, rien dans les caisses. Direction seule.
      var deja = patch.deja !== undefined; if (deja) { if (role !== "ceo") throw new Error("Réservé à la direction"); delete patch.deja; delete patch.livreeLe; delete patch.paye; delete patch.paiement; patch.statut = "Livrée"; }
      // « paye » : le client a payé (mode = Espèces / Orange Money / Moov Money)
      if (patch.paye !== undefined) {
        var mode = String(patch.paye).slice(0, 30);
        if (mode) { sh2.getRange(row, 16).setValue(mode); sh2.getRange(row, 19, 1, 2).setValues([[stamp_(), me.nom]]); if (!before[18]) paidNow = true; notes.push("Payé " + (patch.prix || before[3]) + " F en " + mode); }
        else if (role === "ceo") { sh2.getRange(row, 19, 1, 3).setValues([["", "", ""]]); notes.push("Paiement annulé"); }
        delete patch.paye;
      }
      // une livraison payée sur place enregistre aussi le paiement (sauf s'il était déjà payé d'avance)
      if (patch.paiement && /^livr/i.test(patch.statut || "") && !before[18]) { sh2.getRange(row, 19, 1, 2).setValues([[stamp_(), me.nom]]); paidNow = true; }
      Object.keys(patch).forEach(function (k) {
        if (!(k in allowed)) throw new Error("Modification non autorisée");
        var v = patch[k] === "now" ? stamp_() : k === "prix" || k === "frais" || k === "conv" ? (k !== "prix" && patch[k] === "" ? "" : Math.max(0, Math.round(Number(patch[k]) || 0))) : String(patch[k]).slice(0, 400);
        sh2.getRange(row, allowed[k]).setValue(v);
      });
      sh2.getRange(row, 18).setValue(me.nom + " · " + stamp_());
      if (deja) {
        var hier = Utilities.formatDate(new Date(Date.now() - 86400000), "GMT", "dd/MM/yyyy HH:mm:ss");
        sh2.getRange(row, 17).setValue(hier);
        if (!before[18]) { sh2.getRange(row, 16).setValue("Déjà compté"); sh2.getRange(row, 19, 1, 3).setValues([[hier, me.nom, hier]]); }
        // ligne à 0 F : la répartition automatique (caisAuto_) voit cette vente comme déjà rangée et ne la touche plus
        var idD = caisId_(row, client);
        if (!caisMv_().some(function (x) { return x.id === idD; })) { var mshD = caisMvSheet_(); mshD.getRange(mshD.getLastRow() + 1, 1, 1, 8).setValues([[stamp_(), idD, before[1], "Moi", "Entrée", 0, "Déjà compté (a pris avant), rien ajouté", me.nom]]); }
        notes.push("Il avait déjà pris · argent déjà compté");
      }
      if (paidNow) try { agentDejaAdd_(row, before, patch.prix); } catch (e) {}
      if (patch.statut !== undefined && patch.statut !== before[8]) notes.push(patch.statut + (patch.paiement ? " · " + (patch.prix || before[3]) + " F en " + patch.paiement : ""));
      if (patch.prix !== undefined && String(patch.prix) !== String(before[3]).replace(/\D/g, "")) notes.push("Prix : " + before[3] + " → " + patch.prix + " F");
      if (patch.livreur !== undefined) notes.push(patch.livreur ? "Attribuée à " + patch.livreur : "Livreur retiré");
      // 24/12 : jour choisi plus tard : pas d'alerte maintenant, la commande partira dans la liste de ce matin-là
      var apres = before.slice(); if (patch.jour !== undefined) apres[7] = patch.jour; if (patch.statut !== undefined) apres[8] = patch.statut; apres[14] = patch.livreur; apres.row = row;
      var plusTard = !livJourOk_(apres) && livAFaire_(apres, patch.livreur);
      if (patch.livreur && patch.livreur !== before[14] && patch.livreur !== me.nom && !plusTard) try { // 18/12 : le livreur choisi reçoit l'alerte (elle insiste jusqu'à ce qu'il ouvre l'app)
        var tl = "Nouvelle livraison : " + (patch.produit || before[1]) + " · " + (before[5] || before[4] || "") + " · " + (before[18] ? "déjà payé, rien à encaisser." : (patch.prix || before[3]) + " F à encaisser.") + (patch.expe ? " Expédition : " + patch.frais + " F (ta course + l'envoi), " + (patch.expe === "retenu" ? "à prendre sur l'argent de Wilfried que tu as." : "Wilfried te les envoie.") : patch.conv ? " Ta course : " + patch.conv + " F." : "") + " Ouvre l'app.";
        if (pushTo_(patch.livreur, "🛵 Nouvelle livraison", tl, "liv", "/?row=" + row)) { var prl = PropertiesService.getScriptProperties(), ol = {}; try { ol = JSON.parse(prl.getProperty("LIV_PUSH") || "{}"); } catch (e) {} ol[patch.livreur] = { at: Date.now(), t: tl }; prl.setProperty("LIV_PUSH", JSON.stringify(ol)); }
      } catch (e) {}
      if (patch.relances !== undefined) { var last = String(patch.relances).split(/,\s*/).pop(); notes.push(/^J\+/.test(last) ? "Relance " + last + " envoyée" : /^jour/i.test(last) ? "Client prévenu de la livraison du jour" : /^veille/i.test(last) ? "Rappel de la veille envoyé" : "Client recontacté"); }
      if (patch.jour !== undefined && patch.statut === undefined) notes.push("Livraison prévue " + patch.jour);
      if (notes.length) journal_(me.nom, notes.join(" · "), row, client, before[1] + " · " + before[5]);
      if (patch.statut !== undefined && patch.statut !== before[8]) { // étiquettes WhatsApp de la discussion
        if (/^confirm/i.test(patch.statut)) LBL_TODO_.push([client, ["Commande"], ["À relancer", "Demain", "RDV"]]);
        else if (/^livr/i.test(patch.statut)) LBL_TODO_.push([client, ["Livré", "Client"], ["Commande", "À relancer", "Demain", "RDV"]]);
        else if (/^prosp/i.test(patch.statut)) LBL_TODO_.push([client, ["À relancer"], ["Commande"]]);
        else if (/^annul/i.test(patch.statut)) LBL_TODO_.push([client, [], ["Commande"]]);
      }
      if (patch.statut !== undefined) {
        var nowDelivered = /^livr/i.test(patch.statut);
        if (nowDelivered !== wasDelivered) {
          var st = stockFor_(patch.produit || before[1], before[2]);
          if (st) moveStock_(st.item, nowDelivered ? -st.units : st.units, nowDelivered ? "Sortie (livraison)" : "Retour (livraison annulée)", me.nom, "Commande ligne " + row + " · " + before[6]);
        }
      }
      // 23/12 : produit ou quantité corrigés sur une commande déjà livrée (et qui le reste) → l'ancien produit revient au stock, le nouveau sort
      var chgP = patch.produit !== undefined && String(patch.produit) !== before[1], chgQ = patch.qte !== undefined && String(patch.qte) !== String(before[2]);
      var stillDel = wasDelivered && (patch.statut === undefined || /^livr/i.test(patch.statut));
      if ((chgP || chgQ) && stillDel) {
        var so = stockFor_(before[1], before[2]), sn = stockFor_(patch.produit !== undefined ? patch.produit : before[1], patch.qte !== undefined ? patch.qte : before[2]);
        if (so) moveStock_(so.item, so.units, "Retour (commande corrigée)", me.nom, "Commande ligne " + row + " · " + before[1] + " → " + (patch.produit || before[1]));
        if (sn) moveStock_(sn.item, -sn.units, "Sortie (commande corrigée)", me.nom, "Commande ligne " + row + " · " + before[6]);
      }
      if (chgP || chgQ) journal_(me.nom, "Commande corrigée : " + before[1] + " x" + before[2] + " → " + (patch.produit || before[1]) + " x" + (patch.qte || before[2]) + (stillDel ? " · stock refait" : ""), row, client, before[5]);
      var chgM = patch.prix !== undefined && String(patch.prix) !== String(before[3]).replace(/\D/g, "");
      if ((patch.statut !== undefined && patch.statut !== before[8]) || paidNow || (patch.livreur !== undefined && patch.livreur !== before[14]) || patch.expe !== undefined || ((chgP || chgQ || chgM) && (wasDelivered || before[18]))) { // Ajout C : l'argent est rangé tout seul dans les 4 caisses (livrée, payée, ou changement de livreur)
        var faits = []; try { faits = caisAuto_(); } catch (e) {}
        if (role === "driver" && /^livr/i.test(patch.statut)) try {
          var mt0 = patch.prix || String(before[3]).replace(/\D/g, ""), rg = faits.some(function (x) { return x.row === row; });
 var conv0 = String(sh2.getRange(row, 28).getDisplayValue()).replace(/\D/g, ""), pris0 = String(patch.frais === undefined ? "" : patch.frais);
          if (conv0 && pris0 !== "" && Number(pris0) > Number(conv0)) pushBoss_("⚠️ Course à vérifier", me.nom + " a pris " + pris0 + " F au lieu de " + conv0 + " F (" + (before[5] || before[4] || "client") + "). Ouvre l'app.", "course" + row, "/?tab=orders");
          pushBoss_("🛵 Livré", (patch.produit || before[1]) + " livré chez " + (before[5] || before[4] || "le client") + ", " + mt0 + " F encaissés par " + me.nom + ". " + (rg ? "Argent rangé dans les caisses." : "Produit pas reconnu : range l'argent dans l'app.") + " L'argent est chez " + me.nom + " jusqu'à la remise du soir.", "livre" + row, "/?tab=argent");
        } catch (e) {}
        if (role === "ceo") return { ok: true, caisses: caisData_(), rang: faits.length };
      }
      return { ok: true };
    } finally {
      lock.releaseLock();
    }
  }

  if (action === "addMember") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var nom = String(p.nom || "").trim().slice(0, 60);
    if (!nom) throw new Error("Nom manquant");
    if (team_().some(function (m) { return m.nom.toLowerCase() === nom.toLowerCase(); })) throw new Error("Ce nom existe déjà");
    var pin = String(p.pin || "").replace(/\D/g, "").slice(0, 8);
    ss_().getSheetByName("Équipe").appendRow([nom, String(p.role || "Livreur").slice(0, 30), p.tel ? "'" + String(p.tel).slice(0, 25) : "", "Oui", pin ? "'" + pin : ""]);
    return { ok: true };
  }

  if (action === "setMember") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var m = team_().filter(function (x) { return x.nom === p.nom; })[0];
    if (!m) throw new Error("Membre introuvable");
    var tsh = ss_().getSheetByName("Équipe");
    if (p.actif !== undefined) tsh.getRange(m.row, 4).setValue(p.actif ? "Oui" : "Non");
    // 31/12 : modifier le prénom et le numéro. Le nom d'un livreur ne change pas : ses livraisons et son argent sont à ce nom.
    var nn = String(p.newNom || "").trim().slice(0, 60);
    if (nn && nn !== m.nom) {
      if (m.nom === me.nom) throw new Error("Tu ne peux pas changer ton propre nom");
      if (/livr/i.test(m.role)) throw new Error("Le nom d'un livreur ne se change pas : ses livraisons sont à ce nom");
      if (team_().some(function (x) { return x.row !== m.row && x.nom.toLowerCase() === nn.toLowerCase(); })) throw new Error("Ce nom existe déjà");
      tsh.getRange(m.row, 1).setValue(nn);
    }
    if (p.tel !== undefined) tsh.getRange(m.row, 3).setValue(p.tel ? "'" + String(p.tel).slice(0, 25) : "");
    if (p.pin) tsh.getRange(m.row, 5).setValue("'" + String(p.pin).replace(/\D/g, "").slice(0, 8));
    return { ok: true };
  }
  if (action === "delMember") { // 31/12 : supprimer quelqu'un ; ses anciennes commandes restent
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var dm = team_().filter(function (x) { return x.nom === p.nom; })[0];
    if (!dm) throw new Error("Membre introuvable");
    if (dm.nom === me.nom || roleOf_(dm.role) === "ceo") throw new Error("La Direction ne peut pas être supprimée");
    if (roleOf_(dm.role) === "driver") {
      var oc = ss_().getSheetByName("Commandes"), on = oc.getLastRow();
      var rs = on < 2 ? [] : oc.getRange(2, 1, on - 1, Math.min(29, oc.getMaxColumns())).getDisplayValues();
      var dd = {}; try { dd = JSON.parse(PropertiesService.getScriptProperties().getProperty("LIV_DETTE") || "{}"); } catch (e) {}
      if (rs.some(function (r) { return (r[14] === dm.nom && /^(confirm|en livr|reprog)/i.test(r[8])) || (r[19] === dm.nom && r[18] && !r[20]); }) || (dd[dm.nom] && dd[dm.nom].m > 0))
        throw new Error(dm.nom + " a encore des livraisons ou de l'argent à toi. Règle ça d'abord, ou touche Désactiver.");
    }
    ss_().getSheetByName("Équipe").deleteRow(dm.row);
    journal_(me.nom, "Membre supprimé : " + dm.nom, "", "", "");
    return { ok: true };
  }
  if (action === "remise") {
    if (role !== "driver") throw new Error("Réservé aux livreurs");
    var lk2 = LockService.getScriptLock(); lk2.waitLock(10000);
    try {
      var cs = ss_().getSheetByName("Commandes"), cn = cs.getLastRow();
      var all = cn < 2 ? [] : cs.getRange(2, 1, cn - 1, Math.min(29, cs.getMaxColumns())).getDisplayValues();
      var pending = {};
      remises_().filter(function (x) { return x.livreur === me.nom && /attente/i.test(x.statut); }).forEach(function (x) { x.lignes.split(/[,\s]+/).forEach(function (l) { if (l) pending[l] = 1; }); });
      var lignes = [], total = 0;
      all.forEach(function (r, i) { var ln = String(i + 2); if (/esp/i.test(r[15]) && r[19] === me.nom && r[18] && !r[20] && !pending[ln]) { lignes.push(ln); total += Number(String(r[3]).replace(/\D/g, "")) || 0; } });
      if (!lignes.length) throw new Error("Rien à remettre : pas d'espèces encaissées en attente");
      // frais d'expédition qu'il a pris sur cet argent : retirés de la remise, et la ligne est soldée avec elle
      all.forEach(function (r, i) { var ln = String(i + 2); if (r[28] === "retenu" && r[14] === me.nom && !r[20] && !pending[ln] && !/^annul/i.test(r[8])) { lignes.push(ln); total -= Number(String(r[26]).replace(/\D/g, "")) || 0; } });
      ss_().getSheetByName("Caisse").appendRow([stamp_(), me.nom, total, lignes.join(", "), "En attente", "", "", ""]);
      journal_(me.nom, "Remise de caisse déclarée : " + total + " F", "", "", lignes.length + " commande(s)");
      return { montant: total, lignes: lignes.length };
    } finally { lk2.releaseLock(); }
  }

  if (action === "remiseOk") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var lk3 = LockService.getScriptLock(); lk3.waitLock(10000);
    try {
      var r0 = remises_().filter(function (x) { return x.id === Number(p.id); })[0];
      if (!r0) throw new Error("Remise introuvable");
      if (!/attente/i.test(r0.statut)) throw new Error("Remise déjà validée");
      var csh = ss_().getSheetByName("Caisse"), now = stamp_();
      csh.getRange(r0.id, 5, 1, 3).setValues([[p.refus ? "Refusée" : "Reçu", me.nom, now]]);
      if (!p.refus) { var cm = ss_().getSheetByName("Commandes"); r0.lignes.split(/[,\s]+/).forEach(function (l) { if (Number(l) >= 2) cm.getRange(Number(l), 21).setValue(now); }); }
      journal_(me.nom, (p.refus ? "Remise refusée : " : "Argent reçu de " + r0.livreur + " : ") + r0.montant + " F", "", "", "");
      return { ok: true };
    } finally { lk3.releaseLock(); }
  }

  if (action === "remisBoss") { // 21/12 : le boss note « le livreur m'a remis l'argent » pour des lignes précises
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var cmr = ss_().getSheetByName("Commandes"), nowR = stamp_(), nR = 0;
    (p.rows || []).forEach(function (l) { l = Number(l); if (l >= 2 && l <= cmr.getLastRow() && !String(cmr.getRange(l, 21).getDisplayValue()).trim()) { cmr.getRange(l, 21).setValue(nowR); nR++; } });
    // 23/12 : remise différente de l'attendu → reste gardé chez le livreur (LIV_DETTE), rien n'est effacé (tout est au Journal)
    var prD = PropertiesService.getScriptProperties(), ld = {}; try { ld = JSON.parse(prD.getProperty("LIV_DETTE") || "{}"); } catch (e) {}
    var lv = String(p.livreur || "livreur"), dn = Math.round(Number(p.dette) || 0);
    if (dn) ld[lv] = { m: dn, verif: !!p.verif, at: nowR }; else delete ld[lv];
    prD.setProperty("LIV_DETTE", JSON.stringify(ld));
    journal_(me.nom, "Argent reçu de " + lv + " : " + Math.round(Number(p.montant) || 0) + " F (" + nR + " livraisons" + (p.attendu !== undefined && Number(p.attendu) !== Number(p.montant) ? ", attendu " + Math.round(Number(p.attendu)) + " F · " + String(p.motif || "").slice(0, 80) : "") + ")", "", "", "");
    return { ok: true, n: nR };
  }
  if (action === "stockMove") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var lk = LockService.getScriptLock(); lk.waitLock(10000);
    try {
      var it = stockRows_().filter(function (x) { return x.produit === p.produit; })[0];
      if (!it) throw new Error("Produit introuvable");
      var q = Math.round(Number(p.qte) || 0);
      if (p.type === "entree") { if (q <= 0) throw new Error("Quantité invalide"); return { stock: moveStock_(it, q, "Entrée", me.nom, p.note) }; }
      if (p.type === "perte") { if (q <= 0) throw new Error("Quantité invalide"); return { stock: moveStock_(it, -q, "Perte / casse", me.nom, p.note) }; }
      if (p.type === "inventaire") { if (q < 0) throw new Error("Quantité invalide"); return { stock: moveStock_(it, q - it.stock, "Inventaire (compté : " + q + ")", me.nom, p.note) }; }
      throw new Error("Type inconnu");
    } finally { lk.releaseLock(); }
  }

  if (action === "stockProduct") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var name = String(p.produit || "").trim().slice(0, 60);
    if (!name) throw new Error("Nom manquant");
    var ssh = ss_().getSheetByName("Stock"), ex = stockRows_().filter(function (x) { return x.produit.toLowerCase() === name.toLowerCase(); })[0];
    var seuil = Math.max(0, Math.round(Number(p.seuil) || 0)), achat = Math.max(0, Math.round(Number(p.achat) || 0)), vente = Math.max(0, Math.round(Number(p.vente) || 0));
    var photo = ex ? ex.photo : "";
    if (p.photo && /^data:image\/(jpeg|png|webp);base64,/.test(p.photo)) photo = photoProduit_(name, p.photo) || photo;
    if (ssh.getRange(1, 7).getValue() !== "Photo") ssh.getRange(1, 7).setValue("Photo");
    if (ex) { ssh.getRange(ex.row, 3, 1, 3).setValues([[seuil, achat || "", vente || ""]]); ssh.getRange(ex.row, 6, 1, 2).setValues([[stamp_(), photo]]); }
    else ssh.appendRow([name, 0, seuil, achat || "", vente || "", stamp_(), photo]);
    if (ex && achat && achat !== ex.achat) journal_(me.nom, "Prix d'achat " + name + " : " + ex.achat + " → " + achat + " F", "", "", "");
    var regAuto = false; try { regAuto = caisRegAuto_(name, achat, vente); } catch (e) {}
    return { ok: true, photo: photo, regAuto: regAuto };
  }
  if (action === "taskDone") {
    if (role === "driver") throw new Error("Réservé à l'équipe commerciale");
    var tsh = tasksSheet_(), type = String(p.type || ""), cle = String(p.cle || "").slice(0, 40), note = String(p.note || "").slice(0, 300);
    if (!/^(statuts|contact|cr|libre)$/.test(type)) throw new Error("Tâche inconnue");
    var lk4 = LockService.getScriptLock(); lk4.waitLock(10000);
    try {
      if (type === "libre") {
        var t0 = tasks_(60).filter(function (x) { return x.type === "libre" && String(x.id) === cle; })[0];
        if (!t0) throw new Error("Tâche introuvable");
        tsh.getRange(t0.id, 5).setValue(stamp_());
        journal_(me.nom, "Tâche faite : " + t0.note, "", "", "");
        return { ok: true };
      }
      var exists = tasks_(1).some(function (x) { return x.qui === me.nom && x.type === type && x.cle === cle; });
      if (!exists) tsh.appendRow(["'" + day_(), me.nom, type, "'" + cle, stamp_(), note, ""]);
      var lbl = type === "statuts" ? (note ? "Tâche faite : " + note : "Statuts WhatsApp postés") : type === "cr" ? "Compte-rendu de " + cle + " h posté" : "Contact enregistré";
      journal_(me.nom, lbl, "", type === "contact" ? "'" + cle : "", "");
      return { ok: true };
    } finally { lk4.releaseLock(); }
  }
  if (action === "waData") {
    if (role === "driver") throw new Error("Réservé à la direction et aux commerciaux");
    var wdx = waData_(Math.min(Number(p.days) || 14, 30));
    if (role === "ceo") try { wdx.caisse = agentCaisseNow_(); } catch (e) {} // argent EN MAIN (tableau de bord)
    return wdx;
  }
  if (action === "waMark") {
    if (role === "driver") throw new Error("Réservé à la direction et aux commerciaux");
    var wt = String(p.tel || "").replace(/\D/g, ""), etat = String(p.etat || "");
    if (wt.length < 8 || ["perso", "pause", "reactiver"].indexOf(etat) < 0) throw new Error("Paramètres invalides");
    var until = etat === "pause" ? new Date(Date.now() + (Number(p.heures) || 3) * 3600000).toISOString() : "";
    var su = suiviSheet_(), sn = su.getLastRow();
    var tels = sn < 2 ? [] : su.getRange(2, 1, sn - 1, 1).getDisplayValues().map(function (r) { return r[0]; });
    var at = tels.indexOf(wt);
    var line = [wt, etat === "reactiver" ? "" : etat, until, me.nom, stamp_()];
    if (at >= 0) su.getRange(at + 2, 1, 1, 5).setValues([line]); else su.appendRow(line);
    if (etat === "perso") journal_(me.nom, "WhatsApp : contact marqué perso", "", wt, "");
    return { ok: true, until: until };
  }
  if (action === "waKey") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    return { key: waKey_(), url: ScriptApp.getService().getUrl() };
  }

  if (action === "pubSet") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var pd = String(p.date || "").trim();
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(pd)) throw new Error("Date invalide");
    var mt = Math.round(Number(p.montant));
    if (!(mt >= 0) || mt > 10000000) throw new Error("Montant invalide");
    var camp = String(p.campagne || "Kit Minceur").trim().slice(0, 60);
    var lk6 = LockService.getScriptLock(); lk6.waitLock(10000);
    try {
      var psh = pubSheet_(), rows = pubRows_(), at = -1;
      rows.forEach(function (r, i) { if (r[0] === pd && r[1] === camp) at = i; });
      var line = ["'" + pd, camp, mt, me.nom, stamp_(), String(p.note || "").slice(0, 200)];
      if (at >= 0) psh.getRange(at + 2, 1, 1, 6).setValues([line]); else psh.appendRow(line);
      journal_(me.nom, "Dépense pub du " + pd + " : " + mt + " F", "", "", camp);
      return { ok: true };
    } finally { lk6.releaseLock(); }
  }

  if (action === "caisses") { if (role !== "ceo") throw new Error("Réservé à la direction"); return caisData_(); }
  if (action === "defiPub" || action === "pubJours" || action === "ideeAdd" || action === "ideeChoix") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var lkd = LockService.getScriptLock(); lkd.waitLock(10000);
    try {
      if (action === "pubJours") { // 23/12 : « c'est pour combien de jours ? » sur une dépense pub déjà notée
        var pjs = caisMvSheet_(), pr = Math.round(Number(p.r) || 0), nj = Math.round(Number(p.jours) || 0);
        if (pr < 2 || pr > pjs.getLastRow() || !(nj >= 1 && nj <= 60)) throw new Error("Réponse invalide");
        var rv = pjs.getRange(pr, 1, 1, 8).getDisplayValues()[0]; if (rv[3] !== "Pub" || !/sortie/i.test(rv[4])) throw new Error("Ce n'est pas une dépense pub");
        if (!/·\s*\d+\s*jours?/i.test(rv[6])) pjs.getRange(pr, 7).setValue(rv[6] + " · " + nj + (nj > 1 ? " jours" : " jour"));
        return caisData_();
      }
      if (action === "defiPub") { // « la pub a tourné aujourd'hui ? » (une ligne par jour, modifiable le jour même)
        var dsh = defiSheet_("Defi30", ["Date", "Pub a tourné", "Kits livrés du jour"]), today = jourStr_(new Date()), dn = dsh.getLastRow(), at = -1;
        if (dn > 1) dsh.getRange(2, 1, dn - 1, 1).getDisplayValues().forEach(function (r, x) { if (String(r[0]).replace(/^'/, "") === today) at = x + 2; });
        var cd0 = caisData_(), line = ["'" + today, p.oui ? "oui" : "non", cd0.defi ? cd0.defi.kitsAuj : ""];
        if (at > 0) dsh.getRange(at, 1, 1, 3).setValues([line]); else dsh.appendRow(line);
        journal_(me.nom, "Défi 30 jours : pub " + (p.oui ? "a tourné" : "n'a PAS tourné") + " aujourd'hui", "", "", "");
      } else if (action === "ideeAdd") {
        var t = String(p.t || "").trim().slice(0, 300); if (!t) throw new Error("Écris ton idée");
        defiSheet_("Idees", ["Date", "Idée", "Statut"]).appendRow(["'" + jourStr_(new Date()), t, "verrouillée"]);
      } else {
        var cd1 = caisData_(); if (!cd1.defi || !cd1.defi.vert) throw new Error("Les 3 conditions ne sont pas encore vertes");
        if (cd1.defi.idees.some(function (x) { return x.s === "choisie"; })) throw new Error("Une idée est déjà choisie");
        var ih = defiSheet_("Idees", ["Date", "Idée", "Statut"]), ii = Math.round(Number(p.i) || 0);
        if (!cd1.defi.idees.some(function (x) { return x.i === ii; })) throw new Error("Idée introuvable");
        cd1.defi.idees.forEach(function (x) { ih.getRange(x.i, 3).setValue(x.i === ii ? "choisie" : "gardée"); });
        journal_(me.nom, "Défi 30 jours réussi : idée choisie", "", "", String(cd1.defi.idees.filter(function (x) { return x.i === ii; })[0].t).slice(0, 200));
      }
      return caisData_();
    } finally { lkd.releaseLock(); }
  }
  if (action === "caisseRep" || action === "caisseRetour" || action === "caisseMove" || action === "caisseReg") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var lkc = LockService.getScriptLock(); lkc.waitLock(10000);
    try {
      var msh = caisMvSheet_(), now = stamp_(), out = [];
      if (action === "caisseRep") { // vente livrée → 4 parts
        var cs = ss_().getSheetByName("Commandes"), rr = Math.round(Number(p.row) || 0);
        if (rr < 2 || rr > cs.getLastRow()) throw new Error("Commande introuvable");
        var ov = cs.getRange(rr, 1, 1, 20).getDisplayValues()[0], cid = caisId_(rr, ov[6]);
        if (!/^livr/i.test(ov[8])) throw new Error("Cette commande n'est pas « Livrée »");
        if (caisMv_().some(function (x) { return x.id === cid; })) throw new Error("Déjà rangée dans les caisses");
        var rg1 = caisReg_(); caisLivAdj_(caisParts_(rg1, p.items || []), rg1, caisParLivreur_(ov)).forEach(function (l) {
          CAISSES_.forEach(function (k) { if (l[k]) out.push([now, cid, l.p, k, "Entrée", l[k], "Vente livrée", me.nom]); });
        });
      } else if (action === "caisseRetour") { // annulée / retournée après « livrée » → on retire ce qui reste
        var id = String(p.id || ""), net = {};
        caisMv_().forEach(function (x) { if (x.id === id) { var key = x.k + "|" + x.p; net[key] = (net[key] || 0) + x.m; } });
        Object.keys(net).forEach(function (key) { if (net[key] > 0) { var kp = key.split("|"); out.push([now, id, kp[1], kp[0], "Sortie", net[key], "Retour / annulée", me.nom]); } });
        if (!out.length) throw new Error("Rien à retirer");
      } else if (action === "caisseMove") { // sortie (ou entrée de départ) avec motif
        var k = String(p.caisse || ""), mt = Math.round(Number(p.montant) || 0), mo = String(p.motif || "").trim().slice(0, 120), ty = p.type === "entree" ? "Entrée" : "Sortie";
        if (CAISSES_.indexOf(k) < 0) throw new Error("Caisse inconnue");
        if (!(mt > 0) || mt > 10000000) throw new Error("Montant invalide");
        if (!mo) throw new Error("Écris le motif");
        var sol = caisSoldes_(caisMv_())[k];
        if (ty === "Sortie" && mt > sol) throw new Error("Refusé : la caisse " + k + " n'a que " + sol + " F");
        out.push([now, "", "", k, ty, mt, mo, me.nom]);
      } else { // Réglages
        var lst = (p.prod || []).filter(function (x) { return String(x.n || "").trim(); }).slice(0, 30);
        if (!lst.length) throw new Error("Aucun produit");
        caisReg_(); var rs = ss_().getSheetByName("Reglages"), rn = rs.getLastRow();
        if (rn > 1) rs.getRange(2, 1, rn - 1, 10).clearContent();
        var N0 = function (v) { return Math.max(0, Math.round(Number(v) || 0)); };
        rs.getRange(2, 1, lst.length, 10).setValues(lst.map(function (x) {
          var moi = Math.max(0, Math.min(100, Math.round(Number(x.moi) || 0)));
          return [String(x.n).trim().slice(0, 60), N0(x.prix), N0(x.st), N0(x.pub), moi, 100 - moi, N0(x.pj), x.liv === undefined || x.liv === null || x.liv === "" ? 1000 : N0(x.liv), N0(x.ch), N0(x.cr)];
        }));
        if (p.cfg) {
          var prc = PropertiesService.getScriptProperties();
          prc.setProperty("CAIS_EXP", String(Math.max(0, Math.round(Number(p.cfg.exp) || 0))));
          prc.setProperty("CAIS_QL", JSON.stringify(String(p.cfg.ql || "").split(/[,;\n]/).map(function (x) { return x.trim(); }).filter(String).slice(0, 40)));
        }
        journal_(me.nom, "Réglages des caisses modifiés", "", "", lst.map(function (x) { return x.n; }).join(", "));
        return caisData_();
      }
      if (out.length) msh.getRange(msh.getLastRow() + 1, 1, out.length, 8).setValues(out);
      return caisData_();
    } finally { lkc.releaseLock(); }
  }

  if (action === "envMove" || action === "envReg") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var lke = LockService.getScriptLock(); lke.waitLock(10000);
    try {
      envSync_();
      if (action === "envReg") {
        var np = {}, tp = 0; ENV_.forEach(function (k) { np[k] = Math.max(0, Math.min(100, Math.round(Number((p.pct || {})[k]) || 0))); tp += np[k]; });
        if (tp !== 100) throw new Error("Le total doit faire 100 % (là : " + tp + " %)");
        PropertiesService.getScriptProperties().setProperty("ENV_PCT", JSON.stringify(np));
        return caisData_();
      }
      var ek = ENV_.indexOf(p.env) >= 0 ? p.env : "", em = Math.round(Number(p.montant) || 0), emo = String(p.motif || "").trim().slice(0, 120) || "Sans motif";
      if (!ek) throw new Error("Enveloppe inconnue"); if (!(em > 0) || em > 10000000) throw new Error("Montant invalide");
      var es = envSoldes_(envMv_()), ici = Math.max(0, Math.min(em, es[ek])), rest = em - ici, fr = ENV_.indexOf(p.from) >= 0 && p.from !== ek ? p.from : "";
      if (rest > 0 && !fr) throw new Error("Il manque " + rest + " F dans " + ek);
      if (rest > 0 && es[fr] < rest) throw new Error(fr + " n'a que " + es[fr] + " F");
      var moiS = caisSoldes_(caisMv_()).Moi; if (em > moiS) throw new Error("La caisse Moi n'a que " + moiS + " F");
      var nowE = stamp_(), txt = emo + (rest > 0 ? " (dont " + rest + " F pris dans " + fr + ")" : ""), esh = envSheet_();
      if (ici) esh.appendRow([nowE, ek, "Sortie", ici, emo, me.nom]);
      if (rest) esh.appendRow([nowE, fr, "Sortie", rest, emo + " (pour " + ek + ")", me.nom]);
      caisMvSheet_().appendRow([nowE, "", "", "Moi", "Sortie", em, "Enveloppe " + ek + " · " + txt, me.nom]);
      depPersoSheet_().appendRow(["'" + jourStr_(new Date()), "'" + Utilities.formatDate(new Date(), "GMT", "HH:mm"), em, ek + " · " + emo, "Moi"]);
      return caisData_();
    } finally { lke.releaseLock(); }
  }

  // ---------- Ajout C « tout noter » (18/12) ----------
  if (action === "depPerso" || action === "achatStock" || action === "toutNote" || action === "caisseSplit") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var lkn = LockService.getScriptLock(); lkn.waitLock(10000);
    try {
      var nowS = stamp_(), soldes = caisSoldes_(caisMv_());
      if (action === "depPerso") {
        var mtp = Math.round(Number(p.montant) || 0), mop = String(p.motif || "").trim().slice(0, 120) || "Sans motif", kp = CAISSES_.indexOf(p.caisse) >= 0 ? p.caisse : "Moi";
        if (!(mtp > 0) || mtp > 10000000) throw new Error("Montant invalide");
        if (mtp > soldes[kp]) throw new Error("La caisse " + kp + " n'a que " + soldes[kp] + " F");
        caisMvSheet_().appendRow([nowS, "", "", kp, "Sortie", mtp, "Perso · " + mop, me.nom]);
        depPersoSheet_().appendRow(["'" + jourStr_(new Date()), "'" + Utilities.formatDate(new Date(), "GMT", "HH:mm"), mtp, mop, kp]);
      } else if (action === "caisseSplit") { // argent déjà en main (sans commande) → réparti comme une vente du produit principal
        var mts = Math.round(Number(p.montant) || 0), rg0 = caisReg_()[0]; if (!rg0 || !rg0.prix) throw new Error("Règle d'abord un produit dans Réglages");
        if (!(mts > 0) || mts > 50000000) throw new Error("Montant invalide");
        var r0 = rg0.prix - rg0.st - rg0.pub - rg0.ch - rg0.cr, mo0 = Math.round(r0 * rg0.moi / 100), part = { Stock: rg0.st, Pub: rg0.pub, Charges: rg0.ch, Croissance: rg0.cr, Moi: mo0, Dettes: r0 - mo0 }, reste = mts, lig = [];
        ["Stock", "Pub", "Charges", "Croissance", "Moi"].forEach(function (k) { var v = Math.round(mts * part[k] / rg0.prix); reste -= v; lig.push([k, v]); }); lig.push(["Dettes", reste]);
        var msp = caisMvSheet_(), mot = String(p.motif || "Argent en main").trim().slice(0, 100);
        lig.forEach(function (l) { if (l[1] > 0) msp.appendRow([nowS, "", "", l[0], "Entrée", l[1], mot + " (réparti)", me.nom]); });
      } else if (action === "achatStock") {
        var qa = Math.round(Number(p.qte) || 0), mta = Math.round(Number(p.montant) || 0);
        if (!(qa > 0) || qa > 10000) throw new Error("Quantité invalide");
        if (!(mta > 0)) throw new Error("Écris le montant payé");
        var nmA = String(p.produit || "").trim().slice(0, 60), ita = stockRows_().filter(function (x) { return x.produit.toLowerCase() === nmA.toLowerCase(); })[0];
        if (!ita && p.nouveau && nmA) { // 21/12 : produit pas encore dans le Stock → créé ici (prix d'achat = montant ÷ quantité)
          var paA = Math.round(mta / qa); ss_().getSheetByName("Stock").appendRow([nmA, 0, 1, paA, "", stamp_(), ""]);
          try { caisRegAuto_(nmA, paA, 0); } catch (e) {} ita = stockRows_().filter(function (x) { return x.produit === nmA; })[0];
        }
        if (!ita) throw new Error("Produit introuvable");
        // 21/12 : achat plus cher que la caisse Stock → Stock est vidée, le manque vient d'une autre caisse ou d'argent hors app
        var stA = Math.max(0, Math.min(mta, soldes.Stock)), mqA = mta - stA, frA = String(p.from || ""), motA = "Achat stock · " + qa + " " + ita.produit, msA = caisMvSheet_();
        if (mqA > 0) {
          if (frA !== "hors" && (CAISSES_.indexOf(frA) < 0 || frA === "Stock")) throw new Error("La caisse Stock n'a que " + soldes.Stock + " F : choisis d'où vient le manque");
          if (frA !== "hors" && mqA > soldes[frA]) throw new Error("La caisse " + frA + " n'a que " + soldes[frA] + " F");
        }
        if (stA > 0) msA.appendRow([nowS, "", ita.produit, "Stock", "Sortie", stA, motA, me.nom]);
        if (mqA > 0 && frA !== "hors") msA.appendRow([nowS, "", ita.produit, frA, "Sortie", mqA, motA + " (manque de la caisse Stock)", me.nom]);
        moveStock_(ita, qa, "Achat", me.nom, mta + " F (" + (mqA > 0 ? "Stock " + stA + " + " + (frA === "hors" ? "argent hors app" : frA) + " " + mqA : "caisse Stock") + ")");
      } else {
        var dsh2 = defiSheet_("Defi30", ["Date", "Pub a tourné", "Kits livrés du jour", "Tout noté"]), td = jourStr_(new Date()), dn2 = dsh2.getLastRow(), at2 = -1;
        if (dsh2.getRange(1, 4).getValue() !== "Tout noté") dsh2.getRange(1, 4).setValue("Tout noté");
        if (dn2 > 1) dsh2.getRange(2, 1, dn2 - 1, 1).getDisplayValues().forEach(function (r, x) { if (String(r[0]).replace(/^'/, "") === td) at2 = x + 2; });
        if (at2 > 0) dsh2.getRange(at2, 4).setValue("oui"); else dsh2.appendRow(["'" + td, "", "", "oui"]);
      }
      return caisData_();
    } finally { lkn.releaseLock(); }
  }
  if (/^obj(Save|Del|Move|Done|Buy|Undo)$/.test(action)) {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var lko = LockService.getScriptLock(); lko.waitLock(10000);
    try { objAction_(action, p, me); return caisData_(); } finally { lko.releaseLock(); }
  }
  if (action === "taskAdd") {
    if (role !== "ceo") throw new Error("Réservé à la direction");
    var texte = String(p.texte || "").trim().slice(0, 200), qui = String(p.qui || "").trim();
    if (!texte || !qui) throw new Error("Tâche ou personne manquante");
    tasksSheet_().appendRow(["'" + day_(), qui, "libre", "", "", texte, me.nom]);
    var sh5 = tasksSheet_(); sh5.getRange(sh5.getLastRow(), 4).setValue("'" + sh5.getLastRow());
    journal_(me.nom, "Tâche ajoutée pour " + qui + " : " + texte, "", "", "");
    return { ok: true };
  }
  throw new Error("Action inconnue");
}
