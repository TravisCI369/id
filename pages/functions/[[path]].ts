// Pages Function: every request goes to the Worker through the service binding declared in wrangler.<environment>.toml. The domain
// is not on Cloudflare, so the Worker has no address of its own; this project is the address (id.schnackenburg.de is a CNAME to it).
// The request is passed on unchanged: the Worker sees the public https address, and its answer, with Set-Cookie headers and
// redirects, goes back to the browser untouched.

interface Env {
  WORKER: { fetch(request: Request): Promise<Response> }
}

export const onRequest = ({ request, env }: { request: Request; env: Env }): Promise<Response> => env.WORKER.fetch(request)
