var SHEET_ID = "1pTd-mhmjUVUYX1tDb37XChKd23ATgKYhuW9rpLq2Flo";
// Ordre réel du tunnel : Oui → ville → quartier → jour → numéro → offre → commande
var STEPS_ORDER = ["Arrivée", "Question", "Étape 1", "Étape 2", "Étape 3", "Étape 4", "Étape 5", "Étape 6", "Raccourci commande", "Veut le produit", "Ville", "Quartier", "Jour", "Numéro donné", "Offre vue", "Commande"];

function txt(v, n) { return String(v == null ? "" : v).slice(0, n || 120); }

function findRow(sh, col, value) {
  if (!value) return 0;
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var f = sh.getRange(2, col, last - 1, 1).createTextFinder(String(value)).matchEntireCell(true).findNext();
  return f ? f.getRow() : 0;
}

function laterStep(a, b) {
  return STEPS_ORDER.indexOf(b) > STEPS_ORDER.indexOf(a) ? b : a;
}

// Onglet Visites : A Arrivée | B Produit | C Session | D Dernière étape | E Veut | F Zone | G Jour | H Qté | I Téléphone | J A commandé | K Mise à jour
function upsertVisit(ss, d) {
  var sh = ss.getSheetByName("Visites");
  var now = new Date();
  var r = findRow(sh, 3, d.sid);
  if (!r) {
    sh.appendRow([now, txt(d.produit), txt(d.sid, 40), txt(d.step || "Arrivée", 40), txt(d.veut, 20), txt(d.zone, 30), txt(d.jour, 30),
      d.qte ? Number(d.qte) : "", d.tel ? "'" + txt(d.tel, 25) : "", d.type === "order" ? "Oui" : "Non", now]);
    return;
  }
  var row = sh.getRange(r, 1, 1, 11).getValues()[0];
  row[3] = laterStep(String(row[3] || ""), txt(d.step, 40) || String(row[3] || ""));
  if (d.veut) row[4] = txt(d.veut, 20);
  if (d.zone) row[5] = txt(d.zone, 30);
  if (d.jour) row[6] = txt(d.jour, 30);
  if (d.qte) row[7] = Number(d.qte);
  if (d.tel) row[8] = "'" + txt(d.tel, 25);
  if (d.type === "order") row[9] = "Oui";
  row[10] = now;
  sh.getRange(r, 1, 1, 11).setValues([row]);
}

// Onglet Commandes : A Date | B Produit | C Qté | D Prix | E Zone | F Lieu | G Tél | H Jour | I Statut | J Note | K Relances | L Dernière relance | M Session | N Étape
function upsertCommande(ss, d) {
  var sh = ss.getSheetByName("Commandes");
  var r = findRow(sh, 13, d.sid);
  var isOrder = d.type === "order" || !d.type;
  if (!r) {
    if (!isOrder && d.type !== "lead") return;
    sh.appendRow([new Date(), txt(d.produit), Number(d.qte) || 1, Number(d.prix) || "", txt(d.zone, 30), txt(d.lieu),
      "'" + txt(d.tel, 25), txt(d.jour, 30), isOrder ? "Nouvelle" : "Prospect", "", "", "", txt(d.sid, 40), isOrder ? "Commande" : txt(d.step || "Numéro donné", 40)]);
    return;
  }
  var row = sh.getRange(r, 1, 1, 14).getValues()[0];
  if (d.produit) row[1] = txt(d.produit);
  if (d.qte) row[2] = Number(d.qte);
  if (d.prix) row[3] = Number(d.prix);
  if (d.zone) row[4] = txt(d.zone, 30);
  if (d.lieu) row[5] = txt(d.lieu);
  if (d.tel) row[6] = "'" + txt(d.tel, 25);
  if (d.jour) row[7] = txt(d.jour, 30);
  if (isOrder) {
    if (String(row[8]) === "Prospect" || !row[8]) row[8] = "Nouvelle";
    row[13] = "Commande";
  } else if (d.step) {
    row[13] = laterStep(String(row[13] || ""), txt(d.step, 40));
  }
  row[6] = String(row[6]).charAt(0) === "'" ? row[6] : "'" + row[6];
  sh.getRange(r, 1, 1, 14).setValues([row]);
}

// ===================== AGENCE (clients pub : Offre Fêtes…) =====================
// Onglet « Clients Pub » du Sheet WillShop, créé tout seul au premier prospect. Séparé des commandes de la boutique.
var AG_HEAD = ["Date", "Offre", "Session", "Prénom", "Commerce (nom)", "WhatsApp", "Type de commerce", "Pub déjà ?", "Carte", "Page Facebook",
  "Rendez-vous", "Quand", "Lieu", "Dernière étape", "Statut", "Encaissé (F)", "Livraison prévue", "Retouches (sur 1)", "Note", "Mise à jour",
  "Pub lancée le", "Acompte le"];
var AG_STEPS = ["Arrivée", "Intéressé", "Commerce", "Pub", "Preuve vue", "Vidéo lancée", "Offre vue", "Question WhatsApp", "Budget pub", "Page Facebook", "Rendez-vous", "Numéro donné", "Règles acceptées", "Récap vu", "Clic WhatsApp"];
var AG_STATUTS = ["Visiteur", "Prospect", "RDV demandé", "RDV fait", "Acompte payé", "En production", "Pub lancée", "Terminé", "Perdu"];
function agSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID), sh = ss.getSheetByName("Clients Pub");
  if (sh) return sh;
  sh = ss.insertSheet("Clients Pub");
  sh.appendRow(AG_HEAD); sh.setFrozenRows(1); sh.getRange(1, 1, 1, AG_HEAD.length).setFontWeight("bold").setBackground("#0B4A36").setFontColor("#FFFFFF");
  sh.getRange(2, 15, 2000, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(AG_STATUTS).build());
  return sh;
}
// Pour l'app (onglet Agence) : toutes les lignes de « Clients Pub »
var AG_KEYS = ["date", "offre", "sid", "nom", "ent", "tel", "com", "pub", "carte", "page", "rdv", "quand", "lieu", "etape", "statut", "encaisse", "livraison",
  "retouches", "note", "maj", "pubLe", "acompteLe"];
function agData_() {
  var sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName("Clients Pub"), out = [];
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, AG_KEYS.length).getValues().forEach(function (r) {
    var o = {}; AG_KEYS.forEach(function (k, j) { o[k] = acaIso(r[j]); });
    o.tel = String(o.tel || "").replace(/^'/, ""); if (o.sid) out.push(o);
  });
  return out;
}
// Mise à jour depuis l'app. Le planning se remplit tout seul : acompte → livraison à +2 jours ; pub lancée → date du jour.
function agUpdate_(p) {
  var sh = agSheet_(), r = findRow(sh, 3, p.sid);
  if (!r) throw new Error("Client introuvable");
  var row = sh.getRange(r, 1, 1, AG_KEYS.length).getValues()[0], f = p.fields || {}, now = new Date();
  if (f.statut !== undefined) {
    if (AG_STATUTS.indexOf(String(f.statut)) < 0) throw new Error("Statut inconnu");
    row[14] = String(f.statut);
    if (f.statut === "Acompte payé") {
      if (!row[15]) row[15] = Number(p.avance) || 7500;
      if (!row[21]) row[21] = now;
      if (!row[16]) { var l = new Date(now); l.setDate(l.getDate() + 2); l.setHours(0, 0, 0, 0); row[16] = l; }
    }
    if (f.statut === "Pub lancée" && !row[20]) row[20] = now;
  }
  if (f.encaisse !== undefined) row[15] = Number(f.encaisse) || "";
  if (f.livraison !== undefined) row[16] = f.livraison ? new Date(f.livraison) : "";
  if (f.pubLe !== undefined) row[20] = f.pubLe ? new Date(f.pubLe) : "";
  if (f.retouches !== undefined) row[17] = Math.max(0, Number(f.retouches) || 0);
  [["note", 18, 500], ["nom", 3, 60], ["ent", 4, 60], ["quand", 11, 40], ["lieu", 12, 60]].forEach(function (c) { if (f[c[0]] !== undefined) row[c[1]] = String(f[c[0]]).slice(0, c[2]); });
  if (f.tel !== undefined) row[5] = String(f.tel).replace(/[^\d+ ]/g, "").slice(0, 25);
  if (row[5]) row[5] = "'" + String(row[5]).replace(/^'/, "");
  row[19] = now;
  sh.getRange(r, 1, 1, AG_KEYS.length).setValues([row]);
  return true;
}
// Client venu hors tunnel (WhatsApp direct, bouche-à-oreille…)
function agAdd_(p) {
  var sh = agSheet_(), now = new Date(), sid = "m" + now.getTime().toString(36);
  sh.appendRow([now, String(p.offre || "Offre Fêtes 15 000"), sid, String(p.nom || "").slice(0, 60), String(p.ent || "").slice(0, 60), "'" + String(p.tel || "").slice(0, 25),
    String(p.com || "").slice(0, 60), "", "", "", "", String(p.quand || "").slice(0, 40), "", "Ajout manuel", p.quand ? "RDV demandé" : "Prospect", "", "", "", String(p.note || "").slice(0, 500), now, "", ""]);
  return sid;
}
function upsertAgence(d) {
  var sh = agSheet_(), now = new Date(), r = findRow(sh, 3, d.sid);
  var statut = (d.step === "Clic WhatsApp" || d.reserve) ? "RDV demandé" : (d.tel ? "Prospect" : "Visiteur");
  var step = txt(d.step || "Arrivée", 40);
  if (!r) {
    sh.appendRow([now, txt(d.produit), txt(d.sid, 40), txt(d.nom, 60), txt(d.ent, 60), d.tel ? "'" + txt(d.tel, 25) : "", txt(d.com, 60), txt(d.pub, 30),
      txt(d.carte, 20), txt(d.page, 10), txt(d.rdv, 20), txt(d.quand, 40), txt(d.lieu, 60), step, statut, "", "", "", "", now, "", ""]);
    return;
  }
  var row = sh.getRange(r, 1, 1, 20).getValues()[0];
  [[3, "nom", 60], [4, "ent", 60], [6, "com", 60], [7, "pub", 30], [8, "carte", 20], [9, "page", 10], [10, "rdv", 20], [11, "quand", 40], [12, "lieu", 60]]
    .forEach(function (c) { if (d[c[1]] != null && d[c[1]] !== "") row[c[0]] = txt(d[c[1]], c[2]); });
  if (d.tel) row[5] = "'" + txt(d.tel, 25); else if (row[5]) row[5] = "'" + String(row[5]).replace(/^'/, "");
  if (AG_STEPS.indexOf(step) > AG_STEPS.indexOf(String(row[13]))) row[13] = step;
  if (AG_STATUTS.indexOf(statut) > AG_STATUTS.indexOf(String(row[14]))) row[14] = statut; // ne rétrograde jamais (statuts mis à la main inclus)
  row[19] = now;
  sh.getRange(r, 1, 1, 20).setValues([row]);
}

// ===================== PROSPECTION (Willy Tiendre) =====================
// Onglet « Prospection » du Sheet WillShop : les entreprises à contacter. Les messages partent à la main depuis WhatsApp, jamais d'ici.
var PR_HEAD = ["Date", "ID", "Entreprise", "Contact", "Produit", "WhatsApp", "Lieu", "Lien pub", "Message", "Message de relance", "Statut", "Contacté le", "Relance le", "Relances", "Note", "Mise à jour", "Fiche client",
  "Démo (adresse)", "Démo (contenu)", "Démo ouverte le", "Démo étape"];
var PR_KEYS = ["date", "id", "nom", "contact", "produit", "tel", "lieu", "lien", "message", "relance", "statut", "contacteLe", "relanceLe", "relances", "note", "maj", "client", "slug", "demo", "vueLe", "vueEtape"];
var PR_STATUTS = ["À contacter", "Contacté", "A répondu", "Prototype envoyé", "Appel", "Client", "Perdu"];
var PR_TXT = { nom: 80, contact: 60, produit: 120, tel: 25, lieu: 80, lien: 300, message: 1500, relance: 800, note: 800 };
function prSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID), sh = ss.getSheetByName("Prospection");
  if (sh) return sh;
  sh = ss.insertSheet("Prospection");
  sh.appendRow(PR_HEAD); sh.setFrozenRows(1); sh.getRange(1, 1, 1, PR_HEAD.length).setFontWeight("bold").setBackground("#0B4A36").setFontColor("#FFFFFF");
  return sh;
}
function prCell_(k, v) { // texte seulement : jamais lu comme une formule par le Sheet
  v = String(v == null ? "" : v).slice(0, PR_TXT[k]);
  return k === "tel" ? (v ? "'" + v.replace(/[^\d+ ]/g, "") : "") : (/^[=+\-@']/.test(v) ? "'" + v : v);
}
function prTel_(t) { return String(t || "").replace(/\D/g, "").slice(-8); }
function prData_() {
  var sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName("Prospection"), out = [];
  if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, PR_KEYS.length).getValues().forEach(function (r) {
    var o = {}; PR_KEYS.forEach(function (k, j) { o[k] = acaIso(r[j]); });
    o.tel = String(o.tel || "").replace(/^'/, ""); if (o.id) out.push(o);
  });
  return out;
}
function prUpdate_(p) {
  var sh = prSheet_(), r = findRow(sh, 2, p.id);
  if (!r) throw new Error("Prospect introuvable");
  var row = sh.getRange(r, 1, 1, PR_KEYS.length).getValues()[0], f = p.fields || {}, now = new Date(), ix = function (k) { return PR_KEYS.indexOf(k); };
  Object.keys(PR_TXT).forEach(function (k) { row[ix(k)] = prCell_(k, f[k] !== undefined ? f[k] : row[ix(k)]); });
  if (f.statut !== undefined) {
    if (PR_STATUTS.indexOf(String(f.statut)) < 0) throw new Error("Statut inconnu");
    row[ix("statut")] = String(f.statut);
    if (f.statut === "Contacté") {
      if (!row[ix("contacteLe")]) row[ix("contacteLe")] = now;
      if (!row[ix("relanceLe")] && !Number(row[ix("relances")])) { var d = new Date(now); d.setDate(d.getDate() + 2); d.setHours(0, 0, 0, 0); row[ix("relanceLe")] = d; }
    } else row[ix("relanceLe")] = "";
    if (f.statut === "À contacter") { row[ix("contacteLe")] = ""; row[ix("relances")] = 0; }
  }
  if (f.relanceLe !== undefined) row[ix("relanceLe")] = f.relanceLe ? new Date(f.relanceLe) : "";
  if (p.relancer) { row[ix("relances")] = (Number(row[ix("relances")]) || 0) + 1; row[ix("relanceLe")] = ""; }
  row[ix("maj")] = now;
  sh.getRange(r, 1, 1, PR_KEYS.length).setValues([row]);
  return true;
}
function prAdd_(p) {
  var sh = prSheet_(), now = new Date(), t = prTel_(p.tel), id = "p" + now.getTime().toString(36);
  if (!String(p.nom || "").trim() || t.length < 8) throw new Error("Il faut un nom et un numéro valide");
  if (prData_().some(function (x) { return prTel_(x.tel) === t; })) throw new Error("Ce numéro est déjà dans la liste");
  sh.appendRow(PR_KEYS.map(function (k) { return PR_TXT[k] ? prCell_(k, p[k]) : k === "date" || k === "maj" ? now : k === "id" ? id : k === "statut" ? "À contacter" : k === "relances" ? 0 : ""; }));
  return id;
}
// Démo publique : renvoie seulement le nom et le contenu de l'exemple. Jamais le numéro, le statut ni les notes.
function prDemo_(slug) {
  var x = prData_().filter(function (p) { return p.slug && String(p.slug) === String(slug); })[0], d = null;
  if (x) try { d = JSON.parse(x.demo); } catch (e) {}
  return d ? { ok: true, demo: { nom: d.nom || x.nom, d: d } } : { ok: false };
}
var PR_VUES = ["Ouverte", "Commande testée", "Veut en parler"];
function prVue_(d) { // l'étape ne recule jamais ; aucune ligne n'est créée
  var n = PR_VUES.indexOf(String(d.etape)), sh = prSheet_(), r = n < 0 ? 0 : findRow(sh, PR_KEYS.indexOf("slug") + 1, txt(d.demoVue, 60));
  if (!r) return;
  var c = sh.getRange(r, PR_KEYS.indexOf("vueLe") + 1, 1, 2), v = c.getValues()[0];
  if (n > PR_VUES.indexOf(String(v[1]))) c.setValues([[v[0] || new Date(), PR_VUES[n]]]);
}
// L'avance est reçue : crée la fiche dans « Clients Pub » et ferme le prospect. Deux clics ne créent qu'une seule fiche.
function prClient_(p) {
  var sh = prSheet_(), r = findRow(sh, 2, p.id);
  if (!r) throw new Error("Prospect introuvable");
  var o = {}, row = sh.getRange(r, 1, 1, PR_KEYS.length).getValues()[0]; PR_KEYS.forEach(function (k, j) { o[k] = row[j]; });
  if (o.client) return o.client;
  var montant = Number(p.montant) || 0; if (montant <= 0) throw new Error("Mets le montant reçu");
  var now = new Date(), sid = "m" + now.getTime().toString(36), liv = p.livraison ? new Date(p.livraison) : "";
  agSheet_().appendRow([now, txt(p.offre, 60), sid, prCell_("contact", o.contact || o.nom), o.contact ? prCell_("nom", o.nom) : "", "'" + String(o.tel).replace(/^'/, ""), prCell_("produit", o.produit),
    "", "", "", "", "", "", "Prospection", "Acompte payé", montant, liv, "", prCell_("note", (o.lieu ? "Lieu : " + o.lieu + "\n" : "") + (o.note || "")), now, "", now]);
  sh.getRange(r, PR_KEYS.indexOf("client") + 1).setValue(sid);
  prUpdate_({ id: p.id, fields: { statut: "Client" } });
  return sid;
}

// ===================== AGENDA (tunnel Starter Pack) =====================
// Le tunnel ne propose que les créneaux libres du Google Agenda principal du propriétaire du script.
// Tout événement de l'agenda bloque le créneau (production, autre client, perso…). Un événement « toute la journée » bloque la journée,
// sauf si son titre commence par « ~ » (ex. « ~ Anniversaire de maman » ne bloque rien).
// Heure de Ouagadougou = GMT : tous les calculs sont faits en GMT.
var RDV_CFG = { heures: [9, 11, 15, 17], jours: 5, scan: 14, delaiH: 2, dureeSlotMin: 60, dureeRdv: { "Rencontre": 60 }, dureeDefaut: 30 };
var JOURS_FR = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
var MOIS_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
function rdvJour_(d) { return JOURS_FR[d.getUTCDay()] + " " + d.getUTCDate() + " " + MOIS_FR[d.getUTCMonth()]; }
function rdvLibre_(evs, a, b) {
  for (var i = 0; i < evs.length; i++) {
    var e = evs[i];
    if (e.isAllDayEvent()) { if (String(e.getTitle()).charAt(0) !== "~") return false; continue; }
    if (e.getStartTime() < b && e.getEndTime() > a) return false;
  }
  return true;
}
// Liste des jours avec leurs heures libres : [{date:"2026-11-20", jour:"Vendredi 20 nov.", heures:[{h:9, iso:"…"}]}]
function creneaux_() {
  var cal = CalendarApp.getDefaultCalendar(), now = new Date(), out = [], min = now.getTime() + RDV_CFG.delaiH * 3600e3;
  var d0 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (var k = 0; k < RDV_CFG.scan && out.length < RDV_CFG.jours; k++) {
    var day = new Date(d0.getTime() + k * 864e5);
    if (day.getUTCDay() === 0) continue; // pas le dimanche
    var evs = cal.getEvents(day, new Date(day.getTime() + 864e5)), hs = [];
    RDV_CFG.heures.forEach(function (h) {
      var a = new Date(day.getTime() + h * 3600e3), b = new Date(a.getTime() + RDV_CFG.dureeSlotMin * 60e3);
      if (a.getTime() >= min && rdvLibre_(evs, a, b)) hs.push({ h: h, iso: a.toISOString() });
    });
    if (hs.length) out.push({ date: day.toISOString().slice(0, 10), jour: rdvJour_(day), heures: hs });
  }
  return out;
}
// Réserve le créneau choisi dans le tunnel : vérifie qu'il est encore libre, crée l'événement, met la fiche en « RDV demandé ».
function rdvReserve_(d) {
  var a = new Date(d.slot);
  if (isNaN(a)) return { ok: false, error: "Créneau invalide" };
  var libre = creneaux_().some(function (j) { return j.heures.some(function (x) { return x.iso === a.toISOString(); }); });
  if (!libre) return { ok: false, pris: true, jours: creneaux_() };
  var mode = txt(d.rdv, 20) || "Appel", dur = RDV_CFG.dureeRdv[mode] || RDV_CFG.dureeDefaut;
  var b = new Date(a.getTime() + dur * 60e3), quand = rdvJour_(a) + " à " + a.getUTCHours() + " h";
  var titre = "📅 " + mode + " · " + (txt(d.nom, 40) || "Client") + (d.ent ? " (" + txt(d.ent, 40) + ")" : "");
  var desc = "Starter Pack — rendez-vous pris dans le tunnel\nWhatsApp : " + txt(d.tel, 25) + "\nDomaine : " + txt(d.com, 60) +
    "\nPub déjà faite : " + txt(d.pub, 40) + (d.lieu ? "\nLieu : " + txt(d.lieu, 60) : "") + "\nhttps://wa.me/226" + String(d.tel || "").replace(/\D/g, "").slice(-8);
  CalendarApp.getDefaultCalendar().createEvent(titre, a, b, { description: desc, location: mode === "Rencontre" ? txt(d.lieu, 60) : "" });
  d.quand = quand; d.reserve = 1; d.step = "Rendez-vous"; upsertAgence(d);
  return { ok: true, quand: quand };
}

// ===================== ACADÉMIE (formations) =====================
// Les formations vont dans un Sheet séparé « WillShop Académie », pas dans les commandes de la boutique.
var ACADEMIE_ID = "1Zdj2DA8Zh_iHEfdvYg6GdFTNMSsjth0v8W2-TXOxIhU";
// Ordre des étapes (anciens tunnels + tunnel Vanessa « Personnage IA »). Une étape ne recule jamais.
var ACA_STEPS = ["Arrivée", "Intéressé", "Objectif", "Blocage", "Solution vue", "Extrait lancé", "Extrait vu", "Formation vue", "Aperçu vu", "Offre vue", "Hésite", "Vidéo gratuite",
  "Question", "Numéro donné", "Clic WhatsApp", "Commande", "Achat"];
var ACA_RANK = { "Visiteur": 0, "Prospect": 1, "Veut payer": 2, "Acompte": 3, "Payé": 4, "Perdu": 4 };

// Onglet Prospects : A Date | B Formation | C Session | D Nom | E WhatsApp | F Pays | G Objectif | H Dernière étape | I Statut
//                    J Montant payé | K Date paiement | L Accès donné | M Relances | N Dernière relance | O Note | P Mise à jour
function upsertAcademie(d) {
  var sh = SpreadsheetApp.openById(ACADEMIE_ID).getSheetByName("Prospects");
  var now = new Date();
  var achat = d.type === "achat";
  var step = achat ? "Achat" : (d.type === "order" ? txt(d.step || "Commande", 40) : txt(d.step || "Arrivée", 40));
  var statut = achat ? "Payé" : (d.type === "order" ? "Veut payer" : (d.tel ? "Prospect" : "Visiteur"));
  var r = findRow(sh, 3, d.sid);
  if (!r) {
    sh.appendRow([now, txt(d.produit), txt(d.sid, 40), txt(d.nom, 60), d.tel ? "'" + txt(d.tel, 25) : "", txt(d.zone, 30),
      txt(d.lieu || d.veut, 40), step, statut, achat ? Number(d.montant) || "" : "", achat ? now : "", "", 0, "", txt(d.mode ? "Clic : " + d.mode : d.note, 200), now, "", txt(d.source, 40)]);
    return;
  }
  var row = sh.getRange(r, 1, 1, 16).getValues()[0];
  if (d.nom) row[3] = txt(d.nom, 60);
  if (d.tel) row[4] = "'" + txt(d.tel, 25);
  else if (row[4]) row[4] = "'" + String(row[4]).replace(/^'/, "");
  if (d.zone) row[5] = txt(d.zone, 30);
  if (d.lieu || d.veut) row[6] = txt(d.lieu || d.veut, 40);
  if (ACA_STEPS.indexOf(step) > ACA_STEPS.indexOf(String(row[7]))) row[7] = step;
  if ((ACA_RANK[statut] || 0) > (ACA_RANK[String(row[8])] || 0)) row[8] = statut; // ne rétrograde jamais un statut
  if (achat) { if (!row[9]) row[9] = Number(d.montant) || ""; if (!row[10]) row[10] = now; }
  if (d.mode && String(row[14]).indexOf(d.mode) < 0) row[14] = (row[14] ? row[14] + " · " : "") + "Clic : " + txt(d.mode, 30);
  row[15] = now;
  sh.getRange(r, 1, 1, 16).setValues([row]);
  if (d.source && !sh.getRange(r, 18).getValue()) sh.getRange(r, 18).setValue(txt(d.source, 40)); // R : Source (première visite)
}

// ===================== API de l'app « WillShop Académie » =====================
// L'app envoie {app:1, action, pin, p}. Le PIN est dans l'onglet Config (B1) du Sheet Académie.
var ACA_COLS = ["date", "formation", "sid", "nom", "tel", "pays", "objectif", "etape", "statut", "montant", "datePaiement",
  "acces", "relances", "derniereRelance", "note", "maj", "progression", "source"];

function acaJson(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function acaIso(v) { return v instanceof Date ? v.toISOString() : v; }

function acaCheckPin(ss, pin) {
  var cache = CacheService.getScriptCache(), fails = Number(cache.get("aca_fails") || 0);
  if (fails >= 8) throw new Error("Trop d'essais. Réessaie dans 10 minutes.");
  var good = String(ss.getSheetByName("Config").getRange("B1").getValue()).replace(/^'/, "").trim();
  if (!good || String(pin || "").trim() !== good) { cache.put("aca_fails", String(fails + 1), 600); throw new Error("Code PIN incorrect"); }
  cache.remove("aca_fails");
}

function acaData(ss) {
  var sh = ss.getSheetByName("Prospects"), last = sh.getLastRow(), rows = [];
  if (last >= 2) sh.getRange(2, 1, last - 1, 18).getValues().forEach(function (r, i) {
    var o = { row: i + 2 };
    ACA_COLS.forEach(function (k, j) { o[k] = acaIso(r[j]); });
    o.tel = String(o.tel || "").replace(/^'/, "");
    rows.push(o);
  });
  var rl = ss.getSheetByName("Relances"), seq = [];
  if (rl.getLastRow() >= 2) rl.getRange(2, 1, rl.getLastRow() - 1, 4).getValues().forEach(function (r) {
    if (r[0] && r[3]) seq.push({ pour: String(r[0]), jour: Number(r[1]) || 0, titre: String(r[2]), message: String(r[3]) });
  });
  var cfg = {}, cf = ss.getSheetByName("Config").getRange("A2:B10").getValues();
  cf.forEach(function (r) { if (r[0]) cfg[String(r[0])] = String(r[1]); });
  var tb = ss.getSheetByName("Tableau de bord").getRange("B4:B9").getValues().map(function (r) { return Number(r[0]) || 0; });
  var bp = ss.getSheetByName("Budget pub"), pub = 0, blocs = [];
  if (bp.getLastRow() >= 2) bp.getRange(2, 1, bp.getLastRow() - 1, 10).getValues().forEach(function (r) {
    pub += Number(r[3]) || 0;
    if (r[0]) blocs.push({ bloc: r[0], du: acaIso(r[1]), au: acaIso(r[2]), pub: Number(r[3]) || 0, ventes: Number(r[4]) || 0, encaisse: Number(r[5]) || 0,
      reinjecter: Number(r[7]) || 0, epargner: Number(r[8]) || 0, parJour: Number(r[9]) || 0 });
  });
  var agence = []; try { agence = agData_(); } catch (e) {}
  var prospection = prData_();
  return { prospects: rows, sequence: seq, config: cfg, agence: agence, prospection: prospection,
    params: { budget: tb[0], prix: tb[1], bonus: tb[2], reinjection: tb[3], coutMax: tb[4], objectif: tb[5] }, pub: pub, blocs: blocs,
    now: new Date().toISOString() };
}

// Met à jour une ligne retrouvée par sa session (jamais par numéro de ligne seul : le Sheet peut bouger)
function acaUpdate(ss, p) {
  var sh = ss.getSheetByName("Prospects"), r = findRow(sh, 3, p.sid);
  if (!r) throw new Error("Prospect introuvable");
  var row = sh.getRange(r, 1, 1, 17).getValues()[0], f = p.fields || {}, now = new Date();
  if (f.statut !== undefined) {
    if (f.statut === "Payé" && String(row[8]) !== "Payé") { row[12] = 0; row[13] = ""; if (!row[10]) row[10] = now; }
    if (f.statut === "Acompte" && !row[10]) row[10] = now;
    row[8] = String(f.statut);
  }
  if (f.montant !== undefined) row[9] = Number(f.montant) || "";
  if (f.acces !== undefined) row[11] = f.acces ? "Oui" : "";
  if (f.note !== undefined) row[14] = String(f.note).slice(0, 500);
  if (f.nom !== undefined) row[3] = String(f.nom).slice(0, 60);
  if (f.tel !== undefined) row[4] = String(f.tel).replace(/[^\d+ ]/g, "").slice(0, 25);
  if (f.progression !== undefined) row[16] = Math.max(0, Math.min(8, Number(f.progression) || 0));
  if (p.relance) { row[12] = (Number(row[12]) || 0) + 1; row[13] = now; }
  if (row[4]) row[4] = "'" + String(row[4]).replace(/^'/, "");
  row[15] = now;
  sh.getRange(r, 1, 1, 17).setValues([row]);
  return true;
}

// Ajoute un contact venu directement sur WhatsApp (hors tunnel)
function acaAdd(ss, p) {
  var sh = ss.getSheetByName("Prospects"), now = new Date();
  var sid = "m" + now.getTime().toString(36);
  sh.appendRow([now, "Formation Vidéos IA", sid, String(p.nom || "").slice(0, 60), "'" + String(p.tel || "").slice(0, 25), String(p.pays || "Burkina"),
    "WhatsApp direct", "Numéro donné", "Prospect", "", "", "", 0, "", String(p.note || "").slice(0, 500), now, 0]);
  return sid;
}

// Change le code PIN (case B1 de l'onglet Config). L'ancien PIN a déjà été vérifié.
function acaPin(ss, p) {
  var n = String(p.nouveau || "").trim();
  if (!/^\d{4,12}$/.test(n)) throw new Error("Le PIN doit avoir 4 à 12 chiffres");
  ss.getSheetByName("Config").getRange("B1").setValue("'" + n);
  return true;
}

function acaApi(d) {
  var ss = SpreadsheetApp.openById(ACADEMIE_ID);
  try {
    acaCheckPin(ss, d.pin);
    if (d.action === "data") return acaJson({ ok: true, data: acaData(ss) });
    if (d.action === "update") return acaJson({ ok: true, data: acaUpdate(ss, d.p || {}) });
    if (d.action === "add") return acaJson({ ok: true, data: acaAdd(ss, d.p || {}) });
    if (d.action === "pin") return acaJson({ ok: true, data: acaPin(ss, d.p || {}) });
    if (d.action === "agUpdate") return acaJson({ ok: true, data: agUpdate_(d.p || {}) });
    if (d.action === "agAdd") return acaJson({ ok: true, data: agAdd_(d.p || {}) });
    if (d.action === "prUpdate") return acaJson({ ok: true, data: prUpdate_(d.p || {}) });
    if (d.action === "prAdd") return acaJson({ ok: true, data: prAdd_(d.p || {}) });
    if (d.action === "prClient") return acaJson({ ok: true, data: prClient_(d.p || {}) });
    return acaJson({ ok: false, error: "Action inconnue" });
  } catch (err) {
    return acaJson({ ok: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.tryLock(15000);
  try {
    var d = JSON.parse(e.postData.contents);
    if (d.app) return acaApi(d);
    if (d.demoVue) { prVue_(d); return ContentService.createTextOutput("ok"); }
    if (d.agence && d.type === "rdv") return acaJson(rdvReserve_(d));
    if (d.agence) { upsertAgence(d); return ContentService.createTextOutput("ok"); }
    if (/^Formation/i.test(String(d.produit || ""))) { upsertAcademie(d); return ContentService.createTextOutput("ok"); }
    var ss = SpreadsheetApp.openById(SHEET_ID);
    if (d.type === "order" || !d.type) d.step = "Commande";
    if (d.sid) upsertVisit(ss, d);
    if (d.type === "lead" || d.type === "order" || !d.type) upsertCommande(ss, d);
    else if (d.sid && (d.zone || d.jour || d.step)) upsertCommande(ss, d); // met à jour un prospect existant
    return ContentService.createTextOutput("ok");
  } catch (err) {
    return ContentService.createTextOutput("erreur");
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  if (e && e.parameter && e.parameter.demo) {
    try { return acaJson(prDemo_(e.parameter.demo)); } catch (err) { return acaJson({ ok: false }); }
  }
  if (e && e.parameter && e.parameter.dispo) {
    try { return acaJson({ ok: true, jours: creneaux_() }); } catch (err) { return acaJson({ ok: false, error: String(err.message || err) }); }
  }
  return ContentService.createTextOutput("WillShop commandes : actif");
}

// À lancer UNE fois depuis l'éditeur (Exécuter) pour autoriser l'accès à Google Agenda. Affiche les créneaux libres dans le journal.
function autoriserAgenda() { Logger.log(JSON.stringify(creneaux_())); }
