// Builds the owner's plain-text brief. Pure function, no DOM.
import { checklistFor, issuesIn, fixedIn, isFollowUp, fmtTime, fmtDay, teamLines } from './rules.js';

/**
 * Stock and sync part of the brief, from the server's /api/brief-data.
 * Returns { lines, actions } where actions is grouped by who needs to act.
 */
export function stockBrief(report, locale) {
  const lines = [];
  const actions = {}; // who -> [text]
  const act = (who, text) => { (actions[who] ||= []).push(text); };
  const t = (iso) => fmtTime(new Date(iso), locale);
  const resp = report.responsibilities || {};
  if (report.simulatedVendors?.length) {
    lines.push(`Note: ${report.simulatedVendors.join(' and ')} sync is SIMULATED in this demo. Nothing is sent to ${report.simulatedVendors.join(' or ')}.`);
  }
  for (const m of report.machines || []) {
    const updates = m.visits.flatMap((v) => v.updates);
    const pendingOld = m.openUpdatesFromEarlier || [];
    const openReviews = (m.reviews || []).filter((r) => r.status === 'open');
    if (!m.visits.length && !pendingOld.length && !openReviews.length) {
      lines.push(`${m.name} (${m.afbMachineId}): not restocked today.`);
    }
    for (const v of m.visits) {
      lines.push(`${m.name} (${m.afbMachineId}), counted at ${t(v.countedAt)}${v.driver ? ` by ${v.driver}` : ''}.`);
      lines.push('Stocked:');
      for (const u of v.updates) lines.push(`- ${u.afbSlotId} ${u.productName}: added ${u.quantityAdded}, verified count ${u.finalCount}.`);
    }
    const all = [...updates, ...pendingOld];
    const synced = all.filter((u) => u.status === 'confirmed');
    const notSynced = all.filter((u) => u.status !== 'confirmed');
    if (all.length) {
      lines.push('Synced:');
      if (!synced.length) lines.push('- Nothing synced yet.');
      for (const u of synced) {
        const how = u.confirmedVia === 'manual' ? `entered by hand in the ${u.vendorName} app` : `to ${u.vendorName}${u.simulated ? ', SIMULATED' : ''}`;
        lines.push(`- ${u.afbSlotId} ${u.productName}: confirmed ${how} at ${t(u.confirmedAt)}.`);
      }
      if (notSynced.length) lines.push('Not synced yet:');
      for (const u of notSynced) {
        const who = u.action?.who;
        lines.push(`- ${u.afbSlotId} ${u.productName}: ${u.statusLabel}.${u.action ? ` ${who}: ${u.action.what}.` : ''}`);
        if (u.status === 'needs_manual_entry') act(who, `enter ${u.afbSlotId} ${u.productName}, count ${u.finalCount}, in the ${u.vendorName} app`);
        else if (u.status === 'needs_review' && u.reason === 'mapping') act(who, `map slot ${u.afbSlotId} (${u.productName}) to a vendor slot, then retry sync`);
        else if (u.status === 'needs_review') act(who, `check ${u.afbSlotId} ${u.productName} in the ${u.vendorName || 'vendor'} app before re-sending`);
        else if (u.status === 'pending' && u.verifyBeforeRetry) act(who, `watch ${u.afbSlotId} ${u.productName}: the vendor reply was unclear and is being verified`);
      }
    }
    if (openReviews.length) {
      lines.push('Manager review (not sent to any vendor):');
      for (const r of openReviews) {
        lines.push(`- ${r.typeLabel}${r.afbSlotId ? ` at ${r.afbSlotId}` : ''}: ${r.details || 'no details'}`);
        act(resp.review || 'Owner', `review the ${r.typeLabel.toLowerCase()}${r.afbSlotId ? ` at ${r.afbSlotId}` : ''} on ${m.name}`);
      }
    }
    const a = m.activity;
    if (a && Object.keys(a.byVendor).length) {
      const others = Object.entries(a.byVendor).filter(([id, x]) => id !== a.reportingSource && x.reported > 0)
        .map(([, x]) => `${x.name} also reported ${x.reported} for the same sales; not added again`);
      lines.push(`Sales today: ${a.units} unit${a.units === 1 ? '' : 's'}, counted from ${a.reportingSourceName} only.${others.length ? ` ${others.join('. ')}.` : ''}${a.sampleData ? ' (sample data)' : ''}`);
    }
  }
  const unm = report.unmapped?.vendorSlots?.length || 0;
  if (unm) act(resp.mapping || 'Admin', `review ${unm} vendor slot${unm === 1 ? '' : 's'} that are not mapped to AFB slots`);
  return { lines, actions };
}

export function buildBrief(config, getVisit, reminders, now, stockReport = null, extra = {}) {
  const locale = config.brand?.locale;
  const lines = [];
  let total = 0;
  let done = 0;
  let issueCount = 0;
  const routeBlocks = [];
  const issueLines = [];
  const fixedLines = [];
  const lowChange = [];
  const todaysOpen = [];

  for (const route of config.routes) {
    const rDone = route.stops.filter((s) => getVisit(route.id, s.id)?.status === 'complete').length;
    total += route.stops.length;
    done += rDone;
    const block = [`${route.name}${route.driver ? `, driver ${route.driver}` : ''}: ${rDone} of ${route.stops.length} visits complete.`];
    for (const stop of route.stops) {
      const v = getVisit(route.id, stop.id);
      if (v?.status === 'complete') {
        const issues = issuesIn(config, stop, v);
        const fixed = fixedIn(config, stop, v);
        const photos = (v.photos || []).length;
        const parts = [];
        if (issues.length) parts.push(`${issues.length} can't fix`);
        if (fixed.length) parts.push(`${fixed.length} fixed`);
        const summary = parts.length ? parts.join(', ') : `all ${checklistFor(config, stop).length} checklist items done`;
        block.push(`- ${stop.name}: finished at ${fmtTime(new Date(v.completedAt), locale)}, ${summary}, ${photos} photo${photos === 1 ? '' : 's'}.`);
        for (const i of issues) todaysOpen.push({ stop, item: i, visit: v, note: v.issueNotes || '' });
        if (fixed.length) fixedLines.push(`- ${stop.name}: ${fixed.map((i) => i.label).join('; ')}.${v.issueNotes ? ` Note: ${v.issueNotes.trim()}` : ''}`);
        if (isFollowUp(v.checks?.change)) lowChange.push(stop.name);
      } else if (v?.status === 'draft') {
        block.push(`- ${stop.name}: visit in progress.`);
      } else {
        block.push(`- ${stop.name}: not visited yet${stop.window ? `, window ${stop.window}` : ''}.`);
      }
    }
    routeBlocks.push(block.join('\n'));
  }

  // Open issues: from every saved day when the caller has them, otherwise today's.
  const open = extra.openIssues || todaysOpen;
  issueCount = open.length;
  const todayStr = now.toDateString();
  const byStop = new Map();
  for (const o of open) {
    const k = `${o.stop.name}|${o.visit.id}`;
    const e = byStop.get(k) || { stop: o.stop, visit: o.visit, note: o.note, items: [] };
    e.items.push(o.item.label);
    byStop.set(k, e);
  }
  for (const e of byStop.values()) {
    const when = new Date(e.visit.completedAt);
    const since = when.toDateString() === todayStr ? '' : ` Open since ${fmtDay(when, locale)}.`;
    issueLines.push(`- ${e.stop.name}: ${e.items.join('; ')}.${since}${e.note ? ` Note: ${e.note.trim()}` : ''}`);
  }
  const owner = reminders.filter((r) => r.audience.includes('owner'));
  lines.push(`${config.brand.name} brief for ${fmtDay(now, locale)}.`);
  lines.push(`Prepared at ${fmtTime(now, locale)} for ${config.owner.name}.`);
  if (config.demo) {
    lines.push(stockReport
      ? 'Demo with sample data. Checklists stay on the phone that recorded them. Stock counts and sync status are on the AFB demo server.'
      : 'Demo with sample data, stored on this device only.');
  }
  lines.push('');
  lines.push(`Summary: ${done} of ${total} visits complete. ${issueCount} open issue${issueCount === 1 ? '' : 's'}. ${fixedLines.length} stop${fixedLines.length === 1 ? '' : 's'} with problems fixed on the spot. ${owner.length} reminder${owner.length === 1 ? '' : 's'}.`);
  lines.push('');
  lines.push('Team today:');
  lines.push(teamLines(config, getVisit).join('\n'));
  lines.push('');
  const stock = stockReport ? stockBrief(stockReport, locale) : null;
  if (stock) {
    lines.push('Who needs to act:');
    const who = Object.entries(stock.actions);
    lines.push(who.length ? who.map(([w, items]) => `- ${w}: ${items.join('; ')}.`).join('\n') : '- No one. All stock counts are synced.');
    lines.push('');
  }
  lines.push("Open issues (can't fix, need follow-up):");
  lines.push(issueLines.length ? issueLines.join('\n') : '- None.');
  lines.push('');
  lines.push('Low change:');
  lines.push(lowChange.length ? `- ${lowChange.join('; ')}.` : '- None reported.');
  lines.push('');
  lines.push('Fixed on the spot today:');
  lines.push(fixedLines.length ? fixedLines.join('\n') : '- None.');
  lines.push('');
  lines.push('Reminders:');
  lines.push(owner.length ? owner.map((r) => `- ${r.text}`).join('\n') : '- None.');
  lines.push('');
  if (stock) {
    lines.push('Machines and stock sync:');
    lines.push(stock.lines.join('\n'));
    lines.push('');
  }
  lines.push('Routes:');
  lines.push(routeBlocks.join('\n\n'));
  return lines.join('\n');
}
