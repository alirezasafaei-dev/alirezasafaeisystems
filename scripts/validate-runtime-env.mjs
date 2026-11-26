import { accessSync, constants, readFileSync, realpathSync, lstatSync } from 'node:fs'
import { posix as path } from 'node:path'

const templateValue = /^(?:REPLACE_|change-me$|your-|not-configured$)/i
const sqliteDataDirectory = '/var/lib/my-portfolio'

const requiredSessionValues = [
  'ADMIN_USERNAME',
  'ADMIN_PASSWORD',
  'ADMIN_SESSION_SECRET',
]

function fail(message) {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

for (const name of [...requiredSessionValues, 'ADMIN_API_TOKEN']) {
  const value = process.env[name]
  if (value && templateValue.test(value)) {
    fail(`${name} must not use a template value`)
  }
}

const configuredSessionValues = requiredSessionValues.filter((name) => process.env[name])
const hasSessionCredentials = configuredSessionValues.length === requiredSessionValues.length
const hasApiToken = Boolean(process.env.ADMIN_API_TOKEN)
const containerRuntime = process.env.RUNTIME_ENV_VALIDATION_MODE === 'container'

if (hasApiToken && process.env.ADMIN_API_TOKEN.length < 16) {
  fail('ADMIN_API_TOKEN must be at least 16 characters')
}

if (hasSessionCredentials) {
  if (process.env.ADMIN_USERNAME.length < 3) {
    fail('ADMIN_USERNAME must be at least 3 characters')
  }
  if (process.env.ADMIN_PASSWORD.length < 8) {
    fail('ADMIN_PASSWORD must be at least 8 characters')
  }
  if (process.env.ADMIN_SESSION_SECRET.length < 32) {
    fail('ADMIN_SESSION_SECRET must be at least 32 characters')
  }
}

if (configuredSessionValues.length > 0 && !hasSessionCredentials) {
  fail('ADMIN_USERNAME, ADMIN_PASSWORD, and ADMIN_SESSION_SECRET must be configured together')
}

if (!hasSessionCredentials && !hasApiToken) {
  fail('A production admin authentication credential must be configured')
}

if (containerRuntime) {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    fail('DATABASE_URL must be configured for the Compose runtime')
  }
  if (!databaseUrl.startsWith('file:/')) {
    fail('DATABASE_URL must be an absolute SQLite file URL')
  }

  let databasePath
  try {
    const parsed = new URL(databaseUrl)
    if (parsed.protocol !== 'file:' || parsed.hostname || parsed.search || parsed.hash) {
      fail('DATABASE_URL must be an absolute SQLite file URL')
    }
    databasePath = decodeURIComponent(parsed.pathname)
    if (databasePath !== parsed.pathname || databasePath.includes('\\')) {
      fail('DATABASE_URL must use a plain absolute SQLite file path')
    }
  } catch {
    fail('DATABASE_URL must be an absolute SQLite file URL')
  }

  if (!databasePath.startsWith(`${sqliteDataDirectory}/`)) {
    fail('DATABASE_URL must resolve inside the mounted /var/lib/my-portfolio directory')
  }

  const canonicalUrl = databaseUrl === `file:${databasePath}` || databaseUrl === `file://${databasePath}`
  if (!canonicalUrl || path.normalize(databasePath) !== databasePath || databasePath.endsWith('/')) {
    fail('DATABASE_URL must use a plain absolute SQLite file path')
  }

  try {
    const mounts = process.platform === 'linux' ? readFileSync('/proc/self/mountinfo', 'utf8') : ''
    if (!mounts.split('\n').some((line) => line.split(' ')[4] === sqliteDataDirectory)) {
      fail('SQLite data volume must be mounted at /var/lib/my-portfolio')
    }
    const directory = path.dirname(databasePath)
    if (realpathSync(directory) !== directory) {
      fail('SQLite data directory must not use symbolic links')
    }
    accessSync(directory, constants.W_OK | constants.X_OK)
    const database = lstatSync(databasePath, { throwIfNoEntry: false })
    if (database && (realpathSync(databasePath) !== databasePath || !database.isFile())) {
      fail('SQLite database must be a regular file inside the volume')
    }
    if (database) accessSync(databasePath, constants.R_OK | constants.W_OK)
  } catch {
    fail('SQLite data volume and database must be writable by the application user')
  }
}

process.stdout.write('Runtime environment validated\n')
