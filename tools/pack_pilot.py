"""Build the hosted Pilot reading package from the owner's January archive."""
import base64
import hashlib
import html
import json
import re
import sqlite3
import subprocess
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


def build():
    db = sqlite3.connect((LOCAL/'breakingbad.sqlite3').as_uri()+'?mode=ro',uri=True)
    def page(title):
        return db.execute('SELECT revision_id,wikitext FROM pages WHERE title=? AND namespace=0',(title,)).fetchone() or (None,'')
    data=json.JSONDecoder().raw_decode((ROOT/'build/index.html').read_text(encoding='utf8').split('const DATA = ',1)[1])[0]
    inventory={}
    for ep in data['episodes']:
        name=ep['title']
        inventory[ep['id']]={'title':name, 'recap':ep['wiki_revision'],
            'transcript':page('Transcript: '+name)[0], 'subtitles':page(name+' subtitles')[0],
            'screenplay':None, 'hosted':ep['id']=='bb-s01e01'}
    assert len(inventory)==62 and all(e['subtitles'] for e in inventory.values())
    pilot=data['episodes'][0]
    revision,raw=page('Transcript: Pilot')
    recap,summary=page('Pilot')
    assert revision==pilot['transcript_revision']==196965 and recap==pilot['wiki_revision']==198990
    markup=render(raw,revision,pilot['scenes'])
    lines=[dict(number=int(i),text=clean(t)) for i,t in re.findall(r'<p id="L(\d+)">(.*?)</p>',markup)]
    sections=re.split('===([^=]+)===',summary.split('==Summary==')[1].split('==Official Photos==')[0])
    acts={a:[clean(t) for t in b.splitlines() if clean(t)] for a,b in zip(sections[1::2],sections[2::2])}
    assert len(acts)==5
    inventory[pilot['id']]['ranges']={scene['id']:[scene['line'],pilot['scenes'][i+1]['line']-1
        if i+1<len(pilot['scenes']) else lines[-1]['number']] for i,scene in enumerate(pilot['scenes'])}
    manifest={cols[0]:cols for cols in (line.split('\t') for line in next(LOCAL.glob('*images.txt')).read_text(encoding='utf8').splitlines())}
    assets={}
    photos={}
    for character,name in PHOTOS.items():
        for path in sorted(LOCAL.glob('*images*.7z')):
            blob=subprocess.check_output(['C:/Program Files/7-Zip/7z.exe','e','-so',str(path),'-r',name])
            if blob:
                break
        assert blob.startswith(b'\xff\xd8') and blob.endswith(b'\xff\xd9'),name
        key=hashlib.sha256(blob).hexdigest()
        assets[key]=base64.b64encode(blob).decode()
        photos[character]=dict(file=name,sha256=key,credit=manifest[name][2],
            matches=hashlib.sha1(blob).hexdigest()==manifest[name][4],revision=page(character)[0])
    cast={re.sub('[^a-z0-9]+','-',c['character'].lower()).strip('-'):c['picks'] for c in data['casting']}
    package={'cast':cast,'revision':revision,'recap':recap,'lines':lines,'acts':acts,'photos':photos}
    assert len(photos)==9 and len(lines)>400
    (ROOT/'original/reference-index.json').write_text(json.dumps(dict(episodes=inventory,photos=photos,decisions=DECISIONS),indent=2)+'\n',encoding='utf8')
    target=ROOT/'hosted-room/worker/library.js'
    target.write_text('const library='+json.dumps(package,ensure_ascii=True)+';\nconst portraits='+json.dumps(assets)+';\n',encoding='utf8')
    print(len(lines),'lines',list(acts),len(photos),'photos',target.stat().st_size,'bytes')
    print('Manifest mismatches:',[n for n,p in photos.items() if not p['matches']])
    print('Unresolved wiki markup:',[t[:65] for a in acts.values() for t in a if '[[' in t or ']]' in t][:6])


if __name__=='__main__':
    build()
