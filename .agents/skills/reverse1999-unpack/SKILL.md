---
name: reverse1999-unpack
description: >-
  Read-only unpacking & localhash incremental update workflow for Reverse: 1999
  (com.shenlan.m.reverse1999) Android UnityFS AssetBundles.
  Use whenever updating to a new game version via localhash diff, unpacking
  CGs/backgrounds (singlebg/storybg, singlebg, singlebg_lang, etc.) into a
  layout matching myssal/Reverse-1999-CN-Asset without modifying source files.
---

# Reverse: 1999 AssetBundle Unpacking & Incremental Update Skill

## Repository & Data Convention
- **Code (tracked in `resource/.git`)**: `resource/unpack_r1999.py` (single source of truth, alongside `sync_upstream.py`, `compress_bg.py`, `upload.py`).
- **Data (ignored by `resource/.gitignore`)**:
  - `resource/Unpack/` — raw game files copied from phone (strictly **read-only**, never modify or delete).
  - `resource/Unpacked/` — extracted PNGs + `bundle_index.json` + `bundle_meta.json` + `changed_bundles.txt`.

## Format Facts (Verified on Unity 2022.3.62f2 CN Client)
- Hot-update bundles: `com.shenlan.m.reverse1999/files/ResLib/Android/bundles/*.dat`
- Index hash file: `com.shenlan.m.reverse1999/files/ResLib/Android/localhash` (JSON mapping `"bundles/<md5>.dat": "<content_md5>"`)
- **Obfuscation**: Standard `UnityFS\x00` with **1–8 random prefix bytes** prepended before `UnityFS\x00` (no payload XOR).
- **DLC Path Merging**: Story CGs/backgrounds for newer/DLC chapters (e.g. 4.2, past events) live under `assets/zresourceslib/modules/dlc_share/singlebg/storybg/...` (and occasionally `assets/zresourceslib/modules/<mod>/ui/singlebg/storybg/...`). `unpack_r1999.py` automatically merges them into `singlebg/storybg/...` to match `myssal/Reverse-1999-CN-Asset`.
- **Dependencies**: `UnityPy`, `Pillow`, `astc-encoder-py`, `texture2ddecoder`, `etcpak`, `lz4`.

## Workflow for Future Game Updates (Integrated with `tools/workflow.py`)

No need to re-copy 25 GB or delete old files on game updates! Simply connect the phone via USB and run:

```powershell
# Full Stage-1 workflow (ADB incremental pull -> unplug notice -> unpack -> sync singlebg -> compress -> index -> tone)
python tools/workflow.py prepare

# Dry-run preview without modifying any files
python tools/workflow.py prepare --dry-run
```

### Underlying `resource/unpack_r1999.py` Commands
1. **ADB incremental pull** (compares phone `localhash` vs local, pulls only added/modified `.dat`, updates `localhash` atomically, prints silent unplug notice):
   ```powershell
   python resource/unpack_r1999.py --adb-pull
   ```
   *(Use `--adb-diff` for read-only diff only.)*
2. **Incremental scan + extract + safe sync to `resource/singlebg/`** (respects `.syncignore`, never deletes old images, halts on encryption/header changes):
   ```powershell
   python resource/unpack_r1999.py --scan --extract --sync-singlebg --filter singlebg/storybg
   ```

## Full / On-Demand Extraction Examples
```powershell
# Extract a specific category using existing bundle_index.json
python resource/unpack_r1999.py --extract --filter singlebg/storybg
python resource/unpack_r1999.py --extract --filter singlebg
python resource/unpack_r1999.py --extract --filter singlebg_lang
python resource/unpack_r1999.py --extract --filter all

# Force full rescan of all bundles (only needed on fresh machine/environment)
python resource/unpack_r1999.py --full-scan
```
