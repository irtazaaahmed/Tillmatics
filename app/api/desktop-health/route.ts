export function GET(request: Request) {
  const token = process.env.TILLMATICS_STARTUP_TOKEN;
  if (!token || request.headers.get('x-tillmatics-startup') !== token) {
    return new Response(null, { status: 404 });
  }
  return Response.json({ service: 'tillmatics', token }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
