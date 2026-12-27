/* Mini-vidéo pub « Pastel Pop » de 8 s, dessinée sur un canvas. Une photo, un nom, un prix : aucune IA, aucun crédit.
   MiniVideo.draw(ctx, t, d, img, largeur) ; d = { hook, produit, phrase, prix, livraison, boutique, exemple } */
(function () {
  var W = 1080, H = 1350, DUR = 8, CREME = "#F7F5EF", NOIR = "#141414", VERT = "#CFE0B8", OLIVE = "#4E5A1E", JAUNE = "#F6D86B", ROSE = "#F2B6DC", F = "Manrope, system-ui, sans-serif";
  function cl(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function seg(t, a, d) { return cl((t - a) / d); }
  function out(x) { return 1 - Math.pow(1 - x, 3); }
  function io(x) { return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
  function back(x) { var c = 1.5; return x <= 0 ? 0 : 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); }
  function font(c, px, w) { c.font = (w || 800) + " " + px + "px " + F; if ("letterSpacing" in c) c.letterSpacing = (px > 60 ? -px * .03 : 0) + "px"; }
  function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  /* Plus grande taille qui tient dans la largeur et le nombre de lignes */
  function fit(c, txt, max, min, w, n) {
    var ws = String(txt || "").trim().replace(/([«]) /g, "$1\u00a0").replace(/ ([»?!:;])/g, "\u00a0$1").split(/[ \n\t]+/), px, ls;
    for (px = max; px >= min; px -= 4) {
      font(c, px); ls = [[]]; var ok = true;
      ws.forEach(function (m) { var l = ls[ls.length - 1]; if (l.length && c.measureText(l.concat(m).join(" ")).width > w) ls.push([m]); else l.push(m); if (c.measureText(m).width > w) ok = false; });
      if (ok && ls.length <= n) break;
    }
    return { px: Math.max(px, min), ls: ls.slice(0, n) };
  }
  function lignes(c, f, y, col, lh) { font(c, f.px); c.fillStyle = col; c.textAlign = "center"; f.ls.forEach(function (l, i) { c.fillText(l.join(" "), W / 2, y + i * f.px * (lh || 1.08), W - 80); }); }
  /* La photo entière, jamais coupée, dans une carte à coins ronds */
  function photo(c, im, x, y, bw, bh, rot, sc, zoom) {
    var iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height, k = Math.min(bw / iw, bh / ih), w = iw * k, h = ih * k;
    c.save(); c.translate(x, y); c.rotate(rot); c.scale(sc, sc);
    c.save(); c.shadowColor = "rgba(20,20,20,.28)"; c.shadowBlur = 46 * (c._k || 1); c.shadowOffsetY = 22 * (c._k || 1); c.fillStyle = "#fff"; rr(c, -w / 2, -h / 2, w, h, 34); c.fill(); c.restore();
    c.save(); rr(c, -w / 2, -h / 2, w, h, 34); c.clip(); var z = zoom || 1; c.drawImage(im, -w * z / 2, -h * z / 2, w * z, h * z); c.restore();
    c.restore(); return { w: w, h: h };
  }
  function wa(c, x, y, r) { // rond vert + bulle : simple repère, pas le logo officiel
    c.fillStyle = "#22C55E"; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.fillStyle = "#fff"; c.beginPath(); c.arc(x, y - r * .06, r * .52, 0, 7); c.fill(); c.beginPath(); c.moveTo(x - r * .5, y + r * .62); c.lineTo(x - r * .4, y + r * .1); c.lineTo(x, y + r * .42); c.fill();
  }
  function argent(p) { var n = String(p == null ? "" : p).replace(/\s/g, ""); return /^\d+$/.test(n) ? n.replace(/\B(?=(\d{3})+$)/g, " ") + " F" : String(p || ""); }

  function draw(c, t, d, im, larg) {
    var k = larg / W; c.setTransform(k, 0, 0, k, 0, 0); c._k = k; c.globalAlpha = 1; c.textBaseline = "alphabetic";
    c.fillStyle = CREME; c.fillRect(0, 0, W, H);
    /* 1. L'accroche (0 → 2,5 s) */
    if (t < 2.9) {
      c.save(); font(c, 400); c.fillStyle = "rgba(20,20,20,.045)"; c.textAlign = "left"; c.fillText(String(d.produit || d.boutique || "").toUpperCase(), 40 - t * 130, 760); c.restore();
      var f = fit(c, d.hook, 132, 60, W - 130, 4), n = 0, y0 = 235; c.textAlign = "left"; font(c, f.px);
      f.ls.forEach(function (l, i) {
        var tot = c.measureText(l.join(" ")).width, x = (W - tot) / 2;
        l.forEach(function (m) { var a = out(seg(t, n * .17 - .42, .38)); c.globalAlpha = a; c.fillStyle = NOIR; c.fillText(m, x, y0 + i * f.px * 1.08 + (1 - a) * 40); x += c.measureText(m + " ").width; n++; });
      });
      c.globalAlpha = 1; var bas = y0 + (f.ls.length - 1) * f.px * 1.08 + 70, up = back(seg(t, -.25, .6));
      photo(c, im, W / 2, (bas + H - 60) / 2 + (1 - up) * 300 + Math.sin(t * 2.2) * 8, 800, Math.min(640, H - bas - 90), -.045 + Math.sin(t * 1.7) * .012, 1, 1.02);
    }
    /* 2. Le produit (2,3 → 5 s) */
    var a2 = io(seg(t, 2.3, .45));
    if (a2 > 0 && t < 5.3) {
      c.save(); c.beginPath(); c.rect(0, H * (1 - a2), W, H); c.clip(); c.fillStyle = VERT; c.fillRect(0, 0, W, H);
      var s = back(seg(t, 2.55, .6)), z = 1.0 + seg(t, 2.6, 2.6) * .1;
      photo(c, im, W / 2, 520 + Math.sin(t * 2) * 7, 940, 760, (1 - s) * -.22 + Math.sin(t * 1.5) * .008, .55 + .45 * s, z);
      var a3 = out(seg(t, 2.95, .4)); c.globalAlpha = a3; var f2 = fit(c, d.produit, 104, 52, W - 120, 2); var yb = f2.ls.length > 1 ? 1000 : 1035; lignes(c, f2, yb + (1 - a3) * 40, OLIVE); c.globalAlpha = 1;
      if (d.phrase) { var p = back(seg(t, 3.35, .5)); if (p > 0) { font(c, 44, 700); var f3 = Math.min(44, 44 * (W - 220) / c.measureText(d.phrase).width); font(c, f3, 700); var pw = c.measureText(d.phrase).width + 130, py = yb + (f2.ls.length - 1) * f2.px * 1.08 + 85;
        c.save(); c.translate(W / 2, py); c.scale(p, p); c.fillStyle = "#fff"; rr(c, -pw / 2, -44, pw, 88, 44); c.fill(); c.fillStyle = "#6B7A2E"; c.beginPath(); c.arc(-pw / 2 + 48, 0, 25, 0, 7); c.fill(); c.strokeStyle = "#fff"; c.lineWidth = 6; c.lineCap = c.lineJoin = "round"; c.beginPath(); c.moveTo(-pw / 2 + 37, 1); c.lineTo(-pw / 2 + 45, 10); c.lineTo(-pw / 2 + 60, -8); c.stroke();
        c.fillStyle = NOIR; c.textAlign = "left"; c.fillText(d.phrase, -pw / 2 + 90, f3 * .36); c.restore(); } }
      c.restore();
    }
    /* 3. Le prix (4,8 → 6,5 s) */
    var a4 = io(seg(t, 4.8, .45));
    if (a4 > 0 && t < 6.9 && d.prix !== "") {
      c.save(); c.beginPath(); c.rect(0, 0, W, H * a4); c.clip(); c.fillStyle = JAUNE; c.fillRect(0, 0, W, H);
      for (var i = 0; i < 9; i++) { var u = seg(t, 4.95 + i * .06, 1.5); if (u > 0 && u < 1) { c.fillStyle = i % 2 ? "#E8921F" : "#F2A93B"; c.beginPath(); c.ellipse(90 + i * 113, -60 + u * u * (H + 160), 34 * Math.abs(Math.cos(t * 5 + i)) + 5, 34, 0, 0, 7); c.fill(); } }
      photo(c, im, W / 2, 330, 620, 430, .035 + Math.sin(t * 2) * .01, back(seg(t, 5.0, .5)), 1);
      var pr = back(seg(t, 5.15, .5)), px = argent(d.prix), fp = fit(c, px, 280, 90, W - 100, 1);
      c.save(); c.translate(W / 2, 830); c.scale(pr, pr); font(c, fp.px); c.fillStyle = NOIR; c.textAlign = "center"; c.fillText(px, 0, fp.px * .3, W - 80); c.restore();
      var a5 = out(seg(t, 5.5, .35)); c.globalAlpha = a5; lignes(c, fit(c, d.livraison, 62, 36, W - 140, 2), 1040 + (1 - a5) * 30, NOIR); c.restore();
    }
    /* 4. L'appel (6,45 → 8 s) */
    var a6 = io(seg(t, 6.35, .4)), a7 = io(seg(t, 6.6, .4));
    if (a6 > 0) { c.fillStyle = ROSE; c.fillRect(0, H * (1 - a6), W, H); }
    if (a7 > 0) {
      c.save(); c.beginPath(); c.rect(0, H * (1 - a7), W, H); c.clip(); c.fillStyle = CREME; c.fillRect(0, 0, W, H);
      photo(c, im, W / 2, 380, 760, 520, -.03 + Math.sin(t * 1.8) * .01, .7 + .3 * back(seg(t, 6.7, .5)), 1);
      var a8 = out(seg(t, 6.8, .35)); c.globalAlpha = a8; lignes(c, fit(c, d.boutique, 112, 52, W - 120, 2), 800 + (1 - a8) * 30, NOIR); c.globalAlpha = 1;
      var b = back(seg(t, 6.95, .45)) * (1 + Math.sin(Math.max(0, t - 7.3) * 9) * .018); c.save(); c.translate(W / 2, 1050); c.scale(b, b); c.fillStyle = NOIR; rr(c, -430, -72, 860, 144, 72); c.fill(); wa(c, -350, 0, 42); font(c, 50); c.fillStyle = "#fff"; c.textAlign = "left"; c.fillText("Commande sur WhatsApp", -280, 18, 660); c.restore();
      c.restore();
    }
    /* Signature */
    c.globalAlpha = 1; font(c, 30, 700); var sg = "Vidéo : Willy Tiendre", sw = c.measureText(sg).width;
    c.fillStyle = "rgba(255,255,255,.78)"; rr(c, W / 2 - sw / 2 - 26, H - 74, sw + 52, 52, 26); c.fill(); c.fillStyle = NOIR; c.textAlign = "center"; c.fillText(sg, W / 2, H - 38);
    if (d.exemple) { font(c, 30, 800); if ("letterSpacing" in c) c.letterSpacing = "2px"; var ew = c.measureText("EXEMPLE").width + 44; c.fillStyle = NOIR; rr(c, W - ew - 30, 30, ew, 54, 27); c.fill(); c.fillStyle = "#fff"; c.textAlign = "left"; c.fillText("EXEMPLE", W - ew - 8, 68); }
  }
  /* Photo du téléphone → image droite, 1400 px maximum */
  async function charger(file) { var b = await createImageBitmap(file, { imageOrientation: "from-image" }), k = Math.min(1, 1400 / Math.max(b.width, b.height)), c = document.createElement("canvas"); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext("2d").drawImage(b, 0, 0, c.width, c.height); return c; }
  /* Vrai fichier MP4, fabriqué sur l'appareil. Renvoie null si le téléphone ne sait pas le faire. */
  async function mp4(d, im, suivi) {
    if (!window.VideoEncoder || !window.Mp4Muxer) return null;
    var w = 720, h = 900, fps = 30, conf = null, essais = ["avc1.4d0028", "avc1.42e028", "avc1.42001f", "avc1.640028"];
    for (var i = 0; i < essais.length && !conf; i++) { var x = { codec: essais[i], width: w, height: h, bitrate: 2200000, framerate: fps, avc: { format: "avc" } }; try { if ((await VideoEncoder.isConfigSupported(x)).supported) conf = x; } catch (e) {} }
    if (!conf) return null;
    var cv = document.createElement("canvas"); cv.width = w; cv.height = h; var c = cv.getContext("2d"), err = null, M = window.Mp4Muxer,
      mux = new M.Muxer({ target: new M.ArrayBufferTarget(), video: { codec: "avc", width: w, height: h, frameRate: fps }, fastStart: "in-memory" }),
      enc = new VideoEncoder({ output: function (ch, meta) { mux.addVideoChunk(ch, meta); }, error: function (e) { err = e; } });
    enc.configure(conf);
    for (var n = 0; n < DUR * fps; n++) {
      if (err) throw err; draw(c, n / fps, d, im, w); var fr = new VideoFrame(cv, { timestamp: Math.round(n * 1e6 / fps), duration: Math.round(1e6 / fps) }); enc.encode(fr, { keyFrame: n % 60 === 0 }); fr.close();
      while (enc.encodeQueueSize > 8) await new Promise(function (r) { setTimeout(r, 4); });
      if (n % 10 === 0 && suivi) { suivi(n / (DUR * fps)); await new Promise(function (r) { setTimeout(r, 0); }); }
    }
    await enc.flush(); if (err) throw err; enc.close(); mux.finalize(); return new Blob([mux.target.buffer], { type: "video/mp4" });
  }
  window.MiniVideo = { DUR: DUR, W: W, H: H, draw: draw, charger: charger, mp4: mp4 };
})();
