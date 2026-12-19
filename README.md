# Rapido Karaoké — Karaoké XXL

Inscriptions des équipes en amont, confirmation de présence le soir, tirage d'une équipe par thème (la roue est faite main) et régie en direct.
Même base que rapido-quiz et rapido-artistes : Worker Cloudflare + Durable Object SQLite, redéployé à chaque push sur `main`.

## Le principe de la soirée (20h–23h)
On s'inscrit à l'avance avec sa chanson (seul·e ou en équipe). Le soir, on **gagne sa place en duel** : l'appli tire 2 inscrits présents, la roue faite main désigne l'épreuve, et le gagnant chante sa chanson en entier. Le perdant reste dans le tirage. Les déguisés ont 2 fois plus de chances d'être tirés, défilent en fin de soirée et ont l'avantage indiqué dans les réglages. Final : une chanson pour toute la salle.

## Les pages
- `/` : inscription (avant la soirée), puis le soir même « Vous êtes inscrits ? » (retrouver son nom + On est là !) et les ajouts sur place
- `/g/CODE` : la page perso de chaque inscrit (statut, chanson, présence, « Duel ! », « Place gagnée », « C'est à vous »)
- `/admin` : la régie (mot de passe choisi à la première visite)
  - à gauche : les inscriptions en temps réel (pistes, présence, ⭐ Déguisé, place d'office, statut), avec un filtre « Déguisés » pour le défilé
  - à droite : Sur scène (« Chanson terminée »), Duel (lancer, choisir l'épreuve tombée, désigner le gagnant, remplacer un absent), Place gagnée · à suivre
  - Réglages : mode soirée, places, avantage des déguisés, épreuves de la roue, lien + QR, export, mot de passe, effacement
- `/ecran` : l'écran à projeter (le duel et son épreuve, sinon qui chante ; la suite ; le QR)

## Règles du tirage
- Seuls les présents, pas encore passés, dont la piste n'est pas « à changer » peuvent être tirés.
- Les déguisés (cochés ⭐ par la régie) ont 2 fois plus de chances.
- S'il n'y a plus assez d'inscrits pour un duel, la liste d'attente puis les ajouts sur place complètent tout seuls.
- Le gagnant monte directement sur scène si elle est libre, sinon il passe dans « à suivre ».

## Mise en ligne
1. Créer le dépôt privé `yoyo-fait-son-show/rapido-karaoke` et y pousser ce dossier.
2. Cloudflare → Workers & Pages → Créer → Importer un dépôt Git → `rapido-karaoke` (commande de déploiement : `npx wrangler deploy`).
3. Ouvrir `https://rapido-karaoke.yoyofaitsonshow.workers.dev/admin` et choisir le mot de passe admin.

## Où changer quoi
- Textes de la page d'inscription : `public/index.html`
- Couleurs : `public/css/base.css` (variables en haut)
- Épreuves de la roue, places, titre, date, avantage des déguisés : directement dans l'admin (Réglages)
