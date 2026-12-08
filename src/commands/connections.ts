import { api, type LiveConnection } from '../api.js'
import { ask, data, fail, info } from '../output.js'

/** A pid as Postgres has them: a positive integer. */
function parsePid(value: string): number {
    const pid = Number(value)
    if (!Number.isInteger(pid) || pid <= 0) fail(`"${value}" is not a connection's pid. \`zektor connections list\` shows them.`)
    return pid
}

function running(c: LiveConnection): string {
    if (c.state !== 'active' || !c.queryStart) return ''
    const s = Math.max(0, Math.round((Date.now() - Date.parse(c.queryStart)) / 1000))
    return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m${s % 60}s` : `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`
}

function describe(c: LiveConnection): string {
    const query = (c.query ?? '').replace(/\s+/g, ' ').trim()
    const short = query.length > 80 ? query.slice(0, 79) + '…' : query
    return [String(c.pid), c.state ?? '', running(c), c.user, c.app ?? '', c.clientAddress ?? '', short].filter(Boolean).join('  ')
}

export async function connectionsList(id: string, options: { json?: boolean }): Promise<void> {
    const connections = await api.listConnections(id)

    if (options.json) {
        data(connections, true)
        return
    }

    if (connections.length === 0) {
        info('No connections right now.')
        return
    }

    data(connections.map(describe).join('\n'), false)
}

export async function connectionsCancel(id: string, pid: string): Promise<void> {
    const n = parsePid(pid)
    await api.cancelConnection(id, n)
    info(`Cancelled the query of connection ${n}.`)
}

export async function connectionsTerminate(id: string, pid: string, options: { yes?: boolean }): Promise<void> {
    const n = parsePid(pid)

    if (!options.yes) {
        if (!process.stdin.isTTY)
            fail('Refusing to terminate without a terminal to confirm at. Pass --yes if you mean it.')

        const answer = await ask(
            `This ends connection ${n} and rolls back its open transaction. Type the pid to confirm: `
        )
        if (answer.trim() !== String(n)) fail('Pid did not match. Nothing was terminated.')
    }

    await api.terminateConnection(id, n)
    info(`Terminated connection ${n}.`)
}
