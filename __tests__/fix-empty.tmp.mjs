import fs from 'node:fs';
const SITES = [
  ['components/operations/order-lifecycle.tsx',859],['components/operations/live-orders.tsx',677],
  ['components/operations/refunds.tsx',579],['components/operations/register-shifts.tsx',612],
  ['components/operations/discounts.tsx',453],['components/operations/kot-print.tsx',415],
  ['components/staff/role-permissions.tsx',843],['components/staff/delegation-of-authority.tsx',483],
  ['components/catalog/combos.tsx',363],['components/staff/staff-management.tsx',2546],
  ['components/staff/staff-management.tsx',3882],['components/admin/audit-log.tsx',428],
  ['components/catalog/menu-engineering.tsx',276],['components/catalog/recipes.tsx',818],
  ['components/crm/crm-module.tsx',2185],['components/crm/crm-module.tsx',2929],
  ['components/crm/crm-module.tsx',3073],['components/admin/reservations-tab.tsx',420],
  ['components/finance/revenue-screen.tsx',823],['components/finance/taxes-screen.tsx',655],
];
// Skip a site if the file has changed shape since the audit (guard against blind edits).
const byFile = new Map();
for (const [f, ln] of SITES) { if (!byFile.has(f)) byFile.set(f, []); byFile.get(f).push(ln); }
let done = 0, skipped = [];
for (const [f, lines] of byFile) {
  const L = fs.readFileSync(f, 'utf8').split('\n');
  for (const ln of lines.sort((a,b)=>b-a)) {
    // find the td colSpan line at or above, and the <EmptyPanel line below it
    let td = -1;
    for (let i = ln - 1; i <= ln + 6 && i < L.length; i++) if (/<td[^>]*col[Ss]pan/.test(L[i])) { td = i; break; }
    if (td < 0) { skipped.push(f+':'+ln+' no td colSpan within 6 lines below'); continue; }
    let p = -1;
    for (let i = td; i <= td + 6 && i < L.length; i++) if (/<EmptyPanel\b/.test(L[i])) { p = i; break; }
    if (p < 0) { skipped.push(f+':'+ln+' no EmptyPanel under the td'); continue; }
    // read the whole element: attributes may span lines, ends at first `/>`
    let end = p;
    while (end < L.length && !/\/>/.test(L.slice(p, end + 1).join('\n'))) end++;
    const elem = L.slice(p, end + 1).join('\n');
    if (/\brow\b/.test(elem.split('title')[0])) { skipped.push(f+':'+ln+' already row'); continue; }
    // strip icon / hint / tone attributes
    let attrs = elem.replace(/^<EmptyPanel\b/, '').replace(/\/>\s*$/, '');
    attrs = attrs.replace(/\bicon=\{[^}]*\}\s*/g, '');
    attrs = attrs.replace(/\bhint=\{[\s\S]*?\}\s*/g, '');   // hint={ 'x' } or hint={ cond ? 'a' : 'b' } up to first }
    attrs = attrs.replace(/\bhint\s*=\s*\{[\s\S]*?\n\s*\}\s*/g, ''); // multi-line hint={ ... \n }
    attrs = attrs.replace(/\btone="[^"]*"\s*/g, '');
    const kept = attrs.replace(/\s+/g, ' ').trim();
    if (!/^title=/.test(kept)) { skipped.push(f+':'+ln+' unexpected attribute order: '+kept.slice(0,60)); continue; }
    if (/icon=|hint=|tone=/.test(kept)) { skipped.push(f+':'+ln+' leftover prop after strip: '+kept.slice(0,80)); continue; }
    const indent = L[p].match(/^\s*/)[0];
    const replacement = kept.includes('\n') || kept.length > 110
      ? indent + '<EmptyPanel row\n' + indent + '  ' + kept + '\n' + indent + '/>'
      : indent + '<EmptyPanel row ' + kept + ' />';
    L.splice(p, end - p + 1, replacement);
    const tdLine = L[td];
    L[td] = tdLine.replace(/className="[^"]*"/, 'className="px-3 py-0 align-middle"');
    done++;
  }
  fs.writeFileSync(f, L.join('\n'));
}
console.log('sites converted:', done, '| skipped:', skipped.length);
skipped.forEach(s => console.log('  SKIP ' + s));
