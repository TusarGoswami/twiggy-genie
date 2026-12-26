import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function proxyMcp(req: NextRequest) {
  const backendUrl = process.env.BACKEND_URL;
  if (!backendUrl) {
    return Response.json(
      {
        error: {
          code: "CONFIG_ERROR",
          message: "BACKEND_URL is not configured on Vercel.",
        },
      },
      { status: 500 },
    );
  }

  const target = new URL(`/mcp${req.nextUrl.search}`, backendUrl);

  const headers = new Headers();
  for (const name of [
    "authorization",
    "content-type",
    "accept",
    "mcp-session-id",
    "last-event-id",
  ]) {
    const val = req.headers.get(name);
    if (val) headers.set(name, val);
  }

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const upstream = await fetch(target, {
    method: req.method,
    headers,
    body: hasBody ? req.body : undefined,
    ...(hasBody ? ({ duplex: "half" } as Record<string, unknown>) : {}),
  });

  const resHeaders = new Headers(upstream.headers);
  resHeaders.delete("content-encoding");
  resHeaders.delete("content-length");

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: resHeaders,
  });
}

export const GET = proxyMcp;
export const POST = proxyMcp;
export const DELETE = proxyMcp;
