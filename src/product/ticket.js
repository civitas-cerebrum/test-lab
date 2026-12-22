// Which project on this computer has a ticket, and how the person reaches what tested it: the ticket page's
// Activity tab reads the owning project's runs, or the coordinator's own work on the ticket.
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;

// The projects that have this ticket, the one running it first.
function owners({ projects, pipeline }, key) {
  const out = [];
  for (const p of projects.all().projects ?? []) {
    const st = pipeline.status(p.id);
    const t = st.tickets.find((x) => x.key === key);
    if (!t) continue;
    out.push({ project: p, t, active: st.active?.key === key ? st.active : null, busy: !!st.active });
  }
  return out.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
}

// coordinator: whether the coordinator runs or has the ticket in flight (only told when no project has it)
function ticketReach({ key, projects, pipeline, coordinator = false }) {
  if (!KEY.test(String(key))) return null;
  const o = owners({ projects, pipeline }, key)[0];
  if (!o) return { pid: null, coordinator: !!coordinator };
  const resumable = !o.busy && !['running', 'needs-you', 'posting'].includes(o.t.state) && (o.t.runs ?? []).some((r) => r.sessionId && r.job);
  return { pid: o.project.id, project: o.project.name, summary: o.t.summary ?? null, running: !!o.active, resumable, state: o.t.state, busyWith: o.busy && !o.active ? 'another ticket' : null, hasDraft: o.t.state === 'awaiting-approval' };
}

module.exports = { ticketReach, owners };
