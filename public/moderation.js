/*
 * Filtre anti-insultes et mots grossiers.
 * Le même fichier tourne dans le navigateur (alerte en direct pendant la saisie)
 * et sur le serveur (c'est lui qui a le dernier mot).
 *
 * Moderation.check(texte) renvoie la liste des mots refusés, vide si tout va bien.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Moderation = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Mots écrits sans accents et en minuscules : le texte est normalisé avant comparaison.
  var WORDS = [
    // grossièretés
    'merde', 'merdes', 'merdeux', 'merdeuse', 'merdique', 'merdiques', 'merdier', 'merdasse',
    'emmerde', 'emmerdes', 'emmerder', 'emmerdent', 'emmerdant', 'emmerdante', 'emmerdeur', 'emmerdeuse', 'emmerdement',
    'putain', 'putains', 'ptn', 'pute', 'putes', 'putasse', 'putasses',
    'bordel', 'bordels',
    'chier', 'chie', 'chies', 'chiant', 'chiants', 'chiante', 'chiantes', 'chiasse', 'chieur', 'chieuse', 'chiotte', 'chiottes',
    'cul', 'culs', 'trouduc', 'bite', 'bites', 'teub', 'zob', 'couille', 'couilles', 'foutre',
    'nique', 'niques', 'niquer', 'niquez', 'niquent', 'nik', 'niker', 'ntm', 'vtff', 'ftg', 'tg',
    'branler', 'branle', 'branlette', 'branleur', 'branleurs', 'branleuse',
    // insultes
    'con', 'cons', 'conne', 'connes', 'connard', 'connards', 'conard', 'conards', 'connasse', 'connasses', 'conasse',
    'connerie', 'conneries',
    'salope', 'salopes', 'salop', 'salaud', 'salauds', 'salopard', 'salopards', 'saloperie', 'saloperies',
    'encule', 'encules', 'enculee', 'enculees', 'enculer', 'enculeur', 'enfoire', 'enfoires', 'enfoiree',
    'batard', 'batards', 'batarde', 'batardes', 'fdp',
    'petasse', 'petasses', 'pouffiasse', 'poufiasse', 'grognasse', 'garce', 'garces',
    'couillon', 'couillons', 'couillonne',
    'abruti', 'abrutis', 'abrutie', 'abruties', 'cretin', 'cretins', 'cretine', 'cretines',
    'debile', 'debiles', 'imbecile', 'imbeciles', 'idiot', 'idiots', 'idiote', 'idiotes',
    'bouffon', 'bouffons', 'bouffonne', 'tocard', 'tocards', 'tocarde', 'boloss', 'bolos', 'bolosse',
    'mongol', 'mongols', 'mongolien', 'mongolienne', 'gogol', 'gogols', 'triso',
    // insultes discriminatoires
    'pd', 'pede', 'pedes', 'tarlouze', 'tarlouzes', 'tafiole', 'tafioles', 'fiotte', 'fiottes', 'gouine', 'gouines',
    'negre', 'negres', 'negresse', 'negro', 'negros', 'bougnoule', 'bougnoules', 'bougnoul', 'bicot',
    'youpin', 'youpins', 'chinetoque', 'chinetoques', 'bamboula',
    // anglais
    'fuck', 'fucks', 'fucked', 'fucker', 'fuckers', 'fucking', 'fuckin', 'fck', 'fuk', 'motherfucker', 'motherfuckers',
    'shit', 'shits', 'shitty', 'bullshit', 'bitch', 'bitches', 'asshole', 'assholes', 'bastard', 'bastards',
    'dick', 'dicks', 'dickhead', 'cunt', 'cunts', 'pussy', 'slut', 'sluts', 'whore', 'whores', 'wanker',
    'nigger', 'niggers', 'nigga', 'niggas', 'faggot', 'faggots', 'fag', 'retarded', 'wtf', 'stfu'
  ];

  // Expressions insultantes dont les mots, pris seuls, sont inoffensifs.
  var PHRASES = [
    'ta gueule', 'vos gueules', 'ta race', 'sale race', 'sale arabe', 'sale juif', 'sale juive',
    'sale chien', 'sale chienne', 'gros porc', 'grosse vache', 'grosse truie', 'va crever', 'va mourir'
  ];

  // Expressions correctes qui contiennent un mot de la liste : « pique-nique », « cul-de-sac ».
  var SAFE_PHRASES = [['pique', 'nique'], ['piques', 'niques'], ['cul', 'de', 'sac'], ['culs', 'de', 'sac']];

  var LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '€': 'e' };
  var TOKEN_RE = /[\p{L}\p{N}@$€*]+/gu;

  function normalize(token) {
    return token
      .toLowerCase()
      .replace(/œ/g, 'oe')
      .replace(/æ/g, 'ae')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[013457@$€]/g, function (c) { return LEET[c]; });
  }

  // « meeeerde » devient « merde » : on écrase les lettres répétées.
  function squeeze(s) {
    return s.replace(/(.)\1+/g, '$1');
  }

  var EXACT = new Set(WORDS);
  var SQUEEZED = new Set(WORDS.map(squeeze));

  // « m*rde », « p*** » : chaque étoile remplace une lettre.
  function matchesMasked(norm) {
    if (norm.length < 3 || !/^[a-z]/.test(norm)) return false;
    var re = new RegExp('^' + norm.replace(/[^a-z*]/g, '').replace(/\*/g, '[a-z]') + '$');
    for (var i = 0; i < WORDS.length; i++) {
      if (re.test(WORDS[i])) return true;
    }
    return false;
  }

  function isBad(norm) {
    if (!/[a-z]/.test(norm)) return false;
    var core = norm.replace(/^\*+|\*+$/g, '');
    if (EXACT.has(core)) return true;
    if (/(.)\1\1/.test(core) && SQUEEZED.has(squeeze(core))) return true;
    return norm.indexOf('*') !== -1 && matchesMasked(norm);
  }

  function tokenize(text) {
    var tokens = [];
    var m;
    TOKEN_RE.lastIndex = 0;
    while ((m = TOKEN_RE.exec(text))) {
      tokens.push({ raw: m[0], start: m.index, end: m.index + m[0].length, norm: normalize(m[0]) });
    }
    return tokens;
  }

  function safeIndexes(tokens) {
    var safe = new Set();
    for (var i = 0; i < tokens.length; i++) {
      for (var p = 0; p < SAFE_PHRASES.length; p++) {
        var phrase = SAFE_PHRASES[p];
        var ok = i + phrase.length <= tokens.length;
        for (var k = 0; ok && k < phrase.length; k++) ok = tokens[i + k].norm === phrase[k];
        if (ok) for (var s = 0; s < phrase.length; s++) safe.add(i + s);
      }
    }
    return safe;
  }

  function check(text) {
    text = String(text == null ? '' : text);
    var tokens = tokenize(text);
    var safe = safeIndexes(tokens);
    var found = [];
    var seen = new Set();

    function add(word) {
      var key = word.toLowerCase();
      if (!seen.has(key)) { seen.add(key); found.push(word); }
    }

    // 1. mot par mot
    for (var i = 0; i < tokens.length; i++) {
      if (!safe.has(i) && isBad(tokens[i].norm)) add(tokens[i].raw);
    }

    // 2. lettres espacées : « m e r d e », « c.o.n »
    var a = 0;
    while (a < tokens.length) {
      var b = a;
      while (
        b < tokens.length &&
        /^[a-z]$/.test(tokens[b].norm) &&
        (b === a || /^[\s.\-_]{1,3}$/.test(text.slice(tokens[b - 1].end, tokens[b].start)))
      ) b++;
      if (b - a >= 3) {
        for (var from = a; from <= b - 3; from++) {
          for (var to = from + 3; to <= b; to++) {
            var joined = '';
            for (var k = from; k < to; k++) joined += tokens[k].norm;
            if (isBad(joined)) add(text.slice(tokens[from].start, tokens[to - 1].end));
          }
        }
      }
      a = Math.max(b, a + 1);
    }

    // 3. expressions
    var line = ' ' + tokens.map(function (t) { return t.norm; }).join(' ') + ' ';
    for (var p = 0; p < PHRASES.length; p++) {
      if (line.indexOf(' ' + PHRASES[p] + ' ') !== -1) add(PHRASES[p]);
    }

    return found;
  }

  return { check: check };
});
