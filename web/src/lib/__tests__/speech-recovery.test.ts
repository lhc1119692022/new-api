import { webcrypto } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { sleepAbortable } from '../server-error-message'
import {
  clearSpeechReceipt,
  finishSpeechBridge,
  pendingSpeech,
  prepareSpeechOrder,
  requestSpeech,
  speechScope,
} from '../speech-recovery'

const endpoint = 'https://magirouter.com/v1/audio/speech'
const scope = speechScope('canvas', 7, 'voice-channel', 'narrator')
const input = {
  body: {
    model: 'narrator',
    input: 'private words',
    voice: 'voice-01',
    speed: 1,
    response_format: 'mp3',
  },
}
const options = {
  scope,
  endpoint,
  mainSite: true,
  model: 'narrator',
  current: () => true,
  headers: {
    Authorization: 'Bearer fixture-private',
    'Content-Type': 'application/json',
    'X-Magi-Contract-Version': 'v1',
  },
  wait: sleepAbortable,
}
const audio = () =>
  new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } })
const completed = (id: string) =>
  Response.json({
    task_id: id,
    status: 'completed',
    recoverable: true,
    model: 'narrator',
    bytes: 5,
    content_url: 'https://unrelated.invalid/object',
  })

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
  sessionStorage.clear()
})

afterEach(() => {
  sessionStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('speech order recovery', () => {
  it('uses the original key for GET only after a 524, pending status and an untrusted content URL', async () => {
    let id = ''
    const gateway = vi
      .fn()
      .mockImplementationOnce((_url, init) => {
        id = init.headers['X-MagiRouter-Speech-Id']
        expect(id).toMatch(/^tts_[a-f0-9]{32}$/)
        expect(pendingSpeech(scope)[0].taskId).toBe(id)
        return new Response(null, { status: 524 })
      })
      .mockImplementationOnce(() =>
        Response.json({ id, status: 'in_progress', model: 'narrator' })
      )
      .mockImplementationOnce(() => completed(id))
      .mockImplementationOnce(audio)
    vi.stubGlobal('fetch', gateway)
    const wait = vi.fn().mockResolvedValue(undefined)
    const result = await requestSpeech({ ...options, wait }, input)
    expect(await result.blob.text()).toBe('audio')
    expect(wait).toHaveBeenCalledOnce()
    const path = `${endpoint}/tasks/${id}`
    expect(gateway.mock.calls.map(([url, init]) => [url, init.method])).toEqual(
      [
        [endpoint, 'POST'],
        [path, 'GET'],
        [path, 'GET'],
        [`${path}/content`, 'GET'],
      ]
    )
    for (const [, init] of gateway.mock.calls.slice(1)) {
      expect(init.headers).toEqual({
        Authorization: options.headers.Authorization,
      })
      expect(init).toMatchObject({
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
      })
      expect(init.body).toBeUndefined()
    }
    expect(JSON.stringify(sessionStorage)).not.toMatch(
      /private words|fixture-private|unrelated/
    )
    expect.assert(result.receipt)
    clearSpeechReceipt(scope, result.receipt)
    expect(pendingSpeech(scope)).toHaveLength(0)
  })

  it.each(['settled', 'wrong id', 'wrong model', 'bad quota'])(
    'keeps audio but only attaches matching settlement metadata: %s',
    async (kind) => {
      const gateway = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 524 }))
        .mockImplementationOnce(() => completed(pendingSpeech(scope)[0].taskId))
        .mockImplementationOnce(() => {
          const response = audio()
          const id = pendingSpeech(scope)[0].taskId
          response.headers.set(
            'X-MagiRouter-Speech-Id',
            kind === 'wrong id' ? 'another' : id
          )
          response.headers.set(
            'X-MagiRouter-Model',
            kind === 'wrong model' ? 'other' : options.model
          )
          response.headers.set('X-MagiRouter-Group', 'original')
          response.headers.set(
            'X-MagiRouter-Quota',
            kind === 'bad quota' ? '-100' : '0'
          )
          return response
        })
      vi.stubGlobal('fetch', gateway)
      const result = await requestSpeech(options, input)
      expect(await result.blob.text()).toBe('audio')
      if (kind === 'settled') {
        expect(result.billing).toEqual({
          group: 'original',
          receipt: { id: result.receipt?.taskId, model: 'narrator', quota: 0 },
        })
      } else {
        expect(result.billing).toBeUndefined()
      }
      expect(gateway).toHaveBeenCalledTimes(3)
    }
  )

  it('backs off only the throttled status and content reads without replaying speech', async () => {
    const wait = vi.fn().mockResolvedValue(undefined)
    const limited = () =>
      new Response(null, { status: 429, headers: { 'Retry-After': '3' } })
    const gateway = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 524 }))
      .mockImplementationOnce(limited)
      .mockImplementationOnce(() => completed(pendingSpeech(scope)[0].taskId))
      .mockImplementationOnce(limited)
      .mockImplementationOnce(audio)
    vi.stubGlobal('fetch', gateway)
    const result = await requestSpeech({ ...options, wait }, input)
    const path = `${endpoint}/tasks/${result.receipt?.taskId}`
    expect(gateway.mock.calls.map(([url, init]) => [url, init.method])).toEqual(
      [
        [endpoint, 'POST'],
        [path, 'GET'],
        [path, 'GET'],
        [`${path}/content`, 'GET'],
        [`${path}/content`, 'GET'],
      ]
    )
    expect(wait.mock.calls.map(([ms]) => ms)).toEqual([3000, 3000])
    expect(await result.blob.text()).toBe('audio')
  })

  it.each(['traffic', 'long delay', 'cancelled', 'exhausted'])(
    'preserves the original speech receipt on %s',
    async (kind) => {
      const controller = new AbortController()
      const wait = vi.fn(async () => {
        if (kind === 'cancelled') controller.abort()
      })
      const gateway = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 524 }))
        .mockImplementation(() =>
          Response.json(
            kind === 'traffic'
              ? { error: { type: 'media_daily_traffic_exceeded' } }
              : {},
            {
              status: 429,
              headers: { 'Retry-After': kind === 'long delay' ? '120' : '2' },
            }
          )
        )
      vi.stubGlobal('fetch', gateway)
      await expect(
        requestSpeech({ ...options, wait, signal: controller.signal }, input)
      ).rejects.toMatchObject(
        kind === 'cancelled'
          ? { name: 'AbortError' }
          : { reason: 'pending', status: 429 }
      )
      const reads = kind === 'exhausted' ? 3 : 1
      expect(gateway.mock.calls.map(([, init]) => init.method)).toEqual([
        'POST',
        ...Array(reads).fill('GET'),
      ])
      expect(pendingSpeech(scope)).toHaveLength(1)
      if (kind === 'traffic' || kind === 'long delay') {
        expect(wait).not.toHaveBeenCalled()
      }
    }
  )

  it('switches a stalled POST to a query and retains an unconfirmed receipt on timeout', async () => {
    vi.useFakeTimers()
    const gateway = vi
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
    vi.stubGlobal('fetch', gateway)
    const pending = requestSpeech(options, input)
    await vi.waitFor(() => expect(gateway).toHaveBeenCalledOnce())
    const failure = expect(pending).rejects.toMatchObject({
      reason: 'pending',
      status: 404,
    })
    await vi.advanceTimersByTimeAsync(120_000)
    await failure
    expect(gateway.mock.calls[0][1].signal.aborted).toBe(true)
    const [item] = pendingSpeech(scope)
    expect(item.taskId).toMatch(/^tts_[a-f0-9]{32}$/)
    gateway
      .mockResolvedValueOnce(completed(item.taskId))
      .mockImplementationOnce(audio)
    const result = await requestSpeech(options, input)
    expect(result.receipt).toEqual(item)
    expect(gateway.mock.calls.map(([, init]) => init.method)).toEqual([
      'POST',
      'GET',
      'GET',
      'GET',
    ])
  })

  it('retains the original receipt across local cancellation and refuses a different key or owner', async () => {
    const cancel = new AbortController()
    const gateway = vi.fn().mockImplementationOnce(() => {
      cancel.abort()
      return new Promise(() => {})
    })
    vi.stubGlobal('fetch', gateway)
    await expect(
      requestSpeech({ ...options, signal: cancel.signal }, input)
    ).rejects.toMatchObject({ name: 'AbortError' })
    const [item] = pendingSpeech(scope)
    await expect(
      requestSpeech(
        { ...options, headers: { Authorization: 'Bearer replacement' } },
        input
      )
    ).rejects.toMatchObject({ reason: 'pending' })
    await expect(
      requestSpeech(
        {
          ...options,
          scope: speechScope('canvas', 8, 'voice-channel', 'narrator'),
        },
        { resume: item }
      )
    ).rejects.toMatchObject({ reason: 'pending' })
    await expect(
      requestSpeech(options, { resume: { ...item, taskId: '../other' } })
    ).rejects.toMatchObject({ reason: 'pending' })
    expect(gateway).toHaveBeenCalledOnce()
    expect(pendingSpeech(scope)).toEqual([item])
  })

  it('never retries a generation when receipt status, model or content is inconclusive', async () => {
    let id = ''
    const gateway = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('connection lost'))
      .mockImplementationOnce(() =>
        Response.json({
          status: 'completed',
          task_id: 'wrong',
          model: 'narrator',
        })
      )
      .mockImplementationOnce(() =>
        Response.json({
          task_id: id,
          model: 'another',
          status: 'completed',
          recoverable: true,
          bytes: 5,
        })
      )
      .mockImplementationOnce(() => completed(id))
      .mockResolvedValueOnce(
        new Response('bad', { headers: { 'Content-Type': 'audio/mpeg' } })
      )
      .mockImplementationOnce(() =>
        Response.json({
          task_id: id,
          model: 'narrator',
          status: 'failed',
          upstream_status: 'unknown',
        })
      )
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
    vi.stubGlobal('fetch', gateway)
    for (let i = 0; i < 5; i++) {
      await expect(requestSpeech(options, input)).rejects.toMatchObject({
        reason: 'pending',
      })
      id = pendingSpeech(scope)[0].taskId
    }
    expect(
      gateway.mock.calls.filter(([, init]) => init.method === 'POST')
    ).toHaveLength(1)
    expect(pendingSpeech(scope)).toHaveLength(1)
  })

  it('does not replay a bridge order when the original Blob was lost between Canvas and Studio', async () => {
    const caller = {
      ...options,
      scope: speechScope('studio', 7, 'voice-channel', 'narrator'),
      headers: {},
    }
    const first = await prepareSpeechOrder(caller, input.body)
    expect.assert(first)
    const gateway = vi
      .fn()
      .mockImplementationOnce(audio)
      .mockResolvedValueOnce(completed(first.order.taskId))
      .mockImplementationOnce(audio)
    vi.stubGlobal('fetch', gateway)
    const initial = await requestSpeech(
      { ...options, bridgeOrder: first.order },
      input
    )
    expect.assert(initial.receipt)
    finishSpeechBridge(scope, initial.receipt)
    const resumed = await prepareSpeechOrder(caller, input.body)
    expect.assert(resumed)
    expect(resumed.order).toEqual({
      taskId: first.order.taskId,
      queryOnly: true,
    })
    const recovered = await requestSpeech(
      { ...options, bridgeOrder: resumed.order },
      input
    )
    expect(await recovered.blob.text()).toBe('audio')
    expect(gateway.mock.calls.map(([, init]) => init.method)).toEqual([
      'POST',
      'GET',
      'GET',
    ])
    clearSpeechReceipt(caller.scope, resumed.receipt)
    const next = await prepareSpeechOrder(caller, input.body)
    expect(next?.order.taskId).not.toBe(first.order.taskId)
    expect(next?.order.queryOnly).toBe(false)
    clearSpeechReceipt(scope, initial.receipt)
    await expect(
      requestSpeech({ ...options, bridgeOrder: resumed.order }, input)
    ).rejects.toMatchObject({ reason: 'pending' })
    expect(gateway).toHaveBeenCalledTimes(3)
  })

  it('does not send credentials to a changed gateway or follow a switched account during recovery', async () => {
    let active = true
    const gateway = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockImplementationOnce(() => {
        active = false
        return completed(pendingSpeech(scope)[0].taskId)
      })
    vi.stubGlobal('fetch', gateway)
    await expect(
      requestSpeech({ ...options, current: () => active }, input)
    ).rejects.toMatchObject({ reason: 'pending' })
    await expect(
      requestSpeech(
        {
          ...options,
          endpoint: 'https://other.invalid/v1/audio/speech',
          mainSite: false,
        },
        input
      )
    ).rejects.toMatchObject({ reason: 'pending' })
    expect(gateway.mock.calls.map(([, init]) => init.method)).toEqual([
      'POST',
      'GET',
    ])
    expect(pendingSpeech(scope)).toHaveLength(1)
  })

  it('rejects malformed or unavailable bridge orders before any fetch', async () => {
    const gateway = vi.fn()
    vi.stubGlobal('fetch', gateway)
    for (const bridgeOrder of [
      { taskId: '../private', queryOnly: false },
      { taskId: `tts_${'0'.repeat(32)}`, queryOnly: true },
      { taskId: `tts_${'0'.repeat(32)}`, queryOnly: 'true' },
    ]) {
      await expect(
        requestSpeech({ ...options, bridgeOrder }, input)
      ).rejects.toBeInstanceOf(Error)
    }
    expect(gateway).not.toHaveBeenCalled()
  })

  it('keeps only the unresolved order when another prompt succeeds', async () => {
    const gateway = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockImplementationOnce(audio)
    vi.stubGlobal('fetch', gateway)
    await expect(requestSpeech(options, input)).rejects.toMatchObject({
      reason: 'pending',
    })
    const [original] = pendingSpeech(scope)
    const other = await requestSpeech(options, {
      body: { ...input.body, input: 'another' },
    })
    expect.assert(other.receipt)
    clearSpeechReceipt(scope, other.receipt)
    expect(pendingSpeech(scope)).toEqual([original])
    expect(gateway.mock.calls.map(([, init]) => init.method)).toEqual([
      'POST',
      'GET',
      'POST',
    ])
  })

  it.each([
    { endpoint, mainSite: true, extra: { store: false } },
    { endpoint, mainSite: true, extra: { stream: true } },
    { endpoint, mainSite: false, extra: {} },
    {
      endpoint: 'https://magirouter.com.other.invalid/v1/audio/speech',
      mainSite: true,
      extra: {},
    },
    {
      endpoint: 'https://other.invalid/v1/audio/speech',
      mainSite: false,
      extra: {},
    },
  ])(
    'does not send a receipt or initiate recovery for $endpoint / $extra',
    async (entry) => {
      const gateway = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 524 }))
      vi.stubGlobal('fetch', gateway)
      await expect(
        requestSpeech(
          { ...options, ...entry },
          { body: { ...input.body, ...entry.extra } }
        )
      ).rejects.toMatchObject({ status: 524 })
      expect(gateway).toHaveBeenCalledOnce()
      expect(gateway.mock.calls[0][1].headers).toEqual(options.headers)
      expect(pendingSpeech(scope)).toHaveLength(0)
    }
  )
})
