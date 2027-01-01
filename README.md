# Simon le bougon

Un petit jeu de plateforme rétro, pour rire : Simon achète un sac de peanuts, elles sont rances, et il part se plaindre au service à la clientèle des **Pinottes Royales inc.**, jusqu'au bureau du PDG.

**Niveau 2 :** à la fin du niveau 1, un certain Crispo vient rire de Simon. Simon le poursuit dans l'usine, l'entrepôt (convoyeurs, caristes, drones), le centre d'appels « 100 % automatisé » (robots, sondages) et l'étage de la direction, jusqu'au président du conseil... qui cache quelqu'un sous son masque.

**Niveau 3 :** Simon arrive au siège social pour son premier jour comme PDG... sauf que le PDG, c'est encore Crispo. Simon est analyste fonctionnel dans l'équipe TI : XML mal formé, Copilot inconnu, comité d'approbation qui prend son temps (« Envoie, dépêchez-vous! »). Crispo lui retire sa garde, Simon entre en furie, puis affronte Milhouse, le collègue le plus déterminé de l'équipe, qui se bat... en dansant. Et après? La retraite.

**Niveau 4 (le dernier) :** Simon, à la retraite, va enfin jouer au golf au club **Le Bogey Doré**. Sauf que le groupe en avant joue depuis 6 h du matin, les bernaches gardent le terrain, les voitures de golf foncent partout et les balles volent (« Fore! »). Le Marshal, au lieu de faire son travail, donne un avis d'infraction... à Simon. Boss final : le Marshal, au 18e trou. Et dans le stationnement en rénovation, attention à la dénivellation de moins d'un pouce.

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
| 2 | À l'écran titre, aller directement au niveau 2 (une fois le niveau 1 terminé) |
| 3 | À l'écran titre, aller directement au niveau 3 (une fois le niveau 2 terminé) |
| 4 | À l'écran titre, aller directement au niveau 4 (une fois le niveau 3 terminé) |

Pour tester sans tout rejouer : ajouter `?niveau=4` à l'adresse (https://frankybboy.github.io/simonbougon/?niveau=4) débloque les touches 2, 3 et 4 à l'écran titre (`?niveau=3` débloque seulement 2 et 3).

3 vies par niveau, 3 points de patience par vie, un point de sauvegarde (« Prenez un numéro ») avant chaque patron. Le café redonne de la patience.

## Technique

- HTML5 canvas en 320 × 180, agrandi au pixel près. Aucune dépendance, aucune étape de build : `index.html` + `game.js`.
- Tous les sprites (Simon, employés, répondeur, PDG, Crispo, robots, drones, Milhouse, golfeurs, bernaches, voiturettes, le Marshal), la police pixel, la musique chiptune et les bruitages sont générés par le code (Web Audio).
- Déployé tel quel avec GitHub Pages (branche `main`, dossier racine).

Pour jouer en local : ouvrir `index.html`, ou lancer `npx serve .` dans le dossier.

La compagnie, ses dirigeants, ses peanuts, le club de golf et son Marshal sont inventés.
