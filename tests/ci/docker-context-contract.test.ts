import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const dockerignore = readFileSync('.dockerignore', 'utf8').split(/\r?\n/)
const dockerfile = readFileSync('Dockerfile', 'utf8')
const compose = readFileSync('docker-compose.yml', 'utf8')

describe('Docker build and runtime contracts', () => {
  it('keeps the lockfile in the build context while excluding private runtime state', () => {
    expect(dockerignore[0]).toBe('*')
    expect(dockerignore).toContain('!pnpm-lock.yaml')
    expect(dockerignore).toContain('.state')
    expect(dockerignore).toContain('.env')
    expect(dockerignore).toContain('.env.*')
    expect(dockerignore).toContain('**/*.db')
    expect(dockerignore).toContain('**/*.sqlite3')
    expect(dockerignore).toContain('**/*.pem')
    expect(dockerignore).toContain('**/.deploy.env')
    expect(dockerignore).not.toContain('!db/**')
    expect(dockerignore).toContain('src/__tests__')
    expect(dockerignore).toContain('src/**/*.test.ts')
    expect(dockerignore).toContain('src/**/*.test.tsx')
    expect(dockerfile).not.toMatch(/COPY.*\/app\/db/)
  })

  it('creates the mounted SQLite directory before dropping privileges', () => {
    const dataDirectory = dockerfile.indexOf('mkdir -p /var/lib/my-portfolio')
    const unprivilegedUser = dockerfile.indexOf('USER nextjs')

    expect(dataDirectory).toBeGreaterThan(-1)
    expect(dataDirectory).toBeLessThan(unprivilegedUser)
    expect(dockerfile).toContain('chown -R nextjs:nodejs /app /var/lib/my-portfolio')
  })

  it('provides the Prisma schema before pnpm postinstall generates the client', () => {
    const schemaCopy = dockerfile.indexOf('COPY prisma ./prisma')
    const install = dockerfile.indexOf('RUN pnpm install --frozen-lockfile')

    expect(schemaCopy).toBeGreaterThan(-1)
    expect(schemaCopy).toBeLessThan(install)
  })
  it('offers a manual migration task against the same volume as the web service', () => {
    expect(compose).toContain('profiles: [maintenance]')
    expect(compose).toContain('target: db-migrate')
    expect(compose.match(/asdev_data:\/var\/lib\/my-portfolio/g)).toHaveLength(2)
    expect(dockerfile).toContain('node_modules/prisma/build/index.js migrate deploy')
  })
})
