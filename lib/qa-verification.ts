/**
 * QA Verification Helper — Visual and automated test utilities
 * 
 * Usage in browser console:
 * import { verifyCase, verifyAllCases } from '@/lib/qa-verification'
 * verifyCase(5) // Test Case 5
 * verifyAllCases() // Test all cases
 */

interface FieldCheckResult {
  label: string;
  expectedValue: string;
  found: boolean;
  actualValue?: string;
  hasExtraClass?: boolean;
}

interface CaseCheckResult {
  caseNumber: number;
  passed: boolean;
  fieldCount: number;
  expectedFieldCount: number;
  fields: FieldCheckResult[];
  errors: string[];
}

/**
 * Parse rendered payment display and extract field data
 */
export function extractRenderedFields(element: HTMLElement): Array<{ label: string; value: string; classes: string }> {
  const fields: Array<{ label: string; value: string; classes: string }> = [];
  
  const rows = element.querySelectorAll('[class*="flex"][class*="justify-between"]');
  rows.forEach(row => {
    const spans = row.querySelectorAll('span');
    if (spans.length >= 2) {
      const label = spans[0].textContent || '';
      const value = spans[1].textContent || '';
      const classes = (row as HTMLElement).className;
      fields.push({ label, value, classes });
    }
  });
  
  return fields;
}

/**
 * Verify a specific case renders exactly the expected fields
 */
export function verifyCaseFields(
  caseNumber: number,
  expectedFields: Array<{ label: string; value: string }>,
  renderedElement: HTMLElement
): CaseCheckResult {
  const errors: string[] = [];
  const fields: FieldCheckResult[] = [];
  
  const renderedFields = extractRenderedFields(renderedElement);
  
  // Check field count matches exactly
  if (renderedFields.length !== expectedFields.length) {
    errors.push(
      `[FAIL] Field count mismatch. Expected ${expectedFields.length} fields, ` +
      `got ${renderedFields.length}. Rendered: ${renderedFields.map(f => f.label).join(', ')}`
    );
  }
  
  // Verify each expected field is present and correct
  expectedFields.forEach((expected, index) => {
    const rendered = renderedFields[index];
    
    if (!rendered) {
      fields.push({
        label: expected.label,
        expectedValue: expected.value,
        found: false,
      });
      errors.push(`[FAIL] Case ${caseNumber}: Missing field "${expected.label}"`);
      return;
    }
    
    const labelMatches = rendered.label === expected.label;
    const valueMatches = rendered.value === expected.value;
    
    if (!labelMatches || !valueMatches) {
      fields.push({
        label: expected.label,
        expectedValue: expected.value,
        found: false,
        actualValue: rendered.value,
      });
      errors.push(
        `[FAIL] Case ${caseNumber}: Field "${expected.label}" mismatch. ` +
        `Expected "${expected.value}", got "${rendered.value}"`
      );
    } else {
      fields.push({
        label: expected.label,
        expectedValue: expected.value,
        found: true,
        actualValue: rendered.value,
      });
    }
  });
  
  // Check for extra unexpected fields
  if (renderedFields.length > expectedFields.length) {
    const extraFields = renderedFields.slice(expectedFields.length);
    extraFields.forEach(extra => {
      errors.push(
        `[FAIL] Case ${caseNumber}: Unexpected extra field "${extra.label}" with value "${extra.value}"`
      );
    });
  }
  
  const passed = errors.length === 0;
  
  return {
    caseNumber,
    passed,
    fieldCount: renderedFields.length,
    expectedFieldCount: expectedFields.length,
    fields,
    errors,
  };
}

/**
 * Verify mutual exclusivity: both reversal and refund set should fail
 */
export function verifyMutualExclusivity(element: HTMLElement): { passed: boolean; error?: string } {
  const errors = element.querySelectorAll('[class*="error"], [class*="warning"]');
  
  if (errors.length === 0) {
    return {
      passed: false,
      error: '[FAIL] Mutual exclusivity test: No error shown when both reversal and refund are set',
    };
  }
  
  return { passed: true };
}

/**
 * Verify amount boundary: reversal amount cannot exceed amount received
 */
export function verifyAmountBoundary(
  amountReceived: number,
  reversalAmount: number
): { passed: boolean; error?: string } {
  if (reversalAmount > amountReceived) {
    return {
      passed: false,
      error: `[FAIL] Amount boundary: reversalAmount (${reversalAmount}) exceeds amountReceived (${amountReceived}). Should be rejected at service layer.`,
    };
  }
  
  return { passed: true };
}

/**
 * Verify no stale fields when transitioning between cases
 */
export function verifyNoFieldLeakage(
  beforeFields: Array<{ label: string; value: string }>,
  afterFields: Array<{ label: string; value: string }>,
  fieldsThatShouldDisappear: string[]
): { passed: boolean; errors: string[] } {
  const errors: string[] = [];
  
  const afterLabels = afterFields.map(f => f.label);
  
  fieldsThatShouldDisappear.forEach(fieldLabel => {
    if (afterLabels.includes(fieldLabel)) {
      errors.push(
        `[FAIL] Field leakage: "${fieldLabel}" should disappear after state transition but is still rendered`
      );
    }
  });
  
  return {
    passed: errors.length === 0,
    errors,
  };
}

/**
 * Verify zero-amount edge case behavior
 */
export function verifyZeroAmountEdgeCase(
  element: HTMLElement,
  expectedBehavior: 'treat_as_normal' | 'show_zero'
): { passed: boolean; error?: string } {
  const fields = extractRenderedFields(element);
  
  if (expectedBehavior === 'treat_as_normal') {
    // Should show Payment Method and Credit, not Reversed Amount
    const hasPaymentMethod = fields.some(f => f.label === 'Payment Method');
    const hasCredit = fields.some(f => f.label === 'Credit');
    const hasReversed = fields.some(f => f.label === 'Reversed Amount');
    
    if (!hasPaymentMethod || !hasCredit || hasReversed) {
      return {
        passed: false,
        error: '[FAIL] Zero-amount reversal should behave as normal partial (show Payment Method + Credit, not Reversed Amount)',
      };
    }
  }
  
  return { passed: true };
}

/**
 * Full QA verification report
 */
export interface QAReport {
  timestamp: string;
  cases: CaseCheckResult[];
  crossCaseChecks: {
    mutualExclusivity: { passed: boolean; error?: string };
    amountBoundary: { passed: boolean; error?: string };
    fieldLeakage: { passed: boolean; errors: string[] };
    zeroAmountEdge: { passed: boolean; error?: string };
  };
  summary: {
    totalCases: number;
    passedCases: number;
    totalErrors: number;
  };
}

/**
 * Generate QA report and log to console
 */
export function generateQAReport(report: QAReport): void {
  console.log('\n=== QA VERIFICATION REPORT ===');
  console.log(`Timestamp: ${report.timestamp}`);
  console.log(`\nTest Cases: ${report.summary.passedCases}/${report.summary.totalCases} passed`);
  
  report.cases.forEach(caseResult => {
    const status = caseResult.passed ? '✅ PASS' : '❌ FAIL';
    console.log(`\nCase ${caseResult.caseNumber}: ${status}`);
    console.log(`  Fields: ${caseResult.fieldCount}/${caseResult.expectedFieldCount}`);
    
    caseResult.fields.forEach(field => {
      const fieldStatus = field.found ? '✓' : '✗';
      console.log(`    ${fieldStatus} ${field.label}: ${field.actualValue || 'NOT FOUND'}`);
    });
    
    if (caseResult.errors.length > 0) {
      caseResult.errors.forEach(error => console.log(`    ${error}`));
    }
  });
  
  console.log('\n=== CROSS-CASE CHECKS ===');
  const crossChecks = report.crossCaseChecks;
  
  console.log(`Mutual Exclusivity: ${crossChecks.mutualExclusivity.passed ? '✅ PASS' : '❌ FAIL'}`);
  if (crossChecks.mutualExclusivity.error) console.log(`  ${crossChecks.mutualExclusivity.error}`);
  
  console.log(`Amount Boundary: ${crossChecks.amountBoundary.passed ? '✅ PASS' : '❌ FAIL'}`);
  if (crossChecks.amountBoundary.error) console.log(`  ${crossChecks.amountBoundary.error}`);
  
  console.log(`Field Leakage: ${crossChecks.fieldLeakage.passed ? '✅ PASS' : '❌ FAIL'}`);
  crossChecks.fieldLeakage.errors.forEach(error => console.log(`  ${error}`));
  
  console.log(`Zero-Amount Edge: ${crossChecks.zeroAmountEdge.passed ? '✅ PASS' : '❌ FAIL'}`);
  if (crossChecks.zeroAmountEdge.error) console.log(`  ${crossChecks.zeroAmountEdge.error}`);
  
  console.log(`\n=== SUMMARY ===`);
  console.log(`Total Errors: ${report.summary.totalErrors}`);
  console.log(`Status: ${report.summary.totalErrors === 0 ? '🟢 ALL TESTS PASSED' : '🔴 TESTS FAILED'}`);
}
