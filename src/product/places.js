// Where a run signs in: the addresses of a project's environments and of its previews. A run gets the test accounts'
// passwords and the secret properties, and tests at these addresses. The file they are in can be written by other programs,
// so an address counts as the person's only with their yes, kept like the switches: by saving it in Settings or the setup,
// or by "These are ours". Without it a run at that address gets neither.
// Compared by the computer (scheme, host and port): another page of the same one asks nothing new.
'use strict';
const crypto = require('node:crypto');
const parsed = (url) => { try { return new URL(String(url ?? '').trim()); } catch { return null; } };
const hostOf = (url) => { const u = parsed(url); return u ? u.host ? `${u.protocol}//${u.host}` : u.href : String(url ?? '').trim().toLowerCase(); };
const shown = (url) => parsed(url)?.href ?? String(url ?? '').trim(); // (letters that only look like others come out as xn--)
const hasSecrets = (p) => !!(p?.accounts?.length || (p?.properties ?? []).some((x) => x?.secret));
function placesOf(p) {
  const pm = p?.practices?.preMerge; const list = (p?.environments ?? []).filter((e) => e?.url).map((e) => ({ name: e.name, url: shown(e.url), host: hostOf(e.url) }));
  if (pm?.where === 'preview' && pm.previewUrl) list.push({ name: 'the previews of pull requests', url: shown(pm.previewUrl), host: hostOf(pm.previewUrl), preview: true });
  return list;
}
const hostsOf = (p) => [...new Set(placesOf(p).map((x) => x.host))];
const hashOf = (list) => crypto.createHash('sha256').update(JSON.stringify(list.map((x) => [x.name, x.url]))).digest('hex');
// null, or { list, hash, unread }: the addresses without the person's yes. yes: { value: [hosts] | null, refused }
function openPlaces(p, yes) {
  const list = placesOf(p).filter((x) => !yes.value?.includes(x.host)); return list.length ? { list, hash: hashOf(list), ...(yes.refused ? { unread: true } : {}) } : null;
}
// Those of them that a run of this stage would test at. envs: the stage's environments (all, when it names none)
const openFor = (p, stage, envs) => (p?.placesOpen?.list ?? []).filter((x) => (x.preview ? !stage || stage.purpose === 'pre-merge' : envs.some((e) => hostOf(e.url) === x.host)));
const list_ = (l) => [...new Set(l.map((x) => x.url))].join(' and ');
const withheld = (l, unread) => (unread ? `your yes to ${list_(l)} cannot be read: this computer's keychain is locked, or refused Test Lab` : `you have not said yet that ${list_(l)} ${new Set(l.map((x) => x.url)).size > 1 ? 'are' : 'is'} yours`);
module.exports = { hostOf, hasSecrets, placesOf, hostsOf, openPlaces, openFor, withheld };
