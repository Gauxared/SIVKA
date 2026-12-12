import { adventures, clubClock, fixedParticipantCount, services } from "./booking-rules.mjs";
import "./photo-gallery.mjs";

const form = document.querySelector("#booking-form");
const { service, adventure, date, time, people } = form.elements;
const adventureNote = document.querySelector("#booking-adventure");
const adventureTitle = adventureNote.querySelector("strong");
const clearAdventure = adventureNote.querySelector("button");
const submit = form.querySelector('button[type="submit"]');
const result = document.querySelector("#booking-result");
const [fewer, more] = form.querySelectorAll("[data-step]");
let currentAttempt;
let sending = false;

for (const [id, label] of services) service.add(new Option(label, id));

function updateDateTime() {
  const [today, clock] = clubClock.format(new Date()).split(" ");
  date.min = today;
  time.setCustomValidity(date.value === today && time.value && time.value <= clock
    ? "Выберите время, которое ещё не наступило в Шерегеше."
    : "");
}

function updatePeople() {
  const count = fixedParticipantCount(service.value, adventure.value);
  if (count !== null) people.value = String(count);
  people.readOnly = count !== null;
  fewer.disabled = people.readOnly || people.valueAsNumber <= 1;
  more.disabled = people.readOnly;
}

function updateDraft() {
  const format = adventures.get(adventure.value);
  const matchesService = format?.service === service.value;
  if (!matchesService) adventure.value = "";
  adventureNote.hidden = !matchesService;
  adventureTitle.textContent = matchesService ? format.title : "";
  updateDateTime();
  updatePeople();
  result.hidden = true;
  submit.disabled = sending;
}

for (const button of [fewer, more]) {
  button.addEventListener("click", () => {
    people.stepUp(Number(button.dataset.step));
    updateDraft();
  });
}

document.querySelectorAll("[data-service]").forEach(link => {
  link.addEventListener("click", () => {
    adventure.value = "";
    service.value = link.dataset.service;
    updateDraft();
  });
});

document.querySelectorAll("[data-adventure]").forEach(link => {
  link.addEventListener("click", () => {
    const format = adventures.get(link.dataset.adventure);
    if (!format) return;
    adventure.value = link.dataset.adventure;
    service.value = format.service;
    updateDraft();
    trackGoal("adventure_selected", { adventure: adventure.value });
  });
});

clearAdventure.addEventListener("click", () => {
  adventure.value = "";
  updateDraft();
  service.focus();
});

for (const video of document.querySelectorAll("video")) {
  video.addEventListener("play", () => {
    document.querySelectorAll("video").forEach(other => {
      if (other !== video) other.pause();
    });
  });
}

function showResult(status, heading, message) {
  const title = document.createElement("strong");
  title.textContent = heading;
  const text = document.createElement("p");
  text.textContent = message;
  result.dataset.status = status;
  result.replaceChildren(title, text);
  result.hidden = false;
}

form.addEventListener("input", updateDraft);

form.addEventListener("submit", async event => {
  event.preventDefault();
  updateDateTime();
  if (sending || !form.reportValidity()) return;

  const fields = Object.fromEntries(new FormData(form));
  const signature = JSON.stringify(fields);
  if (currentAttempt?.signature !== signature) {
    currentAttempt = { signature, requestId: crypto.randomUUID() };
  }

  sending = true;
  submit.disabled = true;
  submit.textContent = "Отправляем…";
  let saved = false;
  try {
    const response = await fetch("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...fields, requestId: currentAttempt.requestId }),
    });
    const booking = await response.json();
    if (!response.ok) {
      showResult("error", "Проверьте заявку", booking.error);
      return;
    }

    saved = true;
    showResult("success", `Заявка №${booking.id} принята`, "Администратор позвонит, чтобы подтвердить время прогулки и стоимость.");
    if (!currentAttempt.tracked) {
      currentAttempt.tracked = true;
      trackGoal("booking_requested");
      if (fields.adventure) {
        trackGoal(`booking_${fields.adventure.replaceAll("-", "_")}`, { adventure: fields.adventure });
      }
    }
  } catch {
    showResult("error", "Заявка не отправилась", "Попробуйте ещё раз или позвоните в клуб по номеру +7 (913) 321-89-55.");
  } finally {
    sending = false;
    submit.disabled = saved && JSON.stringify(Object.fromEntries(new FormData(form))) === signature;
    submit.textContent = "Отправить заявку";
  }
});

updateDraft();

const metricId = document.querySelector('meta[name="yandex-metrika-id"]').content.trim();
function trackGoal(name, params) {
  if (typeof window.ym === "function" && /^[1-9]\d*$/.test(metricId)) {
    window.ym(Number(metricId), "reachGoal", name, params);
  }
}

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
if ("IntersectionObserver" in window && !reducedMotion.matches) {
  const reveal = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      reveal.unobserve(entry.target);
      if (reducedMotion.matches) continue;
      entry.target.animate(
        [{ opacity: .52, transform: "translateY(12px)" }, { opacity: 1, transform: "translateY(0)" }],
        { duration: 540, easing: "cubic-bezier(.2,.7,.25,1)" },
      );
    }
  }, { threshold: .12 });
  document.querySelectorAll("[data-reveal]").forEach(element => reveal.observe(element));
}

if (/^[1-9]\d*$/.test(metricId)) {
  window.ym = window.ym || function (...args) { (window.ym.a ||= []).push(args); };
  window.ym.l = Date.now();

  const metricScript = document.createElement("script");
  metricScript.async = true;
  metricScript.src = `https://mc.yandex.ru/metrika/tag.js?id=${metricId}`;
  document.head.append(metricScript);
  window.ym(Number(metricId), "init", { webvisor: false, trackLinks: true });

  document.querySelectorAll("[data-map-link]").forEach(link => {
    link.addEventListener("click", () => trackGoal("map_open"));
  });
}
