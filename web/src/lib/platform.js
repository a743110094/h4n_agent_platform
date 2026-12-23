import { DEFAULT_PLATFORM_NAME } from '../../../shared/platform.js'

const name = globalThis.document?.querySelector?.('meta[name="platform-name"]')?.content.trim()
export const platformName = name && name !== '__PLATFORM_NAME__' ? name : DEFAULT_PLATFORM_NAME

if (globalThis.document?.title === '__PLATFORM_NAME__') document.title = platformName
