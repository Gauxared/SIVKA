export const services = new Map([
  ["private-ride", "Индивидуальная прогулка"],
  ["group-ride", "Групповая прогулка"],
  ["skijoring", "Скиджоринг и тюбинг"],
  ["child-ride", "Катание в поводу"],
  ["stable-visit", "Знакомство с лошадьми"],
  ["photo-session", "Лошадь для фотосессии"],
]);

export const adventures = new Map([
  ["date-ride", { title: "Свидание верхом", service: "group-ride", people: 2 }],
  ["first-saddle", { title: "Первый раз в седле", service: "private-ride" }],
  ["family-visit", { title: "Семейное приключение", service: "stable-visit" }],
  ["horse-freeride", { title: "Конный фрирайд", service: "private-ride" }],
  ["shoria-photo", { title: "Фотосессия в Горной Шории", service: "photo-session" }],
]);

export function fixedParticipantCount(service, adventure) {
  return adventures.get(adventure)?.people ?? (service === "private-ride" ? 1 : null);
}

export const clubClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Novokuznetsk",
  dateStyle: "short",
  timeStyle: "short",
});
