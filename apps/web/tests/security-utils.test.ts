import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { safeExternalUrl } from '../src/lib/workspaceData.js';
import { createOfflineAuthRecord, verifyOfflinePasskey } from '../src/lib/offlineCache.js';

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
});
