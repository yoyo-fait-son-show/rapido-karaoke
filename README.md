# Rapido Karaoké

Appli du Karaoké XXL (Cloudflare Worker + Durable Object SQLite). Aucune inscription à l'avance.

1. Le soir, on ouvre le jeu dans `/admin`. L'écran `/ecran` affiche le QR code.
2. On scanne, on entre son prénom ou son nom d'équipe : on est dans le tirage (déguisés : 2 fois plus de chances).
3. La régie lance un duel : 2 joueurs tirés au sort, un défi, un gagnant.
4. Le gagnant choisit sa chanson dans la liste (sur son téléphone, ou la régie le fait pour lui) et la chante en entier.

Pages : `/` (jouer), `/g/CODE` (ma partie), `/admin` (régie et réglages), `/ecran` (projection).
Liste de chansons de départ : `src/songs.js`, modifiable dans Réglages. Un push sur `main` met en ligne.
