# The Fall of Minoc

This is a cooperative GM Land exercise on the Trammel map. The people, iron market, reports and rewards belong to the separate test world. A regular shard has the [frontier simulation](../living-frontier.md) and the Herald. It cannot start this siege through the lab command.

## Play a round

1. Launch [GM Land](../admin/gm-land.md) as a GM or Admin. Create a character and prepare it before the fight. A fresh character is vulnerable to three coordinated raiders. Open `[gmland` and choose **Character** to adjust your test stats. Select **Field kit** for supplies.
2. In `[gmland`, choose **Challenges → The Fall of Minoc** or type `[gmland minoc`. Select **Start the raid**. The first player goes to the mine. Other connected players, including testers, use `[gmland minoc join`. The timer is ten real minutes, including time away.
3. Clear the shaft northeast of Mara. An orc, a scout and an orcish mage attack. Only the deaths of those three raiders count. Reopen `[gmland minoc` for progress, time left and current iron levy.
4. After the last death, stand beside the ore at **2575, 478, 0**. Double-click the shipment or type `[gmland minoc load`. A single character is responsible for it. The shipment is tracked by the server, takes no bag slot and cannot be sold or duplicated. Dying, disconnecting or leaving the mine area releases it back to the vein.
5. Take the shipment to **Mara at 2563, 488, 0**. Double-click her or use `[gmland minoc deliver`. Leave a free slot and one stone of capacity for a commemorative ring. The carrier receives one seal. The iron road reopens for everyone.
6. Watch the field forge at **2561, 487, 0**. If the order was still open, the coals brighten and Mara starts hammering. Mara and the workshop remain for thirty seconds after the hand-in. An earlier delivery that already reopened the road does not trigger a second lighting sequence.
7. Read `[herald` for the outcome. A follow-up appears at the next in-game dawn. A GM can end the exercise and remove its remaining actors and supply order with `[gmland minoc stop`. The newspaper, past rewards and ordinary loot already dropped are kept. Use a GM Land checkpoint to reset the entire test world.

**Alternative route.** Iron trades in Minoc, Britain and Green Acres initially add up to 20 percentage points to the shortage price and halve restock speed. Deliver ingots to a participating smith using `[townlife` or finish an iron caravan to Minoc. Each accepted unit reduces the remaining levy by one point. Twenty units reopen trade even during the fight. A failed defense leaves the order active until relieved or until 30 real minutes from the original attack. The ordinary stock modifier still applies.

## The Britannian Herald

Type `[herald` to read dispatches. Select **Read** beside a headline to see the full report. Simultaneous regional reports of the same event are grouped. Timestamps use UTC.

Choose **Write**, enter a short public notice (5–52 characters), then choose **Trade**, **Help wanted**, **Bounty** or **Guild**. Notices are public and signed, including guild recruitment. These are advertisements only. The newspaper never transfers gold, grants rights or completes a bounty. Each character has one notice for up to 24 real hours. Posting again after five minutes replaces it. The board holds 80 active notices. Authors and GMs can remove a notice. The separate `[gazette` command still produces the existing print edition.

## Views and verification

In 2D the renderer checks for a cave floor under real land before cutting away a mountain. Move back outside to see the surface return. Press **F8** to switch between 2D and first person, **T** for the shoulder camera and **H** for the chrome. See the [2D controls](../2d-enhanced.md) and [3D field guide](../diorama.md).

Use **Field → Enhanced**, full field weather and the cinematic atmosphere profile for outdoor details. Try the Minoc shore after rain, trees on the road and glass near sunset. Under load or with reduced motion, presentation can scale down while the character, light level and server rules remain unchanged. Combat labels use explicit critical, resistance and bleeding results when available. External servers can still send standard damage, animation and projectile packets.

From the repository root, with the local map, artwork and Edge installed, run the disposable browser exercise on each available graphics pack.

```sh
node tools/audit/enhanced-2d-browser.mjs --minoc --camera
node tools/audit/enhanced-2d-browser.mjs --minoc --camera --originals
```

This signs into a new GM Land, checks the selected artwork and cave cut, posts a notice, targets each raider with the GM kill command, uses the shipment and Mara through normal requests, checks the headline and returns outside. It uses GM travel and elevated stats to keep the run repeatable. It does not evaluate normal combat balance.

The exercise checks eight ground picks across the shaft and surface, the hammer emitter and the cold and lit firebox. Compare `forge-cold.png`, `forge-lit.png` and the first-person `forge-eyes.png` in `artifacts/fall-of-minoc/<pack>/`. Skip `--camera` for 2D only. Screenshots and reports stay outside Git.
