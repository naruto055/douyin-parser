const crypto = require('node:crypto');

const SECSDK_SALT = 'A96D855A08C0A9707F8BEF0D9A527E4E';
const SIGNATURE_PARAM = 'x-secsdk-web-signature';

/**
 * 从 Cookie 请求头中读取网页签名所需的字段
 * @param {string} cookieHeader Cookie 请求头
 * @returns {Record<string, string>} Cookie 键值
 */
function parseCookies(cookieHeader = '') {
  return Object.fromEntries(cookieHeader.split(';').map((part) => {
    const index = part.indexOf('=');
    return index < 0 ? ['', ''] : [part.slice(0, index).trim(), part.slice(index + 1).trim()];
  }).filter(([key]) => key));
}

/**
 * 计算 x-secsdk-web-signature
 * @param {string} uifid UIFID 或 UIFID_TEMP
 * @param {string|number} timestamp Unix 秒级时间戳
 * @param {string} query 签名前的完整查询串
 * @returns {string} MD5 十六进制签名
 */
function webSignature(uifid, timestamp, query) {
  return crypto.createHash('md5')
    .update(`${uifid}_${timestamp}_${SECSDK_SALT}_${query}`, 'utf8')
    .digest('hex');
}

function encodeQueryValue(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * 按网页端规则为已有查询串追加签名参数
 * @param {string} url 原始 URL
 * @param {{uifid: string, verifyFp?: string, timestamp?: number}} options 签名参数
 * @returns {string} 签名后的 URL
 */
function signWebUrl(url, { uifid, verifyFp = '', timestamp = Math.floor(Date.now() / 1000) }) {
  const extras = [];
  if (verifyFp) {
    const encodedFp = encodeQueryValue(verifyFp);
    extras.push(`verifyFp=${encodedFp}`, `fp=${encodedFp}`);
  }
  const ts = String(timestamp);
  extras.push(`timestamp=${ts}`);
  const separator = url.includes('?') ? (url.endsWith('?') || url.endsWith('&') ? '' : '&') : '?';
  const unsigned = `${url}${separator}${extras.join('&')}`;
  const query = unsigned.split('?', 2)[1];
  return `${unsigned}&${SIGNATURE_PARAM}=${webSignature(uifid, ts, query)}`;
}

/**
 * 从 Cookie 中选择 UIFID_TEMP，缺失时回退到 UIFID
 * @param {string} cookieHeader Cookie 请求头
 * @returns {string} UIFID
 */
function uifidFromCookie(cookieHeader) {
  const cookies = parseCookies(cookieHeader);
  return (cookies.UIFID_TEMP || cookies.UIFID || '').trim();
}

module.exports = { SECSDK_SALT, SIGNATURE_PARAM, parseCookies, webSignature, signWebUrl, uifidFromCookie };
