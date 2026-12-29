'use strict';
/* Run with: node --test    (Node 22 or later, nothing to install)
 * All companies and people here are invented. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const site = path.join(__dirname, '..', 'site');
let records = {}, statements = {}, calls = [], refuse = null;

function reply(status, body) { return { ok: status === 200, status, headers: { get: () => null }, json: async () => body }; }
async function fakeFetch(url) {
  calls.push(url);
  if (refuse) { const status = refuse(url); if (status) return reply(status, {}); }
  const u = new URL(url, 'https://site.test');
  const [, number, rest] = u.pathname.match(/^\/companies-house-api\/company\/([^/]+)(\/.*)?$/);
  const company = records[number];
  if (!company) return reply(404, {});
  if (!rest) return reply(200, { company_status: 'active', jurisdiction: 'england-wales', links: {}, ...company.profile, company_name: company.name });
  if (rest.endsWith('-statements')) return statements[number] ? reply(200, { items: [{ statement: statements[number] }] }) : reply(404, {});
  const start = Number(u.searchParams.get('start_index')), size = Math.min(Number(u.searchParams.get('items_per_page')), 25);
  const items = company.owners.map((o, i) => ({ ...o, links: { self: `${number}/${i}` } }));
  return reply(200, { items: items.slice(start, start + size), total_results: items.length });
}

const context = { console, URL, AbortController, DOMException, setTimeout: (f, ms) => setTimeout(f, ms >= 20000 ? ms : 0), clearTimeout, fetch: fakeFetch, document: { readyState: 'loading', addEventListener() {} } };
context.window = context;
vm.createContext(context);
for (const file of ['ubo-exports.js', 'ubo.js']) vm.runInContext(fs.readFileSync(path.join(site, file), 'utf8'), context, { filename: file });
const { cleanNumber, readCountry, readControl, trace } = context.UboCore;
const plain = v => JSON.parse(JSON.stringify(v));

const company = (number, name, owners = [], profile = {}) => { records[number] = { name, owners, profile }; };
const corporate = (name, number, country, id = {}, extra = {}) => ({ name, kind: 'corporate-entity-person-with-significant-control', natures_of_control: ['ownership-of-shares-75-to-100-percent'], identification: { registration_number: number, country_registered: country, ...id }, ...extra });
const person = (name, extra = {}) => ({ name, kind: 'individual-person-with-significant-control', natures_of_control: ['voting-rights-25-to-50-percent'], ...extra });
const run = number => { calls = []; return trace(number, new AbortController().signal, () => {}); };
const ends = report => plain(report.endPoints).map(e => [e.name, e.type]);
test.beforeEach(() => { records = {}; statements = {}; refuse = null; });

test('company numbers are tidied, and other registers are rejected', () => {
  const cases = { '123456': '00123456', 'SC 123456': 'SC123456', 'SC12345': 'SC012345', 'No. 01234567': '01234567', 'IP12345R': 'IP12345R', '123b': '', 'N/A': '', '00000000': '', 'HRB 12345': '' };
  for (const [raw, want] of Object.entries(cases)) assert.equal(cleanNumber(raw).value, want, raw);
});

test('countries are matched to one name', () => {
  const cases = [['Great Britain', 'United Kingdom', true], ['U.K.', 'United Kingdom', true], ['uinted kingdom', 'United Kingdom', true], ['England & Wales', 'England and Wales', true], ['N. Ireland', 'Northern Ireland', true],
    ['Southern Ireland', 'Ireland', false], ['Jersey, United Kingdom', 'Jersey', false], ['BVI', 'British Virgin Islands', false], ['New South Wales', 'Australia', false], ['Delaware, USA', 'United States (Delaware)', false], ['', '', null], ['Companies House', '', null]];
  for (const [raw, name, uk] of cases) assert.deepEqual(plain(readCountry(raw)), { name, uk }, raw);
});

test('shares, votes and other rights are separate', () => {
  assert.deepEqual(plain(readControl(['ownership-of-shares-25-to-50-percent', 'voting-rights-75-to-100-percent-as-trust', 'right-to-appoint-and-remove-directors'])),
    { shares: '25 to 50%', votes: '75 to 100% (through a trust)', other: 'Appoints or removes directors' });
});

test('a chain is followed to a person', async () => {
  company('10000001', 'START LTD', [corporate('MIDDLE LTD', '10000002', 'GB')]);
  company('10000002', 'MIDDLE LTD', [person('A Person'), person('Past Person', { ceased_on: '2020-01-01' })]);
  const r = await run('10000001');
  assert.deepEqual(ends(r), [['A Person', 'Individual']]);
  assert.equal(r.companies[1].owners[1].status, 'Ceased');
});

test('companies that own each other do not loop for ever', async () => {
  company('10000001', 'LOOP A LTD', [corporate('LOOP B LTD', '10000002', 'England')]);
  company('10000002', 'LOOP B LTD', [corporate('LOOP A LTD', '10000001', 'England')]);
  const r = await run('10000001');
  assert.deepEqual(ends(r), [['LOOP A LTD', 'Circular ownership: loops back']]);
  assert.equal(calls.length, 4);
});

test('overseas owners end the route', async () => {
  company('10000001', 'START LTD', [corporate('Offshore Ltd', '10000002', 'Jersey')]);
  company('10000002', 'UNRELATED LTD', [person('Wrong Person')]);
  assert.deepEqual(ends(await run('10000001')), [['Offshore Ltd', 'Overseas company (Jersey)']]);
});

test('a number from another register is not followed to the wrong company', async () => {
  company('10000001', 'START LTD', [corporate('Sample Building Society', '123456', 'United Kingdom', { place_registered: 'FCA' })]);
  company('00123456', 'UNRELATED LTD', [person('Wrong Person')]);
  assert.deepEqual(ends(await run('10000001')), [['Sample Building Society', 'Building society, not traceable at Companies House']]);
});

test('a charity number and company number together use the one whose name matches', async () => {
  company('10000001', 'START LTD', [corporate('Sample Charity', '1234567 10000003', 'UK')]);
  company('10000003', 'SAMPLE CHARITY(THE)', [], {}); statements['10000003'] = 'no-individual-or-entity-with-signficant-control';
  const r = await run('10000001');
  assert.deepEqual(ends(r), [['SAMPLE CHARITY(THE)', 'UK company, no owner listed']]);
  assert.match(r.companies[1].notes[0], /no person or company with significant control/);
});

test('every page of owners is loaded', async () => {
  company('10000001', 'BIG LTD', Array.from({ length: 60 }, (_, i) => person(`Person ${i}`)));
  assert.equal((await run('10000001')).companies[0].owners.length, 60);
});

test('protected people are labelled', async () => {
  company('10000001', 'START LTD', [{ kind: 'super-secure-person-with-significant-control' }]);
  assert.deepEqual(ends(await run('10000001')), [['Name protected by law', 'Protected person']]);
});

test('reaching the request limit keeps results and marks them incomplete', async () => {
  company('10000001', 'START LTD', [corporate('NEXT LTD', '10000002', 'England')]);
  refuse = url => (url.includes('10000002') ? 429 : 0);
  const r = await run('10000001');
  assert.match(r.incomplete, /request limit/);
  assert.equal(r.companies.length, 1);
});

test('the CSV is rectangular and safe to open in a spreadsheet', async () => {
  company('10000001', '=START "LTD"', [person('=HYPERLINK("x")'), corporate('NEXT LTD', '10000002', 'England')]);
  company('10000002', 'NEXT LTD');
  const csv = context.UboExports.buildCsv(await run('10000001'));
  const rows = csv.replace(/^\uFEFF/, '').trim().split('\r\n').map(line => line.match(/"(?:[^"]|"")*"/g));
  assert.equal(new Set(rows.map(r => r.length)).size, 1);
  assert.equal(rows.length, 4);
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
});

test('no personal settings or keys are committed', () => {
  const example = fs.readFileSync(path.join(site, 'config.example.js'), 'utf8');
  assert.match(example, /gaId: ''/);
  const ignored = fs.readFileSync(path.join(site, '..', '.gitignore'), 'utf8');
  assert.match(ignored, /site\/config\.js/);
  assert.match(fs.readFileSync(path.join(site, '..', 'nginx', 'ubo-finder-key.conf.example'), 'utf8'), /REPLACE_WITH_BASE64_KEY";/);
});
