# Order Up! — co-op kitchen relay for phones

A static, no-install party game in the spirit of Overcooked. One host screen is the game board and referee; everyone else joins from a phone with a room code or QR code and works a station in the kitchen. Built on the same room-code + MQTT-over-WSS pattern as Christmas Karaoke (see `phone-join-tech-for-new-game.md`).

## Run locally

```bash
cd order-up
python3 -m http.server 8765
```

Open `http://localhost:8765/` on the host screen, click **Open a kitchen**, then scan the QR with a phone (or open the same URL on the phone and type the 6-character room code).

Rules tests live at `http://localhost:8765/tests.html` (194 checks, run in the browser).

## How a round works

1. Every chef picks a station. Level 1 starts with one chef per station; later levels open a second Prep/Service slot, a second Oven slot, and a sixth station (Finish). Once there are at least as many connected chefs as stations, every station except Storage opens up for multiple chefs. Storage always fits one. Anyone can step into the Hallway to wait between stations.
2. The kitchen map at the top of every phone and on the host board is a floorplan of the kitchen: **Cleaning / Washing** top left, **Service Area** top right, a six-cell **Meal Cooking** island in the centre (with the Finish station for pizza), **Storage / Receiving** bottom left and **Food Preparation** bottom right. On phones the top row is two columns: waiting customers on the left and a much smaller minimap on the top right, using short zone names (Wash, Pass, Storage, Prep); the host board keeps the full kitchen floor with full zone names. Every area on the minimap is also a shortcut: tap Wash, Pass, Storage, Prep or a cooking-island cell to walk there when that station has room and you are free to move; full or blocked areas stay inactive. Every connected chef appears as a coloured marker in the zone where they are standing, with a legend naming everyone. Any zone or cooking cell with a chef in it is highlighted warm yellow, and your own area gets an orange outline.
3. Tapping a location moves you there. The buttons below change to whatever that station lets you do with your current item. While you are at a station, the bottom of the phone becomes a large photo stage from the chef's point of view, with your hands and station action cards overlaid on it: the pantry shelves at Storage, chopping boards at Prep, the panini press at Press, the pizza oven at Oven, the toppings bar at Finish, the pass at Service and the sinks at Cleaning. The host's chef card shows the matching wide scene banner. Switching stations cross-dissolves the old photo into the new one with a slight zoom.
4. **Passing items:** while holding something, press **Pass**, pick another station that has a chef, and wait. The item stays in your hands until a chef at that station taps **Accept**; they can also **Decline**, or you can **Cancel**. While an offer is open you cannot move, drop, use or replace the item. A chef with full hands or mid-wash cannot accept, and offers expire after 20 seconds. The receiving phone gets a pass card just under the map, a sound and a toast.
5. Where a menu has a cooking station, the pipeline is **Storage → Prep → Cooking → Service** (Level 3 adds **Finish** between Cooking and Service). The Ice Cream Truck has **no cooking station**: a cone is ready to serve as soon as its flavour (and optional topping) is added at Prep.
6. Prep and Service use up clean tools (scoops, plates). When they run out, that station is blocked until someone walks to **Cleaning** and washes that station's dirty tools. Washing takes about two seconds and locks the washer in place.
7. When a dish comes out of the Press or Oven, every phone and the host board get a 🔔 ready alert with a chime and toast, plus an on-screen card counting down to when it burns. The alert shows even when you are working at another station. Take the dish from the cooking station to stop the alert; in Pizza Night it goes to Finish or straight to Service.
8. Customers arrive with tickets and a patience bar. A finished dish goes to a matching customer at Service. Fast service earns tips; serving in a row builds a combo bonus. Too many walkouts, or an empty clock, fails the level.

## Levels

| # | Menu | Stations | Customers / time | What's new |
|---|---|---|---|---|
| 1 | Ice Cream Truck | Storage, Prep, Service, Cleaning (no cooking station) | 5 / 4:00 | Very easy intro: cones, 3 flavours, 2 toppings; scoop and top at Prep, then serve straight away. 90s patience, at most 2 customers waiting, 4 prep tools and 5 plates, quick 1.4s wash. Nothing to freeze, cook or burn |
| 2 | Toastie Truck | same 5, Prep ×2 and Service ×2 | 8 / 3:30 | Bread with exactly 2 of 4 fillings (6 recipes); hot press burns toasties; 65 seconds of patience per customer |
| 3 | Pizza Night | 6 stations: Storage, Prep ×2, Oven ×2, Finish, Service ×2, Cleaning | 8 / 5:00 | 12 recipes with sauce + cheese, up to 2 of 4 toppings, and optional post-bake finishing touches. 60s patience, at most 3 customers waiting, 4.2s bake, 14s hold before burning, 5 prep tools and 6 plates, 1.6s wash |

## Rules summary

- Only the host controls Start / Next / Retry / Lobby / Start level. By default the host also plays a chef on the same device; toggle that off in the lobby to referee only.
- Ice cream is never frozen or cooked. A cone is servable the moment its flavour is scooped; the optional topping can still be added before serving. There is no cooking slot or burn timer on the Ice Cream Truck.
- Passes always need the receiving chef's consent. One chef can have one outgoing offer at a time; multiple offers can be waiting for the same station and the first chef there to accept gets the item. Offers are cleared on level start, lobby return, sender disconnect or after 20 seconds.
- The host tab owns all state and sends snapshots about five times a second while a level runs. Phones only send intents; the host decides what is allowed and sends errors back as toasts.
- Deadlines are sent as remaining milliseconds, so phone clock skew does not matter.
- A phone that reloads or wakes from sleep rejoins with the same saved identity and gets a fresh snapshot. Silent phones are treated as offline after 15 s (their station frees up) and removed after 60 s.
- The host tab must stay open and awake. Reloading or closing it ends the room; players see a "lost the host screen" message after 30 s. A wake-lock request is made where the browser supports it.
- Up to 12 chefs. No accounts, no backend, no data stored anywhere except the phone's own `localStorage` for name/seat.

## Files

- `index.html` — single page shell, vendored scripts
- `app.js` — host/player UI, networking glue, QR display and camera scanning
- `game.js` — pure rules, levels, recipes, intents, tick loop, snapshot builder (no DOM)
- `net.js` — MQTT-over-WSS room transport with broker failover and `?room=CODE&b=N` links
- `styles.css` — responsive host-board and phone-controller styling
- `tests.html` — browser-run rules test suite
- `img/stations/` — cropped 960×525 station scene banners for the host chef card (`storage.jpg`, `prep.jpg`, `press.jpg`, `oven.jpg`, `finish.jpg`, `service.jpg`, `cleaning.jpg`)
- `img/stations/stage/` — 900×900 station scene photos used as the phone photo stage background
- `vendor/` — `mqtt.min.js`, `jsqr.js`, `qrcode.mjs` copied from the Christmas Karaoke project

## Known limits

- Public brokers (EMQX → Mosquitto → HiveMQ) carry all traffic with QoS 0. A typed code joins through failover from the first broker; if the host ended up on a fallback broker and a phone can reach the first one, the safest join is the QR code, which carries the host's broker index (`&b=1` or `2`).
- Room codes are the only privacy key on a public broker. Do not put anything private in chef names.
- No host-state persistence: reloading the host tab starts a new room.
- Camera QR scanning needs HTTPS or `localhost` and camera permission; typing the code always works.

## Possible next steps

- Named recipes/tool unlocks per level, more menus (sushi, breakfast, bakery)
- Persistent high scores or level editor
- Custom relay/broker setting for a private game
- Optional music loop and richer station animations
