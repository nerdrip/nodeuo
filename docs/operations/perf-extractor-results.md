# Classic pose extraction

The [publisher](../../packages/extractor/classic-poses.js) now reads the body shards once to plan idle, movement and combat layouts. It decodes the combined frame bounds for each native PNG, writes each finished sheet as soon as its final source arrives and retains only its metadata. The manifest still follows the original layout order.

## Reproduce

```sh
node tools/audit/classic-poses.mjs --compare=b146bdb
pnpm --dir packages/extractor test
```

The [audit](../../tools/audit/classic-poses.mjs) copies the atlas index, source PNGs and body shards from `apps/client/public/assets` or a directory supplied as a positional argument. It runs each publication in a fresh Node process with a disposable destination. The optional comparison runs the two packing modules from the specified trusted Git revision with the same dependencies. Omit the flag to check the current implementation alone.

## Full local atlas

Windows 11 Pro, Intel Core i9-13900F, Node 24.18.0, Sharp 0.35.5 and libvips 8.18.7. The atlas contained 209 native PNGs and 25 body shards. Only 83 PNGs and 19 shards supplied these poses. Elapsed and process CPU times cover publication. Peak RSS uses the child process high-water mark. Copying inputs and independently verifying outputs run in the parent.

The first pair measured the checkout before and after the edit. The repeat used the comparison command above. Each empty destination required **61.4% fewer decodes** with the shared plan. Elapsed time fell 27–47%, CPU time 23–40% and peak RSS 5–8% across the two pairs. The host was shared and the filesystem cache stayed enabled.

| Run | Publication | PNG decodes | Shard reads | Elapsed (s) | CPU (s) | Peak RSS (MiB) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| First | Reference, empty | 215 | 57 | 76.908 | 95.656 | 650.2 |
| First | Shared plan, empty | 83 | 19 | 55.822 | 73.250 | 599.5 |
| First | Shared plan, reuse | 0 | 0 | 2.956 | 2.781 | 90.6 |
| First | Shared plan, one PNG removed | 83 | 19 | 57.656 | 76.407 | 609.2 |
| Repeat | Reference, empty | 215 | 57 | 67.985 | 83.001 | 644.0 |
| Repeat | Shared plan, empty | 83 | 19 | 36.040 | 49.844 | 610.1 |
| Repeat | Shared plan, reuse | 0 | 0 | 3.454 | 2.671 | 79.7 |
| Repeat | Shared plan, one PNG removed | 83 | 19 | 68.547 | 80.594 | 600.1 |

Both versions produced 6 idle, 1,035 movement and 3,341 combat sheets. Some sheets share a file. All 5,057 inventory entries passed SHA-256 verification, including 4,377 distinct PNGs. The marker bytes and raw pixels matched. The repair rebuilt the complete set and restored the original inventory. All 71 extractor tests passed.

| SHA-256 input | Digest |
| --- | --- |
| Atlas source excluding KTX2 | `fb55d60e1fb57651c380a0dc528912121c15f6484c75d9e023c0becbf251edcf` |
| `current.json` | `d2a1ba61f05938bef15fc29d93641a4b47165eafca4d0aba7b8564307c998b84` |
| File inventory | `d759d43ff98c1977df08b308ed02b4916dd012e3bd1171871d0a402755edbe52` |
| Dimensions and RGBA bytes in filename order | `65e1b7757893bf2f443e141cb222eea96fd4c79c7890465e93f23c361a1806ec` |
