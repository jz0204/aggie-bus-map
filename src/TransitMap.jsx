import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import {
  Map as MapIcon,
  ChevronDown,
  Layers3,
  Plus,
  Minus,
  LocateFixed,
  X,
  MapPinned,
} from "lucide-react";
import { atlasLayer, drawStreetNames } from "./basemap.js";
import { colorOf, HOME, INITIAL_ROUTES, timeText } from "./data.js";

function overview(which) {
  const compact = window.matchMedia("(max-width:760px)").matches;
  if (which === "west") return [[30.6126, -96.3548], compact ? 14.6 : 15.3];
  return compact ? [[30.6145, -96.3432], 14.65] : [HOME, 15.45];
}
const CANOPY = [
  [30.5909992, -96.3761868],
  [30.6370051, -96.3247997],
];
const AREAS = [
  [[30.6216, -96.3504], "Northgate"],
  [[30.6149, -96.3545], "West Campus"],
  [[30.6057, -96.3355], "Southside"],
  [[30.616, -96.3408], "Texas A&M University"],
];
const ICONS = {
  campus: "m2 9 10-5 10 5-10 5z M6 11v5q6 4 12 0v-5 M22 9v6",
  library: "M3 5q5-1 9 2 4-3 9-2v14q-5-1-9 2-4-3-9-2z M12 7v14",
  stadium: "M3 9q9-6 18 0v7q-9 6-18 0z M3 9q9 6 18 0 M7 12v5m5-4v6m5-7v5",
  bus: "M6 4h12q2 0 2 3v10q0 2-2 2H6q-2 0-2-2V7q0-3 2-3z M4 12h16 M7 19v2m10-2v2 M7 15h2m6 0h2",
};
function dom(tag, cls, value) {
  const el = document.createElement(tag);
  el.className = cls;
  if (value !== undefined) el.textContent = value;
  return el;
}
function glyph(name) {
  const ns = "http://www.w3.org/2000/svg",
    svg = document.createElementNS(ns, "svg"),
    path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const [k, v] of Object.entries({
    d: ICONS[name] || ICONS.campus,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.8",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  }))
    path.setAttribute(k, v);
  svg.append(path);
  return svg;
}
const icon = (el, size = [0, 0], anchor = [0, 0]) =>
  L.divIcon({
    html: el,
    className: "atlas-symbol",
    iconSize: size,
    iconAnchor: anchor,
  });
function popup(place, cb) {
  const card = dom("div", "place-popup");
  card.append(
    dom("small", "", place.type || "Map point"),
    dom("strong", "", place.name),
  );
  if (place.address) card.append(dom("span", "popup-address", place.address));
  const actions = dom("div", "popup-actions");
  for (const [key, label] of [
    ["from", "Start here"],
    ["to", "Go here"],
  ]) {
    const b = dom("button", key === "to" ? "solid" : "", label);
    b.onclick = () => cb.choose(key, place);
    actions.append(b);
  }
  const save = dom(
    "button",
    "save-place",
    cb.isSaved(place) ? "Remove saved place" : "Save place",
  );
  save.onclick = () => {
    cb.save(place);
    cb.closePopup();
  };
  card.append(actions, save);
  return card;
}
function legBounds(legs) {
  const points = legs.flatMap((l) => l.points);
  return points.length ? L.latLngBounds(points) : null;
}

export default function TransitMap({
  net,
  campus,
  places,
  feed,
  selectedRoute,
  itinerary,
  location,
  action,
  picking,
  onChoose,
  onPick,
  onSave,
  isSaved,
  onLocate,
  onInfo,
  onRoute,
  onCancelPick,
}) {
  const host = useRef(null),
    mapRef = useRef(null),
    groups = useRef(null),
    latest = useRef(null);
  const [panel, setPanel] = useState(""),
    [area, setArea] = useState("Campus map"),
    [notice, setNotice] = useState("");
  const [layers, setLayers] = useState({
    routes: true,
    stops: true,
    places: true,
    street: false,
  });
  const [ready, setReady] = useState(0);
  latest.current = { onChoose, onPick, onSave, isSaved, onRoute, picking };
  function showPlace(map, p) {
    if (latest.current.picking) {
      latest.current.onPick(p);
      return;
    }
    const actions = {
      choose: (field, place) => {
        latest.current.onChoose(field, place);
        map.closePopup();
      },
      save: latest.current.onSave,
      isSaved: latest.current.isSaved,
      closePopup: () => map.closePopup(),
    };
    L.popup({
      className: "atlas-popup",
      minWidth: 165,
      closeButton: true,
      autoPanPadding: [30, 65],
    })
      .setLatLng(p.pos)
      .setContent(popup(p, actions))
      .openOn(map);
  }
  useEffect(() => {
    if (!host.current) return;
    const map = L.map(host.current, {
      zoomControl: false,
      attributionControl: false,
      zoomSnap: 0.05,
      zoomDelta: 1,
      minZoom: 10,
      maxZoom: 19,
      preferCanvas: true,
      scrollWheelZoom: true,
    }).setView(...overview("main"));
    mapRef.current = map;
    for (const [name, z] of Object.entries({
      atlasTrees: 220,
      atlasRoads: 230,
      atlasText: 290,
      atlasArea: 305,
      atlasLines: 420,
      atlasStops: 440,
      atlasPlaces: 452,
      atlasShields: 458,
      atlasTrip: 470,
      atlasGPS: 490,
    })) {
      const pane = map.createPane(name);
      pane.style.zIndex = z;
      if (["atlasText", "atlasArea", "atlasRoads", "atlasTrees"].includes(name))
        pane.style.pointerEvents = "none";
    }
    const atlas = atlasLayer(campus, net);
    const trees = L.imageOverlay("/canopy.png", CANOPY, {
      pane: "atlasTrees",
      opacity: 0.62,
      interactive: false,
    }).addTo(map);
    atlas.tiles.addTo(map);
    const roadNames = L.layerGroup().addTo(map),
      areas = L.layerGroup().addTo(map);
    const named = [
      ...places.popular.map((p) => p.pos),
      ...AREAS.map((a) => a[0]),
    ];
    const renderNames = () =>
      drawStreetNames(
        map,
        roadNames,
        atlas.names,
        named.map((p) => map.latLngToContainerPoint(p)),
      );
    renderNames();
    map.on("moveend", renderNames);
    for (const [pos, name] of AREAS) {
      L.marker(pos, {
        keyboard: false,
        interactive: false,
        pane: "atlasArea",
        icon: icon(
          dom(
            "span",
            name === "Texas A&M University" ? "campus-label" : "area-label",
            name,
          ),
        ),
      }).addTo(areas);
    }
    groups.current = {
      trees,
      atlas: atlas.tiles,
      roadNames,
      areas,
      lines: L.layerGroup().addTo(map),
      stops: L.layerGroup().addTo(map),
      places: L.layerGroup().addTo(map),
      gps: L.layerGroup().addTo(map),
      buses: L.layerGroup().addTo(map),
      trip: L.layerGroup().addTo(map),
    };
    map.on("click", (e) => {
      setPanel("");
      showPlace(map, {
        name: "Dropped pin",
        type: "Map point",
        pos: [e.latlng.lat, e.latlng.lng],
      });
    });
    L.control
      .scale({
        position: "bottomright",
        metric: false,
        imperial: true,
        maxWidth: 86,
      })
      .addTo(map);
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(host.current);
    setReady((n) => n + 1);
    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      groups.current = null;
    };
  }, [campus, net, places]);

  useEffect(() => {
    const map = mapRef.current,
      g = groups.current;
    if (!g) return;
    if (!layers.street) return;
    const tiles = L.tileLayer(
      "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      { maxZoom: 19, referrerPolicy: "strict-origin-when-cross-origin" },
    ).addTo(map);
    let failed = 0;
    function fail() {
      if (++failed === 4) {
        setLayers((v) => ({ ...v, street: false }));
        setNotice("Street tiles are unavailable. Showing the campus atlas.");
      }
    }
    tiles.on("tileerror", fail);
    for (const l of [g.atlas, g.trees, g.roadNames, g.areas])
      map.removeLayer(l);
    return () => {
      tiles.off("tileerror", fail);
      map.removeLayer(tiles);
      for (const l of [g.trees, g.atlas, g.roadNames, g.areas]) map.addLayer(l);
    };
  }, [layers.street, ready]);

  useEffect(() => {
    const map = mapRef.current,
      g = groups.current;
    if (!g) return;
    for (const k of ["lines", "stops", "places", "trip"]) g[k].clearLayers();
    const ids = selectedRoute ? [selectedRoute] : INITIAL_ROUTES;
    const patterns = net.patterns.filter((p) => ids.includes(p.route));
    const seenStops = new Set(),
      seenShapes = new Set(),
      labels = new Map();
    for (const p of patterns) {
      const color = colorOf(p.route, net);
      if (layers.routes && !itinerary && !seenShapes.has(p.shape)) {
        seenShapes.add(p.shape);
        const path = net.shapes[p.shape];
        L.polyline(path, {
          pane: "atlasLines",
          color: "#fffcf3",
          weight: 7.4,
          opacity: 0.95,
          interactive: false,
        }).addTo(g.lines);
        L.polyline(path, {
          pane: "atlasLines",
          color,
          weight: 3.8,
          opacity: 0.93,
          interactive: true,
        })
          .on("click", () => latest.current.onRoute(p.route))
          .addTo(g.lines);
        if (!labels.has(p.route) || path.length > labels.get(p.route).length)
          labels.set(p.route, path);
      }
      for (const sid of p.stops) {
        if (seenStops.has(sid) || !layers.stops || itinerary) continue;
        seenStops.add(sid);
        const stop = { ...net.stops[sid], id: sid, type: "Bus stop" };
        const mark = L.circleMarker(stop.pos, {
          pane: "atlasStops",
          radius: 3.7,
          color,
          weight: 1.9,
          fillColor: "#fffdf6",
          fillOpacity: 1,
          bubblingMouseEvents: false,
        }).addTo(g.stops);
        mark.on("click", () => showPlace(map, stop));
        mark.bindTooltip(dom("span", "", stop.name), {
          direction: "top",
          className: "atlas-tooltip",
        });
      }
    }
    const targets = {
      "01": [
        [30.61045, -96.3475],
        [30.6152, -96.3356],
      ],
      "03": [[30.6144, -96.3527]],
      "04": [[30.6202, -96.3378]],
    };
    for (const [id, path] of labels) {
      const spots = targets[id] || [path[Math.floor(path.length * 0.42)]];
      for (const target of spots) {
        const pos = path.reduce((a, b) =>
          map.distance(b, target) < map.distance(a, target) ? b : a,
        );
        const el = dom("span", "route-shield", id);
        el.style.setProperty("--route", colorOf(id, net));
        const marker = L.marker(pos, {
          pane: "atlasShields",
          icon: icon(el, [30, 20], [15, 10]),
          title: "Route " + id,
          alt: "Route " + id,
        }).addTo(g.lines);
        marker.on("click", () => latest.current.onRoute(id));
      }
    }
    if (layers.places && !itinerary)
      for (const p of places.popular.filter(
        (p) => !["Academic Building", "Student Rec Center"].includes(p.name),
      )) {
        const el = dom("div", "landmark " + p.icon);
        const pic = dom("span", "landmark-glyph");
        pic.append(glyph(p.icon));
        el.append(pic, dom("span", "landmark-label", p.name));
        L.marker(p.pos, {
          pane: "atlasPlaces",
          icon: icon(el, [25, 25], [12, 12]),
          title: p.name,
          alt: p.name,
        })
          .on("click", () => showPlace(map, p))
          .addTo(g.places);
      }
    if (itinerary?.legs?.length) {
      for (const leg of itinerary.legs) {
        const isRide = leg.kind === "ride",
          color = isRide ? colorOf(leg.route, net) : "#463e59";
        L.polyline(leg.points, {
          pane: "atlasTrip",
          color: "#fffdf4",
          weight: isRide ? 9 : 6,
          opacity: 0.95,
          interactive: false,
        }).addTo(g.trip);
        L.polyline(leg.points, {
          pane: "atlasTrip",
          color,
          weight: isRide ? 5.5 : 3.3,
          dashArray: isRide ? null : "2 7",
          interactive: false,
        }).addTo(g.trip);
        if (isRide)
          for (const pos of [leg.points[0], leg.points.at(-1)])
            L.circleMarker(pos, {
              pane: "atlasTrip",
              radius: 5,
              weight: 3,
              color,
              fillColor: "white",
              fillOpacity: 1,
            }).addTo(g.trip);
      }
      for (const [letter, point] of [
        ["A", itinerary.legs[0].points[0]],
        ["B", itinerary.legs.at(-1).points.at(-1)],
      ]) {
        L.marker(point, {
          pane: "atlasTrip",
          icon: icon(dom("b", "trip-pin", letter), [26, 26], [13, 23]),
          interactive: false,
        }).addTo(g.trip);
      }
    }
  }, [net, places, selectedRoute, itinerary, layers, ready]);

  useEffect(() => {
    const g = groups.current;
    if (!g) return;
    g.buses.clearLayers();
    for (const bus of feed.vehicles || []) {
      if (selectedRoute && selectedRoute !== bus.route) continue;
      const el = dom("span", "bus-marker");
      el.append(glyph("bus"), dom("b", "", bus.route));
      el.style.setProperty("--route", colorOf(bus.route, net));
      const info = dom("div", "place-popup");
      info.append(
        dom("small", "", "Live vehicle"),
        dom("strong", "", bus.name + " · Route " + bus.route),
        dom(
          "span",
          "popup-address",
          "GPS fix at " + timeText(bus.seen) + " CT",
        ),
      );
      if (bus.direction)
        info.append(dom("span", "popup-address", bus.direction));
      L.marker(bus.pos, {
        pane: "atlasGPS",
        title: "Bus " + bus.name,
        icon: icon(el, [45, 25], [22, 12]),
      })
        .addTo(g.buses)
        .bindPopup(info);
    }
  }, [feed, selectedRoute, net, ready]);
  useEffect(() => {
    const g = groups.current;
    if (!g) return;
    g.gps.clearLayers();
    if (!location) return;
    L.circle(location.pos, {
      pane: "atlasGPS",
      radius: Math.min(location.accuracy, 5000),
      color: "#2f76b7",
      weight: 1,
      fillColor: "#398cdb",
      fillOpacity: 0.09,
      interactive: false,
    }).addTo(g.gps);
    L.marker(location.pos, {
      pane: "atlasGPS",
      icon: icon(dom("span", "gps-dot"), [19, 19], [9, 9]),
      title: "Your location",
    })
      .addTo(g.gps)
      .bindTooltip("Your location");
  }, [location, ready]);
  function home(which) {
    const map = mapRef.current;
    setPanel("");
    map.closePopup();
    if (which === "all") {
      map.fitBounds(
        Object.values(net.stops).map((s) => s.pos),
        { padding: [40, 48], maxZoom: 15 },
      );
      setArea("Service area");
    } else {
      map.setView(...overview(which));
      setArea(which === "west" ? "West Campus" : "Campus map");
    }
  }
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !action) return;
    map.closePopup();
    if (action.type === "home") home("main");
    if (action.type === "point") {
      map.setView(action.point.pos, Math.max(map.getZoom(), 16));
      setArea("Selected place");
    }
    if (action.type === "route") {
      const ps = net.patterns.filter((p) => p.route === action.id),
        lines = ps.flatMap((p) => net.shapes[p.shape]);
      if (lines.length)
        map.fitBounds(lines, { padding: [47, 60], maxZoom: 16 });
      setArea("Route " + action.id);
    }
    if (action.type === "trip") {
      const bounds = legBounds(action.option.legs);
      if (bounds) map.fitBounds(bounds, { padding: [48, 74], maxZoom: 17 });
      setArea("Your trip");
    }
  }, [action, ready]);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(""), 5500);
      return () => clearTimeout(t);
    }
  }, [notice]);
  useEffect(() => {
    if (!panel) return;
    const close = (e) => {
      if (
        e.key === "Escape" ||
        (e.type === "pointerdown" && !e.target.closest(".map-pop-wrap"))
      )
        setPanel("");
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, [panel]);
  const toggle = (key) => setPanel(panel === key ? "" : key);
  return (
    <section
      className={"map-region" + (picking ? " picking" : "")}
      aria-label="Interactive campus transit map"
    >
      <div
        ref={host}
        className="map-canvas"
        aria-label="Map of Texas A&M bus routes"
      />
      <div className="map-top">
        <div className="map-pop-wrap">
          <button
            className="map-view float"
            onClick={() => toggle("area")}
            aria-expanded={panel === "area"}
          >
            <MapIcon size={16} />
            {area}
            <ChevronDown size={14} />
          </button>
          {panel === "area" && (
            <div className="map-menu float">
              {[
                ["main", "Main campus"],
                ["west", "West Campus"],
                ["all", "Entire service area"],
              ].map(([key, label]) => (
                <button key={key} onClick={() => home(key)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          className="north float"
          onClick={() => home("main")}
          title="Reset to north-up campus view"
          aria-label="Reset to campus view"
        >
          <i />
          <span>N</span>
        </button>
      </div>
      {picking && (
        <div className="pick-banner">
          <MapPinned size={17} />
          Tap the map to set your {picking === "from" ? "start" : "destination"}
          .
          <button aria-label="Cancel map selection" onClick={onCancelPick}>
            <X size={16} />
          </button>
        </div>
      )}
      {notice && (
        <div className="map-notice" role="status">
          {notice}
        </div>
      )}
      <div className="map-tools">
        <div className="map-pop-wrap">
          <button
            aria-label="Map layers"
            title="Map layers"
            className={
              "map-square float" + (panel === "layers" ? " active" : "")
            }
            onClick={() => toggle("layers")}
          >
            <Layers3 size={18} />
          </button>
          {panel === "layers" && (
            <div className="layer-menu map-menu float">
              <strong>Map layers</strong>
              {[
                ["routes", "Route lines"],
                ["stops", "Bus stops"],
                ["places", "Campus landmarks"],
                ["street", "Street basemap"],
              ].map(([k, label]) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={layers[k]}
                    onChange={() => setLayers((v) => ({ ...v, [k]: !v[k] }))}
                  />
                  {label}
                </label>
              ))}
            </div>
          )}
        </div>
        <button
          aria-label="Show my location"
          title="Show my location"
          className="map-square float"
          onClick={() => onLocate(false)}
        >
          <LocateFixed size={19} />
        </button>
        <div className="zoom float">
          <button
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => mapRef.current.zoomIn()}
          >
            <Plus size={19} />
          </button>
          <button
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => mapRef.current.zoomOut()}
          >
            <Minus size={19} />
          </button>
        </div>
      </div>
      <div className="map-key float">
        <div className="key-heading">
          <span className="key-grid" />
          Map key
        </div>
        <span>
          <i className="key-line" />
          Bus route
        </span>
        <span>
          <i className="key-stop" />
          Stop
        </span>
        <span>
          <i className="key-gps" />
          You
        </span>
      </div>
      <div className="credits">
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
        >
          © OpenStreetMap
        </a>
        <span>·</span>
        <button onClick={onInfo}>Map data</button>
      </div>
    </section>
  );
}
