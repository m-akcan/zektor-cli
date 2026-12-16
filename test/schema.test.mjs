// Every tool's parameters, pinned: a removed or renamed one fails here, which would
// break a client calling it. A deliberate change: rerun with TOOL_SCHEMA_UPDATE=1 and
// review the diff of tool-schemas.json.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { startFakeApi, startMcp } from './helpers.mjs'

const SNAPSHOT = new URL('./tool-schemas.json', import.meta.url)

test('tool names and parameters match the snapshot', async () => {
    const api = await startFakeApi()
    // With a token and destructive tools on, so every tool but create_trial_database is listed.
    const client = await startMcp(api.url, { ZEKTOR_MCP_ALLOW_DESTRUCTIVE: '1' })
    const { tools } = await client.listTools()
    await client.close()
    await api.close()

    const schemas = Object.fromEntries(
        tools
            .map((t) => [
                t.name,
                {
                    parameters: Object.keys(t.inputSchema.properties ?? {}).sort(),
                    required: [...(t.inputSchema.required ?? [])].sort(),
                },
            ])
            .sort(([a], [b]) => a.localeCompare(b))
    )

    if (process.env.TOOL_SCHEMA_UPDATE === '1') writeFileSync(SNAPSHOT, JSON.stringify(schemas, null, 2) + '\n')

    assert.deepEqual(schemas, JSON.parse(readFileSync(SNAPSHOT, 'utf8')))
})
