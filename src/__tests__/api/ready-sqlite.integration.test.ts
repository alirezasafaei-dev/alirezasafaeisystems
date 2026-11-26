import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)

it('returns 503 for an empty SQLite file and 200 after the project migrations', async () => {
  const fixtureRoot = join(process.cwd(), '.state', 'test-tmp')
  mkdirSync(fixtureRoot, { recursive: true })
  const fixture = mkdtempSync(join(fixtureRoot, 'sqlite-readiness-'))
  const databaseUrl = `file:${join(fixture, 'candidate.db').replaceAll('\\', '/')}`
  vi.stubEnv('DATABASE_URL', databaseUrl)
  const { db } = await import('@/lib/db')

  try {
    const { GET, HEAD } = await import('@/app/api/ready/route')
    const request = new NextRequest('http://localhost:3000/api/ready')
    await db.$queryRaw`SELECT 1`
    expect((await GET(request)).status).toBe(503)
    expect((await HEAD(request)).status).toBe(503)
    await db.$disconnect()

    execFileSync(process.execPath, [
      join(require.resolve('prisma/package.json'), '..', 'build', 'index.js'),
      'migrate', 'deploy', '--schema', 'prisma/schema.prisma',
    ], { env: { ...process.env, DATABASE_URL: databaseUrl } })

    expect((await GET(request)).status).toBe(200)
    expect((await HEAD(request)).status).toBe(200)
  } finally {
    await db.$disconnect()
    vi.unstubAllEnvs()
    rmSync(fixture, { recursive: true, force: true })
  }
}, 30_000)
