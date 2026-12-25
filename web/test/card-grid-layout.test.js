import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const webDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function findBrowser() {
  const candidates = [
    globalThis.process?.env.CHROME_BIN,
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter(Boolean)

  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK)
      return candidate
    } catch {
      // Try the next browser location.
    }
  }
  return ''
}

async function componentStyle(file) {
  const source = await readFile(join(webDir, 'src/pages', file), 'utf8')
  const match = source.match(/<style scoped>([\s\S]*?)<\/style>/)
  assert.ok(match, `${file} should contain a scoped component stylesheet`)
  return match[1]
}

function card(content) {
  return `<article class="card">${content}</article>`
}

function connector(content, tag = 'article') {
  return `<${tag} class="connector-card">${content}</${tag}>`
}

const cases = {
  agents: {
    width: 1200,
    items: '.cards > article',
    footers: '.cards > article > footer',
    html: `
      <main class="agents-page"><div class="viewport"><div class="content"><div class="cards">
        <article>
          <div class="card-title"><span class="mark"></span><div><h2>短卡片</h2><div class="badges"><span class="badge source">平台预置</span></div></div></div>
          <p class="summary">一句简介。</p>
          <footer><div class="meta"><span>作者 · 平台</span></div><button class="chat-action">开始对话</button></footer>
        </article>
        <article>
          <div class="card-title"><span class="mark"></span><div><h2>带标签和任务示例的卡片</h2><div class="badges"><span class="badge source">市场智能体</span><span class="badge domain">业务数据</span></div></div></div>
          <ul class="tags"><li class="badge skill">查询</li><li class="badge skill">分析</li></ul>
          <p class="summary">这段简介会占据多行，用来说明可选内容会改变卡片正文的高度。</p>
          <div class="example"><small>可以这样问</small><p>请帮我查询本周的业务数据并汇总变化。</p></div>
          <footer><div class="meta"><span>作者 · 测试用户</span><span>你已使用 5 次</span></div><button class="chat-action">开始对话</button></footer>
        </article>
        <article>
          <div class="card-title"><span class="mark"></span><div><h2>另一张卡片</h2></div></div>
          <p class="summary">只有简介和页脚。</p>
          <footer><div class="meta"><span>作者 · 测试用户</span></div><button class="chat-action">开始对话</button></footer>
        </article>
      </div></div></div></main>
    `,
  },
  connectorCatalog: {
    width: 1200,
    items: '.card-grid > .connector-card',
    footers: '.card-grid > .connector-card > .card-foot',
    html: `
      <main class="connectors"><div class="content"><div class="card-grid">
        ${connector(`
          <div class="card-top"><span class="system-mark"></span><div class="card-heading"><h2>短连接器</h2><div class="badges"><span class="badge source">系统</span></div></div></div>
          <p>简短说明。</p>
          <div class="card-foot"><span>作者</span><span class="tool-count">2 个工具</span></div>
          <button class="ghost-btn">登录连接器</button>
        `)}
        ${connector(`
          <div class="card-top"><span class="system-mark"></span><div class="card-heading"><h2>名称会换行的连接器</h2><div class="badges"><span class="badge source">业务系统</span><span class="badge">分类</span><span class="status">已发布</span></div></div></div>
          <p>这段说明会占满两行并且与第一张卡片的内容高度不同。</p>
          <div class="card-foot"><span>作者</span><span class="tool-count">12 个工具</span></div>
          <button class="ghost-btn">登录连接器</button>
        `)}
      </div></div></main>
    `,
  },
  connectorMarket: {
    width: 1200,
    items: '.card-grid > .connector-card',
    footers: '.card-grid > .connector-card > .card-foot',
    html: `
      <main class="connectors"><div class="content"><div class="card-grid">
        ${connector(`
          <div class="card-top"><span class="system-mark"></span><div class="card-heading"><h2>短连接器</h2><div class="badges"><span class="badge source">系统</span></div></div></div>
          <p>简短说明。</p>
          <div class="card-foot"><span>作者</span><span class="tool-count">2 个工具</span></div>
        `, 'button')}
        ${connector(`
          <div class="card-top"><span class="system-mark"></span><div class="card-heading"><h2>名称会换行的连接器</h2><div class="badges"><span class="badge source">业务系统</span><span class="badge">分类</span><span class="status">已发布</span></div></div></div>
          <p>这段说明会占满两行并且与第一张卡片的内容高度不同。</p>
          <div class="card-foot"><span>作者</span><span class="tool-count">12 个工具</span></div>
        `, 'button')}
      </div></div></main>
    `,
  },
  artifacts: {
    width: 1200,
    items: '.grid > .card',
    footers: '.grid > .card > .card-footer',
    html: `
      <main class="library"><section class="body"><div class="grid">
        ${card(`
          <div class="card-top"><span class="card-icon"></span><span class="card-kind">网页</span><span class="card-time">刚刚</span></div>
          <h3>未分享的作品</h3>
          <div class="card-footer"><p class="card-meta">第 1 版 · 1 个文件</p></div>
        `)}
        ${card(`
          <div class="card-top"><span class="card-icon"></span><span class="card-kind">文档</span><span class="card-time">刚刚</span></div>
          <h3>已发布到市场的作品</h3>
          <div class="card-footer"><p class="card-meta">第 3 版 · 4 个文件 · 来自「一段很长的会话标题」</p><p class="card-share">已发布到市场</p></div>
        `)}
      </div></section></main>
    `,
  },
  market: {
    width: 1200,
    items: '.grid > .card',
    footers: '.grid > .card > .card-meta',
    html: `
      <main class="market"><section class="mk-body"><div class="grid">
        <a class="card" href="#">
          <div class="card-top"><span class="card-icon"></span><span class="card-kind">网页</span><span class="card-time">刚刚</span></div>
          <h3>没有简介的作品</h3>
          <p class="card-meta"><span class="by">作者</span><span class="dot">·</span>2 个文件<span class="views">8</span></p>
        </a>
        <a class="card" href="#">
          <div class="card-top"><span class="card-icon"></span><span class="card-kind">文档</span><span class="card-time">刚刚</span></div>
          <h3>带两行简介的作品</h3>
          <p class="card-summary">这段摘要占满两行，用来制造同一行卡片正文高度的差异。</p>
          <p class="card-meta"><span class="by">作者</span><span class="dot">·</span>6 个文件<span class="views">21</span></p>
        </a>
      </div></section></main>
    `,
  },
  skills: {
    width: 1000,
    items: '.card-grid > .skill-card',
    footers: '.card-grid > .skill-card > .card-foot',
    html: `
      <main class="skills"><div class="viewport"><div class="content"><div class="card-grid">
        <button class="skill-card">
          <div class="card-top"><span class="skill-mark">A</span><div class="card-heading"><h2>短技能</h2></div></div>
          <p>一句话说明。</p>
          <div class="card-foot">企业内部</div>
        </button>
        <button class="skill-card">
          <div class="card-top"><span class="skill-mark">B</span><div class="card-heading"><h2>名称更长的另一个技能</h2><span class="skill-name">long-skill-name</span></div></div>
          <p>两行技能说明会占据更多正文高度。</p>
          <div class="card-foot">企业内部</div>
        </button>
      </div></div></div></main>
    `,
  },
}

for (const name of ['agents', 'connectorCatalog', 'connectorMarket', 'artifacts', 'market', 'skills']) {
  cases[`${name}Mobile`] = {
    ...cases[name],
    width: 390,
    singleColumn: true,
  }
}

const pageFiles = {
  agents: 'AgentsPage.vue',
  agentsMobile: 'AgentsPage.vue',
  connectorCatalog: 'ConnectorsPage.vue',
  connectorCatalogMobile: 'ConnectorsPage.vue',
  connectorMarket: 'ConnectorsPage.vue',
  connectorMarketMobile: 'ConnectorsPage.vue',
  artifacts: 'ArtifactsPage.vue',
  artifactsMobile: 'ArtifactsPage.vue',
  market: 'MarketPage.vue',
  marketMobile: 'MarketPage.vue',
  skills: 'SkillsPage.vue',
  skillsMobile: 'SkillsPage.vue',
}

function fixtureHtml(styles) {
  const payload = Object.fromEntries(Object.entries(cases).map(([name, item]) => [
    name,
    { ...item, css: styles[name] },
  ]))
  const json = JSON.stringify(payload).replaceAll('<', '\\u003c')
  return `<!doctype html>
<html>
<head><meta charset="utf-8"></head>
<body>
<pre id="result">pending</pre>
<script>
const cases = ${json};
const base = \`
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; width: 100%; }
  button { font: inherit; }
  :root {
    --background: #fff;
    --foreground: #111;
    --muted: #eee;
    --muted-foreground: #666;
    --border: #ccc;
    --secondary: #f3f3f3;
    --brand-accent: #5566aa;
    --warning: #a60;
    --radius-md: 10px;
    --radius-lg: 14px;
    --head-h: 56px;
    --font-mono: monospace;
    font-family: sans-serif;
    line-height: 1.5;
  }
\`;
const result = {};
for (const [name, item] of Object.entries(cases)) {
  const host = document.createElement('div');
  host.style.width = item.width + 'px';
  host.style.display = 'block';
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = base + item.css;
  root.append(style);
  const canvas = document.createElement('div');
  canvas.innerHTML = item.html;
  root.append(canvas);
  const items = [...root.querySelectorAll(item.items)];
  const footers = [...root.querySelectorAll(item.footers)];
  const heights = items.map(node => node.getBoundingClientRect().height);
  const tops = items.map(node => node.getBoundingClientRect().top);
  const bottomOffsets = items.map((node, index) => {
    const card = node.getBoundingClientRect();
    const footer = footers[index]?.getBoundingClientRect();
    return footer ? card.bottom - footer.bottom : null;
  });
  const overflow = host.scrollWidth > host.clientWidth + 1 ||
    items.some(node => node.scrollWidth > node.clientWidth + 1);
  result[name] = { heights, tops, bottomOffsets, overflow };
}
document.querySelector('#result').textContent = JSON.stringify(result);
</script>
</body>
</html>`
}

const browser = await findBrowser()

test(
  'primary collection grids keep row heights equal and bottom lanes on one baseline',
  { skip: browser ? false : 'No Chromium/Chrome executable is available' },
  async () => {
    const styles = Object.fromEntries(await Promise.all(
      Object.entries(pageFiles).map(async ([name, file]) => [name, await componentStyle(file)]),
    ))
    const directory = await mkdtemp(join(tmpdir(), 'agent-card-layout-'))
    const fixture = join(directory, 'fixture.html')
    try {
      await writeFile(fixture, fixtureHtml(styles))
      const { stdout } = await execFileAsync(browser, [
        '--headless=new',
        '--disable-gpu',
        '--disable-extensions',
        '--disable-background-networking',
        '--no-first-run',
        '--no-default-browser-check',
        `--user-data-dir=${join(directory, 'profile')}`,
        '--virtual-time-budget=1000',
        '--dump-dom',
        pathToFileURL(fixture).href,
      ], { maxBuffer: 5 * 1024 * 1024 })
      const match = stdout.match(/<pre id="result">(\{.*?\})<\/pre>/s)
      assert.ok(match, 'rendered browser fixture should report card geometry')
      const geometry = JSON.parse(match[1])

      for (const [name, result] of Object.entries(geometry)) {
        assert.ok(result.heights.every(Number.isFinite), `${name} should render measurable cards`)
        assert.ok(result.bottomOffsets.every(Number.isFinite), `${name} should render measurable bottom lanes`)
        assert.equal(result.overflow, false, `${name} should not overflow horizontally`)
        if (name.endsWith('Mobile')) {
          assert.equal(
            new Set(result.tops.map(top => Math.round(top))).size,
            result.heights.length,
            `${name} cards should stack into separate natural-height rows`,
          )
        } else {
          assert.ok(
            Math.max(...result.heights) - Math.min(...result.heights) <= 1,
            `${name} cards in one row should have equal heights: ${result.heights.join(', ')}`,
          )
          assert.ok(
            Math.max(...result.bottomOffsets) - Math.min(...result.bottomOffsets) <= 1,
            `${name} bottom lanes should share one baseline: ${result.bottomOffsets.join(', ')}`,
          )
        }
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  },
)
