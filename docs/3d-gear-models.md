# 3D equipment and loose items

The client has separate paths for a wearable on a character and the same art lying on the ground. A ground item may also be placed on a shelf, a table or a building tile. Coverage is measured independently of inventory icons and paperdoll sprites.

## Running the checks

From the repository root, with the game data extracted locally into `apps/client/public/assets` and dependencies installed, run the following commands.

```sh
node tools/audit/diorama-silhouettes.mjs
node tools/audit/diorama-items.mjs
node tools/audit/diorama-collection.mjs
node tools/audit/diorama-collection.mjs --extended
node tools/audit/diorama-items.mjs --gallery collection feast aquarium miniatures
```

The gallery uses an offline browser scene. The four `drops-*.png` images and machine-readable collection reports are written under `artifacts/diorama/`. The silhouette report lives in `artifacts/sculpt/coverage.json`. No shard login is needed.

These figures describe the earlier 3D geometry audit. Rerun the collection checks after a catalogue refresh. The [ServUO item audit](admin/item-studio.md#verify-a-servuo-refresh) measures 2D artwork separately.

| Check | Input in the audited build | Result |
| --- | --- | --- |
| Wearables | 1,220 wearable art IDs | Checked separately on a character |
| Basic ground items | 514 definitions, 468 distinct art IDs | 468 with geometry |
| Collection | Basic items, 5,839 item-type aliases, 1,406 script registrations including flip IDs and the wearable list | 3,236 renderable art IDs |
| Extended collection | Collection plus explicit numeric `itemId` and `artId` fields in vendor, reward, loot, game, decoration and sign data | 5,088 renderable art IDs |

These sets overlap. The extended total includes the basic and standard sets. Of the 5,096 distinct IDs in the extended input, eight represent technical data. These include ID zero, no-draw art, two transparent placement tiles and the transparent dark source. The light source still contributes its visual effect.

## Reading the reports

The dye checks exercise a separate property. In the local catalog, switching colors changed the geometry's RGB values for all 1,220 wearable IDs in the equipped and dropped views, including all 403 hand-held graphics tested in first person. These checks do not grade each outfit visually. Partial hues on imported hand and ground art preserve chromatic accents. See the [interactive preview instructions](3d-model-coverage.md#inspect-dyes-in-game).

The collection audit builds a local scene for each art ID. It samples it through the client, runs the building, surface and object passes and measures the generated mesh both next to the camera and 20 tiles away. The extended result is `collection-extended-coverage.json`. Field `allIds` is the union of unresolved IDs across both distances. The process exits unsuccessfully if the union is nonempty.

- `reliefs` records objects sent to the sprite relief path.
- `missing` records objects without geometry or a separately rendered moving part.
- `invalid` records truncated or non-finite meshes.
- `unmatched` checks the new model mappings for geometry and the serial used to pick the object in the full scene.
- `noSerial` is a separate diagnostic for older surfaces and structures drawn without an independent pick ID. A successful mesh check does not imply that every structural piece has its own click target.

The extended pass found 971 previously missing or relief-only art IDs across both distances. The collection now routes 973 IDs through model recipes, including two corrections for an acorn and a burger previously classified as other food. All these mappings retained a pickable serial in the isolated scenes. The measured maximum for any of the new paths was 432 triangles nearby and 184 at distance.

## Adding art

1. Reproduce the gap with the audit. Check the original TileData label, orientation, dimensions and whether the same number is used by a static or an interactive item.
2. Add the art number and its normalized TileData label to `diorama-collection-ids.js`. Use the script-only list for shared IDs whose map version should keep its own path. For a blank label, require a matching local catalogue and metadata signature. Unrecognized art must remain eligible for another model or the shard's own fallback.
3. Reuse an existing procedural model or add one to the market, life, town or curios module. The district renderer supplies shared map models and aliases. The near mesh may use rounded surfaces and accents. Keep the distant outline cheap and never replace the object's serial.
4. Add a representative case to `apps/client/test/diorama-collection.test.js`. Check the appearance in the gallery, then repeat the two distance checks.

The counts describe local graphic IDs. Directional variants and matching item families can share geometry. This audit cannot verify the artistic fidelity of every variation, all runtime-generated IDs, multiplayer behavior, or a foreign shard's custom graphics. Neither the network protocol nor the source graphics need modification.
