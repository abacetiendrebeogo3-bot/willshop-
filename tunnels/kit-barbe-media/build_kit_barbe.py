"""Construit kit-barbe/index.html à partir du tunnel Green Mask en ligne (green-mask/index.html)."""
import re, sys

src, dst = sys.argv[1], sys.argv[2]
s = open(src, encoding="utf-8").read()
M = "https://willshop-app.vercel.app/media/kit-barbe/"


def rep(old, new, n=1):
    global s
    c = s.count(old)
    assert c == n, (c, old[:80])
    s = s.replace(old, new)


# --- En-tête de page ---
rep("<title>Green Mask au thé vert · WillShop</title>", "<title>Kit Barbe complet · WillShop</title>")
rep('content="Boutons, acné, taches ? 2 sticks Green Mask à 3 500 F. Livraison à Ouaga, tu paies à la réception."',
    'content="Ta barbe ne pousse pas ? Kit Barbe complet (shampoing + huile + baume) à 6 500 F au lieu de 9 000 F. Livraison offerte à Ouaga, tu paies à la réception."')
rep('content="Green Mask au thé vert · 2 sticks à 3 500 F"', 'content="Kit Barbe complet · 6 500 F au lieu de 9 000 F"')
rep('content="Boutons, acné, taches ? Livraison à Ouaga, tu paies à la réception."',
    'content="Barbe pleine en 3 semaines. Livraison offerte à Ouaga, tu paies à la réception."')
rep('content="https://willshop-app.vercel.app/media/green-mask/v-boutons.jpg"', 'content="' + M + 'kit.jpg"')

# --- Styles propres au Kit Barbe ---
rep("</style>\n<div id=\"drb\">",
    "#drb .hero .hst img.kit{height:170px;width:auto;max-width:92%;mix-blend-mode:normal;border-radius:16px;box-shadow:0 10px 24px rgba(0,0,0,.18)}\n"
    "#drb .hero .hpr s{display:block;font:700 18px 'DM Sans',sans-serif;color:#8A938C}\n"
    "#drb .ben.kb .bi{padding:14px 8px 12px;min-height:104px;justify-content:center;background:linear-gradient(160deg,#FFF3E6,#FFFFFF);border:1.5px solid #F4D9BC}\n"
    "#drb .ben.kb .bi i{font-size:34px;line-height:1}\n"
    "#drb .ben.kb .bi span{padding:6px 4px 0}\n"
    "#drb .ben.kb .bi:nth-child(3){grid-column:auto}\n"
    "#drb .qty{display:flex;gap:8px}\n#drb .recu div span:last-child{white-space:nowrap}\n"
    "</style>\n<div id=\"drb\">")

# --- Entête du chat ---
rep('alt="WillShop">\n<div class="who" style="flex:1"><b>WillShop Beauté</b><span><i class="dot"></i>Conseillère · en ligne</span>',
    'alt="WillShop">\n<div class="who" style="flex:1"><b>Moussa · WillShop</b><span><i class="dot"></i>Conseiller barbe · en ligne</span>')

# --- Bandeau défilant ---
old_tk = re.search(r'<div class="tk">.*?</div></div>', s).group(0)
one = ('<span>🔥 Promo 6 500 F au lieu de 9 000 F · finit dans <i class="cd">--:--:--</i></span>'
       '<span>⚠️ Stock limité : plus que <i class="stk">6</i> kits</span>'
       '<span>💵 Tu paies à la livraison</span>'
       '<span>🚚 Livraison offerte à Ouaga</span>'
       '<span>🧔🏾 Barbe pleine en 3 semaines</span>')
rep(old_tk, '<div class="tk">' + one + one + '</div></div>')

# --- Grosse image base64 du Green Mask : inutile ici ---
s = re.sub(r'var IMG = "data:image/[^"]+";', 'var IMG = "' + M + 'kit.jpg";', s, count=1)

# --- Accueil (hero) ---
rep('px("ViewContent", { content_name: "Green Mask Stick x2", value: 3500, currency: "XOF" });',
    'px("ViewContent", { content_name: "Kit Barbe", value: 6500, currency: "XOF" });')
rep('var ST = "https://willshop-app.vercel.app/media/green-mask/stick.jpg";', 'var ST = "' + M + 'kit.jpg";')
rep('var q = ["Tu", "es", "intéressé(e)", "?"]', 'var q = ["Tu", "veux", "une", "barbe", "pleine", "?"]')
rep('<img class="h1" src="\' + ST + \'" alt="Green Mask"><img class="h2" src="\' + ST + \'" alt="Green Mask">',
    '<img class="h1 kit" src="\' + ST + \'" alt="Kit Barbe : huile, shampoing et baume">')
rep('<small>Les 2 sticks</small><b>3 500<sup>F</sup></b>',
    '<small>Le kit complet · 3 produits</small><s>9 000 F</s><b>6 500<sup>F</sup></b>')

# --- Bienfaits : 4 tuiles avec emoji ---
rep('var BIENS = [["b1.jpg", "Sèche les <b>boutons</b>"], ["b2.jpg", "Enlève les <b>points noirs</b>"], ["b3.jpg", "Calme l’<b>acné</b> · peau <b>nette</b>"]];',
    'var BIENS = [["🧔🏾", "Fait <b>pousser</b> la barbe"], ["🎯", "Remplit les <b>trous</b>"], ["✨", "Barbe <b>douce</b> et brillante"], ["😍", "Beau et <b>séduisant</b>"]];')
rep('S.pb = "boutons et acné";', 'S.pb = "";')
rep('''var h = '<div class="ben">' + BIENS''', '''var h = '<div class="ben kb">' + BIENS''')
rep('''<img src="https://willshop-app.vercel.app/media/green-mask/' + x[0] + '" alt="Illustration"><small class="ill">Illustration</small><span>''',
    '''<i>' + x[0] + '</i><span>''')
rep('bot(["Super ! 😍 Le Green Mask agit contre 👇", { card: h }]',
    'bot(["Super ! 💪🏾 Avec le Kit Barbe, en 3 semaines 👇", { card: h }]')
rep("setTimeout(function () { track(\"Offre vue\"); prog(40); zone(); }, 2400);",
    "setTimeout(function () { track(\"Offre vue\"); prog(40); bot([\"Shampoing + huile + baume : tu appliques chaque jour, c’est tout 👌\"], zone); }, 2600);")

# --- Prix : livraison offerte à Ouaga, +1 000 F d'expédition ailleurs ---
rep("var S = { qty: 1 };\nvar PRIX = { ouaga: [4500], ville: [4500] };",
    "var S = { qty: 1 };\nvar PRIX = { ouaga: [6500, 12000], ville: [7500, 13000] };\nvar PROD_PRIX = [6500, 12000];")
rep('var PROD = "Green Mask Stick x2";', 'var PROD = "Kit Barbe";')
rep("var PRODUIT = 3500;", "var PRODUIT = 6500; function prodPrix() { return PROD_PRIX[S.qty - 1]; }\n"
    "function kits() { return S.qty === 2 ? \"2 Kits Barbe\" : \"1 Kit Barbe\"; }\n"
    "function setQty(n) { S.qty = n; document.querySelectorAll('#drb .qty .qbtn').forEach(function (b, i) { b.classList.toggle('sel', i === n - 1); }); "
    "document.getElementById('recu').innerHTML = recu(); document.getElementById('gotxt').textContent = 'Commander · ' + fmt(total()); }")

# Récap
rep('''? "Parfait, on te livre à " + esc(S.lieu) + " " + S.day.toLowerCase() + ". La livraison coûte <b>1 000 F</b>, et tu paies à la livraison."''',
    '''? "Parfait, on te livre à " + esc(S.lieu) + " " + S.day.toLowerCase() + ". La livraison est <b>offerte</b> à Ouaga, et tu paies à la livraison."''')
rep('''"Pas de souci, on t’expédie tes 2 sticks à "''', '''"Pas de souci, on t’expédie ton kit à "''')
rep('''<div class="qbtn sel" style="cursor:default"><b>2 sticks Green Mask</b><em>' + fmt(PRODUIT) + '</em><small>' + (ouaga ? "+ 1 000 F livraison" : "+ 1 000 F expédition") + '</small></div>''',
    '''<div class="qty"><div class="qbtn sel" onclick="setQty(1)"><b>1 Kit Barbe</b><em>6 500 F</em><small><s>9 000 F</s> · 3 produits</small></div>'''
    '''<div class="qbtn" onclick="setQty(2)"><b>2 Kits 🎁</b><em>12 000 F</em><small>Pour toi + un ami</small></div></div>''')
rep('''var liv = total() - PRODUIT;
return '<div><span>2 sticks Green Mask</span><span>' + fmt(PRODUIT) + '</span></div>' +''',
    '''var liv = total() - prodPrix();
return '<div><span>' + kits() + ' · 3 produits</span><span>' + fmt(prodPrix()) + '</span></div>' +''')

# Message WhatsApp
rep('''? "Bonjour WillShop, je veux le Green Mask (2 sticks : 3 500 F + 1 000 F livraison = " + fmt(total()) + "), livraison " + j''',
    '''? "Bonjour WillShop, je veux " + kits().toLowerCase().replace("kit barbe", "Kit Barbe").replace("kits barbe", "Kits Barbe") + " (" + fmt(total()) + ", livraison offerte), livraison " + j''')
rep(''': "Bonjour WillShop, je veux le Green Mask (2 sticks : 3 500 F + 1 000 F expédition = " + fmt(total()) + "), envoi " + j''',
    ''': "Bonjour WillShop, je veux " + kits().toLowerCase().replace("kit barbe", "Kit Barbe").replace("kits barbe", "Kits Barbe") + " (" + fmt(prodPrix()) + " + 1 000 F expédition = " + fmt(total()) + "), envoi " + j''')

# Envoi au Sheet / pixel / fin
rep('produit: "Green Mask Stick x2", qte: S.qty', 'produit: "Kit Barbe", qte: S.qty')
rep('px("InitiateCheckout", { value: total(), currency: "XOF", num_items: 2 });',
    'px("InitiateCheckout", { value: total(), currency: "XOF", num_items: S.qty });')
rep('me("2 sticks · " + fmt(total()));', 'me(kits() + " · " + fmt(total()));')
rep('encodeURIComponent("Bonjour WillShop, j’ai une question sur le Green Mask Stick : ")',
    'encodeURIComponent("Bonjour WillShop, j’ai une question sur le Kit Barbe : ")')

open(dst, "w", encoding="utf-8").write(s)
left = [m for m in re.findall(r"Green Mask|sticks?|3 500|green-mask/(?!logo)", s)]
print(len(s), "caractères · restes Green Mask :", len(left))

# --- Nettoyage : morceaux du Green Mask jamais appelés ici ---
s = open(dst, encoding="utf-8").read()
lines = s.split("\n")
drop_prefix = ("var CARD = ", "var VIS = ", "function visCard(", "var PA = ", "var TEMOS = ",
               "/* Témoignages", "/* Présentation du prix", "/* Étape 2 : le problème")
out, skip, depth = [], False, 0
for ln in lines:
    st = ln.lstrip()
    if not skip and st.startswith(("function temos()", "function prix()", "function probleme()", "function zoomImg(")):
        if st.startswith("function zoomImg("):
            continue
        skip, depth = True, 0
    if skip:
        depth += ln.count("{") - ln.count("}")
        if depth <= 0 and "}" in ln:
            skip = False
        continue
    if st.startswith(drop_prefix):
        continue
    out.append(ln)
s = "\n".join(out)
for name in ("temos(", "prix()", "probleme(", "zoomImg(", "visCard(", "CARD", "PA "):
    assert not re.search(r"\b" + re.escape(name), s.split("<script>", 1)[1]) or name in ("PA ",), name
open(dst, "w", encoding="utf-8").write(s)
left = re.findall(r"Green Mask|sticks?|3 500|green-mask/(?!logo)", s)
print("après nettoyage :", len(s), "caractères · restes :", len(left))

# ===== Étape 2 (09/12 soir) : chute des 3 produits, résultat en bulles, choix du jour =====
s = open(dst, encoding="utf-8").read()

rep("#drb .qty{display:flex;gap:8px}\n",
    "#drb .qty{display:flex;gap:8px}\n"
    "#drb .kbh{animation:heroIn .4s cubic-bezier(.2,.8,.2,1) both,kshk .22s ease .66s,kshk .22s ease 1.21s,kshk .22s ease 1.76s}\n"
    "#drb .kbh .drop{display:flex;align-items:flex-end;justify-content:center;gap:10px;height:182px}\n"
    "#drb .kbh .pd{display:flex;flex-direction:column;align-items:center;opacity:0;animation:kdrop .62s forwards}\n"
    "#drb .kbh .pd img{display:block;width:auto;border-radius:8px;box-shadow:0 8px 16px rgba(0,0,0,.25)}\n"
    "#drb .kbh .p1 img{height:142px}#drb .kbh .p2 img{height:122px}#drb .kbh .p3 img{height:94px}\n"
    "#drb .kbh .pd span{margin-top:7px;font:800 13px 'DM Sans',sans-serif;color:#fff;background:#13221A;border-radius:8px;padding:3px 9px;transform:scale(0);animation:kbam .4s cubic-bezier(.2,1.9,.4,1) forwards}\n"
    "#drb .kbh .p1{animation-delay:.15s}#drb .kbh .p1 span{animation-delay:.62s}\n"
    "#drb .kbh .p2{animation-delay:.7s}#drb .kbh .p2 span{animation-delay:1.17s}\n"
    "#drb .kbh .p3{animation-delay:1.25s}#drb .kbh .p3 span{animation-delay:1.72s}\n"
    "#drb .kbh .hpr{animation-delay:2.05s}#drb .kbh .ln{animation-delay:2.5s}\n"
    "@keyframes kdrop{0%{opacity:1;transform:translateY(-330px);animation-timing-function:cubic-bezier(.55,0,1,.45)}"
    "72%{opacity:1;transform:translateY(0) scaleY(.92);animation-timing-function:ease-out}"
    "86%{opacity:1;transform:translateY(-14px)}100%{opacity:1;transform:none}}\n"
    "@media (max-height:640px){#drb .kbh .drop{height:150px}#drb .kbh .p1 img{height:116px}#drb .kbh .p2 img{height:100px}#drb .kbh .p3 img{height:78px}#drb .kbh .hpr b{font-size:40px}}\n"
    "@keyframes kbam{0%{transform:scale(0) rotate(-8deg)}100%{transform:scale(1) rotate(0)}}\n"
    "@keyframes kshk{0%,100%{transform:none}30%{transform:translateY(4px)}60%{transform:translateY(-2px)}}\n"
    "#drb .bub.res{display:flex;align-items:center;gap:10px;font-size:16px;animation:resIn .45s cubic-bezier(.2,1.5,.4,1) both}\n"
    "#drb .bub.res i{font-style:normal;font-size:26px;flex:none}\n"
    "#drb .bub.resimg{width:78%;max-width:78%;padding:0;overflow:hidden;display:block}\n"
    "#drb .bub.resimg img{display:block;width:100%;height:auto}#drb .bub.resimg div{padding:9px 12px;font-size:16px}\n"
    "@keyframes resIn{0%{opacity:0;transform:translateX(-30px) scale(.9)}100%{opacity:1;transform:none}}\n")

# Accueil : les 3 produits tombent un par un, puis « Le tout à 6 500 F », puis « Tu es intéressé ? »
rep('''var q = ["Tu", "veux", "une", "barbe", "pleine", "?"].map(function (w, i) { return '<span style="animation-delay:' + (1.4 + i * 0.12)''',
    '''var q = ["Tu", "es", "intéressé", "?"].map(function (w, i) { return '<span style="animation-delay:' + (2.7 + i * 0.12)''')
rep('''<div class="hero"><div class="aft"><div class="hst"><img class="h1 kit" src="' + ST + '" alt="Kit Barbe : huile, shampoing et baume"><div class="sh"></div></div><div class="hpr"><small>Le kit complet · 3 produits</small>''',
    '''<div class="hero kbh"><div class="aft"><div class="drop">'''
    '''<div class="pd p1"><img src="' + M + 'shampoing.jpg" alt="Shampoing barbe"><span>Shampoing</span></div>'''
    '''<div class="pd p2"><img src="' + M + 'huile.jpg" alt="Huile de pousse"><span>Huile</span></div>'''
    '''<div class="pd p3"><img src="' + M + 'baume.jpg" alt="Baume barbe"><span>Baume</span></div>'''
    '''</div><div class="hpr"><small>Le tout à</small>''')
rep('var INTRO_ASK = null;', 'var M = "' + M + '";\nvar INTRO_ASK = null;')
rep("setTimeout(INTRO_ASK, 250);", "setTimeout(INTRO_ASK, 3100);")

# Après « Oui » : « Voici ton résultat en 3 semaines » + une bulle par résultat
old_b = s[s.index("var BIENS = "):s.index("function bienfaits()")]
rep(old_b, '/* Résultats : mettre le nom de l’image envoyée par Wilfried (dans media/kit-barbe/) à la place de "" */\n'
    'var RES = [["", "🧔🏾", "Ta barbe <b>pousse</b>"], ["", "🎯", "Les <b>trous</b> se remplissent"], '
    '["", "✨", "Barbe <b>douce et brillante</b>"], ["", "😍", "Tu es <b>beau et séduisant</b>"]];\n')
rep('''var h = '<div class="ben kb">' + BIENS.map(function (x, i) { var d = (0.3 + i * 0.55).toFixed(2) + "s"; return '<div class="bi ' + (i % 2 ? "r" : "l") + '" style="animation-delay:' + d + '"><i>' + x[0] + '</i><span>' + x[1] + '</span><em style="animation-delay:' + (0.3 + i * 0.55 + 0.4).toFixed(2) + 's">✔</em></div>'; }).join("") + "</div>";
bot(["Super ! 💪🏾 Avec le Kit Barbe, en 3 semaines 👇", { card: h }], function () {
setTimeout(function () { track("Offre vue"); prog(40); bot(["Shampoing + huile + baume : tu appliques chaque jour, c’est tout 👌"], zone); }, 2600);
});''',
    '''var cards = RES.map(function (x) {
return { card: x[0]
? '<div class="bub resimg res"><img src="' + M + x[0] + '" alt=""><div>' + x[1] + " " + x[2] + '</div></div>'
: '<div class="bub res"><i>' + x[1] + '</i><span>' + x[2] + '</span></div>' };
});
bot(["Voici ton résultat en 3 semaines 👇"].concat(cards), function () {
setTimeout(function () { track("Offre vue"); prog(40); bot(["Shampoing + huile + baume : tu appliques chaque jour, c’est tout 👌"], zone); }, 700);
});''')

# Jour : le client choisit le jour (aujourd'hui, demain ou un autre jour), sans heure imposée
old_j = s[s.index("function jour() {"):s.index("function autreJour() {")]
rep(old_j, '''function jour() {
prog(62);
var ouaga = S.zone === "ouaga";
var C = [];
if (new Date().getUTCHours() < 18) C.push("Aujourd’hui"); /* heure de Ouaga */
C.push("Demain", "Un autre jour");
bot([ouaga ? "On te livre quel jour ?" : "On t’expédie ton kit quel jour ?"], function () {
ask(C, function (a) {
if (a === "Un autre jour") return autreJour();
S.day = a; track("Jour"); phoneStep();
}, "");
});
}
''')
old_a = s[s.index("function autreJour() {"):]
old_a = old_a[:old_a.index("\n}\n") + 3]
rep(old_a, '''function autreJour() {
var N = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"], d = new Date(), L = [];
for (var i = 2; i <= 7; i++) { var x = new Date(d.getTime() + i * 86400000); L.push(N[x.getUTCDay()] + " " + ("0" + x.getUTCDate()).slice(-2) + "/" + ("0" + (x.getUTCMonth() + 1)).slice(-2)); }
bot(["Pas de souci ! Choisis ton jour 👇"], function () {
ask(L, function (j) { S.day = j; track("Jour"); phoneStep(); }, "days");
});
}
''')
open(dst, "w", encoding="utf-8").write(s)
print("étape 2 :", len(s), "caractères")

# ===== Étape 3 (09/12, 19 h 30) : résultat avec les photos avant/après, tuiles gauche/droite =====
s = open(dst, encoding="utf-8").read()
rep("@keyframes resIn",
    "#drb .ben .bi .im{position:relative;width:100%}\n"
    "#drb .ben .bi .im b{position:absolute;bottom:6px;display:inline-block;width:auto;height:auto;line-height:1.3;margin:0;font:800 10.5px 'DM Sans',sans-serif;color:#fff;background:#13221A;padding:2px 7px;border-radius:6px}\n"
    "#drb .ben .bi .im .av{left:6px}#drb .ben .bi .im .ap{right:6px;background:#1C6B37}\n"
    "@keyframes resIn")
old_r = s[s.index("var RES = ["):]
old_r = old_r[:old_r.index("\n") + 1]
rep(old_r, 'var RES = [["res-pousse.jpg", "Ta barbe <b>pousse</b>"], ["res-trous.jpg", "Les <b>trous</b> se remplissent"], '
    '["res-pleine.jpg", "Barbe <b>pleine</b> et <b>séduisante</b> 😍"]];\n')
old_c = s[s.index("var cards = RES.map("):]
old_c = old_c[:old_c.index("\n});\n", old_c.index("bot([\"Voici ton résultat")) + 5]
rep(old_c, '''var h = '<div class="ben">' + RES.map(function (x, i) { var d = (0.3 + i * 0.6).toFixed(2) + "s"; return '<div class="bi ' + (i % 2 ? "r" : "l") + '" style="animation-delay:' + d + '"><div class="im"><img src="' + M + x[0] + '" alt="Barbe avant et après"><b class="av">Avant</b><b class="ap">Après</b></div><small class="ill">Illustration</small><span>' + x[1] + '</span><em style="animation-delay:' + (0.7 + i * 0.6).toFixed(2) + 's">✔</em></div>'; }).join("") + "</div>";
bot(["Voici ton résultat en 3 semaines 👇", { card: h }], function () {
setTimeout(function () { track("Offre vue"); prog(40); bot(["Shampoing + huile + baume : tu appliques chaque jour, c’est tout 👌"], zone); }, 2300);
});
''')
open(dst, "w", encoding="utf-8").write(s)
print("étape 3 :", len(s), "caractères")

# ===== Étape 4 (09/12, 19 h 40) : chute plus rapide, boutons tôt, bandeau fixe =====
s = open(dst, encoding="utf-8").read()
# Bandeau rouge : fixe, une seule ligne
old_tk = re.search(r'<div class="tk">.*?</div></div>', s).group(0)
rep(old_tk, '<div class="tk fixe"><span>🔥 Promo finit aujourd’hui · ⚠️ Stock limité</span></div></div>')
rep("#drb .qty{display:flex;gap:8px}\n",
    "#drb .qty{display:flex;gap:8px}\n"
    "#drb .urg .tk.fixe{display:flex;justify-content:center;width:100%;animation:none}\n"
    "#drb .urg .tk.fixe span{padding:8px 10px;white-space:normal;text-align:center}#drb .urg .tk.fixe span::after{content:none}\n")
# Chute rapide dès l'arrivée
for a, b in [
    ("#drb .kbh{animation:heroIn .4s cubic-bezier(.2,.8,.2,1) both,kshk .22s ease .66s,kshk .22s ease 1.21s,kshk .22s ease 1.76s}",
     "#drb .kbh{animation:kshk .2s ease .32s,kshk .2s ease .6s,kshk .2s ease .88s}"),
    ("animation:kdrop .62s forwards}", "animation:kdrop .4s forwards}"),
    ("#drb .kbh .p1{animation-delay:.15s}#drb .kbh .p1 span{animation-delay:.62s}", "#drb .kbh .p1{animation-delay:0s}#drb .kbh .p1 span{animation-delay:.3s}"),
    ("#drb .kbh .p2{animation-delay:.7s}#drb .kbh .p2 span{animation-delay:1.17s}", "#drb .kbh .p2{animation-delay:.28s}#drb .kbh .p2 span{animation-delay:.58s}"),
    ("#drb .kbh .p3{animation-delay:1.25s}#drb .kbh .p3 span{animation-delay:1.72s}", "#drb .kbh .p3{animation-delay:.56s}#drb .kbh .p3 span{animation-delay:.86s}"),
    ("#drb .kbh .hpr{animation-delay:2.05s}#drb .kbh .ln{animation-delay:2.5s}", "#drb .kbh .hpr{animation-delay:.95s;animation-duration:.45s}#drb .kbh .ln{animation-delay:1.25s}"),
    ("(2.7 + i * 0.12)", "(1.15 + i * 0.08)"),
    ("setTimeout(INTRO_ASK, 3100);", "setTimeout(INTRO_ASK, 1200);"),
]:
    rep(a, b)
open(dst, "w", encoding="utf-8").write(s)
print("étape 4 :", len(s), "caractères")

# ===== Étape 5 (09/12, 20 h 35) : textes plus courts, bonus livraison gratuite =====
s = open(dst, encoding="utf-8").read()
for a, b in [
    ('bot(["Voici ton résultat en 3 semaines 👇", { card: h }]', 'bot(["Résultat en 3 semaines 👇", { card: h }]'),
    ('bot(["Shampoing + huile + baume : tu appliques chaque jour, c’est tout 👌"], zone); }, 2300);', 'zone(); }, 2300);'),
    ('"Le livreur t’appelle 10 min avant d’arriver. Ton numéro 👇"', '"Écris ton numéro 👇"'),
    ('"Super ! On va te contacter pour l’envoi. C’est quoi ton numéro WhatsApp ?"', '"Écris ton numéro WhatsApp 👇"'),
    ('". La livraison est <b>offerte</b> à Ouaga, et tu paies à la livraison."',
     '". 🎁 <b>Bonus : livraison gratuite aujourd’hui</b>, et tu paies à la livraison."'),
    ('''(liv ? "+ " + fmt(liv) : "Offerte")''', '''(liv ? "+ " + fmt(liv) : "🎁 Gratuite")'''),
    ('''? "✓ Tu paies à la livraison"''', '''? "🎁 <b>Bonus : livraison gratuite aujourd’hui</b><br>✓ Tu paies à la livraison"'''),
]:
    rep(a, b)
open(dst, "w", encoding="utf-8").write(s)
print("étape 5 :", len(s), "caractères")

# ===== Étape 6 (09/12, 20 h 45) : résultats centrés et en pleine largeur =====
s = open(dst, encoding="utf-8").read()
rep("#drb .qty{display:flex;gap:8px}\n",
    "#drb .qty{display:flex;gap:8px}\n"
    "#drb .row.rescen,#drb .row:has(> .ben){justify-content:center}#drb .row.rescen .av,#drb .row:has(> .ben) .av{display:none}\n"
    "#drb .row.rescen .ben,#drb .row:has(> .ben) .ben{width:96%;max-width:96%;margin:0 auto}\n")
rep('''bot(["Résultat en 3 semaines 👇", { card: h }], function () {''',
    '''bot(["Résultat en 3 semaines 👇", { card: h }], function () {
var rr = chat.querySelectorAll(".ben"); if (rr.length) rr[rr.length - 1].parentNode.classList.add("rescen");''')
open(dst, "w", encoding="utf-8").write(s)
print("étape 6 :", len(s), "caractères")

# ===== Étape 7 (11/12) : suivi des étapes juste (« Offre vue » seulement au récap) =====
s = open(dst, encoding="utf-8").read()
rep('setTimeout(function () { track("Offre vue"); prog(40); zone(); }, 2300);',
    'setTimeout(function () { track("Veut le produit", { veut: "Oui" }); prog(40); zone(); }, 2300);')
open(dst, "w", encoding="utf-8").write(s)
print("étape 7 :", len(s), "caractères")
