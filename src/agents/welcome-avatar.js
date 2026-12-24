import { crc32, inflateSync } from 'node:zlib'
import { avatarMaxBytes, avatarPrefix, avatarSize } from '../../shared/welcome-design.js'

const magic = Buffer.from('89504e470d0a1a0a', 'hex')
const metadata = new Map([['sRGB', 1], ['gAMA', 4], ['cHRM', 32], ['pHYs', 9]])

function requireValid(ok) {
  if (!ok) throw new Error('头像必须是有效的 ' + avatarSize + ' × ' + avatarSize + ' 静态 PNG 缩略图')
}

// Only accept the small subset emitted by a canvas. Check the PNG on writes,
// including imports. Listing the market must not inflate every stored image.
export function checkAvatarPng(data) {
  const encoded = data.slice(avatarPrefix.length)
  const png = Buffer.from(encoded, 'base64')
  requireValid(png.length <= avatarMaxBytes && png.toString('base64') === encoded && png.subarray(0, 8).equals(magic))
  const blocks = []
  const seen = new Set()
  let stride
  for (let pos = 8; pos + 12 <= png.length;) {
    const length = png.readUInt32BE(pos)
    const end = pos + 8 + length
    const type = png.toString('latin1', pos + 4, pos + 8)
    requireValid(end + 4 <= png.length && crc32(png.subarray(pos + 4, end)) === png.readUInt32BE(end))
    const chunk = png.subarray(pos + 8, end)
    if (pos === 8) {
      requireValid(type === 'IHDR' && length === 13 && chunk.readUInt32BE(0) === avatarSize && chunk.readUInt32BE(4) === avatarSize)
      // 8-bit RGB / RGBA, deflate, standard filters, no interlacing.
      requireValid(chunk[8] === 8 && [2, 6].includes(chunk[9]) && chunk.readUIntBE(10, 3) === 0)
      stride = 1 + avatarSize * (chunk[9] === 6 ? 4 : 3)
    } else if (type === 'IDAT') {
      blocks.push(chunk)
    } else if (type === 'IEND') {
      requireValid(!length && end + 4 === png.length && blocks.length > 0)
      const expected = stride * avatarSize
      const compressed = Buffer.concat(blocks)
      let result
      try { result = inflateSync(compressed, { maxOutputLength: expected, info: true }) } catch { throw new Error('头像像素数据无效') }
      requireValid(result.buffer.length === expected && result.engine.bytesWritten === compressed.length)
      for (let row = 0; row < expected; row += stride) requireValid(result.buffer[row] <= 4)
      return
    } else {
      // Do not persist animation, EXIF, arbitrary text, or private chunks.
      requireValid(!blocks.length && !seen.has(type) && metadata.get(type) === length)
      seen.add(type)
    }
    pos = end + 4
  }
  throw new Error('头像数据不完整')
}
