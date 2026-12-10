# WillShop — guide de reprise (pour Antigravity, Cursor ou tout autre assistant de code)

> Donne ce fichier en premier à l'outil : « Lis HANDOFF.md, puis fais [ta demande] ».
> Langue de travail : français. Le patron s'appelle Wilfried. La boutique est à Ouagadougou (Burkina Faso).

## 1. Vue d'ensemble

| Élément | Où | Rôle |
|---|---|---|
| **App WillShop** (PWA) | `index.html` (tout en un seul fichier), `sw.js`, `manifest.webmanifest`, `icons/` | App de l'équipe : Direction, Commerciale, Livreur |
| Hébergement de l'app | Vercel, projet `willshop-app`, **https://willshop-app.vercel.app** | Se redéploie tout seul à chaque `git push` sur `main` |
| **Pont Google Sheet** | `apps-script/Code.gs` → projet Apps Script « WillShop Équipe » | API de l'app (connexion par PIN, lecture et écriture des commandes) |
| **Enregistreur du tunnel** | `apps-script/tunnel-logger.gs` → autre projet Apps Script | Reçoit les visites, les prospects et les commandes des tunnels |
| **Google Sheet** | ID `1pTd-mhmjUVUYX1tDb37XChKd23ATgKYhuW9rpLq2Flo` | Base de données |
| **Tunnel Kit Minceur** | `tunnels/kit-minceur-awa.html` → collé dans Systeme.io | Page de vente en ligne : https://abacetiendrebeogo3.systeme.io/kit-minceur |
| Tunnel Green Mask | `tunnels/green-mask-actuel.html` (format chat « Dr Bébé », avec les retouches du Kit du 19/10) | https://abacetiendrebeogo3.systeme.io/green-mask |
| Tunnel Green Mask v2 (25/11) | `tunnels/green-mask-chat.html` : chat « WillShop Beauté », visuels pub (`media/green-mask/`), parcours intérêt → souci (boutons/acné/taches) → ville → quartier → jour → numéro → récap 3 500 + 1 000 = 4 500 F → WhatsApp. Build : `python3 build_gm_chat.py green-mask-actuel.html green-mask-chat.html` (script hors dépôt, reconstruit depuis l'ancien). Essai : https://willshop-app.vercel.app/essai/green-mask.html | À coller dans Systeme.io /green-mask |
| Médias | `media/` (servis par Vercel sous `/media/...`) | Vidéo d'Awa, images, avis clientes |
| Assistant IA | `api/chat.js` (fonction Vercel) | Claude Haiku 5.5 (le moins cher), effort bas. Inactif tant que `ANTHROPIC_API_KEY` n'est pas dans Vercel |

## 2. Règles de sécurité (à respecter)
- **Ne jamais mettre de clé API, de PIN ou de mot de passe dans le code ou le chat.** Les clés vont dans les variables d'environnement Vercel, ajoutées par Wilfried lui-même.
- Ne jamais lancer une pub ni dépenser d'argent.
- Ne jamais afficher publiquement le numéro de téléphone d'un client (avis, captures).
- Toujours prévenir Wilfried avant un gros chantier, et lui montrer un prototype quand c'est visuel.

## 3. Google Sheet : les onglets

| Onglet | Colonnes |
|---|---|
| **Commandes** | A Date · B Produit · C Qté · D Prix · E Zone · F Lieu · G Tél · H Jour · I Statut · J Note · K Relances · L Dernière relance · M Session · N Étape · O Livreur · P Paiement · Q Livrée le · R Modifié par · S Payé le · T Encaissé par · U Remis à la caisse le |
| **Visites** | Arrivée · Produit · Session · Dernière étape · Veut · Zone · Jour · Qté |
| **Équipe** | Nom · Rôle (Direction / Commercial / Livreur) · Téléphone · Actif · PIN (au format texte) |
| **Stock** | Produit · Stock actuel · Seuil · Prix d'achat · Prix de vente · Mise à jour |
| **Mouvements** | Date · Produit · Type · Quantité · Stock après · Par · Note |
| **Caisse** | Déclaré le · Livreur · Montant · Commandes (lignes) · Statut · Validé par · Validé le · Note |
| **Journal** | Date · Qui · Action · Ligne · Client · Détail |
| **Agent** | Date (ISO) · Qui · Message · Résultat · Ligne · ID — messages #cmd / #payé du groupe WhatsApp Agent |
| **Pub** | Date (jj/mm/aaaa) · Campagne · Dépense (F) · Saisi par · Le · Note — une ligne par jour et par campagne, créé tout seul par le pont |

- **Statuts** : Prospect, Nouvelle, Confirmée, En livraison, Reprogrammée, Injoignable, Échec, Livrée, Annulée.
- **Colonne K (Relances)** : jetons séparés par des virgules (`J+1`, `J+3`, `Veille`, `Jour dd/mm`, `Rdd/mm`…).

## 4. Pont Apps Script (`apps-script/Code.gs`)
- URL d'exécution, utilisée dans `index.html` (constante `API`) et dans `api/chat.js` : `https://script.google.com/macros/s/AKfycbxudwbiZxBeTqbPU5XxCkAx1KsCuzcA8Y3qEbTEERqQ8IB6XX4hDwH7Cs3o8l9Sv8G0/exec`
- `doPost` reçoit `{action, cred:{nom,pin}, p}` en `Content-Type: text/plain` (pour éviter les soucis CORS) et répond `{ok, data|error}`.
- Actions : `names`, `login`, `data`, `update`, `addMember`, `setMember`, `remise`, `remiseOk`, `stockMove`, `stockProduct`, `pubSet` (Direction : dépense pub d'un jour, remplace la ligne si elle existe). `data` renvoie aussi `pub` (onglet Pub) à la Direction.
- **Pour mettre à jour le script** : copier `Code.gs` dans l'éditeur Apps Script, puis Déployer → Gérer les déploiements → crayon → Version : **Nouvelle version** → Déployer. L'URL reste la même.

## 5. Tunnel Kit Minceur (`tunnels/kit-minceur-awa.html`)
- Format « appel vidéo » avec Awa, la conseillère : vidéo en haut, bulles vertes pour les questions, boutons jaunes pour les réponses, bouton rouge seulement pour « Commander ».
- **Parcours** : Oui → Ouaga / autre ville → quartier → jour → numéro → récap → Commander (ouvre WhatsApp).
- **Prix** : 6 500 F + 1 000 F de livraison = **7 500 F** ; 2 kits = 11 000 F. Usage : thé le matin, gélule matin et soir.
- **Envoi des données** : `send()` et `logSheet()` vers l'enregistreur (constante `SHEET`).
- **Pixel Meta** `1530587975198974` : événements ViewContent, TunnelDemarre, VilleChoisie, OffreVue, Lead, InitiateCheckout, Contact.
- **Mise en ligne** : Systeme.io → page Kit Minceur → modifier → élément « Code HTML » → Modifier le code → coller le fichier entier → Économiser → **Sauvegarder** (en haut à droite).
- Systeme.io refuse un code trop long (environ 100 000 caractères) : garder les images sur Vercel, pas en base64.
- **Avant chaque mise en ligne**, tester aux tailles 320×568, 360×640, 375×667 et 412×860. Les boutons doivent rester visibles sans défiler.

### Kit Minceur v2 (29/10) — EN LIGNE sur Systeme.io depuis le 29/10 à 13 h 35
- **Mis à jour le 29/10 à 15 h 55** avec l'étape 0 (question d'Awa sur photo) et le bouton « Oui, c'est mon cas » (commit fa86386), collé par Claude dans l'éditeur Systeme.io (bloc Code HTML : l'éditeur est un Ace, `document.querySelector('.ace_editor').env.editor.setValue(code)`, puis « Enregistrer » et « Sauvegarder »). Vérifié sur la page en ligne.
- **Fichier en ligne** : `tunnels/kit-minceur-v2.html` (≈ 66 000 caractères). Page Systeme.io : tunnel « TUNNEL SERVICE OFFERT » (celui créé le 17/01/2022, n° 789751), étape « Kit Minceur Dr Bebe », éditeur https://systeme.io/dashboard/page/8445438/edit.
- Vérifié le 29/10 : vidéo `etape1.mp4` au démarrage, Pixel `1530587975198974` (PageView, ViewContent, EtapeVente), visites reçues dans l'onglet Visites.
- **Validateur Systeme.io** : le bouton « Enregistrer » reste grisé (« Le code est invalide ») si une balise `<img>` a `src=""`. Ne jamais laisser de `src` vide.
- **Page d'essai** : `essai/kit-minceur.html` = copie du tunnel v2 servie sur https://willshop-app.vercel.app/essai/kit-minceur.html pour le voir sur téléphone avant de coller dans Systeme.io. Sur `/essai/`, rien n'est envoyé au Sheet (`ESSAI`). À régénérer après chaque modification du tunnel. L'aperçu de fichier dans l'app Claude n'affiche pas les photos et vidéos (hébergées sur Vercel) : toujours tester sur la page d'essai.
- **Retour en arrière** : recoller `kit-minceur-awa.html` (c'était exactement le code en ligne avant la v2).
- **Parcours** : 6 étapes vidéo (1 miroir, 2 tout essayé, 3 déclic, 4 solution → « Voir les avis » = 5 preuve ou « Je le veux » = 6 offre) puis Awa en vidéo pour ville (p1), quartier/ville (p2), jour (p3 « aujourd'hui même », bouton « Oui, aujourd'hui 🚀 » + lien discret « Un autre jour » ; après 20 h « demain » sans vidéo), numéro (p4), récap + Commander (p5) → WhatsApp.
- **Étape 0 refaite le 30/10 (« Tu veux… ? »)** : `intro()` affiche le visuel `kit-question.jpg` (photo réelle du kit + question écrite dessus, généré par Wilfried) avec un gros bouton vert « OUI 👍 » et un lien « Non merci ». OUI → vidéo 4 (solution + prix, avis WhatsApp qui défilent) → « Oui, je le veux » → commande directe (ville, quartier, jour, numéro, récap). Non → vidéo 5 (avis) → « Finalement, oui » ou question. Les vidéos 1-3 (miroir, tout essayé, déclic) et 6 (offre) ne sont plus sur le parcours. Raison : le 29/10, ~88 % des visiteurs restaient sur « Arrivée ».
- **Étape 0 « question d'Awa » (29/10, 15 h 45)** (remplacée le 30/10) : `intro()` — photo fixe `awa-kit.jpg`, une seule question « Tu veux découvrir le Kit Minceur 28 jours ? » (Oui 👍 / Non merci), sans vidéo ni bouton son. Le toucher active le son : la vidéo 1 démarre directement avec le son (vérifié avec la règle autoplay de Chrome). « Non merci » → « Regarde quand même » ou « J'ai une question ». Pixel : IntroOui, IntroNon. Sheet : Arrivée = a vu la question, Étape 1 = a dit oui. Raison : ~70 % des visiteurs partaient pendant la vidéo 1 qui démarrait muette.
- Sous les boutons des étapes 1–5 : lien « ⚡ Commander directement · 6 500 F » (saute à la ville) et « 💬 J'ai une question » (WhatsApp).
- **Vidéo** : Awa en haut (moitié de l'écran), paroles écrites mot à mot sous la vidéo (`CAPS` = `media/kit-v2/captions.json` recopié dans le tunnel), boutons après 1,5 s, bouton « 🔊 Touche pour le son » sur la 1re vidéo (le son s'active ensuite au premier clic). Écran « Décrocher » et plein écran : essayés puis refusés par Wilfried.
- **Prix / paiement** : 6 500 F + 1 000 F de livraison (Ouaga) ou d'expédition (STAF, TSR, Rahimo ou compagnie au choix) = 7 500 F ; 2 kits 11 000 F. Ouaga : paiement à la livraison. Autres villes : Mobile Money avant l'envoi. Promo affichée « jusqu'à dimanche ». Pas de réduction « aujourd'hui » (idée −500 F abandonnée).
- **Médias** : `media/kit-v2/etape1…6.mp4`, `p1…p5.mp4` (+ .jpg d'attente), `awa-kit.jpg` (image fixe), 360×640, ≈ 3,9 Mo au total. Préchargement de la vidéo suivante seulement quand la vidéo en cours joue (3G).
- **Remonter les vidéos** : clips bruts Flow renommés A1…A6, A6b, 1a…6a, P1…P5 dans un dossier, puis `python3 tunnels/kit-minceur-media/build_kit_v2.py <dossier>` (ou `… <dossier> etape3` pour une seule). Les illustrations sont incrustées en haut à droite pendant qu'Awa parle. Après un nouveau montage : recopier `captions.json` dans `CAPS` du tunnel et augmenter `MVV` (vidéos en cache 1 an).
- **Suivi** : Sheet (onglet Visites) : Arrivée, Étape 1…6, Raccourci commande, Question, Veut le produit, Ville, Quartier, Jour, Numéro donné (lead), Offre vue, commande. Pixel (seulement si le Pixel `1530587975198974` est installé sur la page Systeme.io) : ViewContent, EtapeVente, RaccourciCommande, TunnelDemarre, VilleChoisie, Lead, OffreVue, InitiateCheckout, Contact.
- **Prompts Flow** : toujours écrire les nombres en lettres, éviter les marques (« WhatsApp » refusé) et les phrases d'urgence (« stock limité » refusé), écrire « Wagadougou » pour la prononciation. Transcrire les clips reçus pour vérifier ce qu'Awa dit vraiment (Whisper via sherpa-onnx, modèle sur GitHub releases k2-fsa/sherpa-onnx).
- Plan pub complet (compte, pixel, budget jour par jour, structure de campagne, règles) : `tunnels/kit-minceur-media/PLAN_PUB.md`.

## 6. App WillShop (`index.html`)

### Mode simple (07/12/2026, v33) — 1 phrase + 1 bouton par écran
- **Tout le monde ouvre sur le parcours pas à pas** (onglet virtuel `s`, `renderSimple()`), puis la **vue d'ensemble** (onglet virtuel `ov`, `renderOverview()`). La barre d'onglets du bas est cachée ; chaque ancien onglet a un bouton « ← Vue d'ensemble » en haut.
- **Direction** (`ceoScreens()`) : « Bonne arrivée, ça fait 1 h depuis ta dernière visite » → personnes qui ont écrit sur WhatsApp → nouvelles commandes → chaque commande trouvée par l'IA (« Oui, c'est bon / Corriger / Pas une commande ») → livraisons faites / à faire → argent encaissé → soucis (remise livreur, sans livreur, appel en retard, stock épuisé, pub pas notée) → fin : « Vue d'ensemble » ou « Revoir étape par étape ».
- **Tunnel dans le parcours Direction (07/12, v35)** : après WhatsApp, un écran « 🌐 Tunnel … depuis ta dernière visite : X personnes l'ont ouvert, Y commandes, Z numéros laissés sans finir » (onglet Visites + commandes dont la source est « Tunnel »), puis un écran par commande tunnel encore « Nouvelle » : « Mariam veut sa livraison à Pissy, aujourd'hui avant midi » → Écrire sur WhatsApp.
- **Commerciale** (`salesScreens()`) : « N clients t'attendent » → compte-rendu de 10/12/14/16/18 h s'il est dû → un client à la fois dans l'ordre de `SALES_STEPS` (« Écrire sur WhatsApp » avec le message prêt, « Appeler », « C'est confirmé ✓ », « Plus tard »).
- **Livreur** (`driverScreens()`) : « N livraisons aujourd'hui » → une livraison à la fois (« Livrée ✓ » puis Espèces / Orange Money / Moov ; « Pas livrée » puis le motif ; « Appeler le client ») → « Tu as X F à remettre » → fin.
- **Dernière visite** : `ws_seen` (localStorage) mis à jour chaque minute et quand l'app passe en arrière-plan. Après 30 min (`SIMPLE_GAP`) sans ouvrir, le parcours recommence (`simpleWake()`).
- « Plus tard » cache l'écran pour cette session (`sDone`). Actions : `bindSimple()`.
- v33 remet tout le monde en fond blanc une fois (`ws_themeV`).
- Prototype cliquable : artifact « App WillShop simple » (fichier projet `prototypes/direction-simple.html`).
- À faire plus tard : simplifier aussi l'intérieur des anciens onglets (Commandes, Stock, Campagne…) avec le même principe.
### Accueil en tuiles (08/12/2026, v37) — remplace le parcours pas à pas
- Wilfried a choisi la façon « Tuiles » parmi 4 prototypes (`prototypes/4-facons` dans le projet). L'onglet virtuel `s` affiche une grille de tuiles en couleur (`renderTiles`), une par secteur.
- Chaque écran de `ceoScreens` / `salesScreens` / `driverScreens` porte `g` (groupe) et parfois `tl` (petite ligne sous la tuile). Couleurs et icônes : `GRP` ; libellés Commerciale = `SALES_STEPS`.
- Toucher une tuile (`grp:ID`) ouvre ses écrans un par un (toujours 1 phrase + 1 bouton) ; à la fin, retour aux tuiles et la tuile devient grise ✓ (`sSeen`). Badge = nombre d'actions. Tuile dorée « Commence ici » = première non vue avec actions.
- État : `sGroup`, `sGStep`, `sSeen` (remis à zéro après 30 min sans ouvrir). Autres onglets : bouton « ← Accueil » (`home`). Vue d'ensemble : « ← Retour aux tuiles ».

### Tableau de bord Direction (09/12/2026, v41) — remplace les tuiles pour la Direction
- Wilfried ne veut plus de tuiles : à l'ouverture, il voit tout d'un coup. La saisie manuelle passe par l'agent WhatsApp. Prototype validé : `prototypes/tableau-de-bord/` dans le projet.
- `renderDash()` (appelé par `renderSimple` quand `role === "ceo"` et pas de groupe ouvert). Commerciale et Livreur gardent les tuiles.
- Blocs : alerte « Commandes IA à vérifier » (→ Accueil complet), 💰 Argent du jour (encaissé, pub du jour, reste après pub et coût produits, argent chez les livreurs, pub par vente), 🛒 Commandes du jour par statut (reçues, à livrer ou livrées aujourd'hui ; toucher = onglet Commandes avec le filtre `FILTERS`), 📞 Relances (WhatsApp sans réponse, `salesBuckets` relance / promesse / fid), 📦 Stock (`stockStats`, rouge si dispo ≤ seuil). Bas : Assistant + « Tout le détail » (vue d'ensemble). CSS : classes `db-*`.

### Réparations boutons + dictée vocale (07/12/2026, v34)
- **Bouton « Payé » de la fiche commande ne faisait rien** : `bindSimple()` réutilisait le même attribut `data-spay` que la fiche (`bindSheet()`) et écrasait son action. Le parcours simple utilise maintenant `data-sdpay`. Règle : **un nom d'attribut `data-…` = un seul usage** (vérifier avec `grep` avant d'en créer un).
- **« Enregistrer commande » ne faisait rien en Direction** : `createManualOrder()` appelait `fmtTime()` qui n'existe pas → plantage silencieux. Remplacé par `fmtDate()`. `handleOrderModalSubmit()` affiche maintenant un bandeau rouge si une erreur de l'app bloque l'envoi.
- **Carte promesse cassée** : un `<button>` contenait d'autres boutons (interdit en HTML) → les boutons sortaient de la carte. `orderCard()` fait une `<div role="button">` pour les promesses.
- Convertir / reporter / annuler une promesse : la note ne double plus `[Client: …]` et garde les tags.
- Contrôle fait : `eslint no-undef` sur tout le JS (aucune autre fonction inconnue) + test des boutons avec un faux Sheet (Playwright, 320 et 375 px).
- **Dictée vocale dans l'Assistant** : bouton micro à gauche de la zone de texte (`micToggle()`, `micListen()`, `micStop()`). Reconnaissance vocale du navigateur (`SpeechRecognition`, `fr-FR`), **gratuite**, a besoin d'internet. Relance toute seule après un silence (2 min max) ; le bouton rouge arrête et envoie. Si le navigateur ne sait pas faire : message « utilise le micro du clavier ». Le micro s'arrête si on quitte l'onglet.

### Commandes payées restées à 0 F (07/12/2026, v36)
- Causes vues dans le Sheet : (1) commandes créées par l'IA avec produit « ? (à compléter) » et prix 0 → marquées payées, elles comptent 0 F ; (2) statut mis à « Livrée » depuis la liste des statuts, sans passer par le paiement → rien d'encaissé.
- Fiche commande (`sheetHtml()` vue `pay`) : si le prix est 0 (ou produit « ? »), on demande le **montant** (+ le produit) avant le mode de paiement. Déjà payée à 0 F : bouton « Enregistrer le montant » (corrige seulement le prix).
- Statut « Livrée » sans paiement → ouvre « Payé comment ? » (`sh.deliver`) puis `delivered()`.
- Carte : tag rouge « ⚠️ Prix à noter » quand le prix est 0.
- **Code.gs** : `FIELDS` autorise `produit` (col B) et `prix` (col D) pour Direction et Commerciale ; le prix est écrit en nombre ; le stock suit le produit corrigé ; le journal note « Prix : 0 → 3500 F ». **À recoller dans Apps Script + nouvelle version**, sinon la correction du prix est refusée (« Modification non autorisée »).

- **Rôles** : `ceo` (Direction), `sales` (Commerciale), `driver` (Livreur). Les onglets sont définis dans `const ROLES`.
- **Session** : `localStorage` (`ws_name`, `ws_pin`, `ws_profile`, `ws_cache`). L'app s'ouvre avec les dernières données en cache, puis se met à jour en arrière-plan.
- **Logique des actions du jour** : `taskFor()`, `salesBuckets()`, `SALES_STEPS`, `TODO_GROUPS`. Les relances suivent `STEPS` (J+1, J+3, J+7, J+14) et les modèles `TEMPLATES`.
- **Accueil Direction** : `renderHome()`. Bloc « Tunnel Kit Minceur aujourd'hui » (29/10) : barres par étape du parcours v2 (`FUNNEL` : visiteurs/vidéo 1 → vidéo 2 → 3 → 4 → offre ou « Commander » → ville → quartier → jour → numéro → commande), nombre de partants à chaque étape, plus gros décrochage en rouge. `funnel(jour, /minceur/i)` ne compte que le Kit Minceur ; une session compte à son étape la plus avancée (ordre `STEPS_ORDER`, même ordre que l'enregistreur). Commandes : `renderOrders()` / `renderTodo()`. Routine de la commerciale : `renderDay()`.
- **Après chaque modification**, augmenter le numéro de version dans `sw.js` (`willshop-vN`) pour que les téléphones prennent la nouvelle version.
- **Mode simple** pour les vieux téléphones : `?simple=1` (sans manifest).
- **Présentation en bulles (19/10)** : `todoBubbles()` (étapes en bulles, Commandes « À faire » + accueils Direction et Commerciale), `orderCard()` = carte simple qui ouvre la feuille d'actions `sheetHtml()` / `bindSheet()` (état `sh`). Couleurs : classes `k-red`, `k-green`, etc.
- **Fidélisation** : clients livrés relancés à J+3, J+10, J+25 et J+45 après la livraison (`FID_STEPS`, `T_FID`, `fidStep()`), jetons `F+3`… dans la colonne K. Bulle « Fidélisation ». Le tag « Ne pas relancer » les bloque.
- **Tags clients** : enregistrés au début de la colonne J (Note) sous la forme `[Tags: VIP, Fidèle]` ; `tagsOf()` les lit, `noteText()` donne la note sans les tags.

### Agent WhatsApp : groupe « Agent WillShop » (v38) puis « Message à moi-même » (v39) — piloter la Sheet depuis WhatsApp
- **But** : envoyer une commande ou un paiement dans un groupe WhatsApp dédié, sans ouvrir l'app.
- **Groupe** : Wilfried + la commerciale + le numéro branché (c'est celui de la commerciale). On le branche en écrivant `#agent` dedans (membre de l'équipe ; si un groupe est déjà branché, seule la Direction peut changer). L'ID du groupe est gardé dans la propriété de script `AGENT_GROUP`.
- **Commandes** (texte seulement, l'ordre des morceaux est libre) :
  - `#cmd Fatim, 70 45 67 89, Kit Minceur, Tanghin, 7500` → commande « Confirmée », source « Groupe Agent ». Numéro client obligatoire (8 chiffres). Produit reconnu d'après les noms de l'onglet Stock. Sans prix = prix de vente du Stock × quantité. `demain`, `2 kits`, `x2` compris. Refus si le numéro a déjà une commande en cours.
  - `#payé Awa 7500` / `#payé 70456789 om` / `#payé ligne 45` → statut Livrée + payé (Espèces par défaut, `om`/`orange` = Orange Money, `moov` = Moov Money) + sortie de stock. Refus s'il y a 0 ou plusieurs commandes en cours qui correspondent.
- **Sécurité** : seuls les messages du groupe branché sont lus (tous les autres groupes sont ignorés, rien n'est enregistré). L'expéditeur doit avoir son numéro dans l'onglet Équipe (les 8 derniers chiffres comparés) ; les livreurs sont refusés. Un message envoyé par le numéro branché lui-même compte comme la commerciale.
- **Confirmation** : **rien n'est envoyé dans le groupe** (numéro de la commerciale en lecture seule). Le résultat ✅/❌ va dans l'onglet « Agent » du Sheet et dans la tuile 🤖 « Groupe Agent » (Direction : depuis la dernière visite ; commerciale : 12 dernières heures ; un écran par erreur).
- **Technique** : `Code.gs` → `agentMsg_`, `agentCmd_`, `agentPaye_` (appelés par le webhook Evolution, réutilisent `api("addOrder"/"update")` avec une identité interne `AGENT_CRED_`) ; `data` renvoie `agent`. `api/whatsapp.js` : `groupsIgnore: false` (sinon Evolution ne transmet pas les groupes) — à appliquer en appuyant sur « Connecter » dans l'onglet WhatsApp. App : `agentScreens()`.
- **09/12 (v39) — « Message à moi-même » = l'agent.** Le numéro branché est celui de Wilfried (pas de commerciale pour l'instant). Tout message `#…` qu'il s'écrit à lui-même (chat « Message à moi-même ») est traité, sans groupe. Commandes en plus : `#jour` (reçues, livrées, encaissé, liste à confirmer / à livrer avec numéro), `#stock`, `#aide`. **L'agent répond dans ce chat** (accord de Wilfried le 09/12) : `agentReply_` (Code.gs, UrlFetchApp) → `api/agent.js` (Vercel) qui vérifie la clé du webhook (`agentOk`) puis envoie via Evolution `sendText` **uniquement au numéro branché lui-même** (le destinataire n'est jamais lu dans la requête). Le numéro branché est lu dans `body.sender` du webhook ; l'expéditeur = membre de l'Équipe avec ce numéro, sinon la Direction. Les messages du chat avec soi-même ne vont pas dans le superviseur.
- **09/12 (soir) — réponses courtes avec emojis + `#relance`.** Les réponses dans le chat sont brèves (`msg` renvoyé par `agentCmd_`/`agentPaye_`, `#jour` = 1 ligne de chiffres + 5 noms max par liste, stock 🟢🟠🔴). `#relance` (`agentRelance_`) : jusqu'à 8 clients (Nouvelle depuis +1 h, Injoignable/Reprogrammée, Promesse dont la date est arrivée, Prospect des 3 derniers jours ; pas ceux relancés aujourd'hui, colonne L), chacun avec un lien court `willshop-app.vercel.app/r/?t=…&k=…&p=…&c=…` (page `r/index.html` qui écrit le message et ouvre WhatsApp). **Wilfried clique et envoie lui-même** : rien n'est envoyé aux clients, et la relance n'est pas notée dans le Sheet (à ajouter si besoin).
- **09/12 (soir) — discussion sans #.** Dans « Message à moi-même », un message sans # part à l'IA (`agentChat_` → `api/agent.js` mode `ask`, Claude Haiku 5.5, ≈ 0,25 F par message). Le Sheet envoie le contexte (point du jour, stock, commandes en cours avec n° de ligne, 6 derniers échanges). L'IA répond court avec emojis et peut appeler l'outil `executer` avec UNE commande # (`#cmd`, `#payé ligne N`, `#relance`, `#jour`, `#stock`), exécutée par le Sheet avec les mêmes contrôles. Toutes les réponses commencent par 🤖 et les messages qui commencent par 🤖 sont ignorés (sinon boucle). Onglet Agent : résultat « 💬 … » = simple discussion (non affiché dans la tuile).
- **09/12 (soir) — notes vocales.** Dans « Message à moi-même », un vocal est transcrit (`agentEcoute_` → `api/agent.js` mode `audio` : Evolution `getBase64FromMediaMessage`, puis **Groq** `whisper-large-v3-turbo` si `GROQ_API_KEY` est dans Vercel (forfait gratuit), sinon OpenAI `gpt-4o-mini-transcribe` avec `OPENAI_API_KEY`), puis traité comme un message écrit. L'agent répond directement (sans répéter ce qu'il a compris, demande de Wilfried) ; la transcription est gardée dans l'onglet Agent, colonne Message. Ton de l'IA : gestionnaire / comptable, humain et sérieux.
- **09/12 (soir) — tour de l'agent (prend l'initiative).** `agentTour()` (déclencheur Apps Script basé sur le temps, toutes les 2 h ; actif de 8 h à 21 h) écrit à Wilfried dans « Message à moi-même » SEULEMENT s'il y a du nouveau (empreinte `TOUR_SIG`). Règles sans IA (`agentTourText_`) : 🛵 livré ? (en livraison depuis 3 h, confirmée depuis 20 h), 💰 payé ? (livrée sans paiement), 📞 pas encore appelés, 🛒 commande probable dans WhatsApp (mots-clés, numéro sans commande en cours), 💬 attendent ta réponse (hors « ok/merci »), 🔁 pas de réponse à ton message depuis 4 h (lien `/r/?k=s`), 📦 stock bas (1 fois/jour), 🌙 question du soir après 18 h. Wilfried répond en langage normal : l'IA (`agentChat_`) voit le tour dans les derniers échanges (ligne « 🤖 Tour » de l'onglet Agent) et met à jour. « Lu » non disponible (accusés de lecture non suivis). Coût : 0 F pour les tours, ≈ 0,25 F par réponse de Wilfried.
- **10/12 (10h) — liens courts + messages adaptés.** Les wa.me étaient trop longs. `lienCourt_(tel, msg)` écrit une ligne dans l'onglet « Liens » (ID 6 lettres, Tél, Message) et rend `https://willshop-app-abacetiendrebeogo3-1913s-projects.vercel.app/r/?i=ID` (autre adresse du même projet Vercel : l'app installée ne la capture pas ; propriété `SHORT_BASE` pour une adresse plus courte). `/r/?i=` appelle l'action publique `lien` du Sheet puis ouvre `api.whatsapp.com/send` (wa.me cassait les emojis). Étape 1 du matin : `agentRelMsgs_` demande à l'IA (api/agent.js mode `relmsg`, catalogue + 5 derniers messages) un message adapté par client, gardé la journée (`AGENT_RELMSG`, une tentative par client).
- **10/12 (10h05) — liens courts réparés (v47, Apps Script v24).** L'adresse `…-1913s-projects.vercel.app` est protégée par Vercel (page de connexion) : retour à `https://willshop-app.vercel.app/r/?i=ID`. Si l'app installée capture le lien, `r/index.html` montre un gros bouton vert « Ouvrir WhatsApp » (lien `whatsapp://send`) ; dans le navigateur, redirection directe vers `api.whatsapp.com`.
- **10/12 (10h15) — liens directs (v48, Apps Script v25).** Domaine `wshop-r.vercel.app` ajouté au projet Vercel (Production, public, hors app installée). Lien = `https://wshop-r.vercel.app/ID` → rewrite vercel.json → `api/r.js` lit l'action `lien` du Sheet et fait un 302 : Android → `intent://send…#Intent;scheme=whatsapp` (WhatsApp s'ouvre direct), sinon `api.whatsapp.com/send`. `/r/?i=` reste pour les anciens liens.
- **10/12 (9h50) — liens wa.me directs.** Les liens `/r/` s'ouvraient dans l'app installée (PWA, scope « ./ »). Maintenant `waLink_(t, k, c, p)` dans Code.gs fabrique `https://wa.me/<numéro>?text=…` (mêmes messages que r/index.html ; 8 chiffres → 226 ; numéros étrangers gardés en entier via `WA_FULL_`). Utilisé par le matin, #relance et le tour. Relances : les messages qui contiennent « merci / bien reçu / j'ai reçu » sans « ? » ne sont plus relancés.
- **10/12 (9h40) — matin plus court.** Pas d'intro quand il écrit « matin » (juste « ☀️ Bonjour » au réveil auto). Étape 1 = UN seul message (clé `mrelall`) : liste numérotée nom + extrait + lien `/r/` (15 max), puis « C'est fait / Plus tard ». « C'est fait » → `agentDo_` `a.chk` vérifie dans WhatsApp (messages OUT depuis la question) et répond « ✅ 12/15 envoyées · ⏳ Pas encore : … ». Fiches des étapes 2-3 raccourcies (nom · produit · prix · lieu, situation, 👉 lien, choix).
- **10/12 — matin en 3 étapes.** `agentMatinList_` : chaque question a `ph` (1 relances de messages : jamais répondu, pas répondu, ne répond plus depuis 4 h+, 15 max ; 2 mise en ordre : livraisons ratées, commandes pas confirmées, marchandise reçue, stock compté (« Green Mask 4 » → stockMove inventaire, `AGENT_WAIT` inv), caisse d'hier, argent en main (`AGENT_WAIT` caisse → `AGENT_CAISSE` {m, j}) ; 3 rendez-vous du jour : commandes « Demain » d'hier / jour = aujourd'hui, et messages clients qui visaient aujourd'hui (`agentRdvDate_` : demain, après-demain, lundi…dimanche, ce soir) ; dépôt promis → lien k=d). `agentAsk_` met l'en-tête d'étape quand `ph` change (`AGENT_MATIN.ph`).
- **10/12 — coach du soir (étape 2).** `agentCoach()` : déclencheur quotidien 20 h-21 h (UI Déclencheurs) ou « coach » dans Message à moi-même. Relit les discussions clients du jour (waData_(1), hors équipe et contacts perso, 25 max, 14 derniers messages chacune, avec « commande créée ou pas ») et les envoie à `api/agent.js` mode `coach` (Haiku, 900 tokens max). Réponse : 🎓 3 à 5 points (👤 problème + 💡 réponse prête), ⭐ Bravo, 🎯 Demain. Les prénoms seulement, jamais les numéros.
- **09/12 (22h30) — #modif / #annule.** `agentModif_` : `#modif ligne N` + annulée / reportée demain|jeudi / prix 6500 / lieu X / livrée [om] / payée [om] / confirmée / injoignable / en livraison / note …, combinables ; passe par `api("update")` (le stock revient tout seul si une livrée est annulée). L'IA (outil `executer`) sait l'utiliser et ne doit jamais dire qu'elle ne peut pas. Relances du matin : fiche (nom, 📱, produit, ce qui s'est passé) + lien `/r/` avec message adapté (k=l livraison pas faite, k=s avec produit), puis 1/2/3 pour noter.
- **09/12 (22h) — routine du matin (Apps Script v16).** `agentMatin()` : déclencheur quotidien « agentMatin » 8 h-9 h (créé dans Déclencheurs, pas de ScriptApp dans le code : sinon nouvelle autorisation Google), secours dans `agentTour` après 9 h, ou « matin » écrit dans Message à moi-même. Flag `AGENT_MATIN` `{d, on}` ; tant que `on`, `agentAsk_` prend `agentMatinQ_()` au lieu de `agentNextQ_()`. Ordre (`agentMatinList_`) : 🛵 livraisons prévues avant aujourd'hui pas faites (4 choix), 📞 commandes Nouvelle/Injoignable 12 h–4 j (lien k=n/k=i), puis WhatsApp 3 j sans commande en cours, un seul message par client : 📣 jamais répondu (k=r), 💬 oublié de répondre (k=r), 🗓️ promesse « demain / jeudi / je vais prendre » (k=m), 🔁 ne répond plus (k=s) ; 🔥 = client chaud, passé devant. 15 relances max. Puis 📦 marchandise reçue ? (« Oui » → `AGENT_WAIT` stock, il écrit « 10 Kit Minceur » → `agentStockIn_` → stockMove entree) et 💰 caisse d'hier. Fin : « ✅ Matin bouclé ! ». `/r/?k=r` = message « Désolé pour le retard ». Vision complète et étapes 2 à 5 : feuille de route.
- **09/12 (21h40) — une question à la fois (Apps Script v14-v15).** `agentAsk_` pose UNE question (1️⃣2️⃣3️⃣, gardée dans `AGENT_Q`) ; Wilfried répond 1/2/3 ou oui/non (`agentAnswer_` → `agentDo_`), la suivante part aussitôt ; « Pas encore » = plus reposée ce jour (`AGENT_SKIP`). Écrire « point » / « fais le point » lance le tour à toute heure. Sondages WhatsApp écartés (votes chiffrés, illisibles de façon fiable).
- **09/12 (21 h 40) — UNE question à la fois.** Le tour ne fait plus de liste : `agentNextQ_()` choisit la question la plus importante (livré ? → payé ? → appelé ? → commande probable ? → relance ? → attendent ta réponse → stock bas → question du soir), `agentAsk_()` l'envoie avec des choix numérotés 1️⃣ 2️⃣ 3️⃣ et la garde dans la propriété `AGENT_Q`. Wilfried répond « 1 », « 2 »… (ou oui / non) : `agentAnswer_()` fait l'action (`agentDo_` : livrée + payé, payé, statut) et envoie aussitôt la question suivante. « Pas encore » / « Non » = ne plus demander aujourd'hui (`AGENT_SKIP`). Pas de nouvelle question au tour suivant tant que la précédente a moins de 2 h. Sondages WhatsApp (sendPoll) écartés pour l'instant : les votes arrivent chiffrés et Evolution ne les rend pas de façon fiable.
- **Pas encore** : `#stock Green Mask +20` (ajuster), détection 24 h/24 des commandes dans les discussions clients (pour une future commerciale) avec résumé envoyé sur le numéro de Wilfried, jamais depuis celui de la commerciale (il faudra alors brancher 2 numéros).

## 6 bis. Écran « Campagne » (Direction, 29/10)
- **25/11/2026** : l'onglet Campagne suit maintenant le plan Green Mask (`CAMP` : départ 25/11, 3 jours de pub directe à 8 000 F pour 10 ventes/jour, puis tunnel ; achat 917 F les 2 sticks ; livraison déduite seulement si le client l'a payée ; objectif étape 1 = 50 000 F). Anciennes commandes archivées dans l'onglet « Commandes archive 25-11 », onglet Commandes vidé.
- Onglet `camp` « Campagne » (2e onglet de la Direction) : à l'origine suivi de la relance Kit Minceur lancée le **29/10/2026** selon `tunnels/kit-minceur-media/PLAN_PUB.md`.
- Code : bloc `/* ---------- Campagne pub Kit Minceur ... */` dans `index.html` : `CAMP` (date de départ, tableau des 7 jours, seuil 2 000 F, achat 2 400 F par défaut ou prix d'achat de l'onglet Stock, 1 000 F de livraison, capacité 15 livraisons/jour), `campDay()`, `campAdvice()`, `renderCamp()`, `bindCamp()`, `savePub()`.
- **Chiffres** (produit contenant « minceur ») : visiteurs = lignes de l'onglet Visites du jour ; commandes = commandes du jour hors prospects, promesses et annulées ; kits livrés = quantités des commandes passées à « Livrée » ce jour-là (colonne Q) ; encaissé = prix des commandes payées ce jour-là (colonne S).
- **Bilan** : coût par kit livré = pub ÷ kits livrés (vert ≤ 2 000 F, rouge au-dessus) ; gain = Σ(prix − 1 000 F − qté × achat) des kits livrés − pub ; cumul de J1 au jour choisi. Les pastilles J1…J7 permettent de revoir un jour passé et de corriger sa dépense.
- **Conseil de demain** (ordre des règles) : pas de dépense saisie → rien à conseiller ; plus de 15 commandes Kit à livrer → on bloque ; ≥ 5 000 F dépensés sans commande → couper et remplacer ; J1 → garder 10 000 F (argent pas rentré) ; coût par kit de la semaine > 2 000 F → ne pas monter ; sinon budget du plan, plafonné à +50 % de la dépense du jour. Toujours confirmé par Wilfried avant de toucher Meta.
- **Saisie** : Wilfried rentre la dépense pub chaque soir (champ + boutons rapides) → action `pubSet` → onglet **Pub**. Si le pont n'est pas à jour, l'app affiche « recolle Code.gs… ».
- Pour une prochaine campagne : changer `CAMP` (nom, `start`, `plan`, `produit`).

## 8. Superviseur WhatsApp (22/10)
- 07/12 : en bas de l'onglet WhatsApp, « Toutes les discussions (3 jours) » liste toutes les conversations, même celles qui n'ont pas besoin d'action (avant, seules les alertes s'affichaient).
- **But** : lire le WhatsApp de la commerciale (connecté par QR code via Evolution API, serveur Railway) et lui dire qui répondre ou relancer. **Lecture seule** : rien n'est jamais envoyé depuis ce numéro (risque de bannissement), la commerciale envoie elle-même avec le bouton « Écrire ».
- **Flux** : Evolution → webhook `MESSAGES_UPSERT` → pont Apps Script `doPost` avec `?k=<clé>` (`waWebhook_`) → onglet **Messages** (Date ISO · Tél · Nom · Sens IN/OUT · Texte · Type · ID). Onglet **Suivi WA** (Tél · État perso/pause · Jusqu'à · Par · Le).
- **Pont** : actions `waData` (messages 14 j + suivi), `waMark` (perso / pause / reactiver), `waKey` (Direction : clé secrète du webhook, créée toute seule dans les propriétés du script).
- **Vercel** : `api/whatsapp.js` (Direction : statut, QR code, déconnexion ; variables `EVOLUTION_API_URL`, `EVOLUTION_API_KEY` (ou `AUTHENTICATION_API_KEY`), `WA_INSTANCE` facultatif) et `api/relance.js` (bouton « Rédiger avec l'IA », variables `OPENAI_API_KEY`, `OPENAI_SUPERVISOR_MODEL` facultatif).
- **App** : onglet `wa` « WhatsApp » (Direction et commerciale). Moteur entre `/* SV-ENGINE-START */` et `/* SV-ENGINE-END */` (`svEvaluate`, `svBuild`) : jamais répondu, attend une réponse, promesse dite sur WhatsApp, intéressé sans commande, ne répond plus. Les relances liées à une commande restent dans « Ma journée ».

## 7. Chantiers à faire (par ordre de priorité)

### A. Checklist et suivi de la commerciale — ✅ FAIT le 19/10 (pont v5)
Réalisé avec l'onglet « Tâches » (Date · Qui · Type · Clé · Faite à · Note · Ajoutée par), sans colonne V dans Commandes : les contacts enregistrés sont des lignes de type `contact` dont la clé est le numéro. Code : `renderSalesHome()`, `teamDay()`, `crText()`, `renderTeamFollow()`. Spécification d'origine :
1. **Nouvel onglet « Accueil » pour `sales`**, affiché après « Ma journée » (et par défaut quand `ws_dayDone` = aujourd'hui).
   - Bloc « À faire maintenant » : une ligne par groupe de `TODO_GROUPS`, avec le nombre. Un toucher ouvre Commandes en mode « À faire » sur ce groupe.
2. **Checklist du jour** (enregistrée dans un nouvel onglet **« Tâches »** : Date · Qui · Tâche · Prévue à · Faite à · Note · Ajoutée par) :
   - Poster les statuts WhatsApp du matin.
   - Enregistrer les contacts des nouveaux clients : liste des numéros du jour avec un bouton « Enregistré ✓ » (nouvelle colonne **V « Contact enregistré »** dans Commandes), plus un bouton qui prépare le message *« Enregistre notre numéro pour voir nos nouveautés et promos dans nos statuts 🙏 »*.
   - **Comptes-rendus à 10 h, 12 h, 14 h, 16 h et 18 h** dans le groupe WhatsApp (horaires confirmés par Wilfried). Le texte est généré automatiquement (commandes confirmées, relances envoyées, contacts enregistrés, injoignables) et partagé avec `https://wa.me/?text=...`. Le bouton marque le compte-rendu comme posté.
   - Tâches libres ajoutées par la Direction.
   - Rappel dans l'app quand un compte-rendu est en retard de plus de 30 min.
3. **Pont** : nouvelles actions `tasks` (lecture), `taskDone`, `taskAdd` (Direction seulement). Champ `contact` autorisé dans `update` (colonne 22). Lire 22 colonnes au lieu de 21.
4. **Accueil Direction** : bloc « Suivi de Yasmine » (routine x/y, heure des statuts, contacts enregistrés x/y, comptes-rendus ✓/✗, historique sur 7 jours).

### B. Notifications toutes les 2 h (plus tard)
Web Push : clés VAPID dans les variables Vercel, abonnements enregistrés dans le Sheet, et un déclencheur Apps Script toutes les 2 h qui appelle une fonction Vercel d'envoi (le cron gratuit de Vercel ne tourne qu'une fois par jour). Le Huawei de Yasmine n'a pas les services Google : pour elle, garder les rappels dans l'app.

### C. Tunnel Green Mask avec Awa
Même modèle que le Kit, livraison à 1 000 F. En attente de la vidéo d'Awa avec le Green Mask.

### D. Plus tard
- Assistant IA : Wilfried ajoute `ANTHROPIC_API_KEY` dans Vercel. 07/12 étape 1 faite (Haiku 5.5 + l'assistant voit les tâches du jour, les discussions WhatsApp 3 jours et les alertes du superviseur). Étape 2 faite (v26) : l'IA propose des actions (outils `stock_ajuster` réservé direction, `commande_statut`, `commande_tag`, `commande_note`, `relance_faite`) ; `api/chat.js` renvoie `{text, actions}` sans rien écrire ; l'app affiche une carte « Je vais faire ça » + Confirmer/Annuler (`aiDescribe`, `aiCard`, `aiRun` dans index.html) et n'écrit dans le Sheet qu'après Confirmer, via les actions existantes `stockMove` et `update` avec le PIN de la personne. Code.gs inchangé. Étape 3 faite (v27) : `api/relance.js` passe sur Claude Haiku 5.5 (OpenAI seulement si pas de clé Anthropic) ; onglet WhatsApp : bouton « L'IA prépare tout » (15 messages max), puis « Écrire » ouvre WhatsApp avec le texte, la commerciale envoie elle-même. Rien n'est envoyé automatiquement.
- 07/12 (v28-v29) : réponses de l'assistant courtes (3 phrases / 5 tirets max). Détection des commandes WhatsApp : bouton « 🛒 L'IA cherche les commandes » (onglet WhatsApp, `svFindOrders`) lit les discussions 24 h des numéros sans commande en cours et propose des cartes `commande_creer` (Confirmer → action `addOrder` source « WhatsApp direct » ; Modifier → formulaire pré-rempli ; Ignorer). Anti-doublon : numéro avec commande en cours = carte « Déjà enregistrée ». Aussi possible depuis l'Assistant.
- 07/12 (v30) : `autoOrders()` : toutes les 30 min, si l'app est ouverte (direction ou commerciale, verrou `ws_auto_at` dans le téléphone), l'IA lit les nouveaux messages WhatsApp et CRÉE les commandes (statut Confirmée, tag « IA à vérifier », source WhatsApp direct) ; relit le Sheet juste avant pour éviter les doublons. `dailyHtml()` en haut de l'Accueil / Ma journée : 1) commandes IA à vérifier (C'est bon / Corriger / Pas une commande = Annulée), 2) point du soir dès 19 h (livrée oui + mode de paiement / non = reprogrammée demain), 3) bilan du jour calculé sans IA (reçues, livrées, encaissé, pub, coût produits, reste). Limite : ne tourne pas si aucune app n'est ouverte ; version 24 h/24 = déclencheur Apps Script (à faire si besoin).
- 07/12 (v31) : « 💰 Mon argent » (Direction, en bas du bloc de l'Accueil) : caisse du moment, puis partage proposé = d'abord l'obligatoire (pub de demain, produits manquants pour les commandes à livrer × prix d'achat, frais d'expédition), puis le reste dans les enveloppes de Wilfried (montants fixes d'abord, puis %). Tout est gardé dans le téléphone (localStorage `ws_money`), jamais dans le Sheet : postes privés. L'assistant le lit (direction seulement) et a l'outil `caisse_maj` (« j'ai 15 000 F »).
- 07/12 (v32) : formulaire Ajouter : verrou `orderSaving` (un seul envoi), anti-doublon même tél + produit < 2 min, `addOrder` sans 2e essai automatique, et la commande affichée est retirée si l'envoi échoue (avant, elle restait 30 min à l'écran sans exister dans le Sheet).
- Branchement respond.io (forfait Growth requis pour l'API) ou API WhatsApp Cloud de Meta (projet « Mon Closeur »).

## Will Academy (app séparée)

- Code : dossier `academie/` → projet Vercel `willshop--academie`, adresse **https://will-academy.vercel.app** (dossier racine = `academie`).
- Ne jamais la remettre sous willshop-app.vercel.app : l'app WillShop (scope `/`) l'avalerait. L'ancienne adresse `/academie/` renvoie vers la nouvelle.
- Données : Sheet « WillShop Académie » (ID 1Zdj2DA8Zh_iHEfdvYg6GdFTNMSsjth0v8W2-TXOxIhU), onglets Prospects, Relances, Config (PIN en B1), Budget pub, Tableau de bord.
- API : `apps-script/tunnel-logger.gs` (projet « WillShop Commandes Tunnels »), requêtes `{app:1, action, pin, p}`.

## Tunnel Will Academy (formation vidéos IA) — état au 27/10/2026

- **Format retenu** : « appel vidéo » comme le Kit Minceur. Vidéo de Sadia en haut (une par étape), ses paroles s'écrivent mot à mot dessous pendant qu'elle parle, puis les boutons. Fichier : `tunnels/will-academy-appel.src.html` (build : `cd tunnels && python3 build-will-academy.py`).
- Versions abandonnées (gardées pour mémoire) : `will-academy-chat`, `will-academy-jeu`, `will-academy-parcours`, `will-academy-video`.
- **Vidéos** : `academie/media/*.mp4` servies sur https://will-academy.vercel.app/media/ (montage : `python3 academie/media/build_videos.py <dossier>` → recadrage 4:5, logo, son, `captions.json` = minutage des paroles). Les 8 vidéos actuelles sont à refaire (erreurs de prononciation, phrases manquantes, ordre du parcours à revoir).
- **Pas encore en ligne** : la page Systeme.io /videos-ia garde l'ancien tunnel Sadia + le script de suivi `tunnels/formation-videos-ia-tracking.html` dans son code de pied de page. À la mise en ligne : remplacer le bloc de code et retirer ce script (sinon double comptage).
- Suivi : le tunnel envoie au Sheet « WillShop Académie » et au Pixel 2354404514688190 seulement sur systeme.io.
- Présentiel du 23/10 retiré du nouveau tunnel (date passée).

## Tunnel « Crée ton personnage IA » — Vanessa (18/11/2026)
- Fichier : `tunnels/personnage-ia-vanessa.html` (bloc Code HTML Systeme.io) ; essai : https://willshop-app.vercel.app/essai/personnage-ia.html (rien n'est envoyé au Sheet sur /essai/).
- Parcours : 1 accroche (OUI/Non) → 2 blocage (5 boutons) → 3 « on te comprend » → 4 la formation (5 vidéos) → 5 offre 5 000 F (rouge « Je m'inscris » = Chariow, ou WhatsApp si `CHARIOW` vide ; jaune « J'ai une question ») → 6 « J'hésite » → vidéo de bienvenue offerte.
- Vidéos : `CFG.CLIPS` c1…c6 = clips PROVISOIRES de l'ancien tunnel LIA, à remplacer par 01…06.mp4 de Vanessa + minutage `CAPS`.
- Suivi : produit « Formation Personnage IA », identifiant `vn_sid` (localStorage), réf = 4 derniers caractères (dans le message WhatsApp). Étapes : Arrivée, Intéressé, Blocage, Solution vue, Formation vue, Offre vue, Hésite, Vidéo gratuite, Clic WhatsApp, Commande (Chariow), Achat.
- Achat : page `academie/merci.html` (will-academy.vercel.app/merci.html) → à mettre comme redirection après paiement Chariow si possible.
- `apps-script/tunnel-logger.gs` modifié (étapes, achat, numéro modifiable, action `pin`) : À RECOLLER dans le projet Apps Script « WillShop Commandes Tunnels » puis Déployer → Gérer les déploiements → modifier → Nouvelle version (même URL).
- **EN LIGNE (18/11)** : https://will-academy.vercel.app/personnage-ia/ (fichier `academie/personnage-ia/index.html` = tunnel enveloppé ; à régénérer après chaque modif du tunnel). Pixel « Portfolio Pack Pro » 1601889501091366 (compte shopwill), chargé seulement s'il n'est pas déjà sur la page. Clips montés dans `academie/media/vanessa/` (01…06, 03b Mariam, 04b Ibrahim), captures floutées dans `preuves/`.
- Apps Script « WillShop Commandes Tunnels » redéployé en version 7 le 18/11 (même URL) avec le nouveau `tunnel-logger.gs`. Test vérifié : visite + étape « Blocage » reçues dans l'onglet Prospects.

## Tunnel « Offre Fêtes 15 000 F » — media buying (18/11/2026)
- Offre : 2 vidéos + 3 affiches + pub Facebook lancée et suivie 7 jours = 15 000 F (avance 7 500 F, reste après avoir vu le travail). Budget pub à part (carte du client, ou Mobile Money → Willy paie avec sa carte). Rencontre à Ouaga : +2 000 F de déplacement. 50 places jusqu'au 31 décembre.
- Source : `tunnels/offre-fetes-media/flow.js` (+ réglages `CFG` dans `build.py`) → build : `python3 tunnels/offre-fetes-media/build.py` → `tunnels/offre-fetes-willy.html` (bloc Code HTML Systeme.io), `offre-fetes/index.html` (page en ligne https://willshop-app.vercel.app/offre-fetes/), `essai/offre-fetes.html` (rien envoyé au Sheet).
- Parcours : commerce → pub déjà ? → exemples (médias du Pack Pro) → offre → carte ou pas → page Facebook → appel / rencontre (quartier) / WhatsApp → jour + heure (`CFG.heures`, ou lien Google Agenda dans `CFG.agenda`) → prénom + commerce + numéro → récap → WhatsApp.
- Données : envoyées avec `agence: 1` → onglet **Clients Pub** du Sheet WillShop (créé tout seul), jamais dans Commandes. Statut auto : Visiteur → Prospect → RDV demandé ; ensuite dans l'app (onglet Agence) : RDV fait, Acompte payé, En production, Pub lancée, Terminé, Perdu.
- `apps-script/tunnel-logger.gs` (fonctions `upsertAgence`, `agUpdate_`, `agAdd_`) : collé et redéployé par Claude le 18/11 à 17 h 26 = **version 9** du projet « WillShop Commandes Tunnels » (même URL). Vérifié : le serveur répond « actif ».
- ⚠️ `academie/personnage-ia/index.html` commence par un petit script : si la page s'ouvre dans l'app Will Academy installée (mode standalone), elle renvoie vers « / » (tableau de bord). À GARDER quand on régénère la page depuis le tunnel. Pour tester le tunnel sur le téléphone de Wilfried : https://willshop-app.vercel.app/essai/personnage-ia.html

### Onglet « Agence » de l'app Will Academy (18/11/2026)
- `academie/index.html` : 4e onglet « Agence » (code `viewAg`, `agJour`, `agClients`, `agTunnel`, `openAg`, `agUpd`). Réglages en haut du bloc : `AG = { prix, avance, deplacement, objectif, places }`.
- Aujourd'hui : encaissé du mois / objectif, reste à encaisser, places prises, rendez-vous (date lue dans le texte « Jeudi 19 nov. à 15 h »), à livrer (livraison auto à +2 jours après l'acompte), pubs en cours (jour X/7, bilan à envoyer), prospects à appeler.
- Clients : filtres + fiche (WhatsApp avec message prêt, bouton « étape suivante », encaissé, dates, retouches, note) ; bouton + = client hors tunnel (`agAdd`).
- Tunnel : entonnoir par étape, plus grand départ, répartition commerce / pub / carte / rendez-vous.
- Serveur : `acaData` renvoie `agence` (onglet Clients Pub du Sheet WillShop, colonnes U « Pub lancée le », V « Acompte le ») ; actions `agUpdate`, `agAdd` dans `tunnel-logger.gs`.

## Tunnel « Starter Pack 15 000 F » — Willy en vidéo + Google Agenda (19/11/2026)
- Remplace l'offre fêtes (qui n'est plus mise en avant). Offre : 2 vidéos + 5 affiches + pub configurée et suivie 7 jours = 15 000 F ; avance 7 500 F, le reste quand les vidéos et affiches sont prêtes, avant le lancement de la pub. Budget pub à part, sur la carte du client.
- Fichier : `starter/index.html` → https://willshop-app.vercel.app/starter/ ; essai : `essai/starter.html` (copie identique, rien n'est envoyé sur /essai/ ni avec `?test`). Réglages dans `CFG` en haut du script (vidéos `v1…v4` + `arnaque`, exemples, photo, Pixel 2301144290453434 « Starter Pack - Willy Tiendré », compte shopmoney).
- 19/11 : vidéos v1, v2, v3 en ligne (16:9, son -11 LUFS, nouveaux noms de fichier à chaque refonte : cache 1 an). Pas de vidéo 4 ni « arnaque » (choix de Willy) : la zone vidéo se replie et le texte s’affiche. Réponses visibles à 95 % de la vidéo, pas de bouton Passer, pas de texte recopiant la vidéo.
- Format : vidéo de Willy en haut (« Passer », barre de progression), bulles, gros boutons jaunes. Parcours : accroche OUI/Non → v1 domaine (+ « Autre ») → v2 expérience pub → v3 offre (carte « moto et essence » : 15 000 F = travail de Willy, budget pub = Facebook) + exemples (+ bonus « J'ai peur de l'arnaque ») → v4 contact à distance d'abord (WhatsApp, appel ; rencontre 2 000 F en dernier recours) → jour + heure LIBRES → prénom, commerce, numéro → règles à accepter → réservation → récap → WhatsApp.
- **Agenda** : `tunnel-logger.gs` → `doGet(?dispo=1)` renvoie les créneaux libres (`creneaux_`, réglages `RDV_CFG` : 9 h, 11 h, 15 h, 17 h, 5 jours sans dimanche, au moins 2 h à l'avance). Tout événement de l'agenda principal bloque le créneau ; un événement « toute la journée » bloque la journée sauf si son titre commence par « ~ ». `doPost {agence:1, type:"rdv", slot}` → `rdvReserve_` revérifie sous verrou, crée l'événement (30 min, rencontre 60 min) et passe la fiche en « RDV demandé ». Si le créneau vient d'être pris, le tunnel fait choisir un autre créneau. Si l'agenda ne répond pas, le tunnel propose des créneaux fixes (`creneauxSecours`).
- Le script a besoin de l'autorisation Google Agenda : après avoir recollé, Déployer → Gérer les déploiements → Nouvelle version, et accepter l'accès à l'agenda.
- Suivi (onglet Clients Pub, produit « Starter Pack 15 000 ») : Arrivée, Intéressé, Commerce, Pub, Offre vue, Rendez-vous, Numéro donné, Règles acceptées, Clic WhatsApp. App Will Academy → Agence → Tunnel : entonnoir filtré sur le Starter Pack (`AG.offre`).


## Tunnel Green Mask EN LIGNE sur Vercel (02/12/2026)
- Page : https://willshop-app.vercel.app/green-mask/ (fichier `green-mask/index.html` = `tunnels/green-mask-chat.html` enveloppé + pixel Meta 1530587975198974 dans le head). Plus besoin de Systeme.io.
- À régénérer après chaque modif du tunnel. `?test` dans l'adresse = rien n'est envoyé (Sheet + pixel).
- Parcours : intérêt → « Pourquoi tu veux le Green Mask ? » → prix animé → ville/quartier → heure de livraison (aujourd'hui avant midi / après-midi / soir, selon l'heure) → numéro → récap 4 500 F → WhatsApp.

## Tunnel Kit Barbe EN LIGNE sur Vercel (09/12/2026)
- Page : https://willshop-app.vercel.app/kit-barbe/ (`kit-barbe/index.html`, même moteur et même pixel que le Green Mask). `?test` = rien n'est envoyé (Sheet + pixel).
- Fabriqué depuis `green-mask/index.html` : `python3 tunnels/kit-barbe-media/build_kit_barbe.py green-mask/index.html kit-barbe/index.html`.
- Vendeur : « Moussa · WillShop », conseiller barbe (chat simple, sans vidéo). Image : vraie photo du kit `media/kit-barbe/kit.jpg`.
- Parcours : les 3 produits tombent un par un (shampoing, huile, baume) → « Le tout à 6 500 F » (9 000 F barré) → « Tu es intéressé ? » → « Voici ton résultat en 3 semaines » + 3 tuiles photo avant/après qui arrivent gauche/droite (tableau `RES`, images `media/kit-barbe/res-*.jpg`, étiquette « Illustration » car ce ne sont pas des clients WillShop) → ville → quartier → jour (Aujourd’hui avant 18 h / Demain / Un autre jour = 6 jours datés, sans heure imposée) → numéro → récap 1 kit / 2 kits → WhatsApp.
- Images de chute : `media/kit-barbe/shampoing.jpg`, `huile.jpg`, `baume.jpg` (découpées dans la photo du kit).
- Prix : Ouaga 6 500 F livraison offerte (2 kits 12 000 F), paiement à la livraison. Autres villes : + 1 000 F d'expédition (7 500 F / 13 000 F), Mobile Money avant l'envoi.
- Produit envoyé au Sheet : « Kit Barbe » (qte 1 ou 2).
