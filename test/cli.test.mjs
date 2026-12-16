import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { env, fakeClients, OWNER, runCli, SECRET, startFakeApi } from './helpers.mjs'

let api
before(async () => (api = await startFakeApi()))
after(() => api.close())

const lines = (dir, client) => readFileSync(join(dir, `${client}.out`), 'utf8').trim().split('\n')

test('db create takes a MariaDB plan and mariadb@12.3', async () => {
    const before = api.requests.length
    const r = await runCli(['db', 'create', '--name=m', '--tier=AKMD-10', '--region=fsn1', '--engine=mariadb@12.3', '--json'], env(api.url))
    assert.equal(r.code, 0, r.stderr)
    const created = api.requests.slice(before).find((q) => q.method === 'POST' && q.path === '/api/instances')
    assert.deepEqual(created.body, { name: 'm', location: 1, priceId: 18, dockerImageId: 8 })
})

test('db create without --tier lists the MariaDB plans with the Postgres ones', async () => {
    const r = await runCli(['db', 'create', '--name=m', '--region=fsn1'], env(api.url))
    assert.equal(r.code, 1)
    assert.match(r.stderr, /AKPG-5 \(€5\/mo\), AKPG-10 \(€12\/mo\), AKMD-10 \(€12\/mo\), AKMD-20 \(€20\/mo\)/)
    assert.doesNotMatch(r.stderr, /AKVK/)
})

test('connect runs mariadb with TLS, as the owner user, on database app, with the password prompted', async () => {
    const bin = fakeClients(['mariadb', 'mysql'])
    const r = await runCli(['connect', '42'], env(api.url, { PATH: bin }))
    assert.equal(r.code, 0, r.stderr)
    assert.deepEqual(lines(bin, 'mariadb'), [
        '-h', 'eu-edge.zektor.io', '-P', '3306', '-u', OWNER, '-p', '--ssl', 'app', 'MYSQL_PWD=unset',
    ])
    assert.equal(existsSync(join(bin, 'mysql.out')), false)
})

test('connect falls back to mysql, with --ssl-mode=REQUIRED, when mariadb is not installed', async () => {
    const bin = fakeClients(['mysql'])
    const r = await runCli(['connect', '42'], env(api.url, { PATH: bin }))
    assert.equal(r.code, 0, r.stderr)
    assert.deepEqual(lines(bin, 'mysql'), [
        '-h', 'eu-edge.zektor.io', '-P', '3306', '-u', OWNER, '-p', '--ssl-mode=REQUIRED', 'app', 'MYSQL_PWD=unset',
    ])
})

test("connect passes the client's exit code through", async () => {
    const bin = fakeClients(['mariadb'], 3)
    const r = await runCli(['connect', '42'], env(api.url, { PATH: bin }))
    assert.equal(r.code, 3)
})

test('connect names both clients when neither is installed', async () => {
    const bin = fakeClients([])
    const r = await runCli(['connect', '42'], env(api.url, { PATH: bin }))
    assert.equal(r.code, 1)
    assert.match(r.stderr, /Neither mariadb nor mysql is installed/)
})

test('connect to a Postgres still prints the psql command', async () => {
    const r = await runCli(['connect', '41'], env(api.url, { PATH: fakeClients([]) }))
    assert.equal(r.code, 0, r.stderr)
    assert.match(r.stdout, /^psql "postgresql:\/\/<role>:<password>@eu-edge\.zektor\.io:5432\//)
})

test('storage show works for a MariaDB', async () => {
    const r = await runCli(['storage', 'show', '42', '--json'], env(api.url))
    assert.equal(r.code, 0, r.stderr)
    assert.equal(JSON.parse(r.stdout).sizeGb, 5)
})

test('scale refuses a MariaDB before asking anything', async () => {
    const before = api.writes().length
    const r = await runCli(['scale', '42', '--tier=AKMD-20', '--yes'], env(api.url))
    assert.equal(r.code, 1)
    assert.match(r.stderr, /maria-one runs MariaDB, which can't change plans yet/)
    assert.equal(api.writes().length, before)
})

test('scale refuses moving a Postgres to a MariaDB plan', async () => {
    const before = api.writes().length
    const r = await runCli(['scale', '41', '--tier=AKMD-10', '--yes'], env(api.url))
    assert.equal(r.code, 1)
    assert.match(r.stderr, /Unknown postgres plan "AKMD-10"/)
    assert.equal(api.writes().length, before)
})

test('connect tells a MariaDB by its mysql:// string when the answer has no plan', async () => {
    const bin = fakeClients(['mariadb'])
    const r = await runCli(['connect', '44'], env(api.url, { PATH: bin }))
    assert.equal(r.code, 0, r.stderr)
    assert.equal(lines(bin, 'mariadb').at(-2), 'app')
})

test('connect to a cache still runs redis-cli with its connection string', async () => {
    const bin = fakeClients(['redis-cli', 'mariadb'])
    const r = await runCli(['connect', '43'], env(api.url, { PATH: bin }))
    assert.equal(r.code, 0, r.stderr)
    assert.deepEqual(lines(bin, 'redis-cli'), ['-u', `rediss://:${SECRET}@eu-edge.zektor.io:6379`, 'MYSQL_PWD=unset'])
    assert.equal(existsSync(join(bin, 'mariadb.out')), false)
})

test('scale moves a Postgres to another Postgres plan', async () => {
    const before = api.requests.length
    const r = await runCli(['scale', '41', '--tier=AKPG-10', '--yes', '--json'], env(api.url))
    assert.equal(r.code, 0, r.stderr)
    const sent = api.requests.slice(before).find((q) => q.method === 'POST')
    assert.equal(sent.path, '/api/instances/41/scale?type=postgres')
    assert.deepEqual(sent.body, { PricingTierId: 4, UpScale: true })
})
