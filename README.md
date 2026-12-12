# akimbo

A 1v1 arena shooter set in a snowed-in city block. It is built to look and play like **Counter-Strike beta** running inside a **GTA III Snow City mod**.

**How it looks (and why)**
- **Prelit world.** GTA III prelit vertex colours (RenderWare) and GoldSrc baked lightmaps, and nothing had real-time shadows. Here every surface is subdivided into ~1 m cells and lit offline by the wasm raycaster: soft sun shadows, sky occlusion, one bounce off the snow and warm street-lamp pools. The world then renders **unlit**. `tools/bake.mjs` writes `public/assets/lightmap.bin`; if the map changes and the bake is stale, the browser re-bakes on load.
- **Models lit the GoldSrc way.** Players, pickups, cars and the view model take their light from baked probes where they stand. Players and pickups get GTA III blob shadows.
- **GTA III look:** linear fog to the draw distance, an overcast gradient sky, lamp **coronas** that fade when blocked, snow-mod flake layers scrolling around the camera (your `snowflakes.png`), env-mapped parked cars with snow on the roof, and optional **trails** frame blur.
- **Period output:** rendered at 640×480 / 800×600 / 1024×768 and bilinear-upscaled, with optional 16-bit RGB565 dithering (3dfx era). Textures are bilinear-filtered and mipmapped.

**How it plays.** Movement uses GoldSrc `PM_PlayerMove` constants (1 unit = 0.025 m): accelerate 10, airaccelerate 10 with the 30-unit air cap, friction 4, stopspeed 75, gravity 800, jump 45 units with a fresh press each time (no auto-hop, as in GoldSrc), 18-unit steps, and a 36-unit duck hull with duck-jumping. Weapon move speeds follow CS (knife/pistol 250, AK 221, M4 230, AWP 210 / 150 scoped). You also get HL fall damage, CS "tagging" (slowed when shot) and a GoldSrc-style view bob.

**Animation.** The 9 CS player models play their real sequences: gait legs, a 9-way pitch-blended aim pose, and leg twist toward the movement direction. On top of that is an additive upper-body layer: `ref_shoot_*`, `ref_reload_*`, the knife swing (bat) and the grenade throw, plus the death animations. In first person you see the **forearms and gloves of your own CS model** holding the weapon. The bat swing and grenade throw use the model's own sequences; shooting and reloading use CS v_model-style kick and tilt.

**UI.** Each job has one element, taken from whichever game handled it, and placed where that game put it:

| job | from | where |
|---|---|---|
| clock (world time), weapon icon + clip-ammo, cash (rolls up), health ♥ (flashes when hit) | gta iii status cluster | top right |
| round timer and match score | gta iii mission counters (`time`, `score`) | under the cluster |
| map with spotted-enemy blips | gta iii radar (blips behave like the cs radar) | bottom left |
| first-round hint | gta iii help box | top left |
| round title / round passed! / round failed! / wasted | gta iii mission title + big messages | centre |
| crosshair, sniper scope | counter-strike | centre |
| weapon switching | half-life slot menu (only while switching) | top left |
| hit direction | half-life pain indicators | around the crosshair |
| freeze countdown, "killed by…" | half-life centre print | centre |
| scores | counter-strike scoreboard (tab) | centre |
| menus | half-life won menu + cs vgui panels | — |

Online play uses the same rules as bot matches. A Node server runs the room codes, and the same `.wasm` runs on the server for line-of-sight checks.

## Quick start

```bash
npm install
npm start            # http://localhost:8080
```

Open the page, enter a name, pick a model, then:

- **PLAY VS BOT**: runs entirely in the browser
- **CREATE ROOM**: gives you a 5-letter code (and a copyable invite link, `?room=CODE`)
- **JOIN**: type a friend's code

To test online play by yourself, open two browser windows.

## Deploy to Render

**Blueprint (easiest):** push this folder to a GitHub repo. In Render, choose **New → Blueprint** and pick the repo. `render.yaml` creates one web service that serves the game and runs the WebSocket room server at `/ws`.

**Manual:** in Render, choose **New → Web Service** and use:
- Runtime: Node
- Build command: `npm install --omit=dev`
- Start command: `npm start`
- Health check path: `/healthz`

Render supplies `PORT`, and the client connects to `wss://<your-app>.onrender.com/ws` on its own. Free Render instances sleep when idle, so the first visit after a while can take about 30 seconds.

**Hosting the client somewhere else** (itch.io, GitHub Pages, …): upload `public/` as static files and point it at your Render server with `?server=wss://your-app.onrender.com/ws`, or set the Server URL in Settings.

## Controls

| Key | Action | Key | Action |
|---|---|---|---|
| WASD | move | Mouse 1 | fire / swing / throw / place |
| Space | jump (press again on landing to bhop) | Mouse 2 | sniper scope |
| Ctrl / C | duck (duck-jump onto crates) | R | reload |
| 1-4 / wheel | weapon slots | Q | last weapon |
| Shift | walk (no footsteps) | Tab | scoreboard |

**Air strafing:** in mid-air, hold A or D and turn the mouse the same way. To bhop, re-press jump the moment you land, or bind jump to the mouse wheel in your OS or mouse software, as CS players did.

## Rules

- First to 3, 5 or 7 rounds (the host picks). Rounds last 75 s; if time runs out, whoever has more HP wins the round.
- Everyone spawns with a **bat** and a **Colt 45**. Each round, 10 random pickups appear at 15 spots around the block (rooftops and container tops included): Uzi, AK-47, M16, shotgun, sniper, RPG, flamethrower, grenades, molotovs, land mines, and **cash (+25 HP)**.
- Damage multipliers: head ×2.5, legs ×0.75. Your own splash damage hits you at 50% (rocket jumps are possible).

## Project layout

```
server/index.js        static file server + WebSocket rooms (room codes, 20 Hz match tick)
wasm/physics.c         C source of the physics core  →  public/wasm/physics.wasm (prebuilt)
wasm/build.sh          rebuild: needs clang with the wasm32 target (npm run build:wasm)
public/
  index.html, css/     menus + HUD
  shared/              code used by BOTH browser and server
    constants.js       weapons table, rules, hitboxes, PRNG   ← tune the game here
    map.js             the Snow City arena as boxes, spawns, pickup spots
    worldgeo.js        subdivided render geometry (shared with the baker)
    bake.js            vertex-light baker: sun, sky, snow bounce, street lamps
    match.js           authoritative round/damage logic (server, and in-browser for bot games)
    physics.js         JS wrapper around physics.wasm
  js/
    main.js            boot, renderer, menus, main loop
    game.js            client match state: players, pickups, projectiles, HUD glue
    player.js          input + local player (movement in wasm slot 0)
    bot.js             bot "virtual client" (wasm slot 1, A* via wasm, aim model)
    weapons.js         Shooter (ammo/reload/fire/hit detection) + projectile sim
    avatar.js          CS model animation: gait + aim-pitch blend + leg twist + deaths
    viewmodel.js       first-person weapon held by the arms of your chosen CS model (auto-fitted per weapon)
    world.js           prelit world meshes, sky, gta iii coronas, snow-mod flake layers
    lighting.js        probe lighting for models + blob shadows
    cars.js            gta iii style parked cars
    post.js            period resolution, 16-bit dither, trails, wasted fade, scope
    effects.js         particles, tracers, decals, explosions, fire
    audio.js           procedural WebAudio SFX (no sound files)
    hud.js, net.js     HUD; LocalHub (offline) and WebSocket transports
  assets/              converted models and textures (see below)
  dev/viewer.html      model/animation viewer used while tuning grips
tools/
  bake.mjs             node tools/bake.mjs — re-bake lighting after editing the map
  mdl2json.py          GoldSrc .mdl (v10) → JSON + binary (skinned mesh, 9-blend aim poses, gait/shoot/reload/death anims) + PNG
  obj2json.py          weapon .obj → compact JSON
```

### Networking model

The server is authoritative for rounds, HP, pickups, mines and fire zones. Each client simulates its own movement and sends its state 30 times a second. Hits are claimed by the shooter against what the shooter sees (favour-the-shooter), and the server checks them before applying damage: it confirms the weapon was picked up, enforces the fire rate and range, and works out the damage itself. Explosions are claimed by whoever owns the projectile, and the server applies splash damage with wasm line-of-sight checks. Remote players are interpolated about 110 ms behind.

Bot matches run the exact same `Match` class inside the browser. The bot connects to it as a second client and sends the same messages a human would.

## Re-converting assets

```bash
python3 tools/mdl2json.py path/to/arctic.mdl public/assets/players arctic
python3 tools/obj2json.py path/to/ak47.obj public/assets/weapons ak47   # then copy the texture to ak47.png
```

## Note on assets

The player models, weapon models and icons come from the asset pack you supplied, and appear to be Valve (Counter-Strike) and Rockstar (GTA) content. That's fine for private play with friends. Before hosting the game publicly, check whether you have the rights, or swap in your own models: the tools above convert any GoldSrc `.mdl` or `.obj`.
