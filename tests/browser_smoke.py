"""Optional Chromium smoke test against a locally running build with --offline."""

import argparse
import shutil
import time
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright


def run(url):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=shutil.which("chromium"), headless=True
        )
        context = browser.new_context(
            viewport={"width": 1280, "height": 820},
            permissions=["geolocation"],
            geolocation={"latitude": 30.613, "longitude": -96.341, "accuracy": 15},
        )
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        expect(page.get_by_role("heading", name="Where to, Aggie?")).to_be_visible()
        expect(page.locator("canvas.leaflet-tile").first).to_be_visible()
        expect(page.get_by_role("button", name="Live feed unavailable")).to_be_visible()
        page.get_by_role("button", name="Live feed unavailable").click()
        expect(page.get_by_role("dialog")).to_contain_text(
            "university rider feed is currently unavailable"
        )
        page.get_by_role("button", name="Close information").click()

        def choose(label, query, match):
            field = page.get_by_role("combobox", name=label)
            field.click()
            field.fill(query)
            page.get_by_role("option", name=match).first.click()

        choose("Starting point", "1216", "Blinn - Bryan")
        choose("Destination", "3514", "Luther @ Harvey Mitchell")
        page.get_by_role("button", name="Find a route").click()
        expect(page.get_by_role("heading", name="Your directions")).to_be_visible()
        expect(page.locator(".leg-list")).to_contain_text("Route 12")
        expect(page.locator(".leg-list")).to_contain_text("Route 35")
        expect(page.locator(".timing-notice")).to_contain_text(
            "waits and current service are unconfirmed"
        )
        params = parse_qs(
            urlsplit(
                page.get_by_role("link", name="Open in Google Maps").get_attribute(
                    "href"
                )
            ).query
        )
        assert (
            params["travelmode"] == ["transit"]
            and params["origin"] != params["destination"]
        )
        expect(
            page.get_by_role("link", name="Walking directions").first
        ).to_have_attribute("target", "_blank")
        print(
            "PASS two-bus trip, walking transfer, estimate labels, Google Maps handoff"
        )

        page.get_by_role("button", name="Edit trip").click()
        page.get_by_role("button", name="Swap starting point and destination").click()
        expect(page.get_by_role("combobox", name="Starting point")).to_have_value(
            "Luther @ Harvey Mitchell"
        )
        page.get_by_role("button", name="Clear starting point").click()
        page.get_by_role("option", name="Use my location").click()
        expect(page.get_by_role("combobox", name="Starting point")).to_have_value(
            "Your location"
        )
        expect(page.locator(".gps-dot")).to_be_visible()
        page.locator(".quick-places").get_by_role(
            "button", name="Kyle Field", exact=True
        ).click()
        expect(page.get_by_role("combobox", name="Destination")).to_have_value(
            "Kyle Field"
        )
        page.get_by_role("button", name="Find a route").click()
        expect(
            page.get_by_role("button", name="Walk", exact=False).first
        ).to_be_visible()
        page.get_by_role("button", name="Walk", exact=False).first.click()
        params = parse_qs(
            urlsplit(
                page.get_by_role("link", name="Open in Google Maps").get_attribute(
                    "href"
                )
            ).query
        )
        assert params["travelmode"] == ["walking"] and params["origin"] == [
            "30.613,-96.341"
        ]
        print("PASS GPS marker, origin swap, campus walking directions")

        page.get_by_role("navigation").get_by_role("button", name="Routes").click()
        page.get_by_role("textbox", name="Search bus routes").fill("Bonfire")
        page.locator(".route-row").first.click()
        page.get_by_role("button", name="Save route", exact=True).click()
        page.locator(".stop-list li>button").first.click()
        expect(page.locator(".departures")).to_contain_text(
            "Departure times unavailable"
        )
        page.get_by_role("navigation").get_by_role("button", name="Saved").click()
        expect(page.locator(".route-row")).to_contain_text("Bonfire")
        page.reload()
        page.get_by_role("navigation").get_by_role("button", name="Saved").click()
        expect(page.locator(".route-row")).to_contain_text("Bonfire")
        print("PASS stop details, unavailable departures, persistent bookmarks")

        page.get_by_role("button", name="Aggie Atlas home").click()
        page.get_by_role("combobox", name="Destination").click()
        page.get_by_role("option", name="Choose on map").click()
        expect(page.locator(".pick-banner")).to_be_visible()
        page.locator(".map-canvas").click(position={"x": 85, "y": 90})
        expect(page.get_by_role("combobox", name="Destination")).to_have_value(
            "Dropped pin"
        )
        page.get_by_role("button", name="Map layers").click()
        page.get_by_label("Route lines").uncheck()
        expect(page.locator(".route-shield")).to_have_count(0)
        page.keyboard.press("Escape")
        print("PASS map endpoint selection and layer toggles")

        mobile = browser.new_context(
            viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True
        )
        phone = mobile.new_page()
        phone.on("pageerror", lambda error: errors.append(str(error)))
        phone.goto(url)
        expect(phone.locator(".map-view")).to_be_visible()
        assert phone.evaluate("document.documentElement.scrollWidth===innerWidth")
        # Simulate the browser's declined permission callback; only the test page is affected.
        phone.evaluate("""() => { navigator.geolocation.watchPosition = (ok, fail) => {
          setTimeout(() => fail({code:1}), 0); return 1;
        }; }""")
        phone.get_by_role("button", name="Use my location", exact=True).click()
        expect(phone.get_by_role("status")).to_contain_text("permission was declined")
        phone.locator(".quick-places").get_by_role(
            "button", name="Kyle Field", exact=True
        ).click()
        expect(phone.get_by_role("combobox", name="Destination")).to_have_value(
            "Kyle Field"
        )
        print("PASS mobile layout and GPS denial recovery")
        live = context.new_page()
        live.on("pageerror", lambda error: errors.append(str(error)))
        now = int(time.time())
        live.route(
            "**/api/live",
            lambda r: r.fulfill(
                json={
                    "status": "live",
                    "checked": now,
                    "vehicles": [
                        {
                            "id": "fixture",
                            "name": "Test bus",
                            "route": "01",
                            "direction": "Campus",
                            "seen": now,
                            "pos": [30.6145, -96.344],
                        }
                    ],
                }
            ),
        )
        live.goto(url)
        expect(live.get_by_role("button", name="Live tracking")).to_be_visible()
        live.locator(".bus-marker").click()
        expect(live.locator(".leaflet-popup")).to_contain_text("Test bus · Route 01")
        assert not errors, errors
        print("PASS live bus marker and GPS details with a controlled feed")
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("url", default="http://127.0.0.1:3080", nargs="?")
    run(parser.parse_args().url)
