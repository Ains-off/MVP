// Page de signalement : un texte, une photo, et c'est envoyé.
(function () {
  'use strict';

  var TEXT_MIN = 5;
  var TEXT_MAX = 500;
  var PHOTO_SIDE = 1600; // côté le plus long, en pixels, après compression

  var $ = function (id) { return document.getElementById(id); };
  var form = $('form');
  var texte = $('texte');
  var lieu = $('lieu');
  var compteur = $('compteur');
  var photoInput = $('photo');
  var photoZone = $('photo-zone');
  var photoApercu = $('photo-apercu');
  var photoImg = $('photo-img');
  var envoyer = $('envoyer');
  var merci = $('merci');
  var marque = $('marque');
  var catAuto = $('cat-auto');

  var photoData = null;      // photo compressée, prête à partir
  var categorieChoisie = false; // true dès que la personne touche aux puces
  var envoiEnCours = false;

  // ---------- Messages ----------

  function afficher(el, message) {
    el.textContent = message || '';
    el.hidden = !message;
  }

  function alerteGrosMots(el, mots) {
    if (!mots.length) return afficher(el, '');
    el.textContent = 'Retire les mots grossiers pour envoyer ton signalement : ';
    var fort = document.createElement('strong');
    fort.textContent = mots.map(function (m) { return '« ' + m + ' »'; }).join(', ');
    el.appendChild(fort);
    el.hidden = false;
  }

  function sonner() {
    marque.classList.remove('sonne');
    void marque.offsetWidth; // relance l'animation
    marque.classList.add('sonne');
  }

  // ---------- Catégorie devinée d'après le texte ----------

  var INDICES = [
    ['securite', ['danger', 'glissant', 'electri', 'fil denude', 'incendie', 'extincteur', 'alarme', 'issue de secours', 'vol ', 'agress', 'verre brise', 'fumee', 'gaz ']],
    ['sanitaires', ['toilette', 'wc', 'lavabo', 'robinet', 'chasse d', 'savon', 'urinoir', 'fuite', 'inond', 'douche', 'seche main']],
    ['informatique', ['wifi', 'wi fi', 'internet', 'reseau', 'ordi', 'pc ', 'imprimante', 'ecran', 'clavier', 'souris', 'logiciel', 'eduroam', 'connexion']],
    ['materiel', ['videoproj', 'projecteur', 'projo', 'chaise', 'table', 'bureau', 'casse', 'porte', 'fenetre', 'store', 'poignee', 'serrure', 'distributeur', 'micro onde', 'ascenseur', 'casier', 'lampe', 'ampoule', 'neon', 'prise']],
    ['proprete', ['sale', 'poubelle', 'dechet', 'odeur', 'menage', 'tache', 'moisi', 'cafard', 'insecte', 'rat ']],
    ['salles', ['salle', 'amphi', 'chauffage', 'froid', 'chaud', 'clim', 'lumiere', 'eclairage', 'bruit']]
  ];

  function deviner(valeur) {
    var plat = ' ' + valeur.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ') + ' ';
    var meilleur = null;
    var score = 0;
    INDICES.forEach(function (ligne) {
      var n = ligne[1].filter(function (mot) { return plat.indexOf(' ' + mot) !== -1; }).length;
      if (n > score) { score = n; meilleur = ligne[0]; }
    });
    return meilleur;
  }

  function proposerCategorie() {
    if (categorieChoisie) return;
    var cat = deviner(texte.value);
    form.querySelectorAll('input[name="category"]').forEach(function (radio) {
      radio.checked = radio.value === cat;
    });
    catAuto.hidden = !cat;
  }

  $('puces').addEventListener('change', function () {
    categorieChoisie = true;
    catAuto.hidden = true;
  });

  // ---------- Texte et lieu ----------

  function majTexte() {
    var n = texte.value.length;
    compteur.textContent = n + ' / ' + TEXT_MAX;
    compteur.classList.toggle('plein', n >= TEXT_MAX);
    var mots = Moderation.check(texte.value);
    alerteGrosMots($('texte-alerte'), mots);
    texte.classList.toggle('invalide', mots.length > 0);
    proposerCategorie();
  }

  function majLieu() {
    var mots = Moderation.check(lieu.value);
    alerteGrosMots($('lieu-alerte'), mots);
    lieu.classList.toggle('invalide', mots.length > 0);
  }

  texte.addEventListener('input', majTexte);
  lieu.addEventListener('input', majLieu);

  // ---------- Photo ----------

  function chargerImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('illisible')); };
      img.src = url;
    });
  }

  // Réduit la photo dans le navigateur : l'envoi reste rapide même en 4G.
  async function compresser(file) {
    var source = null;
    if (window.createImageBitmap) {
      try { source = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { source = null; }
    }
    if (!source) source = await chargerImage(file);
    var w = source.width;
    var h = source.height;
    if (!w || !h) throw new Error('illisible');
    var ratio = Math.min(1, PHOTO_SIDE / Math.max(w, h));
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * ratio));
    canvas.height = Math.max(1, Math.round(h * ratio));
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    if (source.close) source.close();
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  function retirerPhoto() {
    photoData = null;
    photoInput.value = '';
    photoImg.removeAttribute('src');
    photoApercu.hidden = true;
    photoZone.hidden = false;
  }

  photoInput.addEventListener('change', async function () {
    var file = photoInput.files && photoInput.files[0];
    afficher($('photo-alerte'), '');
    if (!file) return;
    if (file.type && file.type.indexOf('image/') !== 0) {
      retirerPhoto();
      return afficher($('photo-alerte'), 'Ce fichier n’est pas une photo. Choisis une image.');
    }
    try {
      photoData = await compresser(file);
      photoImg.src = photoData;
      photoApercu.hidden = false;
      photoZone.hidden = true;
    } catch (e) {
      retirerPhoto();
      afficher($('photo-alerte'), 'Impossible de lire cette photo. Essaie avec une autre.');
    }
  });

  $('photo-retirer').addEventListener('click', function () {
    retirerPhoto();
    photoInput.focus();
  });

  // ---------- Envoi ----------

  function occupe(etat) {
    envoiEnCours = etat;
    envoyer.disabled = etat;
    envoyer.textContent = etat ? 'Envoi en cours…' : 'Envoyer le signalement';
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (envoiEnCours) return;
    afficher($('form-alerte'), '');

    var valeur = texte.value.trim();
    if (valeur.length < TEXT_MIN) {
      afficher($('texte-alerte'), 'Décris le problème en quelques mots.');
      texte.classList.add('invalide');
      return texte.focus();
    }
    if (Moderation.check(texte.value).length) { majTexte(); return texte.focus(); }
    if (Moderation.check(lieu.value).length) { majLieu(); return lieu.focus(); }

    var choix = form.querySelector('input[name="category"]:checked');
    occupe(true);
    try {
      var reponse = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: valeur,
          location: lieu.value.trim(),
          category: choix ? choix.value : 'autre',
          photo: photoData
        })
      });
      var data = await reponse.json().catch(function () { return {}; });
      if (!reponse.ok) {
        if (data.words && data.field) {
          alerteGrosMots($(data.field === 'location' ? 'lieu-alerte' : 'texte-alerte'), data.words);
        } else {
          afficher($('form-alerte'), data.error || 'L’envoi a échoué. Réessaie dans un instant.');
        }
        return;
      }
      form.hidden = true;
      merci.hidden = false;
      merci.focus();
      sonner();
      window.scrollTo({ top: 0 });
    } catch (e) {
      afficher($('form-alerte'), 'Envoi impossible : vérifie ta connexion, ton texte est conservé.');
    } finally {
      occupe(false);
    }
  });

  $('recommencer').addEventListener('click', function () {
    form.reset();
    retirerPhoto();
    categorieChoisie = false;
    ['texte-alerte', 'lieu-alerte', 'photo-alerte', 'form-alerte'].forEach(function (id) { afficher($(id), ''); });
    texte.classList.remove('invalide');
    lieu.classList.remove('invalide');
    majTexte();
    merci.hidden = true;
    form.hidden = false;
    texte.focus();
  });

  // Un prof déjà connecté retrouve son feed en un clic.
  fetch('/api/session')
    .then(function (r) { return r.json(); })
    .then(function (s) { if (s.prof) $('lien-profs').textContent = 'Retour au feed'; })
    .catch(function () {});

  majTexte();
})();
