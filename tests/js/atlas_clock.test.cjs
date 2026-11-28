const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const source = readFileSync(path.join(__dirname, '../../web/atlas/i18n.js'));
const i18n = import('data:text/javascript;base64,' + source.toString('base64'));

test('the desk, quotes and radio check-ins share a local wall clock in summer and winter', async () => {
  const {localTime} = await i18n;
  const originalZone = process.env.TZ;
  try {
    process.env.TZ = 'Europe/Berlin';
    for (const [day, expected] of [['2026-07-10','18:26:44'],['2026-11-27','17:26:44']]) {
      const iso = day + 'T16:26:44.123Z';
      assert.equal(localTime(iso), expected);
      assert.equal(localTime(Date.parse(iso)), expected);
      assert.equal(localTime(day + ' 16:26:44.123000'), expected);
      assert.equal(localTime(day + 'T12:26:44-04:00'), expected);
    }
    process.env.TZ = 'America/New_York';
    assert.equal(localTime('2026-11-27T16:26:44Z'), '11:26:44');
    assert.equal(localTime('2026-11-27T05:01:02Z'), '00:01:02');
    for (const invalid of [null, undefined, NaN, '', 'not-a-date']) assert.equal(localTime(invalid), '');
  } finally {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  }
});
