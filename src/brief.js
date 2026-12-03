// Builds the owner's plain-text brief. Pure function, no DOM.
import { checklistFor, issuesIn, fmtTime, fmtDay } from './rules.js';

export function buildBrief(config, getVisit, reminders, now) {
  const locale = config.brand?.locale;
  const lines = [];
  let total = 0;
  let done = 0;
  let issueCount = 0;
  const routeBlocks = [];
  const issueLines = [];

  for (const route of config.routes) {
    const rDone = route.stops.filter((s) => getVisit(route.id, s.id)?.status === 'complete').length;
    total += route.stops.length;
    done += rDone;
    const block = [`${route.name}${route.driver ? `, driver ${route.driver}` : ''}: ${rDone} of ${route.stops.length} visits complete.`];
    for (const stop of route.stops) {
      const v = getVisit(route.id, stop.id);
      if (v?.status === 'complete') {
        const issues = issuesIn(config, stop, v);
        const photos = (v.photos || []).length;
        const extra = issues.length
          ? `${issues.length} issue${issues.length > 1 ? 's' : ''}`
          : `all ${checklistFor(config, stop).length} checklist items OK`;
        block.push(`- ${stop.name}: done at ${fmtTime(new Date(v.completedAt), locale)}, ${extra}, ${photos} photo${photos === 1 ? '' : 's'}.`);
        if (issues.length) {
          issueCount += issues.length;
          issueLines.push(`- ${stop.name}: ${issues.map((i) => i.label).join('; ')}.${v.issueNotes ? ` Driver note: ${v.issueNotes.trim()}` : ''}`);
        }
      } else if (v?.status === 'draft') {
        block.push(`- ${stop.name}: visit in progress.`);
      } else {
        block.push(`- ${stop.name}: not visited yet${stop.window ? `, window ${stop.window}` : ''}.`);
      }
    }
    routeBlocks.push(block.join('\n'));
  }

  const owner = reminders.filter((r) => r.audience.includes('owner'));
  lines.push(`${config.brand.name} brief for ${fmtDay(now, locale)}.`);
  lines.push(`Prepared at ${fmtTime(now, locale)} for ${config.owner.name}.`);
  if (config.demo) lines.push('Demo with fictional data, stored on this device only.');
  lines.push('');
  lines.push(`Summary: ${done} of ${total} visits complete. ${issueCount} issue${issueCount === 1 ? '' : 's'} reported. ${owner.length} reminder${owner.length === 1 ? '' : 's'}.`);
  lines.push('');
  lines.push('Issues:');
  lines.push(issueLines.length ? issueLines.join('\n') : '- None reported.');
  lines.push('');
  lines.push('Reminders:');
  lines.push(owner.length ? owner.map((r) => `- ${r.text}`).join('\n') : '- None.');
  lines.push('');
  lines.push('Routes:');
  lines.push(routeBlocks.join('\n\n'));
  return lines.join('\n');
}
