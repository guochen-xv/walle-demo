#!/usr/bin/env python3
"""Export saved Situation evidence for the static demo; never run inference."""
import argparse
import csv
import io
from functools import lru_cache
import math
import hashlib
import json
import subprocess
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter, ImageDraw

REPO = Path(__file__).resolve().parents[1]
DATASETS = {
    'unzip': 'WALLE/IMetaY1/2026-11-12_114008',
    'buckle': 'WALLE/IMetaY1/2026-10-26_142449',
    'coin': 'WALLE/arx_x5/robodojo_depth_deposit_coin',
}


def read(path):
    return json.loads(path.read_text()) if path.is_file() else {}


def camera_views(analysis, saved, task_id):
    """Render the saved per-camera masks at source resolution, not from a contact sheet."""
    sample_id = (saved.get('assessment') or {}).get('sample_id')
    if not sample_id:
        return []
    key = hashlib.sha256(sample_id.encode()).hexdigest()[:20]
    route = 'sam' if saved.get('gate') == 'geometry' else 'yolo_sam'
    record = read(analysis / 'localization' / 'records' / key / route / 'result.json')
    if saved.get('gate') == 'rgb':
        parts = Path(saved['path']).parts
        base = analysis / 'localization' / 'comparison' / parts[2]
        if not (base / 'rgb_comparison.json').is_file():
            base = analysis / 'localization' / 'recognition' / parts[2]
        selected = read(base / 'rgb_comparison.json').get('selected')
        rows = read(base / 'rgb' / str(selected) / 'records.json').get('records', [])
        source = next((r for r in rows if r.get('id') == sample_id), {})
        instances = (source.get('rgb') or {}).get('observation', {}).get('instances', [])
        record = dict(source, segmentation=dict(objects=[dict(masks=dict(rgb=i['mask_rle'])) for i in instances if i.get('mask_rle')]))
    if record.get('id') != sample_id:
        return []
    objects = (record.get('segmentation') or {}).get('objects') or []
    views = []
    cameras = [('rgb', 'RGB')] if saved.get('gate') == 'rgb' else [('rgb', 'RGB'), ('depth', 'Depth')] if record.get('depth_preview') else [('rgb', 'RGB'), ('ir_left', 'Left IR'), ('ir_right', 'Right IR')]
    for view, label in cameras:
        path = Path(record.get('depth_preview', '') if view == 'depth' else (record.get('images') or {}).get(view) or '')
        if not path.is_file():
            return []
        original = Image.open(path).convert('RGB')
        mask = Image.new('L', original.size)
        for obj in objects:
            rle = (obj.get('masks') or {}).get(view)
            if not rle or not isinstance(rle.get('counts'), list):
                continue
            height, width = rle['size']
            if (width, height) != original.size or sum(rle['counts']) != width * height:
                raise ValueError('Saved geometry mask size mismatch: ' + sample_id)
            pixels = b''.join(bytes([255 if i % 2 else 0]) * n for i, n in enumerate(rle['counts']))
            decoded = Image.frombytes('L', (height, width), pixels).transpose(Image.Transpose.TRANSPOSE)
            mask = ImageChops.lighter(mask, decoded)
        box = mask.getbbox()
        if not box:
            return []
        overlay = Image.composite(Image.blend(original, Image.new('RGB', original.size, '#54df98'), .35), original, mask)
        edge = ImageChops.subtract(mask.filter(ImageFilter.MaxFilter(3)), mask.filter(ImageFilter.MinFilter(3)))
        overlay.paste('#70f5b0', mask=edge)
        segmentation = overlay.copy()
        x0, y0, x1, y1 = box
        side = max(80, (x1 - x0) * 1.7, (y1 - y0) * 1.7)
        predictions = [p['point_px'] for p in record.get('review_points', []) if p.get('kind') == 'prediction' and p.get('point_px')] if view == 'rgb' else []
        if predictions:
            # Keep the saved operation point visible for local grasps on large objects.
            x0 = min(p[0] for p in predictions); x1 = max(p[0] for p in predictions)
            y0 = min(p[1] for p in predictions); y1 = max(p[1] for p in predictions)
            side = max(120, max(original.size) * .18, (x1-x0) * 1.7, (y1-y0) * 1.7)
            draw = ImageDraw.Draw(overlay)
            radius = max(3, round(max(original.size) / 300))
            for x, y in predictions:
                draw.ellipse((x-radius, y-radius, x+radius, y+radius), fill='#ff5964', outline='white', width=2)
            label = 'RGB · predicted point'
        width, height = min(original.width, int(side)), min(original.height, int(side))
        left = max(0, min(original.width - width, int((x0 + x1 - width) / 2)))
        top = max(0, min(original.height - height, int((y0 + y1 - height) / 2)))
        crop = (left, top, left + width, top + height)
        images = {}
        variants = [('full', overlay.copy()), ('detail', overlay.crop(crop))]
        if view == 'rgb':
            variants += [('original_full', original.copy()), ('original_detail', original.crop(crop)),
                         ('mask_full', segmentation), ('mask_detail', segmentation.crop(crop))]
        for mode, preview in variants:
            preview.thumbnail((960, 960) if mode.endswith('full') else (640, 640), Image.Resampling.LANCZOS)
            digest = hashlib.sha256(preview.tobytes()).hexdigest()[:16]
            dest = REPO / 'task-assets' / task_id / 'localization' / ('geometry-' + digest + '.jpg')
            dest.parent.mkdir(parents=True, exist_ok=True)
            preview.save(dest, quality=93, optimize=True)
            images[mode] = str(dest.relative_to(REPO))
        views.append(dict(id=view, label=label, has_prediction=bool(predictions), **images))
    return views


def export_previews_only(situations, datasets):
    path = REPO / 'localization-data.js'
    prefix = 'window.WALLE_LOCALIZATION = '
    data = json.loads(path.read_text().split(prefix, 1)[1].strip().removesuffix(';'))
    count = 0
    for task_id, task in data.items():
        root, = situations.glob('*/' + task['revision'])
        situation = read(root / 'situation.json')
        analysis = datasets / DATASETS[task_id] / '.dataset-operations' / situation['learning']['analysis']
        targets = read(root / situation['learning']['localization']['path'])['targets']
        for phase in task['phases'].values():
            reviews = (targets.get(phase['source_id']) or {}).get('reviews') or []
            for sample in phase['samples']:
                if sample['gate'] not in ('rgb', 'geometry', 'baseline_test', 'baseline_final'):
                    continue
                saved = next((r for r in reviews if r.get('gate') == sample['gate'] and r.get('episode_index') == sample['episode']), {})
                sample.pop('geometry_views', None)
                sample['camera_views'] = camera_views(analysis, saved, task_id)
                count += bool(sample['camera_views'])
    path.write_text('/* Saved Situation evidence; generated by scripts/export-localization.py. */\n' + prefix + json.dumps(data, separators=(',', ':'), ensure_ascii=False) + ';\n')
    print(f'Exported separate camera views for {count} review samples.')



@lru_cache(maxsize=16)
def checkpoint_metrics(weights, expected):
    """Read metadata only from the hash-verified, published model."""
    if not weights.is_file() or hashlib.sha256(weights.read_bytes()).hexdigest() != expected:
        return None
    import torch  # Use the Situated environment for the checkpoint fallback.
    checkpoint = torch.load(weights, map_location='cpu', weights_only=False)
    results = checkpoint.get('train_results')
    if not isinstance(results, dict) or not results.get('epoch'):
        return None
    count = len(results['epoch'])
    columns = {key: values for key, values in results.items()
               if isinstance(values, list) and len(values) == count}
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(columns)
    writer.writerows(zip(*columns.values()))
    return out.getvalue().encode()


def training_history(model, root, analysis, task_id):
    """Resolve curves only for the checkpoint referenced by this Situation."""
    expected = model.get('weights_sha256') or model.get('sha256')
    if not expected:
        return None
    linked = root / (model.get('path') or model.get('weights_path') or '')
    candidates = [linked if linked.suffix == '.json' else linked.parent / 'training.json']
    candidates += sorted((analysis / 'localization').rglob('training.json'))
    # The published checkpoint can retain epoch history after its run is removed.
    weights = root / (model.get('weights_path') or model.get('path') or '')
    if weights.suffix != '.pt':
        weights = linked.parent / 'yolo.pt'
    content, source = None, 'results_csv'
    for path in dict.fromkeys(candidates):
        record = read(path)
        if record.get('weights_sha256') != expected:
            continue
        run_weights = Path(record.get('weights') or '')
        run = run_weights.parent.parent
        results = run / 'results.csv'
        if not results.is_file() or not run_weights.is_file():
            continue
        if hashlib.sha256(run_weights.read_bytes()).hexdigest() != expected:
            continue
        content = results.read_bytes()
        break
    if content is None:
        content = checkpoint_metrics(weights, expected)
        source = 'checkpoint_train_results'
    if content is not None:
        rows = list(csv.DictReader(content.decode().splitlines()))
        def number(value):
            try:
                n = float(value)
                return n if math.isfinite(n) else None
            except (TypeError, ValueError):
                return None
        rows = [{k.strip(): number(v) for k, v in row.items()} for row in rows]
        rows = [row for row in rows if row.get('epoch') is not None]
        if not rows:
            return None
        columns = ['train/pose_loss', 'val/pose_loss', 'metrics/point_mean_px640']
        digest = hashlib.sha256(content).hexdigest()
        dest = REPO / 'task-assets' / task_id / 'localization' / ('training-' + digest[:16] + '.csv')
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(content)
        return {'weights_sha256': expected, 'csv_sha256': digest, 'source': source,
                'csv': str(dest.relative_to(REPO)), 'epochs': [row['epoch'] for row in rows],
                'series': {key: [row.get(key) for row in rows] for key in columns
                           if any(row.get(key) is not None for row in rows)}}
    return None


def apply_training_overrides(exported):
    """Keep explicitly selected demo curves portable and stable across exports."""
    overrides = read(REPO / 'scripts' / 'training-overrides.json')
    for task_id, override in overrides.items():
        task = exported.get(task_id)
        if not task or task['revision'] != override['revision']:
            continue
        for phase in task['phases'].values():
            selected = override['training_by_source_id'].get(phase['source_id'])
            if selected:
                phase['training'].update(selected)


def export_training_only(situations, datasets):
    path = REPO / 'localization-data.js'
    prefix = 'window.WALLE_LOCALIZATION = '
    saved = json.loads(path.read_text().split(prefix, 1)[1].rstrip().removesuffix(';'))
    for task_id, task in saved.items():
        root, = situations.glob('*/' + task['revision'])
        situation = read(root / 'situation.json')
        analysis = datasets / DATASETS[task_id] / '.dataset-operations' / situation['learning']['analysis']
        targets = read(root / situation['learning']['localization']['path'])['targets']
        for phase_id, phase in task['phases'].items():
            target = targets.get(phase['source_id']) or {}
            model = target.get('model') or target.get('training') or {}
            history = training_history(model, root, analysis, task_id) if phase['training']['status'] == 'completed' else None
            phase['training']['history'] = history
            if phase['training']['status'] == 'completed':
                print(task_id, phase_id, len(history['epochs']) if history else 'matching curves unavailable')
    apply_training_overrides(saved)
    path.write_text('/* Saved Situation evidence; generated by scripts/export-localization.py. */\n' +
                    prefix + json.dumps(saved, separators=(',', ':'), ensure_ascii=False) + ';\n')


def export(situations, datasets):
    source = "const fs=require('fs'),vm=require('vm');const c={window:{},document:{addEventListener(){}}};vm.createContext(c);vm.runInContext(fs.readFileSync('data.js','utf8'),c);process.stdout.write(JSON.stringify(c.window.WALLE_TASKS));"
    tasks = json.loads(subprocess.check_output(['node', '-e', source], cwd=REPO))
    exported, images = {}, {}

    def image(path, task, crop=None):
        if not path or not Path(path).is_file():
            return None
        path = Path(path)
        digest = hashlib.sha256(path.read_bytes() + str(crop).encode()).hexdigest()[:16]
        dest = REPO / 'task-assets' / task / 'localization' / (digest + '.jpg')
        if dest not in images:
            with Image.open(path) as original:
                preview = original.convert('RGB')
                if crop:
                    preview = preview.crop(crop)
                preview.thumbnail((640, 640), Image.Resampling.LANCZOS)
                dest.parent.mkdir(parents=True, exist_ok=True)
                preview.save(dest, quality=85, optimize=True)
            images[dest] = True
        return str(dest.relative_to(REPO))

    for task in tasks:
        root, = situations.glob('*/' + task['revision'])
        situation = read(root / 'situation.json')
        analysis = datasets / DATASETS[task['id']] / '.dataset-operations' / situation['learning']['analysis']
        targets = read(root / situation['learning']['localization']['path'])['targets']
        moves = read(root / 'learning/fixed_moves.json')
        phases = {}
        for phase in task['phases']:
            pid = phase['sourceId']
            contract = read(root / 'phase_contracts' / (pid + '.json'))
            capability = contract.get('capability') or {}
            target = targets.get(pid) or {}
            selection = target.get('rgb_selection') or {}
            comparison = target.get('rgb_comparison') or {}
            candidates = comparison.get('candidates') or {}
            selected = candidates.get(selection.get('id')) or {}
            attempts = (target.get('selection') or {}).get('attempts') or []
            attempt = next((a for a in attempts if a.get('baseline_id') == target.get('selected_baseline') and a.get('status') == 'accepted'), {})
            model = target.get('model') or target.get('training') or {}
            provenance = contract.get('provenance') or []
            episodes = {f['episode_index'] for p in provenance for f in p.get('frames', [])}
            route = capability.get('cooperative_route') or {}
            review = route.get('review') or {}
            row = {
                'source_id': pid, 'revision': task['revision'],
                'route': target.get('selected_route') or target.get('localization_route'),
                'method': target.get('selected_baseline'),
                'term': target.get('selected_sam_term') or selection.get('term'),
                'geometry_backend': target.get('geometry_backend') or task.get('geometry_backend') or 'stereo',
                'localization_status': target.get('localization_status'),
                'episode_count': len(episodes),
                'rgb_metrics': selected.get('metrics'),
                'geometry': {k: (target.get('geometry') or {}).get(k) for k in ['status', 'metrics', 'ir_mode']},
                'test': attempt.get('metrics') or (phase.get('localization') or {}).get('held_out_test'),
                'training': {'status': target.get('training_status'), 'runs': target.get('training_runs'),
                             'train_count': len(model['train_episodes']) if 'train_episodes' in model else None,
                             'val_count': len(model['val_episodes']) if 'val_episodes' in model else None, 'model_task': target.get('model_task'),
                             'history': training_history(model, root, analysis, task['id']) if target.get('training_status') == 'completed' else None},
                'candidates': [{'id': c.get('id'), 'method': c.get('baseline_id'), 'term': c.get('term'),
                                'status': c.get('status'), 'selected': c.get('id') == selection.get('id'),
                                'text_only': c.get('text_only'), 'metrics': c.get('metrics')} for c in candidates.values()],
                'review_reason': attempt.get('final_review', {}).get('reason') or (selected.get('review') or {}).get('reason'),
                'samples': [],
            }
            # Use only the review saved for this exact canonical phase and stage.
            counts = {}
            for saved in target.get('reviews') or []:
                gate = saved.get('gate', '')
                if counts.get(gate, 0) >= 3:
                    continue
                relative = Path(saved['path'])
                source_path = root / relative
                if not source_path.is_file() and len(relative.parts) >= 5:
                    source_path = analysis / 'localization/reviews' / relative.parts[2] / gate / 'images' / relative.name
                full = image(source_path, task['id'])
                if not full:
                    continue
                with Image.open(source_path) as im:
                    compact = im.size == (640, 440)
                column = 320 if row['geometry_backend'] == 'rgbd' else 213
                sample = {'gate': gate, 'image': full,
                          'episode': saved.get('episode_index'), 'reason': (saved.get('assessment') or {}).get('reason'),
                          'point_status': (saved.get('assessment') or {}).get('point_in_region')}
                if gate in ('rgb', 'geometry', 'baseline_test', 'baseline_final'):
                    sample['camera_views'] = camera_views(analysis, saved, task['id'])
                if compact:
                    sample['rgb'] = image(source_path, task['id'], (5, 54, column - 5, 209 if column == 320 else 194))
                    sample['detail'] = image(source_path, task['id'], (5, 222, 208, 425))
                row['samples'].append(sample)
                counts[gate] = counts.get(gate, 0) + 1
            if route:
                reviewed = route.get('reviewed_sample') or {}
                original = Path(reviewed.get('image') or '')
                sheet = original.parent.parent / 'wrist-grid.jpg'
                row['cooperative'] = {
                    'suitable': review.get('suitable'), 'reason': review.get('reason'),
                    'sample_count': len(review.get('usable_sample_ids') or []),
                    'image': image(sheet, task['id']), 'wrist': image(original, task['id']),
                    'acquire_hand': route.get('acquire_hand'), 'anchor_hand': route.get('anchor_hand'),
                    'relative_pose': capability.get('relative_pose'),
                    'motion_frames': len((capability.get('local_motion') or {}).get('joint_values') or []),
                    'material_status': capability.get('material_status'),
                }
            screen = (moves.get('phases') or {}).get(pid)
            if screen:
                row['move'] = {k: screen.get(k) for k in ['status', 'episode_count', 'sample_count', 'endpoint_bounds', 'relative_bounds']}
                row['move']['thresholds'] = moves.get('thresholds')
            if capability.get('home_target'):
                home = capability['home_target']
                row['home'] = {k: home.get(k) for k in ['arms', 'target_source', 'gripper_policy', 'joint_targets']}
            phases[str(phase['id'])] = row
        exported[task['id']] = {'revision': task['revision'], 'phases': phases}
    apply_training_overrides(exported)
    (REPO / 'localization-data.js').write_text('/* Saved Situation evidence; generated by scripts/export-localization.py. */\nwindow.WALLE_LOCALIZATION = ' + json.dumps(exported, separators=(',', ':'), ensure_ascii=False) + ';\n')
    print(f'Exported {sum(len(t["phases"]) for t in exported.values())} phases and {len(images)} previews.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--situations-root', type=Path, default=Path('/data/eai/situations'))
    parser.add_argument('--datasets-root', type=Path, default=Path('/data/eai/datasets'))
    parser.add_argument('--training-only', action='store_true', help='Update only training curves in the existing export')
    parser.add_argument('--previews-only', action='store_true', help='Update only per-camera geometry previews')
    args = parser.parse_args()
    (export_previews_only if args.previews_only else export_training_only if args.training_only else export)(args.situations_root, args.datasets_root)
