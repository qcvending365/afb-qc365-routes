import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateVisit, evaluateReminders, parseTime, teamWorkload, teamLines, openIssues, fixedIn } from '../src/rules.js';
import { buildBrief } from '../src/brief.js';

const config = JSON.parse(readFileSync(new URL('../clients/afb/config.json', import.meta.url)));
const route = config.routes[0];
const stop = route.stops[0];
const items = config.checklists[stop.checklist].items;
const allOk = Object.fromEntries(items.map((i) => [i.id, 'ok']));
const plain = items.find((i) => !i.requiresPhoto).id;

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
  const errs = validateVisit(config, stop, { checks: { ...allOk, [plain]: 'issue' }, photos: [], issueNotes: '' });
  assert.ok(errs.some((e) => e.target === 'issue-notes'));
  assert.ok(errs.some((e) => e.target === 'take-photo'));
});

test('complete visit with photo passes', () => {
  assert.deepEqual(validateVisit(config, stop, { checks: allOk, photos: [{ id: 'x' }] }), []);
});

test('overdue stop and route-unfinished reminders fire', () => {
  const at = parseTime('13:30', new Date());
  const r = evaluateReminders(config, () => null, at);
  assert.ok(r.some((x) => x.ruleId === 'stop-overdue' && x.stopId === 'charlotte-rest-stop'));
  assert.ok(r.some((x) => x.ruleId === 'route-unfinished' && x.routeId === 'rest-stops'));
});

test('no overdue reminders early in the morning', () => {
  const r = evaluateReminders(config, () => null, parseTime('06:00', new Date()));
  assert.equal(r.length, 0);
});

test('follow-up reminder after an issue, and brief mentions it', () => {
  const now = parseTime('09:00', new Date());
  const visit = { status: 'complete', completedAt: now.toISOString(), checks: { ...allOk, [plain]: 'issue' }, issueNotes: 'Wet floor', photos: [{}] };
  const get = (rid, sid) => (rid === 'rest-stops' && sid === 'charlotte-rest-stop' ? visit : null);
  const r = evaluateReminders(config, get, now);
  assert.ok(r.some((x) => x.ruleId === 'follow-up'));
  const brief = buildBrief(config, get, r, now);
  assert.match(brief, /Summary: 1 of 12 visits complete\. 1 open issue\./);
  assert.match(brief, /Note: Wet floor/);
});

test('team workload counts each person\'s stops, busiest first, and names backups', () => {
  const load = teamWorkload(config, () => null);
  const total = config.routes.reduce((n, r) => n + r.stops.length, 0);
  assert.equal(load.reduce((n, p) => n + p.total, 0), total);
  assert.ok(load.every((p, i) => i === 0 || load[i - 1].open >= p.open));
  const lines = teamLines(config, () => null).join('\n');
  assert.match(lines, /Backup for every location: Nakia and Mel\./);
  assert.match(lines, /Most open stops right now: Nakia, with 4\. Mel can help\./);
});

test('each photo-required item needs its own photo', () => {
  const m = config.routes.flatMap((r) => r.stops).find((s) => s.checklist === 'machine-snack');
  const items = config.checklists['machine-snack'].items;
  const checks = Object.fromEntries(items.map((i) => [i.id, 'ok']));
  const need = items.filter((i) => i.requiresPhoto).length;
  assert.equal(need, 3);
  const one = validateVisit(config, m, { checks, photos: [{ id: 'a' }] });
  assert.equal(one.length, 1);
  assert.match(one[0].text, /Add 3 photos, one for each: .*1 added so far\./);
  assert.deepEqual(validateVisit(config, m, { checks, photos: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }), []);
});

test('Fixed needs a note but no photo; Can\'t fix needs both', () => {
  const m = config.routes.flatMap((r) => r.stops).find((s) => s.checklist === 'machine-snack');
  const items = config.checklists['machine-snack'].items;
  const checks = Object.fromEntries(items.map((i) => [i.id, 'ok']));
  const three = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const fixedNoNote = validateVisit(config, m, { checks: { ...checks, change: 'fixed' }, photos: three });
  assert.ok(fixedNoNote.some((e) => e.target === 'issue-notes'));
  assert.deepEqual(validateVisit(config, m, { checks: { ...checks, change: 'fixed' }, photos: three, issueNotes: 'Refilled coins' }), []);
  assert.equal(fixedIn(config, m, { checks: { ...checks, change: 'fixed' } }).length, 1);
  const cant = validateVisit(config, m, { checks: { ...checks, reader: 'followup' }, photos: [], issueNotes: '' });
  assert.ok(cant.some((e) => e.target === 'issue-notes'));
  assert.ok(cant.some((e) => e.target === 'take-photo'));
});

test('drink machines check temperature, snack machines do not', () => {
  assert.ok(config.checklists['machine-drink'].items.some((i) => i.id === 'temp'));
  assert.ok(!config.checklists['machine-snack'].items.some((i) => i.id === 'temp'));
  for (const s of config.routes.flatMap((r) => r.stops)) {
    if (/Drink machine/.test(s.name)) assert.equal(s.checklist, 'machine-drink');
    if (/Snack machine/.test(s.name)) assert.equal(s.checklist, 'machine-snack');
  }
});

test('open issues carry over across days until resolved', () => {
  const r = config.routes.find((x) => x.id === 'ashley-park');
  const yesterday = { id: 'v1', status: 'complete', routeId: r.id, stopId: 'snack', completedAt: '2026-12-02T15:40:00Z', checks: { issues: 'followup', reader: 'fixed' } };
  const open = openIssues(config, [yesterday], {});
  assert.equal(open.length, 1);
  assert.equal(open[0].item.id, 'issues');
  assert.equal(openIssues(config, [yesterday], { 'v1:issues': { at: 'x', by: 'Mr. Brown' } }).length, 0);
  assert.equal(openIssues(config, [{ ...yesterday, status: 'draft' }], {}).length, 0);
});
