const { itemSummary, applyDetail, NPS_OD } = await import('../src/reports/items.ts');
const eq = (a, b, n) => { const ok = JSON.stringify(a) === JSON.stringify(b); console.log(ok ? 'PASS' : 'FAIL', n, ok ? '' : JSON.stringify(a)); if (!ok) process.exitCode = 1; };
eq(itemSummary({ item_type: 'weld', joint: 'Butt', form: 'Pipe', nps: '6"', schedule: '40', od: 168.3, wt: 7.11, welder: 'W12', wps: 'WPS-012', weld_date: '2026-12-12' }),
   'Butt weld · 6" Sch 40 (168.3 × 7.11) · Welder W12 · WPS-012 · welded 12/12/2026', 'pipe butt weld summary');
eq(itemSummary({ item_type: 'weld', joint: 'Fillet', form: 'Plate', thickness: 12 }), 'Fillet weld · 12 mm plate', 'plate fillet weld');
eq(itemSummary({ item_type: 'bolt', qty: 8, bolt_size: 'M24', bolt_length: 90, bolt_grade: '8.8' }), '8 × M24 × 90 gr 8.8', 'bolts');
eq(itemSummary({ item_type: 'area', area_ref: 'Column C4 north flange', extent: '300 × 300 mm' }), 'Column C4 north flange · 300 × 300 mm', 'area');
eq(itemSummary({ item_type: 'pipe', nps: '2"', od: 60.3 }), 'Pipe · 2" (OD 60.3)', 'pipe without schedule');
eq(itemSummary({ result: 'Accept' }), '', 'no item type → no summary');
eq(applyDetail({ item_type: 'weld' }, 'nps', '6"').od, 168.3, 'NPS fills OD');
eq(NPS_OD['24"'], 610, '24" OD');
eq(applyDetail({ item_type: 'weld', welder: 'W1', nps: '6"', od: 168.3, result: 'Accept', item: 'J1' }, 'item_type', 'bolt'),
   { item_type: 'bolt', result: 'Accept', item: 'J1' }, 'switching type drops other details, keeps results');
eq(applyDetail({ item_type: 'weld', wps: 'X' }, 'wps', ''), { item_type: 'weld' }, 'blank clears');
