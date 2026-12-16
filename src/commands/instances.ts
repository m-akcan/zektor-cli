import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import { api, type ConnectionInfo } from '../api.js'
import { ask, data, fail, info } from '../output.js'
import { whyNotActive } from '../status.js'

/** `zektor list` — one line per instance, or JSON. */
export async function list(opts: { json?: boolean }): Promise<void> {
    const instances = await api.listInstances()

    if (opts.json) return data(instances, true)

    if (instances.length === 0) return info('No instances.')

    // Pad to the widest name so the columns line up without a table library.
    const width = Math.max(...instances.map((i) => i.name.length))

    for (const i of instances)
        data(
            `${String(i.id).padStart(4)}  ${i.name.padEnd(width)}  ${i.status.padEnd(9)}  ${
                i.pricingTier?.product ?? '?'
            }  ${i.location ?? ''}`,
            false
        )
}

/** `zektor show <id>` — the detail the dashboard shows, minus the chrome. */
export async function show(id: string, opts: { json?: boolean }): Promise<void> {
    const instance = await api.getInstance(id)

    if (opts.json) return data(instance, true)

    const rows: [string, string][] = [
        ['id', String(instance.id)],
        ['name', instance.name],
        ['status', instance.status],
        ['engine', instance.pricingTier?.product ?? '?'],
        ['plan', instance.pricingTier?.name ?? '?'],
        ...((instance.copies ?? 1) > 1
            ? ([
                  ['copies', `${instance.copies} (${instance.readyCopies ?? '?'} ready)`],
                  ...(instance.lastFailoverAt ? ([['failover', instance.lastFailoverAt]] as [string, string][]) : []),
              ] as [string, string][])
            : []),
        ['location', instance.location ?? ''],
        ['port', String(instance.port ?? '')],
        ['created', instance.createdAt ?? ''],
        ...(instance.deletionProtection ? ([['protected', 'yes: deleting is refused']] as [string, string][]) : []),
    ]

    for (const [key, value] of rows) data(`${key.padEnd(9)} ${value}`, false)
}

/** `zektor db protect <id>` and `zektor db unprotect <id>`: deletion protection on or off. */
export async function protect(id: string, on: boolean): Promise<void> {
    const instance = await api.setDeletionProtection(id, on)
    info(`Deletion protection is ${on ? 'on' : 'off'} for ${instance.name} (#${instance.id}).`)
}

/**
 * `zektor delete <id>`.
 *
 * Prompts unless `--yes`, and asks for the name rather than a bare y/n — the
 * point is to make you look at which instance you are about to destroy.
 */
export async function remove(id: string, opts: { yes?: boolean }): Promise<void> {
    const instance = await api.getInstance(id)
    if (instance.deletionProtection) fail('Turn off deletion protection first.')

    if (!opts.yes) {
        if (!process.stdin.isTTY)
            fail('Refusing to delete without a terminal to confirm at. Pass --yes if you mean it.')

        const answer = await ask(
            `This deletes "${instance.name}" (#${instance.id}) and its data. Type the name to confirm: `
        )

        if (answer.trim() !== instance.name) fail('Name did not match. Nothing was deleted.')
    }

    await api.deleteInstance(id)
    info(`Deleting ${instance.name} (#${instance.id}).`)
}

/**
 * `zektor connect <id>`.
 *
 * Opens a `redis-cli` session for Valkey/Redis, and a `mariadb` (or `mysql`)
 * session for MariaDB, where the client asks for the password itself. For Postgres
 * there is nothing to open with — the password exists only in the response that
 * created the role — so it prints the command shape and says where the credential
 * comes from.
 *
 * The client is not bundled: when it is missing we name it rather than failing
 * with a bare ENOENT, since shipping a database client inside an npm package is
 * not a trade worth making.
 */
export async function connect(id: string): Promise<void> {
    const instance = await api.getInstance(id)

    if (instance.status !== 'active') fail(whyNotActive(instance))

    const connection = await api.getConnection(id).catch((error) => {
        fail(`Could not read connection details for ${instance.name}: ${(error as Error).message}`)
    })

    // Before the Postgres check: a MariaDB's answer has a connection string, but one
    // without a password, so it would otherwise go to redis-cli.
    if (instance.pricingTier?.product === 'mariadb') return connectMariaDb(instance.name, connection)

    // Postgres deliberately has no retrievable credential: the password is
    // emitted once when a role is created and never stored, so there is nothing
    // here to build a connection string from. Saying that is far more useful
    // than failing with an empty string.
    if (connection.type === 'postgres' || !connection.connectionString) {
        const host = connection.host ?? '<host>'
        const port = connection.port ?? instance.port
        const database = connection.databaseName ?? connection.database ?? '<database>'

        info(`${instance.name} is Postgres — its password is not retrievable.`)
        info(
            'Passwords are shown once when a role is created or rotated, and the server does not ' +
                'store them. Create or rotate a role in the dashboard, then:'
        )
        data(`psql "postgresql://<role>:<password>@${host}:${port}/${database}?sslmode=require"`, false)
        return
    }

    info(`Connecting to ${instance.name} with redis-cli…`)
    run('redis-cli', ['-u', connection.connectionString], () =>
        fail(
            'redis-cli is not installed or not on PATH. Install it, or connect manually with the ' +
                'connection string from the dashboard.'
        )
    )
}

/** The database a MariaDB's owner user is given; the API names no other. */
const MARIADB_DATABASE = 'app'

/**
 * A MariaDB, as its owner user, over TLS. Its password isn't stored either, so `-p`
 * without a value has the client prompt for it: on argv it would be in `ps` for
 * everyone on the machine to read.
 *
 * `mariadb` takes `--ssl`; the MySQL client spells it `--ssl-mode=REQUIRED`. The
 * database is positional, after the options, in both.
 */
function connectMariaDb(name: string, connection: ConnectionInfo): void {
    if (!connection.user)
        fail(`${name} has no user to connect as. Create one in the dashboard, under Users.`)

    const common = ['-h', connection.host, '-P', String(connection.port), '-u', connection.user, '-p']

    info(
        `Connecting to ${name} as ${connection.user}. Its password was shown once, when the user was ` +
            'created or its password last rotated; rotate it in the dashboard if it is lost.'
    )

    run('mariadb', [...common, '--ssl', MARIADB_DATABASE], () =>
        run('mysql', [...common, '--ssl-mode=REQUIRED', MARIADB_DATABASE], () =>
            fail(
                'Neither mariadb nor mysql is installed or on PATH. Install the MariaDB client, or connect ' +
                    `with: mariadb -h ${connection.host} -P ${connection.port} -u ${connection.user} -p --ssl ${MARIADB_DATABASE}`
            )
        )
    )
}

/**
 * Runs a client on this terminal and exits with its code. `missing` runs instead
 * when the command isn't installed.
 */
function run(command: string, args: string[], missing: () => void): void {
    const child = spawn(command, args, { stdio: 'inherit' })

    child.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return missing()

        fail(error.message)
    })

    // Pass the client's exit code through, so scripts see what really happened.
    // A signal leaves no code; exit as a shell would (128 + signal), not with 0.
    child.on('exit', (code, signal) => {
        // Never started: 'error' has handled it, and an exit here would skip the fallback.
        if (child.pid === undefined) return
        if (signal) fail(`${command} was ended by ${signal}.`, 128 + (constants.signals[signal] ?? 0))
        process.exit(code ?? 1)
    })
}
