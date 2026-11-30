import test from "node:test";
import assert from "node:assert/strict";
import {
  CALL_FOR_PRICE, equipmentProblem, eventLine, hoursText, parseHours, parsePrice, parseYear, priceText, readPublicUnit, readUnit, shownText, unitName, unitRow,
} from "../lib/equipment.ts";
import { isJpeg, stripJpegMeta } from "../lib/photo-clean.ts";

const good = { stock_number: " u-100 ", make: "Case  IH", model: " 7120 ", year: "1989", serial: "jja0012345", hours: "6,120.5", condition: "used", description: " Runs well. ", location_id: "", price: "42,500" };

test("a unit is named by year, make and model, with whatever is known", () => {
  assert.equal(unitName({ year: 1989, make: "Case IH", model: "7120" }), "1989 Case IH 7120");
  assert.equal(unitName({ year: null, make: "", model: "Bush hog" }), "Bush hog");
  assert.equal(unitName({ year: 2015, make: "", model: "Rotary cutter" }), "2015 Rotary cutter");
});

test("prices read as dollars, and no price is call for price", () => {
  assert.equal(priceText(4250000), "$42,500");
  assert.equal(priceText(125050), "$1,250.50");
  assert.equal(priceText(0), "$0");
  assert.equal(priceText(null), CALL_FOR_PRICE);
  assert.equal(priceText(undefined), CALL_FOR_PRICE);
});

test("hours read plainly", () => {
  assert.equal(hoursText(6120.5), "6,120.5 hours");
  assert.equal(hoursText(1), "1 hour");
  assert.equal(hoursText(0), "0 hours");
  assert.equal(hoursText(null), "");
});

test("typed hours, years and prices are checked", () => {
  assert.equal(parseHours("6,120"), 6120);
  assert.equal(parseHours("6120.5"), 6120.5);
  assert.equal(parseHours(""), null);
  assert.ok(Number.isNaN(parseHours("about 6000")));
  assert.ok(Number.isNaN(parseHours("-5")));
  assert.equal(parseYear("1989"), 1989);
  assert.equal(parseYear(" "), null);
  assert.ok(Number.isNaN(parseYear("89")));
  assert.ok(Number.isNaN(parseYear("1850")));
  assert.equal(parsePrice("$42,500"), 4250000);
  assert.equal(parsePrice("1250.5"), 125050);
  assert.equal(parsePrice(""), null);
  assert.ok(Number.isNaN(parsePrice("call")));
  assert.ok(Number.isNaN(parsePrice("12.345")));
});

test("where a unit shows is said in plain words", () => {
  const u = { status: "in_stock" as const, show_dealer_site: false, show_backroad: false };
  assert.equal(shownText(u), "Not shown to the public");
  assert.equal(shownText({ ...u, show_dealer_site: true }), "Showing on your site");
  assert.equal(shownText({ ...u, show_backroad: true }), "Showing on Backroad Iron");
  assert.equal(shownText({ ...u, show_dealer_site: true, show_backroad: true }), "Showing on your site and on Backroad Iron");
  // A test shop's units are never public, and the card says so instead of "Showing".
  assert.equal(shownText({ ...u, show_dealer_site: true, show_backroad: true }, true), "Not shown: this is a test shop. A real shop's unit would show on your site and on Backroad Iron");
  assert.equal(shownText(u, true), "Not shown to the public");
  // On hold still shows; sold and removed never do, whatever the switches say.
  assert.equal(shownText({ status: "on_hold", show_dealer_site: true, show_backroad: false }), "Showing on your site");
  assert.equal(shownText({ status: "sold", show_dealer_site: true, show_backroad: true }), "Not shown: it is sold");
  assert.equal(shownText({ status: "removed", show_dealer_site: true, show_backroad: true }), "Not shown: it was removed");
});

test("a manager's save carries the price and the switches", () => {
  const r = unitRow({ ...good, show_dealer_site: true, show_backroad: false }, true);
  assert.ok("row" in r);
  assert.deepEqual(r.row, {
    stock_number: "u-100", make: "Case IH", model: "7120", year: 1989, serial: "JJA0012345", hours: 6120.5, condition: "used",
    description: "Runs well.", location_id: null, price_cents: 4250000, show_dealer_site: true, show_backroad: false,
  });
  const blank = unitRow({ ...good, price: "" }, true);
  assert.ok("row" in blank && blank.row.price_cents === null);
});

test("a worker's save leaves the price and the switches alone", () => {
  const r = unitRow({ ...good, price: "1", show_dealer_site: true, show_backroad: true }, false);
  assert.ok("row" in r);
  assert.ok(!("price_cents" in r.row) && !("show_dealer_site" in r.row) && !("show_backroad" in r.row));
  assert.equal(r.row.model, "7120");
});

test("what is wrong with a unit is said plainly", () => {
  const problem = (over: Record<string, unknown>, manager = true) => {
    const r = unitRow({ ...good, ...over }, manager);
    return "problem" in r ? r.problem : "";
  };
  assert.match(problem({ model: "  " }), /Type the model/);
  assert.match(problem({ year: "89" }), /four numbers/);
  assert.match(problem({ hours: "lots" }), /hours as a number/);
  assert.match(problem({ condition: "ok" }), /Pick the condition/);
  assert.match(problem({ price: "forty" }), /asking price in dollars/);
  // A worker's bad price is ignored, not refused: it isn't theirs to set.
  assert.equal(problem({ price: "forty" }, false), "");
});

test("rows from the database are read safely", () => {
  const u = readUnit({ id: "u1", model: "7120", year: "1989", hours: "6120.5", price_cents: null, photos: ["a.jpg", "", 5], status: "weird", condition: "odd", show_backroad: "true", sold_to: null });
  assert.equal(u.year, 1989);
  assert.equal(u.hours, 6120.5);
  assert.equal(u.price_cents, null);
  assert.deepEqual(u.photos, ["a.jpg"]);
  assert.equal(u.status, "in_stock");
  assert.equal(u.condition, "used");
  assert.equal(u.show_backroad, false);
  assert.equal(u.sold_to, null);
});

test("the public reading of a unit has no private fields", () => {
  const p = readPublicUnit({ id: "u1", dealer_id: "d", dealer_name: "North Shop", city: "Sullivan", state: "IL", model: "7120", status: "on_hold", serial: "JJA0012345", held_for: "Dale", sold_to: "c", changed_by: "Doc" });
  assert.equal(p.status, "on_hold");
  for (const k of ["serial", "held_for", "sold_to", "sold_on", "sold_price_cents", "changed_by", "removed_why", "location_id"]) assert.ok(!(k in p), k);
});

test("the database's refusals come back in plain words", () => {
  assert.match(equipmentProblem("duplicate key value violates unique constraint \"fittings_equipment_serial\"", "23505") ?? "", /already has that serial number/);
  assert.match(equipmentProblem("a sold unit is kept as it was sold") ?? "", /put it back in stock first/);
  assert.match(equipmentProblem("not your customer") ?? "", /Pick one from the list/);
  assert.match(equipmentProblem("this unit is not for sale") ?? "", /already sold or removed/);
  assert.equal(equipmentProblem("connection reset"), null);
});

test("a unit's history reads in plain words", () => {
  const e = (kind: string, detail: Record<string, unknown>, by_name = "Doc") => eventLine({ id: 1, kind, detail, by_name, created_at: "" });
  assert.equal(e("added", {}), "Doc added it");
  assert.equal(e("price", { was: 4250000, now: 3990000 }), "Doc changed the asking price from $42,500 to $39,900");
  assert.equal(e("price", { was: 3990000, now: null }), "Doc changed the asking price from $39,900 to call for price");
  assert.equal(e("status", { was: "in_stock", now: "on_hold", held_for: "Dale, until Friday" }, "Kim"), "Kim put it on hold for Dale, until Friday");
  assert.equal(e("status", { was: "on_hold", now: "in_stock" }, "Kim"), "Kim took it off hold");
  assert.equal(e("status", { was: "in_stock", now: "sold", sold_price_cents: 3900000 }), "Doc marked it sold for $39,000");
  assert.equal(e("status", { was: "sold", now: "in_stock" }), "Doc put it back in stock: the sale did not go through");
  assert.equal(e("status", { was: "in_stock", now: "removed", removed_why: "Entered twice" }), "Doc removed it: Entered twice");
  assert.equal(e("shown", { dealer_site: true, backroad: true }), "Doc changed where it shows. Showing on your site and on Backroad Iron");
  assert.equal(e("shown", { dealer_site: false, backroad: false }), "Doc changed where it shows. Not shown to the public");
  assert.equal(e("serial", { was: "A1", now: "A2" }), "Doc changed the serial number from A1 to A2");
  assert.equal(e("changed", { fields: ["hours", "description", "photos"] }, ""), "Someone changed the hours, description and photos");
  assert.equal(e("changed", { fields: ["location"] }), "Doc changed the lot");
});

// A tiny JPEG: start, a JFIF header, an EXIF block holding a GPS marker, a comment, a quantization table, then the scan.
const seg = (marker: number, body: number[]) => [0xff, marker, ((body.length + 2) >> 8) & 0xff, (body.length + 2) & 0xff, ...body];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const jfif = seg(0xe0, ascii("JFIF\0"));
const exif = seg(0xe1, ascii("Exif\0\0GPSLatitude 39.59 N"));
const comment = seg(0xfe, ascii("taken at the home place"));
const table = seg(0xdb, [0, 1, 2, 3]);
const scan = [0xff, 0xda, 0x00, 0x02, 9, 8, 7, 0xff, 0xd9];
const photo = Uint8Array.from([0xff, 0xd8, ...jfif, ...exif, ...comment, ...table, ...scan]);

test("a photo's hidden details are taken out and the picture is kept", () => {
  assert.ok(isJpeg(photo));
  const clean = stripJpegMeta(photo);
  assert.ok(clean);
  const asText = Buffer.from(clean).toString("latin1");
  assert.ok(!asText.includes("GPS") && !asText.includes("Exif") && !asText.includes("home place"));
  assert.ok(asText.includes("JFIF"));
  assert.deepEqual([...clean], [0xff, 0xd8, ...jfif, ...table, ...scan]);
  // Cleaning a clean photo changes nothing.
  assert.deepEqual([...(stripJpegMeta(clean) ?? [])], [...clean]);
});

test("what isn't a readable JPEG is refused, not stored as it came", () => {
  assert.equal(stripJpegMeta(Uint8Array.from(ascii("\x89PNG\r\n"))), null);
  assert.equal(stripJpegMeta(Uint8Array.from([0xff, 0xd8, 0xff])), null);
  // A segment that claims to be longer than the file.
  assert.equal(stripJpegMeta(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2])), null);
  // No picture data at all.
  assert.equal(stripJpegMeta(Uint8Array.from([0xff, 0xd8, ...jfif])), null);
});
