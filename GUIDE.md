# Neige Pyrénées : mise en ligne et installation sur iPhone

Compte environ 20 minutes, une seule fois. Tout est gratuit et se fait dans le navigateur, sans rien installer.

---

## Ce que contient le dossier

| Élément | Rôle |
|---|---|
| `index.html`, `style.css`, `app.js` | L'application elle-même |
| `sw.js`, `manifest.webmanifest`, `icons/` | Ce qui permet d'installer l'app et de l'ouvrir hors ligne |
| `data/stations.json` | La liste des stations (altitudes, liens). C'est le seul fichier que tu modifieras de temps en temps. |
| `data/latest.json`, `data/grid.json` | Les données neige, recalculées 4 fois par jour |
| `scripts/update.py` | Le programme qui va chercher les données et calcule la recommandation |
| `.github/workflows/update.yml` | La tâche qui lance ce programme 4 fois par jour sur les serveurs de GitHub |

Le dossier `.claude` sert seulement à mes tests sur l'ordinateur. Ne l'envoie pas sur GitHub. Le dossier `captures` est facultatif.

---

## Étape 1 : créer le dépôt GitHub

Le dépôt est le dossier en ligne qui contiendra l'app.

1. Va sur github.com et connecte-toi.
2. En haut à droite, clique sur **+**, puis sur **New repository**.
3. Dans **Repository name**, tape `neige-pyrenees`.
4. Choisis **Public**. L'hébergement gratuit l'exige. Le code sera visible, mais il ne contient aucun secret.
5. Ne coche rien d'autre et clique sur **Create repository**.

## Étape 2 : envoyer les fichiers

1. Sur la page du nouveau dépôt, clique sur le lien **uploading an existing file**.
2. Ouvre le dossier de l'app sur ton ordinateur, sélectionne tout sauf le dossier `.claude`, et fais glisser l'ensemble dans la page GitHub.
3. En bas de la page, clique sur **Commit changes**.
4. Vérifie que le fichier `.github/workflows/update.yml` apparaît dans le dépôt. Certains navigateurs ignorent les dossiers dont le nom commence par un point. S'il manque, crée-le à la main :
   - clique sur **Add file**, puis sur **Create new file** ;
   - tape exactement `.github/workflows/update.yml` comme nom (les `/` créent les dossiers) ;
   - colle le contenu du fichier `update.yml` et clique sur **Commit changes**.

## Étape 3 : autoriser la mise à jour automatique

1. Dans le dépôt, ouvre **Settings**, puis **Actions**, puis **General**.
2. Tout en bas, dans **Workflow permissions**, choisis **Read and write permissions** et clique sur **Save**.

Sans ce réglage, la tâche peut lire les données mais pas les enregistrer.

## Étape 4 : publier le site avec GitHub Pages

1. Ouvre **Settings**, puis **Pages**.
2. Dans **Source**, choisis *Deploy from a branch*. Dans **Branch**, choisis `main` et le dossier `/ (root)`, puis clique sur **Save**.
3. Attends une ou deux minutes et recharge la page. L'adresse de ton app s'affiche, sous la forme `https://TON-PSEUDO.github.io/neige-pyrenees/`.

## Étape 5 : lancer une première mise à jour à la main

1. Ouvre l'onglet **Actions** du dépôt. Si GitHub le demande, clique sur le bouton vert pour activer les workflows.
2. À gauche, clique sur **Mise à jour des données neige**, puis sur **Run workflow**, et encore sur **Run workflow** dans le menu qui s'ouvre.
3. Le passage dure quelques minutes. Une coche verte veut dire que tout s'est bien passé.
   Une croix rouge veut dire que la mise à jour a échoué. Clique dessus pour lire l'erreur. L'app continue d'afficher les données précédentes, avec leur date.

Ensuite, la mise à jour se fait seule vers 6 h, 10 h, 14 h et 19 h (heure de Paris). GitHub a parfois 5 à 20 minutes de retard, c'est normal.

Attention : si personne ne touche au dépôt pendant 60 jours, GitHub met la tâche en pause et t'envoie un e-mail. Pour la relancer, retourne dans **Actions** et clique sur **Enable workflow**.

## Étape 6 : installer l'app sur l'iPhone 11

1. Ouvre Safari. L'installation ne marche pas depuis Chrome sur iPhone.
2. Va à l'adresse obtenue à l'étape 4.
3. Touche le bouton Partager, le carré avec une flèche vers le haut, en bas de l'écran.
4. Fais défiler, choisis **Sur l'écran d'accueil**, puis **Ajouter**.
5. L'icône violette « Neige Pyr. » apparaît. Lancée depuis cette icône, l'app s'ouvre en plein écran, sans la barre de Safari.

Les nouvelles versions de l'app arrivent toutes seules et s'appliquent à l'ouverture suivante.

---

## Utilisation au quotidien

- L'accueil affiche la recommandation du jour en gros, puis les cartes des stations. Touche une station pour ouvrir sa fiche, avec les graphiques sur 7 jours et les liens officiels.
- Sur la carte, fais glisser le curseur du bas pour voir les jours suivants, jusqu'à J+7. Le bouton **Calques** affiche la neige fraîche, l'isotherme ou le satellite. Touche n'importe quel point pour voir son altitude réelle et la neige calculée à cet endroit.
- Sans réseau, l'app montre les dernières données reçues, avec un bandeau jaune qui donne leur date.

## Corriger ou compléter une station

Ouvre `data/stations.json` sur GitHub, clique sur l'icône crayon, fais ta modification, puis clique sur **Commit changes**. Par exemple :

- pour une date d'ouverture, remplace `null` par le texte entre guillemets : `"ouverture_prevue": "5 décembre 2026"` ;
- pour une altitude fausse, corrige `alt_bas` ou `alt_haut` ;
- pour un lien officiel manquant, remplace `"site": null` par l'adresse entre guillemets.

Garde bien les virgules et les guillemets. Un fichier mal écrit fait échouer la mise à jour suivante (croix rouge dans **Actions**).

## Les clés d'API, pour la V2 avalanche

La clé Météo-France ne doit jamais être écrite dans un fichier. Elle se range dans **Settings**, puis **Secrets and variables**, **Actions** et **New repository secret**, sous le nom `METEOFRANCE_API_KEY`. La tâche de mise à jour ira la lire à cet endroit. Je te guiderai pour cette étape en V2.
