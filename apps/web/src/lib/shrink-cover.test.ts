import { afterEach, describe, expect, it, vi } from 'vitest'
import { coverSize, shrinkCover } from './shrink-cover'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const fileOf = (kilobytes: number, type: string, start = '') =>
  new File([start, new Uint8Array(kilobytes * 1024)], 'my.art.png', { type })

/** Stands in for the decoder and the canvas, which the test DOM does not have. */
function fakeBrowser(width: number, height: number, outputKilobytes: number) {
  const close = vi.fn()
  const decode = vi.fn().mockResolvedValue({ width, height, close })
  const drawImage = vi.fn()
  vi.stubGlobal('createImageBitmap', decode)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    drawImage,
  } as unknown as null)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) =>
    done(new Blob([new Uint8Array(outputKilobytes * 1024)], { type })),
  )
  return { close, decode, drawImage }
}

describe('coverSize', () => {
  it('shrinks 2:3 artwork to the frame', () => {
    expect(coverSize(1024, 1536)).toEqual({ width: 800, height: 1200 })
  })

  it('keeps wide and tall pictures big enough to fill the frame', () => {
    expect(coverSize(3840, 2160)).toEqual({ width: 2133, height: 1200 })
    expect(coverSize(1000, 6000)).toEqual({ width: 800, height: 4800 })
  })

  it('never enlarges', () => {
    expect(coverSize(300, 450)).toEqual({ width: 300, height: 450 })
    expect(coverSize(4000, 1000)).toEqual({ width: 4000, height: 1000 })
  })
})

describe('shrinkCover', () => {
  it('redraws a heavy cover as a smaller JPEG', async () => {
    const { close, drawImage } = fakeBrowser(1024, 1536, 200)
    const small = await shrinkCover(fileOf(900, 'image/png'))

    expect(small.name).toBe('my.art.jpg')
    expect(small.type).toBe('image/jpeg')
    expect(small.size).toBe(200 * 1024)
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 800, 1200)
    expect(close).toHaveBeenCalled()
  })

  it('keeps the original when the JPEG is no smaller', async () => {
    fakeBrowser(1024, 1536, 900)
    const file = fileOf(900, 'image/webp')

    expect(await shrinkCover(file)).toBe(file)
  })

  it('leaves light and animated files alone without decoding them', async () => {
    const { decode } = fakeBrowser(1024, 1536, 1)
    for (const file of [
      fileOf(100, 'image/png'),
      fileOf(900, 'image/gif'),
      fileOf(900, 'image/webp', 'RIFF....WEBPVP8X..........ANIM'),
      fileOf(900, 'image/png', 'PNG....IHDR.............acTL'),
    ]) {
      expect(await shrinkCover(file)).toBe(file)
    }
    expect(decode).not.toHaveBeenCalled()
  })

  it('hands back the original when the browser cannot read it', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('unreadable')))
    const broken = fileOf(900, 'image/png')

    expect(await shrinkCover(broken)).toBe(broken)
  })
})
