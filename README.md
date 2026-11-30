# Fittings store

Standalone store for hydraulic caps, plugs and adapters: a public shop, a
password-protected back office, Stripe Checkout for payment and Shippo for
shipping labels. Built on Next.js and Supabase so it can fold into Backroad Iron
later.

## How it fits together

- **Shop (`/`)** reads the catalog fresh on every visit. An item with zero
  quantity or no price is shown as temporarily out of stock and cannot be added
  to a cart. The same rule is enforced again on the server at checkout.
- **Checkout** (`/api/checkout`) re-prices the cart from the database, checks
  stock and the order minimum, adds the flat shipping fee, and sends the shopper
  to Stripe's hosted payment page. The customer types their address once, there.
- **Paid orders** arrive two ways, both safe to repeat: Stripe's webhook
  (`/api/stripe/webhook`) and the thank-you page. Either one marks the order paid
  and takes the items out of stock in a single database function.
- **Back office (`/admin`)** has three tabs:
  - *Inventory*: quantity, cost, margin, sell price, photos, add and delete items.
  - *Orders*: paid orders with the customer's address. "Get rates" sends that
    address to Shippo; "Buy label" saves the label and tracking number on the order.
  - *Settings*: store details, shipping fee, order minimum, ship-from address,
    package sizes, and the Stripe and Shippo connection status.

Products are entered once, in Inventory. Nothing is maintained inside Stripe or
Shippo.

## Back office layout (`/admin`)

The back office opens on **Home**: a quick look at what needs doing, and the shortcuts each person picked.

- **Needs you now.** Orders to pull (paid, parts still on the shelf), orders to ship (every part checked off on the pick ticket), ready for pickup, orders that came up short, running low, out of stock, quotes to answer, new hose requests, dealer alerts that haven't gone out (red when one failed) and parts with no price. Each tile opens its page.
- **Sales.** Today, the last 7 days and the last 30: web orders by parts value before shipping and tax, and counter sales as rung up.
- **Orders shared with dealers.** Open Backroad Iron orders with parts on a dealer's shelf (going out), and open dealer store orders with parts on Backroad Iron's shelf (coming in), by dealer.
- **My shortcuts.** Up to eight pages, picked with Change shortcuts. They are kept in the browser, so each device has its own until the back office has named logins.

Home updates when it is opened, reloaded, or Refresh is pressed; it does not refresh on a timer. The dealer page reloads its orders on its own every 15 minutes while it is on screen, and right away when Check for new orders is pressed. To change the 15 minutes, set the private config row `dealer_refresh` to `{"minutes": N}` (0 turns it off, 240 is the most). The dealer page (`/dealer`) opens on its own Home: that dealer's orders to pull and ship, what it shipped in the last 7 days, and what is running low or out on its own shelves. The dealer's view is kept in the address (`/dealer#open`), so a reload stays put.

The rules are in `lib/home.ts`; the extra numbers come from the `home.load` action (back office) and the `home` action (dealer page). The header has Home and five groups, and the row under it shows the pages of the group that is open:

- **Sell**: Orders, Counter sale, Quotes, Hoses. A number on Sell is how many paid orders are waiting to ship.
- **Stock**: Inventory, Running low, Shelf map, Space mapper, Survey.
- **Catalog**: Machines, Supplier photos.
- **Dealers**: Dealers and locations (dealers, locations, logins, order routing, real mileage, dealer shipping labels), Dealer pay.
- **Settings**: payments, store details, shipping and tax, ship-from address, packages.

Pressing a group goes back to the page last open in it. The address carries the page (`/admin#orders`), so a page can be bookmarked, a reload stays put, and the browser's Back button works. The groups are listed in `lib/admin-nav.ts`.

## Inventory survey (`/capture` and the Survey tab)

For walking a parts room with a phone: photograph inventory cards and parts bins,
scan codes, or type entries in, in any order, over any number of days.

- **`/capture`** is the phone page. Every capture is saved on the phone first and
  uploaded when there is signal, so it works with none. Open it once with signal
  and wait for "Ready for offline use"; after that the page itself opens offline
  too. Barcodes and QR codes are read on the phone. Sign-in is the back-office
  password.
- **Reading.** Each uploaded photo is read by Claude's vision API: part number,
  description, aisle and bin, the on-hand quantity from a card, or a count of the
  parts in a bin with a stated confidence. A deep pile cannot be counted from a
  photo, and the reading says so instead of guessing. Needs `ANTHROPIC_API_KEY`.
- **Matching.** Captures are the only facts stored. Parts are worked out fresh
  from the whole pile every time (`lib/match.ts`): captures that share a part
  number or a scanned code are one part; captures that share only an aisle and
  bin are joined but flagged for a one-tap confirmation. Because nothing is
  matched at capture time, the order photos arrive in cannot change the result.
- **Survey tab** in the back office shows the parts, card-versus-bin mismatches,
  look-alike part numbers (0/O, 1/I), and captures still waiting for a match.
  From there a part can be added to the shop catalog, a count can be applied to
  an existing item, and a capture photo can be used as a shop photo.

Survey photos live in a private storage bucket and are only ever shown to the
signed-in owner.

## Supplier photos tab

Finds the distributor's own product photo for each stocked part, by part number.

- It reads the supplier's category listing pages and product pages only. It obeys
  the site's `robots.txt`, including the crawl delay, and never uses site search.
  One request is made at a time; the tab shows the wait.
- An item the listings do not cover can be pointed at its product page by hand.
- **Imported photos are held, out of the shop, until permission is recorded** on
  that tab. Recording it publishes them; withdrawing it takes them back out.
  Product photos belong to whoever took them, so get the supplier's answer in
  writing first.

Sources are defined in `lib/supplier.ts`.

## Catalog details (the foundation)

Every item can carry the ten shared structures from the category plan: its
place on the category tree, specs from that category's template, sizes sold as
one family, every number it goes by (OEM, aftermarket, supplier, superseded,
UPC), machine fitment, kit parts, stock at other places, its shipping profile,
extra charges such as a core charge, and documents. Open an item in Inventory
and press **Catalog details**.

- Nothing here changes the shop on its own. The storefront starts reading it
  category by category. Only the hydraulic fittings' categories are switched on.
- The rules (kit stock, delivery promise, how a cart ships, surcharge lines,
  part-number search) live in `lib/foundation.ts` and are tested in
  `tests/foundation.test.ts`.
- Survey cards now match an item through any of its cross-reference numbers, not
  only its listed part number.
- If the details screen says a setup step is needed, run the "Catalog
  foundation" section of `supabase/schema.sql` in the Supabase SQL editor.

## Hose builder (`/hose` and the Hoses tab)

Replacing a hydraulic hose assembly, three ways in and one build sheet out:

- **Snap the old hose.** Photos of the printing along the hose and of each end
  are read (needs `ANTHROPIC_API_KEY`); the printed layline text is also parsed
  directly, and where it says something plainly it wins. The customer checks
  every field before ordering. Reads are limited per visitor per hour.
- **Tag or part number.** Every request gets our own tag (`BH-XXXX-XXXX`). The
  tag brings the build back for an identical replacement. Builds can also be
  stored against OEM part numbers.
- **By hand.** Hose size, type and printed working pressure, both ends
  (connection, gender, shape, thread size), length and the angle between
  elbows. A caliper measurement identifies the thread.

The engine is `lib/hose.ts` (tested in `tests/hose.test.ts`). A build sheet is
refused until the hose's rated pressure is given and covers the system pressure;
pressures are never invented. The sheet states where length is measured, the
length and angle tolerances, and the rule that hose and fittings come from one
maker's system crimped to that maker's spec.

**Measuring guide.** Under length and angle, a step-by-step walkthrough for
each way a customer measures: the hose off the machine (lay it straight; the
last step reads two photos of the tape, one at each end), the hose still on the
machine (safety first, then a string along the route), and the angle between
two elbows (tap a clock position). Steps are written from the ends picked
(`lib/measure.ts`). "I build hoses: skip the guides" hides all of it and is
remembered on that device.

Machine-down requests are shown the places marked in the Hoses tab as
promising a one-hour build; with none, the customer is told to call the store.
Shop requests are confirmed and priced by hand for now.

## Space mapper (the Space mapper tab)

Maps a shop's physical layout from photos, so pick tickets pull parts for
several orders in one short walk. It is about what is there, what is next to
what and how you walk it. Nothing is measured and nothing is drawn.

1. **Photos and notes.** Snap or upload photos of the aisles, shelf tags, doors
   and stairs (or a hand sketch), with a few words on each if needed.
2. **Questions.** The reader drafts the layout and asks what it could not tell:
   where picks start, whether an aisle is a dead end, how many bins a shelf has.
   Answer or skip, and it reads again.
3. **The layout.** One plain-text layout file, shown as an outline. It can be
   edited by hand, downloaded and loaded back.
4. **Shelf map.** One button adds the spots to the Shelf map tab. Nothing is ever
   removed and no part moves. Pick tickets then start and finish at the file's
   start point, take aisles in the shortest order, and walk a dead-end aisle in
   and back out.

The layout file (`lib/spacemap.ts` has the full rules):

```
spacemap 1
name: McCormick Diesel Service

Location MCD "McCormick Diesel"
  Building 1 "Main shop"
    Area 100 "Parts room"
      Aisle 01..04
        Section A..C
          Bin 01..12
      Aisle 05 (dead end)
        Bin 01..08
    Area 105 "Upstairs backstock"
      Shelf A..D

start: MCD-1-100 "Parts counter"
link: MCD-1-100-04 <> MCD-1-105 far "Stairs at the end of aisle 4"
```

One spot per line, two spaces of indent to go inside, in walking order. A range
(`01..12`) is that many spots, and what is indented under it is inside each one.
Spots listed one after another are taken to be next to each other; a `link:`
line says otherwise (`near`, `walk` or `far`). `start:` is where picks begin and
end. The walk itself is `lib/walk.ts`; the reader's instructions are
`lib/spacemap-read.ts`. Setup: `supabase/add-space-maps.sql` (after
`add-shelf-spots.sql`), then `supabase/add-space-map-locations.sql`, and
`ANTHROPIC_API_KEY` for the photo reading. Without the key the file can still
be written by hand.

**Who sees what.** Every map is the file of one store location, one map per
location, and every request is made under a sign-in.

- A dealer's staff use it from the dealer portal (**Shop layout**), under
  their own login. They see and change only their own dealer's locations.
  Another dealer's map answers "no longer exists", the same as one that was
  never there.
- The back office sees every dealer's maps and is the only one that can delete
  one.
- A file writes only under its own location's top spot on the shelf map. Its
  one top line must carry the location's short code, and that top spot is tied
  to the location in the database, so one dealer's file cannot reach another
  dealer's shelves.
- Each map records who started it and who changed it last, and each photo who
  added it. A map gets 30 photo reads a day.

## Service: work orders (`supabase/add-service.sql`)

The dealer page has a **Service** tab. A work order is one job on one machine:
what the customer says is wrong, what the tech found, what was done, the labor,
the parts and any other charges, the customer's OK, and the bill.

- **Writing one up.** Pick the customer and one of the machines on their record,
  or type a machine: it is saved to their record, with the hours on the meter. A
  job can start open or as an **estimate**. A job on one of the dealer's own
  units (from Equipment, or typed) is a **shop job**: it is never billed.
- **Where a job stands.** Estimate, open, waiting (it must say on what), done,
  then billed. A shop job ends as closed. Either kind can be cancelled, with a
  reason, once any pulled parts are back on the shelf. The list groups jobs by
  where they stand and flags a job past its promised day.
- **Lines.** Labor (a tech, hours to two places, a rate), parts (from the
  catalog), and other charges (work sent out, shop supplies, a part not in the
  catalog). A line is never edited or deleted: it is taken off and a new one
  added, and the record keeps both.
- **Parts and the shelf.** On an estimate a part is only a quote. On an open job
  a part is **pulled**: it comes off that shop's shelf count then, on the record,
  like a counter sale. More than the shelf holds is refused; the part can go on
  the job "not pulled yet" and be pulled when it comes in. Taking a pulled part
  off the job puts it back. A part waiting on a manager's count can't be pulled.
- **The customer's OK.** Who said yes, how (in person, phone, text, email,
  signed), up to how much, and who wrote it down. The job shows a warning when it
  runs past that amount.
- **Billing.** `fittings_service_invoice()` turns the job into one counter
  invoice, paid in full by cash, check or card, or put on the customer's account.
  From then on it is a counter sale like any other: statements, who-owes, cash
  drawers and the report all include it. Sales tax is figured on the taxable
  lines only: parts always; labor as the shop's setting says; another charge as
  its own box says. The invoice prints the machine and the write-up. A job with
  parts not pulled can't be billed, and billing moves no stock.
- **Voiding.** A manager voids the invoice like any sale. The payment is handed
  back on the record, no stock moves, and the job reopens as done with its parts
  still on it, ready to fix and bill again.
- **Who can do what.** Anyone signed in writes up jobs, adds lines at the shop's
  labor rate and the list price, moves a job along, writes down the OK and bills
  it. A manager sets the labor rate (Service settings), changes a rate or price on a line, marks a line as not charged,
  cancels a job, opens a closed one again, and voids an invoice.
- **Repair history.** A customer's record on the Counter tab lists their work
  orders with the machine, the hours, what was wrong and what was done.
- **The record.** The database writes each job's history itself (opened, moved,
  given to a tech, OK'd, each line added, pulled or taken off, billed, reopened),
  and the app can change lines and that record only through the database's own
  functions.

- **On paper.** A job prints two ways from its own screen, each on its own page
  the way a receipt does. *Print the estimate* (or *the work order*, once the
  job is open) is the customer's copy: the shop, the customer, the machine,
  what is wrong, the work and parts with prices, what it comes to so far, an OK
  already given, and a place to sign. *Print the tech's copy* has no prices: it
  adds the shop's own note, lists the parts as a checklist with what is pulled,
  and leaves room to write what was found, what was done and the hours. Nothing
  is billed from paper, so sales tax on it is only ever an estimate: figured as
  the bill will be when the shop bills with tax and has a rate, and otherwise
  left off with the total marked "before sales tax". When the customer signs,
  the OK is written down on the job as before.
- **The shop's own words.** Service settings has a box for words printed at the
  bottom of every estimate and work order (how long an estimate is good for,
  storage, and so on). They are the shop's, written with its own attorney;
  Backroad Iron supplies none.
- **Home.** A tile counts customer jobs whose work is done and that are not
  billed yet, and opens the Service tab.

- **The time clock** (`supabase/add-service-clock.sql`). On an open job a tech
  taps *Clock on this job* and later *Clock off*, with an optional note. The
  times are the database's own, never a phone's. One person is on one job at a
  time; *Clock off that job and on this one* switches. The Service tab lists who
  is on the clock now and flags anyone on it more than ten hours. A manager can
  clock off someone who forgot, and fix a stretch's start and stop (typed in the
  shop's time zone) with a reason; the old times, the new ones, the reason and
  who did it are kept. *Add clocked time as labor* turns the time not yet on the
  bill into one labor line per person at the shop's rate, rounded to the nearest
  minute, tenth of an hour (the default) or quarter hour as Service settings
  say; time that rounds to nothing goes on as one step. Billed time can't be
  changed; taking its labor line off the job frees it to be fixed and added
  again. Until the SQL has run the clock doesn't show.

- **The service report.** A manager's *Report* screen in the Service tab picks
  a first and last day (the month so far to start, a year at most) and reads
  the invoices billed from jobs in those days, leaving out voided ones: how many
  jobs, what labor, parts, other charges and sales tax came to, labor hours by
  tech (with no-charge hours apart), how many days the middle and the longest
  job took from write-up to done, and how many jobs billed for more than the
  customer's written-down OK. It prints. It needs no SQL of its own.

Not built yet: warranty claims.

## The Service page: a directory of repair shops (`supabase/add-service-shops.sql`)

**`/service`** lists repair shops so a person can find one and reach it. A web
address that starts with `service.` (like service.backroadiron.com) opens
straight on it.

It is a directory and nothing more. A person sees each listed shop's name,
town, how far it is, what it works on, whether it has a service truck, and a
phone to tap and an email to write. **They contact the shop themselves.** The
page collects nothing about them, passes nothing along, and says so. It needs
no script to work.

- **The list.** `fittings_service_shops_near()` returns the listed shops,
  closest to a ZIP code first, by straight-line miles between ZIP codes
  (`add-zip-miles.sql`). With no ZIP code typed the shops are by name; when a
  distance isn't known none is shown. For a machine that can't be moved, shops
  whose service truck comes out that far are first. On a dealer's own site only
  that dealer's shops show.
- **A shop's listing** (Service, Service settings, managers only, per shop):
  list on Backroad Iron, list on the dealer's own site, a phone and an email for
  service (a blank phone uses the shop's own), what the shop works on, and
  whether it has a service truck and how far it goes. Both switches start off.
  A listed shop needs a ZIP code on file and some way to reach it.
- **Never listed:** a test shop, or a shop that is closed.

### Requests through the site: built, switched off (`supabase/add-service-requests.sql`)

The code can also take a request on the page and hand it to the shop the person
picked: the shop's Requests list, writing one up as an estimate, passing on
one, photos, the alert to the shop, and a back office page of what happened.
**It is off, and stays off until Backroad Iron decides to pass requests
along.** Three things keep it off:

1. The server takes and answers requests only when `SERVICE_REQUESTS=on` is set
   where the site runs. It is not set. Without it the request address answers
   "Requests aren't taken through this site", the Service tab has no Requests
   list, and the back office has no Service requests page.
2. `add-service-requests.sql` has not been run on the live database, so there
   is no table for a request to land in.
3. `/service` shows the directory, not the form.

The tests keep it working for that day: `e2e/service-requests.mjs` runs the
site both ways, and `supabase/test-service-requests.sql` checks the rules
(a request is kept as sent, answered once, five a day from one phone or email,
twenty an hour to one shop, never to a test shop). Before switching it on:
the wording about who gets a person's details needs the attorney's eye, and
someone has to own following up a request a shop passes on or never answers.

Not built: Premier Partner placement (shops that pay to be listed first, marked
as paid), and vendors that are not dealers.

## Equipment inventory (`supabase/add-equipment.sql`)

The dealer page has an **Equipment** tab: the machines that dealer has for sale.
Every unit stays in the dealer's own records. Two switches on each unit say
where the public may see it: **Show on our own site**, **Show on Backroad Iron**,
both, or neither. A new unit shows nowhere until a manager turns a switch on.

- **What a unit holds.** Make, model, year, serial number, hours, condition (new,
  used, rebuilt, for parts), the dealer's stock number, which lot it is on, asking
  price (blank means "Call for price"), a description, and up to 12 photos. The
  first photo is the main one.
- **Who can do what.** Anyone signed in can add a unit, fill in what it is, add
  and remove photos, and put a unit on hold or take it off. A manager sets the
  price, chooses where it shows, marks it sold, puts it back in stock, and
  removes it.
- **Photos.** Shrunk on the phone, then the server takes out the details a camera
  hides in a JPEG (where it was taken, the phone it came from) before storing it
  (`lib/photo-clean.ts`). A file that isn't a readable JPEG is refused.
- **Where a unit stands.** In stock, on hold (with who it is held for), sold
  (the day, the price, and the buyer if they are on the dealer's customer list),
  or removed (with the reason). Nothing is ever deleted. Selling to a customer on
  file adds the machine to that customer's record on the Counter tab. If a sale
  falls through, a manager puts the unit back in stock and it comes off the
  buyer's record. Marking a unit sold keeps the record only: it takes no payment
  and makes no invoice.
- **The record of changes.** The database itself writes a line every time a unit
  is added, its price changes, it goes on hold, it is sold or removed, its serial
  number changes, or a switch is turned. Those lines can't be changed or deleted,
  and the app can't write them. Each unit shows its own history.
- **What the public sees** comes only from `fittings_equipment_listed()`: units in
  stock or on hold whose switch for that place is on. Never a serial number, who
  a unit is held for, who bought it, or a test shop's unit. A unit on hold still
  shows, marked "On hold".
  - `/equipment` and `/equipment/<id>` on a dealer's own store show that dealer's
    units switched on for its own site. Questions go to the store's own email
    and phone.
  - The same pages on the Backroad Iron store show every dealer's units switched
    on for Backroad Iron, with the dealer's name and town. Questions go to the
    Backroad Iron store email, with the unit and dealer in the subject.
  - The store's header links to Equipment once something is listed, and listed
    units are in the sitemap. A unit's page stops working the moment it is sold,
    removed or switched off.
  - Another site (such as backroadiron.com) can read the same listing by calling
    `fittings_equipment_listed('backroad')` with the public key.

## Terms of service and the staff notice (`supabase/add-terms.sql`)

Two versioned documents, written by Backroad Iron in the back office (Dealers,
Agreements; the owner password only). **The words come from Backroad Iron's
attorney; the site supplies none.** In the database the terms of service are
kind `dealer_agreement`.

- **Versions.** A draft can be saved, changed and thrown away. Publishing asks
  once more, numbers it (1, 2, 3...) and from then on the version is kept
  exactly as published: it can't be changed or deleted. A short "what changed"
  line is shown with it.
- **Terms of service, amended from time to time.** A dealership's owner
  accepts them once to start using the dealer page; until then the page shows
  only the terms (an owner reads them and taps *I accept these terms for
  (dealership)*; anyone else is told to ask an owner). Each later version is
  published with an accept-by date: the back office picks the days (0 to 365,
  30 to start; the last number used is kept), and the database stores the
  date. Until then a dealership that accepted an earlier version keeps working,
  with a popup once a browser session and a notice above the tabs. After it,
  the page is locked until an owner accepts.
- **Notice.** Publishing a version of the terms queues an email to each
  dealer's alert addresses and its owners' login addresses, and a text to its
  alert phone (test shops and switched-off dealers are skipped). They send once
  Resend and Twilio keys are in Vercel and wait in the outbox until then.
- **The lock.** While locked, the server refuses every other dealer action,
  photo upload, shelf map and bin label page (status 423). A dealer with no
  owner login can't accept, so make someone an owner first. Nothing locks
  before `supabase/add-terms.sql` has run, or while nothing is published.
- **The staff notice.** Each person with a dealer login says they have read
  it, from a notice above the tabs. It doesn't lock anything.
- **The record.** Each acceptance keeps the version, the person's name and
  email, whether they accepted as an owner, and the database's time; it is kept
  as written. A newer version published while someone is reading has to be read
  before it can be accepted. The back office shows per dealer where it stands
  (accepted, has until a date, locked, never accepted, no owner login) and how
  many logins read the newest notice.

## Environment variables

The two public values are committed in `.env.production`. The secret values
are set in Vercel under Project, Settings, Environment Variables, followed by a
redeploy. See `.env.example`.

| Name | What it is |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL (public) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key (public, read-only catalog) |
| `SUPABASE_SECRET_KEY` | Supabase secret key. Server only. |
| `ADMIN_PASSWORD` | Password for `/admin`. Use a long one. |
| `STRIPE_SECRET_KEY` | Stripe secret key (`sk_test_...` or `sk_live_...`) |
| `SHIPPO_API_TOKEN` | Shippo API token (`shippo_test_...` or `shippo_live_...`) |
| `ANTHROPIC_API_KEY` | Optional. Anthropic API key; switches on reading of survey photos and the Space mapper. |
| `ANTHROPIC_MODEL` | Optional. Model used to read photos. Defaults to `claude-sonnet-5-5`. |
| `RESEND_API_KEY`, `ALERT_FROM_EMAIL` | Optional. Send dealer alerts by email (Resend). The from address must be on a domain verified in Resend, like `Backroad Iron <orders@backroadiron.com>`. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | Optional. Send dealer alerts by text (Twilio). `TWILIO_FROM` is your Twilio number, like `+12175550100`. |
| `CRON_SECRET` | Optional. Any long random string. Lets the Monday running-low job run (`vercel.json`). |
| `SITE_URL` | Optional. The address used in alert links. Defaults to the production domain. |
| `SERVICE_REQUESTS` | Leave unset. Set to `on` only when Backroad Iron decides to take repair requests through the site (and after `add-service-requests.sql` has run). Unset, `/service` is a directory of shops and every request is refused. |

After Stripe's key is in place, open `/admin`, Settings, and press **Connect**
next to "Stripe order reporting". That registers the webhook with Stripe and
stores its signing secret in the database.

## Database

Tables live in the shared `fieldline-staging` Supabase project with a
`fittings_` prefix. `supabase/schema.sql` is the full definition and
`supabase/seed.sql` loads the 20 items from the ADK600 cap and plug kit. They are
applied by hand, outside that project's migration history, so they never collide
with Backroad Iron migrations. Shoppers can read `fittings_products`,
`fittings_settings` and the catalog structures (categories, cross-references,
machines, fitment, kit parts, surcharges, documents). Stock counts at other places
and everything else are reachable only with the secret key.

## Running the network day to day (`supabase/add-operations.sql`)

- **Ship-from per location.** Each location can have a street address and phone (Dealers, Dealers and locations). A label ships from the location that pulled the most parts for the order, when it has a full address; otherwise from the shop-wide ship-from.
- **Returns and refunds.** Orders, Return or refund (or Cancel and refund on an order still to ship). Parts go back on the shelf they came from, Stripe refunds the card, and each dealer's statement gets a reversing line at its original rates. Stripe keeps its card fee on a refund, so that is not reversed.
- **Dealer page (`/dealer`).** Staff add logins per dealer under Dealers, Dealers and locations. Dealers see orders with parts on their shelves, check parts off, print the pick list, mark each location's part of an order shipped with tracking, and see their month's statement. The order shows shipped once every location has shipped.
- **Dealer page, Stock tab.** A dealer keeps its own shelf counts: set a count, tap Sold 1 for a counter sale, see what's running low at its locations, or load a count spreadsheet (Part number and Qty). It works only on that dealer's locations, and it changes counts only: prices and new parts stay with Backroad Iron, and a spreadsheet row for a part that isn't in the catalog is reported back and left out. Every change lands in the stock history as "Dealer page count by <name>" or a counter sale.
- **Live camera scanning.** The part finder has a Scan with camera button wherever the browser can open a camera. It reads bar codes and bin labels as they pass in front of the lens, with no photo to take. A label held in view counts once; it counts again only after it has been out of view for a moment. At the counter the camera stays on for the next part; elsewhere it closes after one scan. It uses the phone's own reader where there is one and the built-in decoder otherwise, and the camera is switched off when the view closes. A refused camera says what to do instead.
- **Part finder** (Inventory, Counter sale and the dealer Stock tab). In Inventory a scan or an exact match opens that part's stock with the cursor in "How many", adds the count at the location being worked, then goes back to the box for the next scan; a bin code lists every part kept in that bin. A spreadsheet import can carry a **UPC** column: a barcode that is already linked finds its part without a part number, and a new barcode is linked to the part on its row (a barcode that belongs to another part is flagged and never moved). One box finds a part by a typed or scanned part number, UPC or replaced number (Enter picks an exact match, so a plug-in barcode scanner works as it is), by a bin code (lists every part kept in that bin: one bin can hold several parts), by a few words (numbers match anywhere, a typing slip is forgiven, what's on this shelf ranks first), or from a photo (a barcode in the photo is read on the phone; otherwise the photo is read by AI and shown as a guess to check, never added on its own). After a part is added to a counter sale, the parts sold with it before and the other parts in its bin are offered. An unknown barcode can be linked to a part in the back office (saved as a UPC cross-reference). Dealers see only their own shop's bins and sales and never supplier numbers. Rules are in `lib/lookup.ts`.
- **Dealer alerts.** Each dealer has alert emails and a cell phone. A paid order that needs parts from a dealer's shelves queues a message; running-low lists go out Mondays. Messages always land in the outbox (Running low tab) and send when Resend or Twilio is set up.
- **Counter sale tab.** Rings up a walk-in or phone sale at one location; the parts come off that location's count.
- **Import spreadsheet** (Inventory). A CSV with Part number and Qty (plus Name for new parts and Price) sets counts at one location as a recount, after a preview.
- **Running low tab.** Parts at or under the low-stock number, or with under about 30 days left at the last 30 days' pace, by location.

- **Dealer shipping labels** (`supabase/add-dealer-labels.sql`). Off until turned on under Dealers, Dealers and locations, Dealer shipping labels. A dealer types the package weight and size on an order, sees label prices from the Shippo account, and buys one. The label prints from that location's street address, the tracking fills in, and the charge goes on the dealer's statement as a "Shipping label" line. The markup (a percent, a flat amount per label, or both) lives in the private config under `dealer_labels` and starts at 0, so dealers pay what the label costs. A dealer can always type in tracking from its own carrier account instead. Linking a dealer's own carrier accounts needs a Shippo Platform Account and is not built yet.

- **Package prefill.** On the dealer page, the label's weight is filled in from the parts' saved packed weight (Edit item, Details) when every part has one. The box size is filled in only for a single part with a saved box size. The dealer can change both.
- **Void a label** (`supabase/add-label-voids.sql`). Staff only: Orders, the shipment line, Void label. Shippo is asked for the refund (it can take up to 14 days to confirm; a used label is turned down and nothing changes), the dealer's statement gets a line that gives the charge back, the shipment comes off the order and the order goes back to To ship. Each void is kept in `fittings_label_voids`.

- **Dealer roles and the second check** (`supabase/add-dealer-roles.sql`). Each dealer login is a **manager** or a **worker**, set under Dealers, Dealers and locations, Dealer page logins. Logins that existed before the change become managers; new ones start as workers, and a dealer can't be left with no manager.
  - *Workers* pull, pack, ship and count. *Managers* also see the statement, approve held counts, set the shop's rules and see who did what.
  - *Second check before shipping.* A dealer's manager turns it on from the dealer page's Home, Shop rules: no check, any second person, or a manager. One person marks an order packed; a different person checks it; only then can a label be bought or tracking saved. A manager can pass it alone with a written reason, which is kept. The rule is enforced in the database: no shipment line is written until the check is on record.
  - *Held counts.* A worker's count that changes a number by more than the dealer's set amount (5 to start; the manager can change it) waits on the manager's Home for a yes or no. Approving sets the count and the stock history names both people.
  - *Who did what.* Packing, checking, overrides, shipping, labels, counts, approvals and rule changes go into `fittings_dealer_events`, which can't be edited. Managers see the last 60 on Home.
  - *From the back office.* Dealers, Dealers and locations, Dealer page logins, Show rules and activity: a dealer's current rules and its last 60 activity lines, read-only. The dealer's manager sets the rules.
  - Refunds stay with Backroad Iron. Until this file is run, the dealer page works as before: no roles, no checks.
- **PIN switching on a shared scanner** (`supabase/add-dealer-pins.sql`). A shop's scanner stays signed in to the dealer page. Each person sets a PIN on Home (their password is asked, so nobody can set one in their name), then taps **Switch person**, their name and their PIN to take over, and everything they do next is kept under their name. A worker's PIN is 4 to 8 numbers; a manager's is 6 to 8, because a manager can approve counts and override checks; easy ones (all one number, numbers in a row) are turned down. A PIN only works on a device already signed in to the same dealer with an email and password, and the new session ends when that sign-in would have, so a PIN is never a way in from outside. PINs are stored hashed. Five wrong tries lock that person's PIN for 15 minutes (the same rule as passwords, `lib/passwords.ts`), tries are counted before they are checked so a burst of guesses gets no extra tries, and the lock goes on the activity record. A manager can clear a forgotten PIN but never sees or sets one. The database clears a PIN when the password is reset, when the person is made a manager and when the login is turned off.
  A device can be marked **This device is a shared scanner** on Home (kept on the device). A shared scanner asks "Who's using this?" after sitting idle; the dealer's manager sets the minutes with the shop rules (5 to start, 0 for never). The idle question covers the page until someone gives a PIN or signs out; it is a prompt to keep the record honest, kept in the browser, not a security lock. Rules are in `lib/pins.ts`; the session side is in `lib/dealer-session.ts`. Before the database file runs, none of this shows and the page works as it did.
- **Counting bin by bin.** On the dealer page's Stock tab, **Count bin by bin** walks the shelves one bin at a time. The page names the next bin; the person scans its label (bar code or QR code, plug-in scanner or camera), types its code, or taps it, then types what is there for each part and saves. The old number isn't shown while counting, so each count is a fresh one. A blank box skips a part and 0 means none. Scanning a part jumps to its box; a part found in the bin that isn't on its list is added for that count (its own bin on the shelf map doesn't move). An empty bin is saved as counted. Parts on the shelf with no bin are the last stop. After each save the page says what matched, what changed and what is waiting for a manager: a worker's big change still waits, by the same rule as the Stock list. Each counted bin goes on the activity record with the person's name, and progress ("12 of 61 bins counted in the last 30 days", who counted each bin and when) is read back from that record, so there is no database change. The dealer's manager picks how often every bin is due (7 to 365 days, 30 to start), kept in the private config under `count_days:<dealer id>`. Rules are in `lib/counting.ts`.
- **A dealer checks a return before the refund** (`supabase/add-return-checks.sql`). When parts that came off a dealer's shelf are coming back, the order's **Return or refund** panel offers **Ask the dealer to check the parts**. The dealer's Home then shows **Returns to check**: its manager says how many of each part came back (blank means all) and whether each is fit to sell again, with a note for Backroad Iron. A worker sees the ask but can't answer it. Parts marked fit to sell go back on that dealer's shelf count right then, with a line in the stock history. The back office then sees who checked and what came back, presses **Use the dealer's answer**, and does the refund as usual: the refund never moves to the dealer. A return that uses a dealer's check never restocks a second time, a return can't be recorded while the dealer is still checking those parts, and a checked return can only be recorded with the dealer's numbers. One open ask per order and location; an ask nobody has answered can be cancelled. Each check goes on the dealer's activity record. Rules are in `lib/return-checks.ts`. Before the database file runs, returns work exactly as they did.
- **Named logins for Backroad Iron's own people** (`supabase/add-staff-logins.sql`). The back office used to have one shared password. That owner password (`ADMIN_PASSWORD`) still works, can do everything, and is the only way to manage logins. Under Settings, **Back-office logins**, the owner gives each person their own email and password as **staff** or a **manager**. On the sign-in page a person types their email and password; leaving the email blank uses the owner password as before. Staff do the day's work (orders, labels, the counter, stock, the catalog, the shelf map) and don't see Dealers, Statements or Settings; the server also refuses them refunds and returns, core credits, voiding labels, statements, settings, dealers and their logins, and deleting a part. A manager can do all of that, but not manage the back-office logins. What each role may do is in `lib/staff.ts`, checked on the server for every action whatever the page shows; whole families of actions (settings, statements, dealers) are closed to staff by name, so a new action in one of them starts out closed.
  Every change made in the back office's main actions goes on a record with who made it (`fittings_staff_events`, kept as written: lines are added, never changed or removed). The record keeps which order, part, place or person was touched and never a password, an email or free text. The owner and managers read the last 100 under Settings, **Show who did what**. Passwords are stored hashed; five wrong tries lock a login for 15 minutes; a new password signs that person out everywhere; turning a login off ends its sessions for good. Prices, costs and margins are a manager's, and so is setting or correcting a count (a recount, a plus or minus one, a count spreadsheet, or a count given while adding or editing a part); staff can still receive a shipment, take a returned part back in, and move stock between locations. On Inventory, staff see prices and counts but the boxes are locked. Changes made on the catalog editor, shelf map, space map, survey, supplier photo, part capture and hose request pages go on the same record, by page (`lib/staff-record.ts` wraps those routes), and the same role rules apply there, so the survey page is not a side door to a count. A named login changes its own password from the line under the header (**Change my password**): the current one is asked for, every other device is signed out, and this one stays signed in. The owner password is not changed from the page. Before the database file runs, only the owner password works, as before.
- **Every dealer has an owner login** (`supabase/add-dealer-owners.sql`). An owner is a manager who also manages the dealership's own logins from the dealer page, under **People and logins** on Home: add a person, set a new password, change a role, make another manager an owner, and turn a login off or on. The database keeps the rules whatever page makes the change: an owner is always a manager, a dealer's first login is its owner, and a dealer always keeps at least one owner switched on (the last one can't be turned off, demoted or have owner removed until another manager is made an owner). When the file runs, a dealer with logins and no owner gets its longest-standing manager as owner. An owner can't turn off or reset their own login there, and can never reach another dealership's logins. Turning a login off signs that person out at once and for good: turning it back on asks for a fresh sign-in with the password (a PIN alone won't do on a device signed in before then). Each change goes on the dealer's activity record. The back office still manages dealer logins under Dealers, shows who the owner is, and can make or remove one. Rules are in `lib/team.ts`.
- **Change my own password (dealer page).** On Home, **Your password**, anyone signed in changes their own password. The current one is asked for; every other device is signed out and this one stays signed in; the scanner PIN is cleared and has to be set again. It goes on the dealer's activity record without the password.
- **Home shows returns a dealer has checked.** When a dealer's manager has answered a return check and nobody has refunded it yet, the back office Home shows a tile for it that opens Orders.
- **Staff send a count to a manager** (`supabase/add-staff-counts.sql`). Back-office staff can't set or correct a count, so in a part's stock history they type what they counted and press **Send to a manager**. A manager (or the owner password) sees **Counts from staff to approve** on Home and approves or declines. Approving sets the count then, with both names in the stock history ("Counted by Kim, approved by Max"). One waiting count per part and location: a newer one replaces it. Both steps go on the back office's record.
- **Put parts in bins by scan.** On the dealer page's Stock tab, **Put parts in bins**: scan a bin's label (or tap the bin), then scan each part that lives there. Each scan gives the part that bin on the shelf map; scanning another bin moves on to it. A typed part number or name works too, and a few near matches are offered to tap. It never changes a count. Each move goes on the dealer's activity record. Each shop keeps its own bin for a part (next item), so a dealer bins every part its own way. Rules are in `lib/putaway.ts`.
- **Each shop has its own bin for a part** (`supabase/add-part-bins.sql`). A part can sit in one bin at every shop: Backroad Iron files it one way, McCormick Diesel another, and neither changes the other. The bin's shop is worked out from the shelf map the bin is on (the location on the map's top spot), never typed in.
  - **Dealer page.** Put-away sets the part's bin at that dealer's shop only. The count walk, the part finder and the pull list all show that shop's bin; a pull list shows the bin at the shop filling the order.
  - **Back office, Shelf map tab.** With more than one shelf map, **Place an item** first asks which shop's shelf map, then lists only that map's bins. A line under the box says where else the item is kept. Taking an item off one shelf map leaves its other bins alone. A bin can't be removed while items sit in it.
  - **Storefronts.** The main store's "Find it in our shop" shows Backroad Iron's bin. A dealer's storefront shows that dealer's bin, or nothing if the dealer hasn't binned the part. One shop's bin is never shown as another's.
  - **How it is kept.** `fittings_part_bins` holds one row per part per shop. A part's own `spot_id` stays as Backroad Iron's bin (a shelf map with no location, or a location that isn't a dealer's, or the house dealer's), and the database keeps it in step. Running the file carries every bin a part has today over to the shop that bin belongs to. Until the file has run, the app works as before: one bin per part, and a part binned at another shop can't be moved from a dealer's page. Helpers are in `lib/bins.ts` and `lib/bins-server.ts`.
  - Two shelf maps with no location share one bin per part, so give every shelf map a location.
- **The dealer counter** (`supabase/add-pos.sql`). A **Counter** tab on the dealer page rings up sales from that dealer's own shelves. It is the dealer's own till: money goes to the dealer, not through Backroad Iron, and a card payment is one the dealer ran on its own card machine (the page records it; it does not charge a card).
  - **New sale.** Scan or type a part number, or search by name. Each line shows the shelf count. The price is the catalog's; only a manager can ring a different one, and the change goes on the record. A sale for more than the shelf count is handled as below.
  - **Selling past the shelf count** (`supabase/add-pos-oversell.sql`). The count is sometimes wrong and the part is in the customer's hand. When a line is for more than the count, the page asks the seller to count the shelf before handing the parts over (counting the ones being sold) and type the number; it must be at least what is being sold. The sale then goes through. After it:
    - the part's count shows below zero on the Counter and Stock tabs (zero, less what was sold beyond the count). In the database the shelf count itself stops at zero, so online stock and order routing see none of that part at that shop;
    - the part can't be sold again at that shop, by anyone, until a manager sets the true count;
    - managers are told on Home: a red tile, and a list naming the part, who sold it, on which sale, what the count said and what the seller counted. The manager goes to the bin, types the true count (pre-filled with what should be left by the seller's count) and an optional note, and presses **Set the count**. Workers see the same list without the button;
    - the activity record gets one line per oversold part and one when a manager settles it. The oversell row itself is kept as written: only a manager's answer can be added, once.
    Voiding a sale that is still waiting on a count puts back only what the count had; the part stays waiting. Email or text alerts to managers are not sent yet (the alert keys aren't set up); the notice is on the dealer page. Until this file has run, a sale past the count is refused as before.
  - **Sales tax.** Each shop has its own rate, entered by a manager with the day it starts and where the number came from (Counter settings). Rates are never erased; a new entry for the same day corrects an old one. No rate is built into the code, and a taxed sale is refused until the shop has one. Tax is the shop's rate on the day of the sale, on the whole sale, rounded to the cent. A dealer chooses whether a new sale starts with tax on or off. Tax can be turned off for one sale with a reason: farm use (certificate on file), for resale (certificate on file), or another reason in words. A customer can be set to start with no tax, with what the certificate covers and the day it was received; the signed certificate itself stays in the dealer's own files.
  - **Ways to pay.** Cash, check, card and other; the dealer picks which its counter offers. A sale can be split across several. Cash handed over shows the change.
  - **Customer accounts.** Anyone at the counter can add a customer. A manager sets up pay-later: days to pay (the shop's usual or the customer's own), and the most they can owe at once. What isn't paid at the sale goes on the account as an invoice with a due day. A payment on account pays the oldest invoice first. A walk-in, or a customer with no account, must pay in full.
  - **Receipts and invoices** print from the page, with the dealer's own note at the bottom.
  - **Voids** are a manager's: the parts go back on the shelf, the money is written as handed back, and the sale stays on the record marked void with the reason.
  - **Report** for any run of days up to a year: sales, parts before tax, sales with tax, no-tax sales by reason, tax charged, what went on accounts, money taken by kind (and how much of it was paid on account), voided sales, and who owes split by how late.
  - **Who can do what.** Workers ring sales, add customers and take payments. Managers also change prices, void, set accounts and tax setups, enter rates and change settings. Every sale, payment, void, rate and settings change goes on the dealer's activity record; sales, payments and rates are kept as written in the database.
  - **Labor and other charges** (`supabase/add-pos-charges.sql`). *Add labor* and *Add another charge* put lines on a sale that are not parts: an hour of work, shop supplies, a part not in the catalog, work sent out. A sale can be all charges. Nothing comes off a shelf for them, and voiding has nothing to put back. They follow a work order's rules: labor goes on at the shop's rate from Service settings (only a manager types another rate or waives a charge), labor never has sales tax added, and another charge is taxed only when its box is ticked. Parts are always taxed; the receipt and report say what the tax was figured on. Until the SQL has run the buttons don't show.
  - **Cash drawers** (`supabase/add-pos-drawers.sql`). On the Counter's **Cash drawer** screen a person opens a drawer with a counted starting amount. Cash from sales and payments on account goes into the taker's own open drawer; if they have none and the shop has exactly one open, into that one; otherwise into none. Cash handed back on a void comes out the same way. Cash can be put in, paid out, or moved to the safe, each with a reason; more than the drawer should hold can't be taken out. The screen always shows what should be in the drawer. To close, the person counts (a total, or by bills and coins) and the page shows over or short; a count that is off needs a note. A manager then marks each close as checked, and Home shows managers how many are waiting. A person works their own drawer; a manager can work anyone's. Under Counter settings a dealer can require an open drawer before cash is taken. Opens, cash moves, closes and checks go on the activity record, and the drawer rows are kept as written. Rules are in `lib/pos-drawers.ts`.
  - **Statements.** A customer's page has **Statement to print**: every invoice still owed, its due day and how late it is, what has been paid, the total split by how late, the customer's terms and the dealer's note. **Statements for everyone who owes** prints one page per customer. Nothing is emailed yet.
  - **Fuller customer records** (`supabase/add-pos-customer-records.sql`). A customer's page now holds:
    - a proper mailing address (street, city, state, ZIP);
    - **how they agreed to be contacted** about offers and news: by mail, email or text, and whether they agreed that the dealer may share their details with Backroad Iron. That is the only sharing: from a dealer to Backroad Iron, for customers who agreed, and to nobody else. Every box starts unticked. A tick is saved with the day, who recorded it and how the customer agreed, and every change, including taking a yes back, is written to `fittings_pos_consent_log` in the words shown at the counter, kept as written. Email can't be ticked with no email on file, nor text with no phone;
    - **people who buy for them**, and which of them may charge to the account (a manager decides that);
    - **machines they run**: make, model, year, serial number, what the customer calls it, and hours with the day they were read. Nothing is looked up or guessed;
    - **notes**, kept as written with who wrote them;
    - **what they have bought**: how many sales, how much, first and last day, and the last 20.
    A sale can also carry who picked it up or the customer's PO number, printed on the receipt. Anyone at the counter can add to a record. Rules are in `lib/pos-records.ts`. Until the file has run, the page shows the purchase history and saves everything except the new fields. **Before any of this is used for marketing:** the wording a customer agrees to, and what a dealer agrees to about its customer list, need a lawyer's review.
  - **Not yet:** working with no network, importing rates from the state's file, parts or labor that aren't in the catalog, statements mailed to customers, and returns of part of a sale. **Before real use:** the tax wording and the rounding rule should be checked by the dealer's accountant.
  Rules are in `lib/pos.ts` (tested in `tests/pos.test.ts`), the server in `lib/pos-server.ts`, the screens in `components/pos`. Until the SQL file has run, the Counter tab says it isn't switched on and nothing else changes.
- **A dealer runs its own shelf map.** On the dealer page's Stock tab, **Set up my shelf map** shows that dealer's aisles, shelves and bins, and nobody else's. A manager can:
  - **Add** a spot inside any spot, or a row of up to 50 at once: type the first code and how many, and the codes count up (1, 2, 3 or B08, B09, B10). The page says what it will add before saving.
  - **Change** a spot's level word, code or plain-words name, or move it inside another spot on the same shop's map. The page shows how the label will read.
  - **Remove** a spot once nothing is in it: no spots inside and no parts binned there. The page asks first.
  - **Start** the shelf map for a shop that has none, with a short code that goes at the front of every bin code in that shop.
  A worker can look but not change. Every add, change and removal goes on the dealer's activity record. A code changed on a spot needs a new label. Rules are in `lib/shelf-map.ts`; the screen is `components/DealerMap.tsx`. No database change. The back office can still edit every shop's map on its Shelf map tab.
- **A dealer starts a return.** On a shipped order, **A customer brought parts back** lets anyone at the dealer start a return for parts brought to its counter: how many of each, and why. It then follows the same path as a return Backroad Iron asks about: the dealer's manager checks the parts under Returns to check, and the back office does the refund. Only what that dealer pulled for the order, less what already came back, can be returned there, and one return per order and location is open at a time. No database change.
- **Pulling by scan** (`supabase/add-pull-marks.sql`). On the dealer page each order's parts are listed in walking order with their bins. A part is checked off by scanning it (a plug-in scanner, the camera, or a typed number, by its part number, UPC or a number it replaces) or by tapping it. Two of the same part take two scans. A wrong part is named and called out in red; one too many says to put the extra back; a bin label says what the order needs from that bin. Once the database file has run, check-offs are saved with the person's name, the next person sees them, a finished pull goes on the activity record, and the dealer's Home splits "to pull" from "to pack and ship". Before it runs, ticks last on that screen only, as they always did. Rules are in `lib/pulling.ts`.
- **Receiving by scan** (dealer Stock tab). Tick "A shipment came in", scan a part, type how many, press Enter: the count goes up at that location, the page says which bin to put it in, and the cursor goes back to the box for the next part. It is recorded as a receive in the person's name and shows on the activity record. Receiving is not a recount, so it does not wait for a manager. No database change.
- **Dealer page on the home screen.** The dealer page has its own app manifest (`/dealer/manifest.webmanifest`) and icons (`public/icons`), so a phone can add it to the home screen and open it like an app, straight to the orders. The dealer's Home offers this: an Install button where the browser supports one, and otherwise a line saying to use the browser's Add to Home Screen. Only the dealer page links the manifest; the shop is unchanged. It still needs a signal: nothing is stored for offline use.
- **Bin labels** (`/admin/labels`, and `/dealer/labels` for a dealer's own bins). Prints a label for every bin on the shelf map: the bin's code in big letters, the same code as a Code 128 bar code, a QR code or both, and the plain-words line. Scanning a label in the part finder lists every part kept in that bin. Sheets: 30 address labels (1 by 2⅝ inch), 10 large labels (2 by 4 inch), or plain paper to cut apart. Print at 100% scale. Open it from the Shelf map page or the dealer's Stock tab. The bar code maker is `lib/code128.ts`; it is checked against a reference encoder and read back by a decoder in the tests. No database change.
- **Bar code, QR code or both.** Bins, the aisles and sections above them, and parts each have their own choice on the label page, so a shop can mix them (QR codes on bins, bar codes on aisles, both on parts). All three carry the same text, so the part finder, a plug-in scanner and the camera read a label the same way whichever is printed. **Save as our usual** keeps the choice: the back office has its own, and each dealer has its own, saved by the dealer's manager (a worker can still pick a style for one print). Choices live in the private config under `label_styles:<dealer id>` (`label_styles:house` for the back office) and start as bar codes, so nothing changes until a shop picks. The page warns when a long code would print a bar code with very thin bars on the chosen sheet (a working rule in `lib/bin-labels.ts`, not a tested limit: print one sheet and try it). The QR maker is `lib/qr.ts`, built on the encoder inside the decoder library already in use, and its codes are read back in the tests. No database change.
- **Part labels.** The label page also prints a label per part: the part number as the code and the name as the line. The back office gets every part with a part number; a dealer gets the parts on its own shelves. Scanning one finds the part, the same as typing its number. A maker's own QR code on a package is not linked to a part yet unless it holds only a 6 to 14 digit bar code number.
- **Real mileage** (`supabase/add-zip-miles.sql`). When an order is routed to a location, "nearest" means the shortest straight-line distance in miles between the shopper's ZIP code and each location's ZIP code. Load the ZIP code table once under Dealers, Dealers and locations, Real mileage (Load ZIP codes). The points come from the open-source `zipcodes` npm package (version 8, BSD licence; its README says the United States list came from federalgovernmentzipcodes.us), kept in `fittings_zip_points`. If a ZIP code is not in the table, or the table is empty, routing falls back to the old rule: same first three ZIP digits, then same state. Nothing changes until the ZIP codes are loaded.

Checks: `supabase/test-operations.sql`, `supabase/test-dealer-labels.sql`, `supabase/test-label-voids.sql`, `supabase/test-zip-miles.sql`, `supabase/test-dealer-roles.sql` and `supabase/test-pull-marks.sql` on a scratch database with every change loaded.

## The search box

The shop's search box looks for a number first (our part number, then any number a part replaces, with punctuation and spaces ignored), then for words. Words are forgiven how they are typed:

- **Hyphens and spaces.** "oring", "o ring" and "o-ring" are one word, whichever way the catalog spells it.
- **Plurals.** "plugs" finds "plug".
- **Shop shorthand.** "orb" finds "O-ring boss" and the other way round; "orfs" and "O-ring face seal" likewise. "jic" also brings up "flare", "npt" brings up "pipe" and "zerk" brings up "grease fitting" (one way only: not every pipe thread is NPT).
- **More places to match.** The part's type, its shelf and the departments above it, and its description.
- **Misspellings.** One typing slip in a word of four letters or more, two in a word of eight or more ("hydrolic"). These are offered only when nothing matches for certain, with a line that says they are the closest parts.
- **Some of the words.** If no part matches every word, parts that match at least half are offered, with a line that says so.

A size, thread or number is never guessed at: a word with a digit in it has to match exactly, so 3/4-16 never brings up 3/4-14. The rules are in `lib/words.ts` (shared with the part finder in the back office and on the dealer page) and `lib/browse.ts`.

## Part pages for search (`/part/<id>`)

Every part has its own page at `/part/<id>`: name, part number, specs, the numbers it replaces, price, stock and an Add to cart button that uses the same cart as the shop. The page's title, description and product data (schema.org, for search engines and AI assistants) are built only from the part's own record: a price or "in stock" is shown only when it is real, quote-only parts carry no price, and supplier numbers stay private. `/sitemap.xml` lists the shop and each part with a price (or sold by quote) for whichever store's address is asked; `/robots.txt` keeps the back office, dealer page, order pages and API out of search. The shop's part window links to the part's page, and `/?item=<id>` opens the shop with that part's window open.

A part page can't be used to get around the shop. A part this store doesn't sell has no page (404). An out-of-stock or unpriced part shows a plain notice and a disabled button, and an unpriced part is kept out of search. Whatever a browser sends, `/api/checkout` checks every line again on the server (in stock after holds, priced, not quote-only) and the database hold checks the store's own stock with the rows locked, so no order is made for a part that can't be sold.

## Working on it

```bash
npm install
npm run dev      # local site
npm test         # unit tests: matching, photo reading rules, supplier pages, barcodes
npm run check    # lint, type check, tests and production build: run before every push
npm run test:db  # database tests, each on a fresh scratch database (needs a local Postgres)
npm run e2e      # browser tests against a test build and local stand-ins (needs Chrome)
```

GitHub runs all three on every push to `main` and on every pull request
(`.github/workflows/check.yml`). It needs no secrets and never touches the live
database.

- **Database tests** (`scripts/db-test.sh`). Every `supabase/test-*.sql` runs on
  its own fresh database with the schema and each change loaded twice, in the
  order listed at the top of the script. Add a new `add-<name>.sql` to that list.
  The script only runs against a Postgres on the same machine.
- **Browser tests** (`e2e/`). `e2e/run.mjs` builds the site pointed at
  `e2e/fake.mjs`, a local stand-in for the database, and drives Chrome through
  the back-office header, dealer logins, return checks, counting and the shelf
  map, the whole counter, equipment, and service work orders. `npm run e2e -- counter` runs one. The stand-in
  has no database rules of its own (no triggers or unique indexes): those are
  what the database tests are for. The test build replaces `.next`, so build
  again before anything that needs the real one. Screenshots go to `SHOTS_DIR`,
  or a folder in the temp directory.

Money is stored in cents. Margin means profit as a share of the sell price:
`price = cost / (1 - margin)`.

### The test shop and the live check (`supabase/add-test-shops.sql`)

One dealer on the live site exists only for checking it: **Test Shop (not real)**.
A dealer marked `is_test` works like any other, so a check exercises the real
thing, with three limits kept by the database: its locations can't opt in to
Backroad Iron orders, it can't have a live store, and Backroad Iron itself can't
be one. Its dealer page shows "This is a test shop. Nothing sold or counted here
is real." on every screen, and admin tags it under Locations.

- **Set it up, or change its password.** `node scripts/test-shop-setup.mjs <password file>`
  makes a random password, writes it to that file (readable only by you, never
  printed) and prints one SQL statement holding only its hashes. Run that
  statement on the database as its owner. It makes the dealer, a "Test counter"
  location, a manager and a worker login (`test-manager@backroadiron.test`,
  `test-worker@backroadiron.test`), a tax rate marked as made up, 20 each of three
  parts received on the record, and one customer. Running it again changes only
  the password; `--rotate` makes a new one.
- **Check the live site.** `E2E_PASSWORD_FILE=<password file> npm run live-check`
  signs in as the manager, rings up one part for cash, voids the sale so the shelf
  ends where it started, saves a customer's address and opens their record, runs
  one practice unit through Equipment (photo, hold, sold, back in stock, and a
  check that it never reaches the public pages), then signs in as the worker on a
  phone-sized screen. It stops before touching
  anything if the page doesn't say it is a test shop. Each run leaves one voided
  sale on the test shop's record. Run it after every deploy.
- **Your own login.** Add one for the test shop from admin, under the dealer's
  logins, the same as for any dealer.
