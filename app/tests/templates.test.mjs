const { parsePaste, nextLocations, readingStatus } = await import('../src/reports/templates.ts');
const eq = (a, b, n) => { const ok = JSON.stringify(a) === JSON.stringify(b); console.log(ok ? 'PASS' : 'FAIL', n, ok ? '' : JSON.stringify(a)); if (!ok) process.exitCode = 1; };
eq(nextLocations('A9', 3), ['A10','A11','A12'], 'next after A9');
eq(nextLocations('TML-07', 2), ['TML-08','TML-09'], 'zero padded');
eq(nextLocations(null, 2), ['P1','P2'], 'empty start');
eq(nextLocations('North', 1), ['North-1'], 'no number');
eq(parsePaste('A1\t11.9\nA2\t10,2\tpitting\nA3\tNo access'), [{location:'A1',value:11.9,comment:null},{location:'A2',value:10.2,comment:'pitting'},{location:'A3',value:null,comment:'No access'}], 'tab paste incl. comma decimal');
eq(parsePaste('11.9\n12.0\n'), [{location:null,value:11.9,comment:null},{location:null,value:12,comment:null}], 'values only');
eq(readingStatus(10.4, 12, 10.5), 'below_min', 'below min');
eq(readingStatus(11, 12, 10.5), 'below_nominal', 'below nominal');
eq(readingStatus(12.1, 12, 10.5), 'ok', 'ok');
eq(readingStatus(null, 12, 10.5), 'none', 'blank');
eq(parsePaste('12,4'), [{location:null,value:12.4,comment:null}], 'lone comma decimal');
eq(parsePaste('B1, 11.8'), [{location:'B1',value:11.8,comment:null}], 'csv comma');
eq(parsePaste('B2;10,9;thin'), [{location:'B2',value:10.9,comment:'thin'}], 'semicolon csv with comma decimal');
const { ruleHint, TEMPLATES } = await import('../src/reports/templates.ts');
const rules = [
  { template:'pt_results', key:'white_light', label:'White light', required:true, min_value:500, max_value:null, unit:'lx', when_key:'penetrant_type', when_value:'Colour contrast (visible)' },
  { template:'pt_results', key:'uv_intensity', label:'UV', required:true, min_value:1000, max_value:null, unit:'µW/cm²', when_key:'penetrant_type', when_value:'Fluorescent' },
  { template:'pt_results', key:'surface_temp', label:'Temp', required:true, min_value:10, max_value:50, unit:'°C', when_key:null, when_value:null },
];
eq(ruleHint(rules, 'surface_temp', { surface_temp: '8' }), { text: 'Required · 10–50 °C', bad: true }, 'temp below range flagged');
eq(ruleHint(rules, 'white_light', { penetrant_type: 'Fluorescent' }), { text: 'Not needed for this set-up', bad: false }, 'conditional rule off');
eq(ruleHint(rules, 'uv_intensity', { penetrant_type: 'Fluorescent', uv_intensity: '1200' }).bad, false, 'UV ok');
const opt = (t, k) => TEMPLATES.find((x) => x.key === t).fields.find((f) => f.key === k).options;
eq(opt('mt_visible','magnetisation').includes('Yoke') && opt('mt_fluorescent','magnetisation').includes('Yoke'), true, 'MT lift-test condition matches an option');
// Every database rule must point at a real field in its app template (catches drift between SQL and app).
{
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  const allKeys = [...TEMPLATES.map((t) => t.key), 'mt_results', 'pt_results'].join('|');
  const pairs = [...sql.matchAll(new RegExp(`\\(\\s*'(${allKeys})',\\s*'([a-z_]+)'`, 'g'))].map((m) => [m[1], m[2]]);
  const RETIRED = ['mt_results', 'pt_results'];   // voided in migration 11
  const missing = pairs.filter(([t, k]) => !RETIRED.includes(t) && !k.startsWith('_') && !TEMPLATES.find((x) => x.key === t)?.fields.some((f) => f.key === k));
  eq(missing, [], `all ${pairs.length} database rules match a template field`);
  const tplKeys = TEMPLATES.map((t) => t.key).join('|');
  const conds = [...sql.matchAll(new RegExp(`\\(\\s*'(${tplKeys})',\\s*'([a-z_]+)',\\s*'[^']*',(?:\\s*(?:true|false),)?\\s*[^,()]+,\\s*[^,()]+,\\s*[^,()]+,\\s*'([a-z_]+)',\\s*'([^']+)'\\)`, 'g'))];
  const badOpt = conds.filter(([, t]) => !['mt_results', 'pt_results'].includes(t)).filter(([, t, , k, v]) => !TEMPLATES.find((x) => x.key === t)?.fields.find((f) => f.key === k)?.options?.includes(v));
  eq(badOpt.map((m) => m[0]), [], `all ${conds.length} conditional rules use a real option value`);
  // Every sub-technique has rules, and every results sheet has a result column.
  const ruled = new Set(pairs.map(([t]) => t));
  eq(TEMPLATES.filter((t) => !ruled.has(t.key)).map((t) => t.key), [], 'every sub-technique has default rules');
  eq(TEMPLATES.filter((t) => t.kind === 'results' && !t.columns.some((c) => c.key === 'result')).map((t) => t.key), [], 'every results sheet has a result column');
  for (const key of ['ut_weld', 'et_surface', 'mfl_floor']) eq(!!TEMPLATES.find((t) => t.key === key)?.columns.some((c) => c.key === 'result'), true, `${key} has a result column`);
}
