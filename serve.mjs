import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bookingHandler, openBookings, startBookingNotifications } from "./bookings.mjs";

const publicRoot = fileURLToPath(new URL("./public/", import.meta.url));
const port = Number(process.env.PORT ?? 4173);
const types = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function serveVideo(request, response, content) {
  const headers = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Length": content.length };
  if (!request.headers.range) {
    return response.writeHead(200, headers).end(request.method === "HEAD" ? undefined : content);
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, content.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), content.length - 1) : content.length - 1;
    if (Number.isSafeInteger(start) && start <= end) {
      headers["Content-Length"] = end - start + 1;
      headers["Content-Range"] = `bytes ${start}-${end}/${content.length}`;
      return response.writeHead(206, headers).end(request.method === "HEAD" ? undefined : content.subarray(start, end + 1));
    }
  }
  return response.writeHead(416, { "Content-Range": `bytes */${content.length}` }).end();
}

async function serveStatic(request, response, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return response.writeHead(405, { Allow: "GET, HEAD" }).end();
  }

  try {
    const pathname = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
    const filename = path.resolve(publicRoot, `.${pathname}`);
    const relative = path.relative(publicRoot, filename);
    const contentType = types[path.extname(filename)];
    if (relative.startsWith("..") || path.isAbsolute(relative) || !contentType) {
      return response.writeHead(404).end();
    }

    const content = await readFile(filename);
    if (contentType === "video/mp4") return serveVideo(request, response, content);
    response.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": content.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    }).end(request.method === "HEAD" ? undefined : content);
  } catch {
    response.writeHead(404).end();
  }
}

const db = openBookings(publicRoot);
if (process.argv.includes("--bookings")) {
  console.table(db.prepare("SELECT id, service, adventure, date, time, people, phone FROM bookings ORDER BY id DESC LIMIT 30").all());
  db.close();
} else {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (Boolean(token) !== Boolean(chatId)) throw new Error("Set both Telegram environment variables or leave both empty.");

  const notify = Boolean(token && chatId);
  const handleBooking = bookingHandler(db, notify);
  if (notify) startBookingNotifications(db, { token, chatId });

  createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/api/bookings") return await handleBooking(request, response);
      return await serveStatic(request, response, url);
    } catch {
      console.warn("Could not complete the HTTP request.");
      if (response.headersSent || response.destroyed) return response.end();
      response.writeHead(500, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      }).end(JSON.stringify({ error: "Попробуйте ещё раз или позвоните в клуб." }));
    }
  }).listen(port, "127.0.0.1", function () {
    console.log(`http://127.0.0.1:${this.address().port}/`);
  });
}
