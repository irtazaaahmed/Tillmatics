// Run: node __tests__/cashier-print-source.check.mjs
// Guards the one-source rule behind the till's printing: the slip and the category
// tokens are the third cashier screen's own DOM, paid through a hidden iframe.
// It fails if a second hand-written layout grows back (that copy is what drifted —
// wrong business name, decimal prices, a token panel the screen never showed), or if
// a print path starts opening a window again.
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const printer = read('../components/cashier/direct-printer.ts');
const cashier = read('../components/cashier/cashier-screen.tsx');

const must = (label, ok) => {
  if (!ok) throw new Error(label);
};

must('printScreenNode is exported', /export async function printScreenNode/.test(printer));
must('the printed page is the live node, not a rebuild', printer.includes('node.outerHTML'));
must('the frame copies the page stylesheets so Tailwind resolves', /document\.styleSheets/.test(printer));
must('paper size is still driven by the detected width', /@page \{ size: \$\{widthMm\}mm auto/.test(printer));

// The drift that started this must not come back as a second layout.
for (const banned of ['BistroOS', 'TOKEN NUMBER', 'PICKUP TOKEN', 'buildReceiptHTML', 'buildCategoryTokenHTML']) {
  must(`direct-printer.ts must not contain "${banned}"`, !printer.includes(banned));
}

// No popup windows, ever: the hidden iframe is the only delivery mechanism here.
must('no window.open in the print module', !printer.includes('window.open'));
must('the hidden iframe carries the print frame', printer.includes('data-pos-print'));

// Both till buttons go through the node, and both nodes exist.
must('cashier imports printScreenNode', /import \{ printScreenNode/.test(cashier));
must('cashier no longer imports the deleted builders', !/directPrintReceipt|printCategoryTokens/.test(cashier));
must('receipt node is refed', cashier.includes('ref={receiptPrintRef}'));
must('token nodes are refed per printer and category', cashier.includes('tokenCardRefs.current[`${b.printer.id}|${cat}`] = el'));
must('Print Slip prints the receipt node', /printScreenNode\(receiptPrintRef\.current/.test(cashier));
must('Print Token prints each referenced token node',
  cashier.includes('const node = tokenCardRefs.current[`${batch.printer.id}|${cat}`]') &&
  /await printScreenNode\(node, `Token \$\{cat\}`/.test(cashier));

console.log('cashier-print-source: 16 source guards passed');
