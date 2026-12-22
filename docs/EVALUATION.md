# Thermal detection evaluation

What was measured, what was not, and what to do next. Everything here is reproducible with `node scripts/eval-thermal.mjs <model.onnx> ...` and is stored in `public/models/thermal-eval.json` (72 rows plus per-image detail, confusion matrices and false-positive / false-negative lists).

## The problem

The shipped YOLOX-tiny (COCO-trained, 416 px) found **2 of 31 people (6% recall, 50% precision)** on the 20 night thermal stills that came with the project. The earlier README quoted 11% precision for people and vehicles together; this report separates the classes.

## Ground truth, and why it is small

The 20 stills are HIT-UAV frames with human boxes: **31 Person and 3 Car**. That is all there is. Consequences:

- Person numbers are indicative, not a benchmark. One missed group frame moves recall by 10 points.
- **Vehicle numbers carry no information** (3 boxes). They are printed so nobody assumes they were skipped. Do not quote them.
- Day clips have no human labels. They are compared with stored YOLOX-s boxes, which measures agreement, not accuracy.

## What was tried (threshold 0.3, IoU 0.3, person class)

| Model | Size | ms/img | Variant | Person P | Person R | Person F1 | Vehicle P / R (n=3) |
|---|---|---|---|---|---|---|---|
| yolox_tiny | 20.2 MB | 55 | whole picture | 0.50 | 0.06 | 0.11 | 0.00 / 0.00 |
| yolox_tiny | 20.2 MB | 47 | whole picture, inverted | 0.94 | 0.48 | 0.64 | - / 0.00 |
| yolox_tiny | 20.2 MB | 54 | whole picture, contrast stretch | 0.33 | 0.03 | 0.06 | 0.00 / 0.00 |
| yolox_tiny | 20.2 MB | 189 | 2x2 tiles (60%) | 0.43 | 0.19 | 0.27 | 0.00 / 0.00 |
| yolox_tiny | 20.2 MB | 466 | 3x3 tiles (40%) | 0.16 | 0.10 | 0.12 | 0.00 / 0.00 |
| yolox_s | 35.9 MB | 150 | whole picture | 0.41 | 0.23 | 0.29 | - / 0.00 |
| yolox_s | 35.9 MB | 156 | whole picture, inverted | 0.85 | 0.55 | 0.67 | 1.00 / 0.33 |
| yolox_s | 35.9 MB | 149 | whole picture, contrast stretch | 0.27 | 0.10 | 0.14 | - / 0.00 |
| yolox_s | 35.9 MB | 596 | 2x2 tiles (60%) | 0.17 | 0.13 | 0.15 | 0.00 / 0.00 |
| yolox_s | 35.9 MB | 1348 | 3x3 tiles (40%) | 0.17 | 0.13 | 0.15 | - / 0.00 |
| yolox_m | 101.3 MB | 314 | whole picture | 0.44 | 0.13 | 0.20 | 0.50 / 0.33 |
| yolox_m | 101.3 MB | 359 | whole picture, inverted | 0.80 | 0.26 | 0.39 | 1.00 / 0.33 |
| yolox_m | 101.3 MB | 335 | whole picture, contrast stretch | 0.55 | 0.19 | 0.29 | 0.50 / 0.33 |
| yolox_m | 101.3 MB | 1433 | 2x2 tiles (60%) | 0.12 | 0.06 | 0.08 | 0.00 / 0.00 |
| yolox_m | 101.3 MB | 3657 | 3x3 tiles (40%) | 0.14 | 0.10 | 0.12 | 0.00 / 0.00 |

"Inverted" means the picture's grey levels are flipped before detection. Tiles are overlapping crops run separately and merged. Contrast stretch is a percentile stretch.

## Finding

Inverting grey (thermal) pictures lifts tiny from 6% to **48% recall at 94% precision** (F1 0.11 to 0.64). It costs nothing (no extra inference). Tiling, contrast stretch and bigger models did not beat it; YOLOX-m was worse than tiny once inverted (F1 0.39), which I cannot explain with this sample.

Hypothesis, **not tested**: COCO training data is mostly dark people on lighter ground, while white-hot thermal shows warm people as bright. Inversion restores the polarity the model knows. A thermal-pretrained model would likely do better still.

## What shipped

`public/engine/yolox.js` `applyPolarity()`: if a picture is greyscale (channel spread under 0.5), invert it before detection. The thermal stills measure 0.01 to 0.05; every colour picture measures 2.12 or more (day posters up to 91), so the rule separates them cleanly on this data. Applied in the browser (`public/js/detector.js`) and in `scripts/eval-detector.mjs`. The result reports `inverted: true`.

Shipped pipeline on the night stills (tiny, 0.3):

| | Matched | Missed | Spurious |
|---|---|---|---|
| Person (31 labelled) | 15 | 16 | 1 |
| Car (3 labelled) | 0 | 3 | 0 |

At 0.15: 18 people matched, 13 missed, 5 spurious people plus 2 spurious vehicles (a Truck on `n-lot2`, a Car on `n-lot3`); precision falls to 0.75.

### False negatives (shipped, 0.3)
11 people in the two crowded group frames (`n-group` 3, `n-group2` 8), all 3 cars (seen from 80 m straight above, a few dozen pixels), and 5 small people at `n-gate1` (1), `n-gate2` (2) and `n-fence2` (2).

### False positives (shipped, 0.3)
One: a Person at score 0.496 in `n-group`.

## Caveats you should not skip

1. **The polarity rule was chosen on the same 20 images it is scored on.** That is tuning on the test set. It is consistent per image (tiny better on 6, worse on 1, same on 13; s better on 8, worse on 1), which makes a fluke less likely, but a held-out set is needed before trusting 48%.
2. Colour-palette thermal (iron, rainbow) and black-hot cameras are not covered by the greyscale rule. White-hot greyscale is the only case measured.
3. 31 people is a tiny sample. Treat the confidence interval as wide.
4. Vehicles: unmeasurable here (3 boxes). All were missed.
5. Timing is Node CPU with onnxruntime-node, not a browser. Browser WASM is slower (about 0.25 to 0.5 s per frame for tiny).

## Candidate models and licences

| Candidate | Licence | Tested? |
|---|---|---|
| YOLOX-tiny / s / m (Megvii, COCO) | Apache-2.0 | Yes, above |
| YOLOX-nano | Apache-2.0 | Day clips only (33% day recall); not shipped |
| Thermal-pretrained detectors (e.g. fine-tuned YOLO variants on FLIR / HIT-UAV) | Varies: many YOLOv5/v8 weights are AGPL-3.0, which matters for a hosted product | **No.** Hugging Face is blocked from the sandbox, so none could be downloaded. I will not guess their numbers. |

## Recommended next step, and what it needs

Fine-tune a small detector (YOLOX-tiny keeps the Apache-2.0 licence) on thermal aerial data (HIT-UAV is a public thermal aerial dataset; I quote no image count or licence from memory, so check both before use), then export to ONNX and replace `public/models/yolox_tiny.onnx`. Evaluate on a **held-out** split and on a vehicle class with more than a handful of examples. Needs: a GPU for a few hours, the dataset, and a labelled hold-out. If the model must be larger than about 40 MB, run it server-side (a function with onnxruntime-node; the browser path stays as fallback) because the cold download is the user-visible cost.

YOLOX-s (36 MB) is a legitimate cheaper option: at 0.3 it gains 7 points of recall over tiny at the cost of about 3x inference time. It is measured here but not integrated.


---

# Phase E: held-out validation on an independently labelled thermal set

Everything above this line is the Phase D result on 20 stills, with the polarity rule tuned on the same stills. **Treat it as in-sample.** The section below is the replacement. All numbers are generated by `scripts/eval-heldout.mjs` into `public/models/heldout-eval.json`; nothing is typed by hand.

## Data

| | |
|---|---|
| Dataset | HIT-UAV infrared thermal dataset, CC BY 4.0 (Suo et al.), cloned read-only from GitHub. Not in this repo. |
| Content | 2,898 greyscale 640x512 pictures from drones, labelled Person, Car, Bicycle, OtherVehicle, DontCare. |
| Splits | The dataset's own: train 2,029, **val 290, test 579**. The test split holds 2,611 people, 1,373 cars (Car plus OtherVehicle), 796 bicycles/motorbikes. |
| Train | **Unused.** No model was trained or fine-tuned. The only thing "selected" is a preprocessing rule, and it was selected on val only. |
| Scoring | Class-aware greedy matching, score 0.3, IoU 0.5 (0.3 and the thresholds 0.2 and 0.15 are in the JSON). Detections that sit on a DontCare box are ignored, not counted as false positives. Person, car (COCO car, bus, truck) and bike (bicycle, motorcycle) are scored separately. |
| Reproduce | `git clone --depth 1 <HIT-UAV repo> <dir>`; `npm run eval:manifest -- <dir> <manifests>`; `npm run eval:heldout -- <manifests> public/models/yolox_tiny.onnx <yolox_s.onnx>`; add `TILES=1` for the tiling rows. |

**What "independent" means here, and does not.** The test pictures are not the 20 stills the rule was tuned on, and no rule was chosen on them. But (1) the 20 stills are 800x480 resized crops of HIT-UAV pictures, and I could not locate them inside the dataset (two matching attempts failed), so **up to 20 of the 579 test pictures could be the same scenes**; (2) it is the *same dataset family*, so this says nothing about other thermal cameras. A second, different thermal dataset was **not obtained**: the sandbox reaches GitHub and package registries only, and I did not try other hosts. **No claim of general thermal detection accuracy is made or supportable.**

## Does the shipped input format match the model?

Checked three ways. (1) By reading the code against the ONNX input spec: `images`, float32 [1,3,416,416], BGR channel order, raw values 0 to 255 (no normalisation), grey padding 114, letterbox top-left. This is the official YOLOX demo preprocessing. (2) By a measured ablation (`npm run eval:input`, 60 val pictures with people, tiny): feeding the same pictures in the shipped format finds 40 people (recall 0.091); **dividing by 255 finds 0** (the model does expect 0 to 255); RGB instead of BGR gives the same result on grey pictures, as it must because R = G = B. On a rainbow-palette rendering the shipped format finds none and RGB finds 5 of 439 (1%), which is noise-level. (3) The model's recall on the white-hot test pictures rises from 0.7% to 8.8% when inverted, which would not happen with a broken input pipeline. Result file: `public/models/input-format-ablation.json`.

## Results on the test split (YOLOX-tiny, the model that ships)

| Pipeline | Person precision | Recall | F1 | TP / FP / FN | Car recall | Bike recall |
|---|---|---|---|---|---|---|
| As is, no polarity change | 0.24 | 0.007 | 0.014 | 19 / 59 / 2592 | 0.08 | 0.00 |
| Invert every grey picture (the Phase D rule) | 0.67 | 0.088 | 0.155 | 229 / 113 / 2382 | 0.07 | 0.00 |
| **Both ways**, keep the better reading (2x cost; the Phase E default, experimental) | 0.61 | 0.087 | 0.152 | 227 / 142 / 2384 | 0.11 | 0.00 |
| Tiling 2x2 on the inverted picture (4 model runs) | 0.69 | 0.264 | 0.383 | 690 / 303 / 1921 | 0.13 | 0.00 |
| Tiling 3x3 on the inverted picture (9 model runs) | 0.65 | 0.309 | 0.419 | 807 / 437 / 1804 | 0.07 | 0.00 |
| Synthetic black-hot, with the invert-every-picture rule | 0.24 | 0.007 | 0.014 | 19 / 59 / 2592 | 0.08 | 0.00 |
| Synthetic black-hot, both ways | 0.61 | 0.087 | 0.152 | 227 / 142 / 2384 | 0.11 | 0.00 |
| Synthetic iron palette, nothing done | 0.11 | 0.002 | 0.004 | 5 / 41 / 2606 | 0.02 | 0.00 |
| Synthetic rainbow palette, nothing done | 0.07 | 0.001 | 0.002 | 2 / 29 / 2609 | 0.00 | 0.00 |

## Results on the test split (YOLOX-s, measured, not shipped)

| Pipeline | Person precision | Recall | F1 | TP / FP / FN | Car recall | Bike recall |
|---|---|---|---|---|---|---|
| As is, no polarity change | 0.45 | 0.033 | 0.061 | 85 / 105 / 2526 | 0.06 | 0.00 |
| Invert every grey picture (the Phase D rule) | 0.79 | 0.172 | 0.283 | 450 / 120 / 2161 | 0.07 | 0.00 |
| **Both ways**, keep the better reading (2x cost; the Phase E default, experimental) | 0.73 | 0.173 | 0.279 | 451 / 170 / 2160 | 0.12 | 0.00 |
| Synthetic black-hot, with the invert-every-picture rule | 0.45 | 0.033 | 0.061 | 85 / 105 / 2526 | 0.06 | 0.00 |
| Synthetic black-hot, both ways | 0.73 | 0.173 | 0.279 | 451 / 170 / 2160 | 0.12 | 0.00 |
| Synthetic iron palette, nothing done | 0.47 | 0.005 | 0.011 | 14 / 16 / 2597 | 0.02 | 0.00 |
| Synthetic rainbow palette, nothing done | 0.48 | 0.008 | 0.017 | 22 / 24 / 2589 | 0.00 | 0.00 |

### What these numbers say

1. **The inversion helps, and the held-out set confirms it.** On the 338 test pictures where people are brighter than the ground (white-hot looking), inverting takes tiny from 19 to 229 people found and from F1 0.014 to 0.155; s from 85 to 450 (F1 0.061 to 0.283). The direction matches the Phase D result. The size does not: **48% recall on the 20 stills became 8.8% on the held-out set.** The 20 stills were a small sample from 80 m with larger objects, and the rule was tuned on them. Quote 8.8% (tiny) or 17% (s), not 48%.
2. **The detector is mostly limited by object size.** Test people have a median side of 14.5 px at 640x512 (62% under 16 px, none over 32 px) and the model sees the picture at 416. Tiling the inverted picture (crops fed at full model size) lifts tiny's person recall from 0.088 to 0.264 (2x2) and 0.309 (3x3), F1 from 0.155 to 0.383 and 0.419, at 4 and 9 model runs per picture instead of 1, and 2.7x and 3.9x the false positives (113 to 303 and 437). That is the cheapest honest improvement, and it is **not shipped** because 4 to 9 model runs a frame is too slow in a browser. A thermal-trained detector remains the real answer.
3. **Recall is low everywhere.** Even the best row finds a third of people. At score 0.15 (both ways, tiny) recall is 0.17 and precision 0.55. Cars (7 to 13% recall) and bicycles (0%) are effectively not detected from this altitude. Do not present this pipeline as a thermal people or vehicle detector.
4. **Black-hot is not covered by the Phase D rule, and "both ways" fixes the mechanism, not the accuracy.** Real black-hot pictures are almost absent from HIT-UAV: only 17 test pictures (49 people) have people darker than the ground, and nothing is detected in them under any pipeline (n too small to conclude). So black-hot was tested on a **synthetic** rendering (the native picture inverted, which is what a black-hot palette produces). There the invert-every-picture rule re-inverts the picture and drops to the *as is* result (F1 0.014), an 11x loss; reading both ways recovers it (F1 0.152). It costs twice the inference on grey pictures, and on white-hot pictures it is slightly *worse* than always inverting on precision (113 to 142 false positives for tiny) and slightly better on cars. That is why it replaced the fixed rule as the default, and why it is labelled **experimental**.
5. **Colour palettes are not handled at all.** Synthetic iron and rainbow renderings of the same pictures give F1 0.004 and 0.002 (tiny) and 0.011 and 0.017 (s). The app does not claim to detect on colour-palette thermal. These are renderings of the grey image, not camera output, so a real iron-palette camera could differ, but there is no reason to expect it to be good.
6. **The brightness-threshold rule does nothing.** A rule "invert if mean luminance is below T", with T chosen on val, picked T=170, which inverts every picture in this dataset, so it equals the fixed rule. There is no cheap pixel-statistics signal for polarity here.
7. **An oracle that inverts only where the labels say people are brighter** equals the fixed rule: the dataset is essentially all white-hot for people, so there is nothing to separate.

### False positives and false negatives (tiny, inverted, score 0.3, test)
- **False positives: 113 people** (precision 0.67). Examples are listed in the JSON (`fp_examples`), for example two people at scores 0.49 and 0.31 on `1_90_30_0_01370.jpg`. **I did not inspect the pictures to say what they are**, so their cause is unknown; the names are listed so someone can.
- **False negatives: 2,382 people** (all of them under 32 px) and nearly all cars and bicycles. By size across all classes: 1,564 under 16 px, 1,574 at 16 to 32 px, 1,321 at 32 px or more. Large objects are missed too, mostly cars (e.g. four cars of 39 to 73 px on `0_120_50_0_05408.jpg`), which a COCO model has rarely seen from straight above.

## Limits that remain (do not skip)
- One dataset, one sensor family, white-hot only for people. Possible overlap of up to 20 of 579 test pictures with the stills used to tune the Phase D rule.
- Same-dataset held-out is not cross-dataset validation. Expect worse on a different camera, altitude or season.
- The "polarity" strata (brighter or darker than ground) are derived from the labels (ring contrast around each person box, `scripts/make-heldout-manifest.mjs`), not from camera metadata. They describe the scene as labelled. An earlier version of this analysis counted 108 "darker" pictures because it also used cars; with people only the number is 10 (val) and 17 (test), and the corrected number is the one reported.
- Synthetic palettes are renderings, not camera data.
- Timing in the JSON is Node CPU; browser WASM is slower (the "both ways" default doubles it on grey pictures).
- **Status of the polarity step: experimental.** It improves the measured result on the data available and is kept until a second dataset says otherwise. It stays labelled experimental in the UI.

<!-- thermal-selection:begin -->
## Phase F: model and input selection (chosen on val, scored once on test)

*Generated by `scripts/select-thermal.mjs` and `scripts/doc-thermal.mjs` from `public/models/thermal-selection.json`. Do not edit by hand.*

**Rule.** mean of person F1 and car F1 at IoU 0.5, chosen on val only. Candidates: YOLOX nano/tiny/s/m (COCO weights, none trained on thermal), input as is / inverted / 2x2 tiles / 3x3 tiles (tiles run on the inverted picture), score 0.3 / 0.2 / 0.15, IoU 0.5. 30 candidates on 290 val pictures. Test (579 pictures) was opened only for the chosen candidates, after the choice was written to disk. Ground truth is the dataset's own human boxes; DontCare regions are ignored.

### Chosen on val, then scored on test (precision / recall / F1)

| Role | Pipeline | Cost | Person val | Person TEST | Car val | Car TEST | Bike recall TEST |
|---|---|---|---|---|---|---|---|
| Best on val, any size | YOLOX-m inverted, score 0.15 | 1 run, 101.3 MB, ~376 ms | 73% / 36% / 0.48 | **71% / 34% / 0.46** | 75% / 28% / 0.41 | **76% / 31% / 0.44** | 0% (0/796) |
| Best on val under 40 MB | YOLOX-s inverted, 2x2 tiles, score 0.15 | 4 runs, 35.9 MB, ~688 ms | 56% / 51% / 0.53 | **57% / 50% / 0.53** | 63% / 15% / 0.24 | **61% / 16% / 0.25** | 0% (1/796) |
| Best single pass under 40 MB | YOLOX-s inverted, score 0.15 | 1 run, 35.9 MB, ~165 ms | 69% / 32% / 0.43 | **69% / 29% / 0.41** | 81% / 14% / 0.24 | **77% / 13% / 0.23** | 0% (0/796) |
| Shipped baseline | YOLOX-tiny inverted, score 0.3 | 1 run, 20.2 MB, ~72 ms | 64% / 10% / 0.17 | **67% / 9% / 0.16** | 78% / 10% / 0.18 | **81% / 7% / 0.12** | 0% (0/796) |

### Error counts on test

| Pipeline | Class | TP | FP | FN | Misses smaller than 16 px / 16-32 px / larger |
|---|---|---|---|---|---|
| YOLOX-m inverted, score 0.15 | person | 890 | 364 | 1721 | 1148 / 1227 / 1087 (all classes) |
| YOLOX-m inverted, score 0.15 | car | 428 | 135 | 945 |  |
| YOLOX-m inverted, score 0.15 | bike | 0 | 0 | 796 |  |
| YOLOX-s inverted, 2x2 tiles, score 0.15 | person | 1310 | 1005 | 1301 | 849 / 1134 / 1269 (all classes) |
| YOLOX-s inverted, 2x2 tiles, score 0.15 | car | 217 | 138 | 1156 |  |
| YOLOX-s inverted, 2x2 tiles, score 0.15 | bike | 1 | 3 | 795 |  |
| YOLOX-s inverted, score 0.15 | person | 757 | 348 | 1854 | 1246 / 1342 / 1252 (all classes) |
| YOLOX-s inverted, score 0.15 | car | 183 | 54 | 1190 |  |
| YOLOX-s inverted, score 0.15 | bike | 0 | 0 | 796 |  |
| YOLOX-tiny inverted, score 0.3 | person | 229 | 113 | 2382 | 1564 / 1574 / 1321 (all classes) |
| YOLOX-tiny inverted, score 0.3 | car | 92 | 21 | 1281 |  |
| YOLOX-tiny inverted, score 0.3 | bike | 0 | 0 | 796 |  |

### Top 8 on val

| # | Pipeline | Cost | Objective | Person P/R/F1 | Car P/R/F1 |
|---|---|---|---|---|---|
| 1 | YOLOX-m inverted, score 0.15 | 1 run, 101.3 MB, ~376 ms | 0.44 | 73% / 36% / 0.48 | 75% / 28% / 0.41 |
| 2 | YOLOX-m inverted, score 0.2 | 1 run, 101.3 MB, ~376 ms | 0.41 | 77% / 33% / 0.46 | 77% / 24% / 0.37 |
| 3 | YOLOX-s inverted, 2x2 tiles, score 0.15 | 4 runs, 35.9 MB, ~688 ms | 0.39 | 56% / 51% / 0.53 | 63% / 15% / 0.24 |
| 4 | YOLOX-tiny inverted, 2x2 tiles, score 0.15 | 4 runs, 20.2 MB, ~287 ms (estimated) | 0.39 | 52% / 38% / 0.43 | 65% / 23% / 0.34 |
| 5 | YOLOX-s inverted, 2x2 tiles, score 0.2 | 4 runs, 35.9 MB, ~688 ms | 0.37 | 62% / 46% / 0.53 | 71% / 12% / 0.21 |
| 6 | YOLOX-tiny inverted, 2x2 tiles, score 0.2 | 4 runs, 20.2 MB, ~287 ms (estimated) | 0.37 | 58% / 34% / 0.43 | 72% / 20% / 0.31 |
| 7 | YOLOX-s inverted, 3x3 tiles, score 0.15 | 9 runs, 35.9 MB, ~1473 ms | 0.36 | 46% / 57% / 0.51 | 47% / 14% / 0.21 |
| 8 | YOLOX-s inverted, 3x3 tiles, score 0.2 | 9 runs, 35.9 MB, ~1473 ms | 0.35 | 52% / 52% / 0.52 | 52% / 11% / 0.18 |

<!-- thermal-selection:end -->

### Phase F: what the table means (hand-written; the numbers above are generated)

- **Val and test agree** (person F1 0.53 vs 0.53 for the 2x2-tiled YOLOX-s; 0.48 vs 0.46 for YOLOX-m). The choice was not overfit to val. That says nothing about footage from other cameras, altitudes or seasons: all of this is one dataset, one sensor family, and whether the official split shares scenes or flights between train/val/test was not checked.
- **The shipped YOLOX-tiny at score 0.3 is a weak thermal detector**: person recall 9%, car recall 7%, bike 0 of 796 on test. Its precision is fine, it simply misses almost everything: 62% of the person boxes are smaller than 16 px at this picture size, which is below what a 416 px COCO model resolves.
- **Better on this dataset, with no training**: a bigger model of the same family and a lower threshold (YOLOX-s inverted, score 0.15) lifts person F1 from 0.16 to 0.41 for one pass; 2x2 tiles lift it to 0.53, at 4 passes and about 0.8 false positives per true positive on persons (1005 FP vs 1310 TP). YOLOX-m is the only one that helps cars (recall 31% vs 7%) but is 101 MB, which is not a sensible download for a static site, so it was not deployed.
- **Cars and bikes stay poor.** Car recall is at best 31%, bike recall is 0 to 1 in 796. COCO "bicycle" and "motorcycle" are not what a top-down thermal bike looks like. Do not use this detector to count vehicles or bikes.
- **Why a trained model is the real fix, and why it was not done here.** The dataset paper reports a YOLOv4 *trained on HIT-UAV* at 84.75% mAP, and a later paper reports a YOLOv8 trained on a synthetically enhanced variant of it at 0.923 person mAP50 (arXiv 2204.03245, 2507.06797; different test set, so not comparable number for number). Those are trained detectors; ours were trained on COCO colour photos. Fine-tuning on the 2029 train pictures needs PyTorch or Ultralytics and a GPU or many CPU hours. This sandbox has two CPU cores, no torch, and cannot download weights from Hugging Face or the PyTorch host, so it was not attempted. Slicing is the documented training-free remedy for small objects (SAHI reports +5 to +7 AP on VisDrone with unmodified detectors, arXiv 2202.06934); the tiling rows above are our own measurement of the same idea, not SAHI itself.
- **Decision.** The default in the app stays YOLOX-tiny, score 0.3, because it is the only configuration that was also checked on the app's own footage, it is 20 MB, and it keeps false alarms low. YOLOX-s is a drop-in same-family upgrade that measured better here (hence listed as the recommended next step), but swapping it in means changing the input size from 416 to 640 in `public/engine/yolox.js` and `public/js/detector.js`, re-measuring WASM latency in a real browser (only Node CPU timings exist here), re-checking the agent pipeline's false-alarm rate on the app's footage at score 0.15, and shipping a 36 MB file. None of that was done, so nothing is claimed about it beyond this table.
- **Polarity.** The experimental both-ways polarity rule is unchanged and stays labelled experimental. Real black-hot pictures are almost absent from HIT-UAV (10 val / 17 test pictures where people are darker than the ground), so the black-hot behaviour is not validated by this data. Synthetic iron/rainbow renderings of grey pictures are not camera output and say nothing about a real iron or rainbow palette.
- **Compute.** Node CPU, 2 cores, onnxruntime-node, 640x512 pictures: tiny ~72 ms, s ~140-165 ms, m ~375 ms per pass; 2x2 tiles cost 4 passes (YOLOX-s measured ~620-690 ms), 3x3 cost 9 (~1.5 s). Timings on this machine vary by a factor of about 1.5 between runs. Browser WASM timings were not measured for the larger models.
- **Reproduce:** `node scripts/eval-heldout.mjs <dir> <model.onnx>` (splits and caches), `node scripts/infer-cache.mjs <dir> <model.onnx> <val|test> <modes>` (inference only), `node scripts/select-thermal.mjs val` then `... test` (the test stage refuses to run twice and refuses if a chosen candidate lacks cached detections), `node scripts/doc-thermal.mjs`.

## Browser (WASM) latency, measured in Phase G
Headless Chrome 1 thread (`ort.wasm.min.mjs`, the same runtime the app ships), this 2-core machine, noisy (run-to-run spread about 10-40%), random-valued input tensor so this is **inference time only, not detection quality**. Median of 5 runs after the first, JS heap after the runs: **YOLOX-tiny 416x416: about 0.26 s per pass (first 0.37 s), model load 0.5 s, JS heap about 31 MB. YOLOX-s 640x640: about 1.1 s per pass (range 1.0-1.65 s), load 1.4 s, JS heap about 58 MB.** WASM linear memory is not included in the heap figure. 2x2 tiling is 4 passes, so YOLOX-s with tiles is about 4.5 s per picture plus the full-frame pass; this is acceptable for an operator adding one frame, not for live video. YOLOX-s is also a 36 MB download against 20 MB. Nothing here changes the Phase F decision: the default stays YOLOX-tiny. A phone or a browser with threads would differ; this was not measured. Script: not committed (a throwaway harness); the numbers are one session's.
