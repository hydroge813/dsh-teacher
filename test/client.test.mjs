// Exercises the browser half of the plugin in a synthetic client runtime: the
// bundle is evaluated the way the DSH Web module table evaluates it, then its
// registration is inspected without rendering React.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = await readFile(join(repoRoot, 'client.js'), 'utf8')

/** Evaluate the bundle and return the exports it registered. */
function loadClient() {
  let loaded
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load: (definition) => {
          loaded = definition
        },
      },
    },
    document: { head: { appendChild() {} }, createElement: () => ({ remove() {}, dataset: {} }) },
    setTimeout,
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(loaded, 'client.js must call window.__ModuleLoader__.load')
  const require = (name) => {
    if (name === 'react') {
      return {
        useState: () => [undefined, () => {}],
        useEffect: () => {},
        useCallback: (fn) => fn,
        createElement: (type, props, ...children) => ({ type, props, children }),
      }
    }
    throw new Error(`unexpected module request: ${name}`)
  }
  return loaded.factory(require)
}

function fakeClientCtx(remoteResult) {
  const state = { sections: [], registered: [], locales: [] }
  const ctx = {
    effect: (fn) => fn(),
    locale: {
      register: (ns, dictionaries) => {
        state.locales.push([ns, dictionaries])
      },
    },
    slots: {
      inject: (_name, callback) => callback(),
      register: (definition, component) => {
        state.registered.push({ definition, component })
        return () => {}
      },
    },
    remote: {
      commands: {
        execute: async (sessionId, line, attachments) => {
          state.lastExecution = { sessionId, line, attachments }
          return remoteResult(line)
        },
      },
    },
  }
  return { ctx, state }
}

test('the bundle describes a web client plugin', () => {
  const plugin = loadClient()
  assert.equal(plugin.name, 'dsh-teacher')
  assert.equal(typeof plugin.apply, 'function')
})

test('apply registers the toggle in the composer tool row', () => {
  const { ctx, state } = fakeClientCtx(() => ({ ok: true, value: { commandId: 'c', result: { kind: 'success', text: 'on' } } }))
  loadClient().apply(ctx)

  assert.deepEqual(state.locales.map(([ns]) => ns), ['teacher'])
  assert.equal(state.registered.length, 1)
  const { definition } = state.registered[0]
  assert.equal(definition.name, 'conversation.input.left')
  // conversation.input.left is a list slot: without a cell id the registry
  // rejects the registration, so the toggle must always carry one.
  assert.equal(definition.id, 'teacher-toggle')
  assert.equal(definition.order, 20)
  assert.equal(definition.locale, 'teacher')
  assert.equal(typeof definition.inject, 'function')
})

test('the injected runCommand drives the host /teacher command', async () => {
  const calls = []
  const { ctx, state } = fakeClientCtx((line) => {
    calls.push(line)
    const text = line.endsWith('off') ? 'off' : 'on'
    return { ok: true, value: { commandId: `c${calls.length}`, result: { kind: 'success', text } } }
  })
  loadClient().apply(ctx)
  const props = state.registered[0].definition.inject('session-1')

  assert.equal(props.sessionId, 'session-1')
  const status = await props.runCommand('/teacher status')
  assert.equal(status.result.text, 'on')
  // The bundle runs in its own VM realm, so compare the fields, not the object.
  assert.equal(state.lastExecution.sessionId, 'session-1')
  assert.equal(state.lastExecution.line, '/teacher status')
  assert.equal(state.lastExecution.attachments.length, 0)

  await props.runCommand('/teacher off')
  await props.runCommand('/teacher on')
  assert.deepEqual(calls, ['/teacher status', '/teacher off', '/teacher on'])
})

test('runCommand surfaces host rejections instead of swallowing them', async () => {
  const { ctx, state } = fakeClientCtx(() => ({ ok: false, error: { code: 'E_UNAVAILABLE', message: 'no commands service' } }))
  loadClient().apply(ctx)
  const props = state.registered[0].definition.inject('session-1')
  await assert.rejects(props.runCommand('/teacher status'), /no commands service/)
})
