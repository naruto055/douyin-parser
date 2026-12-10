const config = require('../config');
const { launchBrowser, configureUserAgent } = require('../utils/browserPool');
const { setTimeout: delay } = require('node:timers/promises');

const LOGIN_URL = 'https://www.douyin.com/';
const CLOSE_TIMEOUT_MS = 10000;

/**
 * 等待手动登录产生会话 Cookie，仅判断登录标记是否存在
 */
async function waitForLogin(page, signal) {
  while (!signal.aborted) {
    const cookies = await page.cookies(LOGIN_URL).catch(() => []);
    if (cookies.some(({ name, value }) => name === 'sessionid' && value)) {
      return true;
    }
    await delay(1000, undefined, { signal }).catch(() => null);
  }
  return false;
}

/**
 * 等待 Chromium 正常关闭并写回浏览器会话
 */
async function closeBrowser(browser) {
  const timeout = new AbortController();
  try {
    await Promise.race([
      browser.close(),
      delay(CLOSE_TIMEOUT_MS, undefined, { signal: timeout.signal }).then(() => {
        throw new Error('等待会话浏览器关闭超时，请确认浏览器已退出后再启动服务');
      })
    ]);
  } finally {
    timeout.abort();
  }
}

async function main() {
  if (!config.douyin.userDataDir) {
    throw new Error('请先在 backend/.env 设置 DOUYIN_BROWSER_USER_DATA_DIR');
  }

  const targetUrl = process.argv[2] || LOGIN_URL;
  const target = new URL(targetUrl);
  if (target.protocol !== 'https:' || (target.hostname !== 'douyin.com' && !target.hostname.endsWith('.douyin.com'))) {
    throw new Error('会话初始化请使用 HTTPS 抖音页面链接');
  }
  const browser = await launchBrowser({ headless: false });
  const cancellation = new AbortController();
  const stop = () => cancellation.abort();
  browser.once('disconnected', stop);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let loggedIn = false;
  try {
    const page = await browser.newPage();
    await configureUserAgent(page);
    console.log('请在浏览器中手动登录抖音。检测到登录会话后，命令会自动关闭浏览器。');
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {
      console.log('页面加载未完成，可在浏览器中手动刷新。');
    });
    loggedIn = await waitForLogin(page, cancellation.signal);
    if (loggedIn) console.log('已检测到抖音登录会话，正在关闭浏览器并保存会话。');
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await closeBrowser(browser);
  }
  if (!loggedIn) {
    throw new Error('会话浏览器已关闭，未检测到抖音登录会话');
  }
  console.log('登录会话已保存，可以运行 pnpm start。');
}

main().then(
  () => process.stdout.write('', () => process.exit(0)),
  (error) => process.stderr.write(`${error.message}\n`, () => process.exit(1))
);
