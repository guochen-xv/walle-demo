#!/usr/bin/env python3
"""Export saved merge provenance for the demo's exact published revisions."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path
from PIL import Image

REPO = Path(__file__).resolve().parents[1]


def comparison_steps(task, revision, groups):
    """Export only actual recorded first-fit comparisons, including rejected attempts."""
    learning = json.loads((revision / 'situation.json').read_text()).get('learning', {})
    dataset = learning.get('source_dataset')
    analysis = Path(dataset).parent / '.dataset-operations' / learning['analysis'] if dataset else None
    workflow_path = analysis / 'workflow/report.json' if analysis else None
    workflow = json.loads(workflow_path.read_text()) if workflow_path and workflow_path.is_file() else {}
    sources = {s['event_id']: dict(s, phase=g['phase'], column=g['column'])
               for g in groups for s in g['sources']}
    by_phase = {s['source_phase_id']: s for s in sources.values() if not s['derived']}
    steps = []
    for candidate in workflow.get('candidates', []):
        # Sequence IDs can be renamed at publication. Resolve via immutable source phase IDs.
        sid_sources = {}
        for sid_index, sid in enumerate(candidate['sequence_ids']):
            rows = [by_phase.get(stage['phase_refs'][sid_index]) for stage in candidate['stages']]
            if any(s is None for s in rows):
                raise ValueError(f"Comparison source absent from published revision: {task['id']} {candidate['id']}")
            sid_sources[sid] = rows
        blocks = {b['id']: b for b in candidate.get('blocks', [])}
        members = {bid: [b['representative']] for bid, b in blocks.items()}
        for index, attempt in enumerate(candidate.get('attempts', [])):
            block = blocks[attempt['block_id']]
            sid, bid = attempt['sequence_id'], attempt['block_id']
            left = [s['event_id'] for member in members[bid] for s in sid_sources[member]]
            right = [s['event_id'] for s in sid_sources[sid]]
            ids = left + right
            merged = attempt['decision'] == 'compatible'
            previews = []
            for relative in attempt.get('previews', []):
                src = analysis / relative
                if not src.is_file():
                    continue
                dest = REPO / 'task-assets' / task['id'] / 'merging' / (hashlib.sha256(src.read_bytes()).hexdigest()[:20] + '.jpg')
                dest.parent.mkdir(parents=True, exist_ok=True)
                # These sheets are the actual visual comparison input; keep its labels readable.
                if not dest.exists():
                    with Image.open(src) as img:
                        img = img.convert('RGB')
                        img.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
                        img.save(dest, quality=85, optimize=True)
                previews.append(str(dest.relative_to(REPO)))
            steps.append(dict(id=candidate['id'] + '_' + str(index), kind='comparison',
                decision='merged' if merged else 'not_merged', reason=attempt.get('reason', ''),
                column=min(sources[e]['column'] for e in ids),
                columns=sorted({sources[e]['column'] for e in ids}),
                left=left, right=right, sources=ids, previews=previews,
                results=sorted({sources[e]['phase'] for e in ids}),
                record=attempt.get('record'), segment=candidate['id']))
            if merged:
                members[bid].append(sid)

    return steps


def export(root):
    js = "const fs=require('fs'),vm=require('vm');const c={window:{},document:{addEventListener(){}}};vm.createContext(c);vm.runInContext(fs.readFileSync('data.js','utf8'),c);console.log(JSON.stringify(c.window.WALLE_TASKS));"
    tasks = json.loads(subprocess.check_output(['node', '-e', js], cwd=REPO))
    result = {}
    for task in tasks:
        revision, = root.glob('*/' + task['revision'])
        report = json.loads((revision / 'learning/state_graph/report.json').read_text())
        saved_phases = {p['id']: p for p in report['phase_graph']['phases']}
        edges = {e['id']: e for e in report['edges']}
        images = {i['id']: i for i in report['images']}
        report_paths = {p['id']: p for p in report['paths']}
        actions = [n for n in task['graph']['nodes'] if n['kind'] == 'action']
        levels = sorted({n['level'] for n in actions})
        paths = [{**p, 'index': i} for i, p in enumerate(task['graph']['paths'])]
        groups = []

        def copy_image(record):
            src = revision / 'learning' / record['path']
            if not src.is_file():
                return None
            digest = hashlib.sha256(src.read_bytes()).hexdigest()[:20]
            dest = REPO / 'task-assets' / task['id'] / 'merging' / (digest + '.jpg')
            dest.parent.mkdir(parents=True, exist_ok=True)
            if not dest.exists():
                with Image.open(src) as original:
                    img = original.convert('RGB')
                    img.thumbnail((640, 640), Image.Resampling.LANCZOS)
                    img.save(dest, quality=85, optimize=True)
            return {'src': str(dest.relative_to(REPO)), 'image_id': record['id'],
                    'episode': record['episode_index'], 'frame': record['frame_index'],
                    'camera': record['camera']}

        for phase in task['phases']:
            nodes = [n for n in actions if n['phase'] == phase['id']]
            if not nodes:
                continue
            saved = saved_phases.get(phase['sourceId'])
            group = {'phase': phase['id'], 'source_id': phase['sourceId'],
                     'column': levels.index(min(n['level'] for n in nodes)) + 1,
                     'operation': phase.get('operation'), 'target': phase.get('target'),
                     'home': phase.get('kind') == 'home', 'sources': [], 'reasons': []}
            for source in (saved or {}).get('sources', []):
                event_id = source.get('event_id')
                edge = edges.get(event_id)
                # Published synthesized Home can refer to a source event not in the report.
                # Keep its provenance explicit; do not borrow another action's pictures.
                path = next((p for p in paths if report_paths[p['id']]['sequence_key'] == source.get('sequence_key')), None)
                if path is None:
                    path = next((p for p in paths if event_id in report_paths[p['id']]['edge_ids']), None)
                if path is None:
                    raise ValueError(f"Unmapped source path: {task['id']} {event_id}")
                if not any(path['id'] in n.get('paths', []) for n in nodes):
                    continue
                order = report_paths[path['id']]['edge_ids']
                index = order.index(event_id) if event_id in order else None
                summary = (edge or {}).get('source_summary') or source.get('semantic_source') or {}
                records = [images[i] for i in (edge or {}).get('evidence_image_ids', []) if i in images]
                records = sorted((i for i in records if i.get('episode_index') == edge.get('episode_index')
                                  and ('head' in i.get('camera', '') or 'main' in i.get('camera', ''))),
                                 key=lambda i: i['frame_index']) if edge else []
                pair = []
                if records:
                    for label, record in ([('Start', records[0]), ('End', records[-1])] if records[0]['frame_index'] != records[-1]['frame_index'] else [('Reference', records[0])]):
                        image = copy_image(record)
                        if image:
                            pair.append({'label': label, **image})
                group['sources'].append({'event_id': event_id, 'source_phase_id': source.get('phase_id'),
                    'path_id': path['id'], 'sequence': path['index'] + 1, 'index': index,
                    'label': f'A{index:02}' if index is not None else 'Home',
                    'episode': (edge or {}).get('episode_index', path.get('episode')),
                    'summary': summary.get('canonical_prompt') or summary.get('semantic_goal') or '',
                    'operation': summary.get('action_unit') or summary.get('operation_kind'),
                    'target': summary.get('target_object'),
                    'images': pair, 'derived': edge is None})
            source_ids = {s['event_id'] for s in group['sources']}
            # Exact membership only: a reason for a larger/different group is not evidence here.
            for skill in report.get('skills', []):
                if set(skill.get('event_ids', [])) == source_ids and source_ids and skill.get('reason'):
                    group['reasons'].append(skill['reason'])
            group['sources'].sort(key=lambda s: (s['sequence'], s['index'] if s['index'] is not None else -1))
            group['status'] = 'shared' if len({s['path_id'] for s in group['sources']}) > 1 else 'retained' if source_ids else 'unavailable'
            groups.append(group)
        groups.sort(key=lambda g: (g['column'], g['phase']))
        result[task['id']] = {'revision': task['revision'], 'columns': len(levels), 'paths': paths, 'groups': groups,
                              'steps': comparison_steps(task, revision, groups)}
        print(task['id'], len(groups), 'groups;', sum(g['status'] == 'shared' for g in groups), 'shared;',
              sum(len(s['images']) for g in groups for s in g['sources']), 'image references')
    (REPO / 'merging-data.js').write_text('/* Saved provenance; generated by scripts/export-merging.py. */\nwindow.WALLE_MERGING = ' + json.dumps(result, ensure_ascii=False, separators=(',', ':')) + ';\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--situations-root', type=Path, default=Path('/data/eai/situations'))
    export(parser.parse_args().situations_root)
