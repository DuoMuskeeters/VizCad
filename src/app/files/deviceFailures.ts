/**
 * Conversions this device could not finish (`timeout`, `out_of_memory`, V-F9), per `fileId:version`, for this session
 * only. The server never stores them (another device may convert the file), so without this every open of the same
 * file would start the same conversion again and fail the same way. The file page opens such a file in its error state
 * with Try again; a model that opens forgets it.
 */
import type { ErrorCode } from '#/viewer/worker/protocol'

const failures = new Map<string, ErrorCode>()
const keyOf = (fileId: string, version: number) => `${fileId}:${version}`

export const rememberDeviceFailure = (fileId: string, version: number, code: ErrorCode) => void failures.set(keyOf(fileId, version), code)

export const deviceFailureOf = (fileId: string, version: number): ErrorCode | null => failures.get(keyOf(fileId, version)) ?? null

export const forgetDeviceFailure = (fileId: string, version: number) => void failures.delete(keyOf(fileId, version))
