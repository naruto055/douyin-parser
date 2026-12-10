const axios = require('axios');
const browserPool = require('./browserPool');
const cache = require('./cache');
const config = require('../config');
const { signWebUrl, uifidFromCookie } = require('./websign');

const HTTP_DETAIL_BASE_URL = 'https://www.douyin.com/aweme/v1/web/aweme/detail/';
// 短链缓存只保存短时间内的跳转结果，避免重复请求同一个分享短链。
const SHORT_URL_CACHE_PREFIX = 'short-url:';

/**
 * 从任意文本中提取第一个 URL，并优先返回抖音相关链接。
 *
 * @param {string} text 用户输入的原始文本
 * @returns {string | null} 提取到的 URL
 */
function extractUrlFromText(text) {
  if (!text) return null;

  const urlPattern = /(https?:\/\/[^\s]+)/g;
  const matches = text.match(urlPattern);

  if (matches && matches.length > 0) {
    for (const url of matches) {
      // 优先选取抖音域名，避免文本中存在多个链接时误用其他地址。
      if (url.includes('douyin.com') || url.includes('v.douyin.com')) {
        return url;
      }
    }
    // 若没有抖音域名，则退化为返回文本中第一个 URL。
    return matches[0];
  }
  return null;
}

/**
 * 从抖音不同格式的链接中提取视频或作品 ID。
 *
 * @param {string} url 抖音链接
 * @returns {string | null} 提取到的作品 ID
 */
function extractVideoId(url) {
  if (!url) return null;

  try {
    const parsedUrl = new URL(url);
    const queryKeys = ['aweme_id', 'video_id', 'item_id', 'item_ids'];

    for (const key of queryKeys) {
      const value = parsedUrl.searchParams.get(key);
      if (!value) {
        continue;
      }

      const match = value.match(/\d+/);
      if (match) {
        return match[0];
      }
    }

    const pathMatch = parsedUrl.pathname.match(/\/(?:video|note|share\/video)\/(\d+)/);
    if (pathMatch && pathMatch[1]) {
      return pathMatch[1];
    }
  } catch (e) {
    const patterns = [
      /\/(?:video|note|share\/video)\/(\d+)/,
      /[?&](?:aweme_id|video_id|item_id|item_ids)=(\d+)/
    ];

    for (const pattern of patterns) {
      const match = url.match(pattern);
      if (match && match[1]) {
        return match[1];
      }
    }
  }

  return null;
}

/**
 * 组装 HTTP detail 快速路径请求地址。
 *
 * @param {string} awemeId 作品 ID
 * @returns {string} 可直接请求的详情接口地址
 */
function buildHttpDetailUrl(awemeId) {
  const detailUrl = new URL(HTTP_DETAIL_BASE_URL);
  detailUrl.searchParams.set('aweme_id', awemeId);
  detailUrl.searchParams.set('aid', '6383');
  detailUrl.searchParams.set('version_code', '170400');
  detailUrl.searchParams.set('device_platform', 'webapp');
  detailUrl.searchParams.set('os', 'windows');
  detailUrl.searchParams.set('browser_language', 'zh-CN');
  detailUrl.searchParams.set('browser_platform', 'Win32');
  detailUrl.searchParams.set('browser_name', 'Chrome');
  detailUrl.searchParams.set('browser_version', '120.0.0.0');
  return detailUrl.toString();
}

/**
 * 获取抖音作品详情并保留上游原始字段
 * @param {string} awemeId 十进制字符串作品 ID
 * @returns {Promise<object|null>} 作品详情，接口未返回有效详情时返回 null
 */
async function getVideoDetail(awemeId) {
  if (typeof awemeId !== 'string' || !/^\d+$/.test(awemeId)) {
    throw new TypeError('作品 ID 必须是十进制字符串');
  }

  const url = buildHttpDetailUrl(awemeId);
  const sessionCookie = config.douyin.userDataDir
    ? await browserPool.getSessionCookieHeader(url).catch(() => '')
    : '';
  const cookie = sessionCookie || config.douyin.cookie;
  const uifid = uifidFromCookie(cookie);
  const unsignedUrl = uifid ? (() => {
    const parsed = new URL(url);
    parsed.searchParams.set('uifid', uifid);
    return parsed.toString();
  })() : url;
  const signedUrl = uifid ? signWebUrl(unsignedUrl, {
    uifid,
    verifyFp: (() => {
      const match = cookie.match(/(?:^|;\s*)s_v_web_id=([^;]*)/);
      return match ? match[1].trim() : '';
    })()
  }) : url;
  // 只记录排查所需的元数据，避免账号凭据和签名参数进入日志
  console.log('[douyin-http-detail] request:', {
    awemeId,
    cookieSource: sessionCookie ? 'browser' : cookie ? 'configured' : 'none',
    signed: Boolean(uifid)
  });
  const response = await axios.get(signedUrl, {
    timeout: config.httpDetail.timeoutMs,
    // 登录 Cookie 只随固定的 HTTPS 抖音详情请求发送
    maxRedirects: 0,
    responseType: 'json',
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(uifid ? { uifid } : {}),
      Accept: 'application/json, text/plain, */*',
      Referer: `https://www.douyin.com/video/${awemeId}`,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'
    }
  }).catch((error) => {
    console.log('[douyin-http-detail] request failed:', {
      awemeId,
      httpStatus: typeof error.response?.status === 'number' ? error.response.status : null,
      timedOut: error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT'
    });
    if (!cookie) throw error;
    // Axios 错误携带请求头，避免账号 Cookie 随错误传给调用方
    throw new Error('抖音作品详情 HTTP 请求失败');
  });
  const data = response?.data;
  console.log('[douyin-http-detail] response:', {
    awemeId,
    httpStatus: response?.status ?? null,
    upstreamStatus: typeof data?.status_code === 'number' ? data.status_code : null,
    hasDetail: Boolean(data?.aweme_detail)
  });
  return data?.status_code === 0 ? data.aweme_detail || null : null;
}

/**
 * 判断输入链接是否需要执行跳转解析。
 *
 * @param {string} url 待判断 URL
 * @returns {boolean} 是否需要解析跳转
 */
function shouldResolveShortUrl(url) {
  if (!url || extractVideoId(url)) {
    return false;
  }

  try {
    const hostname = new URL(url).hostname;
    return hostname === 'v.douyin.com' || hostname.endsWith('.douyin.com');
  } catch (error) {
    return false;
  }
}

/**
 * 日志中仅保留 URL 定位信息，避免输出签名 query。
 *
 * @param {string} url 原始 URL
 * @returns {string} 脱敏后的 URL
 */
function sanitizeUrlForLog(url) {
  try {
    const parsedUrl = new URL(url);
    return `${parsedUrl.origin}${parsedUrl.pathname}`;
  } catch (error) {
    return '[invalid-url]';
  }
}

/**
 * 将跳转后的分享页规范化为更适合 Puppeteer 访问的抖音 Web 视频页。
 *
 * @param {string} url 解析跳转后的页面地址
 * @returns {string} 规范化后的页面地址
 */
function normalizeDouyinPageUrl(url) {
  const videoId = extractVideoId(url);
  if (!videoId) {
    return url;
  }

  try {
    const hostname = new URL(url).hostname;
    if (hostname === 'www.iesdouyin.com' || hostname === 'iesdouyin.com') {
      return `https://www.douyin.com/video/${videoId}`;
    }
  } catch (error) {
    return url;
  }

  return url;
}

/**
 * 解析抖音短链接的真实跳转地址。
 *
 * @param {string} url 原始短链接
 * @returns {Promise<string>} 最终跳转后的真实地址
 */
async function resolveShortUrl(url) {
  if (!shouldResolveShortUrl(url)) {
    return url;
  }

  const cacheKey = `${SHORT_URL_CACHE_PREFIX}${url}`;
  // 同一个短链在短时间内重复解析时，直接复用跳转结果。
  const cachedUrl = cache.get(cacheKey);
  if (cachedUrl) {
    return cachedUrl;
  }

  try {
    const response = await axios.head(url, {
      maxRedirects: 5,
      timeout: 4000
    });
    const resolvedUrl = response.request.res.responseUrl || url;
    if (resolvedUrl !== url) {
      cache.set(cacheKey, resolvedUrl, config.shortUrlCacheTTL);
    }
    return resolvedUrl;
  } catch (error) {
    // 某些服务端会拒绝 HEAD 请求，但仍会在响应头中带上跳转地址。
    if (error.response && error.response.headers && error.response.headers.location) {
      const resolvedUrl = error.response.headers.location;
      if (resolvedUrl !== url) {
        cache.set(cacheKey, resolvedUrl, config.shortUrlCacheTTL);
      }
      return resolvedUrl;
    }

    try {
      const response = await axios.get(url, {
        maxRedirects: 5,
        timeout: 4000
      });
      const resolvedUrl = response.request.res.responseUrl || url;
      if (resolvedUrl !== url) {
        cache.set(cacheKey, resolvedUrl, config.shortUrlCacheTTL);
      }
      return resolvedUrl;
    } catch (getError) {
      console.log('Could not resolve short URL, using original:', sanitizeUrlForLog(url));
      return url;
    }
  }
}

module.exports = {
  getVideoDetail,
  resolveShortUrl,
  shouldResolveShortUrl,
  extractUrlFromText,
  extractVideoId,
  sanitizeUrlForLog,
  normalizeDouyinPageUrl
};
