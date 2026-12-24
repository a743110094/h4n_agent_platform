import { avatarSize, validateWelcomeAvatar } from '../../../shared/welcome-design.js'

const types = ['image/jpeg', 'image/png', 'image/webp']

// Verify the selected file itself before handing it to an image element.
// Renaming an SVG or changing its file extension must not turn it into a raster.
async function fileType(file) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const header = String.fromCharCode(...bytes)
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (header.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (header.startsWith('RIFF') && header.endsWith('WEBP')) return 'image/webp'
  return ''
}

export async function makeWelcomeAvatar(file) {
  if (file.size > 3 * 1024 * 1024) throw new Error('请选择不超过 3 MB 的图片')
  if (!file.size || !types.includes(file.type) || await fileType(file) !== file.type) {
    throw new Error('请选择 PNG、JPG 或 WebP 格式的图片')
  }

  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = () => reject(new Error('无法读取图片，请更换文件'))
      image.src = url
    })
    const w = image.naturalWidth
    const h = image.naturalHeight
    if (!w || !h || w * h > 16_000_000 || Math.max(w, h) > 8192) {
      throw new Error('图片尺寸超限，请选择不超过 1600 万像素、单边不超过 8192 像素的图片')
    }

    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = avatarSize
    const context = canvas.getContext('2d')
    if (!context) throw new Error('当前浏览器无法处理图片')
    context.imageSmoothingQuality = 'high'
    const side = Math.min(w, h)
    context.drawImage(image, (w - side) / 2, (h - side) / 2, side, side, 0, 0, avatarSize, avatarSize)
    return validateWelcomeAvatar({ type: 'image', data: canvas.toDataURL('image/png') })
  } finally {
    URL.revokeObjectURL(url)
  }
}
