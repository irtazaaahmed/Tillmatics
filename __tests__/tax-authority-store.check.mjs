// Runnable check for the tax-authority register's identifier validation and
// attribution rules. These numbers end up on FBR/PRA/SRA filings, so a
// silently accepted malformed NTN or a mapping that survives as a ghost entry
// is a compliance defect, not a UI nit.
//   node --experimental-strip-types __tests__/tax-authority-store.check.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  NTN_PATTERN,
  STRN_PATTERN,
  setRegistration,
  setTaxMapping,
  getTaxAuthorities,
} = await import('../lib/tax-authority-store.ts');

/* Identifier formats. */
assert.ok(NTN_PATTERN.test('1234567-8'), 'the printed 7-1 NTN is accepted');
assert.ok(NTN_PATTERN.test('1234567-89'), 'the 7-2 NTN variant is accepted');
assert.ok(!NTN_PATTERN.test('12345678'), 'an NTN without the hyphen is a typing slip');
assert.ok(!NTN_PATTERN.test('123456-78'), 'six root digits is not an NTN');
assert.ok(STRN_PATTERN.test('4213971-0901'), 'a hyphenated provincial PSTN passes');
assert.ok(STRN_PATTERN.test('AB123456'), 'an alphanumeric registration passes');
assert.ok(!STRN_PATTERN.test('ab'), 'two characters is not a registration number');

/* Registration save rules. */
assert.equal(setRegistration('fbr', ' 1234567-8 ', '4213971-0901').ok, true, 'surrounding spaces are the operator, not the number');
assert.equal(getTaxAuthorities().registrations.fbr.ntn, '1234567-8', 'the NTN is stored trimmed');
assert.equal(getTaxAuthorities().registrations.fbr.strn, '4213971-0901', 'the STRN is stored');
assert.equal(setRegistration('pra', '1234567-8', 'pstn-2024-lahore').ok, true, 'lowercase letters are normalised, not refused');
assert.equal(getTaxAuthorities().registrations.pra.strn, 'PSTN-2024-LAHORE', 'the normalised number is what gets stored');
assert.equal(setRegistration('pra', '12345678', '1234567-8901').ok, false, 'a malformed NTN never lands');
assert.equal(setRegistration('pra', '1234567-8', '').ok, false, 'a half-filled registration is refused');
assert.equal(setRegistration('sra', '123456-78', '1234567-8901').ok, false, 'six root digits never land either');
assert.equal(getTaxAuthorities().registrations.sra.ntn, '', 'refused saves leave the register untouched');
assert.equal(setRegistration('fbr', '', '').ok, false, 'a stored registration cannot be blanked');
assert.equal(getTaxAuthorities().registrations.fbr.ntn, '1234567-8', 'the refusal really protected the number');
assert.equal(setRegistration('sra', '', '').ok, true, 'saving nothing on a clean authority is a no-op, not an error');

/* Attribution mapping. */
setTaxMapping('GST', 'fbr');
assert.equal(getTaxAuthorities().taxMap.GST, 'fbr', 'a declared mapping is stored');
setTaxMapping('PST', 'sra');
assert.equal(getTaxAuthorities().taxMap.PST, 'sra', 'taxes map independently');
setTaxMapping('GST', null);
assert.equal('GST' in getTaxAuthorities().taxMap, false, 'unmapping removes the entry, it does not leave a ghost');
assert.equal(getTaxAuthorities().taxMap.PST, 'sra', 'unmapping one tax leaves the others');

console.log('tax-authority-store: all assertions passed');
