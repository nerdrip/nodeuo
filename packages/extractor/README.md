# NodeUO asset extractor

Run these commands from the repository root after [installing the workspace dependencies](../../README.md#run-locally). Point `--src` at a local Ultima Online Classic installation containing the MUL and UOP files.

```powershell
pnpm extract --src "C:\Program Files (x86)\Electronic Arts\Ultima Online Classic"
```

The default pass writes client assets to `apps/client/public/assets/` and updates the service worker cache version. Use `--out <directory>` for a separate output tree. Use `--only "tiledata,anim"` to refresh specific steps. ServUO content imports are opt-in and separate from the default asset pass.

### Refresh existing houses and boats

If your assets predate 1.6.0, run `pnpm extract --src "<UO directory>" --only multi` once.
This rebuilds `multi.json` with the [correct component boundaries](../../docs/architecture/multis-housing-boats.md#refreshing-an-extracted-catalogue)
for UOP and MUL files. Restart the shard and reload the client after updating the catalogue.

## Verify Classic data

Use the Classic client with `artLegacyMUL.uop`, `gumpartLegacyMUL.uop`, `hues.mul`, `tiledata.mul`, `anim.mul` and `anim.idx`. At least one map must have matching statics. For example, facet 0 needs `map0LegacyMUL.uop` or `map0.mul` plus `staidx0.mul` and `statics0.mul`.

Run `node packages/extractor/classic-ready.mjs` from the repository root. Append the output directory if you used `--out`. The command exits silently on success. It checks core manifests, referenced PNGs and mobile shards, and map and statics files. It does not decode every frame or require optional KTX2 textures, Originals or a ServUO checkout.

An interrupted full run leaves `.extract-in-progress` in the output directory. Repeat the full extraction into that directory. A partial `--only` refresh leaves the marker in place. With `UO_SRC` set to the game directory, both `run-all` launchers retry a full extraction when the check fails and stop if the result is still incomplete.

## Mobile animations

The `anim` step publishes the mobile atlas and derives compact Classic sheets for idle poses, movement and combat. Keep the native PNG pages, body shards and `mobiles-atlas-index.json` together. The client also uses the native frames for actions outside the compact set. [KTX2 encoding](ktx2-readme.md) is optional.

Before replacing an older atlas used by a private Originals installation, follow the [mobile key migration](../../README.md#upgrade-an-existing-mobile-atlas) while the matching old files are still available.

| Task | Command |
| --- | --- |
| Refresh mobile animations from the game files | `pnpm extract --src "$env:UO_SRC" --only anim` |
| Rebuild compact sheets from the published atlas | `pnpm extract:classic-poses` |
| Build compact sheets in a separate extracted asset tree | `node packages/extractor/classic-poses.js <directory>` |
| Audit the installed native mobile atlas and equipment | `node tools/audit/mobile-appearance.mjs --items --verify` |

The [pose publisher](classic-poses.js) validates the atlas revision and reuses a matching, verified publication. It updates `classic-poses/current.json` after writing the hashed sheets and metadata. A missing or unsupported atlas index skips this standalone step. Run the `anim` extraction first if the index is missing. The client build runs the publisher before Vite reads the marker.

## Optional Originals library

The private library lives at `apps/client/public/custom/nodeuo-originals/`. Keep its published files separate from the standard extraction. To inspect an installation without writing to it, run `pnpm originals:check --required`. Add `--expect <index-sha256>` to pin the index, `--json` for machine-readable results or `--full` to check every PNG referenced by the supported manifests.

The [Wardrobe v2 guide](../../docs/architecture/originals-characters.md) covers the separate `characterSets` manifests, their source sheets and verification. The base library checker does not follow those entries. Keep private source art in `.sources/` outside player downloads.

For an older Traveller v1 pack, `node tools/content/originals-traveller.mjs`
previews the original body 400 atlas from `.sources/characters/traveller-v1/source/`.
Publishing that atlas replaces the body 400 entry. Use the Wardrobe v2
publisher for packs with all six bodies.

The offline [creature material helpers](../../tools/content/originals-creature-materials.mjs)
apply a consistent palette and lighting to frames of the same creature.
The [foliage tool](../../tools/content/originals-foliage.mjs) prepares
selected woodland art for review. Neither runs during normal extraction.

For a guarded repaint with [the recipe importer](nodeuo-originals.mjs), set `exactPng` to `true`, give the tile a single target and set `expectedFile` to the current published PNG URL. The importer rejects a stale target and preserves its existing `dyeMode` in both single-index and sharded libraries.

Run the package tests with `pnpm --filter @uo/extractor test`. The [Wardrobe tests](test/originals-wardrobe-motion.test.mjs) include extra pose checks when the optional character pack is installed.
