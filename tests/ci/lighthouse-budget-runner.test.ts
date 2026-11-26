import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  ensureHeadlessChromeFlags,
  evaluateLighthouseAssertions,
  metricValueFromReport,
  runLighthouseCollection,
  selectOptimisticValue,
  waitForServer,
} from '../../scripts/ci/run-lighthouse-budget.mjs'

type Report = {
  categories: Record<string, { score: number | null }>
  audits: Record<string, { numericValue?: number }>
}

function report({ performance = 0.8, accessibility = 0.95, lcp = 3200 }: {
  performance?: number
  accessibility?: number
  lcp?: number
} = {}): Report {
  return {
    categories: {
      performance: { score: performance },
      accessibility: { score: accessibility },
      'best-practices': { score: 0.95 },
      seo: { score: 0.98 },
    },
    audits: {
      'first-contentful-paint': { numericValue: 1800 },
      'largest-contentful-paint': { numericValue: lcp },
      'cumulative-layout-shift': { numericValue: 0.05 },
      interactive: { numericValue: 3500 },
      'speed-index': { numericValue: 3000 },
    },
  }
}

function fakeServerProcess() {
  const processEmitter = new EventEmitter() as EventEmitter & { exitCode: number | null }
  processEmitter.exitCode = null
  return processEmitter
}

async function closeServer(server: ReturnType<typeof createServer>) {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.close((error) => error ? rejectPromise(error) : resolvePromise())
  })
}

async function reservePort() {
  const server = createServer()
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(0, '127.0.0.1', resolvePromise)
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    await closeServer(server)
    throw new Error('failed to reserve an ephemeral TCP port')
  }
  const port = address.port
  await closeServer(server)
  return port
}

async function runNodeScript(args: string[], env: NodeJS.ProcessEnv) {
  return await new Promise<{ code: number | null, stderr: string }>((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, args, {
      cwd: process.cwd(),
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.once('error', rejectPromise)
    child.once('exit', (code) => resolvePromise({ code, stderr }))
  })
}

describe('Lighthouse budget runner contract', () => {
  it('preserves the existing Lighthouse budget thresholds and severities', () => {
    const config = JSON.parse(readFileSync('lighthouserc.json', 'utf8'))
    expect(config.ci.collect.numberOfRuns).toBe(3)
    expect(config.ci.collect.startServerCommand).toBe('pnpm run build && node .next/standalone/server.js')
    expect(config.ci.assert.assertions).toEqual({
      'categories:performance': ['warn', { minScore: 0.75 }],
      'categories:accessibility': ['error', { minScore: 0.92 }],
      'categories:best-practices': ['error', { minScore: 0.93 }],
      'categories:seo': ['error', { minScore: 0.96 }],
      'first-contentful-paint': ['warn', { maxNumericValue: 2500 }],
      'largest-contentful-paint': ['warn', { maxNumericValue: 4000 }],
      'cumulative-layout-shift': ['warn', { maxNumericValue: 0.2 }],
      interactive: ['warn', { maxNumericValue: 5000 }],
      'speed-index': ['warn', { maxNumericValue: 4500 }],
    })
  })

  it('adds headless mode for direct Lighthouse CLI collection without changing the configured Chrome flags', () => {
    const configured = '--no-sandbox --disable-dev-shm-usage --no-proxy-server --allow-insecure-localhost'
    expect(ensureHeadlessChromeFlags(configured)).toBe(`${configured} --headless`)
    expect(ensureHeadlessChromeFlags(`${configured} --headless`)).toBe(`${configured} --headless`)
    expect(ensureHeadlessChromeFlags(`${configured} --headless=new`)).toBe(`${configured} --headless=new`)
  })

  it('retries NO_NAVSTART once and then succeeds', async () => {
    const execute = vi.fn()
      .mockRejectedValueOnce(new Error('trace failed (NO_NAVSTART)'))
      .mockResolvedValueOnce(undefined)

    await expect(runLighthouseCollection(['exec', 'lighthouse'], execute)).resolves.toBeUndefined()
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('fails after a second NO_NAVSTART and never retries arbitrary failures', async () => {
    const repeatedNavStart = vi.fn().mockRejectedValue(new Error('trace failed (NO_NAVSTART)'))
    await expect(runLighthouseCollection([], repeatedNavStart)).rejects.toThrow('NO_NAVSTART')
    expect(repeatedNavStart).toHaveBeenCalledTimes(2)

    const budgetFailure = vi.fn().mockRejectedValue(new Error('categories:accessibility below budget'))
    await expect(runLighthouseCollection([], budgetFailure)).rejects.toThrow('below budget')
    expect(budgetFailure).toHaveBeenCalledTimes(1)
  })

  it('uses optimistic aggregation: maximum score for minimum-score gates and minimum duration for maximum-value gates', () => {
    expect(selectOptimisticValue([0.74, 0.8, 0.77], 'minScore')).toBe(0.8)
    expect(selectOptimisticValue([4100, 3600, 3900], 'maxNumericValue')).toBe(3600)
  })

  it('reads category scores and audit numeric values without conflating the two namespaces', () => {
    const sample = report({ performance: 0.82, lcp: 3100 })
    expect(metricValueFromReport(sample, 'categories:performance')).toBe(0.82)
    expect(metricValueFromReport(sample, 'largest-contentful-paint')).toBe(3100)
  })

  it('fails only error-level assertions while retaining warning-level budget misses as warnings', () => {
    const result = evaluateLighthouseAssertions(
      [
        report({ performance: 0.7, accessibility: 0.9, lcp: 4500 }),
        report({ performance: 0.72, accessibility: 0.91, lcp: 4300 }),
        report({ performance: 0.73, accessibility: 0.9, lcp: 4200 }),
      ],
      {
        'categories:performance': ['warn', { minScore: 0.75 }],
        'categories:accessibility': ['error', { minScore: 0.92 }],
        'largest-contentful-paint': ['warn', { maxNumericValue: 4000 }],
      },
    )

    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining('categories:performance'),
      expect.stringContaining('largest-contentful-paint'),
    ]))
    expect(result.failures).toEqual([
      expect.stringContaining('categories:accessibility'),
    ])
  })

  it('fails closed when a configured metric is absent from every report', () => {
    const result = evaluateLighthouseAssertions(
      [report(), report(), report()],
      { 'total-blocking-time': ['error', { maxNumericValue: 300 }] },
    )
    expect(result.failures).toEqual([
      expect.stringContaining('total-blocking-time'),
    ])
  })

  it('requires a successful 2xx response before declaring the start server ready', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))

    try {
      await waitForServer('http://127.0.0.1:3100/', 2500, fakeServerProcess())
      expect(fetchMock).toHaveBeenCalledTimes(2)
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('propagates start-server spawn errors through the readiness promise', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('connection refused'))
    const serverProcess = fakeServerProcess()
    serverProcess.on('error', () => {})
    const readiness = waitForServer('http://127.0.0.1:9/', 1200, serverProcess)
    setTimeout(() => serverProcess.emit('error', new Error('intentional spawn failure')), 20)

    try {
      await expect(readiness).rejects.toThrow('intentional spawn failure')
    } finally {
      fetchMock.mockRestore()
    }
  })

  it('persists budget-summary.json when Lighthouse collection rejects', async () => {
    const fixtureRoot = resolve('.state/test-tmp')
    mkdirSync(fixtureRoot, { recursive: true })
    const tempRoot = mkdtempSync(join(fixtureRoot, 'lighthouse-runner-'))
    try {
      const port = await reservePort()
      const serverScript = join(tempRoot, 'server.cjs')
      const configPath = join(tempRoot, 'lighthouserc.json')
      const outDir = join(tempRoot, 'artifacts')
      const runner = join(tempRoot, 'run-lighthouse-budget.mjs')
      const packageDir = join(tempRoot, 'node_modules', 'lighthouse')
      mkdirSync(packageDir, { recursive: true })
      copyFileSync(resolve('scripts/ci/run-lighthouse-budget.mjs'), runner)
      writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ bin: { lighthouse: 'cli.cjs' } }))
      writeFileSync(serverScript, `const http = require('node:http')\nconst server = http.createServer((_req, res) => { res.statusCode = 204; res.end() })\nserver.listen(${port}, '127.0.0.1')\n`)
      writeFileSync(join(packageDir, 'cli.cjs'), `const assert = require('node:assert/strict')
assert.ok(process.argv.includes('--chrome-flags=--no-sandbox --disable-dev-shm-usage --headless'))
assert.ok(process.argv.includes('http://127.0.0.1:${port}/?a=1&b=2'))
process.stderr.write('intentional fake Lighthouse failure\\n')
process.exit(42)
`)
      writeFileSync(configPath, `${JSON.stringify({
        ci: {
          collect: {
            url: [`http://127.0.0.1:${port}/?a=1&b=2`],
            numberOfRuns: 1,
            startServerCommand: `"${process.execPath}" "${serverScript}"`,
            startServerReadyTimeout: 5000,
            settings: { chromeFlags: '--no-sandbox --disable-dev-shm-usage' },
          },
          assert: {
            assertions: {
              'categories:accessibility': ['error', { minScore: 0.92 }],
            },
          },
        },
      }, null, 2)}\n`)

      const result = await runNodeScript([
        runner,
        '--config', configPath,
        '--out-dir', outDir,
      ], { ...process.env, CHROME_PATH: process.execPath })

      expect(result.code).toBe(1)
      expect(result.stderr).toContain('intentional fake Lighthouse failure')
      expect(existsSync(join(outDir, 'budget-summary.json'))).toBe(true)
      await vi.waitFor(async () => {
        await expect(fetch("http://127.0.0.1:" + port)).rejects.toThrow()
      })
    } finally {
      rmSync(tempRoot, { recursive: true, force: true })
    }
  })
})
