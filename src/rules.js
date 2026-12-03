// Reminder and validation rules. Pure functions (no DOM) so Node can unit-test them.
// Rule definitions live in each client's config.json under "reminderRules".

export const RULE_TYPES = [
  'requirePhoto',          // blocking: { when: "always" | "onIssue" }
  'requireNote',           // blocking: { when: "onIssue" }
  'stopOverdue',           // reminder: { graceMinutes }
  'routeIncompleteAfter',  // reminder: { time: "HH:MM" }
  'followUpAfterIssue',    // reminder: { days }
  'draftNotSubmitted'      // reminder: { minutes }
];

export function parseTime(hhmm, base) {
  const [h, m] = String(hhmm).split(':').map(Number);
  const d = new Date(base);
  d.setHours(h, m, 0, 0);
  return d;
}

export function fmtTime(d, locale) {
  return d.toLocaleTimeString(locale || undefined, { hour: 'numeric', minute: '2-digit' });
}

export function fmtDay(d, locale) {
  return d.toLocaleDateString(locale || undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}

export function fill(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}

export function checklistFor(config, stop) {
  const list = config.checklists[stop.checklist] || Object.values(config.checklists)[0];
  return list ? list.items : [];
}

/** Answers: 'ok' (Done), 'fixed' (found a problem and fixed it), 'followup' (can't fix, needs follow-up).
 *  'issue' is the older name for 'followup' and is read the same way. */
export const ANSWERS = [['ok', 'Done'], ['fixed', 'Fixed'], ['followup', "Can't fix"]];
export const isFollowUp = (a) => a === 'followup' || a === 'issue';
export function answerLabel(a) {
  if (isFollowUp(a)) return "Can't fix, needs follow-up";
  if (a === 'fixed') return 'Fixed';
  if (a === 'ok') return 'Done';
  return 'Not answered';
}

/** Items left open: marked "Can't fix". */
export function issuesIn(config, stop, visit) {
  if (!visit) return [];
  return checklistFor(config, stop).filter((i) => isFollowUp(visit.checks?.[i.id]));
}
/** Items where a problem was found and fixed on the spot. */
export function fixedIn(config, stop, visit) {
  if (!visit) return [];
  return checklistFor(config, stop).filter((i) => visit.checks?.[i.id] === 'fixed');
}

/**
 * Open follow-up issues across every saved day, oldest first. An issue stays open until resolved.
 * visits: array of visit records; resolved: { "<visitId>:<itemId>": { at, by } }.
 */
export function openIssues(config, visits, resolved = {}) {
  const out = [];
  for (const v of visits) {
    if (v.status !== 'complete') continue;
    const route = config.routes.find((r) => r.id === v.routeId);
    const stop = route?.stops.find((s) => s.id === v.stopId);
    if (!stop) continue;
    for (const item of issuesIn(config, stop, v)) {
      const key = `${v.id}:${item.id}`;
      if (resolved[key]) continue;
      out.push({ key, route, stop, item, visit: v, since: v.completedAt, note: v.issueNotes || '' });
    }
  }
  return out.sort((a, b) => String(a.since).localeCompare(String(b.since)));
}

/** Blocking checks before a visit can be marked complete. Returns [{ text, target }]. */
export function validateVisit(config, stop, visit) {
  const errors = [];
  const items = checklistFor(config, stop);
  const photos = visit.photos || [];
  items.forEach((item, idx) => {
    if (!visit.checks?.[item.id]) {
      errors.push({ text: `Answer checklist item ${idx + 1}: ${item.label}.`, target: `item-${item.id}-ok` });
    }
  });
  const issues = issuesIn(config, stop, visit);
  const fixed = fixedIn(config, stop, visit);
  const needsPhoto = [];
  // Each answered item that requires a photo needs its own photo.
  const photoItems = items.filter((item) => item.requiresPhoto && visit.checks?.[item.id]);
  if (photoItems.length === 1 && photos.length === 0) {
    needsPhoto.push(`Add a photo. It is required for “${photoItems[0].label}”.`);
  } else if (photoItems.length > 1 && photos.length < photoItems.length) {
    needsPhoto.push(`Add ${photoItems.length} photos, one for each: ${photoItems.map((i) => i.label).join('; ')}. ${photos.length} added so far.`);
  }
  for (const rule of config.reminderRules || []) {
    if (rule.type === 'requirePhoto' && photos.length === 0) {
      if (rule.when === 'always' || (rule.when === 'onIssue' && issues.length)) needsPhoto.push(rule.message);
    }
    if (rule.type === 'requireNote' && rule.when === 'onIssue' && (issues.length || fixed.length) && !String(visit.issueNotes || '').trim()) {
      errors.push({ text: rule.message, target: 'issue-notes' });
    }
  }
  if (needsPhoto.length) errors.push({ text: needsPhoto[0], target: 'take-photo' });
  return errors;
}

/**
 * Non-blocking reminders for drivers and the owner.
 * getVisit(routeId, stopId) returns today's visit or null.
 */
export function evaluateReminders(config, getVisit, now) {
  const out = [];
  const locale = config.brand?.locale;
  for (const rule of config.reminderRules || []) {
    const audience = rule.audience || ['owner'];
    const base = { ruleId: rule.id, audience, severity: rule.severity || 'warning' };
    for (const route of config.routes) {
      if (rule.type === 'stopOverdue') {
        for (const stop of route.stops) {
          if (!stop.due) continue;
          const v = getVisit(route.id, stop.id);
          if (v?.status === 'complete') continue;
          const due = parseTime(stop.due, now);
          const deadline = new Date(due.getTime() + (rule.graceMinutes || 0) * 60000);
          if (now > deadline) {
            out.push({ ...base, routeId: route.id, stopId: stop.id,
              text: fill(rule.message, { stop: stop.name, route: route.name, due: fmtTime(due, locale) }) });
          }
        }
      }
      if (rule.type === 'routeIncompleteAfter') {
        const t = parseTime(rule.time, now);
        const total = route.stops.length;
        const remaining = route.stops.filter((s) => getVisit(route.id, s.id)?.status !== 'complete').length;
        if (now > t && remaining > 0) {
          out.push({ ...base, routeId: route.id,
            text: fill(rule.message, { route: route.name, remaining, total, time: fmtTime(t, locale) }) });
        }
      }
      if (rule.type === 'followUpAfterIssue') {
        for (const stop of route.stops) {
          const v = getVisit(route.id, stop.id);
          if (v?.status !== 'complete') continue;
          const issues = issuesIn(config, stop, v);
          if (!issues.length) continue;
          const by = new Date(v.completedAt);
          by.setDate(by.getDate() + (rule.days || 1));
          out.push({ ...base, routeId: route.id, stopId: stop.id,
            text: fill(rule.message, { stop: stop.name, route: route.name, date: fmtDay(by, locale),
              issues: issues.map((i) => i.label).join('; ') }) });
        }
      }
      if (rule.type === 'draftNotSubmitted') {
        for (const stop of route.stops) {
          const v = getVisit(route.id, stop.id);
          if (v?.status !== 'draft' || !v.startedAt) continue;
          const mins = Math.floor((now - new Date(v.startedAt)) / 60000);
          if (mins >= (rule.minutes || 30)) {
            out.push({ ...base, routeId: route.id, stopId: stop.id,
              text: fill(rule.message, { stop: stop.name, route: route.name, minutes: mins }) });
          }
        }
      }
    }
  }
  return out;
}

/** Stops per person today, from each route's driver. Busiest (most open stops) first. */
export function teamWorkload(config, getVisit) {
  const people = new Map();
  for (const route of config.routes) {
    const name = route.driver || 'Unassigned';
    const p = people.get(name) || { name, total: 0, done: 0, open: 0, routes: [] };
    p.routes.push(route.name);
    for (const s of route.stops) {
      p.total++;
      if (getVisit(route.id, s.id)?.status === 'complete') p.done++; else p.open++;
    }
    people.set(name, p);
  }
  return [...people.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));
}

/** Team lines for the brief and the owner view: workload, who backs up, and who is carrying the most. */
export function teamLines(config, getVisit) {
  const load = teamWorkload(config, getVisit);
  const lines = load.map((p) => `- ${p.name}: ${p.done} of ${p.total} visits done, ${p.open} open (${p.routes.join(', ')}).`);
  const backups = config.team?.backupForAll || [];
  if (backups.length) lines.push(`- Backup for every location: ${backups.join(' and ')}.`);
  const [top, next] = load;
  if (top && top.open >= 3 && (!next || top.open > next.open)) {
    const helpers = backups.filter((b) => b !== top.name);
    lines.push(`- Most open stops right now: ${top.name}, with ${top.open}.${helpers.length ? ` ${helpers.join(' or ')} can help.` : ''}`);
  }
  return lines;
}
