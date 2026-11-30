export const COLORS = {
  "01": "#ad4054",
  "03": "#338b86",
  "04": "#bd8129",
  "05": "#7364a3",
  "06": "#4685b4",
  "07": "#7b804c",
  "08": "#c15f41",
};
export const colorOf = (id, net) =>
  COLORS[id] ||
  (/^#[0-9a-f]{6}$/i.test(net?.routes[id]?.color)
    ? net.routes[id].color
    : "#6c5876");
export const routeName = (id, net) =>
  id === "04" ? "Gig ’Em" : net.routes[id]?.name || id;
export const DESCRIPTIONS = {
  "01": "Main Campus · West Campus",
  "03": "MSC · White Creek · VTED",
  "04": "MSC · The Gardens",
  "05": "MSC · Bush School",
  "06": "MSC · General Services Complex",
  "07": "Campus · Easterwood Airport",
};
export const HOME = [30.6147, -96.3454];
export const INITIAL_ROUTES = ["01", "03", "04"];
export const DEFAULT_FEED = { status: "loading", vehicles: [] };
export const landmarks = [
  ["Kyle Field", "Kyle Field", "stadium"],
  ["Sterling C. Evans Library", "Evans Library", "library"],
  ["Memorial Student Center", "Memorial Student Center", "campus"],
  ["Reed Arena", "Reed Arena", "stadium"],
  ["Zachry Engineering Education Complex", "Zachry Engineering", "campus"],
  ["Student Recreation Center", "Student Rec Center", "stadium"],
  ["Academic Building", "Academic Building", "campus"],
  ["George Bush Presidential Library and Museum", "Bush Library", "library"],
];
export const timeText = (epoch) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
  }).format(epoch * 1000);
export const mins = (seconds) => Math.max(1, Math.round(seconds / 60)) + " min";
export const distanceText = (meters) =>
  meters < 130
    ? Math.round((meters * 3.28084) / 10) * 10 + " ft"
    : (meters / 1609.344).toFixed(1) + " mi";
export const placeKey = (p) =>
  p.name + ":" + p.pos.map((n) => n.toFixed(5)).join(",");
export const norm = (s) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
export const inRegion = ([lat, lon]) =>
  lat >= 30.4 && lat <= 30.83 && lon >= -96.65 && lon <= -96.18;
export function googleDirections(start, end, mode = "transit") {
  const params = new URLSearchParams({
    api: "1",
    origin: start.pos.join(","),
    destination: end.pos.join(","),
    travelmode: mode,
  });
  return "https://www.google.com/maps/dir/?" + params;
}
export async function api(path, body, signal) {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { signal },
  );
  const data = await res.json();
  if (!res.ok)
    throw new Error(data.error || "The request could not be completed.");
  return data;
}
export function routeDescription(id, net) {
  if (DESCRIPTIONS[id]) return DESCRIPTIONS[id];
  const p = net.patterns.find((p) => p.route === id);
  if (!p) return "Aggie Spirit route";
  const first = net.stops[p.stops[0]].name;
  let last = net.stops[p.stops.at(-1)].name;
  if (first === last)
    last = net.stops[p.stops[Math.floor(p.stops.length / 2)]].name;
  return first + " · " + last;
}
export function placesFor(campus, net) {
  const entries = campus.places.map((p) => ({ ...p, type: "Place" }));
  const popular = landmarks
    .map(([name, title, icon]) => {
      const place = entries.find((p) => p.name === name);
      return place
        ? {
            ...place,
            name: title,
            aliases: name,
            icon,
            type: "Campus landmark",
          }
        : null;
    })
    .filter(Boolean);
  const served = new Set(net.patterns.flatMap((p) => p.stops));
  const stops = [...served].map((id) => ({
    ...net.stops[id],
    id,
    code: id,
    type: "Bus stop",
  }));
  const unique = new Map();
  for (const p of [...popular, ...stops, ...entries]) {
    const key = placeKey(p);
    if (!unique.has(key)) unique.set(key, p);
  }
  return { all: [...unique.values()], popular };
}
export function searchPlaces(all, query) {
  const q = norm(query);
  const parts = q.split(" ").filter(Boolean);
  if (!q) return [];
  return all
    .map((p) => {
      const name = norm(p.name);
      const fields = norm(
        [p.name, p.aliases, p.address, p.code].filter(Boolean).join(" "),
      );
      const score =
        name === q || norm(p.code || "") === q
          ? 0
          : name.startsWith(q)
            ? 1
            : name.includes(q)
              ? 2
              : parts.every((n) => fields.includes(n))
                ? 3
                : 9;
      return [score, p];
    })
    .filter(([s]) => s < 9)
    .sort((a, b) => a[0] - b[0])
    .slice(0, 7)
    .map(([, p]) => p);
}
