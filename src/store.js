'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const log = require('./log');

// Durable store: one JSON file, rewritten atomically (tmp + fsync + rename) with a .bak copy.
// Fine for the volume a single contractor's website produces. Swap for Postgres if that changes.
class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'leads.json');
    this.map = new Map();
    this.chain = Promise.resolve();
  }

  load() {
    fs.mkdirSync(this.dir, { recursive: true });
    for (const f of [this.file, this.file + '.bak']) {
      if (!fs.existsSync(f)) continue;
      try {
        const data = JSON.parse(fs.readFileSync(f, 'utf8'));
        for (const r of data.records || []) this.map.set(r.id, r);
        if (f !== this.file) log('warn', 'loaded leads from backup file');
        return;
      } catch (err) {
        log('error', 'leads file unreadable, setting it aside', { file: f, error: err.message });
        try { fs.renameSync(f, `${f}.corrupt-${Date.now()}`); } catch { /* ignore */ }
      }
    }
  }

  get(id) { return this.map.get(id); }
  all() { return [...this.map.values()]; }
  remove(id) { this.map.delete(id); }

  // Sets the record in memory synchronously (so dedupe checks are race-free), then persists.
  save(rec) {
    rec.updatedAt = new Date().toISOString();
    this.map.set(rec.id, rec);
    return this.flush();
  }

  flush() {
    const p = this.chain.then(() => this._write());
    this.chain = p.catch(() => {});
    return p;
  }

  async _write() {
    const body = JSON.stringify({ version: 1, records: [...this.map.values()] });
    const tmp = `${this.file}.tmp`;
    const fh = await fsp.open(tmp, 'w');
    try {
      await fh.writeFile(body);
      await fh.sync();
    } finally {
      await fh.close();
    }
    try {
      await fsp.copyFile(this.file, `${this.file}.bak`);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    await fsp.rename(tmp, this.file);
  }
}

module.exports = { Store };
