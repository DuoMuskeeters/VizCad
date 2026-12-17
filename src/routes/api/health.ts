import { createFileRoute } from '@tanstack/react-router'
import { serverRoute } from '../-server'

export const Route = createFileRoute('/api/health')({
  server: {
    handlers: {
      GET: serverRoute(
        () => import('#/server/services/D1Health'),
        ({ healthResponse }, { request }, { env }) => healthResponse(env.vizcad_auth, request.headers.get('cf-ray')),
      ),
    },
  },
})
