/**
 * Makes a chosen cover small enough to travel before it is uploaded.
 *
 * Artwork often arrives as a PNG of several megabytes. A shelf shows it a few
 * hundred pixels wide, and the servers that build link previews in chat apps
 * may give up on a file that size and show no picture.
 */

/** Over three times the largest cover on any page, for sharp screens. 2:3, like the frame. */
const WIDTH = 800
const HEIGHT = 1200

/** Already light enough: re-encoding would only cost quality. */
const SMALL_ENOUGH_BYTES = 300 * 1024

const JPEG_QUALITY = 0.85

/**
 * The size to draw at: same shape, never enlarged, and just big enough to fill
 * the frame. Not to fit inside it: the page crops a wide or tall picture to the
 * frame, so one shrunk to fit would be stretched back up and look soft.
 */
export function coverSize(width: number, height: number) {
  const scale = Math.min(1, Math.max(WIDTH / width, HEIGHT / height))
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

/** An animated WebP or PNG names its animation chunk near the start. */
async function isAnimated(file: File): Promise<boolean> {
  return file.type === 'image/gif' || /ANIM|acTL/.test(await file.slice(0, 65536).text())
}

/**
 * Returns a JPEG version of the image, or the same file when there is nothing
 * to gain. It never throws: if the browser cannot read the image, the original
 * goes up and the API decides, as it always has.
 */
export async function shrinkCover(file: File): Promise<File> {
  if (file.size <= SMALL_ENOUGH_BYTES) return file

  let bitmap: ImageBitmap | undefined
  try {
    // A canvas would keep only the first frame.
    if (await isAnimated(file)) return file

    bitmap = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    Object.assign(canvas, coverSize(bitmap.width, bitmap.height))

    const context = canvas.getContext('2d')
    if (!context) return file
    // JPEG has no transparency, and see-through areas would turn black.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY),
    )
    if (!blob || blob.size >= file.size) return file

    const name = file.name.replace(/\.[^.]+$/, '') || 'cover'
    return new File([blob], `${name}.jpg`, { type: 'image/jpeg' })
  } catch {
    return file
  } finally {
    bitmap?.close()
  }
}
