'use strict';

// Ajoute quelques signalements d'exemple pour essayer le feed : npm run seed
// Ne fait rien si la base contient déjà des signalements.
const { db, insertReport } = require('./db.js');

if (db.prepare('SELECT COUNT(*) AS n FROM reports').get().n > 0) {
  console.log('La base contient déjà des signalements : rien n’a été ajouté.');
  process.exit(0);
}

const MIN = 60 * 1000;
const H = 60 * MIN;
const now = Date.now();

const exemples = [
  { text: 'Le vidéoprojecteur de la salle 204 ne s’allume plus, on a fait le cours sans diapos.', category: 'materiel', location: 'Salle 204, bâtiment B', createdAt: now - 6 * MIN },
  { text: 'Toilettes du rez-de-chaussée inondées, l’eau arrive jusque dans le couloir.', category: 'sanitaires', location: 'Bâtiment A, rez-de-chaussée', createdAt: now - 48 * MIN },
  { text: 'Le Wi-Fi coupe toutes les cinq minutes dans la bibliothèque depuis ce matin.', category: 'informatique', location: 'Bibliothèque', status: 'en_cours', createdAt: now - 3 * H },
  { text: 'Trois chaises cassées au fond de l’amphi, quelqu’un va finir par tomber.', category: 'materiel', location: 'Amphi 1', createdAt: now - 5 * H },
  { text: 'Il fait vraiment froid en salle 112, le radiateur ne chauffe pas du tout.', category: 'salles', location: 'Salle 112', status: 'en_cours', createdAt: now - 26 * H },
  { text: 'Le sol est très glissant devant l’entrée quand il pleut, il manque un tapis.', category: 'securite', location: 'Entrée principale', author: 'prof', createdAt: now - 30 * H },
  { text: 'Les poubelles de la cafétéria débordent depuis deux jours.', category: 'proprete', location: 'Cafétéria', status: 'resolu', createdAt: now - 3 * 24 * H },
  { text: 'Le distributeur du hall avale les pièces sans rien donner.', category: 'autre', location: 'Hall', status: 'resolu', createdAt: now - 6 * 24 * H },
];

for (const exemple of exemples) insertReport(exemple);
console.log(exemples.length + ' signalements d’exemple ajoutés.');
