#!/usr/bin/env node
import { Command, Option } from 'commander'
import { create } from './commands/create.js'
import { connect, list, protect, remove, show } from './commands/instances.js'
import { scale } from './commands/scale.js'
import { storageAutoscale, storageResize, storageShow } from './commands/storage.js'
import { importCancel, importCheck, importStart, importStatus, importSwitch } from './commands/import.js'
import { login } from './commands/login.js'
import { logout } from './commands/logout.js'
import { whoami } from './commands/whoami.js'
import { tryTrial } from './commands/try.js'
import { tokensCreate, tokensList, tokensRevoke } from './commands/tokens.js'
import { connectionsCancel, connectionsList, connectionsTerminate } from './commands/connections.js'
import { ApiError, NotAuthenticatedError } from './api.js'
import { fail } from './output.js'
import { VERSION } from './version.js'

/** `--scope a,b --scope c` accumulates rather than overwriting. */
function collectScopeOption(value: string, previous: string[]): string[] {
    return [...previous, ...value.split(',').map((s) => s.trim()).filter(Boolean)]
}

const program = new Command()

program
    .name('zektor')
    .description('Command-line client for Zektor.io managed databases and caches')
    .version(VERSION)

program
    .command('login')
    .description('Store an access token for this machine')
    .option(
        '--token <token>',
        'Token to use instead of being prompted. Prefer the prompt: an argument lands in your shell history.'
    )
    .action(async (options) => {
        await login(options)
    })

program
    .command('logout')
    .description('Remove the stored token from this machine (does not revoke it)')
    .action(async () => {
        await logout()
    })

program
    .command('try')
    .description('Get a Postgres database for the next hour: no account, no card')
    .option('--json', 'Emit JSON on stdout')
    .action(async (options) => {
        await tryTrial(options)
    })

program
    .command('whoami')
    .description('Show which account the current token belongs to')
    .option('--json', 'Emit JSON on stdout')
    .action(async (options) => {
        await whoami(options)
    })

/** Shared by `db` and `cache`, so the two differ only in which group they create. */
function addCreate(parent: Command, group: 'database' | 'cache') {
    parent
        .command('create')
        .description(`Provision a ${group}`)
        .requiredOption('--name <name>', 'Instance name')
        .option('--tier <plan>', 'Plan name, e.g. AKPG-5, AKMD-10 or AKVK-1 (required)')
        .option('--engine <engine>', 'Engine and optional version, e.g. postgres@17 or mariadb@12.3')
        .option('--region <region>', 'Region name or city, e.g. fsn1 (required)')
        .option(
            '--copies <n>',
            'Databases only: 3 for high availability, each copy on its own server and billed as a database'
        )
        .option(
            '--storage <storage>',
            "Not supported: storage starts at the plan's included storage; grow it with `zektor storage resize`"
        )
        .option('--wait', 'Wait until it is ready; exit non-zero if creating it fails')
        .option('--json', 'Emit JSON on stdout')
        .action(async (options) => {
            await create(group, options)
        })
}

const db = program.command('db').description('Managed databases')
addCreate(db, 'database')

db.command('protect <id>')
    .description('Turn deletion protection on: deleting the database is refused until it is off')
    .action(async (id) => {
        await protect(id, true)
    })

db.command('unprotect <id>')
    .description('Turn deletion protection off')
    .action(async (id) => {
        await protect(id, false)
    })

const cache = program.command('cache').description('Managed caches')
addCreate(cache, 'cache')

program
    .command('list')
    .description('List your instances')
    .option('--json', 'Emit JSON on stdout')
    .action(async (options) => {
        await list(options)
    })

program
    .command('show <id>')
    .description('Show one instance')
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await show(id, options)
    })

program
    .command('delete <id>')
    .description('Delete an instance and its data')
    .option('--yes', 'Skip the confirmation prompt')
    .action(async (id, options) => {
        await remove(id, options)
    })

program
    .command('scale <id>')
    .description('Move an instance to another plan')
    .requiredOption('--tier <plan>', 'Target plan, e.g. AKPG-10')
    .option('--yes', 'Skip the confirmation prompt')
    .option('--wait', 'Wait until the move has finished; exit non-zero if it fails')
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await scale(id, options)
    })

const storage = program
    .command('storage')
    .description('Postgres and MariaDB storage: size, growth (grow-only) and automatic growth')

storage
    .command('show <id>')
    .description('Show size, usage, cost above the plan and automatic growth')
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await storageShow(id, options)
    })

storage
    .command('resize <id>')
    .description('Grow storage. It never shrinks; GB above the plan cost €0.15/GB/month.')
    .requiredOption('--size <gb>', 'New size in whole GB, larger than now, at most 1000')
    .option('--wait', 'Wait until the change has finished; exit non-zero if it fails')
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await storageResize(id, options)
    })

storage
    .command('autoscale <id>')
    .description('Turn automatic growth on or off and set its limit')
    .option('--on', 'Turn automatic growth on')
    .option('--off', 'Turn automatic growth off')
    .option('--limit <gb>', 'Largest size automatic growth may reach')
    // Ignored since storage only grows; still parsed so 1.6 scripts keep running.
    .addOption(new Option('--min <gb>').hideHelp())
    .addOption(new Option('--up-only <yes|no>').hideHelp())
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await storageAutoscale(id, options)
    })

const connections = program
    .command('connections')
    .description("PostgreSQL client connections: list them, cancel one's query, terminate one")

connections
    .command('list <id>')
    .description("List the database's client connections")
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await connectionsList(id, options)
    })

connections
    .command('cancel <id> <pid>')
    .description("Cancel a connection's running query; the connection stays")
    .action(async (id, pid) => {
        await connectionsCancel(id, pid)
    })

connections
    .command('terminate <id> <pid>')
    .description('End a connection; its open transaction is rolled back')
    .option('--yes', 'Skip the confirmation prompt')
    .action(async (id, pid, options) => {
        await connectionsTerminate(id, pid, options)
    })

/**
 * `zektor tokens` — mint narrower credentials from the one you already hold.
 *
 * Every token this creates is weaker than the one creating it: the backend
 * intersects the scopes, caps the expiry at your own, and carries over any
 * instance pin. That is what makes it safe to run unattended — a token in CI
 * cannot use this to widen itself, only to hand something narrower to whatever
 * it spawns. Revoking a token revokes everything it minted.
 */
const imports = program
    .command('import')
    .description(
        'Move a Postgres database in from another provider, live. The connection string is read from ' +
            'ZEKTOR_IMPORT_SOURCE or stdin.'
    )

imports
    .command('check <id>')
    .description('Connect to the other database and say whether it can be imported into this empty one')
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await importCheck(id, options)
    })

imports
    .command('start <id>')
    .description('Start the live copy: schema, rows, then it follows writes until you switch')
    .option('--allow-replica-identity-full', 'Set REPLICA IDENTITY FULL on tables without a primary key in the other database')
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await importStart(id, options)
    })

imports
    .command('status <id>')
    .description('Show the latest import')
    .option('--wait', 'Wait until every table is copied, or it ends')
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await importStatus(id, options)
    })

imports
    .command('switch <id>')
    .description('Make the other database read-only, wait for the last write, compare, and switch')
    .option('--app-stopped', "Your app is stopped (needed when the other database's user doesn't own it)")
    .option('--wait', 'Wait until the switch is done; exit non-zero if it is not')
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await importSwitch(id, options)
    })

imports
    .command('cancel <id>')
    .description('End the import; the tables copied so far are removed here')
    .option('--json', 'Emit JSON on stdout')
    .action(async (id, options) => {
        await importCancel(id, options)
    })

const tokens = program.command('tokens').description('Personal access tokens')

tokens
    .command('list')
    .description('List your tokens')
    .option('--json', 'Emit JSON on stdout')
    .action(async (options) => {
        await tokensList(options)
    })

tokens
    .command('create')
    .description('Mint a narrower token from the one you are using')
    .requiredOption('--name <name>', 'Label for the token, e.g. "ci" or "agent-44"')
    .option(
        '--scope <scope>',
        'Scope to grant; repeatable or comma-separated. Defaults to everything your own token has.',
        collectScopeOption,
        [] as string[]
    )
    .requiredOption('--expires <when>', 'When it dies: 30m, 12h, 7d, or an ISO date')
    .option('--instance <id>', 'Pin the token to one instance')
    .option('--json', 'Emit JSON on stdout')
    .action(async (options) => {
        await tokensCreate(options)
    })

tokens
    .command('revoke <id>')
    .description('Revoke a token, and everything it minted')
    .option('--yes', 'Skip the confirmation prompt')
    .action(async (id, options) => {
        await tokensRevoke(id, options)
    })

/**
 * `zektor mcp` — serve the API to an MCP client over stdio.
 *
 * Imported lazily. The MCP SDK is by far the heaviest thing in the dependency
 * tree, and loading it on every `zektor list` would be a cost paid by everyone
 * to benefit the few who wire this into an editor.
 */
program
    .command('mcp')
    .description('Run as an MCP server over stdio (for editors and agents)')
    .action(async () => {
        const { startMcpServer } = await import('./mcp.js')
        await startMcpServer()
    })

program
    .command('connect <id>')
    .description('Open a redis-cli or mariadb session, or print how to connect to Postgres')
    .action(async (id) => {
        await connect(id)
    })

/**
 * Every failure exits with a message, never a stack trace.
 *
 * A rejected top-level `await` in an ESM module surfaces as an *uncaught
 * exception*, not an unhandled rejection, so listening for the latter alone
 * left commands printing Node's default trace. Catch the await itself; the
 * listener stays for anything that escapes a detached promise.
 */
function reportAndExit(reason: unknown): never {
    if (reason instanceof NotAuthenticatedError || reason instanceof ApiError)
        fail(reason.message)

    fail(reason instanceof Error ? reason.message : String(reason))
}

process.on('unhandledRejection', reportAndExit)

try {
    await program.parseAsync(process.argv)
} catch (error) {
    reportAndExit(error)
}
