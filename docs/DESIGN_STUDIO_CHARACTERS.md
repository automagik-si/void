# Beings in Void

Design Studio · v1 proposal · Desktop 2.5D and Meta Quest 2 WebXR

**Give each Being weight and a direction of attention.** Imagine walking up to the two figures in UX Dogfood. One has its chin tucked toward the desk. The other has turned to meet you. You should know which one needs you before you read a word.

## Why the current cast feels pasted on

In the 1683 × 1409 Sand capture (`/tmp/void-current-25d.png`), the most convincing solid object is the **rim**. The mint hexagon and coral star occupy about half the diameter of their medallions. The dashed edge, white “Livre” pill and heavy shadow have more visual authority than either face. At a squint the office contains two buttons above four more buttons.

Look beneath the star. A little dark dash belongs to the sprite, a broad shadow belongs to the badge and a pale oval belongs to the desk. None tells me where the star touches the floor. The room recedes in perspective while every portrait faces the glass. The owls, pixel creatures and the human operator’s initial also disagree on scale, material and light. Removing the dashes alone leaves the same problem.

Quest breaks recognition again. In [the XR scene](../web/xr/index.html), the cylinder is 0.34 m tall, centred at 0.22 m. Its bottom floats **5 cm** above the grid. A coloured ring marks the gap. Walking around it reveals nothing about the Being you met on desktop.

## Art direction

Make a family of small, hand-formed clay figures. Give them a broad, slightly flared mantle, a smooth pebble head nestled into the shoulders and two recessed plum eyes. Leave the back plain except for the same folded collar that runs over one shoulder. That fold, the crown profile and the way the head turns should identify a figure even from behind or in silhouette. Keep the clay matte, with a broad warm highlight on the upper right and cool shade under the chin. No black contour, shine, glow or printed face panel.

Use the softness of [Automagik’s clay](../../arca/docs/brand/README.md) and the restrained accents of [Void](DESIGN_SYSTEM.md). These are original world figures. Preserve the chosen pet artwork in Hood, chat and profile views. Never use a pet as a mark, redraw the triskle or restyle Genie. If Genie appears in a profile, use the approved full-body asset intact.

## First build

Start with the **two UX Dogfood seats and the human operator** in the reference framing. One body, one head joint, three profiles. Give everyone else the plain profile until more are authored. Keep the room, camera, navigation, desk actions and Being cards intact.

| Part | Desktop at 1× | Quest 2 |
| --- | --- | --- |
| Whole figure | 64 px high, 42 px across the hem. Origin at bottom centre. | 0.40 m high, 0.26 m wide. Origin at the foot of the mesh. |
| Mantle | 38 px high, 28 px at shoulders, 42 px at the flat hem. Round the corners. | Revolve the same profile with 16 sides. Flatten the base and soften the shoulder. |
| Head | 34 × 30 px, sunk 4 px into the mantle. Eyes 3 × 4 px, 11 px apart, just below centre. | Squashed sphere with small inset eyes on the front. Pivot at the collar. Give the crown real depth. |
| Finish | Two soft gradients per figure. Fixed key from upper right. | Use the existing hemisphere and directional lights. Roughness 0.9, metalness 0. Reuse geometry and materials. |
| Contact | One feathered 46 × 14 px ellipse, darkest directly under the hem, fading to clear at the edge. Start at 24% plum on Sand. | One shared soft shadow texture on a 0.29 × 0.09 m floor plane, 1 mm above the grid. No halo or live shadow maps. |

**Identity stays constant across states and themes.** Use the existing `kind` and `pet` fields in both renderers. Start with these clay samples and check them on Sand and Night.

| Profile | Silhouette and clay |
| --- | --- |
| `codex` | Broad, softly squared crown, low left collar fold, sage `#789987`. Keep the broad shoulders of the green hexagon. |
| `claude` | Two blunt crown folds cut a shallow valley, high right collar fold, terracotta `#C17F64`. Keep the star’s rhythm in the outline. |
| Human | Taller oval crown, open collar, dark teal `#39796F` with one narrow mint inner edge. The operator’s initial stays in account UI. |
| Other agents | Round crown, low centred fold, warm stone `#A19484`. Show the exact name and chosen pet on inspection. |

### Feet first

In [Matrix](../web/matrix/matrix.js), treat the interpolated `rp.x, rp.y` as the hem contact point. Split the actor into a floor shadow and an upright body inside the same unpainted hit target. Leave the shadow in the tilted stage plane. Counter-tilt only the body around its bottom centre using the live [camera angles](../web/matrix/spatial-25d.js). Draw nearer feet in front. When moving, lead with the head and lean the shoulders up to 4°. Keep the hem in contact throughout.

Remove the root bob in `stepAvatars`, the 28 px lift and whole-actor drop shadow in [matrix.css](../web/matrix/matrix.css), and the 124 × 40 px desk oval in [office.css](../web/matrix/offices/office.css). Replace the on-floor pet sprite with layered inline SVG. Preserve the pet renderer elsewhere. Below 32 px projected height, keep the crown, lean and clay colour, drop eye animation and collar detail. Never swap in a dot.

In XR, replace the cylinder and ring in `syncActors`. Keep the current X/Z mapping and set the hem at world Y = 0. Share profile dimensions, colours and pose values with desktop. Turn toward a conversation partner in world space. A viewer who walks behind a Being should see its back. No camera-facing planes for bodies, per-Being lights or head-locked labels.

### Posture carries state

| Signal | What you see | Explicit wording |
| --- | --- | --- |
| Idle · `idle` or `done` | Relaxed head, slight turn toward the room. One slow blink every 6–10 s, staggered by actor. | Livre |
| Working · `working` | Chin dips 14° toward the desk. Hold the angle. A 3° glance to one side every 5 s is enough. | Trabalhando |
| Needs you · `blocked` | Turn toward the viewer once, lift chin 10° and open the collar to reveal a thin antique gold `#D9B45A` seam. Hold until cleared. | Precisa de você |
| Speaking · new message | Turn to the listener and give one 5° nod over 600 ms. Briefly reveal cyan `#6AD2F8` inside the collar. Settle by 1.2 s. | Falando |

Use Matrix’s `activityOf` and the same seat matching and 8 s expiry in XR. XR currently refreshes the world on events and needs to consume `activity` seats explicitly. Stale or unmatched seats go still with **Sem sinal**. Keep **Erro** distinct. Humans and agents without seats get no terminal status.

Speaking is a gesture over the current pose. Trigger once per new, visible, unassisted message ID, never on history replay or for the 24 s balloon lifetime. Keep the gold seam and blocked stance if interrupted. A text message earns one nod, never simulated lip sync. With reduced motion, snap to the held poses, omit blinks and nods, and retain the words.

### Keep interaction, lose the stickers

No painted discs, countdown rings, progress arcs, overhead pills, orbiting controls, dust or speech cards on the floor. Keep `.actor-ring` as a transparent keyboard target with at least 44 × 44 screen pixels where space allows. Retain Enter, Space, Escape and a visible 3 px `--st-ring` focus outline with 3 px offset on keyboard focus only. Keep chat and terminal at the desk. Move the other actions into a selectable detail panel.

Use the existing [character sheet](../web/matrix/pet-studio-void.js) on hover or focus for name, activity, session time and measured progress. Keep the accessible name current. Put urgent text such as “Alex · Precisa de você” in the room UI even without hover. In Quest, put names and states in the existing feed panel. Keep conversation text in chat. No status dots, and no state depends on colour alone.

## Sign-off

1. Recreate the reference framing on Sand and Night. Hide the UI and desaturate the view. Can you pick out the human operator and tell which seat is working and which needs you?
2. Pan, zoom, tilt and walk across a deck. The shadow must stay under the hem. No second oval, bobbing base, covered room title or lost desk action.
3. Send one message while blocked, then let activity expire. Expect one gesture, uninterrupted attention, then **Sem sinal**. Repeat with reduced motion and keyboard only.
4. On Quest 2, walk a half-circle around the same three figures at 1–2 m. Check the profiles, backs, floor contact and state transitions in both eyes. Treat this as a device check still to run.
