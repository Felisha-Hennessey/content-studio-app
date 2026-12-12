// Normally the service worker answers shares from the phone's Gallery. If it
// isn't running yet (first share right after installing), land on the app.
export async function POST(req: Request) {
  return Response.redirect(new URL("/#calendar", req.url), 303);
}
