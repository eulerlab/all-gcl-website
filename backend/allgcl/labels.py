"""Functional group labels and colours.

Group names and the cluster -> group -> supergroup hierarchy are copied verbatim from the GCL
classifier (github.com/eulerlab/gcl_classifier, `gcl_classifier/labels.py`), which defines the
taxonomy used to annotate ALL-GCL (Baden et al. 2016, Nature 529:345).

Display supergroups follow the publication (Gonschorek et al. 2026, Sci Data, Fig. 3c/4):
'Off', 'On-Off', 'Fast On', 'Slow On', 'Uncertain RGCs', 'dACs'. The classifier splits the
uncertain RGCs further into 'Unc. ON' (G29-30) and 'Unc. SbC' (G31-32); both labels are kept.
"""
from __future__ import annotations

# (cluster_id, cluster_name, group_id, classifier_supergroup)  -- from gcl_classifier/labels.py
BADEN_CLUSTER_INFO = [
    (1, '1', 1, 'OFF'), (2, '2', 2, 'OFF'), (3, '3', 3, 'OFF'), (4, '4a', 4, 'OFF'), (5, '4b', 4, 'OFF'),
    (6, '5a', 5, 'OFF'), (7, '5b', 5, 'OFF'), (8, '5c', 5, 'OFF'), (9, '6', 6, 'OFF'), (10, '7', 7, 'OFF'),
    (11, '8a', 8, 'OFF'), (12, '8b', 8, 'OFF'), (13, '9', 9, 'OFF'), (14, '10', 10, 'ON-OFF'),
    (15, '11a', 11, 'ON-OFF'), (16, '11b', 11, 'ON-OFF'), (17, '12a', 12, 'ON-OFF'), (18, '12b', 12, 'ON-OFF'),
    (19, '13', 13, 'ON-OFF'), (20, '14', 14, 'ON-OFF'), (21, '15', 15, 'Fast ON'), (22, '16', 16, 'Fast ON'),
    (23, '17a', 17, 'Fast ON'), (24, '17b', 17, 'Fast ON'), (25, '17c', 17, 'Fast ON'), (26, '18a', 18, 'Fast ON'),
    (27, '18b', 18, 'Fast ON'), (28, '19', 19, 'Fast ON'), (29, '20', 20, 'Fast ON'), (30, '21', 21, 'Slow ON'),
    (31, '22a', 22, 'Slow ON'), (32, '22b', 22, 'Slow ON'), (33, '23', 23, 'Slow ON'), (34, '24', 24, 'Slow ON'),
    (35, '25', 25, 'Slow ON'), (36, '26', 26, 'Slow ON'), (37, '27', 27, 'Slow ON'), (38, '28a', 28, 'Slow ON'),
    (39, '28b', 28, 'Slow ON'), (40, '29', 29, 'Unc. ON'), (41, '30', 30, 'Unc. ON'), (42, '31a', 31, 'Unc. SbC'),
    (43, '31b', 31, 'Unc. SbC'), (44, '31c', 31, 'Unc. SbC'), (45, '31d', 31, 'Unc. SbC'), (46, '31e', 31, 'Unc. SbC'),
    (47, '32a', 32, 'Unc. SbC'), (48, '32b', 32, 'Unc. SbC'), (49, '32c', 32, 'Unc. SbC'), (50, '33', 33, 'dAC'),
    (51, '34a', 34, 'dAC'), (52, '34b', 34, 'dAC'), (53, '35a', 35, 'dAC'), (54, '35b', 35, 'dAC'), (55, '36', 36, 'dAC'),
    (56, '37a', 37, 'dAC'), (57, '37b', 37, 'dAC'), (58, '38a', 38, 'dAC'), (59, '38b', 38, 'dAC'), (60, '38c', 38, 'dAC'),
    (61, '39', 39, 'dAC'), (62, '40a', 40, 'dAC'), (63, '40b', 40, 'dAC'), (64, '41', 41, 'dAC'), (65, '42a', 42, 'dAC'),
    (66, '42b', 42, 'dAC'), (67, '42c', 42, 'dAC'), (68, '42d', 42, 'dAC'), (69, '42e', 42, 'dAC'), (70, '42f', 42, 'dAC'),
    (71, '43', 43, 'dAC'), (72, '44', 44, 'dAC'), (73, '45', 45, 'dAC'), (74, '46a', 46, 'dAC'), (75, '46b', 46, 'dAC'),
]

# From gcl_classifier/labels.py (BADEN_GROUP_ID_NAMES).
GROUP_NAMES = {
    1: 'Off local, OS', 2: 'Off DS', 3: 'Off step', 4: 'Off slow', 5: 'Off alpha sustained',
    6: '(On-)Off "JAM-B" mix', 7: 'Off sustained', 8: 'Off alpha transient', 9: 'Off "mini" alpha transient',
    10: 'On-Off local-edge "W3"', 11: 'On-Off local', 12: 'On-Off DS 1', 13: 'On-Off DS 2',
    14: '(On-)Off local, OS', 15: 'On step', 16: 'On DS transient', 17: 'On local transient, OS',
    18: 'On transient', 19: 'On alpha transient', 20: 'On high frequency', 21: 'On low frequency',
    22: 'On sustained', 23: 'On "mini" alpha', 24: 'On alpha sustained', 25: 'On DS sustained 1',
    26: 'On DS sustained 2', 27: 'On slow', 28: 'On contrast suppressed', 29: 'On DS sustained 3',
    30: 'On local sustained, OS', 31: 'Off suppressed 1', 32: 'Off suppressed 2', 33: 'Off',
    34: 'On high frequency sustained 1', 35: 'On high frequency transient', 36: 'On-Off high frequency',
    37: 'On high frequency sustained 2', 38: 'On sustained 1', 39: 'On sustained 2', 40: 'On sustained 3',
    41: 'On sustained 4', 42: 'On "starburst"', 43: 'On-Off local', 44: 'On step', 45: 'On local 1',
    46: 'On local 2',
}

# Display supergroups (publication) -> classifier supergroups and group ranges.
SUPERGROUPS = [
    dict(key='off', label='Off', classifier=['OFF'], groups=list(range(1, 10)), cls='RGC'),
    dict(key='onoff', label='On-Off', classifier=['ON-OFF'], groups=list(range(10, 15)), cls='RGC'),
    dict(key='faston', label='Fast On', classifier=['Fast ON'], groups=list(range(15, 21)), cls='RGC'),
    dict(key='slowon', label='Slow On', classifier=['Slow ON'], groups=list(range(21, 29)), cls='RGC'),
    dict(key='unc', label='Uncertain RGCs', classifier=['Unc. ON', 'Unc. SbC'], groups=list(range(29, 33)), cls='RGC'),
    dict(key='dac', label='dACs', classifier=['dAC'], groups=list(range(33, 47)), cls='dAC'),
]

# Colour families follow manuscript Fig. 3 (red / gold / green / blue / purple / grey), re-tuned for
# legibility on a white background. Within a supergroup, groups get evenly spaced shades.
SUPERGROUP_COLORS = {
    'off': ('#8c1d18', '#e0796c'),
    'onoff': ('#7a5a00', '#e3b53e'),
    'faston': ('#1b5e3a', '#6fbf8e'),
    'slowon': ('#163f8c', '#79a2e6'),
    'unc': ('#4c2a85', '#a88be0'),
    'dac': ('#3d4250', '#a4a9b6'),
}
SUPERGROUP_BASE = {'off': '#c0392b', 'onoff': '#c99a06', 'faston': '#2e8b57', 'slowon': '#2f62c4',
                   'unc': '#7b4fc9', 'dac': '#6b7280'}


def _mix(c1: str, c2: str, t: float) -> str:
    a = [int(c1[i:i + 2], 16) for i in (1, 3, 5)]
    b = [int(c2[i:i + 2], 16) for i in (1, 3, 5)]
    return '#' + ''.join(f'{round(x + (y - x) * t):02x}' for x, y in zip(a, b))


def group_supergroup_key(gid: int) -> str:
    for sg in SUPERGROUPS:
        if gid in sg['groups']:
            return sg['key']
    return 'unknown'


def group_colors() -> dict[int, str]:
    out = {}
    for sg in SUPERGROUPS:
        dark, light = SUPERGROUP_COLORS[sg['key']]
        n = len(sg['groups'])
        for i, g in enumerate(sg['groups']):
            out[g] = _mix(dark, light, i / max(n - 1, 1))
    return out


def classifier_supergroup(gid: int) -> str:
    for cid, cname, g, sg in BADEN_CLUSTER_INFO:
        if g == gid:
            return sg
    return 'Unknown'


def cluster_name(cid: int) -> str:
    for c, name, g, sg in BADEN_CLUSTER_INFO:
        if c == cid:
            return name
    return 'Unknown'


def label_payload() -> dict:
    colors = group_colors()
    groups = []
    for gid in range(1, 47):
        sgk = group_supergroup_key(gid)
        groups.append(dict(
            id=gid, name=GROUP_NAMES[gid], label=f'G{gid}', supergroup=sgk,
            classifier_supergroup=classifier_supergroup(gid), color=colors[gid],
            cls='dAC' if gid >= 33 else 'RGC',
            clusters=[c for c, _, g, _ in BADEN_CLUSTER_INFO if g == gid],
        ))
    supergroups = [dict(key=s['key'], label=s['label'], classifier=s['classifier'], groups=s['groups'],
                        cls=s['cls'], color=SUPERGROUP_BASE[s['key']]) for s in SUPERGROUPS]
    clusters = [dict(id=c, name=n, group=g, classifier_supergroup=sg) for c, n, g, sg in BADEN_CLUSTER_INFO]
    return dict(groups=groups, supergroups=supergroups, clusters=clusters)
