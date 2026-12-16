import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { call, OWNER, SECRET, startFakeApi, startMcp } from './helpers.mjs'

let api
let client
before(async () => {
    api = await startFakeApi()
    client = await startMcp(api.url)
})
after(async () => {
    await client.close()
    await api.close()
})

const lastCreate = () => api.requests.filter((q) => q.method === 'POST' && q.path === '/api/instances').at(-1)

test('the instructions name MariaDB, and storage tools apply to it', () => {
    const text = client.getInstructions()
    assert.match(text, /PostgreSQL, and MariaDB where list_plans offers its plans/)
    assert.match(text, /Storage tools apply to PostgreSQL and MariaDB\./)
    assert.doesNotMatch(text, /Storage tools apply to PostgreSQL only/)
})

test('create_instance names MariaDB in its description, group and engine', async () => {
    const { tools } = await client.listTools()
    const create = tools.find((t) => t.name === 'create_instance')
    assert.match(create.description, /AKMD plans MariaDB/)
    assert.deepEqual(create.inputSchema.properties.group.enum, ['database', 'cache'])
    assert.match(create.inputSchema.properties.group.description, /PostgreSQL or MariaDB/)
    assert.match(create.inputSchema.properties.engine.description, /mariadb@12\.3/)
})

for (const [engine, dockerImageId] of [['mariadb', undefined], ['mariadb@12.3', 8], ['12.3', 8], [undefined, undefined]])
    test(`create_instance makes a MariaDB with engine ${engine}`, async () => {
        const r = await call(client, 'create_instance', { group: 'database', name: 'm', tier: 'AKMD-10', region: 'fsn1', engine })
        assert.equal(r.isError, false, r.text)
        assert.equal(r.value.plan, 'AKMD-10')
        assert.deepEqual(lastCreate().body, { name: 'm', location: 1, priceId: 18, ...(dockerImageId ? { dockerImageId } : {}) })
    })

test('create_instance refuses a Postgres engine on a MariaDB plan', async () => {
    const r = await call(client, 'create_instance', { group: 'database', name: 'm', tier: 'AKMD-10', region: 'fsn1', engine: 'postgres@17' })
    assert.equal(r.isError, true)
    assert.match(r.text, /runs mariadb, not postgres/)
})

test('get_connection for a MariaDB names the owner user on 3306 and no password', async () => {
    const r = await call(client, 'get_connection', { id: 42 })
    assert.equal(r.isError, false, r.text)
    assert.deepEqual(
        { ...r.value, note: undefined },
        { engine: 'mariadb', host: 'eu-edge.zektor.io', port: 3306, database: 'app', username: OWNER,
          password: null, connectionString: null, tls: 'required', note: undefined }
    )
    assert.match(r.value.note, /create_role/)
})

test('get_connection for a cache still returns its connection string', async () => {
    const r = await call(client, 'get_connection', { id: 43 })
    assert.equal(r.value.connectionString, `rediss://:${SECRET}@eu-edge.zektor.io:6379`)
})

test('list_roles lists a MariaDB\'s users', async () => {
    const r = await call(client, 'list_roles', { id: 42 })
    assert.equal(r.isError, false, r.text)
    assert.deepEqual(r.value.map((u) => [u.roleId, u.username, u.isDefault]), [[5, OWNER, true]])
})

test('create_role makes a permanent MariaDB user and returns its password once', async () => {
    const r = await call(client, 'create_role', { id: 42, name: 'app' })
    assert.equal(r.isError, false, r.text)
    const sent = api.requests.filter((q) => q.method === 'POST' && q.path === '/api/instances/42/roles').at(-1)
    assert.deepEqual(sent.body, { name: 'app' })
    assert.equal(r.value.engine, 'mariadb')
    assert.equal(r.value.password, SECRET)
    assert.match(r.value.connectionString, /^mysql:\/\/Xapp\.zk42:.+@eu-edge\.zektor\.io:3306\/app\?ssl-mode=REQUIRED$/)
})

test('create_role refuses a cache', async () => {
    const r = await call(client, 'create_role', { id: 43, name: 'app' })
    assert.equal(r.isError, true)
    assert.match(r.text, /get_connection returns its password/)
})

test('rotate_role_password needs the instance name, then returns the new password', async () => {
    const path = '/api/instances/42/roles/5/rotate-password'
    const wrong = await call(client, 'rotate_role_password', { id: 42, role_id: 5, confirm_name: 'other' })
    assert.equal(wrong.isError, true)
    assert.equal(api.requests.some((q) => q.path === path), false)

    const r = await call(client, 'rotate_role_password', { id: 42, role_id: 5, confirm_name: 'maria-one' })
    assert.equal(r.isError, false, r.text)
    assert.equal(r.value.user, OWNER)
    assert.equal(r.value.password, SECRET)
})

test('create_ephemeral_role refuses a MariaDB and points at create_role', async () => {
    const before = api.writes().length
    const r = await call(client, 'create_ephemeral_role', { id: 42 })
    assert.equal(r.isError, true)
    assert.match(r.text, /runs MariaDB, which has no expiring users yet\. create_role/)
    assert.equal(api.writes().length, before)
})

test('get_storage works for a MariaDB', async () => {
    const r = await call(client, 'get_storage', { id: 42 })
    assert.equal(r.isError, false, r.text)
    assert.equal(r.value.sizeGb, 5)
})

const refusals = [
    ['scale_instance', { tier: 'AKMD-20', confirm_name: 'maria-one' }, /runs MariaDB, which can't change plans yet/],
    ['create_branch', { name: 'b' }, /Branching is a PostgreSQL feature/],
    ['list_branches', {}, /Branches are a PostgreSQL feature/],
    ['get_parameters', {}, /Parameters are a PostgreSQL feature/],
    ['set_parameters', { changes: { work_mem: 4096 }, confirm_name: 'maria-one' }, /Parameters are a PostgreSQL feature/],
    ['list_extensions', {}, /Extensions are a PostgreSQL feature/],
    ['install_extension', { name: 'vector' }, /Extensions are a PostgreSQL feature/],
    ['list_connections', {}, /Live connections are a PostgreSQL feature/],
    ['cancel_query', { pid: 7 }, /Live connections are a PostgreSQL feature/],
    ['terminate_connection', { pid: 7, confirm_name: 'maria-one' }, /Live connections are a PostgreSQL feature/],
    ['check_import', { connection_string: 'postgresql://u:p@h/db' }, /Imports are a PostgreSQL feature/],
    ['start_import', { connection_string: 'postgresql://u:p@h/db', confirm_name: 'maria-one' }, /Imports are a PostgreSQL feature/],
    ['get_import', {}, /Imports are a PostgreSQL feature/],
    ['switch_import', { confirm_name: 'maria-one' }, /Imports are a PostgreSQL feature/],
    ['cancel_import', { confirm_name: 'maria-one' }, /Imports are a PostgreSQL feature/],
]

for (const [tool, args, message] of refusals)
    test(`${tool} refuses a MariaDB before calling the API`, async () => {
        const before = api.requests.length
        const r = await call(client, tool, { id: 42, ...args })
        assert.equal(r.isError, true, r.text)
        assert.match(r.text, message)
        const sent = api.requests.slice(before).map((q) => `${q.method} ${q.path}`)
        assert.deepEqual(sent, ['GET /api/instances/42'])
    })

test('scale_instance refuses moving a Postgres to a MariaDB plan', async () => {
    const r = await call(client, 'scale_instance', { id: 41, tier: 'AKMD-10', confirm_name: 'pg-one' })
    assert.equal(r.isError, true)
    assert.match(r.text, /Unknown postgres plan "AKMD-10"/)
})
