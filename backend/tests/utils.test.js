const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const EventEmitter = require('node:events');
const axios = require('axios');

const config = require('../config');
const cache = require('../utils/cache');
const { sanitizeFilename } = require('../utils/stringUtil');
const { isDirectMediaUrl } = require('../utils/urlValidator');
const {
  parse,
  extractVideoInfo,
  normalizeDouyinPageUrl,
  resolveShortUrl,
  extractVideoId,
  shouldResolveShortUrl,
  sanitizeUrlForLog
} = require('../utils/douyinParser');
const browserPool = require('../utils/browserPool');
const thirdPartyAPI = require('../utils/thirdPartyAPI');
const { normalizeParseResult } = require('../utils/parseResultNormalizer');
const {
  executeTask,
  getQueueWaitMs,
  enableLightweightRequestInterception,
  waitForAwemeDetail,
  createPuppeteerDiagnostics
} = require('../utils/browserPool');

test('browserPool 详情接口 post-load 等待窗口应读取配置并提供默认值', () => {
  assert.equal(
    config.browserPool.postLoadDetailWaitMs,
    Number(process.env.POST_LOAD_DETAIL_WAIT_MS || 8000)
  );
});

test('getQueueWaitMs 应计算非负排队耗时并处理无效时间戳', () => {
  assert.equal(getQueueWaitMs(1000, 1450), 450);
  assert.equal(getQueueWaitMs(2000, 1450), 0);
  assert.equal(getQueueWaitMs(undefined, 1450), null);
});

test('sanitizeFilename 应替换非法字符并限制长度', () => {
  const filename = 'a<test>:video?name*' + 'x'.repeat(120);
  const result = sanitizeFilename(filename);

  assert.equal(result.includes('<'), false);
  assert.equal(result.includes(':'), false);
  assert.equal(result.length, 100);
});

test('isDirectMediaUrl 应识别带扩展名的媒体链接', () => {
  assert.equal(isDirectMediaUrl('https://example.com/demo.mp4'), true);
});

test('isDirectMediaUrl 应识别已知媒体域名', () => {
  assert.equal(isDirectMediaUrl('https://media.douyinvod.com/play'), true);
});

test('isDirectMediaUrl 对抖音页面链接返回 false', () => {
  assert.equal(isDirectMediaUrl('https://www.douyin.com/video/1234567890'), false);
});

test('shouldResolveShortUrl 对已包含视频 ID 的长链返回 false', () => {
  assert.equal(shouldResolveShortUrl('https://www.douyin.com/video/1234567890?from=copy'), false);
});

test('shouldResolveShortUrl 对分享页作品链接返回 false', () => {
  assert.equal(shouldResolveShortUrl('https://www.iesdouyin.com/share/video/1234567890/'), false);
});

test('shouldResolveShortUrl 对 v.douyin.com 短链返回 true', () => {
  assert.equal(shouldResolveShortUrl('https://v.douyin.com/abc123/'), true);
});

test('extractVideoId 应识别 share/video 和 query 参数形式', () => {
  assert.equal(extractVideoId('https://www.iesdouyin.com/share/video/1234567890/'), '1234567890');
  assert.equal(extractVideoId('https://www.douyin.com/video/1234567890?aweme_id=1234567890'), '1234567890');
  assert.equal(extractVideoId('https://www.douyin.com/note/1234567890?item_id=1234567890'), '1234567890');
});

test('sanitizeUrlForLog 应移除 query 参数', () => {
  assert.equal(
    sanitizeUrlForLog('https://www.douyin.com/video/1234567890?msToken=secret&a_bogus=secret'),
    'https://www.douyin.com/video/1234567890'
  );
});

test('normalizeDouyinPageUrl 应将 iesdouyin 分享页转为 douyin 视频页', () => {
  assert.equal(
    normalizeDouyinPageUrl('https://www.iesdouyin.com/share/video/7654080371546054314/?region=CN'),
    'https://www.douyin.com/video/7654080371546054314'
  );
});

test('normalizeParseResult 应为三方简字段补齐统一结果模型', () => {
  const result = normalizeParseResult({
    source: 'jxcxin',
    title: 'third-party-video',
    videoUrl: 'https://example.com/video.mp4',
    audioUrl: 'https://example.com/audio.mp3'
  });

  assert.equal(result.source, 'jxcxin');
  assert.equal(result.title, 'third-party-video');
  assert.equal(result.videoUrl, 'https://example.com/video.mp4');
  assert.deepEqual(result.videoBackupUrls, []);
  assert.equal(result.videoCodec, '');
  assert.equal(result.videoWidth, 0);
  assert.equal(result.videoExpiresAt, 0);
  assert.equal(result.audioReady, true);
  assert.deepEqual(result.audioBackupUrls, []);
  assert.equal(result.puppeteerDiagnostics, null);
  assert.equal(result.fallbackReason, '');
});

test('normalizeParseResult 应保留 Puppeteer 富字段并规范化基础类型', () => {
  const diagnostics = { detailApiValid: true };
  const result = normalizeParseResult({
    source: 'puppeteer',
    duration: '1200',
    videoBackupUrls: ['https://example.com/video.mp4', ''],
    videoCodec: 'h264',
    videoWidth: '1080',
    videoHeight: 1920,
    audioReady: false,
    puppeteerDiagnostics: diagnostics
  });

  assert.equal(result.duration, 1200);
  assert.deepEqual(result.videoBackupUrls, ['https://example.com/video.mp4']);
  assert.equal(result.videoCodec, 'h264');
  assert.equal(result.videoWidth, 1080);
  assert.equal(result.videoHeight, 1920);
  assert.equal(result.audioReady, false);
  assert.equal(result.puppeteerDiagnostics, diagnostics);
});

test('douyinClient 按字符串传递作品 ID 并返回原始详情', async (t) => {
  const { getVideoDetail } = require('../utils/douyinClient');
  const awemeId = '7716863873424313636';
  const detail = { aweme_id: awemeId, desc: '原始详情' };
  const get = t.mock.method(axios, 'get', async (url) => {
    assert.equal(new URL(url).searchParams.get('aweme_id'), awemeId);
    return { data: { status_code: 0, aweme_detail: detail } };
  });

  await assert.rejects(getVideoDetail(Number(awemeId)), /作品 ID/);
  assert.equal(await getVideoDetail(awemeId), detail);
  assert.equal(get.mock.callCount(), 1);
});

test('作品详情优先使用专用会话 Cookie，读取失败时可匿名请求', async (t) => {
  const { getVideoDetail } = require('../utils/douyinClient');
  const original = config.douyin;
  config.douyin = { ...original, userDataDir: 'test-session', cookie: '' };
  const readCookie = t.mock.method(browserPool, 'getSessionCookieHeader', async () => 'sessionid=test');
  const get = t.mock.method(axios, 'get', async () => ({ data: { status_code: 0, aweme_detail: {} } }));
  try {
    await getVideoDetail('123');
    const [url, options] = get.mock.calls[0].arguments;
    assert.equal(new URL(url).origin, 'https://www.douyin.com');
    assert.equal(readCookie.mock.calls[0].arguments[0], url);
    assert.equal(options.headers.Cookie, 'sessionid=test');
    assert.equal(options.maxRedirects, 0);

    readCookie.mock.mockImplementation(async () => { throw new Error('会话不可用'); });
    await getVideoDetail('123');
    assert.equal(get.mock.calls[1].arguments[1].headers.Cookie, undefined);
  } finally {
    config.douyin = original;
  }
});

test('作品详情日志保留诊断字段并排除会话凭据和原始响应', async (t) => {
  const { getVideoDetail } = require('../utils/douyinClient');
  const original = config.douyin;
  config.douyin = { ...original, userDataDir: '', cookie: 'sessionid=secret-session; UIFID_TEMP=secret-uifid' };
  const log = t.mock.method(console, 'log', () => {});
  const detail = { desc: 'private-response-body' };
  const get = t.mock.method(axios, 'get', async () => ({
    status: 200, data: { status_code: 0, aweme_detail: detail }
  }));
  try {
    assert.equal(await getVideoDetail('123'), detail);
    const [request, response] = log.mock.calls.map(({ arguments: args }) => args[1]);
    assert.equal(request.awemeId, '123');
    assert.equal(request.cookieSource, 'configured');
    assert.equal(request.signed, true);
    assert.equal(response.httpStatus, 200);
    assert.equal(response.upstreamStatus, 0);
    assert.equal(response.hasDetail, true);
    const logged = JSON.stringify(log.mock.calls.map(({ arguments: args }) => args));
    assert.doesNotMatch(logged, /secret-session|secret-uifid|private-response-body|x-secsdk-web-signature/);
    assert.ok(!logged.includes(get.mock.calls[0].arguments[0]));
  } finally {
    config.douyin = original;
  }
});

test('作品详情网页签名请求同时携带 uifid 参数和请求头', async (t) => {
  const { getVideoDetail } = require('../utils/douyinClient');
  const original = config.douyin;
  config.douyin = { ...original, userDataDir: '', cookie: 'UIFID_TEMP=uifid-test; s_v_web_id=verify-test' };
  const get = t.mock.method(axios, 'get', async () => ({ data: { status_code: 0, aweme_detail: {} } }));
  try {
    await getVideoDetail('123');
    const [url, options] = get.mock.calls[0].arguments;
    assert.equal(new URL(url).searchParams.get('uifid'), 'uifid-test');
    assert.match(url, /x-secsdk-web-signature=/);
    assert.equal(options.headers.uifid, 'uifid-test');
  } finally {
    config.douyin = original;
  }
});

test('parse 应在 HTTP 详情接口成功时跳过 Puppeteer 并返回统一模型', async () => {
  const originalGet = axios.get;
  const originalExecute = browserPool.execute;
  const originalHttpDetailEnabled = config.httpDetail.enabled;
  const originalHttpDetailTimeout = config.httpDetail.timeoutMs;
  let httpCalled = false;
  let puppeteerCalled = false;

  config.httpDetail.enabled = true;
  config.httpDetail.timeoutMs = 2500;
  axios.get = async (url, options) => {
    httpCalled = true;
    assert.match(url, /aweme_id=1234567890/);
    assert.equal(options.timeout, 2500);
    assert.equal(url.includes('a_bogus='), false);

    return {
      data: {
        status_code: 0,
        aweme_detail: {
          desc: 'http-detail-title',
          author: { nickname: 'http-author' },
          video: {
            duration: 1000,
            cover: { url_list: ['https://example.com/http.jpg'] },
            play_addr_h264: { url_list: ['https://example.com/http.mp4'] }
          }
        }
      }
    };
  };
  browserPool.execute = async () => {
    puppeteerCalled = true;
    throw new Error('Puppeteer should not be called');
  };

  try {
    const result = await parse('https://www.douyin.com/video/1234567890', {
      skipShortUrlResolution: true
    });

    assert.equal(httpCalled, true);
    assert.equal(puppeteerCalled, false);
    assert.equal(result.source, 'http_detail');
    assert.equal(result.title, 'http-detail-title');
    assert.equal(result.author, 'http-author');
    assert.equal(result.videoUrl, 'https://example.com/http.mp4');
    assert.equal(result.audioReady, false);
  } finally {
    axios.get = originalGet;
    browserPool.execute = originalExecute;
    config.httpDetail.enabled = originalHttpDetailEnabled;
    config.httpDetail.timeoutMs = originalHttpDetailTimeout;
  }
});

test('parse 应在 HTTP 详情接口失败时降级 Puppeteer', async () => {
  const originalGet = axios.get;
  const originalExecute = browserPool.execute;
  const originalHttpDetailEnabled = config.httpDetail.enabled;
  let puppeteerCalled = false;

  config.httpDetail.enabled = true;
  axios.get = async () => {
    throw new Error('http detail failed');
  };
  browserPool.execute = async () => {
    puppeteerCalled = true;
    return {
      aweme_detail: {
        desc: 'puppeteer-title',
        author: { nickname: 'puppeteer-author' },
        video: {
          duration: 1000,
          cover: { url_list: ['https://example.com/puppeteer.jpg'] },
          play_addr_h264: { url_list: ['https://example.com/puppeteer.mp4'] }
        }
      }
    };
  };

  try {
    const result = await parse('https://www.douyin.com/video/1234567890', {
      skipShortUrlResolution: true
    });

    assert.equal(puppeteerCalled, true);
    assert.equal(result.source, 'puppeteer');
    assert.equal(result.title, 'puppeteer-title');
    assert.equal(result.videoUrl, 'https://example.com/puppeteer.mp4');
  } finally {
    axios.get = originalGet;
    browserPool.execute = originalExecute;
    config.httpDetail.enabled = originalHttpDetailEnabled;
  }
});

test('parse 在无 aweme_id 时不调用 HTTP 快速路径', async () => {
  const originalGet = axios.get;
  const originalExecute = browserPool.execute;
  let httpCalled = false;

  axios.get = async () => {
    httpCalled = true;
    throw new Error('HTTP detail should not be called');
  };
  browserPool.execute = async () => ({
    aweme_detail: {
      desc: 'no-id-title',
      video: {
        cover: { url_list: ['https://example.com/no-id.jpg'] },
        play_addr_h264: { url_list: ['https://example.com/no-id.mp4'] }
      }
    }
  });

  try {
    const result = await parse('https://www.douyin.com/search/test', {
      skipShortUrlResolution: true
    });

    assert.equal(httpCalled, false);
    assert.equal(result.title, 'no-id-title');
    assert.equal(result.videoUrl, 'https://example.com/no-id.mp4');
  } finally {
    axios.get = originalGet;
    browserPool.execute = originalExecute;
  }
});

test('parse 在 Puppeteer 失败后应使用第三方兜底并返回统一模型', async () => {
  const originalGet = axios.get;
  const originalExecute = browserPool.execute;
  const originalParseWithThirdParty = thirdPartyAPI.parseWithThirdParty;
  const originalHttpDetailEnabled = config.httpDetail.enabled;
  const diagnostics = { detailApiMatched: false, detailApiValid: false, fallback: 'page_meta' };

  config.httpDetail.enabled = true;
  axios.get = async () => {
    throw new Error('http detail failed');
  };
  browserPool.execute = async () => ({
    title: '',
    cover: '',
    __diagnostics: diagnostics
  });
  thirdPartyAPI.parseWithThirdParty = async () => ({
    source: 'jxcxin',
    title: 'fallback-video',
    videoUrl: 'https://example.com/fallback.mp4',
    audioUrl: 'https://example.com/fallback.mp3'
  });

  try {
    const result = await parse('https://www.douyin.com/video/1234567890', {
      skipShortUrlResolution: true
    });

    assert.equal(result.source, 'jxcxin');
    assert.equal(result.title, 'fallback-video');
    assert.equal(result.videoUrl, 'https://example.com/fallback.mp4');
    assert.equal(result.audioReady, true);
    assert.equal(result.puppeteerDiagnostics, diagnostics);
    assert.equal(result.fallbackReason, '等待抖音详情接口超时，页面未返回可下载媒体');
    assert.deepEqual(result.videoBackupUrls, []);
  } finally {
    axios.get = originalGet;
    browserPool.execute = originalExecute;
    thirdPartyAPI.parseWithThirdParty = originalParseWithThirdParty;
    config.httpDetail.enabled = originalHttpDetailEnabled;
  }
});

test('parse 在 Puppeteer 和第三方均失败时应保留诊断和第三方错误', async () => {
  const originalGet = axios.get;
  const originalExecute = browserPool.execute;
  const originalParseWithThirdParty = thirdPartyAPI.parseWithThirdParty;
  const originalHttpDetailEnabled = config.httpDetail.enabled;
  const diagnostics = { detailApiMatched: false, detailApiValid: false };

  config.httpDetail.enabled = true;
  axios.get = async () => {
    throw new Error('http detail failed');
  };
  browserPool.execute = async () => ({
    title: '',
    cover: '',
    __diagnostics: diagnostics
  });
  thirdPartyAPI.parseWithThirdParty = async () => {
    throw new Error('All third-party APIs failed');
  };

  try {
    await assert.rejects(
      () => parse('https://www.douyin.com/video/1234567890', { skipShortUrlResolution: true }),
      (error) => {
        assert.equal(error.message, '等待抖音详情接口超时，页面未返回可下载媒体');
        assert.deepEqual(error.data, {
          puppeteerDiagnostics: diagnostics,
          fallbackReason: '等待抖音详情接口超时，页面未返回可下载媒体',
          thirdPartyError: 'All third-party APIs failed'
        });
        return true;
      }
    );
  } finally {
    axios.get = originalGet;
    browserPool.execute = originalExecute;
    thirdPartyAPI.parseWithThirdParty = originalParseWithThirdParty;
    config.httpDetail.enabled = originalHttpDetailEnabled;
  }
});

test('parse 不应把页面壳标题当作成功结果并缓存', async () => {
  const originalExecute = browserPool.execute;
  const originalFallback = thirdPartyAPI.parseWithThirdParty;
  const originalEnabled = config.httpDetail.enabled;
  config.httpDetail.enabled = false;
  browserPool.execute = async () => ({ title: '抖音 - 记录美好生活', cover: '' });
  thirdPartyAPI.parseWithThirdParty = async () => ({ videoUrl: 'https://example.com/fallback.mp4' });
  try {
    const result = await parse('https://www.douyin.com/video/123', { skipShortUrlResolution: true });
    assert.equal(result.videoUrl, 'https://example.com/fallback.mp4');
    assert.equal(result.fallbackReason, 'Puppeteer parse returned no useful data');
  } finally {
    browserPool.execute = originalExecute;
    thirdPartyAPI.parseWithThirdParty = originalFallback;
    config.httpDetail.enabled = originalEnabled;
  }
});

test('parse 应接受没有标题和封面但包含有效媒体的详情', async () => {
  const originalExecute = browserPool.execute;
  const originalEnabled = config.httpDetail.enabled;
  config.httpDetail.enabled = false;
  browserPool.execute = async () => ({ aweme_detail: {
    video: { play_addr: { url_list: ['https://example.com/video.mp4'] } }
  } });
  try {
    const result = await parse('https://www.douyin.com/video/123', { skipShortUrlResolution: true });
    assert.equal(result.videoUrl, 'https://example.com/video.mp4');
    assert.equal(result.title, '');
  } finally {
    browserPool.execute = originalExecute;
    config.httpDetail.enabled = originalEnabled;
  }
});

test('parse 在第三方失败后应保留验证码和空响应原因', async () => {
  const originalExecute = browserPool.execute;
  const originalFallback = thirdPartyAPI.parseWithThirdParty;
  const originalEnabled = config.httpDetail.enabled;
  config.httpDetail.enabled = false;
  const diagnostics = {
    detailApiMatched: true,
    detailResponseEmpty: true,
    detailFailureReason: 'empty_response',
    pageVerificationRequired: true
  };
  browserPool.execute = async () => ({ title: '抖音', __diagnostics: diagnostics });
  thirdPartyAPI.parseWithThirdParty = async () => { throw new Error('All third-party APIs failed'); };
  try {
    await assert.rejects(
      () => parse('https://www.douyin.com/video/123', { skipShortUrlResolution: true }),
      (error) => {
        assert.match(error.message, /安全验证/);
        assert.equal(error.data.fallbackReason, error.message);
        assert.equal(error.data.thirdPartyError, 'All third-party APIs failed');
        assert.equal(error.data.puppeteerDiagnostics, diagnostics);
        return true;
      }
    );
  } finally {
    browserPool.execute = originalExecute;
    thirdPartyAPI.parseWithThirdParty = originalFallback;
    config.httpDetail.enabled = originalEnabled;
  }
});

test('第三方 provider 返回结果应归一化为统一解析模型', async () => {
  const originalGet = axios.get;
  const calls = [];

  axios.get = async (url, options) => {
    calls.push({ url, options });
    if (url.includes('xinyew')) {
      return {
        data: {
          code: 200,
          data: {
            title: 'xinyew-title',
            nickname: 'xinyew-author',
            cover_url: 'https://example.com/xinyew.jpg',
            duration: '1500',
            video_url: 'https://example.com/xinyew.mp4',
            music: 'https://example.com/xinyew.mp3'
          }
        }
      };
    }

    if (url.includes('jxcxin')) {
      return {
        data: {
          success: true,
          data: {
            title: 'jxcxin-title',
            video: 'https://example.com/jxcxin.mp4',
            audio: 'https://example.com/jxcxin.mp3'
          }
        }
      };
    }

    return {
      data: {
        code: 200,
        data: {
          title: 'devtool-title',
          url: 'https://example.com/devtool.mp4'
        }
      }
    };
  };

  try {
    const xinyew = await thirdPartyAPI.callXinyeApi('https://www.douyin.com/video/1');
    const jxcxin = await thirdPartyAPI.callChuangxinApi('https://www.douyin.com/video/2');
    const devtool = await thirdPartyAPI.callDevtoolApi('https://www.douyin.com/video/3');

    assert.equal(xinyew.source, 'xinyew');
    assert.equal(xinyew.author, 'xinyew-author');
    assert.equal(xinyew.duration, 1500);
    assert.equal(xinyew.audioReady, true);
    assert.deepEqual(xinyew.videoBackupUrls, []);

    assert.equal(jxcxin.source, 'jxcxin');
    assert.equal(jxcxin.videoUrl, 'https://example.com/jxcxin.mp4');
    assert.equal(jxcxin.audioReady, true);
    assert.equal(jxcxin.puppeteerDiagnostics, null);

    assert.equal(devtool.source, 'devtool');
    assert.equal(devtool.videoUrl, 'https://example.com/devtool.mp4');
    assert.equal(devtool.audioReady, false);
    assert.equal(devtool.fallbackReason, '');
    assert.equal(calls.length, 3);
  } finally {
    axios.get = originalGet;
  }
});

test('resolveShortUrl 对已包含视频 ID 的长链跳过网络请求', async () => {
  const originalHead = axios.head;
  const originalGet = axios.get;

  axios.head = async () => {
    throw new Error('长链不应发起 HEAD 请求');
  };
  axios.get = async () => {
    throw new Error('长链不应发起 GET 请求');
  };

  try {
    const url = 'https://www.douyin.com/video/1234567890';
    assert.equal(await resolveShortUrl(url), url);
  } finally {
    axios.head = originalHead;
    axios.get = originalGet;
  }
});

test('resolveShortUrl 对短链使用短超时 HEAD 解析', async () => {
  const originalHead = axios.head;
  const originalGet = axios.get;
  const calls = [];

  axios.head = async (url, options) => {
    calls.push({ url, options });
    return {
      request: {
        res: {
          responseUrl: 'https://www.douyin.com/video/1234567890'
        }
      }
    };
  };
  axios.get = async () => {
    throw new Error('HEAD 成功时不应发起 GET 请求');
  };

  try {
    const result = await resolveShortUrl('https://v.douyin.com/abc123/');
    assert.equal(result, 'https://www.douyin.com/video/1234567890');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.timeout, 4000);
    assert.equal(calls[0].options.maxRedirects, 5);
  } finally {
    axios.head = originalHead;
    axios.get = originalGet;
  }
});

test('resolveShortUrl 对重复短链命中缓存', async () => {
  const originalHead = axios.head;
  const originalGet = axios.get;
  const shortUrl = 'https://v.douyin.com/cache-hit/';
  let headCalls = 0;

  cache.clear();
  axios.head = async () => {
    headCalls += 1;
    return {
      request: {
        res: {
          responseUrl: 'https://www.douyin.com/video/4455'
        }
      }
    };
  };
  axios.get = async () => {
    throw new Error('缓存命中时不应走 GET');
  };

  try {
    assert.equal(await resolveShortUrl(shortUrl), 'https://www.douyin.com/video/4455');
    assert.equal(await resolveShortUrl(shortUrl), 'https://www.douyin.com/video/4455');
    assert.equal(headCalls, 1);
  } finally {
    cache.clear();
    axios.head = originalHead;
    axios.get = originalGet;
  }
});

test('resolveShortUrl 短链缓存过期后应重新解析', async () => {
  const originalHead = axios.head;
  const originalGet = axios.get;
  const originalNow = Date.now;
  const originalTTL = config.shortUrlCacheTTL;
  const shortUrl = 'https://v.douyin.com/cache-expire/';
  let headCalls = 0;
  let now = 1_700_000_000_000;

  cache.clear();
  config.shortUrlCacheTTL = 1000;
  Date.now = () => now;
  axios.head = async () => {
    headCalls += 1;
    return {
      request: {
        res: {
          responseUrl: `https://www.douyin.com/video/${headCalls === 1 ? '5566' : '7788'}`
        }
      }
    };
  };
  axios.get = async () => {
    throw new Error('短链缓存命中或 HEAD 成功时不应走 GET');
  };

  try {
    assert.equal(await resolveShortUrl(shortUrl), 'https://www.douyin.com/video/5566');
    now += 999;
    assert.equal(await resolveShortUrl(shortUrl), 'https://www.douyin.com/video/5566');
    now += 2;
    assert.equal(await resolveShortUrl(shortUrl), 'https://www.douyin.com/video/7788');
    assert.equal(headCalls, 2);
  } finally {
    cache.clear();
    Date.now = originalNow;
    config.shortUrlCacheTTL = originalTTL;
    axios.head = originalHead;
    axios.get = originalGet;
  }
});

test('resolveShortUrl 在 HEAD 失败但有 location 时使用跳转地址', async () => {
  const originalHead = axios.head;
  const originalGet = axios.get;

  axios.head = async () => {
    const error = new Error('head failed');
    error.response = {
      headers: {
        location: 'https://www.douyin.com/video/2233'
      }
    };
    throw error;
  };
  axios.get = async () => {
    throw new Error('存在 location 时不应发起 GET 请求');
  };

  try {
    assert.equal(await resolveShortUrl('https://v.douyin.com/location/'), 'https://www.douyin.com/video/2233');
  } finally {
    axios.head = originalHead;
    axios.get = originalGet;
  }
});

test('resolveShortUrl 在 HEAD 失败后使用 GET 兜底', async () => {
  const originalHead = axios.head;
  const originalGet = axios.get;
  const getCalls = [];

  axios.head = async () => {
    throw new Error('head failed');
  };
  axios.get = async (url, options) => {
    getCalls.push({ url, options });
    return {
      request: {
        res: {
          responseUrl: 'https://www.douyin.com/video/3344'
        }
      }
    };
  };

  try {
    assert.equal(await resolveShortUrl('https://v.douyin.com/get/'), 'https://www.douyin.com/video/3344');
    assert.equal(getCalls.length, 1);
    assert.equal(getCalls[0].options.timeout, 4000);
    assert.equal(getCalls[0].options.maxRedirects, 5);
  } finally {
    axios.head = originalHead;
    axios.get = originalGet;
  }
});

test('resolveShortUrl 在 HEAD 和 GET 都失败时返回原短链', async () => {
  const originalHead = axios.head;
  const originalGet = axios.get;
  const url = 'https://v.douyin.com/fail/';

  axios.head = async () => {
    throw new Error('head failed');
  };
  axios.get = async () => {
    throw new Error('get failed');
  };

  try {
    assert.equal(await resolveShortUrl(url), url);
  } finally {
    axios.head = originalHead;
    axios.get = originalGet;
  }
});

test('resolveShortUrl HEAD 和 GET 均失败时不写入缓存', async () => {
  const originalHead = axios.head;
  const originalGet = axios.get;
  const url = 'https://v.douyin.com/fail/';
  let headCalls = 0;
  let getCalls = 0;

  cache.clear();
  axios.head = async () => {
    headCalls += 1;
    throw new Error('head failed');
  };
  axios.get = async () => {
    getCalls += 1;
    throw new Error('get failed');
  };

  try {
    assert.equal(await resolveShortUrl(url), url);
    assert.equal(await resolveShortUrl(url), url);
    assert.equal(headCalls, 2);
    assert.equal(getCalls, 2);
  } finally {
    cache.clear();
    axios.head = originalHead;
    axios.get = originalGet;
  }
});

test('extractVideoInfo 应优先选择 play_addr_h264 视频地址', () => {
  const result = extractVideoInfo({
    status_code: 0,
    aweme_detail: {
      desc: 'h264 video',
      video: {
        duration: 1200,
        cover: { url_list: ['https://example.com/cover.jpg'] },
        play_addr_h264: {
          url_list: ['https://example.com/h264.mp4', 'https://example.com/h264-backup.mp4'],
          width: 1080,
          height: 1920,
          bit_rate: 1900000
        },
        play_addr: {
          url_list: ['https://example.com/default.mp4']
        },
        cdn_url_expired: 1786082767
      },
      music: {
        title: 'bgm',
        author: 'artist',
        play_url: {
          url_list: ['https://example.com/music.mp3']
        }
      }
    }
  });

  assert.equal(result.videoUrl, 'https://example.com/h264.mp4');
  assert.deepEqual(result.videoBackupUrls, [
    'https://example.com/h264.mp4',
    'https://example.com/h264-backup.mp4'
  ]);
  assert.equal(result.videoCodec, 'h264');
  assert.equal(result.videoFormat, 'mp4');
  assert.equal(result.videoWidth, 1080);
  assert.equal(result.videoHeight, 1920);
  assert.equal(result.videoBitRate, 1900000);
  assert.equal(result.videoSource, 'play_addr_h264');
  assert.equal(result.videoExpiresAt, 1786082767);
  assert.equal(result.audioUrl, 'https://example.com/music.mp3');
  assert.equal(result.audioType, 'music');
  assert.equal(result.audioReady, true);
});

test('extractVideoInfo 应从对象 url_list 中提取真实媒体 URL', () => {
  const result = extractVideoInfo({
    aweme_detail: {
      video: {
        play_addr: {
          url_list: [{ url: 'https://example.com/video-object.mp4' }]
        }
      },
      music: {
        play_url: {
          url_list: [{ url: 'https://example.com/audio-object.mp3' }]
        }
      }
    }
  });

  assert.equal(result.videoUrl, 'https://example.com/video-object.mp4');
  assert.equal(result.audioUrl, 'https://example.com/audio-object.mp3');
  assert.equal(result.audioReady, true);
});

test('extractVideoInfo 应在无 play_addr_h264 时回退 play_addr', () => {
  const result = extractVideoInfo({
    aweme_detail: {
      video: {
        play_addr: {
          url_list: ['https://example.com/default.mp4'],
          width: 720,
          height: 1280
        }
      }
    }
  });

  assert.equal(result.videoUrl, 'https://example.com/default.mp4');
  assert.equal(result.videoSource, 'play_addr');
  assert.equal(result.videoCodec, 'h264');
});

test('extractVideoInfo 应从 bit_rate 中选择 H.264 最高清晰度', () => {
  const result = extractVideoInfo({
    aweme_detail: {
      video: {
        bit_rate: [
          {
            is_h265: 1,
            bit_rate: 3000000,
            play_addr: {
              width: 2160,
              height: 3840,
              url_list: ['https://example.com/h265.mp4']
            }
          },
          {
            is_h265: 0,
            bit_rate: 1000000,
            format: 'mp4',
            play_addr: {
              width: 720,
              height: 1280,
              url_list: ['https://example.com/720.mp4']
            }
          },
          {
            is_h265: 0,
            bit_rate: 1800000,
            format: 'mp4',
            play_addr: {
              width: 1080,
              height: 1920,
              url_list: ['https://example.com/1080.mp4']
            }
          }
        ]
      }
    }
  });

  assert.equal(result.videoUrl, 'https://example.com/1080.mp4');
  assert.equal(result.videoSource, 'bit_rate');
  assert.equal(result.videoWidth, 1080);
  assert.equal(result.videoHeight, 1920);
  assert.equal(result.videoBitRate, 1800000);
});

test('extractVideoInfo 只有 H.265 时不应默认填充 videoUrl', () => {
  const result = extractVideoInfo({
    aweme_detail: {
      video: {
        play_addr_265: {
          width: 1080,
          height: 1920,
          url_list: ['https://example.com/h265.mp4']
        }
      }
    }
  });

  assert.equal(result.videoUrl, '');
  assert.equal(result.video265Url, 'https://example.com/h265.mp4');
  assert.equal(result.video265Codec, 'h265');
});

test('extractVideoInfo 使用 download_addr 兜底时标记水印风险', () => {
  const result = extractVideoInfo({
    aweme_detail: {
      video: {
        download_addr: {
          url_list: ['https://example.com/download.mp4']
        }
      }
    }
  });

  assert.equal(result.videoUrl, 'https://example.com/download.mp4');
  assert.equal(result.videoSource, 'download_addr');
  assert.equal(result.videoWatermarkRisk, true);
});

test('extractVideoInfo 无 music.play_url 时不返回 audioUrl', () => {
  const result = extractVideoInfo({
    aweme_detail: {
      video: {
        play_addr: {
          url_list: ['https://example.com/video.mp4']
        }
      },
      music: {}
    }
  });

  assert.equal(result.audioReady, false);
  assert.equal(result.audioUrl, '');
});

test('enableLightweightRequestInterception 应吞掉 abort 和 continue 的异步失败', async () => {
  const handlers = {};
  const diagnostics = createPuppeteerDiagnostics();
  diagnostics.gotoStartAt = Date.now() - 1000;
  const page = {
    setRequestInterception: async (enabled) => {
      assert.equal(enabled, true);
    },
    on: (eventName, handler) => {
      handlers[eventName] = handler;
    }
  };

  await enableLightweightRequestInterception(page, diagnostics);

  await assert.doesNotReject(() => handlers.request({
    resourceType: () => 'image',
    abort: async () => {
      throw new Error('abort failed');
    },
    continue: async () => {
      throw new Error('continue should not be called');
    }
  }));

  await assert.doesNotReject(() => handlers.request({
    resourceType: () => 'script',
    abort: async () => {
      throw new Error('abort should not be called');
    },
    continue: async () => {
      throw new Error('continue failed');
    }
  }));

  await assert.doesNotReject(() => handlers.request({
    resourceType: () => 'stylesheet',
    abort: async () => {
      throw new Error('stylesheet should not be blocked');
    },
    continue: async () => {}
  }));

  await handlers.request({
    resourceType: () => 'fetch',
    url: () => 'https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=123&token=secret',
    abort: async () => { throw new Error('detail request should not be aborted'); },
    continue: async () => {}
  });
  assert.ok(diagnostics.detailRequestMs >= 0);
  assert.ok(diagnostics.detailRequestContinueMs >= 0);
  assert.equal(diagnostics.detailRequestHost, 'www.douyin.com');
});

test('waitForAwemeDetail 命中有效详情接口时应返回数据', async () => {
  const handlers = {};
  const page = {
    on: (eventName, handler) => {
      handlers[eventName] = handler;
    }
  };
  const waitPromise = waitForAwemeDetail(page);

  await handlers.response({
    url: () => 'https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=123',
    status: () => 200,
    json: async () => ({
      status_code: 0,
      aweme_detail: {
        desc: 'detail-video'
      }
    })
  });

  const result = await waitPromise;

  assert.equal(result.aweme_detail.desc, 'detail-video');
});

test('waitForAwemeDetail 应区分空响应和登录限制并继续接收有效详情', async () => {
  const handlers = {};
  const page = { on: (event, handler) => { handlers[event] = handler; }, off: () => {} };
  const diagnostics = createPuppeteerDiagnostics();
  const promise = waitForAwemeDetail(page, diagnostics);
  const response = {
    url: () => 'https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=123',
    status: () => 200,
    headers: () => ({ 'content-length': '0' }),
    json: async () => { throw new SyntaxError('Unexpected end of JSON input'); },
    text: async () => ''
  };
  await handlers.response(response);
  assert.equal(diagnostics.detailResponseEmpty, true);
  assert.equal(diagnostics.detailFailureReason, 'empty_response');
  await handlers.response({ ...response,
    headers: () => ({ 'x-whale-throughput-abort-data': encodeURIComponent('强制登录') })
  });
  assert.equal(diagnostics.detailFailureReason, 'login_required');
  await handlers.response({ ...response,
    headers: () => ({}),
    json: async () => ({ status_code: 0, aweme_detail: { desc: 'valid' } })
  });
  const result = await promise;
  assert.equal(result.aweme_detail.desc, 'valid');
  assert.equal(diagnostics.detailFailureReason, '');
  assert.equal(diagnostics.detailResponseEmpty, false);
  assert.equal(diagnostics.detailJsonError, false);
  await promise.cleanup();
});

test('executeTask 在 DOM 加载后应接收延迟详情响应并清理监听器', async () => {
  const originalWait = config.browserPool.postLoadDetailWaitMs;
  config.browserPool.postLoadDetailWaitMs = 200;
  const handlers = new Map();
  let timer;
  const page = {
    setUserAgent: async () => {},
    setRequestInterception: async () => {},
    on: (event, handler) => handlers.set(event, handler),
    off: (event) => handlers.delete(event),
    goto: async (url) => {
      if (url !== 'about:blank') {
        timer = setTimeout(() => { void handlers.get('response')({
          url: () => 'https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=123',
          status: () => 200,
          json: async () => ({ status_code: 0, aweme_detail: { desc: 'delayed' } })
        }); }, 30);
      }
    },
    evaluate: async () => { throw new Error('No page metadata'); }
  };
  try {
    const result = await executeTask({ page, data: { url: 'https://www.douyin.com/video/123' } });
    assert.equal(result.aweme_detail.desc, 'delayed');
    assert.equal(result.__diagnostics.fallback, 'detail_api');
    assert.equal(handlers.size, 0);
  } finally {
    clearTimeout(timer);
    config.browserPool.postLoadDetailWaitMs = originalWait;
  }
});

test('executeTask 主文档无响应时应跳过详情等待和页面读取', async (t) => {
  t.mock.method(console, 'log', () => {});
  const page = new EventEmitter();
  page.setRequestInterception = async () => {};
  const navigations = [];
  page.goto = async (url) => {
    navigations.push(url);
    if (url !== 'about:blank') throw new Error('Navigation timeout');
  };
  page.evaluate = async () => ({});
  const evaluate = t.mock.method(page, 'evaluate');
  const setTimer = globalThis.setTimeout;
  const wait = t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) =>
    setTimer(callback, Math.min(ms, 20), ...args));

  const url = 'https://www.douyin.com/video/123';
  const result = await executeTask({ page, data: url });

  assert.equal(result.__diagnostics.gotoError, 'Navigation timeout');
  assert.equal(result.__diagnostics.detailApiMatched, false);
  assert.equal(wait.mock.callCount(), 0);
  assert.equal(evaluate.mock.callCount(), 0);
  assert.deepEqual(navigations, [url, 'about:blank']);
  assert.deepEqual(page.eventNames(), []);
});

test('executeTask 主文档已响应时导航超时仍应接收迟到的详情', async (t) => {
  t.mock.method(console, 'log', () => {});
  const page = new EventEmitter();
  const mainFrame = {};
  page.mainFrame = () => mainFrame;
  page.setRequestInterception = async () => {};
  page.evaluate = async () => {};
  const url = 'https://www.douyin.com/video/123';
  page.goto = async (target) => {
    if (target !== url) return;

    const documentRequest = {
      url: () => url,
      resourceType: () => 'document',
      isNavigationRequest: () => true,
      frame: () => mainFrame,
      continue: async () => {}
    };
    page.emit('request', documentRequest);
    page.emit('response', { url: documentRequest.url, request: () => documentRequest, status: () => 200 });
    setImmediate(() => page.emit('response', {
      url: () => 'https://www.douyin.com/aweme/v1/web/aweme/detail/',
      request: () => null,
      status: () => 200,
      json: async () => ({ status_code: 0, aweme_detail: { desc: 'late detail' } })
    }));
    throw new Error('Navigation timeout');
  };

  const result = await executeTask({ page, data: url });
  assert.equal(result.aweme_detail.desc, 'late detail');
  assert.equal(result.__diagnostics.gotoError, 'Navigation timeout');
  assert.deepEqual(page.eventNames(), []);
});

test('executeTask 页面求值卡住时应保留诊断并标记复位失败', async (t) => {
  t.mock.method(console, 'log', () => {});
  const originalWait = config.browserPool.postLoadDetailWaitMs;
  const originalUserDataDir = config.douyin.userDataDir;
  const setTimer = globalThis.setTimeout;
  const wait = t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) =>
    setTimer(callback, Math.min(ms, 10), ...args));
  const page = new EventEmitter();
  page.setRequestInterception = async () => {};
  page.goto = async () => {};
  page.evaluate = () => new Promise(() => {});
  let resetFailed = false;
  config.browserPool.postLoadDetailWaitMs = 0;
  config.douyin.userDataDir = '';

  try {
    const result = await executeTask({
      page,
      data: 'https://www.douyin.com/video/123',
      onResetFailed: () => { resetFailed = true; }
    });
    assert.equal(result.__diagnostics.pageMetaError, true);
    assert.equal(resetFailed, true);
    assert.deepEqual(wait.mock.calls.map(({ arguments: args }) => args[1]), [0, 500, 200, 500]);
    assert.deepEqual(page.eventNames(), []);
  } finally {
    config.browserPool.postLoadDetailWaitMs = originalWait;
    config.douyin.userDataDir = originalUserDataDir;
  }
});

test('executeTask 详情请求较晚但成功时应输出页面轨迹', async (t) => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const log = t.mock.method(console, 'log', () => {});
  const page = new EventEmitter();
  const timeline = { longTasks: [{ startMs: 1200, durationMs: 350 }] };
  page.setRequestInterception = async () => {};
  page.evaluate = async (_, start, cutoff) => {
    if (cutoff === undefined) return;
    assert.equal(start, 10000);
    assert.equal(cutoff, 13000);
    return timeline;
  };
  page.goto = async (url) => {
    if (url === 'about:blank') return;
    now = 10500;
    setImmediate(() => {
      now = 13000;
      const request = {
        url: () => 'https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=123',
        resourceType: () => 'xhr',
        continue: async () => {}
      };
      page.emit('request', request);
      now = 13200;
      page.emit('response', {
        url: request.url,
        request: () => request,
        status: () => 200,
        json: async () => ({ status_code: 0, aweme_detail: { desc: 'delayed' } })
      });
    });
  };

  const result = await executeTask({ page, data: { url: 'https://www.douyin.com/video/123' } });
  const logEntry = log.mock.calls.find(({ arguments: args }) => args[0] === 'Puppeteer slow detail network diagnostics:');
  const evidence = JSON.parse(logEntry.arguments[1]);
  assert.equal(result.aweme_detail.desc, 'delayed');
  assert.equal(evidence.gotoMs, 500);
  assert.equal(evidence.detailRequestMs, 3000);
  assert.equal(evidence.detailMatchedMs, 3200);
  assert.deepEqual(evidence.pageTiming, timeline);
});

test('executeTask 详情超时时记录未完成的抖音脚本和主页面导航', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  const originalWait = config.browserPool.postLoadDetailWaitMs;
  config.browserPool.postLoadDetailWaitMs = 20;
  const page = new EventEmitter();
  const mainFrame = { url: () => 'https://www.douyin.com/video/123?token=page-secret' };
  const trackedRequests = [];
  page.setRequestInterception = async () => {};
  page.mainFrame = () => mainFrame;
  page.goto = async (url) => {
    if (url === 'about:blank') return;

    page.emit('framenavigated', mainFrame);
    const documentRequest = {
      resourceType: () => 'document',
      isNavigationRequest: () => true,
      frame: () => mainFrame,
      url: () => 'https://www.douyin.com/video/123?token=page-secret',
      continue: async () => {}
    };
    page.emit('request', documentRequest);
    page.emit('response', {
      url: () => documentRequest.url(),
      request: () => documentRequest,
      status: () => 200
    });
    page.emit('requestfinished', documentRequest);

    for (const [path, complete] of [
      ['/web/routes-Video-id-route.abc.js?token=script-secret', false],
      ['/web/11024.detail.js', true]
    ]) {
      const request = {
        resourceType: () => 'script',
        url: () => `https://lf-douyin-pc-web.douyinstatic.com${path}`,
        continue: async () => {}
      };
      trackedRequests.push(request);
      page.emit('request', request);
      page.emit('response', {
        url: () => request.url(),
        request: () => request,
        status: () => 200
      });
      if (complete) page.emit('requestfinished', request);
    }
  };
  page.evaluate = async (_, start, cutoff) => cutoff !== undefined ? {
    navigationType: 'reload',
    domContentLoadedMs: 5,
    longTasks: []
  } : ({
    title: '',
    cover: '',
    description: '',
    readyState: 'interactive',
    stillLoadingVideo: true,
    verificationRequired: false
  });

  try {
    const result = await executeTask({
      page,
      data: { url: 'https://www.douyin.com/video/123' }
    });
    const diagnostics = result.__diagnostics;
    assert.equal(diagnostics.douyinScriptRequestCount, 2);
    assert.equal(diagnostics.douyinScriptPendingCount, 1);
    assert.equal(diagnostics.douyinScriptRequests[0].url,
      'https://lf-douyin-pc-web.douyinstatic.com/web/routes-Video-id-route.abc.js');
    assert.equal(diagnostics.douyinScriptRequests[0].httpStatus, 200);
    assert.equal(diagnostics.douyinScriptRequests[0].completedAtMs, null);
    assert.equal(diagnostics.douyinScriptRequests[1].httpStatus, 200);
    assert.ok(Number.isFinite(diagnostics.douyinScriptRequests[1].downloadMs));
    assert.equal(diagnostics.douyinMainFrameNavigations.length, 1);
    assert.equal(diagnostics.douyinMainFrameNavigations[0].url, 'https://www.douyin.com/video/123');
    assert.equal(diagnostics.douyinDocumentRequests.length, 1);
    assert.equal(diagnostics.douyinDocumentRequests[0].httpStatus, 200);
    assert.ok(Number.isFinite(diagnostics.douyinDocumentRequests[0].completedAtMs));
    assert.equal(diagnostics.documentReadyState, 'interactive');
    assert.equal(diagnostics.documentStillLoadingVideo, true);
    const logEntry = log.mock.calls.find(({ arguments: args }) => args[0] === 'Puppeteer page network diagnostics:');
    const evidence = JSON.parse(logEntry.arguments[1]);
    assert.equal(evidence.detailRequestMs, null);
    assert.equal(evidence.pageTiming.navigationType, 'reload');
    assert.deepEqual(evidence.scripts.videoRoute, [diagnostics.douyinScriptRequests[0]]);
    for (const event of ['request', 'response', 'requestfinished', 'requestfailed', 'framenavigated']) {
      assert.equal(page.listenerCount(event), 0);
    }
    assert.equal(trackedRequests.length, 2);
  } finally {
    config.browserPool.postLoadDetailWaitMs = originalWait;
  }
});

test('executeTask 仅将配置会话注入抖音域且不泄露到解析结果', async () => {
  const originalCookie = config.douyin.cookie;
  const handlers = {};
  const injected = [];
  config.douyin.cookie = 'sessionid=test-session; token=abc=def; malformed';
  const page = {
    setUserAgent: async () => {},
    setCookie: async (...cookies) => injected.push(...cookies),
    setRequestInterception: async () => {},
    on: (event, handler) => { handlers[event] = handler; },
    off: (event) => { delete handlers[event]; },
    goto: async (url) => {
      if (url === 'about:blank') return;
      await handlers.response({
        url: () => 'https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=123',
        status: () => 200,
        json: async () => ({ status_code: 0, aweme_detail: { desc: 'test' } })
      });
    },
    evaluate: async () => {}
  };
  try {
    const result = await executeTask({ page, data: 'https://www.douyin.com/video/123' });
    assert.deepEqual(injected.map(({ name, value, domain }) => ({ name, value, domain })), [
      { name: 'sessionid', value: 'test-session', domain: '.douyin.com' },
      { name: 'token', value: 'abc=def', domain: '.douyin.com' }
    ]);
    assert.equal(JSON.stringify(result).includes('test-session'), false);
    injected.length = 0;
    await executeTask({ page, data: 'https://www.bilibili.com/video/BV123/' });
    assert.equal(injected.length, 0);
  } finally {
    config.douyin.cookie = originalCookie;
  }
});

test('executeTask 应使用配置的 post-load 等待窗口并保留排队诊断', async () => {
  const originalNow = Date.now;
  const originalWait = config.browserPool.postLoadDetailWaitMs;
  const handlers = {};
  const page = {
    setUserAgent: async () => {},
    setRequestInterception: async () => {},
    on: (eventName, handler) => {
      handlers[eventName] = handler;
    },
    goto: async () => null,
    evaluate: async () => ({
      title: 'page-title',
      cover: 'https://example.com/cover.jpg',
      description: 'page-description'
    })
  };

  Date.now = () => 2000;
  config.browserPool.postLoadDetailWaitMs = 321;

  try {
    const result = await executeTask({
      page,
      data: {
        url: 'https://www.douyin.com/video/123',
        enqueuedAt: 1500
      }
    });

    assert.equal(result.__diagnostics.postLoadWaitMs, 321);
    assert.equal(result.title, 'page-title');
    assert.equal(result.__diagnostics.queueWaitMs, 500);
    assert.equal(typeof handlers.request, 'function');
    assert.equal(typeof handlers.response, 'function');
  } finally {
    Date.now = originalNow;
    config.browserPool.postLoadDetailWaitMs = originalWait;
  }
});

test('executeTask 持久会话保留存储，普通模式清理存储并重置页面', async () => {
  const originalCookie = config.douyin.cookie;
  const originalUserDataDir = config.douyin.userDataDir;
  const handlers = {};
  const cleared = [];
  const navigations = [];
  config.douyin.cookie = '';
  config.douyin.userDataDir = '/tmp/douyin-parser-test-profile';
  const page = {
    setUserAgent: async () => {},
    setRequestInterception: async () => {},
    on: (event, handler) => { handlers[event] = handler; },
    off: (event) => { delete handlers[event]; },
    goto: async (url) => {
      navigations.push(url);
      if (url === 'about:blank') return;
      await handlers.response({
        url: () => 'https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=123',
        status: () => 200,
        json: async () => ({ status_code: 0, aweme_detail: { desc: 'test' } })
      });
    },
    evaluate: async (fn, preserveSession) => {
      const vm = require('node:vm');
      vm.runInNewContext(`(${fn.toString()})(preserveSession)`, {
        preserveSession,
        window: {
          localStorage: { clear: () => cleared.push('local') },
          sessionStorage: { clear: () => cleared.push('session') }
        }
      });
    }
  };
  try {
    await executeTask({ page, data: 'https://www.douyin.com/video/123' });
    assert.deepEqual(cleared, []);
    config.douyin.userDataDir = '';
    await executeTask({ page, data: 'https://www.douyin.com/video/123' });
    assert.deepEqual(cleared, ['local', 'session']);
    assert.equal(navigations.filter((url) => url === 'about:blank').length, 2);
  } finally {
    config.douyin.cookie = originalCookie;
    config.douyin.userDataDir = originalUserDataDir;
  }
});

test('launchBrowser 会话初始化与服务应共用目录和可执行文件，支持可视模式', async () => {
  const puppeteer = require('puppeteer-extra');
  const originalLaunch = puppeteer.launch;
  const originalConfig = { ...config.douyin };
  const calls = [];
  puppeteer.launch = async (options) => { calls.push(options); };
  try {
    Object.assign(config.douyin, {
      headless: true, userDataDir: '/tmp/douyin-test-session', executablePath: '/tmp/test-chrome'
    });
    await browserPool.launchBrowser();
    await browserPool.launchBrowser({ headless: false });
    config.douyin.headless = false;
    await browserPool.launchBrowser();
    assert.deepEqual(calls.map((call) => call.headless), ['new', false, false]);
    for (const options of calls) {
      assert.equal(options.userDataDir, path.resolve('/tmp/douyin-test-session'));
      assert.equal(options.executablePath, '/tmp/test-chrome');
    }
  } finally {
    puppeteer.launch = originalLaunch;
    Object.assign(config.douyin, originalConfig);
  }
});

test('execute 应复用同一个 page worker 并清理任务级监听器', async () => {
  const puppeteer = require('puppeteer-extra');
  const originalLaunch = puppeteer.launch;
  const originalMaxConcurrency = config.browserPool.maxConcurrency;
  const originalWait = config.browserPool.postLoadDetailWaitMs;
  await browserPool.close().catch(() => null);

  let newPageCount = 0;
  let gotoUrls = [];
  const requestHandlers = new Set();
  const responseHandlers = new Set();

  const page = {
    setUserAgent: async () => {},
    setRequestInterception: async () => {},
    on: (eventName, handler) => {
      if (eventName === 'request') {
        requestHandlers.add(handler);
      }
      if (eventName === 'response') {
        responseHandlers.add(handler);
      }
    },
    off: (eventName, handler) => {
      if (eventName === 'request') {
        requestHandlers.delete(handler);
      }
      if (eventName === 'response') {
        responseHandlers.delete(handler);
      }
    },
    goto: async (url) => {
      gotoUrls.push(url);
      if (url.includes('/video/')) {
        for (const handler of responseHandlers) {
          void handler({
            url: () => `https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=${url.split('/').pop()}`,
            request: () => null,
            status: () => 200,
            json: async () => ({
              status_code: 0,
              aweme_detail: {
                desc: `detail-${url.split('/').pop()}`
              }
            })
          });
        }
      }
      return null;
    },
    waitForTimeout: async () => null,
    evaluate: async () => ({
      title: 'page-title',
      cover: 'https://example.com/cover.jpg',
      description: 'page-description'
    }),
    isClosed: () => false
  };

  puppeteer.launch = async () => ({
    newPage: async () => {
      newPageCount += 1;
      return page;
    },
    close: async () => {},
    isConnected: () => true
  });
  config.browserPool.maxConcurrency = 1;
  config.browserPool.postLoadDetailWaitMs = 0;

  try {
    const first = await browserPool.execute('https://www.douyin.com/video/1234567890');
    const second = await browserPool.execute('https://www.douyin.com/video/9876543210');

    assert.equal(newPageCount, 1);
    assert.equal(first.__diagnostics.fallback, 'detail_api');
    assert.equal(second.__diagnostics.fallback, 'detail_api');
    assert.equal(requestHandlers.size, 0);
    assert.equal(responseHandlers.size, 0);
    assert.equal(gotoUrls.filter((url) => url === 'about:blank').length, 2);
  } finally {
    puppeteer.launch = originalLaunch;
    config.browserPool.maxConcurrency = originalMaxConcurrency;
    config.browserPool.postLoadDetailWaitMs = originalWait;
    await browserPool.close().catch(() => null);
  }
});
