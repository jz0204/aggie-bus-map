import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  BusFront,
  CircleHelp,
  Info,
  Map as MapIcon,
  MapPin,
  Radio,
  Route,
  X,
} from "lucide-react";
import TransitMap from "./TransitMap.jsx";
import PlannerForm, { PlaceIcon } from "./PlannerForm.jsx";
import {
  Results,
  RouteDetail,
  RouteDirectory,
  RouteRow,
  Saved,
} from "./Panels.jsx";
import {
  api,
  DEFAULT_FEED,
  inRegion,
  placeKey,
  placesFor,
  timeText,
} from "./data.js";

function readSaved(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function useSaved(key) {
  const [value, setValue] = useState(() => readSaved(key));
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Storage may be disabled. */
    }
  }, [key, value]);
  return [value, setValue];
}
function Clock() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  return <time>{timeText(now / 1000)} CT</time>;
}
function Brand() {
  return (
    <>
      <img src="/mark.svg" width="41" height="41" alt="" />
      <span className="brand-words">
        <strong>
          Aggie Atlas<span>.</span>
        </strong>
        <small>Campus transit</small>
      </span>
    </>
  );
}
function FeedStatus({ feed, onClick }) {
  const live = feed.status === "live",
    text = live
      ? "Live tracking"
      : feed.status === "empty"
        ? "No buses reporting"
        : feed.status === "loading"
          ? "Checking live feed"
          : feed.status === "stale"
            ? "GPS updates delayed"
            : "Live feed unavailable";
  return (
    <button className={"feed-status " + (live ? "live" : "")} onClick={onClick}>
      <i />
      <span>{text}</span>
      <Info size={13} />
    </button>
  );
}
function Sources({ feed, net, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sources"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="dialog-content">
        <button
          aria-label="Close information"
          className="dialog-close round-button"
          onClick={onClose}
        >
          <X size={18} />
        </button>
        <div className="eyebrow dark">
          <Radio size={15} />
          Data sources
        </div>
        <h1>Transit information</h1>
        <h2>Vehicle tracking</h2>
        <p>
          {
            {
              live:
                feed.vehicles.length +
                " vehicles have a GPS fix from the last three minutes.",
              empty: "The rider feed responded with no vehicles.",
              stale:
                "The feed responded, but its latest GPS fixes are too old to display.",
              loading: "Checking the TAMU rider feed.",
              unavailable:
                "The university rider feed is currently unavailable. Live markers will return when fresh GPS fixes arrive.",
            }[feed.status]
          }
        </p>
        {feed.checked && (
          <small>Last checked at {timeText(feed.checked)} CT</small>
        )}
        <a
          href="https://aggiespirit.ts.tamu.edu/RouteMap"
          target="_blank"
          rel="noreferrer"
        >
          Official Aggie Spirit map <ArrowUpRight size={14} />
        </a>
        <h2>Routes and trips</h2>
        <p>
          {net.mode === "scheduled"
            ? "The planner uses the university’s published timetable, including service dates and transfers."
            : "The planner is using saved route geometry and stop-to-stop travel estimates. Confirm service before leaving."}{" "}
          Walking legs follow mapped paths where available.
        </p>
        <a
          href="https://transport.tamu.edu/webFS/gtfs/google_transit.zip"
          target="_blank"
          rel="noreferrer"
        >
          TAMU schedule feed <ArrowUpRight size={14} />
        </a>
        <h2>Map and location</h2>
        <p>
          Campus streets and buildings come from OpenStreetMap. Tree cover comes
          from USGS lidar. Your browser shares GPS only after you grant
          permission. Google Maps opens separately with the endpoints you
          choose.
        </p>
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
        >
          © OpenStreetMap contributors · ODbL <ArrowUpRight size={14} />
        </a>
      </div>
    </dialog>
  );
}

export default function App() {
  const [assets, setAssets] = useState(null),
    [loadError, setLoadError] = useState(false);
  const [page, setPage] = useState("explore"),
    [route, setRoute] = useState(""),
    [info, setInfo] = useState(false);
  const [points, setPoints] = useState({ from: null, to: null }),
    [active, setActive] = useState(null),
    [picking, setPicking] = useState(null);
  const [location, setLocation] = useState(null),
    [geoBusy, setGeoBusy] = useState(false),
    [notice, setNotice] = useState("");
  const [result, setResult] = useState(null),
    [index, setIndex] = useState(0),
    [busy, setBusy] = useState(false);
  const [feed, setFeed] = useState(DEFAULT_FEED),
    [action, setAction] = useState(null);
  const [savedRoutes, setSavedRoutes] = useSaved("aggie-atlas-routes"),
    [savedPlaces, setSavedPlaces] = useSaved("aggie-atlas-places");
  const watch = useRef(null),
    planController = useRef(null),
    geoIntent = useRef(null),
    side = useRef(null);
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const viewingResult = useRef(false);
  viewingResult.current = Boolean(result);

  useEffect(() => {
    const c = new AbortController();
    Promise.all([
      fetch("/campus.json", { signal: c.signal }).then((r) => r.json()),
      api("network", null, c.signal),
    ])
      .then(([campus, net]) => setAssets({ campus, net }))
      .catch((e) => {
        if (e.name !== "AbortError") setLoadError(true);
      });
    return () => c.abort();
  }, []);
  useEffect(() => {
    let disposed = false,
      timer,
      controller;
    async function poll() {
      clearTimeout(timer);
      controller?.abort();
      controller = new AbortController();
      if (document.hidden) return;
      try {
        const data = await api("live", null, controller.signal);
        if (!disposed) setFeed(data);
      } catch (err) {
        if (!disposed && err.name !== "AbortError")
          setFeed({ status: "unavailable", vehicles: [] });
      }
      if (!disposed && !document.hidden) timer = setTimeout(poll, 30000);
    }
    const visibility = () => {
      if (!document.hidden) poll();
      else {
        clearTimeout(timer);
        controller?.abort();
      }
    };
    poll();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  useEffect(
    () => () => {
      if (watch.current != null)
        navigator.geolocation?.clearWatch(watch.current);
      planController.current?.abort();
    },
    [],
  );
  const places = useMemo(
    () => (assets ? placesFor(assets.campus, assets.net) : null),
    [assets],
  );
  useEffect(() => {
    if (side.current) side.current.scrollTop = 0;
  }, [page, route, result]);
  useEffect(() => {
    if (!assets || result || busy) return;
    const c = new AbortController();
    async function refresh() {
      if (document.hidden) return;
      try {
        const health = await api("health", null, c.signal);
        if (
          health.version !== assets.net.version ||
          health.mode !== assets.net.mode
        ) {
          const net = await api("network", null, c.signal);
          setAssets((old) => ({ ...old, net }));
          setRoute((old) => (net.routes[old] ? old : ""));
        }
      } catch {
        /* Continue with the loaded route network. */
      }
    }
    const first = setTimeout(refresh, 10000),
      interval = setInterval(refresh, 120000);
    return () => {
      c.abort();
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [assets, result, busy]);
  const clearPlan = () => {
    planController.current?.abort();
    setBusy(false);
    setResult(null);
    setIndex(0);
    setNotice("");
  };
  const mobileScroll = (where) => {
    if (window.matchMedia("(max-width: 760px)").matches)
      requestAnimationFrame(() =>
        document
          .querySelector(where)
          ?.scrollIntoView({ block: "start", behavior: "smooth" }),
      );
  };
  function nav(next) {
    clearPlan();
    setPage(next);
    setRoute("");
    setActive(null);
    setPicking(null);
    setAction({ type: "home" });
    if (next !== "explore") mobileScroll(".sidebar");
  }
  function choose(field, p) {
    if (field === "from") geoIntent.current = null;
    clearPlan();
    setPoints((old) => ({ ...old, [field]: p }));
    setActive(null);
    setPicking(null);
    setRoute("");
    setPage("explore");
    setAction({ type: "point", point: p });
    mobileScroll(".sidebar");
  }
  const onClear = (field) => {
    clearPlan();
    setPoints((p) => ({ ...p, [field]: null }));
  };
  function routeSelect(id) {
    clearPlan();
    setRoute(id);
    setPicking(null);
    setPage("routes");
    setActive(null);
    setAction({ type: "route", id });
    mobileScroll(".sidebar");
  }
  function savePlace(p) {
    setSavedPlaces((old) =>
      old.some((s) => placeKey(s) === placeKey(p))
        ? old.filter((s) => placeKey(s) !== placeKey(p))
        : [...old, p],
    );
  }
  function locationError(msg) {
    setGeoBusy(false);
    setNotice(msg);
    setActive(null);
  }
  function locate(asOrigin) {
    setActive(null);
    if (!navigator.geolocation)
      return locationError(
        "GPS is unavailable here. Choose a starting point or drop a pin.",
      );
    if (!window.isSecureContext)
      return locationError(
        "Location needs HTTPS or localhost. Choose a starting point or drop a pin.",
      );
    const apply = (p, asStart) => {
      if (asStart) choose("from", p);
      else setAction({ type: "point", point: p });
      if (!inRegion(p.pos))
        setNotice(
          "Your location is outside the Aggie Spirit service area. Choose a local starting point.",
        );
    };
    if (location && Date.now() - location.captured < 30000) {
      apply(location, asOrigin);
      return;
    }
    geoIntent.current = { asOrigin };
    setGeoBusy(true);
    setNotice("Finding your location…");
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = navigator.geolocation.watchPosition(
      (position) => {
        const p = {
          name: "Your location",
          type: "Current location",
          pos: [position.coords.latitude, position.coords.longitude],
          accuracy: position.coords.accuracy,
          captured: position.timestamp,
        };
        setLocation(p);
        setGeoBusy(false);
        if (geoIntent.current) {
          const intent = geoIntent.current;
          geoIntent.current = null;
          setNotice("");
          apply(p, intent.asOrigin);
        } else if (
          pointsRef.current.from?.type === "Current location" &&
          !planController.current &&
          !viewingResult.current
        )
          setPoints((old) => ({ ...old, from: p }));
      },
      (err) => {
        geoIntent.current = null;
        if (watch.current !== null)
          navigator.geolocation.clearWatch(watch.current);
        watch.current = null;
        locationError(
          err.code === 1
            ? "Location permission was declined. Search for your start or choose it on the map."
            : "Couldn’t get a GPS fix. Search for your start or choose it on the map.",
        );
      },
      { enableHighAccuracy: true, timeout: 14000, maximumAge: 15000 },
    );
  }
  async function plan() {
    setActive(null);
    if (!points.from || !points.to) {
      setActive(!points.from ? "from" : "to");
      return;
    }
    if (
      placeKey(points.from) === placeKey(points.to) ||
      Math.hypot(
        points.from.pos[0] - points.to.pos[0],
        points.from.pos[1] - points.to.pos[1],
      ) < 0.00004
    ) {
      setNotice(
        "You’re already at that destination. Choose a different endpoint.",
      );
      return;
    }
    clearPlan();
    setBusy(true);
    const controller = new AbortController();
    planController.current = controller;
    try {
      const response = await api(
        "plan",
        { from: points.from, to: points.to },
        controller.signal,
      );
      if (response.version !== assets.net.version) {
        const net = await api("network", null, controller.signal);
        setAssets((old) => ({ ...old, net }));
      }
      setResult(response);
      setIndex(0);
      if (response.options[0])
        setAction({ type: "trip", option: response.options[0] });
    } catch (e) {
      if (e.name !== "AbortError")
        setNotice("Directions are unavailable. Please try again.");
    } finally {
      if (planController.current === controller) {
        setBusy(false);
        planController.current = null;
      }
    }
  }
  const selectOption = (i) => {
    setIndex(i);
    setAction({ type: "trip", option: result.options[i] });
  };
  const startMapPick = (field) => {
    setActive(null);
    setPicking(field);
    setNotice("");
    mobileScroll(".map-region");
  };
  const activeTab =
    page === "explore"
      ? "Map explorer"
      : page === "routes"
        ? "Routes"
        : "Saved";
  const showExplore = page === "explore" && !result,
    net = assets?.net;
  return (
    <div className="shell">
      <header className="topbar">
        <button
          className="brand"
          aria-label="Aggie Atlas home"
          onClick={() => nav("explore")}
        >
          <Brand />
        </button>
        <nav aria-label="Main navigation">
          {[
            ["explore", "Map explorer", MapIcon],
            ["routes", "Routes", Route],
            ["saved", "Saved", Bookmark],
          ].map(([key, label, Icon]) => (
            <button
              key={key}
              aria-current={activeTab === label ? "page" : undefined}
              className={activeTab === label ? "active" : ""}
              onClick={() => nav(key)}
            >
              <Icon size={16} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="town">
          <MapPin size={15} />
          <span>College Station, TX</span>
        </div>
        <button
          className="help"
          onClick={() => setInfo(true)}
          title="Transit information"
          aria-label="Transit information"
        >
          <CircleHelp size={19} />
        </button>
      </header>
      {!assets ? (
        <main className="loading" role="status">
          <img src="/mark.svg" width="42" alt="" />
          <h1>
            {loadError ? "The atlas couldn’t load" : "Opening the atlas…"}
          </h1>
          {loadError && (
            <button
              className="primary"
              onClick={() => window.location.reload()}
            >
              Try again
            </button>
          )}
        </main>
      ) : (
        <main
          className={"workspace " + (showExplore ? "exploring" : "browsing")}
        >
          <aside
            className="sidebar"
            aria-label="Transit planner and route directory"
          >
            <div className="side-scroll" ref={side}>
              {showExplore && (
                <>
                  <PlannerForm
                    {...{
                      points,
                      places,
                      active,
                      setActive,
                      notice,
                      busy,
                      geoBusy,
                    }}
                    onClear={onClear}
                    onSelect={choose}
                    onLocation={locate}
                    onMap={startMapPick}
                    onPlan={plan}
                    onSwap={() => {
                      clearPlan();
                      setActive(null);
                      setPoints((p) => ({ from: p.to, to: p.from }));
                    }}
                  />
                  <section className="explore-section places-section">
                    <h2>Popular places</h2>
                    <div className="quick-places">
                      {places.popular.slice(0, 2).map((p) => (
                        <button key={p.name} onClick={() => choose("to", p)}>
                          <PlaceIcon place={p} size={15} />
                          {p.name}
                        </button>
                      ))}
                    </div>
                  </section>
                  <section className="explore-section routes-section">
                    <div className="section-heading">
                      <h2>Campus routes</h2>
                      <button
                        className="text-link"
                        onClick={() => nav("routes")}
                      >
                        View all <ArrowRight size={13} />
                      </button>
                    </div>
                    {["01", "03", "04", "05"]
                      .filter((id) => net.routes[id])
                      .map((id) => (
                        <RouteRow
                          key={id}
                          id={id}
                          net={net}
                          onClick={routeSelect}
                        />
                      ))}
                  </section>
                </>
              )}
              {page === "explore" && result && (
                <Results
                  {...{ result, index, points, net }}
                  onIndex={selectOption}
                  onShowMap={() => mobileScroll(".map-region")}
                  onBack={() => {
                    clearPlan();
                    setAction({ type: "home" });
                  }}
                />
              )}
              {page === "routes" &&
                (!route ? (
                  <RouteDirectory net={net} onRoute={routeSelect} />
                ) : (
                  <RouteDetail
                    key={route}
                    id={route}
                    {...{ net, feed }}
                    onShowMap={() => mobileScroll(".map-region")}
                    saved={savedRoutes.includes(route)}
                    onSave={(id) =>
                      setSavedRoutes((old) =>
                        old.includes(id)
                          ? old.filter((r) => r !== id)
                          : [...old, id],
                      )
                    }
                    onBack={() => nav("routes")}
                    onChoose={choose}
                    onFocus={(p) => setAction({ type: "point", point: p })}
                  />
                ))}
              {page === "saved" && (
                <Saved
                  routes={savedRoutes}
                  places={savedPlaces}
                  {...{ net }}
                  onRoute={routeSelect}
                  onChoose={choose}
                  onRemove={savePlace}
                />
              )}
            </div>
            <div className="side-footer">
              <a
                href="https://aggiespirit.ts.tamu.edu/RouteMap"
                target="_blank"
                rel="noreferrer"
              >
                <BusFront size={14} />
                Aggie Spirit Transit
                <ArrowUpRight size={13} />
              </a>
              <Clock />
            </div>
          </aside>
          <div className="map-column">
            <div className="map-heading">
              <div>
                <span className="system-mark" />
                <strong>System map</strong>
                <span className="map-subtitle">Texas A&M University</span>
              </div>
              <FeedStatus feed={feed} onClick={() => setInfo(true)} />
            </div>
            <TransitMap
              campus={assets.campus}
              {...{ places, net, feed, action, picking, location }}
              selectedRoute={route}
              itinerary={result?.options[index]}
              onChoose={choose}
              onPick={(p) => choose(picking, p)}
              onCancelPick={() => setPicking(null)}
              onSave={savePlace}
              isSaved={(p) =>
                savedPlaces.some((x) => placeKey(x) === placeKey(p))
              }
              onLocate={locate}
              onInfo={() => setInfo(true)}
              onRoute={routeSelect}
            />
          </div>
        </main>
      )}
      {!showExplore && notice && (
        <div className="app-toast" role="status">
          {notice}
          <button
            onClick={() => setNotice("")}
            aria-label="Dismiss location message"
          >
            <X size={15} />
          </button>
        </div>
      )}
      {info && assets && (
        <Sources {...{ net, feed }} onClose={() => setInfo(false)} />
      )}
    </div>
  );
}
