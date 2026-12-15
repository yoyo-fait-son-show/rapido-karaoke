# Rapido Karaoké — Karaoké XXL

Inscriptions des équipes en amont, confirmation de présence le soir, tirage d'une équipe par thème (la roue est faite main) et régie en direct.
Même base que rapido-quiz et rapido-artistes : Worker Cloudflare + Durable Object SQLite, redéployé à chaque push sur `main`.

## Les pages
- `/` : inscription (avant la soirée), puis le soir même « Vous êtes inscrits ? » (retrouver son équipe + On est là !) et les ajouts sur place
- `/g/CODE` : la page perso de chaque équipe (statut, chanson, présence, « Préparez-vous », « C'est à vous »)
- `/admin` : la régie (mot de passe choisi à la première visite)
  - à gauche : les inscriptions en temps réel (validation des pistes, présence, appel manuel, thème, statut)
  - à droite : l'équipe qui chante, les 2 équipes qui se préparent, et les boutons de thème : la roue tombe sur un thème → tu cliques → l'appli tire une équipe présente de ce thème
  - Réglages : ouvertures, places, thèmes de la roue, lien + QR, export des chansons, mot de passe, effacement après la soirée
- `/ecran` : l'écran à projeter (sur scène + préparez-vous + QR)

## Règles du tirage
- Seules les équipes présentes, pas encore passées, et dont la piste n'est pas « à changer » peuvent être tirées.
- Un thème vide est grisé : relance la roue.
- La case Joker tire dans tous les thèmes.
- Plus aucun inscrit présent → la liste d'attente prend le relais toute seule, puis les ajouts sur place.
- Le 1er tirage monte directement sur scène ; ensuite chaque tirage s'ajoute à la file.

## Mise en ligne
1. Créer le dépôt privé `yoyo-fait-son-show/rapido-karaoke` et y pousser ce dossier.
2. Cloudflare → Workers & Pages → Créer → Importer un dépôt Git → `rapido-karaoke` (commande de déploiement : `npx wrangler deploy`).
3. Ouvrir `https://rapido-karaoke.yoyofaitsonshow.workers.dev/admin` et choisir le mot de passe admin.

## Où changer quoi
- Textes de la page d'inscription : `public/index.html`
- Couleurs : `public/css/base.css` (variables en haut)
- Thèmes, places, titre, date : directement dans l'admin (Réglages)
