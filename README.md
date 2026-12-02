# Situated Learning demo

This static page presents three existing Situated Learning results as one switchable demo:

- `Unzip the bag.`
- `Grasp each backpack buckle and release the attached strap on both sides.`
- `Pick up the coin from the holder and insert it precisely into the coin bank.`

## Open

Serve the directory over HTTP so local videos and images load consistently:

```bash
cd /path/to/walle-demo
python3 -m http.server 8099
```

Open `http://127.0.0.1:8099/`.

## Data and presentation

`data.js` is a compact manifest generated from the three authoritative local Situation revisions. It keeps the canonical phase contracts, representative references, local stage videos, and state-graph paths. The page does not call an API or regenerate analysis.

`learning.js` owns the Robot demonstrations carousel, action-sequence selection, phase analysis, and Situation graph construction. Click a faded side window to switch tasks or select a sequence above the gripper timeline. The constructed graph is embedded at the top of Learning Localization and Binding Skills (04), where it selects the phase shown directly below; it is not a separate chapter. Stage 03 keeps the timeline, merge provenance and grouped saved branch decisions. `app.js` renders the independent Situation graph below; its nodes open state or action details.

`localization.js` presents saved evidence using step tabs: segmentation, IR/depth and geometry, YOLO training, and validation with skill binding. Relative grasp, fixed move, Home and VLA show their own evidence instead. `localization-data.js` contains the results exported from the exact Situation revision named in `data.js`; `task-assets/*/localization/` contains its saved review images, limited to a 640-pixel longest side. Sample labels distinguish RGB, geometry and held-out test reviews. Image crops preserve saved overlays; no inference or training is performed by the page. RGB mask coverage, held-out localization metrics, and online execution readiness remain separate.

`situation-details.js` renders shared phase goals/outcomes, completion questions, entry and handoff conditions, and demonstration evidence. A state has one reference image, its exact saved condition values, incoming phase outcomes and next local goals. Branch evidence appears only at the corresponding decision states. `situation-data.js` and `task-assets/*/situation/` preserve this material from the published revisions; uncertain statements retain their source wording. Selecting a node or path updates the detail panel and highlighting without rebuilding the graph or resetting its horizontal scroll.

`agent.js` replays phase recordings for the selected task. At each saved decision point it briefly holds the video, keeps the paused video on the left and shows the saved multi-demonstration reference sheets in the right panel, shows scene matching for 0.8 seconds, highlights the recorded branch for 1.7 seconds, then automatically continues. The selected route comes from the recording’s Situation path ID and the conditions in `situation-data.js`. Clicking phase cards, lower markers, Scene Decision, or the scrubber preserves playback state: paused navigation only previews the selected position; Play continues from there. Scene Decision seeks to the start of the recording or the end of its source phase before showing the decision beat. Manual pause/resume also applies during this decision beat. Entry and exit use a 350 ms fade and slide (disabled for reduced-motion preferences). Contract-check animations take 2.5 seconds per phase. Timeline cards and their lower markers share equal-width columns, including decision nodes, in one horizontal viewport. The scrubber uses the same stage columns, advances within the current action or decision, and seeks to the selected step. During playback the scrubber reads the video position on each animation frame, keeping short clips smooth even at higher speeds. The separate Video readout reports recording seconds. This replays saved decisions, not live model inference. `agent-data.js` maps clip keys to published phase IDs and Situation path IDs; video filenames may retain older phase numbers. Nonzero seeks load only the selected short clip as a temporary Blob so seeking also works with plain static servers without HTTP Range support; these loads and object URLs are cancelled/released on phase changes.

`learning-walkthrough.js` runs independent animation loops while any part of Situated Learning is in view. Demonstration videos loop concurrently; UNDERSTAND uses one shared 1-second clock: each gripper event expands on its real boundaries exactly when its corresponding phase analysis appears. Earlier events stay visible and later events wait for their turn. Home is omitted from UNDERSTAND analysis and its playback; it remains part of the Situation graph, localization and execution. Summary/details, the card progress bar and Start → Process → End evidence follow the same selection; a manual selection restarts the same 1-second interval before continuing. When a sequence finishes, UNDERSTAND advances to the next sequence and wraps back to the first after the last; graph alignment highlights each occupied time column for 0.5 seconds across compact sequence rows on one shared axis. Graph stage panels take their natural content height; it finishes the timeline before showing merging and branches, then loops; localization cycles through the selected phase's saved learning steps. Leaving the section or hiding the page suspends every loop and video; returning resumes their remaining time. There is no global queue, auto-scroll or completion state. Manual analysis selection does not change the localization phase. Selecting a graph tab starts that stage from its first item, then continues through the later stages and loops. Selecting an individual merge source or branch case holds graph playback for inspection; Continue advances from that item, including into the next stage. Localization-step/sample selection pins the chosen localization content while the other modules continue. Replay restarts the loops, preserving the selected action sequence. Pause, Motion off and reduced-motion preferences stop automatic playback. Task changes replace the loops without reviving callbacks from the previous task. No model calls or training jobs are run by this presentation.

Run the playback-controller regression checks with `node --test tests/learning-walkthrough.test.cjs`. With the static server running, run `node tests/learning-animations-browser.mjs` to check all three tasks in Chrome (override `DEMO_URL` or `CHROME` if needed).

Keep `task-assets/`, `dataset-assets/` and the JavaScript manifests beside `index.html` when copying the demo. These exported files are sufficient for development on another machine; the source datasets and model weights are not required.

To refresh saved localization evidence on the source machine (Node.js, Python and Pillow required):

```bash
python3 scripts/export-localization.py \
  --situations-root /data/eai/situations \
  --datasets-root /data/eai/datasets
```

The exporter reads the published revision and its corresponding analysis only, and writes demo-local previews and `localization-data.js`. It does not alter the published Situation.

YOLO charts use epoch metrics from the exact saved checkpoint (SHA-256 checked). To refresh only curves without regenerating other evidence, run `python3 scripts/export-localization.py --training-only`. When CSV logs are missing, the exporter reads embedded `train_results` from the published checkpoint; run it with the Situated Python environment (PyTorch and Ultralytics required). Checkpoint history may end at the saved checkpoint epoch. CSVs are copied into `task-assets/<task>/localization/`, so charts and downloads also work on another machine. Missing matching logs are shown as unavailable; validation PCK curves are training metrics, not the final localization acceptance rate.


Export the Situation contracts and branch evidence from the same sources:

```bash
python3 scripts/export-situation.py \
  --situations-root /data/eai/situations \
  --datasets-root /data/eai/datasets
```

## Validation

```bash
for f in data.js learning.js localization.js localization-data.js situation-details.js situation-data.js app.js agent.js; do node --check "$f"; done
git diff --check
```


Phase merging uses `merging-data.js`, exported by `python3 scripts/export-merging.py` from the exact published revisions in `data.js` and their corresponding original workflow reports. Every saved first-fit attempt includes its existing method, candidate segment, recorded reason, source endpoint images and original comparison sheets. The entire source timeline remains visible, including untested actions and Home. Only actual comparisons play: involved actions light up together, then completed decisions leave shared colors for merged sources and distinct colors for separate methods. Untested actions stay neutral. A task with no comparisons keeps its timeline and displays a short explanation. Accepted comparisons converge into shared phases; rejected/excluded actions keep separate outputs. Each decision plays for 3 seconds; the decision picker and source actions allow manual inspection, with Continue resuming this module. Panels use natural content height. The portable `task-assets/*/merging/` images retain source identities; the page makes no model calls.

Validate the merge view with `node --test tests/merging-data.test.cjs` and, against an existing static server, `DEMO_URL=http://127.0.0.1:8099/ node tests/merging-browser.mjs`.


Branch classification uses the saved decisions and evidence in `situation-data.js`. `branching.js` identifies each decision point with a compact “Classify the scene after Pxx” line (or task entry), followed by the saved conditions and reference images. Case cards retain the actual published next steps, including intermediate Home phases, without drawing a second flow graph. Decision tabs and case cards select the corresponding evidence. Each alternative plays for 4 seconds; manual selection pauses this module and Continue resumes it. The panel uses its full content height. Single-route tasks show a brief “No branch decision needed” message. Run `node --test tests/branching-data.test.cjs` and `DEMO_URL=http://127.0.0.1:8099/ node tests/branching-browser.mjs` to validate mappings and interactions.

### Demo video

The `#demo-video` region in `index.html` plays the bundled 1080p film (`media/demo.mp4`) between the introductory paragraphs and the three representation cards. The centered 16:9 player displays the film’s title frame until playback begins with preloading disabled. The seek bar includes a task-demo chapter marker at 2:16. Native video controls are available when JavaScript is disabled.
