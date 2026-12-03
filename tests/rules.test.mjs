import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateVisit, evaluateReminders, parseTime } from '../src/rules.js';
import { buildBrief } from '../src/brief.js';

const config = JSON.parse(readFileSync(new URL('../clients/afb/config.json', import.meta.url)));
const route = config.routes[0];
const stop = route.stops[0];
const allOk = { checkin: 'ok', delivery: 'ok', storage: 'ok', temp: 'ok', proof: 'ok' };

test('unanswered checklist items block completion', () => {
  const errs = validateVisit(config, stop, { checks: {}, photos: [] });
  assert.ok(errs.filter((e) => e.text.startsWith('Answer checklist item')).length === 5);
});

test('item with requiresPhoto needs a photo', () => {
  const errs = validateVisit(config, stop, { checks: allOk, photos: [] });
  assert.equal(errs.length, 1);
  assert.equal(errs[0].target, 'take-photo');
});

test('issue requires a note and a photo', () => {
  const errs = validateVisit(config, stop, { checks: { ...allOk, temp: 'issue' }, photos: [], issueNotes: '' });
  assert.ok(errs.some((e) => e.target === 'issue-notes'));
  assert.ok(errs.some((e) => e.target === 'take-photo'));
});

test('complete visit with photo passes', () => {
  assert.deepEqual(validateVisit(config, stop, { checks: allOk, photos: [{ id: 'x' }] }), []);
});

test('overdue stop and route-unfinished reminders fire', () => {
  const at = parseTime('13:30', new Date());
  const r = evaluateReminders(config, () => null, at);
  assert.ok(r.some((x) => x.ruleId === 'stop-overdue' && x.stopId === 'sunrise-diner'));
  assert.ok(r.some((x) => x.ruleId === 'route-unfinished' && x.routeId === 'north'));
});

test('no overdue reminders early in the morning', () => {
  const r = evaluateReminders(config, () => null, parseTime('06:00', new Date()));
  assert.equal(r.length, 0);
});

test('follow-up reminder after an issue, and brief mentions it', () => {
  const now = parseTime('09:00', new Date());
  const visit = { status: 'complete', completedAt: now.toISOString(), checks: { ...allOk, storage: 'issue' }, issueNotes: 'Wet floor', photos: [{}] };
  const get = (rid, sid) => (rid === 'north' && sid === 'sunrise-diner' ? visit : null);
  const r = evaluateReminders(config, get, now);
  assert.ok(r.some((x) => x.ruleId === 'follow-up'));
  const brief = buildBrief(config, get, r, now);
  assert.match(brief, /Summary: 1 of 7 visits complete\. 1 issue reported/);
  assert.match(brief, /Driver note: Wet floor/);
});
