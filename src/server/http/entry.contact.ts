import { Effect, Layer } from 'effect'
import { liveLayers } from '../services/live'
import { contactResponse } from './contact'
import { requestMeta } from './respond'

/** `POST /api/contact` (http/contact.ts): its own chunk, with only the layers the form needs. */
export const handleContact = (request: Request, env: Cloudflare.Env): Promise<Response> => {
  const live = liveLayers(env)
  return Effect.runPromise(
    contactResponse(request, Layer.mergeAll(live.db, live.config, live.rateLimit, live.turnstile, live.email), requestMeta(request)),
  )
}
