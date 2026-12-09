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
