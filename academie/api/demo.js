// Démo personnalisée (prospection Willy Tiendre) : /demo/<slug> → une seule page, remplie avec la ligne du Sheet « Prospection ».
// Rendue côté serveur pour que WhatsApp affiche le nom de la boutique dans l'aperçu du lien.
const fs = require("fs"), path = require("path");
const API = "https://script.google.com/macros/s/AKfycbxIaukPzsovSA39TKZa9FsETNUr4nGKl7N0KAHO2qWSqP1bmPygGyc98NEeLXJ06JEV/exec";
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
module.exports = async (req, res) => {
  const slug = String((req.query && req.query.s) || "").toLowerCase();
  let d = null, down = false;
  if (/^[a-z0-9-]{2,60}$/.test(slug)) {
    try { const j = await (await fetch(API + "?demo=" + slug, { redirect: "follow", signal: AbortSignal.timeout(9000) })).json(); if (j.ok) d = j.demo; }
    catch (e) { down = true; }
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", d ? "public, max-age=0, s-maxage=300, stale-while-revalidate=86400" : "no-store");
  if (!d) {
    res.statusCode = down ? 503 : 404;
    return res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Willy Tiendre</title><p style="font:18px system-ui;padding:40px;text-align:center">' + (down ? "La page met du temps à répondre. Réessayez dans un instant." : "Cet exemple n'existe plus.") + "</p>");
  }
  const t = "Exemple pour " + d.nom, desc = "Jouez le client pendant 30 secondes, puis regardez ce que vous recevez.", site = "https://will-academy.vercel.app";
  const meta = "<title>" + esc(t) + '</title><meta name="description" content="' + esc(desc) + '"><meta property="og:title" content="' + esc(t) + '"><meta property="og:description" content="' + esc(desc) +
    '"><meta property="og:type" content="website"><meta property="og:site_name" content="Willy Tiendre"><meta property="og:url" content="' + site + "/demo/" + slug + '"><meta property="og:image" content="' + site + '/icons/demo-apercu.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">';
  const html = fs.readFileSync(path.join(process.cwd(), "demo-page.html"), "utf8");
  res.end(html.replace("<!--META-->", () => meta).replace("/*DATA*/null", () => JSON.stringify(Object.assign({ slug }, d)).replace(/</g, "\\u003c")));
};
