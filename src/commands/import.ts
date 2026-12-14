import { api, type DatabaseImport, type ImportFinding } from '../api.js'
import { data, fail, info } from '../output.js'

/**
 * `zektor import`: moving a Postgres database in from another provider by logical
 * replication. Check, start, follow, switch. The connection string carries a password,
 * so it is read from ZEKTOR_IMPORT_SOURCE or stdin, never an argument a shell history keeps.
 */

const MARK: Record<ImportFinding['level'], string> = { ok: '✓', warn: '!', block: '✗', consent: '?' }

async function sourceString(): Promise<string> {
    const fromEnv = process.env.ZEKTOR_IMPORT_SOURCE?.trim()
    if (fromEnv) return fromEnv
    if (process.stdin.isTTY)
        fail('Give the connection string of the database to import in ZEKTOR_IMPORT_SOURCE, or on stdin.')
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
    const text = Buffer.concat(chunks).toString('utf8').trim()
    if (!text) fail('stdin was empty: give the connection string of the database to import.')
    return text
}

const bytes = (n: number) =>
    n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} kB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`

function printFindings(findings: ImportFinding[]) {
    for (const f of findings) data(`${MARK[f.level]} ${f.text}`, false)
}

function printImport(imp: DatabaseImport) {
    data(`${imp.status.padEnd(10)} ${imp.source}`, false)
    if (imp.status === 'following' && imp.tablesTotal != null)
        data(
            `tables     ${imp.tablesCopied ?? 0} of ${imp.tablesTotal} copied` +
                (imp.bytesBehind != null ? `, ${bytes(imp.bytesBehind)} behind` : '') +
                (imp.copyErrors ? `, ${imp.copyErrors} copy errors (retrying)` : ''),
            false
        )
    if (imp.status === 'done' && imp.pauseSeconds != null) data(`paused     ${imp.pauseSeconds.toFixed(1)} s`, false)
    if (imp.error) data(`error      ${imp.error}`, false)
    if (imp.checks) printFindings(imp.checks)
}

/** `zektor import check <id>`: connects to the other database and says whether it can be imported. */
export async function importCheck(id: string, opts: { json?: boolean }): Promise<void> {
    const check = await api.checkImport(id, await sourceString())
    if (opts.json) return data(check, true)
    data(`source     ${check.source}`, false)
    data(`from       ${check.allowFrom}`, false)
    printFindings(check.findings)
    if (!check.canStart) process.exitCode = 1
    else if (check.tablesWithoutKey.length)
        info(`To start, allow REPLICA IDENTITY FULL on ${check.tablesWithoutKey.join(', ')}: --allow-replica-identity-full.`)
}

/** `zektor import start <id>`: starts the live copy. */
export async function importStart(id: string, opts: { allowReplicaIdentityFull?: boolean; json?: boolean }): Promise<void> {
    const imp = await api.startImport(id, await sourceString(), opts.allowReplicaIdentityFull === true)
    if (opts.json) return data(imp, true)
    printImport(imp)
    info(`Started. Follow it with \`zektor import status ${id} --wait\`; switch with \`zektor import switch ${id}\`.`)
}

/** `zektor import status <id>`: the latest import; with --wait, until it follows with every table copied, or ends. */
export async function importStatus(id: string, opts: { wait?: boolean; json?: boolean }): Promise<void> {
    let imp = await api.getImport(id)
    if (!imp) fail(`Database #${id} has had no import.`)
    const settled = (i: DatabaseImport) =>
        ['done', 'failed', 'cancelled'].includes(i.status) ||
        (i.status === 'following' && i.tablesTotal != null && i.tablesCopied === i.tablesTotal)
    while (opts.wait && !settled(imp)) {
        await new Promise((r) => setTimeout(r, 5000))
        imp = (await api.getImport(id))!
    }
    if (opts.json) return data(imp, true)
    printImport(imp)
    if (imp.status === 'failed') process.exitCode = 1
}

/** `zektor import switch <id>`: makes this database the one to use; with --wait, until it is done. */
export async function importSwitch(id: string, opts: { appStopped?: boolean; wait?: boolean; json?: boolean }): Promise<void> {
    let imp = await api.switchImport(id, opts.appStopped === true)
    while (opts.wait && imp.status === 'switching') {
        await new Promise((r) => setTimeout(r, 3000))
        imp = (await api.getImport(id))!
    }
    if (opts.json) return data(imp, true)
    printImport(imp)
    if (opts.wait && imp.status !== 'done') process.exitCode = 1
}

/** `zektor import cancel <id>`: ends the import; the tables copied so far are removed here. */
export async function importCancel(id: string, opts: { json?: boolean }): Promise<void> {
    const imp = await api.cancelImport(id)
    if (opts.json) return data(imp, true)
    printImport(imp)
}
