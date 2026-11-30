import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  BusFront,
  ChevronDown,
  ChevronRight,
  Clock3,
  ExternalLink,
  Footprints,
  MapPin,
  Route,
  Search,
  Signpost,
  X,
} from "lucide-react";
import {
  api,
  colorOf,
  routeName,
  routeDescription,
  mins,
  distanceText,
  timeText,
  googleDirections,
  norm,
} from "./data.js";
import { PlaceIcon } from "./PlannerForm.jsx";

export function Badge({ id, net }) {
  return (
    <span
      className={"route-badge" + (id.length > 3 ? " long" : "")}
      style={{ "--route": colorOf(id, net) }}
    >
      {id}
    </span>
  );
}
export function RouteRow({ id, net, onClick }) {
  return (
    <button className="route-row" onClick={() => onClick(id)}>
      <Badge id={id} net={net} />
      <span className="row-text">
        <strong>{routeName(id, net)}</strong>
        <small>{routeDescription(id, net)}</small>
      </span>
      <ChevronRight size={17} className="row-arrow" />
    </button>
  );
}
export function RouteDirectory({ net, onRoute }) {
  const [q, setQ] = useState(""),
    [filter, setFilter] = useState("All");
  const ids = Object.keys(net.routes)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .filter((id) => {
      const onCampus = Number(id) < 10 || /^(01-04|03-05)$/.test(id);
      return (
        (filter === "All" || (filter === "Campus" ? onCampus : !onCampus)) &&
        norm(
          id + " " + routeName(id, net) + " " + routeDescription(id, net),
        ).includes(norm(q))
      );
    });
  return (
    <div className="side-page">
      <div className="eyebrow dark">
        <Route size={14} />
        Route directory
      </div>
      <h1>Bus routes</h1>
      <div className="small-search">
        <Search size={16} />
        <input
          aria-label="Search bus routes"
          placeholder="Search by route or name"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="filter-row">
        {["All", "Campus", "Off campus"].map((f) => (
          <button
            key={f}
            aria-pressed={f === filter}
            className={f === filter ? "selected" : ""}
            onClick={() => setFilter(f)}
          >
            {f}
          </button>
        ))}
      </div>
      {ids.length === 0 ? (
        <p className="empty-msg">No routes match that search.</p>
      ) : (
        ids.map((id) => (
          <RouteRow key={id} {...{ id, net }} onClick={onRoute} />
        ))
      )}
    </div>
  );
}

function Departures({ stop, route }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let timer;
    const c = new AbortController();
    async function update() {
      try {
        const d = await api(
          "departures/" + encodeURIComponent(stop),
          null,
          c.signal,
        );
        setData(d);
      } catch {
        if (!c.signal.aborted)
          setData({ source: "unavailable", departures: [] });
      }
      if (!c.signal.aborted) timer = setTimeout(update, 30000);
    }
    setData(null);
    update();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [stop]);
  const times =
    data?.departures.filter((d) => d.route === route).slice(0, 3) || [];
  return (
    <div className="departures" aria-live="polite">
      <b>Next departures</b>
      {!data
        ? "Checking…"
        : data.source === "unavailable"
          ? "Departure times unavailable."
          : times.length
            ? times.map((d, i) => (
                <span key={i}>
                  {timeText(d.when)} CT{" "}
                  <em>{d.live ? "Live estimate" : "Scheduled"}</em>
                </span>
              ))
            : "None listed in the next two hours."}
    </div>
  );
}

export function RouteDetail({
  id,
  net,
  saved,
  onSave,
  onBack,
  feed,
  onChoose,
  onFocus,
  onShowMap,
}) {
  const [idx, setIdx] = useState(0),
    [open, setOpen] = useState("");
  const sorted = net.patterns
    .filter((p) => p.route === id)
    .sort((a, b) => b.stops.length - a.stops.length);
  // Show the longest published stop sequence for each direction in the directory.
  const dirs = sorted.filter(
    (p, i) => sorted.findIndex((r) => r.direction === p.direction) === i,
  );
  const pattern = dirs[idx] || dirs[0],
    stops = pattern?.stops || [],
    buses = (feed.vehicles || []).filter((v) => v.route === id);
  return (
    <div className="side-page detail">
      <button className="back" onClick={onBack}>
        <ArrowLeft size={15} />
        All routes
      </button>
      <div className="detail-top">
        <Badge id={id} net={net} />
        <button
          className={"round-button" + (saved ? " marked" : "")}
          onClick={() => onSave(id)}
          aria-label={saved ? "Remove saved route" : "Save route"}
        >
          {saved ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
        </button>
      </div>
      <h1>{routeName(id, net)}</h1>
      <p className="subtitle">{routeDescription(id, net)}</p>
      <div className="route-meta">
        <span>
          <MapPin size={14} />
          {new Set(stops).size} stops
        </span>
        <span>
          <BusFront size={14} />
          {buses.length
            ? buses.length + " reporting"
            : feed.status === "empty" || feed.status === "live"
              ? "No vehicles reporting"
              : "Live tracking unavailable"}
        </span>
      </div>
      <button className="mobile-map-jump" onClick={onShowMap}>
        <MapPin size={14} />
        Show route on map
      </button>
      <h2>Stops on this route</h2>
      {dirs.length > 1 && (
        <label className="dir-select">
          <span>Direction</span>
          <select
            aria-label="Route direction"
            value={idx}
            onChange={(e) => {
              setIdx(Number(e.target.value));
              setOpen("");
            }}
          >
            {dirs.map((p, i) => (
              <option key={p.id} value={i}>
                {net.stops[p.stops[0]].name} → {net.stops[p.stops.at(-1)].name}
              </option>
            ))}
          </select>
        </label>
      )}
      <ol className="stop-list" style={{ "--route": colorOf(id, net) }}>
        {stops.map((s, i) => {
          const stop = { ...net.stops[s], id: s, type: "Bus stop" },
            key = s + "-" + i;
          return (
            <li key={key}>
              <button
                onClick={() => {
                  setOpen(open === key ? "" : key);
                  onFocus(stop);
                }}
                aria-expanded={open === key}
              >
                <i />
                <span>
                  {stop.name}
                  <small>Stop {s}</small>
                </span>
                <ChevronDown size={14} />
              </button>
              {open === key && (
                <>
                  <Departures stop={s} route={id} />
                  <div className="mini-actions">
                    <button onClick={() => onChoose("from", stop)}>
                      Start here
                    </button>
                    <button onClick={() => onChoose("to", stop)}>
                      Go here
                    </button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
export function Saved({ routes, places, net, onRoute, onChoose, onRemove }) {
  return (
    <div className="side-page">
      <div className="eyebrow dark">
        <Bookmark size={14} />
        Your collection
      </div>
      <h1>Saved</h1>
      <h2>Routes</h2>
      {routes.filter((id) => net.routes[id]).length ? (
        routes
          .filter((id) => net.routes[id])
          .map((id) => <RouteRow key={id} {...{ id, net }} onClick={onRoute} />)
      ) : (
        <p className="empty-msg">
          Open a route and tap its bookmark to keep it here.
        </p>
      )}
      <h2>Places</h2>
      {places.length ? (
        places.map((p, i) => (
          <div className="saved-place" key={i}>
            <button onClick={() => onChoose("to", p)}>
              <PlaceIcon place={p} />
              <span>{p.name}</span>
            </button>
            <button onClick={() => onRemove(p)} aria-label={"Remove " + p.name}>
              <X size={15} />
            </button>
          </div>
        ))
      ) : (
        <p className="empty-msg">Select a place on the map to save it.</p>
      )}
    </div>
  );
}
export function Results({
  result,
  index,
  onIndex,
  points,
  net,
  onBack,
  onShowMap,
}) {
  const opt = result.options[index];
  return (
    <div className="side-page results">
      <button className="back" onClick={onBack}>
        <ArrowLeft size={15} />
        Edit trip
      </button>
      <div className="eyebrow dark">
        <Signpost size={14} />
        Trip planner
      </div>
      <h1>Your directions</h1>
      <div className="endpoints">
        <span>
          <i />
          {points.from.name}
        </span>
        <span>
          <MapPin size={14} />
          {points.to.name}
        </span>
      </div>
      {result.options.length > 0 && (
        <div className="trip-choices" role="group" aria-label="Trip options">
          {result.options.map((o, i) => {
            const rides = o.legs.filter((l) => l.kind === "ride"),
              label =
                o.mode === "walk"
                  ? "Walk"
                  : rides.length > 1
                    ? "1 transfer"
                    : "Direct bus";
            return (
              <button
                key={i}
                className={i === index ? "chosen" : ""}
                onClick={() => onIndex(i)}
                aria-pressed={i === index}
              >
                {o.mode === "walk" ? (
                  <Footprints size={16} />
                ) : (
                  <BusFront size={16} />
                )}
                <span>
                  {label}
                  <b>{mins(o.seconds)}</b>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {result.mode === "reference" && (
        <p className="timing-notice">
          <Clock3 size={16} />
          <span>
            <strong>Route preview</strong>Travel times are estimates. Bus waits
            and current service are unconfirmed.
          </span>
        </p>
      )}
      {!result.options.some((o) => o.mode === "transit") && (
        <p className="empty-msg">
          {result.outside
            ? "This trip is outside the Aggie Spirit service area."
            : result.mode === "scheduled"
              ? "No scheduled bus connection within the next two hours."
              : "No bus connection found within walking range."}
        </p>
      )}
      {opt && (
        <>
          <button className="mobile-map-jump" onClick={onShowMap}>
            <MapPin size={14} />
            Show trip on map
          </button>
          <div className="trip-summary">
            <h2>{opt.mode === "walk" ? "Walking directions" : "Trip steps"}</h2>
            <span>
              {opt.scheduled ? "Scheduled" : "Estimated"} · {mins(opt.seconds)}
            </span>
          </div>
          <ol className="leg-list">
            {opt.legs.map((l, i) => (
              <li key={i}>
                <span className={"leg-icon " + l.kind}>
                  {l.kind === "ride" ? (
                    <BusFront size={17} />
                  ) : (
                    <Footprints size={17} />
                  )}
                </span>
                <div>
                  {l.kind === "ride" ? (
                    <>
                      <span
                        className="leg-route"
                        style={{ color: colorOf(l.route, net) }}
                      >
                        Route {l.route} · {routeName(l.route, net)}
                      </span>
                      <strong>Board at {l.start}</strong>
                      <p>Get off at {l.end}.</p>
                      <small>
                        Stops {l.boardId} → {l.alightId}
                      </small>
                      <small>
                        {l.depart
                          ? timeText(l.depart) +
                            " – " +
                            timeText(l.arrive) +
                            " CT · "
                          : ""}
                        {l.stopCount} {l.stopCount === 1 ? "stop" : "stops"} ·{" "}
                        {mins(l.seconds)}
                      </small>
                    </>
                  ) : (
                    <>
                      <strong>Walk to {l.end}</strong>
                      <small>
                        {distanceText(l.meters)} · {mins(l.seconds)}
                        {l.approximate ? " · Approximate path" : ""}
                      </small>
                      <a
                        target="_blank"
                        rel="noreferrer"
                        href={googleDirections(
                          { pos: l.points[0] },
                          { pos: l.points.at(-1) },
                          "walking",
                        )}
                      >
                        Walking directions <ArrowUpRight size={12} />
                      </a>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
      <a
        className="primary google-link"
        target="_blank"
        rel="noreferrer"
        href={googleDirections(
          points.from,
          points.to,
          opt?.mode === "walk" ? "walking" : "transit",
        )}
      >
        <MapPin size={17} />
        Open in Google Maps
        <ExternalLink size={15} />
      </a>
    </div>
  );
}
