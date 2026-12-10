const test = require('node:test');
const assert = require('node:assert/strict');

const { webSignature, signWebUrl, uifidFromCookie } = require('../utils/websign');

test('网页签名与 Python 实现保持一致', () => {
  assert.equal(
    webSignature('u1', '1700000000', 'a=1&b=2'),
    '638383bdc32142092475beefc3b706e0'
  );
});

test('网页签名追加 verifyFp、fp、timestamp 并将签名放在最后', () => {
  const url = signWebUrl(
    'https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=1&uifid=u1&a_bogus=ab/c=',
    { uifid: 'u1', verifyFp: 'verify_x', timestamp: 1700000000 }
  );
  assert.equal(
    url,
    'https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=1&uifid=u1&a_bogus=ab/c=&verifyFp=verify_x&fp=verify_x&timestamp=1700000000&x-secsdk-web-signature=dd403687ebbb03b0a035ec36758293d6'
  );
});

test('UIFID_TEMP 优先于 UIFID', () => {
  assert.equal(uifidFromCookie('UIFID=u; UIFID_TEMP=t'), 't');
});
