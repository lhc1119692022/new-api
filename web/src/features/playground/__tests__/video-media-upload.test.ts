import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import {
  acceptForAvailableVideoRoles,
  acceptForVideoMediaRole,
  matchesVideoMediaRole,
  readReferenceDuration,
  resolveVideoMediaRoleForFile,
  uploadVideoReferenceMedia,
  VideoMediaUploadError,
} from '../lib/video-media-upload'

describe('video-media-upload', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('retries a throttled confirmation for the same object without repeating the PUT', async () => {
    vi.useFakeTimers()
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce({
        data: {
          data: { object_id: 41, upload_url: 'https://storage.test/file' },
        },
      } as never)
      .mockRejectedValueOnce({
        response: {
          status: 429,
          headers: new Headers({ 'Retry-After': '2' }),
          data: '',
        },
      })
      .mockResolvedValueOnce({
        data: { data: { public_url: 'https://media.test/a' } },
      } as never)
    const put = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }))
    const file = new File(['sample'], 'poster.png')
    // This case exercises the clock, not the asynchronous browser digest.
    vi.spyOn(file, 'arrayBuffer').mockRejectedValue(
      new Error('digest unavailable')
    )
    const upload = uploadVideoReferenceMedia(file)
    const done = expect(upload).resolves.toMatchObject({
      url: 'https://media.test/a',
    })
    await vi.advanceTimersByTimeAsync(1999)
    expect(post).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(put).toHaveBeenCalledTimes(1)
    expect(post.mock.calls.map(([path]) => path)).toEqual([
      '/api/user/media/presign',
      '/api/user/media/complete',
      '/api/user/media/complete',
    ])
    expect(post.mock.calls[2]?.[1]).toEqual({ object_id: 41 })
  })

  it.each(['MEDIA_STORAGE_EXCEEDED', 'MEDIA_DAILY_DOWNLOAD_EXCEEDED'])(
    'never retries a hard 429 quota (%s)',
    async (code) => {
      const post = vi
        .spyOn(api, 'post')
        .mockResolvedValueOnce({
          data: {
            data: { object_id: 42, upload_url: 'https://storage.test/file' },
          },
        } as never)
        .mockRejectedValueOnce({
          response: {
            status: 429,
            headers: { 'Retry-After': '1' },
            data: { error: { code } },
          },
        })
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(null, { status: 200 })
      )
      await expect(
        uploadVideoReferenceMedia(new File(['sample'], 'poster.png'))
      ).rejects.toMatchObject({ code })
      expect(post).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['reference_video', 'reference_audio'] as const)(
    'reads local %s duration without uploading and releases the temporary URL',
    async (role) => {
      const media = document.createElement(
        role === 'reference_audio' ? 'audio' : 'video'
      )
      vi.spyOn(document, 'createElement').mockReturnValueOnce(media)
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-media')
      const revoke = vi
        .spyOn(URL, 'revokeObjectURL')
        .mockImplementation(() => {})
      Object.defineProperty(media, 'duration', { value: 7.6 })
      const duration = readReferenceDuration(new File(['test'], 'sample'), role)
      media.dispatchEvent(new Event('loadedmetadata'))
      expect(await duration).toBe(7.6)
      expect(revoke).toHaveBeenCalledWith('blob:test-media')
    }
  )

  it('matches image, video, and audio roles accurately', () => {
    expect(acceptForVideoMediaRole('first_frame')).toBe('image/*')
    expect(acceptForVideoMediaRole('reference_video')).toBe('video/*')
    expect(acceptForVideoMediaRole('reference_audio')).toBe('audio/*')
    expect(
      acceptForAvailableVideoRoles([
        { role: 'reference_image', count: 0, max: 3 },
        { role: 'reference_video', count: 0, max: 1 },
        { role: 'reference_audio', count: 1, max: 1 },
      ])
    ).toBe('image/*,video/*')

    expect(
      matchesVideoMediaRole({ name: 'a.png', type: 'image/png' }, 'first_frame')
    ).toBe(true)
    expect(
      matchesVideoMediaRole(
        { name: 'clip.mp4', type: 'video/mp4' },
        'reference_video'
      )
    ).toBe(true)
    expect(
      matchesVideoMediaRole(
        { name: 'clip.mp4', type: 'video/mp4' },
        'first_frame'
      )
    ).toBe(false)
  })

  it('routes dropped media to the matching available role automatically', () => {
    const slots = [
      { role: 'reference_image' as const, count: 0, max: 3 },
      { role: 'reference_video' as const, count: 0, max: 1 },
      { role: 'reference_audio' as const, count: 0, max: 1 },
    ]
    expect(
      resolveVideoMediaRoleForFile(
        { name: 'clip.mp4', type: 'video/mp4' },
        'reference_image',
        slots
      )
    ).toBe('reference_video')
    expect(
      resolveVideoMediaRoleForFile(
        { name: 'bgm.mp3', type: 'audio/mpeg' },
        'reference_image',
        slots
      )
    ).toBe('reference_audio')
  })

  it('uploads via /api/user/media/presign, direct PUT, and /api/user/media/complete', async () => {
    const postSpy = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            reused: false,
            object_id: 42,
            upload_url:
              'https://magirouter-media-hk.oss-cn-hongkong.aliyuncs.com/obj?sig=1',
            upload_method: 'PUT',
            upload_headers: { 'Content-Type': 'video/mp4' },
            public_url:
              'https://media-oss.magirouter.com/magicanva/media/u1/clip.mp4',
          },
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            public_url:
              'https://media-oss.magirouter.com/magicanva/media/u1/clip.mp4',
          },
        },
      } as never)

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 200 }))

    const file = new File(['video-bytes'], 'clip.mp4', { type: 'video/mp4' })
    const result = await uploadVideoReferenceMedia(file)

    expect(result).toEqual({
      url: 'https://media-oss.magirouter.com/magicanva/media/u1/clip.mp4',
      fileName: 'clip.mp4',
      reused: false,
    })
    expect(postSpy).toHaveBeenNthCalledWith(
      1,
      '/api/user/media/presign',
      expect.objectContaining({
        file_name: 'clip.mp4',
        content_type: 'video/mp4',
        size_bytes: file.size,
      }),
      expect.any(Object)
    )
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://magirouter-media-hk.oss-cn-hongkong.aliyuncs.com/obj?sig=1',
      expect.objectContaining({
        method: 'PUT',
        headers: { 'Content-Type': 'video/mp4' },
        body: file,
      })
    )
    expect(postSpy).toHaveBeenNthCalledWith(
      2,
      '/api/user/media/complete',
      { object_id: 42 },
      expect.any(Object)
    )
  })

  it('reuses deduplicated objects without issuing a redundant PUT', async () => {
    vi.spyOn(api, 'post').mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          reused: true,
          object_id: 99,
          public_url:
            'https://media-oss.magirouter.com/magicanva/media/u1/reused.png',
        },
      },
    } as never)
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const file = new File(['png-bytes'], 'first.png', { type: 'image/png' })
    const result = await uploadVideoReferenceMedia(file)

    expect(result.reused).toBe(true)
    expect(result.url).toBe(
      'https://media-oss.magirouter.com/magicanva/media/u1/reused.png'
    )
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('aborts pending upload record when direct PUT fails', async () => {
    const postSpy = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: {
            reused: false,
            object_id: 77,
            upload_url:
              'https://magirouter-media-hk.oss-cn-hongkong.aliyuncs.com/fail',
            upload_method: 'PUT',
            upload_headers: { 'Content-Type': 'image/png' },
            public_url:
              'https://media-oss.magirouter.com/magicanva/media/u1/fail.png',
          },
        },
      } as never)
      .mockResolvedValueOnce({ data: { success: true } } as never)

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Forbidden', { status: 403 })
    )

    const file = new File(['png-bytes'], 'fail.png', { type: 'image/png' })
    await expect(uploadVideoReferenceMedia(file)).rejects.toThrow(/HTTP 403/)
    expect(postSpy).toHaveBeenNthCalledWith(2, '/api/user/media/abort', {
      object_id: 77,
    })
  })

  it('propagates MEDIA_RELAY_NOT_CONFIGURED error code for graceful fallback', async () => {
    vi.spyOn(api, 'post').mockRejectedValueOnce({
      response: {
        data: {
          success: false,
          code: 'MEDIA_RELAY_NOT_CONFIGURED',
          message: 'Cloud media relay is not enabled or configured',
        },
      },
    })

    const file = new File(['png-bytes'], 'first.png', { type: 'image/png' })
    await expect(uploadVideoReferenceMedia(file)).rejects.toMatchObject({
      name: VideoMediaUploadError.name,
      code: 'MEDIA_RELAY_NOT_CONFIGURED',
    })
  })
})
