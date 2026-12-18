import { describe, expect, it } from 'vitest';
import { checkLicense, dayOf, fromBase32, importPublicKey, machineCode, signLicense, toBase32 } from './license';

const CURVE = { name: 'ECDSA', namedCurve: 'P-256' };
const pair = await crypto.subtle.generateKey(CURVE, true, ['sign', 'verify']);
const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
const key = await importPublicKey({ kty, crv, x, y });
const device = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 250]);
const other = Uint8Array.from([9, 9, 9, 9, 9, 9, 9, 9, 9, 9]);
const today = dayOf(Date.UTC(2026, 11, 18));

describe('machine codes', () => {
  it('read back what they show, also typed with O for 0 and I for 1', () => {
    const code = machineCode(device);
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(fromBase32(code)).toEqual(device);
    expect(fromBase32(code.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'i'))).toEqual(device);
    expect(toBase32(fromBase32(toBase32(other))!)).toBe(toBase32(other));
    expect(fromBase32('ABCU')).toBeNull();
  });
});

describe('activation codes', () => {
  it('let the device it was made for in, with its name and end date', async () => {
    const code = await signLicense({ device, lastDay: today + 30, madeDay: today, name: 'Studio Ánh Dương' }, pair.privateKey);
    const result = await checkLicense(`  ${code.slice(0, 40)}\n${code.slice(40)} `, device, today, key);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.license.name).toBe('Studio Ánh Dương');
      expect(result.license.lastDay).toBe(today + 30);
    }
    const forever = await signLicense({ device, lastDay: null, madeDay: today, name: '' }, pair.privateKey);
    expect(await checkLicense(forever, device, today + 5000, key)).toMatchObject({ ok: true, license: { lastDay: null } });
  });

  it('keep out other devices, old codes and anything changed or made with another key', async () => {
    const code = await signLicense({ device, lastDay: today, madeDay: today, name: 'A' }, pair.privateKey);
    expect(await checkLicense(code, device, today, key)).toMatchObject({ ok: true });
    expect(await checkLicense(code, device, today + 1, key)).toMatchObject({ ok: false, reason: 'expired' });
    expect(await checkLicense(code, other, today, key)).toMatchObject({ ok: false, reason: 'device' });

    // The device and the date are what someone would try to change.
    const body = code.slice(5);
    const flipped = body.slice(0, 6) + (body[6] === 'A' ? 'B' : 'A') + body.slice(7);
    expect((await checkLicense(`KVP1.${flipped}`, device, today, key)).ok).toBe(false);

    const stranger = await crypto.subtle.generateKey(CURVE, true, ['sign', 'verify']);
    const forged = await signLicense({ device, lastDay: null, madeDay: today, name: '' }, stranger.privateKey);
    expect(await checkLicense(forged, device, today, key)).toMatchObject({ ok: false, reason: 'signature' });

    for (const junk of ['', 'hello', 'KVP1.', 'KVP1.!!!', `KVP1.${'A'.repeat(40)}`])
      expect(await checkLicense(junk, device, today, key)).toMatchObject({ ok: false, reason: 'format' });
  });
});
