const fs = require('fs'), vm = require('vm');
const PAGES = {
  u98: [...Array(70).keys()].map(i => [`Fantastic Four (1998) #${i + 1}`, `/r/98/${i + 1}`]),
  u61: [...[...Array(416).keys()].map(i => i + 1), ...[...Array(160).keys()].map(i => i + 429)].map(n => [`Fantastic Four (1961) #${n}`, `/r/61/${n}`]),
};
const searched = [];
const ctx = { console, Date, Math, JSON, Object, Array, Set, String, RegExp, Number, setTimeout, clearTimeout,
  screens: {}, act: {}, acts: {}, on: {}, LB: { on() {} }, document: { addEventListener() {} }, window: {}, Native: { load: () => '{}', save() {} }, stack: [], R: null, render() {}, RULES: { get: () => ({ batcave: {} }) },
  bcSeriesLinks: async url => ({ links: PAGES[url] }),
  bcSearch: async (q) => { searched.push(q); return [{ title: 'Fantastic Four (1961 - 1996)', url: 'u61' }]; } };
vm.createContext(ctx);
const sc = fs.readFileSync('./assets/scraper.js', 'utf8');
vm.runInContext(sc.slice(sc.indexOf('const normNum ='), sc.indexOf('const PART =')).replace(/^const /gm, 'var '), ctx);
vm.runInContext(fs.readFileSync('./assets/lists.js', 'utf8') + '\nthis.LISTS = LISTS;', ctx);
const { LISTS } = ctx;
async function run(nums, with61) {
  const C = LISTS.cand, g = { name: 'Fantastic Four (1998)', title: 'Fantastic Four', count: nums.length, first_year: 2003, include: true, status: 'matched',
    match: { title: 'Fantastic Four (1998)', name: 'Fantastic Four', year: 1998, url: 'u98' } };
  g.candidates = [C({ title: 'Fantastic Four (1998 - 2012)', url: 'u98' }), ...(with61 ? [C({ title: 'Fantastic Four (1961 - 1996)', url: 'u61' })] : [])];
  g.candidates.forEach(c => c.score = LISTS.scoreCand(g, c));
  const p = { items: nums.map((n, i) => ({ pos: i, series: g.name, num: String(n), title: `Fantastic Four #${n}`, date: '1000' })), groups: { [g.name]: g } };
  await LISTS.verify(p, g); return g;
}
let ok = 0; const check = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); ok += !!c; };
(async () => {
  const r = n => [...Array(n[1] - n[0]).keys()].map(i => i + n[0]);
  let g = await run(r([500, 532]), true);
  check('all legacy, 1961 in results: 32/32', g.found + '' === '32,32' && g.match.url === 'u61' && !g.extra.length && g.status === 'matched');
  searched.length = 0; g = await run(r([500, 532]), false);
  check('1961 not in results: searches, finds all', g.found + '' === '32,32' && g.match.url === 'u61' && searched.length === 1);
  g = await run([...r([60, 71]), ...r([500, 525])], true);
  check('Waid run 60-70 + 500-524: 36/36, stays on 1998', g.found + '' === '36,36' && g.match.url === 'u98' && g.extra[0].url === 'u61');
  g = await run(r([30, 40]), true);
  check('low numbers never from 1961', g.found + '' === '10,10' && !g.extra.length);
  console.log(ok + '/4');
})();
