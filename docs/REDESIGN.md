# UI/UX redesign

Scope: the interface only. The six agents, the rule engine, the frame index, the in-browser detector, shared rooms, voice, the Netlify Functions and every data structure are unchanged. `public/engine/*` and `netlify/functions/*` have no diff. The 155 tests pass before and after.

![Overview](screen-overview.png)

## What changed

| Before | After |
|---|---|
| Dark blue gradient hero, marketing-style page, pill buttons | Light, flat, one token-based stylesheet (`public/styles.css`, about 39 KB, replacing about 31 KB of layered legacy CSS) |
| Top bar with six tabs | **Fixed left sidebar**, nine pages, rectangular items, coloured active state, count badge on Security Alerts |
| Everything on six views | Nine pages, each with one job (table below) |
| Onest font | Manrope, self-hosted (`public/fonts/manrope.woff2`, SIL OFL 1.1) |
| Oval and pill buttons, chips, toggles, badges | None. Buttons and chips use 6 px corners, badges 4 px, cards 8 px. The only circles left are two 9-10 px status dots |

## Pages

| Sidebar item | Built from | Notes |
|---|---|---|
| Overview | old Overview | Welcome, monitoring status, date and time, four quick actions, five stat cards, "Needs attention" list, scenario library |
| Live Monitoring | old Live | Camera is the focus (boxes, detected-object chips, drone, time, altitude, battery, Alert or Clear). Side column: map, recent detections, active alerts, agent activity. Timeline and the detector card are unchanged in behaviour |
| Drone Fleet | old Fleet | Card per drone: status, battery bar, altitude, location, mission, patrol route, last picture. Coverage and mission log below |
| Security Alerts | alert list that used to sit on Overview | Card per alert: severity (text and colour), time, location, drone, rule score, evidence image, verification status, recommended action, full lifecycle. Open and Closed tabs, severity filter |
| Footage Intelligence | old Footage plus the Ask box from Intelligence | Ask by text or voice, search, filters, grid or list, shots grouped by flight with a timeline heading |
| Common Points | old Intelligence minus Ask | Frames two drones share, visitors, event log |
| AI Agent Activity | old Agents plus the crew strip from Live | Six-step workflow with arrows, then one card per agent: task, input, output, processing time, JSON. Real-or-simulated and detector-measured tables |
| Shift Reports | the report dialog | Now a page. Print or save as PDF, download data |
| Settings | rules (from Agents), team (from Fleet) | Alert rules, team and sharing, voice, scenario reset, footage credits |

## Design tokens

Defined once in `:root`. Colours come from the brief. Three were not in it and had to be added.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#F7F8FC` | page |
| `--surface` | `#FFFFFF` | sidebar, cards |
| `--primary` | `#315E91` | primary buttons, active nav, links |
| `--sky` / `--green` / `--yellow` / `--coral` | `#6CA6D9` / `#55B99A` / `#F2B85B` / `#E87979` | status, stat cards, illustrations |
| `--ink` / `--dim` / `--line` | `#27364B` / `#718096` / `#E5EAF1` | text, secondary text, borders |
| `--orange` (added) | `#E8924A` | the **High** severity the brief asks for but gives no colour |
| `--dim2` (added) | `#5B6B82` | small secondary text, see below |
| `*-d` and `*-l` tints (added) | e.g. `--green-d` `#1D6B54`, `--green-l` `#E3F4EE` | dark text and light fill for badges and buttons |

Severity: Low blue, Medium yellow, High orange, Critical coral. Always with the word, never colour alone.

## Components

Buttons (`.btn`, `.primary`, `.success`, `.danger`, `.sm`, `.icon`), badges (`.sevb`, `.vf`, `.st`, `.tag`), cards (`.card`), stat cards (`.stat`), alert cards (`.al`), drone cards (`.dr`), agent nodes (`.node`) and agent cards (`.tc2`), frame cards (`.fr`), sidebar (`.side`, `.nav-item`), tables, dialogs, segmented control (`.seg`), chips, toggle (`.sw`). The icon and illustration set is an inline SVG sprite in `index.html`: nine nav icons, drone, radar, shield, camera, pin, and six agent illustrations (flat fills, 2 px ink outline, one palette). No stock images.

## Where this differs from the brief, and why

- **Secondary text `#718096` is 4.0:1 on white**, below the 4.5:1 for small text. It is used for icons only. Small secondary text uses `#5B6B82` (5.4:1). Every text and background pair in the stylesheet was computed; the lowest is 4.95:1.
- **Drone identity colours** are a UI palette in `main.js` (`PAL`), darkened so white initials pass 4.5:1. The engine's own colour list is untouched.
- **"Charging" is inferred.** The recording has no charger signal. A drone shown "Charging" is docked with under a full battery at its last flight; the badge says so on hover. Offline means it has not started its first flight at this point in the replay. Idle is docked at full battery.
- **Processing time per agent is mostly not measured.** The rules run for all six agents together inside `build()`. The card shows that total, averaged per frame (about 0.04 ms). When the live detector has run on the frame, the Detector card shows its measured model time. When the optional AI crew has run, each card shows its measured call time. Nothing is invented.
- **"Monitoring status"** says it is replaying a recorded night. The date and time in the header are the browser's clock, not the footage's.
- **Overview "Active Drones"** means a drone that flew within the last 20 minutes of the replay clock, as the old "Flying now" did.
- **No dark surfaces except two small overlays** on the video (the time and drone label, the timestamp chip on frame cards), which need contrast against arbitrary footage.

## Verified

- `npm test`: 155 passing, 0 failing.
- Headless Chrome click-through of every page and flow, 47 checks, 0 failing: all nine nav items and hashes, scenario run and reset, Why drawer, severity filter, false positive with reason, closed tab, reopen, acknowledge, play, pause, step, speed, restart, timeline seek, in-browser detector run, search, filter, list and grid, frame jump, ask by text and by prompt chip, show path, trust, add and remove drone, agent workflow and cards, report, print handler, rule toggle, credits, invite dialog, top-bar Ask focus.
- Screenshots at 1440, 1024, 768 and 390 px for all nine pages: no console errors, no horizontal overflow. Mobile drawer opens, and closes on navigation, Escape and the backdrop.

## Not verified

- **The deployed site.** Nothing was deployed or pushed from here. The sandbox could not reach the Netlify URL.
- **Real browsers other than headless Chrome**, and real touch devices.
- **Voice input and speech output** in a browser with audio: the buttons render and toggle, nothing was heard.
- **A screen reader.** Landmarks, labels, `aria-current` on the active page and keyboard order are in place; none of it was tested with assistive technology.
