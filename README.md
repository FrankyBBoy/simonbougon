# Simon le bougon

Un petit jeu de plateforme rétro, pour rire : Simon achète un sac de peanuts, elles sont rances, et il part se plaindre au service à la clientèle des **Pinottes Royales inc.**, jusqu'au bureau du PDG.

**Jouer :** https://frankybboy.github.io/simonbougon/

## Contrôles (clavier)

| Touche | Action |
| --- | --- |
| ← → | Bouger |
| Espace (ou ↑) | Sauter, et écraser les employés |
| X | Lancer des peanuts |
| M | Couper ou remettre le son |
| P ou Échap | Pause |
| Entrée | Commencer, passer les scènes |

3 vies, 3 points de patience par vie, un point de sauvegarde (« Prenez un numéro ») avant le patron. Le café redonne de la patience.

## Technique

- HTML5 canvas en 320 × 180, agrandi au pixel près. Aucune dépendance, aucune étape de build : `index.html` + `game.js`.
- Tous les sprites (Simon, employés, répondeur, PDG), la police pixel, la musique chiptune et les bruitages sont générés par le code (Web Audio).
- Déployé tel quel avec GitHub Pages (branche `main`, dossier racine).

Pour jouer en local : ouvrir `index.html`, ou lancer `npx serve .` dans le dossier.

La compagnie, son PDG et ses peanuts sont inventés.
