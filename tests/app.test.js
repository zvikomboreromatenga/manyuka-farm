// Tests for the farm's stock and money calculations.
// Run with:  node --test tests/
// They load the real code from index.html (see harness.js), fill the app with
// small made-up farm records, and check the numbers the app shows.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./harness');

const TODAY = '2026-11-26';
const app = loadApp({ today: TODAY });

// Day N days before today, as YYYY-MM-DD
function ago(n) {
  const d = new Date(Date.UTC(2026, 10, 26) - n * 864e5);
  return d.toISOString().slice(0, 10);
}
let _id = 0;
const id = () => 'id' + (++_id);
const at = (date, hh = '08') => `${date}T${hh}:00:00.000Z`;

// Replace all farm data with `data` and clear the app's remembered results
function setData(data) {
  app.ctx.__data = JSON.parse(JSON.stringify(data));
  app.run(`for (const k of Object.keys(C)) C[k] = []; Object.assign(C, __data); _invalidateComputed();`);
}
const call = (expr) => JSON.parse(JSON.stringify(app.run(expr)));
const BA = 'Black Australorp';

test('the app code loads without errors', () => {
  assert.deepEqual(app.errors, []);
  assert.equal(app.run('EGG_TABLE_DAYS'), 10);
});

// ─────────────────────────── Fertile egg stock ───────────────────────────
function baEggs(days) {   // { age: fertileCount }
  return Object.entries(days).map(([age, n]) => ({ id: id(), date: ago(+age), created_at: at(ago(+age)), count: n, hatchery: n, table_eggs: 0 }));
}

test('fertile stock: in store = collected − sold − broken − moved to table − set', () => {
  setData({
    eggs: baEggs({ 0: 30, 3: 30, 6: 30, 12: 30 }),
    sales: [{ id: id(), date: ago(1), item: 'fertile_eggs', qty: 10, amount: 10 }],
    egg_breakages: [{ id: id(), date: ago(1), source: 'fertile', count: 2 }],
    egg_transfers: [{ id: id(), date: ago(1), count: 5 }],
    incubator: [{ id: id(), date: ago(1), egg_source: 'stock', egg_count: 20, breed: BA, status: 'incubating' }],
  });
  const s = call(`fertileStock('${BA}')`);
  assert.equal(s.collected, 120);
  assert.equal(s.available, 120 - 10 - 2 - 5 - 20);
});

test('fertile stock: sales and other uses take the oldest eggs first', () => {
  setData({
    eggs: baEggs({ 0: 30, 5: 30, 12: 30 }),
    sales: [{ id: id(), date: ago(0), item: 'fertile_eggs', qty: 40, amount: 40 }],
  });
  const s = call(`fertileStock('${BA}')`);
  // 30 twelve-day eggs gone, then 10 of the five-day eggs
  assert.deepEqual(s.cohorts.map(c => [c.age, c.count]), [[5, 20], [0, 30]]);
  assert.equal(s.aged, 0);
});

test('fertile stock: incubator batches come off exactly the days picked', () => {
  setData({
    eggs: baEggs({ 0: 30, 5: 30, 12: 30 }),
    incubator: [{ id: id(), date: ago(0), egg_source: 'stock', egg_count: 25, breed: BA, status: 'incubating',
      egg_picks: [{ d: ago(0), n: 20 }, { d: ago(5), n: 5 }] }],
  });
  const s = call(`fertileStock('${BA}')`);
  assert.deepEqual(s.cohorts.map(c => [c.age, c.count]), [[12, 30], [5, 25], [0, 10]]);
  assert.equal(s.available, 65);
});

test('fertile stock: picks saved as text are read too; picks beyond what is left fall back to oldest first', () => {
  setData({
    eggs: baEggs({ 0: 10, 8: 30 }),
    incubator: [{ id: id(), date: ago(0), egg_source: 'stock', egg_count: 15, breed: BA, status: 'incubating',
      egg_picks: JSON.stringify([{ d: ago(0), n: 15 }]) }],   // only 10 were collected that day
  });
  const s = call(`fertileStock('${BA}')`);
  // 10 from today (all of them), the 5 extra come from the oldest day
  assert.deepEqual(s.cohorts.map(c => [c.age, c.count]), [[8, 25]]);
  assert.equal(s.available, 25);
});

test('fertile stock: sales with picked days come off those days; sales without picks take the oldest', () => {
  setData({
    eggs: baEggs({ 0: 30, 5: 30, 12: 30 }),
    sales: [
      { id: id(), date: ago(0), item: 'fertile_eggs', qty: 24, amount: 24, egg_picks: [{ d: ago(0), n: 24 }] },
      { id: id(), date: ago(0), item: 'fertile_eggs', qty: 10, amount: 10 }],
  });
  const s = call(`fertileStock('${BA}')`);
  assert.deepEqual(s.cohorts.map(c => [c.age, c.count]), [[12, 20], [5, 30], [0, 6]]);
  assert.equal(s.sold, 34);
  assert.equal(s.available, 90 - 34);
});

test('fertile stock: 10-day cutoff — safe, too old, and turning too old tomorrow', () => {
  setData({ eggs: baEggs({ 0: 5, 7: 6, 10: 7, 11: 8, 20: 9 }) });
  const s = call(`fertileStock('${BA}')`);
  assert.equal(s.safe, 5 + 6 + 7);
  assert.equal(s.aged, 8 + 9);
  assert.equal(s.agingTomorrow, 7);
});

test('egg age labels: incubate up to 7 days, set soon 8–10, table eggs after 10', () => {
  const tag = (a) => app.run(`eggAgeTag(${a}).k`);
  assert.deepEqual([0, 7, 8, 10, 11, 30].map(tag), ['ok', 'ok', 'soon', 'soon', 'table', 'table']);
  assert.equal(app.run('eggAgeTag(10).txt'), 'Last day to set');
});

test('fertile stock: eggs promised to open orders are not free to sell', () => {
  setData({
    eggs: baEggs({ 1: 60 }),
    orders: [{ id: id(), date: ago(0), item: 'fertile_eggs', qty: 24, status: 'pending', breed: BA }],
  });
  const s = call(`fertileStock('${BA}')`);
  assert.equal(s.committed, 24);
  assert.equal(s.free, 36);
});

test('selling and setting: picks start with the oldest eggs still good to hatch, never too-old ones', () => {
  setData({ eggs: baEggs({ 0: 10, 4: 10, 9: 10, 10: 10, 14: 10 }) });
  assert.deepEqual(call(`oldestEligiblePicks('${BA}', 25)`), [{ d: ago(10), n: 10 }, { d: ago(9), n: 10 }, { d: ago(4), n: 5 }]);
  // asking for more than the eligible eggs stops short instead of using the 14-day eggs
  assert.equal(call(`oldestEligiblePicks('${BA}', 100)`).reduce((s, x) => s + x.n, 0), 40);
});

// ─────────────────────────── Table egg stock ───────────────────────────
test('table stock: layer eggs + BA table eggs + moved from fertile − sold − broken', () => {
  setData({
    layer_eggs: [{ id: id(), date: ago(2), created_at: at(ago(2)), count: 100 }],
    eggs: [{ id: id(), date: ago(2), created_at: at(ago(2)), count: 50, hatchery: 20, table_eggs: 30 }],
    egg_transfers: [{ id: id(), date: ago(1), created_at: at(ago(1)), count: 10 }],
    sales: [{ id: id(), date: ago(1), created_at: at(ago(1)), item: 'table_eggs', qty: 40, amount: 40 }],
    layer_sales: [{ id: id(), date: ago(1), created_at: at(ago(1)), qty: 5, amount: 5 }],
    egg_breakages: [{ id: id(), date: ago(1), created_at: at(ago(1)), source: 'table', count: 3 }],
  });
  assert.equal(app.run('tableStockTotal()'), 100 + 30 + 10 - 40 - 5 - 3);
});

test('table stock: after "set stock to my count", only later records change it', () => {
  setData({
    layer_eggs: [
      { id: id(), date: ago(5), created_at: at(ago(5)), count: 100 },
      { id: id(), date: ago(0), created_at: at(ago(0), '12'), count: 20 }],
    egg_breakages: [{ id: id(), date: ago(1), created_at: at(ago(1), '12'), source: 'table', count: 0,
      notes: '[STOCK CORRECTION] app showed 100, counted 90' }],
    sales: [{ id: id(), date: ago(0), created_at: at(ago(0), '13'), item: 'table_eggs', qty: 15, amount: 15 }],
  });
  assert.equal(app.run('tableStockTotal()'), 90 + 20 - 15);
});

// ─────────────────────────── Chicks ───────────────────────────
test('chick batch: on hand = hatched − sold − died − moved to a flock', () => {
  const b = { id: 'b1', date: ago(40), status: 'completed', hatched: 100, egg_count: 120, breed: BA };
  setData({
    incubator: [b],
    sales: [{ id: id(), date: ago(2), item: 'chicks', qty: 20, amount: 20, batch_id: 'b1' }],
    bird_mortality: [{ id: id(), date: ago(3), count: 4, batch_id: 'b1' }],
    flock_moves: [{ id: id(), date: ago(1), count: 30, batch_id: 'b1', target: 'flock' }],
  });
  const s = call(`chickStats(C.incubator[0])`);
  assert.equal(s.current, 100 - 20 - 4 - 30);
});

test('chick batch still in the incubator: projected at 80% of eggs set', () => {
  setData({ incubator: [{ id: 'b2', date: ago(5), status: 'incubating', egg_count: 100, breed: BA }] });
  const s = call(`chickStats(C.incubator[0])`);
  assert.equal(s.projected, true);
  assert.equal(s.start, 80);
});

// ─────────────────────────── Hatch rate by egg age ───────────────────────────
test('hatch by egg age: groups, fertile hatch leaves out clears, customer batches ignored', () => {
  const mk = (age, set, clear, hatched) => ({ id: id(), egg_source: 'stock', eggs_age_avg: age, egg_count: set,
    candle7_clear: clear, candle7_date: ago(10), hatched, status: 'completed' });
  const rows = call(`hatchByAgeStats(${JSON.stringify([
    mk(2, 100, 10, 81), mk(9.4, 100, 20, 60), mk(12, 50, 5, 20),
    { id: 'c', batch_type: 'customer', eggs_age_avg: 1, egg_count: 500, hatched: 10, status: 'collected' },
  ])})`);
  const byKey = Object.fromEntries(rows.map(r => [r.k, r]));
  assert.equal(byKey['0–3 days'].set, 100);              // customer batch not counted
  assert.equal(byKey['0–3 days'].frate, 81 / 90);
  assert.equal(byKey['8–10 days'].n, 1);                  // 9.4 rounds to 9
  assert.equal(byKey['8–10 days'].rate, 0.6);
  assert.equal(byKey['11+ days'].n, 1);
});

// ─────────────────────────── Feed cost ───────────────────────────
const feedBuy = (product, bags, kg, amount, date = '2026-11-01') =>
  ({ id: id(), date, created_at: at(date), category: 'feed', feed_product: product, feed_bags: bags, feed_bag_kg: kg, amount });

test('feed cost per egg: birds × grams × price per kg over 30 days ÷ eggs collected', () => {
  setData({
    layer_count: [{ id: id(), date: '2026-10-01', created_at: at('2026-10-01'), count: 100 }],
    layer_eggs: [...Array(30)].map((_, i) => ({ id: id(), date: ago(i), created_at: at('2026-11-01'), count: 80 })),
    feed_groups: [{ id: 'g1', target: 'layer', feed_product: 'layers_mash', grams: 120, date: '2026-09-01' }],
    expenses: [feedBuy('layers_mash', 10, 50, 250)],                 // $0.50 a kg
  });
  const x = call('feedCostPerEggNum(C.feed_groups[0])');
  assert.equal(x.cost, 100 * 0.12 * 30 * 0.5);                      // $180
  assert.equal(x.eggs, 2400);
  assert.equal(x.perEgg, 0.075);
});

test('feed cost of a chick batch: chicks alive each day × grams for their age week', () => {
  setData({
    incubator: [{ id: 'cb', date: ago(35), hatch_date: ago(14), hatched_date: ago(14), status: 'completed', egg_count: 120, hatched: 100, breed: BA }],
    sales: [{ id: id(), date: ago(7), item: 'chicks', qty: 50, amount: 50, batch_id: 'cb' }],
    feed_groups: [{ id: 'g2', target: 'chicks', feed_product: 'chick_starter', scale: '10,20,30', switch_week: 6, date: '2026-09-01' }],
    expenses: [feedBuy('chick_starter', 2, 50, 50)],                 // $0.50 a kg
  });
  const f = call('chickFeedCost(C.incubator[0])');
  // week 1: 100 chicks × 10 g × 7 days = 7 kg; week 2: 50 × 20 g × 7 = 7 kg; day 15: 50 × 30 g = 1.5 kg
  assert.equal(Math.round(f.kg * 1000) / 1000, 15.5);
  assert.equal(Math.round(f.cost * 1000) / 1000, 7.75);
  assert.equal(Math.round(f.perChick * 1000) / 1000, 0.155);       // 50 chicks on hand
});

test('egg selling price per crate over the last 30 days', () => {
  setData({
    sales: [
      { id: id(), date: ago(3), item: 'fertile_eggs', qty: 60, amount: 12 },
      { id: id(), date: ago(40), item: 'fertile_eggs', qty: 30, amount: 100 },   // too old, ignored
      { id: id(), date: ago(2), item: 'table_eggs', qty: 30, amount: 4 }],
    layer_sales: [{ id: id(), date: ago(1), qty: 30, amount: 5 }],
  });
  assert.equal(app.run(`eggPricePerCrate('fertile','${BA}')`), 6);
  assert.equal(app.run(`eggPricePerCrate('table')`), 4.5);
});

// ─────────────────────────── Weekly summary ───────────────────────────
test('weekly summary: admins get money figures, workers never do', () => {
  setData({
    eggs: baEggs({ 2: 40 }),
    sales: [{ id: id(), date: ago(1), item: 'fertile_eggs', qty: 30, amount: 9, amount_paid: 5 }],
    expenses: [{ id: id(), date: ago(3), category: 'feed', amount: 20 }],
  });
  const admin = app.run(`buildWeeklySummaryBody('${TODAY}', {role:'admin'})`);
  const worker = app.run(`buildWeeklySummaryBody('${TODAY}', {role:'worker'})`);
  assert.match(admin, /Money collected: \$5\.00/);
  assert.match(admin, /Customers still owe: \$4\.00/);
  assert.match(admin, /safe to incubate/);
  assert.doesNotMatch(worker, /\$/);
});

// ─────────────────────────── Money ───────────────────────────
test('monthly figures: invoiced, collected, owed, running costs and cash profit', () => {
  setData({
    sales: [
      { id: id(), date: '2026-11-03', item: 'fertile_eggs', qty: 30, amount: 30, amount_paid: 30 },
      { id: id(), date: '2026-11-10', item: 'chicks', qty: 10, amount: 15, amount_paid: 5 },
      { id: id(), date: '2026-10-28', item: 'table_eggs', qty: 30, amount: 6, amount_paid: 6 }],   // last month
    layer_sales: [{ id: id(), date: '2026-11-12', qty: 30, amount: 7 }],
    expenses: [
      { id: id(), date: '2026-11-05', category: 'feed', amount: 20 },
      { id: id(), date: '2026-11-06', category: 'capital_investment', amount: 500 }],
  });
  const s = call(`(()=>{ const x=_farmStats('2026-11-01','2026-11-30'); return {invoiced:x.invoiced, collected:x.collected, unpaid:x.unpaid, opex:x.opex, capex:x.capex, net:x.net, fertileSold:x.fertileSold, tableSold:x.tableSold}; })()`);
  assert.equal(s.invoiced, 30 + 15 + 7);
  assert.equal(s.collected, 30 + 5 + 7);
  assert.equal(s.unpaid, 10);
  assert.equal(s.opex, 20);            // capital spending is not a running cost
  assert.equal(s.capex, 500);
  assert.equal(s.net, 42 - 20);
  assert.equal(s.fertileSold, 30);
  assert.equal(s.tableSold, 30);
});

// ─────────────────────────── Cracked eggs for sale ───────────────────────────
test('cracked eggs: set aside − sold − thrown out; oldest used first', () => {
  const brk = id();
  setData({
    eggs: baEggs({ 6: 30 }),
    egg_breakages: [{ id: brk, date: ago(5), created_at: at(ago(5)), source: 'fertile', count: 12, notes: 'Dropped' }],
    cracked_eggs: [
      { id: id(), date: ago(5), created_at: at(ago(5)), type: 'in', count: 10, source_id: brk },
      { id: id(), date: ago(1), created_at: at(ago(1)), type: 'in', count: 6, source_id: 'x:fertile' },
      { id: id(), date: ago(1), created_at: at(ago(1)), type: 'out', count: 2, notes: 'Smelled' }],
    sales: [{ id: id(), date: ago(1), item: 'cracked_eggs', qty: 5, amount: 1 }],
  });
  const s = call('crackedStock()');
  assert.equal(s.moved, 16);
  assert.equal(s.sold, 5);
  assert.equal(s.thrown, 2);
  assert.equal(s.available, 9);
  assert.equal(s.old, 3);                       // 10 old ones − 7 used = 3 still older than 3 days
  assert.equal(s.oldest.date, ago(5));
  // fertile stock and breakage counts don't change when eggs are set aside or sold cracked
  assert.equal(app.run(`fertileStock('${BA}').available`), 30 - 12);
  assert.equal(app.run('_breakageTotals().all'), 12);
  assert.equal(app.run(`_crackedInByRef().get('${brk}')`), 10);
});

test('cracked eggs: counted in monthly figures and the weekly summary', () => {
  setData({
    cracked_eggs: [{ id: id(), date: ago(2), created_at: at(ago(2)), type: 'in', count: 8, source_id: 'b1' }],
    sales: [{ id: id(), date: '2026-11-20', item: 'cracked_eggs', qty: 6, amount: 1.5, amount_paid: 1.5 }],
  });
  const s = call(`(()=>{ const x=_farmStats('2026-11-01','2026-11-30'); return {cracked:x.crackedSold, table:x.tableSold, invoiced:x.invoiced}; })()`);
  assert.equal(s.cracked, 6);
  assert.equal(s.table, 0);
  assert.equal(s.invoiced, 1.5);
  const body = app.run(`buildWeeklySummaryBody('${TODAY}', {role:'worker'})`);
  assert.match(body, /Cracked eggs for sale: 2/);
  assert.match(body, /Sold 6 Cracked Eggs \(discount\)/);
});

test('breakage %: broken ÷ eggs laid in the same period (BA broken at collection added to the BA total)', () => {
  setData({
    eggs: [{ id: id(), date: ago(1), created_at: at(ago(1)), count: 90, hatchery: 60, table_eggs: 30, brk_hatchery: 6, brk_general: 4 }],
    flock_eggs: [{ id: id(), date: ago(2), created_at: at(ago(2)), flock_id: 'f1', total: 50, hatchery: 45, table_eggs: 0, broken: 5 }],
    layer_eggs: [{ id: id(), date: '2026-10-10', created_at: at('2026-10-10'), count: 100 }],      // last month
    egg_breakages: [{ id: id(), date: ago(1), created_at: at(ago(1)), source: 'table', count: 5, notes: 'Dropped' }],
  });
  const T = call('_breakageTotals()');
  assert.deepEqual(T.laid, { today: 0, week: 150, month: 150, all: 250 });
  assert.equal(T.week, 20);
  assert.equal(app.run('brkPct(20,150)'), '13.3%');
  assert.equal(app.run(`brkPct(${T.all},${T.laid.all})`), '8%');
  assert.equal(app.run('brkPct(0,0)'), '—');
});

// ─────────────────────────── Feed critically low ───────────────────────────
test('feed critically low (2 days or less, assigned to an active feeding group): every active admin gets one message, never twice', async () => {
  setData({
    app_users: [
      { id: 'a1', username: 'boss', role: 'main_admin' },
      { id: 'a2', username: 'adm', role: 'admin' },
      { id: 'a3', username: 'old', role: 'admin', is_active: false },
      { id: 'w1', username: 'worker', role: 'worker' }],
    feed_groups: [
      { id: 'g1', target: 'layer', feed_product: 'layers_mash', grams: 120 },
      { id: 'g2', target: 'ba', feed_product: 'old_mix', grams: 120, is_active: false }],   // no longer fed
  });
  app.run(`
    navigator.onLine = true; localStorage.removeItem('mf_feedcrit'); var __sent = [];
    _sendMessage = async (sid, sn, rid, rn, subj, body, fid) => { __sent.push({ rid, subj, body, fid }); C.messages = [{ id: fid }, ...(C.messages||[])]; };
    rMessages = () => {};
    allFeedStocks = () => [
      { p: 'layers_mash', kg: 60, bags: 1.2, daily: 30, daysLeft: 2, runOut: '${ago(-2)}' },
      { p: 'breeders_mash', kg: 300, bags: 6, daily: 30, daysLeft: 10, runOut: '${ago(-10)}' },
      { p: 'old_mix', kg: 10, bags: 0.2, daily: 30, daysLeft: 0, runOut: '${TODAY}' },          // critical, but no active group
      { p: 'spare_feed', kg: 5, bags: 0.1, daily: 30, daysLeft: 1, runOut: '${ago(-1)}' }];`);
  await app.run('_checkFeedCritical()');
  let sent = call('__sent');
  assert.deepEqual(sent.map(m => m.rid).sort(), ['a1', 'a2']);          // admins only, active only
  assert.match(sent[0].subj, /Feed critically low/);
  assert.match(sent[0].body, /needs to be replaced/);
  assert.match(sent[0].body, /in about 2 days/);
  assert.match(sent[0].body, /Layer flock/);                              // names the feeding group
  assert.ok(sent.every(m => /Layers Mash|layers_mash/i.test(m.subj)));    // unassigned feeds are ignored
  await app.run('_checkFeedCritical()');                                  // a later check: nothing new
  assert.equal(call('__sent').length, 2);
  // the home page shows the same feeds in a red banner
  app.run(`var __hb = { style: {}, innerHTML: '' }; document.getElementById = id => id === 'home-feed-critical' ? __hb : null; renderFeedCriticalBanner();`);
  const banner = app.run('__hb.innerHTML');
  assert.equal(app.run('__hb.style.display'), 'block');
  assert.match(banner, /Feed critically low/);
  assert.match(banner, /runs out in <b>2 days/);
  assert.equal((banner.match(/Feed critically low/g) || []).length, 1);   // unassigned feeds left out
});

test('feed pause: the store stays frozen on paused days and comes back when resumed', () => {
  const base = {
    layer_count: [{ id: id(), date: '2026-10-01', created_at: at('2026-10-01'), count: 100 }],
    feed_groups: [{ id: 'g1', target: 'layer', feed_product: 'layers_mash', grams: 100, date: '2026-09-01' }],   // 10 kg a day
    feed_counts: [{ id: id(), date: ago(10), created_at: at(ago(10)), feed_product: 'layers_mash', kg: 500 }],
  };
  setData(base);
  assert.equal(Math.round(call("feedStock('layers_mash').kg")), 400);            // 10 days eaten
  // paused 4 days ago and still paused: 5 days frozen (incl. today), 5 eaten, no countdown
  setData({ ...base, farm_settings: [{ id: 'feed_pauses', value: JSON.stringify({ layers_mash: [{ from: ago(4), to: null }] }) }] });
  let s = call("feedStock('layers_mash')");
  assert.equal(Math.round(s.kg), 450);
  assert.equal(s.paused, true);
  assert.equal(s.daysLeft, null);
  assert.equal(call("feedIsLow(feedStock('layers_mash'))"), false);
  assert.equal(Math.round(call(`_feedStockAt('layers_mash','${TODAY}')`)), 450);   // history agrees
  // paused for days 4..2 ago, then resumed: 7 days eaten, counting down again
  setData({ ...base, farm_settings: [{ id: 'feed_pauses', value: JSON.stringify({ layers_mash: [{ from: ago(4), to: ago(2) }] }) }] });
  s = call("feedStock('layers_mash')");
  assert.equal(Math.round(s.kg), 430);
  assert.equal(s.paused, false);
  assert.equal(Math.round(s.daysLeft), 43);
});

// ─────────────────────────── Yearly Wrapped ───────────────────────────
test('wrapped: counts only my entries this year — eggs, days, streak, share of farm eggs, team place', () => {
  const rec = (date, by, extra, hh = '07') => ({ id: id(), date, created_at: at(date, hh), created_by: by, ...extra });
  setData({
    eggs: [rec('2026-03-02', 'tendai', { count: 300 }), rec('2026-03-03', 'tendai', { count: 300 }), rec('2026-03-04', 'tendai', { count: 300 }),
      rec('2026-03-10', 'rudo', { count: 100 }), rec('2025-12-30', 'tendai', { count: 999 })],          // last year: ignored
    vaccinations: [rec('2026-06-01', 'tendai', {})],
    incubator: [rec('2026-05-01', 'tendai', { egg_count: 120, hatched: 90 })],
    sales: [rec('2026-04-01', 'tendai', { amount: 50, item: 'table_eggs', qty: 30 })],
  });
  const s = call(`wrappedStats('tendai', 2026, '2026-11-26', false)`);
  assert.equal(s.total, 6);
  assert.equal(s.eggs, 900);
  assert.equal(s.farmEggs, 1000);
  assert.equal(s.eggShare, 90);
  assert.equal(s.streak, 3);                 // 2, 3 and 4 March
  assert.equal(s.days, 6);
  assert.equal(s.month, 'March');
  assert.equal(s.setEggs, 120); assert.equal(s.hatched, 90);
  assert.equal(s.health, 1);
  assert.equal(s.sales, 1); assert.equal(s.salesAmt, 50);
  assert.equal(s.rank, 1); assert.equal(s.team, 2);
  assert.equal(s.cats[0].l, 'Egg collections');
  // a worker's Wrapped has no money in it
  const w = call(`wrappedStats('tendai', 2026, '2026-11-26', true)`);
  assert.equal(w.sales, undefined); assert.equal(w.salesAmt, undefined);
  // nobody's entries → nothing to wrap
  assert.equal(call(`wrappedStats('nobody', 2026, '2026-11-26', false)`).total, 0);
});

test('wrapped: opens on 1 December, earlier years stay open as the archive', () => {
  // TODAY in these tests is 26 November 2026
  assert.equal(call('_wrapOpen(2026)'), false);
  assert.equal(call('_wrapOpen(2025)'), true);
  setData({ farm_settings: [
    { id: 'wrapped:2025:tendai', value: JSON.stringify({ year: 2025, username: 'tendai', name: 'Tendai M', stats: { total: 5, days: 2 } }) },
    { id: 'wrapped:2024:tendai', value: JSON.stringify({ year: 2024, username: 'tendai', stats: { total: 1 } }) },
    { id: 'wrapped:2025:rudo', value: '{}' }] });
  assert.deepEqual(call(`_wrapYears('tendai')`), [2025, 2024]);
  assert.equal(call(`wrapSnap(2025,'tendai').name`), 'Tendai M');
  const slides = call(`wrapSlides(wrapSnap(2025,'tendai'))`);
  assert.match(slides[0], /Tendai, this was your 2025/);
  assert.match(slides[slides.length - 1], /archive/);
});
