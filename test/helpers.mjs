// Shared by the tests: a fake Zektor API on localhost, and ways to run the built CLI
// and MCP server against it. Tests run against dist/, so `npm test` builds first.
import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

export const CLI = new URL('../dist/index.js', import.meta.url).pathname

const image = (id, version) => ({ id, version })

export const TIERS = [
    { id: 3, name: 'AKPG-5', monthlyPriceEur: 5, product: 'postgres', productGroup: 'database', memoryMb: 512, storageMb: 5120,
      dockerImages: [image(1, 'ghcr.io/cloudnative-pg/postgresql:17.6-standard-trixie')] },
    { id: 18, name: 'AKMD-10', monthlyPriceEur: 12, product: 'mariadb', productGroup: 'database', memoryMb: 1024, storageMb: 5120,
      dockerImages: [image(8, 'mariadb:12.3.3')] },
    { id: 19, name: 'AKMD-20', monthlyPriceEur: 20, product: 'mariadb', productGroup: 'database', memoryMb: 2048, storageMb: 5120,
      dockerImages: [image(8, 'mariadb:12.3.3')] },
    { id: 1, name: 'AKVK-1', monthlyPriceEur: 2, product: 'valkey', productGroup: 'cache', memoryMb: 128, storageMb: null,
      dockerImages: [image(2, 'valkey/valkey:9-alpine')] },
]

const tier = (name) => TIERS.find((t) => t.name === name)

const storageFields = {
    dbStorageLimitMb: 5120, dbStorageUsedMb: 300, enableAutoScale: false, autoScalingLimitGb: 0,
    storageBilledGb: 5, storageAbovePlanGb: 0, storageAbovePlanMonthlyEur: 0, storageGrowable: true, storageMaxGb: 1000,
}

export const INSTANCES = {
    41: { id: 41, name: 'pg-one', status: 'active', port: 5432, createdAt: '2026-12-01T00:00:00Z', location: 'fsn1', pricingTier: tier('AKPG-5'), ...storageFields },
    42: { id: 42, name: 'maria-one', status: 'active', port: 3306, createdAt: '2026-12-15T00:00:00Z', location: 'fsn1', pricingTier: tier('AKMD-10'), ...storageFields },
    43: { id: 43, name: 'cache-one', status: 'active', port: 6379, createdAt: '2026-12-01T00:00:00Z', location: 'fsn1', pricingTier: tier('AKVK-1') },
}

export const OWNER = 'Owner0000000000a.zk42'
export const SECRET = 'not-a-real-password-1234'

const CONNECTIONS = {
    41: { type: 'postgres', host: 'eu-edge.zektor.io', port: 5432, user: null, password: null, connectionString: null, roles: [] },
    42: { host: 'eu-edge.zektor.io', port: 3306, user: OWNER, password: null,
          connectionString: `mysql://${OWNER}@eu-edge.zektor.io:3306/app?ssl-mode=REQUIRED` },
    43: { host: 'eu-edge.zektor.io', port: 6379, password: SECRET, connectionString: `rediss://:${SECRET}@eu-edge.zektor.io:6379` },
}

const credential = (id, name, user) => ({
    roleId: id, name, user, host: 'eu-edge.zektor.io', port: 3306, password: SECRET,
    connectionString: `mysql://${user}:${SECRET}@eu-edge.zektor.io:3306/app?ssl-mode=REQUIRED`,
    isDefault: false, isSuperuser: false, expiresAt: null, attributes: [],
})

/** Answers the routes the CLI calls, and records every request it gets. */
export async function startFakeApi() {
    const requests = []

    const server = createServer(async (req, res) => {
        let body = ''
        for await (const chunk of req) body += chunk
        const parsed = body ? JSON.parse(body) : undefined
        requests.push({ method: req.method, path: req.url, body: parsed })

        const send = (status, value) => {
            res.writeHead(status, { 'content-type': 'application/json' })
            res.end(value === undefined ? '' : JSON.stringify(value))
        }

        const route = `${req.method} ${req.url}`
        let m
        if (route === 'GET /api/instances/pricing-tiers') return send(200, TIERS)
        if (route === 'GET /api/instances/available-locations')
            return send(200, [{ id: 1, name: 'fsn1', city: 'Falkenstein', country: 'DE', rentingAvailable: true, region: 'Germany', haPriceIds: [] }])
        if (route === 'POST /api/instances') return send(201, { instanceId: 99, actionId: 7 })
        if ((m = route.match(/^GET \/api\/instances\/(\d+)$/)) && INSTANCES[m[1]]) return send(200, INSTANCES[m[1]])
        if ((m = route.match(/^GET \/api\/instances\/(\d+)\/connection$/)) && CONNECTIONS[m[1]]) return send(200, CONNECTIONS[m[1]])
        if ((m = route.match(/^GET \/api\/instances\/(\d+)\/roles$/)))
            return send(200, [{ id: 5, instanceId: Number(m[1]), name: 'owner', username: OWNER, isDefault: true,
                                isSuperuser: false, createdAt: '2026-12-15T00:00:00Z', expiresAt: null, attributes: [] }])
        if ((m = route.match(/^POST \/api\/instances\/(\d+)\/roles$/))) return send(201, credential(6, parsed.name, `X${parsed.name}.zk${m[1]}`))
        if ((m = route.match(/^POST \/api\/instances\/(\d+)\/roles\/(\d+)\/rotate-password$/)))
            return send(200, credential(Number(m[2]), 'owner', OWNER))

        send(500, { message: `The fake API has no route for ${route}.` })
    })

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${server.address().port}`

    return {
        url,
        requests,
        /** Everything but reads. */
        writes: () => requests.filter((r) => r.method !== 'GET'),
        close: () => new Promise((resolve) => server.close(resolve)),
    }
}

/** A home of its own, so no config file of the machine running the tests is read. */
export const env = (apiUrl, extra = {}) => ({
    PATH: process.env.PATH,
    HOME: mkdtempSync(join(tmpdir(), 'zektor-test-home-')),
    ZEKTOR_API_URL: apiUrl,
    ZEKTOR_TOKEN: 'zk_test',
    ...extra,
})

/** Runs `zektor ...args`; resolves with its exit code, stdout and stderr. */
export function runCli(args, environment) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [CLI, ...args], { env: environment, stdio: ['ignore', 'pipe', 'pipe'] })
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', (d) => (stdout += d))
        child.stderr.on('data', (d) => (stderr += d))
        child.on('close', (code) => resolve({ code, stdout, stderr }))
    })
}

/**
 * A directory holding fake database clients, each writing its argv and MYSQL_PWD to
 * `<dir>/<name>.out` and exiting with `code`. Put on PATH, it stands in for the real ones.
 */
export function fakeClients(names, code = 0) {
    const dir = mkdtempSync(join(tmpdir(), 'zektor-test-bin-'))
    for (const name of names) {
        const path = join(dir, name)
        writeFileSync(
            path,
            `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > "${path}.out"\n` +
                `echo "MYSQL_PWD=\${MYSQL_PWD-unset}" >> "${path}.out"\nexit ${code}\n`
        )
        chmodSync(path, 0o755)
    }
    return dir
}

/** The MCP server, connected over stdio as a client would. */
export async function startMcp(apiUrl) {
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: [CLI, 'mcp'],
        env: env(apiUrl),
        stderr: 'ignore',
    })
    const client = new Client({ name: 'test', version: '0' })
    await client.connect(transport)
    return client
}

/** A tool's result: its text parsed as JSON where it is JSON, and whether it is an error. */
export async function call(client, name, args) {
    const result = await client.callTool({ name, arguments: args })
    const text = result.content[0].text
    let value = text
    try {
        value = JSON.parse(text)
    } catch {}
    return { isError: result.isError === true, text, value }
}
