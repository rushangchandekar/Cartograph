import { auth } from "@clerk/nextjs/server";
import { withOrgScope, listenConnection } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Stage updates as server-sent events, straight from the analyses trigger's
 * pg_notify. One direct (unpooled) connection per open stream, so LISTEN works
 * and nothing polls.
 */
export async function GET(
    request: Request,
    { params }: { params: Promise<{ analysisId: string }> },
) {
    const { userId, orgId } = await auth();
    if (!userId || !orgId) {
        return new Response("Unauthorized", { status: 401 });
    }

    const { analysisId } = await params;

    // Notify carries no org, so the stream is opened only for a row the policies
    // actually let this organization read.
    const visible = await withOrgScope(orgId, userId, async (client) => {
        const result = await client.query("SELECT 1 FROM analyses WHERE id = $1", [analysisId]);
        return result.rows.length > 0;
    });
    if (!visible) {
        return new Response("Not found", { status: 404 });
    }

    const channel = `"analysis:${analysisId}"`;
    const encoder = new TextEncoder();

    const stream = new ReadableStream({
        async start(controller) {
            const session = await listenConnection();
            const { client, close } = session;
            let closed = false;

            const shutdown = async () => {
                if (closed) return;
                closed = true;
                clearInterval(heartbeat);
                try {
                    await client.query(`UNLISTEN ${channel}`);
                } catch {
                    // Connection already gone; nothing to unlisten.
                }
                await close();
            };

            const heartbeat = setInterval(() => {
                if (closed) return;
                try {
                    controller.enqueue(encoder.encode(": ping\n\n"));
                } catch {
                    void shutdown();
                }
            }, 15_000);

            client.on("notification", (message) => {
                if (closed) return;
                controller.enqueue(encoder.encode(`data: ${message.payload}\n\n`));
            });
            client.on("error", () => {
                // Neon ends the LISTEN session when its compute goes idle or
                // restarts. Close the stream cleanly instead of throwing out of
                // the response, and let the browser reconnect.
                closed = true;
                clearInterval(heartbeat);
                void close();
                try {
                    controller.close();
                } catch {
                    // Stream already ended.
                }
            });
            request.signal.addEventListener("abort", () => void shutdown());

            await client.query(`LISTEN ${channel}`);
            controller.enqueue(encoder.encode(`event: ready\ndata: ${JSON.stringify({ analysisId })}\n\n`));
        },
    });

    return new Response(stream, {
        headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
        },
    });
}
