export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024
const ACCEPTED = ['image/png', 'image/jpeg']

/**
 * Client-side FR-4 pre-check so obviously wrong files fail fast. The server
 * re-checks the actual bytes; this only looks at size, MIME type and extension.
 */
export function checkFile(file: Blob, name: string): string | null {
  if (file.size === 0) return 'The file is empty.'
  if (file.size > MAX_UPLOAD_BYTES) return `The file is ${(file.size / (1024 * 1024)).toFixed(1)} MB; the limit is 20 MB.`
  const ext = name.toLowerCase().split('.').pop() ?? ''
  const typeOk = ACCEPTED.includes(file.type) || (!file.type && ['png', 'jpg', 'jpeg'].includes(ext))
  if (!typeOk) return 'Only PNG and JPEG images are accepted.'
  return null
}
