// Feed des profs : derniers signalements, filtres, tri, statut et suppression.
(function () {
  'use strict';

  var CATEGORIES = {
    materiel: 'Matériel', sanitaires: 'Sanitaires', salles: 'Salles',
    informatique: 'Wi-Fi et informatique', proprete: 'Propreté', securite: 'Sécurité', autre: 'Autre'
  };
  var ONGLETS = { nouveau: 'Nouveaux', en_cours: 'En cours', resolu: 'Résolus' };
  var VERIFIER_TOUTES_LES = 20000; // ms entre deux vérifications de nouveautés

  var $ = function (id) { return document.getElementById(id); };
  var connexion = $('connexion');
  var espace = $('espace');
  var liste = $('liste');
  var modele = $('modele-carte');

  var etat = {
    status: '', category: '', sort: 'recents', q: '', photo: false,
    items: [], total: 0, counts: { tous: 0, nouveau: 0, en_cours: 0, resolu: 0 },
    latestId: 0, requete: 0
  };
  var minuteur = null;

  // ---------- Appels au serveur ----------

  async function api(chemin, options) {
    var reponse;
    try {
      reponse = await fetch(chemin, options);
    } catch (e) {
      throw new Error('Connexion au serveur impossible. Vérifie ta connexion et réessaie.');
    }
    var data = await reponse.json().catch(function () { return {}; });
    if (reponse.status === 401 && chemin !== '/api/login') {
      montrerConnexion();
      throw new Error('Ta session a expiré. Reconnecte-toi.');
    }
    if (!reponse.ok) throw new Error(data.error || 'Le serveur a rencontré une erreur.');
    return data;
  }

  function envoyerJson(methode, corps) {
    return { method: methode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps || {}) };
  }

  // ---------- Messages ----------

  var toastFin = null;
  function toast(message, erreur) {
    var el = $('toast');
    el.textContent = message;
    el.classList.toggle('erreur', Boolean(erreur));
    el.hidden = false;
    clearTimeout(toastFin);
    toastFin = setTimeout(function () { el.hidden = true; }, erreur ? 5000 : 3000);
  }

  function quand(ts) {
    var s = Math.round((Date.now() - ts) / 1000);
    if (s < 45) return 'à l’instant';
    if (s < 3600) return 'il y a ' + Math.max(1, Math.round(s / 60)) + ' min';
    if (s < 86400) return 'il y a ' + Math.round(s / 3600) + ' h';
    if (s < 172800) return 'hier';
    if (s < 604800) return 'il y a ' + Math.round(s / 86400) + ' jours';
    return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // ---------- Affichage ----------

  function filtresActifs() {
    return Boolean(etat.status || etat.category || etat.q || etat.photo);
  }

  function majCompteurs() {
    document.querySelectorAll('[data-count]').forEach(function (el) {
      el.textContent = etat.counts[el.dataset.count] || 0;
    });
  }

  function majResume() {
    var n = etat.total;
    $('resume').textContent = n
      ? n + (n > 1 ? ' signalements' : ' signalement') + (filtresActifs() ? ' avec ces filtres' : '')
      : '';
    $('plus').hidden = etat.items.length >= etat.total;

    var vide = etat.items.length === 0;
    $('vide').hidden = !vide;
    if (vide) {
      var filtre = filtresActifs();
      $('vide-titre').textContent = filtre ? 'Rien ne correspond à ces filtres' : 'Aucun signalement pour l’instant';
      $('vide-texte').textContent = filtre
        ? 'Élargis la recherche ou efface les filtres pour tout revoir.'
        : 'Dès qu’un étudiant signale un problème, il apparaît ici.';
      $('effacer-filtres').hidden = !filtre;
    }
  }

  function majStatutCarte(carte, statut) {
    carte.querySelectorAll('.statut').forEach(function (bouton) {
      var actif = bouton.dataset.status === statut;
      bouton.setAttribute('aria-checked', actif ? 'true' : 'false');
      bouton.tabIndex = actif ? 0 : -1;
    });
  }

  function creerCarte(item) {
    var carte = modele.content.firstElementChild.cloneNode(true);
    carte.dataset.id = item.id;

    if (item.photoUrl) {
      var bouton = carte.querySelector('.carte-photo');
      var img = bouton.querySelector('img');
      img.src = item.photoUrl;
      img.alt = 'Photo jointe au signalement';
      bouton.hidden = false;
      bouton.setAttribute('aria-label', 'Agrandir la photo');
      bouton.addEventListener('click', function () {
        $('visionneuse-img').src = item.photoUrl;
        $('visionneuse').showModal();
      });
    }

    carte.querySelector('.categorie').textContent = CATEGORIES[item.category] || CATEGORIES.autre;
    if (item.location) {
      carte.querySelector('.lieu').hidden = false;
      carte.querySelector('.lieu-texte').textContent = item.location;
    }
    carte.querySelector('.auteur-prof').hidden = item.author !== 'prof';

    var date = new Date(item.createdAt);
    var temps = carte.querySelector('.quand');
    temps.textContent = quand(item.createdAt);
    temps.dateTime = date.toISOString();
    temps.title = date.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' });

    carte.querySelector('.carte-texte').textContent = item.text;
    majStatutCarte(carte, item.status);

    carte.querySelectorAll('.statut').forEach(function (b) {
      b.addEventListener('click', function () { changerStatut(item, b.dataset.status, carte); });
    });
    carte.querySelector('.statuts').addEventListener('keydown', function (event) {
      var sens = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
      if (!sens) return;
      event.preventDefault();
      var boutons = Array.prototype.slice.call(carte.querySelectorAll('.statut'));
      var suivant = boutons[(boutons.indexOf(document.activeElement) + sens + boutons.length) % boutons.length];
      suivant.focus();
      suivant.click();
    });
    carte.querySelector('.supprimer').addEventListener('click', function () { demanderSuppression(item, carte); });

    return carte;
  }

  function retirer(item, carte) {
    etat.items = etat.items.filter(function (i) { return i.id !== item.id; });
    etat.total = Math.max(0, etat.total - 1);
    carte.remove();
  }

  // ---------- Chargement ----------

  function parametres(offset) {
    var p = new URLSearchParams();
    if (etat.status) p.set('status', etat.status);
    if (etat.category) p.set('category', etat.category);
    if (etat.q) p.set('q', etat.q);
    if (etat.photo) p.set('photo', '1');
    if (etat.sort !== 'recents') p.set('sort', etat.sort);
    if (offset) p.set('offset', offset);
    return p.toString();
  }

  async function charger(suite) {
    var numero = ++etat.requete;
    var offset = suite ? etat.items.length : 0;
    try {
      var data = await api('/api/reports?' + parametres(offset));
      if (numero !== etat.requete) return; // une requête plus récente est partie entre-temps
      etat.total = data.total;
      etat.counts = data.counts;
      etat.latestId = data.latestId;
      $('nouveaux').hidden = true;

      if (!suite) {
        etat.items = [];
        liste.textContent = '';
      }
      var connus = new Set(etat.items.map(function (i) { return i.id; }));
      data.items.forEach(function (item) {
        if (connus.has(item.id)) return;
        etat.items.push(item);
        liste.appendChild(creerCarte(item));
      });
      majCompteurs();
      majResume();
    } catch (e) {
      if (!connexion.hidden) return;
      toast(e.message, true);
    }
  }

  async function verifierNouveautes() {
    if (document.hidden || espace.hidden) return;
    try {
      var data = await api('/api/reports/summary');
      etat.counts = data.counts;
      majCompteurs();
      if (data.latestId > etat.latestId) $('nouveaux').hidden = false;
    } catch (e) { /* on réessaiera au prochain passage */ }
  }

  // ---------- Actions sur un signalement ----------

  async function changerStatut(item, statut, carte) {
    if (item.status === statut) return;
    var ancien = item.status;
    majStatutCarte(carte, statut); // réponse immédiate, on annule si le serveur refuse
    try {
      await api('/api/reports/' + item.id, envoyerJson('PATCH', { status: statut }));
      item.status = statut;
      etat.counts[ancien] = Math.max(0, (etat.counts[ancien] || 0) - 1);
      etat.counts[statut] = (etat.counts[statut] || 0) + 1;
      if (etat.status && etat.status !== statut) {
        retirer(item, carte);
        toast('Déplacé dans « ' + ONGLETS[statut] + ' »');
      }
      majCompteurs();
      majResume();
    } catch (e) {
      majStatutCarte(carte, ancien);
      toast(e.message, true);
    }
  }

  var aSupprimer = null;
  function demanderSuppression(item, carte) {
    aSupprimer = { item: item, carte: carte };
    $('confirme').showModal();
  }

  $('confirme-non').addEventListener('click', function () { $('confirme').close(); });
  $('confirme').addEventListener('close', function () { aSupprimer = null; });
  $('confirme-oui').addEventListener('click', async function () {
    if (!aSupprimer) return;
    var cible = aSupprimer;
    $('confirme').close();
    try {
      await api('/api/reports/' + cible.item.id, { method: 'DELETE' });
      etat.counts[cible.item.status] = Math.max(0, (etat.counts[cible.item.status] || 0) - 1);
      etat.counts.tous = Math.max(0, etat.counts.tous - 1);
      retirer(cible.item, cible.carte);
      majCompteurs();
      majResume();
      toast('Signalement supprimé');
    } catch (e) {
      toast(e.message, true);
    }
  });

  // Un clic à côté de la photo agrandie la referme.
  $('visionneuse').addEventListener('click', function (event) {
    if (event.target === $('visionneuse')) $('visionneuse').close();
  });

  // ---------- Filtres et tri ----------

  function majOnglets() {
    document.querySelectorAll('.onglet').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.status === etat.status ? 'true' : 'false');
    });
  }

  $('onglets').addEventListener('click', function (event) {
    var bouton = event.target.closest('.onglet');
    if (!bouton) return;
    etat.status = bouton.dataset.status;
    majOnglets();
    charger();
  });

  $('categorie').addEventListener('change', function () { etat.category = this.value; charger(); });
  $('tri').addEventListener('change', function () { etat.sort = this.value; charger(); });
  $('avec-photo').addEventListener('change', function () { etat.photo = this.checked; charger(); });

  var attente = null;
  $('recherche').addEventListener('input', function () {
    var valeur = this.value.trim();
    clearTimeout(attente);
    attente = setTimeout(function () { etat.q = valeur; charger(); }, 250);
  });

  $('effacer-filtres').addEventListener('click', function () {
    etat.status = ''; etat.category = ''; etat.q = ''; etat.photo = false;
    $('categorie').value = '';
    $('recherche').value = '';
    $('avec-photo').checked = false;
    majOnglets();
    charger();
  });

  $('plus').addEventListener('click', function () { charger(true); });
  $('nouveaux').addEventListener('click', function () {
    charger().then(function () { window.scrollTo({ top: 0 }); });
  });

  // ---------- Connexion ----------

  function montrerConnexion() {
    clearInterval(minuteur);
    espace.hidden = true;
    connexion.hidden = false;
    ['confirme', 'visionneuse'].forEach(function (id) { if ($(id).open) $(id).close(); });
    $('code').focus();
  }

  function montrerEspace() {
    connexion.hidden = true;
    espace.hidden = false;
    clearInterval(minuteur);
    minuteur = setInterval(verifierNouveautes, VERIFIER_TOUTES_LES);
    charger();
  }

  $('form-code').addEventListener('submit', async function (event) {
    event.preventDefault();
    var alerte = $('code-alerte');
    var bouton = $('entrer');
    alerte.hidden = true;
    bouton.disabled = true;
    try {
      await api('/api/login', envoyerJson('POST', { code: $('code').value }));
      $('code').value = '';
      montrerEspace();
    } catch (e) {
      alerte.textContent = e.message;
      alerte.hidden = false;
      $('code').select();
    } finally {
      bouton.disabled = false;
    }
  });

  $('deconnexion').addEventListener('click', async function () {
    try { await api('/api/logout', envoyerJson('POST')); } catch (e) { /* on affiche la connexion quoi qu'il arrive */ }
    montrerConnexion();
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) verifierNouveautes();
  });

  api('/api/session')
    .then(function (s) { if (s.prof) montrerEspace(); else montrerConnexion(); })
    .catch(function () { montrerConnexion(); });
})();
