import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveEngine, resolveTier } from '../dist/resolve.js'
import { TIERS } from './helpers.mjs'

const md = TIERS.find((t) => t.name === 'MD-10')

test('resolveEngine takes mariadb, mariadb@12.3 and mariadb@12.3.3 on a MariaDB plan', () => {
    assert.equal(resolveEngine(md, 'mariadb'), undefined)
    assert.equal(resolveEngine(md, 'mariadb@12.3'), 8)
    assert.equal(resolveEngine(md, 'mariadb@12.3.3'), 8)
    assert.equal(resolveEngine(md, 'MariaDB@12'), 8)
})

test('resolveEngine still takes postgres@17 on a Postgres plan', () => {
    assert.equal(resolveEngine(TIERS.find((t) => t.name === 'AKPG-5'), 'postgres@17'), 1)
})

test('resolveEngine refuses another engine, or a version the plan has not', () => {
    assert.throws(() => resolveEngine(md, 'postgres@17'), /runs mariadb, not postgres/)
    assert.throws(() => resolveEngine(md, 'mariadb@11'), /cannot run mariadb 11.*Available: 12\.3\.3/)
})

test('resolveTier finds MariaDB plans among the database plans', () => {
    assert.equal(resolveTier(TIERS, 'database', 'md-10').id, 18)
    assert.throws(() => resolveTier(TIERS, 'database', 'nope'), /Available: AKPG-5, AKPG-10, MD-10, MD-20/)
})

test('resolveTier with an engine keeps to that engine', () => {
    assert.equal(resolveTier(TIERS, 'database', 'MD-20', 'mariadb').id, 19)
    assert.throws(() => resolveTier(TIERS, 'database', 'MD-10', 'postgres'), /Unknown postgres plan "MD-10"\. Available: AKPG-5, AKPG-10$/)
})
