import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const validator = ['scripts/validate-runtime-env.mjs']

function runValidator(environment: NodeJS.ProcessEnv) {
  try {
    return {
      status: 0,
      output: execFileSync(process.execPath, validator, {
        cwd: process.cwd(),
        env: environment,
        encoding: 'utf8',
      }),
    }
  } catch (error) {
    const failure = error as { status?: number; stderr?: string; stdout?: string }
    return {
      status: failure.status ?? 1,
      output: `${failure.stdout ?? ''}${failure.stderr ?? ''}`,
    }
  }
}

describe('runtime environment validator', () => {
  it('refuses to start when a required admin credential is a committed template value', () => {
    const result = runValidator({
      ...process.env,
      NODE_ENV: 'production',
      ADMIN_USERNAME: 'alireza',
      ADMIN_PASSWORD: 'REPLACE_WITH_ADMIN_PASSWORD',
      ADMIN_SESSION_SECRET: 'REPLACE_WITH_SESSION_SECRET_AT_LEAST_32_CHARS',
    })

    expect(result.status).toBe(1)
    expect(result.output).toContain('ADMIN_PASSWORD must not use a template value')
  })

  it('accepts non-template production credentials that meet the application minimums', () => {
    const result = runValidator({
      ...process.env,
      NODE_ENV: 'production',
      ADMIN_USERNAME: 'alireza',
      ADMIN_PASSWORD: 'correct-horse-battery-staple',
      ADMIN_SESSION_SECRET: 'a'.repeat(32),
    })

    expect(result.status).toBe(0)
    expect(result.output).toContain('Runtime environment validated')
  })

  it('refuses a short API token even when no session credentials are supplied', () => {
    const result = runValidator({
      ...process.env,
      NODE_ENV: 'production',
      ADMIN_USERNAME: '',
      ADMIN_PASSWORD: '',
      ADMIN_SESSION_SECRET: '',
      ADMIN_API_TOKEN: 'too-short',
    })

    expect(result.status).toBe(1)
    expect(result.output).toContain('ADMIN_API_TOKEN must be at least 16 characters')
  })

  it('requires a persistent database location for the Compose runtime', () => {
    const result = runValidator({
      ...process.env,
      NODE_ENV: 'production',
      RUNTIME_ENV_VALIDATION_MODE: 'container',
      ADMIN_API_TOKEN: 'a'.repeat(16),
      DATABASE_URL: 'file:./custom.db',
    })

    expect(result.status).toBe(1)
    expect(result.output).toContain('DATABASE_URL must be an absolute SQLite file URL')
  })

  it('rejects a valid SQLite path when the configured volume is absent', () => {
    const result = runValidator({
      ...process.env,
      NODE_ENV: 'production',
      RUNTIME_ENV_VALIDATION_MODE: 'container',
      ADMIN_API_TOKEN: 'a'.repeat(16),
      DATABASE_URL: 'file:/var/lib/my-portfolio/custom.db',
    })

    expect(result.status).toBe(1)
    expect(result.output).toContain('SQLite data volume must be mounted')
  })

  it('rejects a traversal path that only appears to start inside the mounted database directory', () => {
    const result = runValidator({
      ...process.env,
      NODE_ENV: 'production',
      RUNTIME_ENV_VALIDATION_MODE: 'container',
      ADMIN_API_TOKEN: 'a'.repeat(16),
      DATABASE_URL: 'file:/var/lib/my-portfolio/../../tmp/lost.db',
    })

    expect(result.status).toBe(1)
    expect(result.output).toContain('DATABASE_URL must resolve inside the mounted /var/lib/my-portfolio directory')
  })

  it('rejects a non-SQLite database URL for the SQLite Compose image', () => {
    const result = runValidator({
      ...process.env,
      NODE_ENV: 'production',
      RUNTIME_ENV_VALIDATION_MODE: 'container',
      ADMIN_API_TOKEN: 'a'.repeat(16),
      DATABASE_URL: 'postgresql://not-a-real-host/example',
    })

    expect(result.status).toBe(1)
    expect(result.output).toContain('DATABASE_URL must be an absolute SQLite file URL')
  })
  it('rejects a noncanonical URL even when URL normalization puts it inside the volume', () => {
    const result = runValidator({
      ...process.env,
      NODE_ENV: 'production',
      RUNTIME_ENV_VALIDATION_MODE: 'container',
      ADMIN_API_TOKEN: 'a'.repeat(16),
      DATABASE_URL: 'file:/tmp/../var/lib/my-portfolio/custom.db',
    })

    expect(result.status).toBe(1)
    expect(result.output).toContain('DATABASE_URL must use a plain absolute SQLite file path')
  })
})
