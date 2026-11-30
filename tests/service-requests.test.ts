import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LISTING_OFF, MAX_SHOPS_SHOWN, NO_CONTACT, consentWords, listingRow, matchCustomer, milesText, rankShops, readListing, readRequest, readShop, requestAlert, requestMachine, requestNote, requestNumber, requestProblem, requestRow, shopTitle, telHref, truckLine, truckReach, truckText, zipOf,
  type ShopOffer,
} from "../lib/service-requests.ts";

const SHOP = "11111111-1111-4111-8111-111111111111";
const shop = (over: Record<string, unknown> = {}): ShopOffer => readShop({ location_id: SHOP, dealer_name: "McCormick Diesel", shop_name: "Main shop", city: "Sullivan", state: "IL", phone: "", email: "", works_on: "", truck: false, truck_miles: null, miles: 14.2, ...over });
const good = { location_id: SHOP, name: " Ann  Farmer ", phone: "217-555-0100", email: "", zip: "62565", machine_make: "Case IH", machine_model: "7120", machine_year: "1989", machine_hours: "6,120", problem: "Hydraulics slow when warm", urgency: "down", can_move: false };

test("a ZIP code is five digits, with or without the extra four", () => {
  assert.equal(zipOf(" 62565 "), "62565");
  assert.equal(zipOf("62565-1234"), "62565");
  assert.equal(zipOf("6256"), "");
  assert.equal(zipOf("abcde"), "");
  assert.equal(zipOf(null), "");
});

test("a request is tidied and checked, with plain words for what is missing", () => {
  const ok = requestRow(good);
  assert.ok("row" in ok);
  assert.deepEqual(ok.row, { location_id: SHOP, name: "Ann Farmer", phone: "217-555-0100", email: "", zip: "62565", machine_make: "Case IH", machine_model: "7120", machine_year: 1989, machine_hours: 6120, problem: "Hydraulics slow when warm", urgency: "down", can_move: false });
  const problem = (over: Record<string, unknown>) => { const r = requestRow({ ...good, ...over }); return "problem" in r ? r.problem : ""; };
  assert.equal(problem({ location_id: "x" }), "Pick a shop.");
  assert.equal(problem({ zip: "625" }), "Type your 5-digit ZIP code.");
  assert.equal(problem({ problem: "   " }), "Tell the shop what is wrong, in your own words.");
  assert.equal(problem({ name: "" }), "Type your name, so the shop knows who to ask for.");
  assert.equal(problem({ phone: "", email: "" }), "Leave a phone number or an email, so the shop can answer you.");
  assert.equal(problem({ phone: "555" }), "That phone number looks too short. Check it.");
  assert.equal(problem({ email: "ann@" }), "That email doesn't look right. Check it.");
  assert.equal(problem({ machine_year: "89" }), "Type the machine's year as four numbers, like 1989, or leave it blank.");
  assert.equal(problem({ machine_hours: "lots" }), "Type the hours on the meter as a number, like 6120, or leave it blank.");
});

test("what is left blank stays blank, and an unknown urgency is not trusted", () => {
  const r = requestRow({ location_id: SHOP, name: "Bo", email: "bo@example.com", zip: "61951", problem: "Leaking", urgency: "yesterday" });
  assert.ok("row" in r);
  assert.equal(r.row.machine_year, null);
  assert.equal(r.row.machine_hours, null);
  assert.equal(r.row.urgency, "soon");
  assert.equal(r.row.can_move, true);
});

test("a service truck reaches, is too far, or is one to ask about", () => {
  assert.equal(truckReach({ truck: false, truck_miles: null, miles: 5 }), "none");
  assert.equal(truckReach({ truck: true, truck_miles: 40, miles: 14.2 }), "yes");
  assert.equal(truckReach({ truck: true, truck_miles: 10, miles: 14.2 }), "far");
  assert.equal(truckReach({ truck: true, truck_miles: null, miles: 14.2 }), "ask");
  assert.equal(truckReach({ truck: true, truck_miles: 40, miles: null }), "ask");
  assert.equal(truckText(shop()), "No service truck");
  assert.equal(truckText(shop({ truck: true, truck_miles: 40 })), "Their service truck comes out this far");
  assert.equal(truckText(shop({ truck: true, truck_miles: 10 })), "Their service truck goes up to 10 miles");
  assert.equal(truckText(shop({ truck: true })), "Has a service truck. Ask if it comes out to you");
});

test("the directory says what is known about a truck, and no more", () => {
  // No ZIP code typed yet: there is no distance to judge by.
  assert.equal(truckLine(shop({ miles: null }), true), "");
  assert.equal(truckLine(shop({ miles: null }), false), "No service truck");
  assert.equal(truckLine(shop({ miles: null, truck: true }), true), "Has a service truck");
  assert.equal(truckLine(shop({ miles: null, truck: true, truck_miles: 40 }), true), "Has a service truck that goes up to 40 miles");
  // With a ZIP code it is the same as anywhere else.
  assert.equal(truckLine(shop({ truck: true, truck_miles: 40 }), false), "Their service truck comes out this far");
  assert.equal(truckLine(shop({ truck: true, truck_miles: 10 }), false), "Their service truck goes up to 10 miles");
  assert.equal(truckLine(shop(), true), "");
});

test("a phone number becomes a link a phone can dial", () => {
  assert.equal(telHref("217-555-0142"), "tel:+12175550142");
  assert.equal(telHref("1 (217) 555-0142"), "tel:+12175550142");
  assert.equal(telHref("555-0142"), "tel:5550142");
  assert.equal(telHref("call us"), "");
  assert.equal(telHref(""), "");
});

test("shops stay closest first, and the nearest is marked", () => {
  const near = shop({ location_id: "a", miles: 14.2 }), far = shop({ location_id: "b", dealer_name: "South Shop", miles: 24.1 });
  const out = rankShops([near, far], true);
  assert.deepEqual(out.map((s) => [s.location_id, s.closest]), [["a", true], ["b", false]]);
  // One shop, or no distances: nothing is called closest.
  assert.equal(rankShops([near], true)[0].closest, false);
  assert.equal(rankShops([shop({ miles: null }), shop({ location_id: "b", miles: null })], true).some((s) => s.closest), false);
});

test("a machine that can't be moved puts shops whose truck comes out first", () => {
  const noTruck = shop({ location_id: "a", miles: 5 });
  const tooFar = shop({ location_id: "b", miles: 30, truck: true, truck_miles: 20 });
  const reaches = shop({ location_id: "c", miles: 35, truck: true, truck_miles: 40 });
  const ask = shop({ location_id: "d", miles: 12, truck: true });
  assert.deepEqual(rankShops([noTruck, ask, tooFar, reaches], false).map((s) => s.location_id), ["c", "d", "b", "a"]);
  assert.deepEqual(rankShops([noTruck, ask, tooFar, reaches], true).map((s) => s.location_id), ["a", "d", "b", "c"]);
  // The nearest is still the nearest, wherever it lands.
  assert.equal(rankShops([noTruck, ask, tooFar, reaches], false).find((s) => s.closest)?.location_id, "a");
});

test("only so many shops are shown", () => {
  const many = Array.from({ length: 9 }, (_, i) => shop({ location_id: String(i), miles: i + 1 }));
  assert.equal(rankShops(many, true).length, MAX_SHOPS_SHOWN);
});

test("distance is said plainly, and never made up", () => {
  assert.equal(milesText(null), "");
  assert.equal(milesText(0.4), "Less than a mile away");
  assert.equal(milesText(1.2), "About 1 mile away");
  assert.equal(milesText(14.2), "About 14 miles away");
});

test("a dealer with two shops on the list has each one named", () => {
  const a = shop({ shop_name: "North" }), b = shop({ location_id: "b", shop_name: "East" }), c = shop({ location_id: "c", dealer_name: "South Shop" });
  assert.equal(shopTitle(a, [a, b, c]), "McCormick Diesel (North)");
  assert.equal(shopTitle(c, [a, b, c]), "South Shop");
  assert.equal(shopTitle(a, [a, c]), "McCormick Diesel");
});

test("the person is told who gets their details", () => {
  const words = consentWords("McCormick Diesel", "Backroad Iron");
  assert.match(words, /go to McCormick Diesel, so they can answer you/);
  assert.match(words, /Backroad Iron, which runs this page, keeps a copy/);
  assert.match(words, /not sent to any other shop/);
});

const row = { id: 12, location_id: SHOP, via: "backroad", name: "Ann Farmer", phone: "217-555-0100", email: "ann@example.com", zip: "62565", machine_make: "Case IH", machine_model: "7120", machine_year: 1989, machine_hours: "6120.0", problem: "Hydraulics slow", urgency: "down", can_move: false, photos: ["service-requests/x/1.jpg", 7], miles: "14.2", status: "new", order_id: null, customer_id: null, pass_why: "", handled_by: "", handled_at: null, created_at: "2026-11-29T12:00:00Z" };

test("a request reads back with its number and machine", () => {
  const r = readRequest(row);
  assert.equal(requestNumber(r.id), "SR-00012");
  assert.equal(requestMachine(r), "1989 Case IH 7120");
  assert.equal(r.machine_hours, 6120);
  assert.equal(r.miles, 14.2);
  assert.deepEqual(r.photos, ["service-requests/x/1.jpg"]);
  assert.deepEqual(r.photo_urls, []);
  assert.equal(readRequest({ ...row, via: "other", status: "odd", urgency: "odd" }).via, "backroad");
  assert.equal(readRequest({ ...row, status: "odd" }).status, "new");
  assert.equal(requestMachine(readRequest({ ...row, machine_make: "", machine_model: "", machine_year: null })), "");
});

test("the estimate's shop note says where the request came from", () => {
  const note = requestNote(readRequest(row));
  assert.equal(note, "From service request SR-00012. Sent through Backroad Iron. Customer's ZIP code 62565, about 14 miles away. Machine is down. The machine can't be brought in: it needs someone to come out. 217-555-0100 · ann@example.com");
  assert.match(requestNote(readRequest({ ...row, via: "dealer", miles: null, can_move: true, urgency: "routine" })), /Sent from your own website\. Customer's ZIP code 62565\. No rush\./);
});

test("a customer already on the books is found by phone or email", () => {
  const books = [{ id: "c1", phone: "(217) 555-0100", email: "" }, { id: "c2", phone: "", email: "Bo@Example.com" }, { id: "c3", phone: "555", email: "" }];
  assert.equal(matchCustomer({ phone: "217-555-0100", email: "" }, books), "c1");
  assert.equal(matchCustomer({ phone: "1 217 555 0100", email: "" }, books), "c1");
  assert.equal(matchCustomer({ phone: "", email: "bo@example.com" }, books), "c2");
  assert.equal(matchCustomer({ phone: "217-555-0199", email: "nobody@example.com" }, books), null);
  // A blank or very short number matches nobody.
  assert.equal(matchCustomer({ phone: "", email: "" }, books), null);
  assert.equal(matchCustomer({ phone: "555", email: "" }, books), null);
});

test("the shop's alert names the job but not the person's phone or email", () => {
  const a = requestAlert(readRequest(row), "https://shop.example/dealer#service");
  assert.equal(a.subject, "New service request SR-00012: machine is down");
  assert.match(a.body, /Ann Farmer is asking for service on 1989 Case IH 7120\./);
  assert.match(a.body, /It can't be brought in\./);
  assert.match(a.body, /https:\/\/shop\.example\/dealer#service/);
  assert.ok(!a.body.includes("217") && !a.body.includes("ann@") && !a.sms.includes("217") && !a.sms.includes("ann@"));
  assert.equal(requestAlert(readRequest({ ...row, urgency: "soon", machine_make: "", machine_model: "", machine_year: null }), "x").subject, "New service request SR-00012");
});

test("a shop's switches are checked", () => {
  const ok = listingRow({ on_backroad: true, on_dealer_site: "yes", phone: " 217-555-0142 ", email: "service@shop.example", works_on: "  Tractors,   combines ", truck: true, truck_miles: "40" });
  assert.ok("row" in ok);
  assert.deepEqual(ok.row, { on_backroad: true, on_dealer_site: false, phone: "217-555-0142", email: "service@shop.example", works_on: "Tractors, combines", truck: true, truck_miles: 40 });
  const short = listingRow({ phone: "555" }), badMail = listingRow({ email: "service@" });
  assert.ok("problem" in short && short.problem === "That phone number looks too short. Check it.");
  assert.ok("problem" in badMail && badMail.problem === "That email doesn't look right. Check it.");
  // Miles mean nothing without a truck.
  const none = listingRow({ truck: false, truck_miles: "40" });
  assert.ok("row" in none && none.row.truck_miles === null);
  const blank = listingRow({ truck: true, truck_miles: "" });
  assert.ok("row" in blank && blank.row.truck_miles === null);
  for (const miles of ["far", "0", "501", "4.5"]) {
    const r = listingRow({ truck: true, truck_miles: miles });
    assert.ok("problem" in r && r.problem === "Type how many miles the truck will go, like 40, or leave it blank.", miles);
  }
  assert.deepEqual(readListing({ location_id: SHOP, on_backroad: true, truck: false, truck_miles: 40 }), { ...LISTING_OFF(SHOP), on_backroad: true });
});

test("the database's refusals are said in plain words", () => {
  assert.equal(requestProblem("too many requests"), "You've sent several requests today. Email us and we'll help you from there.");
  assert.equal(requestProblem("no way to reach the shop"), NO_CONTACT);
  assert.equal(NO_CONTACT, "Add a phone number or an email for the shop, so people can reach it.");
  assert.equal(requestProblem("shop has too many requests"), "That shop has a lot of requests right now. Pick another shop, or email us and we'll help.");
  assert.equal(requestProblem("shop not taking requests"), "That shop isn't taking requests right now. Pick another shop.");
  assert.equal(requestProblem("a test shop takes no real requests"), "That shop isn't taking requests right now. Pick another shop.");
  assert.equal(requestProblem("already answered"), "Someone already answered this request.");
  assert.equal(requestProblem("practice requests are for test shops"), "Practice requests are only for test shops.");
  assert.equal(requestProblem("something else"), "That didn't save. Try again.");
});
