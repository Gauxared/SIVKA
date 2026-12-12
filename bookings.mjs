import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { adventures, clubClock, fixedParticipantCount, services } from "./public/booking-rules.mjs";

const defaultDatabase = fileURLToPath(new URL("./data/bookings.sqlite", import.meta.url));

export function openBookings(publicRoot) {
  const filename = path.resolve(process.env.BOOKINGS_DB || defaultDatabase);
  const relative = path.relative(publicRoot, filename);
  if (!path.isAbsolute(relative) && !relative.startsWith(`..${path.sep}`)) {
    throw new Error("BOOKINGS_DB must be outside the public directory.");
  }
  mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      service TEXT NOT NULL,
      date TEXT NOT NULL,
      time TEXT NOT NULL,
      people INTEGER NOT NULL,
      phone TEXT NOT NULL,
      created_at TEXT NOT NULL,
      notify_at INTEGER,
      adventure TEXT
    ) STRICT;
  `);
  db.exec("BEGIN IMMEDIATE");
  try {
    const columns = db.prepare("PRAGMA table_info(bookings)").all();
    if (!columns.some(column => column.name === "adventure")) {
      db.exec("ALTER TABLE bookings ADD COLUMN adventure TEXT");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    db.close();
    throw error;
  }
  return db;
}

function normalizeBooking(input) {
  if (!input || typeof input !== "object") return null;
  const { requestId, service, date, time, phone } = input;
  const adventure = input.adventure === "" ? null : input.adventure ?? null;
  const people = typeof input.people === "number" || (typeof input.people === "string" && /^\d+$/.test(input.people))
    ? Number(input.people) : 0;
  if (typeof requestId !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(requestId)) return null;
  if (!services.has(service) || !Number.isSafeInteger(people) || people < 1) return null;
  if (adventure !== null && adventures.get(adventure)?.service !== service) return null;
  const fixedCount = fixedParticipantCount(service, adventure);
  if (fixedCount !== null && people !== fixedCount) return null;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)
      || typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const calendarDate = new Date(date);
  if (Number.isNaN(calendarDate.getTime()) || !calendarDate.toISOString().startsWith(date)) return null;

  if (typeof phone !== "string" || !/^\+?[\d ().-]{8,24}$/.test(phone.trim())) return null;
  let digits = phone.replace(/\D/g, "");
  if (!phone.trim().startsWith("+")) {
    if (/^8\d{10}$/.test(digits)) digits = `7${digits.slice(1)}`;
    else if (/^\d{10}$/.test(digits)) digits = `7${digits}`;
  }
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;

  return { requestId: requestId.toLowerCase(), service, adventure, date, time, people, phone: `+${digits}` };
}

function sendJson(response, status, data) {
  return response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  }).end(JSON.stringify(data));
}

export function bookingHandler(db, notify) {
  const insert = db.prepare(`
    INSERT INTO bookings (request_id, service, adventure, date, time, people, phone, created_at, notify_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(request_id) DO NOTHING RETURNING id
  `);
  const find = db.prepare("SELECT id, service, adventure, date, time, people, phone FROM bookings WHERE request_id = ?");

  return async (request, response) => {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      return sendJson(response, 405, { error: "Используйте форму записи." });
    }
    if (request.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
      return sendJson(response, 415, { error: "Обновите страницу и попробуйте ещё раз." });
    }

    const chunks = [];
    let bytes = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length;
      if (bytes > 2048) {
        request.resume();
        return sendJson(response, 413, { error: "Заявка слишком большая." });
      }
      chunks.push(chunk);
    }

    let booking;
    try {
      booking = normalizeBooking(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
      return sendJson(response, 400, { error: "Обновите страницу и попробуйте ещё раз." });
    }
    if (!booking) return sendJson(response, 422, { error: "Проверьте услугу, число участников, дату, время и телефон." });

    const { requestId, service, adventure, date, time, people, phone } = booking;
    const replay = existing => {
      if (existing.service === service && existing.adventure === adventure && existing.date === date
          && existing.time === time && existing.people === people && existing.phone === phone) {
        return sendJson(response, 200, { id: existing.id });
      }
      return sendJson(response, 409, { error: "Эта заявка уже сохранена. Обновите страницу для новой записи." });
    };

    const existing = find.get(requestId);
    if (existing) return replay(existing);

    const now = new Date();
    if (`${date} ${time}` <= clubClock.format(now)) {
      return sendJson(response, 422, { error: "Выберите дату и время, которые ещё не наступили в Шерегеше." });
    }
    const saved = insert.get(requestId, service, adventure, date, time, people, phone, now.toISOString(), notify ? now.getTime() : null);
    return saved ? sendJson(response, 201, { id: saved.id }) : replay(find.get(requestId));
  };
}

export function startBookingNotifications(db, { token, chatId }) {
  const claim = db.prepare(`
    UPDATE bookings SET notify_at = ?
    WHERE id = (SELECT id FROM bookings WHERE notify_at <= ? ORDER BY notify_at, id LIMIT 1)
    RETURNING id, service, adventure, date, time, people, phone
  `);
  const setDue = db.prepare("UPDATE bookings SET notify_at = ? WHERE id = ?");
  let sending = false;

  async function notify() {
    if (sending) return;
    const now = Date.now();
    const booking = claim.get(now + 60000, now);
    if (!booking) return;
    sending = true;
    try {
      const localDate = booking.date.split("-").reverse().join(".");
      const adventure = adventures.get(booking.adventure);
      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: [
            `Заявка №${booking.id} · Сивка-Бурка`,
            ...(adventure ? [`Формат: ${adventure.title}`] : []),
            services.get(booking.service),
            `${localDate}, ${booking.time} (Шерегеш)`,
            `Участников: ${booking.people}`,
            `Телефон: ${booking.phone}`,
          ].join("\n"),
        }),
        signal: AbortSignal.timeout(8000),
      });
      const result = await response.json();
      if (response.ok && result.ok) {
        setDue.run(null, booking.id);
      } else {
        const delay = Math.max(60, Number(result.parameters?.retry_after) || 0);
        setDue.run(Date.now() + delay * 1000, booking.id);
        console.warn(`Telegram notification for booking #${booking.id} was deferred (HTTP ${response.status}).`);
      }
    } catch {
      console.warn(`Telegram notification for booking #${booking.id} was deferred.`);
    } finally {
      sending = false;
    }
  }

  setInterval(() => notify().catch(() => console.warn("Could not read the booking notification queue.")), 5000).unref();
}
