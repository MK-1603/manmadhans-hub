import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { safeExternalUrl } from '../src/lib/workspaceData.js';
import { createOfflineAuthRecord, verifyOfflinePasskey, isStandalonePwa } from '../src/lib/offlineCache.js';
import { findManMadhanMemberByEmail } from '../src/lib/manmadhanMembers.js';

describe('Frontend Security Utilities', () => {
  it('sanitizes external URLs and blocks dangerous schemes', () => {
    assert.equal(safeExternalUrl(null), '#');
    assert.equal(safeExternalUrl(''), '#');
    assert.equal(safeExternalUrl('javascript:alert(1)'), '#');
    assert.equal(safeExternalUrl('javascript:123'), '#');
    assert.equal(safeExternalUrl('data:text/html,<script>alert(1)</script>'), '#');
    assert.equal(safeExternalUrl('file:///etc/passwd'), '#');
    assert.equal(safeExternalUrl('vbscript:msgbox(1)'), '#');

    assert.equal(safeExternalUrl('example.com/tool'), 'https://example.com/tool');
    assert.equal(safeExternalUrl('https://openai.com'), 'https://openai.com/');
    assert.equal(safeExternalUrl('http://tools.example.org:8080/app'), 'http://tools.example.org:8080/app');
  });

  it('derives salted PBKDF2 hashes for offline auth and rejects wrong passkeys', async () => {
    const rec = await createOfflineAuthRecord(
      'Member@Example.com',
      'StrongPasskey#2026',
      'jwt-token-placeholder',
      {
        id: '10',
        email: 'member@example.com',
        username: 'Member',
        role: 'member',
        mustChangePassword: false,
      }
    );

    assert.equal(rec.email, 'member@example.com');
    assert.equal(rec.salt.length, 32);
    assert.equal(rec.passkeyHash.length, 64);
    assert.notEqual(rec.passkeyHash, 'StrongPasskey#2026');

    assert.equal(await verifyOfflinePasskey('StrongPasskey#2026', rec), true);
    assert.equal(await verifyOfflinePasskey('WrongPasskey', rec), false);
    assert.equal(await verifyOfflinePasskey('StrongPasskey#2026', { ...rec, salt: '' }), false);
  });

  it('resolves ManMadhan Production member profile and roles by email', () => {
    const member = findManMadhanMemberByEmail('  SaiKrishnanMK1603@gmail.com ');
    assert.ok(member);
    assert.equal(member.manmadhan_id, 'MK1603');
    assert.equal(member.manmadhan_name, 'Regent Sai Krishnan');
    assert.equal(member.tier, 'Regent');
    assert.deepEqual(member.roles, ['CO-CEO', 'CO-Founder', 'Member', 'Manager']);
    assert.equal(findManMadhanMemberByEmail('unknown@example.com'), null);
  });

  it('disables offline PWA detection outside standalone browser window', () => {
    assert.equal(isStandalonePwa(), false);
  });
});
