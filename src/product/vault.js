// Secrets (Claude API key, Jira token, test-account passwords) encrypted with the operating system's keychain
// through Electron safeStorage. Values never leave the main process; the window only learns which names are set.
const { createSafeFile, plain } = require('./safe-file');

function createVault({ file, safeStorage }) {
  const store = createSafeFile({ file, what: 'the saved passwords and tokens', ok: (j) => plain(j) && Object.values(j).every((v) => typeof v === 'string'), mode: 0o600 });
  const read = () => store.read() ?? {}; const write = (all) => store.write(all);
  const ready = () => { try { return safeStorage.isEncryptionAvailable(); } catch { return false; } };
  let failing = false; let turn = 0; // turn: another number once the keychain gives something again after it did not
  return {
    ready, turn: () => turn,
    // whether the keychain takes and gives now, whatever is stored
    works() { try { return ready() && safeStorage.decryptString(safeStorage.encryptString('works')) === 'works'; } catch { return false; } }, heard: store.heard,
    has: (name) => typeof read()[name] === 'string',
    names: () => Object.keys(read()),
    set(name, value) {
      if (!/^[a-z0-9:_.-]{1,120}$/i.test(name)) throw new Error('Bad secret name');
      if (typeof value !== 'string' || !value) throw new Error('Empty value');
      if (!ready()) throw new Error('This computer has no keychain Test Lab can use, so the secret was not stored');
      const all = read(); all[name] = safeStorage.encryptString(value).toString('base64'); write(all);
    },
    get(name) {
      const v = read()[name];
      if (typeof v !== 'string') return null;
      try { const text = safeStorage.decryptString(Buffer.from(v, 'base64')); if (failing) { failing = false; turn += 1; } return text; } catch { failing = true; return null; }
    },
    // stored, but the keychain does not give it now (locked, or it refused Test Lab): not the same as never saved
    locked(name) { return this.has(name) && this.get(name) === null; },
    delete(name) { const all = read(); if (name in all) { delete all[name]; write(all); } },
  };
}

module.exports = { createVault };
