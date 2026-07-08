const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, '..', '..', 'data', 'db.json');

function loadRaw() {
  if (!fs.existsSync(DATA_FILE)) {
    return { organizations: [], users: [], groups: [], groupMembers: [], roles: [], events: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
  } catch (e) {
    return { organizations: [], users: [], groups: [], groupMembers: [], roles: [], events: [] };
  }
}

const db = loadRaw();

function persist() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function collection(name) {
  if (!db[name]) db[name] = [];
  return {
    all() {
      return db[name];
    },
    find(predicate) {
      return db[name].filter(predicate);
    },
    findOne(predicate) {
      return db[name].find(predicate) || null;
    },
    insert(record) {
      db[name].push(record);
      persist();
      return record;
    },
    updateOne(predicate, patch) {
      const idx = db[name].findIndex(predicate);
      if (idx === -1) return null;
      db[name][idx] = { ...db[name][idx], ...patch };
      persist();
      return db[name][idx];
    },
    deleteOne(predicate) {
      const idx = db[name].findIndex(predicate);
      if (idx === -1) return false;
      db[name].splice(idx, 1);
      persist();
      return true;
    },
  };
}

module.exports = { collection, persist };
