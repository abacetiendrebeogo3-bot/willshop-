# Vidéos de prospection (≈ 20 s, 720x1280) filmées depuis la vraie démo. Aucun crédit IA.
# python3 academie/make-videos.py rows.json [slug…]   rows.json = [[slug, contenu de la colonne « Démo (contenu) », nom], …]  → academie/media/demos/<slug>.mp4
import json, os, subprocess, sys
import cv2, numpy as np
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); W, H, CAP, FPS = 720, 1280, 210, 25
rows = [r for r in json.load(open(sys.argv[1], encoding="utf-8")) if len(sys.argv) < 3 or r[0] in sys.argv[2:]]
page_html = open(os.path.join(HERE, "demo-page.html"), encoding="utf-8").read()
FONT = 'system-ui,Roboto,sans-serif'
def esc(s): return str(s).replace("&", "&amp;").replace("<", "&lt;")
def img(b): return cv2.imdecode(np.frombuffer(b, np.uint8), cv2.IMREAD_COLOR)
def card(pg, big, small, dark=False):
    bg, fg, ac = ("#14231C", "#fff", "#4ADE80") if dark else ("#FFF7E8", "#1d1a16", "#C2410C")
    pg.set_content(f'<body style="margin:0;width:360px;height:640px;background:{bg};color:{fg};font-family:{FONT};display:flex;flex-direction:column;justify-content:center;padding:28px;box-sizing:border-box"><div style="font-size:39px;font-weight:700;line-height:1.14;letter-spacing:-.01em;text-wrap:balance">{big}</div><div style="font-size:21px;line-height:1.4;margin-top:20px;color:{ac};font-weight:700">{small}</div></body>')
    return img(pg.screenshot())
def film(pg, slug, d, nom):
    seq = []  # (image, secondes, point touché ou None, défilement)
    name = d.get("nom", nom); up = name[0].upper() + name[1:]
    seq.append((card(pg, "Votre client commande en 30 secondes.", "Exemple pour " + esc(name)), 2.4, None, None))
    cap = pg.context.new_page(); cap.set_viewport_size({"width": 360, "height": CAP // 2})
    def bar(t, dark):
        cap.set_content(f'<body style="margin:0;height:{CAP//2}px;background:{"#0d1813" if dark else "#C2410C"};color:#fff;font:700 25px/1.2 {FONT};display:flex;align-items:center;padding:0 20px;box-sizing:border-box;text-wrap:balance">{esc(t)}</body>')
        return img(cap.screenshot())
    pg.set_viewport_size({"width": 360, "height": (H - CAP) // 2})
    html = page_html.replace("/*DATA*/null", json.dumps({"slug": slug, "nom": name, "d": d}, ensure_ascii=False).replace("<", "\\u003c")).replace("</style>", ".in{animation:none!important}*{transition:none!important}</style>")
    pg.route("**/*", lambda r: r.fulfill(body=html, content_type="text/html; charset=utf-8")); pg.goto("http://demo.local/?test")
    def beat(t, sec, sel=None, dark=False):
        pt = None
        if sel:
            b = pg.locator(sel).bounding_box(); pt = (int((b["x"] + b["width"] / 2) * 2), int((b["y"] + b["height"] / 2) * 2) + CAP)
        body = img(pg.screenshot()); fr = np.vstack([bar(t, dark), body]); seq.append((fr, sec, pt, None))
        if sel: pg.click(sel)
    beat("Il choisit son article", 2.2, ".p >> nth=0"); beat("Il répond en un geste", 1.7, ".c >> nth=1"); beat("Aucun message à taper", 1.7, ".c >> nth=0")
    beat("Il confirme", 1.9, ".b")
    # Écran du patron : une seule image haute, on se déplace dessus (y en pixels réels)
    view = H - CAP; full = lambda: img(pg.screenshot(full_page=True)); A = full()
    bx = pg.evaluate("(()=>{const r=document.querySelectorAll('.act button')[1].getBoundingClientRect();return [r.left+r.width/2,r.top+scrollY+r.height/2]})()")
    end = pg.evaluate("[...document.querySelectorAll('.o')].pop().getBoundingClientRect().bottom+scrollY+16")
    y1 = int(min(max(0, bx[1] * 2 - view * .72), A.shape[0] - view)); y2 = int(min(max(y1, end * 2 - view), A.shape[0] - view))
    pg.evaluate("document.querySelectorAll('.act button')[1].click()"); B = full()
    def boss(t, im, sec, ya, yb, pt=None): seq.append((np.vstack([bar(t, True), im]), sec, pt, (ya, yb)))
    boss("Et vous, vous recevez ça", A, 2.6, 0, 0)
    boss("Un geste pour préparer la livraison", A, 2.0, 0, y1, (int(bx[0] * 2), int(bx[1] * 2) - y1 + CAP))
    boss("Un geste pour préparer la livraison", B, 1.8, y1, y1)
    boss("Et aucun client n'est oublié", B, 2.8, y1, y2)
    pg.set_viewport_size({"width": 360, "height": 640}); seq.append((card(pg, "Vous en pensez quoi ?", "Répondez-moi ici.<br>Wilfried, Willy Tiendre, Ouaga", True), 2.4, None, None)); cap.close()
    out = os.path.join(HERE, "media", "demos", slug + ".mp4"); os.makedirs(os.path.dirname(out), exist_ok=True)
    ff = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-shortest", "-c:v", "libx264", "-crf", "23", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "32k", "-movflags", "+faststart", out], stdin=subprocess.PIPE)
    prev = None; n = 0
    for im, sec, pt, sc in seq:
        N = round(sec * FPS)
        for i in range(N):
            y = 0
            if sc: u = min(1, max(0, (i / FPS - .2) / .9)); y = int(sc[0] + (sc[1] - sc[0]) * u * u * (3 - 2 * u))
            f = np.vstack([im[:CAP], im[CAP + y:H + y]]) if sc else im[:H].copy()
            if pt and i > N - 16:
                k = (i - N + 16) / 15; ov = f.copy(); cv2.circle(ov, pt, int(26 + 34 * k), (40, 40, 40), -1, cv2.LINE_AA); a = .38 * (1 - k * .6); f = cv2.addWeighted(ov, a, f, 1 - a, 0)
            if prev is not None and i < 6: f = cv2.addWeighted(f, (i + 1) / 7, prev, 1 - (i + 1) / 7, 0)
            last = f; ff.stdin.write(np.ascontiguousarray(f).tobytes()); n += 1
        prev = last
    ff.stdin.close(); assert ff.wait() == 0; print(slug, round(n / FPS, 1), "s", os.path.getsize(out) // 1024, "Ko")
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
    for r in rows:
        c = b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2); film(c.new_page(), r[0], r[1], r[2] if len(r) > 2 else r[0]); c.close()
    b.close()
