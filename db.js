'use strict';

// Base SQLite intégrée à Node : un seul fichier dans data/, rien à installer.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'cacloche.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    category TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    photo TEXT,
    status TEXT NOT NULL DEFAULT 'nouveau',
    author TEXT NOT NULL DEFAULT 'etudiant',
    search TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS reports_created ON reports (created_at);
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
`);

// Minuscules sans accents : sert à la recherche (le LIKE de SQLite gère mal les accents).
function fold(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function insertReport({ text, category, location = '', photo = null, status = 'nouveau', author = 'etudiant', createdAt = Date.now() }) {
  const info = db.prepare(
    'INSERT INTO reports (text, category, location, photo, status, author, search, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(text, category, location, photo, status, author, fold(text + ' ' + location), createdAt);
  return Number(info.lastInsertRowid);
}

module.exports = { db, fold, insertReport, UPLOAD_DIR };
