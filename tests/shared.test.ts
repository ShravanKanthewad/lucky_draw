// Unit tests for Edge Function helpers (Node runs TypeScript directly).
//   npm run test:shared
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMobile, normalizeVehicle, isValidVehicle, validateRegistration, isValidName } from '../supabase/functions/_shared/validation.ts';
import {
  buildFlowPayload,
  buildWinnerPayload,
  renderWinnerPreview,
  interpretSendResponse,
  mapDeliveryStatus,
  parseDeliveryReports,
  renderPreview,
  resolveSmsSettings,
} from '../supabase/functions/_shared/msg91.ts';

test('mobile normalisation', () => {
  assert.equal(normalizeMobile('+91 98765-43210'), '9876543210');
  assert.equal(normalizeMobile('09876543210'), '9876543210');
  assert.equal(normalizeMobile('9876543210'), '9876543210');
});

test('registration validation', () => {
  assert.deepEqual(validateRegistration({ name: ' Rahul  Patil ', mobile: '9876543210', vehicle_number: 'mh 12 ab 1234', fuel_type: 'Petrol' }), {
    ok: true,
    value: { name: 'Rahul Patil', mobile: '9876543210', vehicle: 'MH12AB1234', fuel: 'petrol' },
  });
  assert.deepEqual(validateRegistration({ name: 'Rahul', mobile: '9876543210', fuel_type: 'petrol' }), { ok: false, field: 'vehicle_number', code: 'INVALID_VEHICLE' });
  assert.equal(isValidName('राहुल पाटील'), true, 'Devanagari names are allowed');
  assert.equal(isValidName('R'), false);
  assert.equal(isValidName('<script>'), false);
  assert.equal(validateRegistration({ name: 'Rahul', mobile: '5876543210', fuel_type: 'petrol' }).ok, false);
  assert.equal(validateRegistration({ name: 'Rahul', mobile: '9876543210', vehicle_number: 'MH12AB1234', fuel_type: 'cng' }).ok, false);
});

test('vehicle number formats', () => {
  assert.equal(normalizeVehicle('mh-12 ab-1234'), 'MH12AB1234');
  for (const ok of ['MH12AB1234', 'DL3CAB1234', 'MH121234', 'KA01A1', '22BH1234AA', 'GJ5C123']) assert.equal(isValidVehicle(ok), true, ok);
  for (const bad of ['', 'MH12', '1234567', 'MH12AB12345', 'ABCDEFGH', '22BH12AA']) assert.equal(isValidVehicle(bad), false, bad);
});

const settings = resolveSmsSettings({ enabled: true, template_id: 'tmpl123', var_name: 'VAR1' });

test('MSG91 flow payload', () => {
  const p = buildFlowPayload(settings, '9876543210', { name: 'Rahul', fuel: 'Petrol', entry: 'PET-0001' });
  assert.deepEqual(p, {
    template_id: 'tmpl123',
    short_url: '0',
    recipients: [{ mobiles: '919876543210', VAR1: 'Rahul', fuel: 'Petrol', entry: 'PET-0001' }],
  });
  assert.match(renderPreview(settings, { name: 'Rahul', fuel: 'Petrol', entry: 'PET-0001' }), /Name: Rahul Fuel: Petrol Your Entry Number: PET-0001/);
});

test('MSG91 send response: accepted is "sent", never "delivered"', () => {
  assert.deepEqual(interpretSendResponse(200, { type: 'success', message: '3763646c' }), { status: 'sent', providerMessageId: '3763646c', error: null });
  assert.equal(interpretSendResponse(200, { type: 'error', message: 'Invalid authkey' }).status, 'failed');
  assert.equal(interpretSendResponse(401, 'Unauthorized').status, 'failed');
});

test('delivery report parsing', () => {
  assert.equal(mapDeliveryStatus('1'), 'delivered');
  assert.equal(mapDeliveryStatus('DELIVERED'), 'delivered');
  assert.equal(mapDeliveryStatus('Undelivered'), 'failed');
  assert.equal(mapDeliveryStatus('16'), 'failed');
  assert.equal(mapDeliveryStatus('SUBMITTED'), 'sent');

  // Legacy push format: form field `data` containing JSON.
  const legacy = { data: JSON.stringify([{ requestId: 'abc', userId: '1', report: [{ date: 'x', number: '919876543210', status: '1', desc: 'DELIVERED' }], senderId: 'SHRVAN' }]) };
  assert.deepEqual(parseDeliveryReports(legacy), [{ requestId: 'abc', mobile: '919876543210', status: 'delivered', rawStatus: 'DELIVERED' }]);

  // Flat JSON webhook format.
  assert.deepEqual(parseDeliveryReports({ requestId: 'r2', telNum: '919000000000', status: 'Failed' }), [
    { requestId: 'r2', mobile: '919000000000', status: 'failed', rawStatus: 'Failed' },
  ]);
  assert.deepEqual(parseDeliveryReports({ hello: 'world' }), []);
});

test('winner SMS payload uses the separate winner template', () => {
  const ws = resolveSmsSettings({ enabled: true, template_id: 't1', winner_template_id: 'w1' });
  const p = buildWinnerPayload(ws, '9876543210', { name: 'Rahul', entry: 'PET-0007', prize: '1st Prize - LED TV' });
  assert.deepEqual(p, {
    template_id: 'w1',
    short_url: '0',
    recipients: [{ mobiles: '919876543210', name: 'Rahul', entry: 'PET-0007', prize: '1st Prize - LED TV' }],
  });
  assert.match(renderWinnerPreview(ws, { name: 'Rahul', entry: 'PET-0007', prize: '1st Prize' }), /Congratulations Rahul! Your entry PET-0007 has WON 1st Prize/);
});
