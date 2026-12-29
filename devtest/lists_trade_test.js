const fs = require('fs'), vm = require('vm');
const parts = [6, 5, 4, 3, 2, 1].map(n => [`X-Men '92 (2015) TPB (Part ${n})`, `/reader/17463/${121140 + n}`]);
const PAGES = { x92: parts, ff98: [...Array(70).keys()].map(i => [`Fantastic Four (1998) #${i + 1}`, `/r/98/${i + 1}`]),
  mixed: [['Saga #1', '/r/s/1'], ['Saga Vol. 1 TPB', '/r/s/t1']] };
const queued = [];
const ctx = { console, Date, Math, JSON, Object, Array, Set, Map, String, RegExp, Number, setTimeout, clearTimeout, screens: {}, act: {}, acts: {}, on: {}, LB: { on() {} }, document: { addEventListener() {} }, window: { innerWidth: 400 },
  Native: { load: () => '{}', save() {}, comicsIn: () => '[]' }, stack: [], R: null, render() {}, toast() {}, RULES: { get: () => ({ batcave: {} }) },
  bcSeriesLinks: async url => ({ links: PAGES[url] }), bcSearch: async () => [], queue: (S, xs) => queued.push(...xs) };
vm.createContext(ctx);
const sc = fs.readFileSync('./assets/scraper.js', 'utf8');
vm.runInContext(sc.slice(sc.indexOf('const normNum ='), sc.indexOf('const PART =')).replace(/^const /gm, 'var '), ctx);
vm.runInContext(sc.match(/^const fileSafe = .*$/m)[0].replace('const ', 'var '), ctx);
vm.runInContext(fs.readFileSync('./assets/lists.js', 'utf8') + '\nthis.LISTS = LISTS;', ctx);
const { LISTS } = ctx;
let ok = 0, n = 0; const check = (t, c) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + t); ok += !!c; };
(async () => {
  const C = LISTS.cand;
  const g = { name: "X-Men '92", title: "X-Men '92", count: 4, first_year: 2015, include: true, status: 'confirmed', match: { title: "X-Men '92 (2015)", name: "X-Men '92", year: 2015, url: 'x92' } };
  g.candidates = [C({ title: "X-Men '92 (2015)", url: 'x92' })]; g.candidates.forEach(c => c.score = LISTS.scoreCand(g, c));
  const ff = { name: 'Fantastic Four', title: 'Fantastic Four', count: 2, first_year: 2003, include: true, status: 'matched', match: { title: 'Fantastic Four (1998)', url: 'ff98', year: 1998 }, candidates: [C({ title: 'Fantastic Four (1998)', url: 'ff98' })] };
  const p = { name: 'Test list', items: [
    { pos: 1, series: 'Fantastic Four', num: '60', title: 'Fantastic Four #60', date: '1000' },
    ...[1, 2, 3, 4].map(k => ({ pos: k + 1, series: "X-Men '92", num: String(k), title: `X-Men '92 #${k}`, date: '1000' })),
    { pos: 6, series: 'Fantastic Four', num: '61', title: 'Fantastic Four #61', date: '1000' }], groups: { "X-Men '92": g, 'Fantastic Four': ff } };
  LISTS.plans()[p.name] = p;
  await LISTS.verify(p, g); await LISTS.verify(p, ff);
  check("X-Men '92: found as its trade, all 4 covered", g.trade && g.trade.length === 1 && g.found + '' === '4,4' && !g.missing.length);
  check('the 6 parts are in order', g.trade[0].hrefs.join() === [1, 2, 3, 4, 5, 6].map(k => `/reader/17463/${121140 + k}`).join() && g.trade[0].parts === 6);
  check('a series with issues is unchanged', !ff.trade && ff.found + '' === '2,2');
  check('a series with issues and a trade is not trades-only', LISTS.tradesOnly({ entries: [{ title: 'Saga #1', explicit: true }, { title: 'Saga Vol. 1 TPB', explicit: false }] }) === null);
  await LISTS.download(p);
  const tr = queued.filter(x => x.kind === 'trade'), is = queued.filter(x => x.kind === 'issue');
  check('downloads the trade once, numbered where the series starts', tr.length === 1 && tr[0].file === "0002 - X-Men '92 (2015) TPB" && tr[0].hrefs.length === 6);
  check('and the other issues as before', is.map(x => x.file).join('|') === 'Fantastic Four #60|Fantastic Four #61'.split('|').map((t, i) => `000${i ? 6 : 1} - ${t}`).join('|'));
  console.log(ok + ' of ' + n);
})().catch(e => console.log('ERR', e));
