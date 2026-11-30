import React, { useEffect, useId, useRef, useState } from "react";
import {
  ArrowDownUp,
  ArrowRight,
  BookOpen,
  Building2,
  BusFront,
  Circle,
  LocateFixed,
  MapPin,
  MapPinned,
  Navigation,
  Search,
  Ticket,
  X,
} from "lucide-react";
import { api, searchPlaces } from "./data.js";

export function HeaderArt() {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas.getContext("2d"),
      dpr = 2;
    canvas.width = 230 * dpr;
    canvas.height = 130 * dpr;
    ctx.scale(dpr, dpr);
    const lines = [
      {
        color: "rgba(247,200,190,.24)",
        line: [
          [-5, 104],
          [34, 104],
          [89, 49],
          [121, 49],
          [182, -12],
        ],
      },
      {
        color: "rgba(247,200,190,.36)",
        line: [
          [32, 150],
          [70, 112],
          [129, 112],
          [159, 82],
          [159, 52],
          [227, -16],
        ],
      },
      {
        color: "rgba(247,200,190,.20)",
        line: [
          [80, 149],
          [110, 119],
          [154, 119],
          [210, 63],
          [243, 63],
        ],
      },
      {
        color: "rgba(247,200,190,.29)",
        line: [
          [52, -9],
          [83, 22],
          [121, 22],
          [159, 60],
          [201, 60],
          [239, 22],
        ],
      },
      {
        color: "rgba(247,200,190,.12)",
        line: [
          [65, -16],
          [91, 10],
          [163, 10],
          [196, 43],
          [242, 43],
        ],
      },
    ];
    for (const { color, line } of lines) {
      ctx.beginPath();
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.lineJoin = "round";
      line.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      for (const [x, y] of line.slice(1, -1).filter((_, i) => i % 2 === 0)) {
        ctx.beginPath();
        ctx.arc(x, y, 3.6, 0, 2 * Math.PI);
        ctx.fillStyle = "#772a3c";
        ctx.fill();
        ctx.stroke();
      }
    }
  }, []);
  return <canvas ref={ref} className="header-art" aria-hidden="true" />;
}

export function PlaceIcon({ place, size = 16 }) {
  if (place?.type === "Bus stop") return <BusFront size={size} />;
  if (place?.icon === "library") return <BookOpen size={size} />;
  if (place?.icon === "stadium") return <Ticket size={size} />;
  if (place?.type === "Campus landmark") return <Building2 size={size} />;
  return <MapPin size={size} />;
}

export function PlaceField({
  field,
  value,
  active,
  setActive,
  onSelect,
  onClear,
  places,
  onLocation,
  onMap,
  busy,
}) {
  const [term, setTerm] = useState(""),
    [remote, setRemote] = useState([]),
    [status, setStatus] = useState(""),
    [idx, setIdx] = useState(-1);
  const input = useRef(null),
    box = useRef(null),
    request = useRef(0);
  const id = useId(),
    open = active === field,
    from = field === "from";
  const origin = from ? "Starting point" : "Destination";
  useEffect(() => {
    if (open) {
      input.current.focus();
      setTerm("");
      setIdx(-1);
      setStatus("");
      setRemote([]);
    } else {
      request.current++;
      setTerm("");
    }
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e) => {
      if (!box.current?.contains(e.target))
        setActive((v) => (v === field ? null : v));
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, field, setActive]);
  const results = term.trim()
    ? searchPlaces(places.all, term)
    : places.popular.slice(0, 4);
  const choose = (p) => {
    onSelect(field, p);
    setActive(null);
  };
  const items = [
    ...(from && !term
      ? [
          {
            label: "Use my location",
            icon: <LocateFixed size={16} />,
            action: () => {
              setActive(null);
              onLocation(true);
            },
          },
        ]
      : []),
    ...[...results, ...remote].map((p) => ({
      label: p.name,
      hint:
        p.type === "Bus stop"
          ? "Stop " + p.code
          : p.address || p.type || "Street address",
      icon: <PlaceIcon place={p} />,
      action: () => choose(p),
    })),
    ...(!term
      ? [
          {
            label: "Choose on map",
            icon: <MapPinned size={16} />,
            action: () => {
              setActive(null);
              onMap(field);
            },
          },
        ]
      : []),
  ];
  async function lookup() {
    const n = ++request.current;
    setStatus("Looking up address…");
    try {
      const { places: res } = await api("address", { query: term });
      if (n !== request.current) return;
      setRemote(res);
      setStatus(
        res.length ? "" : "No address found in College Station or Bryan.",
      );
    } catch (err) {
      if (n === request.current) setStatus(err.message);
    }
  }
  function handleKeys(e) {
    if (e.key === "Escape") {
      setActive(null);
      input.current.blur();
      return;
    }
    if (!open) {
      if (["ArrowDown", "Enter"].includes(e.key)) {
        e.preventDefault();
        setActive(field);
      }
      return;
    }
    if (e.key === "ArrowDown" && items.length) {
      e.preventDefault();
      setIdx((i) => (i + 1) % items.length);
    }
    if (e.key === "ArrowUp" && items.length) {
      e.preventDefault();
      setIdx((i) => (i <= 0 ? items.length : i) - 1);
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (items[idx] || items[0]) (items[idx] || items[0]).action();
      else if (term.trim()) lookup();
    }
  }
  return (
    <div
      className={"field-wrap " + (open ? "open" : "")}
      ref={box}
      onBlur={(e) => {
        if (e.relatedTarget && !box.current.contains(e.relatedTarget))
          setActive((v) => (v === field ? null : v));
      }}
    >
      <div className="location-field" onClick={() => setActive(field)}>
        <span className={"field-icon " + (from ? "origin" : "destination")}>
          {from ? (
            <Circle size={16} strokeWidth={2.7} />
          ) : (
            <MapPin size={19} strokeWidth={2.4} />
          )}
        </span>
        <label>
          <span>{from ? "From" : "To"}</span>
          <input
            ref={input}
            role="combobox"
            aria-label={origin}
            aria-expanded={open}
            aria-controls={id}
            aria-autocomplete="list"
            aria-activedescendant={
              open && idx >= 0 ? id + "-" + idx : undefined
            }
            placeholder={
              open
                ? "Search places or stops"
                : from
                  ? "Choose starting point"
                  : "Where are you headed?"
            }
            value={open ? term : value?.name || ""}
            onFocus={() => setActive(field)}
            onChange={(e) => {
              request.current++;
              setTerm(e.target.value);
              setIdx(-1);
              setRemote([]);
              setStatus("");
            }}
            onKeyDown={handleKeys}
          />
        </label>
        {from && !value && (
          <button
            className="field-action"
            type="button"
            title="Use my location"
            aria-label="Use my location"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              setActive(null);
              onLocation(true);
            }}
          >
            <LocateFixed size={17} />
          </button>
        )}
        {value && (
          <button
            className="field-action"
            type="button"
            aria-label={"Clear " + origin.toLowerCase()}
            onClick={(e) => {
              e.stopPropagation();
              onClear(field);
              setActive(field);
              input.current.focus();
            }}
          >
            <X size={14} />
          </button>
        )}
      </div>
      {open && (
        <div className="search-menu">
          <div className="menu-label">
            {term ? "Search results" : "Choose a place"}
          </div>
          <div role="listbox" id={id} aria-label={origin + " suggestions"}>
            {items.map((item, i) => (
              <button
                role="option"
                aria-selected={idx === i}
                id={id + "-" + i}
                key={item.label + i}
                type="button"
                className={idx === i ? "highlight" : ""}
                onMouseDown={(e) => e.preventDefault()}
                onClick={item.action}
              >
                {item.icon}
                <span>
                  {item.label}
                  {item.hint && <small>{item.hint}</small>}
                </span>
              </button>
            ))}
          </div>
          {term && (
            <>
              <button type="button" className="lookup" onClick={lookup}>
                <Search size={15} />
                Look up a street address
              </button>
              <button
                type="button"
                className="lookup"
                onClick={() => {
                  setActive(null);
                  onMap(field);
                }}
              >
                <MapPinned size={15} />
                Choose on map
              </button>
            </>
          )}
          {status && <p role="status">{status}</p>}
        </div>
      )}
    </div>
  );
}

export default function PlannerForm({
  points,
  places,
  active,
  setActive,
  onSelect,
  onClear,
  onLocation,
  onMap,
  onSwap,
  onPlan,
  busy,
  geoBusy,
  notice,
}) {
  return (
    <>
      <div className="planner-hero">
        <HeaderArt />
        <div className="eyebrow">
          <span className="hero-rule" />
          Trip planner
        </div>
        <h1>Where to, Aggie?</h1>
      </div>
      <div className="planner-body">
        <div className="inputs-block">
          <PlaceField
            field="from"
            value={points.from}
            {...{
              places,
              active,
              setActive,
              onSelect,
              onClear,
              onLocation,
              onMap,
            }}
            busy={geoBusy}
          />
          <div className="switch-row">
            <span />
            <button
              className="swap"
              type="button"
              title="Swap starting point and destination"
              aria-label="Swap starting point and destination"
              onClick={onSwap}
            >
              <ArrowDownUp size={14} />
            </button>
          </div>
          <PlaceField
            field="to"
            value={points.to}
            {...{
              places,
              active,
              setActive,
              onSelect,
              onClear,
              onLocation,
              onMap,
            }}
          />
        </div>
        <button className="primary find-route" onClick={onPlan} disabled={busy}>
          <Navigation size={16} fill="currentColor" />
          {busy ? "Finding your route…" : "Find a route"}
          <ArrowRight size={18} />
        </button>
        {notice && (
          <p role="status" className="form-notice">
            {notice}
          </p>
        )}
      </div>
    </>
  );
}
