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

export function issuesIn(config, stop, visit) {
  if (!visit) return [];
  return checklistFor(config, stop).filter((i) => visit.checks?.[i.id] === 'issue');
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
  const needsPhoto = [];
  items.forEach((item) => {
    if (item.requiresPhoto && visit.checks?.[item.id] && photos.length === 0) {
      needsPhoto.push(`Add a photo. It is required for “${item.label}”.`);
    }
  });
  for (const rule of config.reminderRules || []) {
    if (rule.type === 'requirePhoto' && photos.length === 0) {
      if (rule.when === 'always' || (rule.when === 'onIssue' && issues.length)) needsPhoto.push(rule.message);
    }
    if (rule.type === 'requireNote' && rule.when === 'onIssue' && issues.length && !String(visit.issueNotes || '').trim()) {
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
