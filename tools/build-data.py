"""Builds js/data.js and import.json (what you own) for Dex Binder.

Usage:
  python3 tools/build-data.py <Pokedex_Binder_Checklist.xlsx> <Pokedex_Hardest_To_Find.xlsx> <pokeapi-csv-dir> <out-dir>

Inputs
  Checklist workbook, "Base Only" tab: Dex #, Pokémon, In Binder?, Card Set / Notes (Sword & Shield era onward).
  Checklist workbook, "Binder Checklist" tab: only used so slot ids stay the same as earlier versions.
  Hardest-to-find workbook, "Hardest To Find" tab: Rank, Dex #, Pokémon, Difficulty, Card Sets (by era),
    Full Art / Illustration Card?, Full Art / Illustration Cards. Download the Google Sheet as .xlsx.
  PokeAPI CSVs (https://github.com/PokeAPI/pokeapi/tree/master/data/v2/csv):
    types.csv, pokemon_types.csv, pokemon_species.csv, pokemon_species_names.csv
"""
import openpyxl, csv, json, re, collections, datetime, sys

xlsx, hardx, D, OUT = sys.argv[1], sys.argv[2], sys.argv[3].rstrip('/') + '/', sys.argv[4].rstrip('/') + '/'
dexnum = lambda v: int(re.sub(r'\D', '', str(v).split('.')[0]))
def slug(s): return re.sub(r'[^a-z0-9]+', '-', s.lower().replace('é', 'e').replace('♀', 'f').replace('♂', 'm')).strip('-')

wb = openpyxl.load_workbook(xlsx, data_only=True)
base = [r for r in wb['Base Only'].iter_rows(min_row=2, values_only=True) if r[0] is not None]
binder = [r for r in wb['Binder Checklist'].iter_rows(min_row=2, values_only=True) if r[0] is not None]
old_id = {dexnum(r[1]): f"{dexnum(r[1])}-{slug(str(r[2]).strip())}" for r in binder if r[3] == 'Base'}

hw = openpyxl.load_workbook(hardx, data_only=True)
hard = {dexnum(r[1]): r for r in hw['Hardest To Find'].iter_rows(min_row=2, values_only=True) if r[0] is not None}

tname = {r['id']: r['identifier'] for r in csv.DictReader(open(D + 'types.csv', encoding='utf-8'))}
ptypes = collections.defaultdict(list)
for r in csv.DictReader(open(D + 'pokemon_types.csv', encoding='utf-8')):
    pid = int(r['pokemon_id'])
    if pid <= 1025: ptypes[pid].append((int(r['slot']), tname[r['type_id']]))
gen = {int(r['id']): int(r['generation_id']) for r in csv.DictReader(open(D + 'pokemon_species.csv', encoding='utf-8'))}
eng = {int(r['pokemon_species_id']): r['name'] for r in csv.DictReader(open(D + 'pokemon_species_names.csv', encoding='utf-8')) if r['local_language_id'] == '9'}

# Eras, oldest first. Set order inside an era comes from the order sets are listed per Pokémon (oldest → newest).
ERAS = [('WIZARDS OF THE COAST', 'Wizards of the Coast'), ('EX ', 'EX'), ('DIAMOND & PEARL', 'Diamond & Pearl / Platinum'),
        ('HEARTGOLD', 'HeartGold & SoulSilver'), ('BLACK & WHITE', 'Black & White'), ('XY', 'XY'), ('SUN & MOON', 'Sun & Moon'),
        ('SWORD & SHIELD', 'Sword & Shield'), ('SCARLET & VIOLET', 'Scarlet & Violet'), ('MEGA EVOLUTION', 'Mega Evolution')]
def era_of(line):
    for i, (k, _) in enumerate(ERAS):
        if line.upper().startswith(k.strip()) and (k != 'EX ' or line.upper().startswith('EX (')): return i
    return None
def parse(text):
    out, era = [], None
    for line in str(text or '').split('\n'):
        line = line.strip()
        if not line: continue
        if line.startswith('•'): out.append((era, line[1:].strip()))
        else:
            e = era_of(line)
            if e is not None: era = e
    return out

setera, edges, pos, dexsets_raw, full = {}, collections.defaultdict(set), collections.defaultdict(list), {}, set()
for r in base:
    d = dexnum(r[0])
    if d in hard: lst = parse(hard[d][4]); full.add(d)      # every era, from the hardest-to-find sheet
    else: lst = parse(r[3])                                    # Sword & Shield onward, from your checklist notes
    dexsets_raw[d] = lst
    by = collections.defaultdict(list)
    for e, s in lst:
        if e is None: continue
        setera.setdefault(s, e); by[e].append(s)
    for e, l in by.items():
        for i, s in enumerate(l): pos[s].append(i / (len(l) - 1) if len(l) > 1 else 0.5)
        for a, b in zip(l, l[1:]): edges[a].add(b)
avg = lambda s: sum(pos[s]) / len(pos[s])
order = []
for ei in range(len(ERAS)):
    ss = [s for s in setera if setera[s] == ei]
    indeg = {s: 0 for s in ss}
    for a in ss:
        for b in edges[a]:
            if b in indeg: indeg[b] += 1
    avail = sorted([s for s in ss if indeg[s] == 0], key=avg); out = []
    while avail:
        s = avail.pop(0); out.append(s)
        for b in edges[s]:
            if b in indeg:
                indeg[b] -= 1
                if indeg[b] == 0: avail.append(b)
        avail.sort(key=avg)
    if len(out) != len(ss): out = sorted(ss, key=avg)
    order += [(s, ei) for s in out]
sidx = {s: i for i, (s, e) in enumerate(order)}

TIERS = ['1 - Single set', '2 - Two sets', '3 sets', '4-5 sets', '6-9 sets', '10+ sets']
slots, diff, art = [], {}, {}
for r in base:
    d = dexnum(r[0]); name = str(r[1]).strip()
    slots.append([old_id.get(d, f"{d}-{slug(name)}"), d, name])
    if d in hard:
        h = hard[d]
        diff[d] = [int(float(h[0])), TIERS.index(str(h[3]).strip()) + 1]
        cards = [re.sub(r'^•\s*', '', x).strip() for x in str(h[6] or '').split('\n') if x.strip() and x.strip() != '—']
        if cards: art[d] = cards
assert [s[1] for s in slots] == list(range(1, 1026)), 'Base Only should list #1 to #1025 in order'

data = {
    'slots': slots,
    'eras': [e[1] for e in ERAS],
    'sets': [[s, e] for s, e in order],
    'dexSets': {d: sorted({sidx[s] for e, s in lst if s in sidx}) for d, lst in dexsets_raw.items() if lst},
    'allEras': sorted(full),
    'diff': diff,
    'art': art,
    'info': {d: [gen[d], [x[1] for x in sorted(ptypes[d])]] for d in range(1, 1026)},
    'source': 'Pokedex_Binder_Checklist.xlsx (Base Only) + Pokedex_Hardest_To_Find_Missing_All_Sets, ' + datetime.date.today().isoformat()
}
js = ('// Generated by tools/build-data.py. Do not edit by hand.\n'
      '// slots: [id, dex, name] in Dex order (your Base Only tab).\n'
      '// diff: dex -> [rank in the hardest-to-find sheet, tier 1-6]. Tier 1 = one set ... 6 = 10+ sets.\n'
      '// dexSets: dex -> indexes into sets. Every era for Pokémon in the hardest-to-find sheet (allEras), Sword & Shield onward otherwise.\n'
      '// art: dex -> full art / illustration cards.  info: dex -> [generation, types].\n')
js += 'export const DATA = ' + json.dumps(data, separators=(',', ':'), ensure_ascii=False) + ';\n'
open(OUT + 'data.js', 'w', encoding='utf-8', newline='\n').write(js)

cards = {}
for r, s in zip(base, slots):
    if r[2]: cards[s[0]] = {'o': 1}
json.dump({'app': 'Dex Binder', 'kind': 'dex-binder-backup', 'v': 2, 'exported': datetime.date.today().isoformat(),
           'source': 'Pokedex_Binder_Checklist.xlsx (Base Only)', 'cards': cards}, open(OUT + 'import.json', 'w', encoding='utf-8'), ensure_ascii=False)
print('slots', len(slots), '| owned', len(cards), '| rated', len(diff), '| sets', len(order), '| art', len(art), '| data.js KB', len(js.encode()) // 1024)
print('name check:', [(d, n, eng[d]) for _, d, n in slots if eng[d].replace('’', "'").lower() not in n.replace('’', "'").lower()][:10] or 'ok')
