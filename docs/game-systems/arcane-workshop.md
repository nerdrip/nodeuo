# Arcane Codex and Architect’s table

These tools use the existing NodeUO spell and housing capabilities. The standard housing editor and the underlying Ultima Online packet formats remain available. On a shard without the extended workshop, use its normal building interface.

## Test a spell before publication

1. Open a carried **Arcane Schema Codex** and choose a pattern. **Signal flare** is a starting pattern. **Field aid** demonstrates a conditional branch once the required research and effects are unlocked.
2. Connect the graph and press **Apply block** after editing each block. Select **Trace & cost**. The server verifies the authoring session, carried book, graph, ownership and progression. This check grants no XP and writes no draft.
3. Switch a gate between **Yes** and **No** in the trace. The display shows the assumed route and time after casting. A merge waits for the longest active delay. Actual casting evaluates conditions on the shard. The server prices the complete footprint, including both branches.
4. Review the minimum mana, combined cast and recovery time, rank, Inscription and materials for one scroll. **Meet minimums** raises insufficient mana and cooldown in your local graph. It leaves larger values alone. **Keep school** records the optional school name without adjusting costs.
5. Give your school a name, such as *Order of the Lantern*. Save the graph or choose **Validate & publish**. The name groups learned and authored editions in the Codex. It carries no extra skill or permission. Changing a published edition keeps existing scrolls tied to their original terms.
6. Use **Scribe scroll** in the book. Drag the written scroll onto the Codex to learn it, or enter a fixed gold price and choose **Select item to sell**. Target the intended scroll carefully. The shard’s auction flow lists the targeted item and charges its normal fee.

In **House magic**, choose a rule and use the hourly strip in **Test this rule**. Select the observer, distance, seal and signal state where available. Highlighted hours show the selected rule’s projected effect using the current moon phase. **Bind to house** still requires ownership, valid targets, a matching revision and all other server checks.

## Study a building before committing it

1. Stand on a customizable foundation, start editing with `[house customize` and choose **Architect**.
2. Use **Plan** or **Isometric** to select a rectangle, or press Shift with the arrow keys to extend it. Choose **Room** and one of the material sets supplied by the shard catalogue. The sets appear only when all four materials are available.
3. Choose **Preview**, then **3D model**. Drag or use arrow keys to orbit. **Cut above** hides levels over the selected storey. This lightweight orthographic model uses the server’s actual layout, roof elevations and approximate material colours. **Plan** and **All floors** show access checks and the lighting study. Inspect the finished building in the full 3D world for final art.
4. Choose **Apply to draft**. Select the room and use **Copy room** or **Move / rotate** to turn or mirror a group. Choose a destination floor and offset. Check whether **Include roof** is appropriate. A preview makes no world change. Each applied group is one **Undo** step. The server rejects stale undo and redo requests. Use **Reload** if another edit changed the revision.
5. Commit through the workshop when ready. To trade, save a named design in the workshop. Under **Architect’s exchange**, choose **Sign plan** and target a blank scroll. Set the fixed GP price, choose **Select design to sell** and target the signed design. The existing exchange handles fees, ownership and delivery. A buyer can use `[letter study Atrium` in their own house.

Run `node apps/client/scripts/smoke-arcane-book.mjs` and `node apps/client/scripts/smoke-house-workshop.mjs` from the repository root for isolated browser checks. Set `BROWSER_CHANNEL=msedge` when testing with installed Edge.
