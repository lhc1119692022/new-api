import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { VideoParameterControls } from '../components/video-parameter-controls'
import {
  createDefaultVideoParams,
  resolveVideoModelProfile,
} from '../lib/video-model-params'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it.each([
  [16, 1, false],
  [10, 101, false],
  [15, 100, true],
] as const)(
  'checks a local Omni Edit MP4 (%i s, %i MiB) before upload',
  async (duration, megabytes, valid) => {
    const profile = resolveVideoModelProfile('gemini-omni-1.2-edit')
    const onAddMedia = vi.fn()
    const url = 'https://cdn.example/clip.mp4'
    const presign = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { reused: true, public_url: url } },
    })
    const { container } = render(
      <VideoParameterControls
        profile={profile}
        params={createDefaultVideoParams(profile)}
        media={[]}
        onChangeParams={vi.fn()}
        onAddMedia={onAddMedia}
        onRemoveMedia={vi.fn()}
        onMoveMedia={vi.fn()}
      />
    )
    const file = new File(['mp4'], 'clip.mp4', { type: 'video/mp4' })
    Object.defineProperty(file, 'size', { value: megabytes * 1024 * 1024 })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:clip')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(
      duration
    )
    vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(
      function (this: HTMLMediaElement) {
        this.dispatchEvent(new Event('loadedmetadata'))
      }
    )
    const input = container.querySelector('input[type="file"]')
    if (!input) throw new Error('Missing local media input')
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '上传本地素材' })).toBeEnabled()
    )
    if (!valid) {
      expect(presign).not.toHaveBeenCalled()
      expect(onAddMedia).not.toHaveBeenCalled()
      expect(screen.getByRole('alert')).toHaveTextContent('MP4')
      return
    }
    expect(presign).toHaveBeenCalledOnce()
    expect(onAddMedia).toHaveBeenCalledWith(
      'reference_video',
      url,
      file.name,
      duration,
      file.size
    )
  }
)
