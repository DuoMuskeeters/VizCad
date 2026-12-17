/**
 * Shared loader for server-only route handlers (review-2 F14): loads `cloudflare:workers` and the route's entry chunk
 * dynamically so server modules never reach the client bundle or bloat the Worker entry chunk. Keep the literal
 * `() => import('#/server/...')` at each call site so Vite splits each entry into its own chunk.
 */
type Workers = typeof import('cloudflare:workers')

export type WorkerRuntime = {
  readonly env: Workers['env']
  readonly waitUntil: Workers['waitUntil']
}

export const serverRoute =
  <M, Ctx extends { readonly request: Request } = { readonly request: Request }>(
    load: () => Promise<M>,
    run: (mod: M, ctx: Ctx, runtime: WorkerRuntime) => Response | Promise<Response>,
  ) =>
  async (ctx: Ctx): Promise<Response> => {
    const [{ env, waitUntil }, mod] = await Promise.all([import('cloudflare:workers'), load()])
    return run(mod, ctx, { env, waitUntil })
  }

/** Same handler on every HTTP verb (endpoints whose server handler enforces method checks itself). */
export const allMethods = <H>(handler: H) => ({
  GET: handler,
  POST: handler,
  PUT: handler,
  PATCH: handler,
  DELETE: handler,
  OPTIONS: handler,
  HEAD: handler,
})
