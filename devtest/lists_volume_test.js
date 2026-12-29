// "Avengers Vol. 4" (2012) is Avengers (2010) on Batcave, not The Avengers (1963-2012), which also has a #25.
const fs = require('fs'), vm = require('vm');
const n = (t, ns) => ns.map(k => [`${t} Issue #${k}`, `/r/${t.replace(/\W/g, '')}/${k}`]);
const PAGES = { a63: n('The Avengers (1963)', [...Array(402).keys()].map(i => i + 1)), a10: n('Avengers (2010)', [...[...Array(34).keys()].map(i => i + 1), '24.1']) };
const SEARCH = { 'Avengers 2012': [['The Avengers (1963-2012)', 'a63'], ['Avengers Vs. X-Men (2012)', 'avx']], 'Avengers 2010': [['New Avengers (2010-2012)', 'na'], ['Avengers (2010)', 'a10']] };
const asked = [];
const ctx = { console, Date, Math, JSON, Object, Array, Set, Map, String, RegExp, Number, setTimeout, clearTimeout, screens: {}, act: {}, LB: { on() {} }, document: { addEventListener() {} }, window: { innerWidth: 400 },
  Native: { load: () => '{}', save() {}, comicsIn: () => '[]' }, stack: [], R: null, render() {}, toast() {}, RULES: { get: () => ({ batcave: {} }) },
  bcSeriesLinks: async url => ({ links: PAGES[url] || [] }), bcSearch: async q => { asked.push(q); return (SEARCH[q] || []).map(([title, url]) => ({ title, url })); } };
vm.createContext(ctx);
const sc = fs.readFileSync('./assets/scraper.js', 'utf8');
vm.runInContext(sc.slice(sc.indexOf('const normNum ='), sc.indexOf('const PART =')).replace(/^const /gm, 'var '), ctx);
vm.runInContext(sc.match(/^const fileSafe = .*$/m)[0].replace('const ', 'var '), ctx);
vm.runInContext(fs.readFileSync('./assets/lists.js', 'utf8') + '\nthis.LISTS = LISTS;', ctx);
const { LISTS } = ctx;
let ok = 0, k = 0; const check = (t, c) => { k++; console.log((c ? 'PASS ' : 'FAIL ') + t); ok += !!c; };
(async () => {
  const nums = ['24.1', '25', '26', '27', '28', '29', '30'];
  // as a saved list really has it: searched as "Avengers", shown as "Avengers Vol. 4", and already (wrongly) matched
  const g = { name: 'Avengers Vol. 4', title: 'Avengers', count: 7, first_year: 2012, last_year: 2012, include: true, status: 'matched', found: [6, 7],
    match: { title: 'The Avengers (1963-2012)', name: 'The Avengers', year: 1963, url: 'a63' } };
  const p = { name: 'L', items: nums.map((x, i) => ({ pos: i + 1, series: g.name, num: x, title: `Avengers Vol. 4 #${x}`, date: '1000' })), groups: { [g.name]: g } };
  LISTS.plans()[p.name] = p;
  check('searches the bare name with earlier years', LISTS.queries(g).slice(0, 5).join('|') === 'Avengers 2012|Avengers 2011|Avengers 2010|Avengers 2009|Avengers');
  await LISTS.findAll(p);
  check('picks Avengers (2010), not The Avengers (1963-2012)', g.match && g.match.url === 'a10');
  check('with all 7 issues, #24.1 too', g.found + '' === '7,7');
  const plain = { name: 'Avengers', title: 'Avengers', first_year: 2012 };
  check('a name without a volume searches as before', !LISTS.queries(plain).includes('Avengers 2010') && LISTS.queries(plain).must === 0);
  console.log(ok + ' of ' + k);
})().catch(e => console.log('ERR', e));
