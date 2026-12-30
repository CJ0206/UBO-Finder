/* UBO Finder 2.1.1
 * 1. Clean-up   company numbers, countries, control types
 * 2. API        requests with time limits, retries and paging
 * 3. Tracing    builds one plain "report" object
 * 4. Page       draws the report (names are always added as text, never as HTML)
 * 5. Downloads, cookies and page setup
 *
 * Licensed under the GNU GPL v3. See LICENSE.
 */
(function () {
  'use strict';

  const VERSION = '2.1.1';
  // Settings come from config.js, if there is one. See config.example.js.
  const CONFIG = { siteName: 'UBO Finder', reportLabel: '', reportUrl: '', owner: '', logo: 'logo.svg', apiBase: '/companies-house-api', support: null, donate: null, poweredBy: null, gaId: '', extraCookies: [], ...(window.UBO_CONFIG || {}) };
  const BASE_URL = CONFIG.apiBase.replace(/\/+$/, ''); // the Nginx proxy that adds the API key
  const GA_ID = CONFIG.gaId;
  const PAGE_SIZE = 100;
  const MAX_COMPANIES = 150;  // stops one huge group using the whole API allowance
  const MAX_ROUTES = 200;
  const TIMEOUT_MS = 20000;
  const RETRY_WAITS = [1500, 5000, 15000];

  // ---------------------------------------------------------------- 1. Clean-up

  const PREFIXES = new Set(('AC CE CS EN ES FC FE FS GE GN GS IC IP LP NA NC NF NI NL NO NP NR NV NZ OC OE PC RC RS SA SC SE SF SI SL SO SP SR SZ ZC BR R0').split(' '));

  /* Returns { value, exact }. value is '' if no usable Companies House number is present.
     exact is false if anything had to be changed to get there. */
  function cleanNumber(raw) {
    const text = String(raw == null ? '' : raw).normalize('NFKC').toUpperCase().trim();
    const compact = text.replace(/[^A-Z0-9]/g, '');
    const none = { value: '', exact: false };
    if (!/\d/.test(compact)) return none;

    const shape = s => {
      let v = '';
      const prefixed = s.match(/^([A-Z]{2}|R0)(\d{1,6})$/);
      if (/^\d+$/.test(s)) v = s.replace(/^0+(?=\d{8})/, '').padStart(8, '0');
      else if (/^R\d{7}$/.test(s)) v = s;
      else if (prefixed && PREFIXES.has(prefixed[1])) v = prefixed[1] + prefixed[2].padStart(6, '0');
      else if (/^(IP|SP|NP|RS)\d{4,5}[A-Z]{1,2}$/.test(s) && s.length === 8) v = s;
      else if (/^\d{1,5}R$/.test(s)) v = `IP${s.padStart(6, '0')}`; // registered society, e.g. 525R
      return v.length === 8 && !/^[A-Z]{0,2}0+$/.test(v) ? v : '';
    };

    let value = shape(compact);
    if (!value) value = shape(compact.replace(/^(COMPANY|REGISTERED|REGISTRATION|REG|CRN|NUMBER|NUM|NO|NR)+(?=[A-Z]{0,2}\d)/, ''));
    if (!value) {
      // e.g. "SC123456 (Scotland)", or a charity number and a company number together
      const found = [...new Set((text.match(/\b(?:[A-Z]{2}\s?\d{6}|\d{7,8})\b/g) || []).map(s => shape(s.replace(/\s/g, ''))).filter(Boolean))];
      if (found.length === 1) value = found[0];
      else if (found.length > 1) return { value: '', exact: false, options: found.slice(0, 4) }; // the name decides which one is right
    }
    return value ? { value, exact: value === compact } : none;
  }

  const EW = 'England and Wales';
  const JURISDICTIONS = { 'england-wales': EW, england: 'England', wales: 'Wales', scotland: 'Scotland', 'northern-ireland': 'Northern Ireland' };
  const keyOf = s => String(s == null ? '' : s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/\b([a-z])\.(?=[a-z]\b|\s|$)/g, '$1').replace(/[^a-z0-9]+/g, ' ').trim();
  const titleCase = s => String(s).trim().toLowerCase().replace(/(^|[\s(\/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

  const DEPENDENCIES = new Set(['Jersey', 'Guernsey', 'Isle of Man', 'Gibraltar', 'British Virgin Islands', 'Bermuda', 'Cayman Islands', 'Anguilla', 'Turks & Caicos Islands', 'Montserrat', 'Falkland Islands', 'St Helena']);
  const STATES = 'Alabama,AL|Alaska,AK|Arizona,AZ|Arkansas,AR|California,CA|Colorado,CO|Connecticut,CT|Delaware,DE|Florida,FL|Hawaii,HI|Idaho,ID|Illinois,IL|Indiana,IN|Iowa,IA|Kansas,KS|Kentucky,KY|Louisiana,LA|Maine,ME|Maryland,MD|Massachusetts,MA|Michigan,MI|Minnesota,MN|Mississippi,MS|Missouri,MO|Montana,MT|Nebraska,NE|Nevada,NV|New Hampshire,NH|New Jersey,NJ|New Mexico,NM|New York,NY|North Carolina,NC|North Dakota,ND|Ohio,OH|Oklahoma,OK|Oregon,OR|Pennsylvania,PA|Rhode Island,RI|South Carolina,SC|South Dakota,SD|Tennessee,TN|Texas,TX|Utah,UT|Vermont,VT|Virginia,VA|Washington,WA|West Virginia,WV|Wisconsin,WI|Wyoming,WY'
    .split('|').map(s => s.split(','));
  const STATE_CODES = new Set(STATES.map(s => s[1]));
  const US = 'United States';

  const FOREIGN = (() => {
    const map = new Map();
    const add = (k, name) => map.set(keyOf(k), name);
    try {
      const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
      const tidy = { HK: 'Hong Kong', MO: 'Macau', MM: 'Myanmar', PS: 'Palestine', CD: 'DR Congo', CG: 'Republic of the Congo', SH: 'St Helena' };
      const skip = new Set(['GB', 'UK', 'EU', 'EZ', 'UN', 'ZZ', 'QO', 'XA', 'XB']);
      for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) {
        const code = String.fromCharCode(a, b);
        if (skip.has(code)) continue;
        const name = tidy[code] || names.of(code);
        if (name && name !== code) add(name, name);
      }
    } catch (e) { /* very old browser: the names below still work */ }
    STATES.forEach(([s]) => { if (s !== 'Washington') add(s, `${US} (${s})`); });
    add('Washington State', `${US} (Washington)`); add('Georgia USA', `${US} (Georgia)`);
    const aliases = {
      [US]: 'usa|us|united states of america|america|united states america',
      Ireland: 'republic of ireland|southern ireland|eire|irl|roi|ireland republic of|irish republic|dublin',
      Jersey: 'jersey channel islands|jersey ci|channel islands jersey|st helier', Guernsey: 'guernsey channel islands|st peter port',
      'Isle of Man': 'iom|isle of mann|douglas isle of man', 'British Virgin Islands': 'bvi|virgin islands british|the british virgin islands|tortola',
      Netherlands: 'the netherlands|holland|nl|netherland', 'United Arab Emirates': 'uae|dubai|abu dhabi|difc|adgm|ras al khaimah', 'Hong Kong': 'hongkong|hong kong sar',
      China: 'prc|peoples republic of china|people s republic of china', Australia: 'new south wales|victoria australia|queensland|western australia',
      Canada: 'ontario|british columbia|alberta|quebec|nova scotia', Germany: 'deutschland', Spain: 'espana', Italy: 'italia', Czechia: 'czech republic',
      'South Korea': 'korea|republic of korea', Russia: 'russian federation', Turkey: 'turkey|turkiye', Luxembourg: 'luxemburg|luxembourgh', Switzerland: 'swiss',
      'Cayman Islands': 'cayman|the cayman islands|grand cayman', Bahamas: 'the bahamas', 'Marshall Islands': 'republic of the marshall islands', Vietnam: 'viet nam',
      'St Vincent & Grenadines': 'saint vincent and the grenadines', 'St Kitts & Nevis': 'saint kitts and nevis|nevis'
    };
    Object.entries(aliases).forEach(([name, list]) => list.split('|').filter(Boolean).forEach(k => add(k, name)));
    return map;
  })();
  const FOREIGN_PHRASES = [...FOREIGN.keys()].filter(k => k.length > 3).sort((a, b) => b.length - a.length);

  const UK_NATIONS = [[/\b(northern ireland|n ireland|ni|ulster)\b/, 'Northern Ireland'], [/\bscot(land|tish)\b/, 'Scotland'],
    [/\b(england|english)\b.*\bwales\b|\bwales\b.*\bengland\b/, EW], [/\b(england|english)\b/, 'England'], [/\b(wales|welsh)\b/, 'Wales']];
  const UK_WORDS = /\b(united kingdom|uk|gb|gbr|great britain|britain|british)\b/;
  const UK_HINTS = /\b(companies house|registrar of companies|companies act|cardiff|london|edinburgh|belfast)\b/;
  const UK_SPELLINGS = [['united kingdom', 'United Kingdom'], ['great britain', 'United Kingdom'], ['england', 'England'], ['scotland', 'Scotland'],
    ['northern ireland', 'Northern Ireland'], ['england and wales', EW], ['united kingdom england', 'England'], ['united kingdom scotland', 'Scotland']];

  function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  }

  /* Returns { name, uk } where uk is true, false or null (not clear). */
  function readCountry(raw) {
    const key = keyOf(raw);
    if (!key || /^(n a|na|none|unknown|not applicable|not specified)$/.test(key)) return { name: '', uk: null };
    if (FOREIGN.has(key)) return { name: FOREIGN.get(key), uk: false };
    const ukKey = key.replace(/\bnew (south wales|england|scotland)\b/g, ' ');
    const nation = UK_NATIONS.find(([re]) => re.test(ukKey));
    const ukName = nation ? nation[1] : UK_WORDS.test(ukKey) ? 'United Kingdom' : '';
    if (/^[a-z]{2}$/.test(key) && !ukName) {
      const code = key.toUpperCase();
      if (STATE_CODES.has(code)) return { name: code, uk: false }; // DE, CA and others could be a state or a country
      try { const n = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' }).of(code); if (n) return { name: FOREIGN.get(keyOf(n)) || n, uk: false }; } catch (e) { /* not a code */ }
    }
    const rest = ` ${key.replace(/\b(northern|n) ireland\b/g, ' ')} `;
    const phrase = FOREIGN_PHRASES.find(p => rest.includes(` ${p} `));
    if (phrase) {
      const name = FOREIGN.get(phrase);
      if (!ukName || DEPENDENCIES.has(name)) return { name, uk: false };
      return { name: titleCase(raw), uk: null };
    }
    if (ukName) return { name: ukName, uk: true };
    const near = UK_SPELLINGS.find(([s]) => distance(key, s) <= (s.length < 9 ? 1 : 2));
    if (near) return { name: near[1], uk: true };
    return { name: UK_HINTS.test(key) ? '' : titleCase(raw), uk: null };
  }

  /* "United Kingdom" on its own does not say which register. The number does. */
  function nationFromNumber(number) {
    if (/^(SC|SO|SL|SP|SR|SF|SA|SZ|SI|RS)/.test(number)) return 'Scotland';
    if (/^(NI|NC|NL|NF|NO|NP|NR|NA|NV|NZ|R)/.test(number)) return 'Northern Ireland';
    if (/^(\d|OC|LP|CE|IP)/.test(number)) return EW;
    return 'United Kingdom';
  }
  function countryOfProfile(profile, number) {
    const registry = profile.foreign_company_details && profile.foreign_company_details.originating_registry;
    if (registry && registry.country) return readCountry(registry.country).name || titleCase(registry.country);
    return JURISDICTIONS[profile.jurisdiction] || nationFromNumber(number);
  }

  const nameKey = s => keyOf(s).replace(/^the | the$/g, '').replace(/\b(limited|ltd|public limited company|p l c|plc|llp|limited liability partnership|cyfyngedig|cyf|company|co)\b/g, ' ').replace(/\band\b/g, ' ').replace(/ /g, '');
  function sameCompanyName(name, profile) {
    const want = nameKey(name);
    if (!want) return false;
    return [profile.company_name, ...(profile.previous_company_names || []).map(p => p.name)].some(n => {
      const have = nameKey(n);
      if (have === want) return true;
      // Allow a small typing slip in long names, but never a different number or final character
      return want.length >= 14 && have.slice(-1) === want.slice(-1) && have.replace(/\D/g, '') === want.replace(/\D/g, '') && distance(have, want) === 1;
    });
  }

  const humanise = s => { const t = String(s || '').replace(/[-_]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };

  function readControl(natures) {
    const out = { shares: [], votes: [], other: [] };
    const add = (list, v) => { if (!list.includes(v)) list.push(v); };
    (natures || []).forEach(n => {
      const range = n.match(/(\d+)-to-(\d+)-percent/), over = n.match(/(?:more-than|over)-(\d+)-percent/);
      const band = range ? `${range[1]} to ${range[2]}%` : over ? `More than ${over[1]}%` : '';
      const via = /-as-(?:control-over-)?trust/.test(n) ? ' (through a trust)' : /-as-(?:control-over-)?firm/.test(n) ? ' (through a firm)' : '';
      if (n.startsWith('ownership-of-shares') && band) add(out.shares, band + via);
      else if (n.startsWith('voting-rights') && band) add(out.votes, band + via);
      else if (n.includes('right-to-share-surplus-assets') && band) add(out.other, `Share of surplus assets: ${band}${via}`);
      else if (n.startsWith('right-to-appoint-and-remove')) add(out.other, `Appoints or removes ${/members/.test(n) ? 'members' : /person/.test(n) ? 'managers' : 'directors'}${via}`);
      else if (n.startsWith('significant-influence-or-control')) add(out.other, `Significant influence or control${via}`);
      else if (n.startsWith('registered-owner-as-nominee')) add(out.other, `Registered owner of land as nominee (${/scotland/.test(n) ? 'Scotland' : /northern-ireland/.test(n) ? 'Northern Ireland' : EW})`);
      else add(out.other, humanise(n));
    });
    return { shares: out.shares.join('; '), votes: out.votes.join('; '), other: out.other.join('; ') };
  }

  const STATEMENTS = {
    'no-individual-or-entity-with-signficant-control': 'The company has said it has no person or company with significant control.',
    'psc-exists-but-not-identified': 'The company believes it has a person with significant control but has not identified them.',
    'psc-details-not-confirmed': 'The company has identified a person with significant control but has not confirmed their details.',
    'steps-to-find-psc-not-yet-completed': 'The company has not finished finding out who has significant control.',
    'psc-contacted-but-no-response': 'The company has asked someone for ownership details and has had no response.',
    'psc-has-failed-to-confirm-changed-details': 'Someone has not confirmed changed ownership details when asked by the company.',
    'restrictions-notice-issued-to-psc': 'The company has issued a restrictions notice to someone over ownership details.',
    'no-beneficial-owner-identified': 'The overseas entity has said no beneficial owners have been identified.',
    'at-least-one-beneficial-owner-unidentified': 'The overseas entity has said some beneficial owners have not been identified.'
  };
  function statementText(slug) {
    const partnership = /-partnership$/.test(slug);
    const base = STATEMENTS[slug.replace(/-partnership$/, '')];
    return base ? (partnership ? base.replace(/The company/, 'The partnership').replace(/by the company/, 'by the partnership') : base) : `${humanise(slug)}.`;
  }

  function companyType(number) {
    if (/^(OC|SO|NC)/.test(number)) return 'UK LLP';
    if (/^(LP|SL|NL)/.test(number)) return 'UK partnership';
    if (/^OE/.test(number)) return 'Overseas entity on UK register';
    if (/^RC/.test(number)) return 'Royal charter body';
    if (/^(IP|RS|SP|NP|NO)/.test(number)) return 'Registered society';
    if (/^(CE|CS)/.test(number)) return 'Charitable incorporated organisation';
    if (/^(FC|SF|NF)/.test(number)) return 'Overseas company';
    return 'UK company';
  }

  /* Owners that sit on another register, so their number is not a Companies House number. */
  function otherRegister(name, id) {
    const text = keyOf([name, id.legal_form, id.legal_authority, id.place_registered].filter(Boolean).join(' '));
    if (/\bbuilding societ/.test(text)) return { type: 'Building society', from: "the financial regulators' registers" };
    if (/\b(mutual|friendly societ|assurance society|registered societ|co operative societ|community benefit societ)/.test(text)) return { type: 'Mutual society', from: "the financial regulators' registers" };
    if (/\b(financial conduct authority|prudential regulation authority|fca|pra)\b/.test(text)) return { type: 'Regulated firm', from: "the financial regulators' registers" };
    if (/\bcharit/.test(text)) return { type: 'Charity', from: 'a charity register' };
    if (/\b(statutory|royal charter|act of parliament)\b/.test(text)) return { type: 'Statutory or charter body', from: 'another register' };
    return null;
  }

  // ---------------------------------------------------------------- 2. API

  class ApiError extends Error { constructor(status) { super(`API ${status}`); this.status = status; } }
  const isAbort = e => e && e.name === 'AbortError';
  const aborted = () => new DOMException('Cancelled', 'AbortError');

  const wait = (ms, signal) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(aborted());
    const stop = () => { clearTimeout(id); reject(aborted()); };
    const id = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });

  async function api(path, signal, onRetry) {
    for (let attempt = 0; ; attempt++) {
      if (signal.aborted) throw aborted();
      let status = 0, retryAfter = 0;
      const limit = new AbortController(), stop = () => limit.abort();
      const timer = setTimeout(stop, TIMEOUT_MS);
      signal.addEventListener('abort', stop, { once: true });
      try {
        const res = await fetch(BASE_URL + path, { headers: { Accept: 'application/json' }, signal: limit.signal });
        status = res.status;
        if (res.ok) return await res.json();
        retryAfter = Number(res.headers.get('Retry-After')) * 1000 || 0;
      } catch (e) {
        if (signal.aborted) throw aborted();
        status = 0; // no connection, time limit or unreadable reply
      } finally { clearTimeout(timer); signal.removeEventListener('abort', stop); }
      if (![0, 429, 500, 502, 503, 504].includes(status) || attempt >= RETRY_WAITS.length) throw new ApiError(status);
      const ms = Math.min(Math.max(RETRY_WAITS[attempt], retryAfter), 60000);
      if (onRetry) onRetry(status, Math.ceil(ms / 1000));
      await wait(ms, signal);
    }
  }

  function errorText(status) {
    switch (status) {
      case 0: return 'Companies House could not be reached. Check your connection and try again.';
      case 401: case 403: return `The request was refused (${status}). The API key may be missing or wrong on the server.`;
      case 404: return 'Companies House has no record with that number.';
      case 429: return 'The Companies House request limit has been reached. Wait 5 minutes, then search again.';
      default: return `Companies House returned an error (${status}). Try again later.`;
    }
  }

  // ---------------------------------------------------------------- 3. Tracing

  class StopTrace extends Error {}

  async function trace(rootNumber, signal, onProgress) {
    const profiles = new Map(), companies = new Map(), log = [];
    const report = { root: null, searchedAt: new Date(), companies: [], endPoints: [], tree: [], log, incomplete: '' };
    const retry = (status, s) => onProgress(status === 429 ? `Companies House is limiting requests. Trying again in ${s} seconds.` : `Companies House did not respond. Trying again in ${s} seconds.`);
    const get = path => api(path, signal, retry);
    const missed = why => { if (!report.incomplete) report.incomplete = why; };

    async function profileOf(number) {
      if (!profiles.has(number)) profiles.set(number, await get(`/company/${encodeURIComponent(number)}`));
      return profiles.get(number);
    }

    async function pscsOf(number) {
      const items = [], seen = new Set();
      for (let total = 1; items.length < total;) {
        let page;
        try { page = await get(`/company/${encodeURIComponent(number)}/persons-with-significant-control?items_per_page=${PAGE_SIZE}&start_index=${items.length}`); }
        catch (e) { if (e.status === 404 && !items.length) return items; throw e; } // Companies House answers 404 when none are listed
        const fresh = (page.items || []).filter(p => { const id = (p.links && p.links.self) || p.etag || JSON.stringify(p); return seen.has(id) ? false : seen.add(id); });
        items.push(...fresh);
        total = page.total_results || items.length;
        if (!fresh.length) { if (items.length < total) missed(`Only ${items.length} of ${total} owners of company ${number} could be loaded.`); break; }
      }
      return items;
    }

    /* Decides where an active company owner leads: { child } or { endType, result }. */
    async function resolve(owner, item) {
      const id = item.identification || {};
      const num = cleanNumber(id.registration_number);
      const stated = readCountry(id.country_registered);
      let geo = stated;
      if (!stated.name && stated.uk === null) {
        const hint = [id.place_registered, id.legal_authority].map(readCountry).find(h => h.name && h.uk !== null);
        if (hint) geo = { name: hint.name, uk: null, foreignHint: hint.uk === false };
      }
      owner.country = geo.name;
      const overseas = why => { owner.type = 'Overseas company'; return { endType: `Overseas company${owner.country ? ` (${owner.country})` : ''}`, result: why }; };
      const onUkRegister = /^OE/.test(num.value);

      if (geo.uk === false && !onUkRegister) return overseas('Stopped: overseas company');
      const other = otherRegister(owner.name, id);
      const stop = (why, end) => {
        if (geo.foreignHint) return overseas(`Stopped: ${why}`);
        owner.type = other ? other.type : geo.uk ? 'UK company' : 'Company';
        const hint = other && owner.number ? ` The number is probably from ${other.from}.` : other ? ' It may be on a different register.' : '';
        return { endType: other ? `${other.type}, not traceable at Companies House` : `${owner.type}, ${end}`, result: `Stopped: ${why}`, note: `${owner.name} could not be traced because ${why}.${hint}` };
      };

      const choices = num.options || (num.value ? [num.value] : []);
      if (!choices.length) return owner.number ? stop(`"${owner.number}" is not a Companies House number`, 'no usable number') : stop('no company number is recorded', 'no usable number');

      let profile = null, matched = false, wrong = null;
      for (const value of choices) {
        let found;
        try { found = await profileOf(value); }
        catch (e) { if (isAbort(e) || e.status !== 404) throw e; continue; }
        matched = sameCompanyName(owner.name, found);
        // A full number with a UK country is enough. Anything less must also match by name.
        if (matched || (geo.uk === true && num.exact)) { profile = found; num.value = value; break; }
        wrong = `number ${value} belongs to ${found.company_name}`;
      }
      if (!profile) return wrong ? stop(wrong, 'number does not match') : stop(`Companies House has no record of ${choices.join(' or ')}`, 'number not found');

      owner.number = num.value; owner.link = true; owner.type = companyType(num.value); owner.country = countryOfProfile(profile, num.value);
      const extra = [];
      if (!num.exact) extra.push(`number tidied to ${num.value}`);
      if (geo.uk !== true) extra.push('country taken from Companies House');
      if (matched) { if (extra.length) extra.push('name matched'); } else extra.push(`registered name is ${profile.company_name}`);
      const note = matched ? '' : `${owner.name} is recorded with number ${num.value}, which is registered as ${profile.company_name}. Check that this is the same company.`;
      return { child: num.value, profile, note, extra: extra.length ? ` (${extra.join(', ')})` : '' };
    }

    function readOwner(item) {
      const id = item.identification || {}, kind = item.kind || '';
      const owner = { name: item.name || '', type: '', country: '', rawCountry: String(id.country_registered || '').trim(), number: String(id.registration_number || '').trim(),
        ...readControl(item.natures_of_control), status: item.ceased || item.ceased_on ? 'Ceased' : 'Active', notifiedOn: item.notified_on || '', ceasedOn: item.ceased_on || '', link: false };
      const extra = [];
      if (kind.startsWith('individual')) { owner.type = 'Individual'; owner.endType = 'Individual'; }
      else if (kind.startsWith('super-secure')) { owner.name = 'Name protected by law'; owner.type = owner.endType = 'Protected person'; extra.push('Details withheld by Companies House'); }
      else if (kind.startsWith('legal-person')) { owner.type = owner.endType = 'Legal person, such as a public body'; owner.country = readCountry(id.country_registered || (item.address || {}).country).name; }
      else if (kind.startsWith('corporate-entity')) { owner.type = 'Company'; owner.corporate = true; }
      else owner.type = owner.endType = humanise(kind) || 'Type not recorded';
      if (!owner.name) owner.name = 'Name not recorded';
      if (item.is_sanctioned) extra.push('Recorded as sanctioned');
      if (extra.length) owner.other = [owner.other, ...extra].filter(Boolean).join('; ');
      if (owner.corporate && owner.status === 'Ceased') {
        const num = cleanNumber(id.registration_number), geo = readCountry(id.country_registered);
        owner.country = geo.uk && num.exact ? nationFromNumber(num.value) : geo.name;
        if (geo.uk === false) owner.type = 'Overseas company';
        else {
          // Past owners are not looked up, so only link to a number that is clearly a Companies House one
          const other = otherRegister(owner.name, id);
          if (geo.uk && num.value && (num.exact || !other)) { owner.type = companyType(num.value); owner.number = num.value; owner.link = num.exact || String(num.value).replace(/\D/g, '').replace(/^0+/, '').length >= 7; }
          else if (other) owner.type = other.type;
        }
      }
      return owner;
    }

    async function explainNoOwner(company, profile) {
      if (profile.links && profile.links.exemptions) {
        company.endType = 'Exempt from listing owners';
        company.notes.push('Companies House holds an exemption record for this company. Companies whose shares trade on certain markets do not have to list their owners.');
        return;
      }
      const none = company.owners.length ? 'No current owner is listed.' : 'No owner is listed.';
      if (profile.partial_data_available || /^(RC|IP|RS|SP|NP|CE|CS)/.test(company.number)) { company.notes.push(`${none} Companies House holds only basic details for this type of organisation.`); return; }
      if (/^(FC|SF|NF|BR)/.test(company.number)) { company.notes.push(`${none} This is an overseas company with a UK branch, so its owners may be recorded in its home country.`); return; }
      let texts = [];
      try {
        const data = await get(`/company/${encodeURIComponent(company.number)}/persons-with-significant-control-statements`);
        texts = [...new Set((data.items || []).filter(s => !s.ceased_on && s.statement).map(s => statementText(s.statement)))];
      } catch (e) { if (isAbort(e)) throw e; /* optional extra: carry on without it */ }
      company.notes.push([none, ...texts].join(' '));
    }

    async function visit(number, profile, entry, extra) {
      const company = { number, name: profile.company_name || 'Name not recorded', status: humanise(profile.company_status) || 'Not recorded', owners: [], notes: [], endType: 'Not searched', done: false };
      companies.set(number, company); report.companies.push(company);
      onProgress(`${report.companies.length} ${report.companies.length === 1 ? 'company' : 'companies'} searched so far. Checking ${company.name}.`);
      let items;
      try { items = await pscsOf(number); }
      catch (e) {
        if (isAbort(e)) throw e;
        company.endType = 'Could not be checked'; entry.result = `Not completed: ${errorText(e.status)}`;
        company.notes.push(`The owners of this company could not be loaded. ${errorText(e.status)}`);
        missed(`The owners of ${company.name} could not be loaded.`);
        if (e.status === 429) throw new StopTrace(errorText(429));
        return;
      }
      const pairs = items.map(item => [readOwner(item), item]);
      pairs.sort((a, b) => (a[0].status === 'Ceased') - (b[0].status === 'Ceased'));
      company.owners = pairs.map(p => p[0]);
      const active = pairs.filter(([o]) => o.status === 'Active');
      entry.result = `Searched: ${items.length} ${items.length === 1 ? 'owner' : 'owners'} found${extra}`;
      company.done = true;
      if (!active.length) { company.endType = `${companyType(number)}, no owner listed`; await explainNoOwner(company, profile); return; }

      for (const [owner, item] of active) {
        if (!owner.corporate) continue;
        const line = { name: owner.name, number: owner.number, raw: owner.rawCountry || '(blank)', country: '', result: 'Not searched' };
        log.push(line);
        owner.endType = 'Not searched';
        let to;
        try { to = await resolve(owner, item); }
        catch (e) {
          if (isAbort(e)) throw e;
          owner.endType = 'Could not be checked'; line.country = owner.country; line.result = `Not completed: ${errorText(e.status)}`;
          company.notes.push(`${owner.name} could not be checked. ${errorText(e.status)}`);
          missed(`${owner.name} could not be checked.`);
          if (e.status === 429) throw new StopTrace(errorText(429));
          continue;
        }
        line.country = owner.country || (owner.rawCountry ? 'Not clear' : 'Not recorded');
        if (to.note) company.notes.push(to.note);
        if (!to.child) {
          owner.endType = to.endType; line.result = to.result;
          if (to.endType.startsWith('Overseas')) company.notes.push(`${owner.name} is registered ${owner.country ? `in ${owner.country}` : 'overseas'}, so the search ends there.`);
          continue;
        }
        owner.child = to.child;
        if (companies.has(to.child)) { line.result = `Already searched${to.extra}`; continue; }
        if (companies.size >= MAX_COMPANIES) { line.result = 'Not searched: company limit reached'; missed(`This group is very large, so the search stopped at ${MAX_COMPANIES} companies.`); continue; }
        await visit(to.child, to.profile, line, to.extra);
      }
    }

    const rootProfile = await profileOf(rootNumber); // errors here go back to the page
    const a = rootProfile.registered_office_address || {};
    const first = [a.premises, a.address_line_1].filter(Boolean).join(' ');
    report.root = { name: rootProfile.company_name || 'Name not recorded', number: rootNumber, status: humanise(rootProfile.company_status) || 'Not recorded',
      country: countryOfProfile(rootProfile, rootNumber), address: [first, a.address_line_2, a.locality, a.region, a.postal_code, a.country].filter(Boolean).join(', ') };
    const entry = { name: report.root.name, number: rootNumber, raw: rootProfile.jurisdiction || '(blank)', country: report.root.country, result: 'Not searched' };
    log.push(entry);
    try { await visit(rootNumber, rootProfile, entry, ''); }
    catch (e) {
      if (isAbort(e)) report.incomplete = 'The search was cancelled before it finished.';
      else if (e instanceof StopTrace) report.incomplete = e.message;
      else throw e;
    }
    finish(report, companies);
    return report;
  }

  /* Works out the routes and the tree from the finished company records. */
  function finish(report, companies) {
    const current = c => c.owners.filter(o => o.status === 'Active');
    let more = false;
    const seen = new Set();
    const end = (name, type, route) => {
      // The same owner can be recorded twice for one company; list the route once
      const id = [type, ...route].join('|').toLowerCase();
      if (seen.has(id) && !/^(Individual|Protected)/.test(type)) return;
      seen.add(id);
      if (report.endPoints.length < MAX_ROUTES) report.endPoints.push({ name, type, route }); else more = true;
    };
    (function walk(company, route, onRoute) {
      if (more) return;
      if (!current(company).length) return end(company.name, company.endType, route);
      for (const o of current(company)) {
        const next = o.child && companies.get(o.child);
        if (!next) end(o.name, o.endType || 'Not searched', [...route, o.name]);
        else if (onRoute.includes(o.child)) end(next.name, 'Circular ownership: loops back', [...route, next.name]);
        else walk(next, [...route, next.name], [...onRoute, o.child]);
        if (more) return;
      }
    })(companies.get(report.root.number), [report.root.name], [report.root.number]);
    report.moreRoutes = more;
    if (more && !report.incomplete) report.incomplete = `There are more than ${MAX_ROUTES} ownership routes. The first ${MAX_ROUTES} are listed; the company tables are complete.`;

    const expanded = new Set();
    (function draw(company, depth, detail) {
      const again = expanded.has(company.number);
      report.tree.push({ depth, name: company.name, detail: [detail, again ? 'shown above' : ''].filter(Boolean).join(', ') });
      if (again) return;
      expanded.add(company.number);
      current(company).forEach(o => {
        const text = [o.shares && `Shares ${o.shares}`, o.votes && `${o.shares ? 'votes' : 'Votes'} ${o.votes}`].filter(Boolean).join(', ') || o.other;
        const next = o.child && companies.get(o.child);
        if (next) draw(next, depth + 1, text);
        else report.tree.push({ depth: depth + 1, name: o.name, detail: [text, o.type === 'Overseas company' ? o.country : ''].filter(Boolean).join(', '), end: true });
      });
    })(companies.get(report.root.number), 0, '');
  }

  // Lets the clean-up rules be tested outside the browser page
  window.UboCore = { cleanNumber, readCountry, readControl, sameCompanyName, trace };

  // ---------------------------------------------------------------- 4. Page

  const $ = id => document.getElementById(id);
  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === 'onclick') node.addEventListener('click', v); else if (k === 'class') node.className = v; else node.setAttribute(k, v === true ? '' : v);
    });
    children.flat().forEach(c => { if (c != null && c !== '') node.append(c); });
    return node;
  }
  const chAnchor = (number, text) => el('a', { href: UboExports.chLink(number), target: '_blank', rel: 'noopener', 'aria-label': `${number} on Companies House, opens in a new tab` }, text || number);

  let job = null, report = null;

  function show(...nodes) { $('results').replaceChildren(...nodes); }
  function setSearching(on) {
    $('progress').hidden = !on;
    if (on) { $('progressText').textContent = 'Contacting Companies House.'; $('intro').hidden = true; }
    document.body.classList.toggle('searched', on || $('results').childElementCount > 0);
  }
  function message(title, text) { return el('div', { class: 'message', role: 'alert' }, el('h2', null, title), el('p', null, text)); }

  async function run(work) {
    if (job) job.abort();
    const mine = job = new AbortController();
    report = null; show(); setSearching(true);
    const progress = t => { if (job === mine) $('progressText').textContent = t; };
    let nodes;
    try { nodes = await work(mine.signal, progress); }
    catch (e) {
      if (isAbort(e)) nodes = [message('Search cancelled', 'No results were loaded.')];
      else if (e instanceof ApiError) nodes = [message(e.status === 404 ? 'Company not found' : 'The search could not be completed', e.status === 404 ? 'Check the number, or search by company name instead. Only companies registered in the UK can be found.' : errorText(e.status))];
      else { console.error(e); nodes = [message('The search could not be completed', 'Something unexpected went wrong. Reload the page and try again.')]; }
    }
    if (job !== mine) return; // a newer search or a reset has taken over
    job = null; show(...nodes); setSearching(false);
  }

  function search(event) {
    event.preventDefault();
    const query = $('companyQuery').value.trim();
    if (!query) { if (!job) { show(message('Enter a company name or number', 'Company numbers have 8 characters, such as 01234567 or SC123456.')); $('intro').hidden = true; } $('companyQuery').focus(); return; }
    const compact = query.replace(/[\s.-]/g, '');
    const looksLikeNumber = /^(\d+|[a-z]{2}\d+|r\d{7}|(ip|sp|np|rs)\d{4,5}[a-z]{1,2})$/i.test(compact);
    const number = looksLikeNumber ? cleanNumber(compact).value : '';
    if (number) openCompany(number, query);
    else run((signal, progress) => byName(query, signal, progress));
  }

  function openCompany(number, fallbackQuery) {
    return run(async (signal, progress) => {
      try { report = await trace(number, signal, progress); }
      catch (e) {
        if (e.status === 404 && fallbackQuery && !/^\d{6,}$/.test(fallbackQuery.trim())) return byName(fallbackQuery, signal, progress);
        throw e;
      }
      return renderReport(report);
    });
  }

  async function byName(query, signal, progress) {
    progress(`Looking for companies named "${query}".`);
    const data = await api(`/search/companies?q=${encodeURIComponent(query)}&items_per_page=20`, signal);
    const items = (data.items || []).filter(i => i.company_number);
    if (!items.length) return [message('No companies found', 'Check the spelling, or search by company number. Only companies registered in the UK can be found.')];
    return [el('h2', null, `Companies matching "${query}"`),
      el('ul', { class: 'matches' }, items.map(i => el('li', null, el('button', { type: 'button', onclick: () => { $('companyQuery').value = i.company_number; openCompany(i.company_number); } },
        el('b', null, i.title || 'Name not recorded'), el('span', null, i.company_number), el('small', null, [humanise(i.company_status), i.address_snippet].filter(Boolean).join(', ')))))),
      data.total_results > items.length ? el('p', { class: 'note' }, `Showing the first ${items.length} of ${data.total_results.toLocaleString('en-GB')} matches. Add more of the name to narrow the list.`) : null].filter(Boolean);
  }

  function treeList(nodes) {
    const root = el('ul', { class: 'tree' }), stack = [root];
    nodes.forEach((n, i) => {
      const li = el('li', null, el('span', { class: `node${n.depth ? '' : ' root'}${n.end ? ' end' : ''}` }, n.end ? el('b', null, n.name) : n.name, n.detail ? el('small', null, n.detail) : null));
      stack[n.depth].append(li);
      if (nodes[i + 1] && nodes[i + 1].depth > n.depth) { const ul = el('ul'); li.append(ul); stack[n.depth + 1] = ul; }
    });
    return root;
  }

  function ownerRow(o) {
    const differs = o.rawCountry && o.country && keyOf(o.rawCountry) !== keyOf(o.country);
    const cell = (label, ...kids) => el('td', { 'data-label': label }, el('div', null, ...kids));
    return el('tr', { class: o.status === 'Ceased' ? 'ceased' : null },
      el('th', { scope: 'row' }, o.name, el('small', null, o.type)),
      o.country || o.number || o.corporate ? cell('Registered in', o.country || (o.rawCountry ? 'Not clear' : 'Not recorded'), differs ? el('small', null, `Recorded as "${o.rawCountry}"`) : null, o.number ? el('small', null, o.link ? chAnchor(o.number) : o.number) : null) : cell('Registered in', '-'),
      cell('Shares', o.shares || '-'), cell('Votes', o.votes || '-'), cell('Other rights', o.other || '-'), cell('Status', UboExports.statusText(o)));
  }
  const headRow = names => el('thead', null, el('tr', null, names.map(n => el('th', { scope: 'col' }, n))));

  function renderReport(r) {
    const button = (text, kind, cls) => el('button', { type: 'button', class: cls, onclick: e => download(e.currentTarget, kind) }, text);
    const facts = [['Company number', chAnchor(r.root.number)], ['Company status', r.root.status], ['Registered in', r.root.country], ['Registered address', r.root.address || 'Not available'], ['Searched', UboExports.stamp(r.searchedAt)]];
    return [
      r.incomplete ? el('div', { class: 'message', role: 'alert' }, el('h2', null, 'These results are incomplete'), el('p', null, r.incomplete)) : null,
      el('div', { class: 'report-head' }, el('h2', null, r.root.name), el('div', null, el('div', { class: 'downloads' }, button('Download PDF', 'pdf', 'primary'), button('Download Excel', 'xlsx', 'secondary'), button('Download CSV', 'csv', 'secondary')), el('p', { class: 'note', id: 'downloadStatus', role: 'status' }))),
      el('dl', { class: 'facts' }, facts.flatMap(([k, v]) => [el('dt', null, k), el('dd', null, v)])),
      el('section', { class: 'block' }, el('h2', null, 'Where each ownership route ends'),
        el('table', { class: 'stack ends' }, headRow(['Owner', 'Type', 'Route from the company searched']), el('tbody', null, r.endPoints.map(e => el('tr', null, el('th', { scope: 'row' }, e.name), el('td', { 'data-label': 'Type' }, e.type), el('td', { 'data-label': 'Route' }, e.route.join('  >  ')))))),
        el('p', { class: 'note' }, UboExports.DISCLAIMER)),
      el('section', { class: 'block' }, el('h2', null, 'Ownership structure'), treeList(r.tree)),
      el('section', { class: 'block' }, el('h2', null, 'Owners of each company'), r.companies.map(c => el('div', { class: 'company' },
        el('h3', null, el('span', null, c.name, UboExports.isOrdinaryStatus(c.status) ? null : ` (${c.status.toLowerCase()})`), chAnchor(c.number)),
        c.owners.length ? el('table', { class: 'stack owners' }, headRow(['Owner', 'Registered in', 'Shares', 'Votes', 'Other rights', 'Status']), el('tbody', null, c.owners.map(ownerRow))) : null,
        c.notes.map(n => el('p', { class: 'note' }, n)))))
    ].filter(Boolean);
  }

  // ---------------------------------------------------------------- 5. Downloads, cookies and page setup

  const scripts = {};
  function loadScript(src) {
    return scripts[src] = scripts[src] || new Promise((resolve, reject) => {
      const s = document.createElement('script'); s.src = src; s.onload = resolve;
      s.onerror = () => { delete scripts[src]; s.remove(); reject(new Error(`Could not load ${src}`)); };
      document.head.append(s);
    });
  }

  /* Turns the logo into a PNG for the PDF. The report is still made if this fails. */
  async function logoForPdf() {
    if (!CONFIG.logo) return null;
    try {
      const img = new Image(); img.src = CONFIG.logo; await img.decode();
      const height = 160, width = Math.round(height * (img.naturalWidth || 1) / (img.naturalHeight || 1));
      const canvas = el('canvas', { width, height }); canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      return { data: canvas.toDataURL('image/png'), width, height };
    } catch (e) { console.warn('The logo could not be added to the PDF.', e); return null; }
  }

  async function download(button, kind) {
    const r = report, status = $('downloadStatus');
    if (!r) return;
    button.disabled = true; status.textContent = 'Preparing your file.';
    try {
      let blob;
      if (kind === 'pdf') {
        await loadScript('vendor/jspdf.umd.min.js'); await loadScript('vendor/jspdf.plugin.autotable.min.js'); await loadScript('vendor/report-fonts.js');
        blob = UboExports.buildPdf(r, { fonts: window.UBO_REPORT_FONTS }, { ...CONFIG, version: VERSION, logo: await logoForPdf() }).output('blob');
      } else if (kind === 'xlsx') {
        await loadScript('vendor/exceljs.min.js');
        blob = new Blob([await (await UboExports.buildXlsx(r, CONFIG)).xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      } else blob = new Blob([UboExports.buildCsv(r)], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob), a = el('a', { href: url, download: UboExports.fileName(r, kind) });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      status.textContent = '';
    } catch (e) { console.error(e); status.textContent = 'The file could not be made. Reload the page and try again.'; }
    button.disabled = false;
  }

  const PATCHES = [
    ['2.1.1', ['Rebuilt CSV download: one table with a row per owner, including the level, route, outcome and percentage limits.', 'Clearer homepage, with example searches.', 'Explains where the information comes from, why it cannot be hidden here, and how to ask Companies House to limit it.', 'New footer, with a copyright year that updates itself.']],
    ['2.1.0', ['Dark theme is now the default. Choose light with the button at the top.', 'Building societies, mutuals and charities are labelled when their number is from another register.', 'Records holding both a charity number and a company number are traced using the company number.',
      'Names filed as "Example Association(The)" are matched correctly.', 'Past owners no longer link to a company number that may not be theirs.', 'Royal charter bodies, registered societies, charitable organisations and UK branches explain why no owner is listed.', 'An owner recorded twice is listed once in the summary.']],
    ['2.0.0', ['New design, with light and dark themes.', 'Search by company name, and by pressing Enter.', 'Ownership summary and structure diagram.', 'Excel download, and rebuilt PDF and CSV downloads.',
      'Countries are matched to one standard name, however Companies House recorded them.', 'Company numbers with spaces, labels or missing zeros are now traced, with a name check.', 'Shares, votes and other rights are shown separately.',
      'All owners are loaded, not just the first 25.', 'Protected people, public bodies and overseas entities are labelled.', 'Reasons are given when no owner is listed.', 'Searches can be cancelled, and retry when Companies House is busy.',
      'Fixed a security issue with how names were displayed.', 'Google Analytics now loads only after cookies are accepted.']],
    ["1.3.3", ["Re-worked export to PDF functionality."]],
    ["1.3.2", ["Improved error handling."]],
    ["1.3.1", ["Improved error handling."]],
    ["1.3.0", ["Re-worked export to PDF functionality."]],
    ["1.2.9", ["Re-worked export to PDF functionality."]],
    ["1.2.8", ["Added code to avoid infinite loops."]],
    ["1.2.7", ["Added cookie info page.", "Added cookie preference reset link."]],
    ["1.2.6", ["Updated styling and PDF generation."]],
    ["1.2.5", ["Code cleanup."]],
    ["1.2.4", ["Ceased UBOs/PSCs provides the date their engagement was ceased for individuals and non-UK entities where available."]],
    ["1.2.3", ["Ceased UBOs/PSCs provides the date their engagement was ceased where available."]],
    ["1.2.2", ["Expand UK definition."]],
    ["1.2.1", ["Added page numbers to PDF.", "Reformatted PDF.", "Ensured functional links in PDF."]],
    ["1.2.0", ["Added export to PDF.", "Added export to CSV."]],
    ["1.1.3", ["Added Patch table.", "Updated intro.", "Added Google analytics."]],
    ["1.1.2", ["Handle when CH returns FCA number (i.e. registration number >= 6).", "Improved the donation link."]],
    ["1.1.1", ["Handle \"percent-registered-overseas-entity\" to only return %.", "Handle \"percent-limited-liability-partnership\" to only return %.", "Handle \"percent-or-more-as-a-member-of-a-firm\" to only return %.", "Handle \"percent-as-trust\" to only return %.", "Handle companies incorporated by royal charter.", "Expand UK definition."]],
    ["1.1.0", ["Handle 429 error from API.", "Handle 404 error from API.", "Handle no CH number returned.", "Handle invalid CH number.", "Handle foreign overseas entities.", "Expand UK definition.", "Add reset button."]],
    ["1.0.0", ["Make the console show all of the PSC data returned.", "Remove any blank spaces from the company number before sending to API.", "Return CH link for corporate PSCs.", "Return no CH link for individual PSCs.", "Pad company number with 0's if < 8.", "Handle \"Loading..\" not being removed.", "List company name of PSCs instead of company numbers.", "Ensure active/ceased status is listed.", "Ensure ceased entities are not recursively searched.", "Expand UK definition."]]
  ];
  const COOKIES = [
    ...(GA_ID ? [['cookies_accepted', 'Necessary', 'Remembers whether you accepted or declined analytics cookies.', '1 year'],
      ['_ga, _ga_*', 'Analytics', 'Set by Google Analytics if you accept, to tell visitors and visits apart.', '2 years']] : []),
    ['ubo_theme (browser storage)', 'Preference', 'Remembers the light or dark theme if you choose one. The site is dark by default. It stays in your browser.', 'Until you clear it'],
    ...CONFIG.extraCookies
  ];

  function openInfo(title, body, foot) {
    $('infoTitle').textContent = title; $('infoBody').replaceChildren(...body);
    $('infoFoot').replaceChildren(...(foot ? [foot] : [])); $('infoFoot').hidden = !foot;
    if (!$('infoDialog').open) $('infoDialog').showModal();
    $('infoBody').scrollTop = 0;
  }
  // Optional footer, set by poweredBy in config.js
  const powered = () => CONFIG.poweredBy && CONFIG.poweredBy.label ? el('p', { class: 'powered' }, CONFIG.poweredBy.image ? el('img', { src: CONFIG.poweredBy.image, alt: '', height: 40 }) : null, CONFIG.poweredBy.label) : null;
  const showPatchNotes = () => openInfo('Patch notes', PATCHES.flatMap(([v, list]) => [el('h3', null, v), el('ul', null, list.map(t => el('li', null, t)))]), powered());
  // Same wording as the homepage, so it can also be read from the results
  const showYourInfo = () => openInfo('Where the information comes from', [$('yourInfo').querySelector('.info-text').cloneNode(true)], powered());
  const showCookieInfo = () => openInfo('Cookie info', [el('p', null, 'These are the cookies and browser storage this site can use.'),
    el('table', { class: 'stack' }, headRow(['Name', 'Type', 'What it does', 'How long it lasts']), el('tbody', null, COOKIES.map(c => el('tr', null, el('th', { scope: 'row' }, c[0]), el('td', { 'data-label': 'Type' }, c[1]), el('td', { 'data-label': 'Purpose' }, c[2]), el('td', { 'data-label': 'Lasts' }, c[3]))))),
    GA_ID ? el('p', { class: 'note' }, 'To opt out of Google Analytics on every website, use the ', el('a', { href: 'https://tools.google.com/dlpage/gaoptout', target: '_blank', rel: 'noopener' }, 'Google Analytics opt-out add-on'), '.') : ''],
    GA_ID ? el('button', { type: 'button', class: 'primary', id: 'resetCookiePrefs', onclick: () => { setCookie('', 0); clearAnalyticsCookies(); location.reload(); } }, 'Reset cookie choice') : powered());

  const setCookie = (value, age) => { document.cookie = `cookies_accepted=${value}; path=/; max-age=${age}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`; };
  function clearAnalyticsCookies() {
    const parts = location.hostname.split('.');
    document.cookie.split(';').map(c => c.split('=')[0].trim()).filter(n => /^_ga/.test(n)).forEach(n => {
      document.cookie = `${n}=; path=/; max-age=0`;
      parts.forEach((_, i) => { document.cookie = `${n}=; path=/; max-age=0; domain=.${parts.slice(i).join('.')}`; });
    });
  }
  function startAnalytics() {
    if (window.gtag || !GA_ID) return;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' });
    gtag('js', new Date()); gtag('config', GA_ID);
    document.head.append(el('script', { async: true, src: `https://www.googletagmanager.com/gtag/js?id=${GA_ID}` }));
  }
  function banner(on) {
    $('cookie-banner').hidden = !on;
    document.documentElement.style.setProperty('--banner', on ? `${$('cookie-banner').offsetHeight}px` : '0px');
  }

  function applyConfig() {
    document.title = CONFIG.siteName; $('brandName').textContent = CONFIG.siteName;
    if (CONFIG.logo) $('brandLogo').src = CONFIG.logo; else $('brandLogo').hidden = true;
    $('copyright').textContent = `\u00a9 ${[CONFIG.owner, new Date().getFullYear()].filter(Boolean).join(' ')}`;
    const web = item => item && /^(https?:|mailto:)/i.test(item.url || '');
    if (web(CONFIG.support)) { const a = $('supportLink'); a.href = CONFIG.support.url; a.textContent = CONFIG.support.label || 'Contact us'; a.hidden = false; }
    if (web(CONFIG.donate)) {
      const a = $('donateLink'), label = CONFIG.donate.label || 'Donate'; a.href = CONFIG.donate.url; a.hidden = false;
      a.replaceChildren(CONFIG.donate.image ? el('img', { src: CONFIG.donate.image, alt: label, height: 36, referrerpolicy: 'no-referrer' }) : label);
    }
  }

  function start() {
    $('searchForm').addEventListener('submit', search);
    document.querySelectorAll('[data-number]').forEach(b => b.addEventListener('click', () => { $('companyQuery').value = b.dataset.number; openCompany(b.dataset.number); }));
    $('cancelButton').addEventListener('click', () => job && job.abort());
    $('resetButton').addEventListener('click', () => {
      const old = job; job = null; if (old) old.abort();
      report = null; show(); $('companyQuery').value = ''; $('intro').hidden = false; setSearching(false); $('companyQuery').focus();
    });
    $('patchNotes').addEventListener('click', showPatchNotes);
    $('showYourInfo').addEventListener('click', showYourInfo);
    $('showCookieInfo').addEventListener('click', showCookieInfo);
    const dialog = $('infoDialog');
    $('infoClose').addEventListener('click', () => dialog.close());
    // The box fills the dialog, so a press on the dialog itself is outside it. Both ends are checked so selecting text can't close it.
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', e => { pressedOutside = e.target === dialog; });
    dialog.addEventListener('click', e => { if (pressedOutside && e.target === dialog) dialog.close(); });
    $('patchNotes').textContent = VERSION;
    $('patchNotes').setAttribute('aria-label', `Version ${VERSION}, see patch notes`);
    applyConfig();

    const root = document.documentElement, isDark = () => root.dataset.theme !== 'light'; // dark unless the visitor has chosen light
    const label = () => $('themeToggle').setAttribute('aria-checked', String(isDark()));
    $('themeToggle').addEventListener('click', () => { root.dataset.theme = isDark() ? 'light' : 'dark'; try { localStorage.setItem('ubo_theme', root.dataset.theme); } catch (e) { /* private browsing */ } label(); });
    label();

    const choice = (document.cookie.match(/(?:^|;\s*)cookies_accepted=(true|false)/) || [])[1];
    if (choice === 'true') startAnalytics();
    banner(Boolean(GA_ID) && !choice);
    addEventListener('resize', () => banner(!$('cookie-banner').hidden));
    $('acceptCookies').addEventListener('click', () => { setCookie('true', 31536000); startAnalytics(); banner(false); });
    $('declineCookies').addEventListener('click', () => { setCookie('false', 31536000); clearAnalyticsCookies(); banner(false); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
