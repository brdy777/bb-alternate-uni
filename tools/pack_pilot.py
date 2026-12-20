"""Build the hosted Pilot reading package from the owner's January archive."""
import base64
import hashlib
import html
import json
import re
import shutil
import sqlite3
import subprocess
from contextlib import closing
from pathlib import Path

from pilot_transcript import ROOT, LOCAL, render

PHOTOS = dict(zip(['Walter White','Jesse Pinkman','Skyler White','Walter White Jr.',
                   'Hank Schrader','Marie Schrader','Steven Gomez','Krazy-8','Bogdan Wolynetz'],
                  ['BBWA_'+s+'.jpg' for s in ['Walter_White','Jesse_Pinkman','Skyler',
                   'Walter_White_Jr','Hank_Schrader','Marie','Gomez','Krazy8']]+['Bogdan.JPG']))
DECISIONS = {'Walter White Jr.':['001'], 'Hank Schrader':['002','003'],
             'Walter White':['002','005'], 'Krazy-8':['005'],'Patrick Kuby':['004']}


def clean(text):
    text = re.sub(r'\[\[(?:File|Image):.*?\]\](?:\]\])?', '', text, flags=re.I)
    text = re.sub(r'\{\{[^{}]*\}\}', '', text)
    text = re.sub(r'\[\[(?:[^\]|]*\|)?([^\]]+)\]\]', r'\1', text)
    return html.unescape(re.sub(r"<[^>]*>|'{2,}", '', text)).strip()


def scene_ranges(scenes, last_line):
    """Scenes with the same wikitext anchor share the same transcript interval."""
    anchors = [scene["line"] for scene in scenes]
    if anchors != sorted(anchors) or (anchors and (anchors[0] < 1 or anchors[-1] > last_line)):
        raise ValueError("Pilot scene anchors are out of range or out of order")
    starts = list(dict.fromkeys(anchors))
    ends = dict(zip(starts, [start - 1 for start in starts[1:]] + [last_line]))
    return {scene["id"]: [scene["line"], ends[scene["line"]]] for scene in scenes}


def build():
    with closing(sqlite3.connect((LOCAL/'breakingbad.sqlite3').as_uri()+'?mode=ro', uri=True)) as db:
        build_package(db)


def build_package(db):
    def page(title):
        return db.execute('SELECT revision_id,wikitext FROM pages WHERE title=? AND namespace=0',(title,)).fetchone() or (None,'')
    data=json.JSONDecoder().raw_decode((ROOT/'build/index.html').read_text(encoding='utf8').split('const DATA = ',1)[1])[0]
    inventory={}
    for ep in data['episodes']:
        name=ep['title']
        inventory[ep['id']]={'title':name, 'recap':ep['wiki_revision'],
            'transcript':page('Transcript: '+name)[0], 'subtitles':page(name+' subtitles')[0],
            'screenplay':None, 'hosted':ep['id']=='bb-s01e01'}
    if len(inventory) != 62 or not all(e['subtitles'] for e in inventory.values()):
        raise ValueError("Expected 62 archived episodes with subtitle revisions")
    pilot = next(ep for ep in data['episodes'] if ep['id'] == 'bb-s01e01')
    revision,raw=page('Transcript: Pilot')
    recap,summary=page('Pilot')
    if not (revision == pilot['transcript_revision'] == 196965
            and recap == pilot['wiki_revision'] == 198990):
        raise ValueError("Pilot transcript or recap does not match the pinned revision")
    markup=render(raw,revision,pilot['scenes'])
    lines=[dict(number=int(i),text=clean(t)) for i,t in re.findall(r'<p id="L(\d+)">(.*?)</p>',markup)]
    sections=re.split('===([^=]+)===',summary.split('==Summary==')[1].split('==Official Photos==')[0])
    acts={a:[clean(t) for t in b.splitlines() if clean(t)] for a,b in zip(sections[1::2],sections[2::2])}
    if len(acts) != 5:
        raise ValueError("Expected five acts in the pinned Pilot recap")
    inventory[pilot['id']]['ranges'] = scene_ranges(pilot['scenes'], lines[-1]['number'])
    manifests = sorted(LOCAL.glob('*images.txt'))
    archives = sorted(LOCAL.glob('*images*.7z'))
    if len(manifests) != 1 or not archives:
        raise ValueError("Expected one portrait manifest and at least one image archive in wiki/local")
    manifest={cols[0]:cols for cols in (line.split('\t') for line in manifests[0].read_text(encoding='utf8').splitlines())}
    windows_7z = Path('C:/Program Files/7-Zip/7z.exe')
    executable = shutil.which('7z') or shutil.which('7zz')
    if executable is None and windows_7z.is_file():
        executable = str(windows_7z)
    if executable is None:
        raise ValueError("Install 7-Zip and add 7z or 7zz to PATH")
    assets={}
    photos={}
    for character,name in PHOTOS.items():
        for path in archives:
            blob=subprocess.check_output([executable,'e','-so',str(path),'-r',name])
            if blob:
                break
        if not blob.startswith(b'\xff\xd8') or not blob.endswith(b'\xff\xd9'):
            raise ValueError(f"Missing or invalid JPEG in image archives: {name}")
        key=hashlib.sha256(blob).hexdigest()
        assets[key]=base64.b64encode(blob).decode()
        photos[character]=dict(file=name,sha256=key,credit=manifest[name][2],
            matches=hashlib.sha1(blob).hexdigest()==manifest[name][4],revision=page(character)[0])
    cast={re.sub('[^a-z0-9]+','-',c['character'].lower()).strip('-'):c['picks'] for c in data['casting']}
    package={'cast':cast,'revision':revision,'recap':recap,'lines':lines,'acts':acts,'photos':photos}
    if len(photos) != 9 or len(lines) <= 400:
        raise ValueError("Incomplete Pilot transcript or portrait package")
    target=ROOT/'hosted-room/worker/library.js'
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text('const library='+json.dumps(package,ensure_ascii=True)+';\nconst portraits='+json.dumps(assets)+';\n',encoding='utf8')
    (ROOT/'original/reference-index.json').write_text(json.dumps(dict(episodes=inventory,photos=photos,decisions=DECISIONS),indent=2)+'\n',encoding='utf8')
    print(len(lines),'lines',list(acts),len(photos),'photos',target.stat().st_size,'bytes')
    print('Manifest mismatches:',[n for n,p in photos.items() if not p['matches']])
    print('Unresolved wiki markup:',[t[:65] for a in acts.values() for t in a if '[[' in t or ']]' in t][:6])


if __name__=='__main__':
    build()
