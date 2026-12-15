'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, fold, insertReport, UPLOAD_DIR } = require('./db.js');
const Moderation = require('./public/moderation.js');

const ROOT = __dirname;
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* pas de .env : valeurs par défaut */ }

const PORT = Number(process.env.PORT) || 3000;
const PROF_CODE = (process.env.PROF_CODE || '').trim();
const PUBLIC_DIR = path.join(ROOT, 'public');

const CATEGORIES = ['materiel', 'sanitaires', 'salles', 'informatique', 'proprete', 'securite', 'autre'];
const STATUSES = ['nouveau', 'en_cours', 'resolu'];
const TEXT_MIN = 5;
const TEXT_MAX = 500;
const LOCATION_MAX = 60;
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const BODY_MAX_BYTES = 8 * 1024 * 1024;
const SESSION_HOURS = 12;
const PAGE_SIZE = 20;

function toPublic(row) {
  return {
    id: row.id,
    text: row.text,
    category: row.category,
    location: row.location,
    photoUrl: row.photo ? '/uploads/' + row.photo : null,
    status: row.status,
    author: row.author,
    createdAt: row.created_at,
  };
}

// ---------- Petits outils HTTP ----------

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function sendJson(res, status, data, headers = {}) {
  send(res, status, JSON.stringify(data), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
}

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
      reject(new HttpError(415, 'Format de requête non pris en charge.'));
      return;
    }
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > BODY_MAX_BYTES) {
        done = true;
        reject(new HttpError(413, 'La photo est trop lourde. Essaie avec une autre photo.'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      try {
        // « fatal » : un corps qui n'est pas de l'UTF-8 valide est refusé plutôt que stocké abîmé.
        const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
        const data = JSON.parse(raw || '{}');
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
        resolve(data);
      } catch {
        reject(new HttpError(400, 'Requête illisible.'));
      }
    });
    req.on('error', () => {
      if (!done) { done = true; reject(new HttpError(400, 'Requête interrompue.')); }
    });
  });
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// Refuse les requêtes d'écriture venant d'un autre site (protection CSRF de base).
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

// Derrière un proxy (hébergeur, nginx), mettre TRUST_PROXY=1 dans .env pour lire la vraie adresse.
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
function clientIp(req) {
  if (TRUST_PROXY) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress || 'inconnu';
}

// ---------- Limitation de débit (en mémoire) ----------

const hits = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    hits.set(key, list);
    return false;
  }
  list.push(now);
  hits.set(key, list);
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, list] of hits) {
    if (!list.some((t) => now - t < 15 * 60 * 1000)) hits.delete(key);
  }
}, 5 * 60 * 1000).unref();

// ---------- Session profs ----------

function sessionToken(req) {
  const token = parseCookies(req).cc_session;
  return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
}

function isProf(req) {
  const token = sessionToken(req);
  if (!token) return false;
  const row = db.prepare('SELECT expires_at FROM sessions WHERE token = ?').get(token);
  return Boolean(row && row.expires_at > Date.now());
}

function codeMatches(input) {
  if (!PROF_CODE || typeof input !== 'string') return false;
  const a = crypto.createHash('sha256').update(input.trim()).digest();
  const b = crypto.createHash('sha256').update(PROF_CODE).digest();
  return crypto.timingSafeEqual(a, b);
}

function sessionCookie(req, token, maxAgeSeconds) {
  // En HTTPS derrière un proxy, le cookie ne voyage que sur connexion chiffrée.
  const secure = TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `cc_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}${secure}`;
}

// ---------- Photos ----------

// Forme exacte des noms de photos enregistrées par savePhoto.
const UPLOAD_NAME = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:jpg|png|webp)$/;

function detectImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

function savePhoto(dataUrl) {
  if (typeof dataUrl !== 'string') throw new HttpError(400, 'Photo illisible.');
  const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+=*)$/.exec(dataUrl);
  if (!match) throw new HttpError(400, 'Format de photo non pris en charge. Utilise une photo JPEG, PNG ou WebP.');
  const buf = Buffer.from(match[1], 'base64');
  if (buf.length > PHOTO_MAX_BYTES) throw new HttpError(413, 'La photo est trop lourde. Essaie avec une autre photo.');
  const ext = detectImage(buf);
  if (!ext) throw new HttpError(400, 'Ce fichier n’est pas une photo valide.');
  const name = crypto.randomUUID() + '.' + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return name;
}

function removePhoto(name) {
  if (!name) return;
  try { fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(name))); } catch { /* déjà supprimée */ }
}

// ---------- Fichiers statiques ----------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function serveFile(res, baseDir, relPath, cacheControl) {
  const file = path.normalize(path.join(baseDir, relPath));
  if (!file.startsWith(baseDir + path.sep)) return send(res, 404, 'Introuvable');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Introuvable');
    send(res, 200, data, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': cacheControl,
    });
  });
}

// ---------- API ----------

function cleanLine(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

async function createReport(req, res) {
  const prof = isProf(req);
  const body = await readJson(req);
  const text = String(body.text ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const location = cleanLine(body.location, LOCATION_MAX + 1);
  const category = CATEGORIES.includes(body.category) ? body.category : 'autre';

  if (text.length < TEXT_MIN) throw new HttpError(422, 'Décris le problème en quelques mots.', { field: 'text' });
  if (text.length > TEXT_MAX) throw new HttpError(422, `Le texte dépasse ${TEXT_MAX} caractères. Raccourcis-le un peu.`, { field: 'text' });
  if (location.length > LOCATION_MAX) throw new HttpError(422, `Le lieu dépasse ${LOCATION_MAX} caractères.`, { field: 'location' });

  for (const [field, value] of [['text', text], ['location', location]]) {
    const found = Moderation.check(value);
    if (found.length) {
      throw new HttpError(422, 'Ton message contient des mots grossiers ou des insultes. Reformule-le pour l’envoyer.', { field, words: found });
    }
  }

  // Anti-inondation. Le plafond est large exprès : sur le Wi-Fi du campus,
  // des centaines d'étudiants peuvent partager la même adresse IP.
  if (!prof && !rateLimit('report:' + clientIp(req), 30, 10 * 60 * 1000)) {
    throw new HttpError(429, 'Trop de signalements envoyés d’un coup depuis ce réseau. Réessaie dans quelques minutes.');
  }

  const photo = body.photo ? savePhoto(body.photo) : null;
  let id;
  try {
    id = insertReport({ text, category, location, photo, author: prof ? 'prof' : 'etudiant' });
  } catch (err) {
    removePhoto(photo);
    throw err;
  }
  sendJson(res, 201, { id });
}

function listReports(res, query) {
  const where = [];
  const params = [];
  if (STATUSES.includes(query.get('status'))) { where.push('status = ?'); params.push(query.get('status')); }
  if (CATEGORIES.includes(query.get('category'))) { where.push('category = ?'); params.push(query.get('category')); }
  if (query.get('photo') === '1') where.push('photo IS NOT NULL');
  const q = fold(cleanLine(query.get('q'), 80));
  if (q) {
    where.push("search LIKE ? ESCAPE '\\'");
    params.push('%' + q.replace(/[\\%_]/g, '\\$&') + '%');
  }
  const clause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const order = query.get('sort') === 'anciens' ? 'ASC' : 'DESC';
  const offset = Math.max(0, parseInt(query.get('offset'), 10) || 0);

  const rows = db.prepare(
    `SELECT * FROM reports ${clause} ORDER BY created_at ${order}, id ${order} LIMIT ? OFFSET ?`
  ).all(...params, PAGE_SIZE, offset);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM reports ${clause}`).get(...params).n;

  sendJson(res, 200, { items: rows.map(toPublic), total, pageSize: PAGE_SIZE, ...summary() });
}

// Compteurs par statut et dernier identifiant : le feed s'en sert pour repérer les nouveautés.
function summary() {
  const counts = { tous: 0, nouveau: 0, en_cours: 0, resolu: 0 };
  for (const row of db.prepare('SELECT status, COUNT(*) AS n FROM reports GROUP BY status').all()) {
    counts[row.status] = row.n;
    counts.tous += row.n;
  }
  const latestId = db.prepare('SELECT MAX(id) AS id FROM reports').get().id || 0;
  return { counts, latestId };
}

async function updateReport(req, res, id) {
  const body = await readJson(req);
  if (!STATUSES.includes(body.status)) throw new HttpError(422, 'Statut inconnu.');
  const info = db.prepare('UPDATE reports SET status = ? WHERE id = ?').run(body.status, id);
  if (!info.changes) throw new HttpError(404, 'Ce signalement n’existe plus.');
  sendJson(res, 200, toPublic(db.prepare('SELECT * FROM reports WHERE id = ?').get(id)));
}

function deleteReport(res, id) {
  const row = db.prepare('SELECT photo FROM reports WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'Ce signalement n’existe plus.');
  db.prepare('DELETE FROM reports WHERE id = ?').run(id);
  removePhoto(row.photo);
  sendJson(res, 200, { deleted: id });
}

async function login(req, res) {
  if (!rateLimit('login:' + clientIp(req), 8, 10 * 60 * 1000)) {
    throw new HttpError(429, 'Trop d’essais. Réessaie dans quelques minutes.');
  }
  const body = await readJson(req);
  if (!PROF_CODE) throw new HttpError(503, 'L’espace profs n’est pas configuré : aucun code d’accès défini sur le serveur.');
  if (!codeMatches(body.code)) throw new HttpError(401, 'Code incorrect.');

  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, expires_at) VALUES (?, ?)').run(token, Date.now() + SESSION_HOURS * 3600 * 1000);
  sendJson(res, 200, { prof: true }, { 'Set-Cookie': sessionCookie(req, token, SESSION_HOURS * 3600) });
}

function logout(req, res) {
  const token = sessionToken(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  sendJson(res, 200, { prof: false }, { 'Set-Cookie': sessionCookie(req, '', 0) });
}

// ---------- Routeur ----------

async function route(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);
  const method = req.method;

  if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(req)) {
    throw new HttpError(403, 'Requête refusée.');
  }

  if (pathname.startsWith('/api/')) {
    if (pathname === '/api/session' && method === 'GET') return sendJson(res, 200, { prof: isProf(req) });
    if (pathname === '/api/login' && method === 'POST') return login(req, res);
    if (pathname === '/api/logout' && method === 'POST') return logout(req, res);
    if (pathname === '/api/reports' && method === 'POST') return createReport(req, res);

    const prof = isProf(req);
    if (pathname === '/api/reports' && method === 'GET') {
      if (!prof) throw new HttpError(401, 'Connecte-toi à l’espace profs.');
      return listReports(res, url.searchParams);
    }
    if (pathname === '/api/reports/summary' && method === 'GET') {
      if (!prof) throw new HttpError(401, 'Connecte-toi à l’espace profs.');
      return sendJson(res, 200, summary());
    }
    const match = /^\/api\/reports\/(\d{1,12})$/.exec(pathname);
    if (match && (method === 'PATCH' || method === 'DELETE')) {
      if (!prof) throw new HttpError(401, 'Connecte-toi à l’espace profs.');
      const id = Number(match[1]);
      return method === 'PATCH' ? updateReport(req, res, id) : deleteReport(res, id);
    }
    throw new HttpError(404, 'Introuvable.');
  }

  if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Méthode non autorisée.');

  // Les photos ne sont visibles que par les profs connectés.
  if (pathname.startsWith('/uploads/')) {
    if (!isProf(req)) return send(res, 401, 'Non autorisé');
    const photo = pathname.slice('/uploads/'.length);
    if (!UPLOAD_NAME.test(photo)) return send(res, 404, 'Introuvable');
    return serveFile(res, UPLOAD_DIR, photo, 'private, max-age=86400');
  }

  if (pathname === '/') return serveFile(res, PUBLIC_DIR, 'index.html', 'no-cache');
  if (pathname === '/profs' || pathname === '/profs/') return serveFile(res, PUBLIC_DIR, 'profs.html', 'no-cache');

  // On ne sert que les fichiers réellement présents dans public/ : le nom demandé est comparé
  // à la liste du dossier, jamais ouvert tel quel (pas de « ../ », pas de noms réservés Windows).
  const name = pathname.slice(1);
  const files = await fs.promises.readdir(PUBLIC_DIR);
  if (!files.includes(name)) return send(res, 404, 'Introuvable');
  return serveFile(res, PUBLIC_DIR, name, 'no-cache');
}

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => {
    if (res.headersSent) return res.end();
    if (err instanceof HttpError) {
      return sendJson(res, err.status, { error: err.message, ...(err.extra || {}) });
    }
    if (err instanceof URIError) return sendJson(res, 400, { error: 'Adresse invalide.' });
    console.error(err);
    sendJson(res, 500, { error: 'Le serveur a rencontré une erreur. Réessaie dans un instant.' });
  });
});

server.listen(PORT, () => {
  console.log(`Ça cloche est en ligne : http://localhost:${PORT}`);
  console.log(`Espace profs : http://localhost:${PORT}/profs`);
  if (!PROF_CODE) console.warn('Attention : PROF_CODE est vide dans .env, l’espace profs est inaccessible.');
});
