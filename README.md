# Ça cloche

Signalement rapide des problèmes sur le campus : les étudiants écrivent quelques mots, joignent une photo, et les profs retrouvent tout dans un feed.

## Lancer

Il faut Node.js 22.13 ou plus récent. Aucune dépendance à installer.

```bash
npm start
```

- Étudiants : http://localhost:3000
- Profs : http://localhost:3000/profs (code d'accès dans `.env`, ligne `PROF_CODE`)

Pour remplir le feed avec des exemples sur une base vide :

```bash
npm run seed
```

## Ce que fait la plateforme

**Côté étudiants**
- Un texte, une photo facultative, le lieu et le type de problème. Pas de compte.
- Le type de problème est proposé automatiquement d'après le texte.
- La photo est réduite dans le navigateur avant l'envoi (1600 px maximum).
- Les insultes et mots grossiers bloquent l'envoi, avec le mot en cause affiché.

**Côté profs**
- Feed des signalements, du plus récent au plus ancien.
- Filtres par statut, type de problème, présence d'une photo, et recherche (insensible aux accents).
- Chaque signalement passe de « Nouveau » à « En cours » puis « Résolu », ou se supprime.
- Un bouton apparaît quand de nouveaux signalements arrivent pendant que le feed est ouvert.
- « Signaler un problème » permet aussi aux profs d'en déposer un.

## Organisation

| Fichier | Rôle |
| --- | --- |
| `server.js` | Serveur HTTP et API |
| `db.js` | Base SQLite (fichier `data/cacloche.db`) |
| `public/moderation.js` | Filtre anti-insultes, utilisé par le navigateur et par le serveur |
| `public/index.html`, `app.js` | Page de signalement |
| `public/profs.html`, `profs.js` | Feed des profs |
| `public/styles.css` | Styles des deux pages |
| `data/uploads/` | Photos reçues |

Pour ajouter ou retirer des mots interdits, modifier les listes `WORDS` et `PHRASES` en haut de `public/moderation.js`.

Pour repartir de zéro, arrêter le serveur et supprimer le dossier `data/`.

## Avant une mise en ligne

- Changer `PROF_CODE` dans `.env`.
- Servir le site en HTTPS. Derrière un proxy (nginx, hébergeur), ajouter `TRUST_PROXY=1` dans `.env`.
- Un seul code est partagé par tous les profs : pour des comptes individuels, il faudra brancher l'authentification de l'université.
