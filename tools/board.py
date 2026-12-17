"""Compile stable Pilot board IDs and explicit links to the original session passages."""
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def slug(s):
    return re.sub('[^a-z0-9]+','-',s.lower()).strip('-')[:48]


def build(data):
    records, passages, origins, outcomes = {}, {}, {}, {}
    for session in data['sessions']:
        path=session['rel_path']
        for raw in session['body'].splitlines():
            line=raw.strip()
            if not line or line.startswith(('#','- [ ]','**Writers in','**Episodes touched','---')):
                continue
            key=hashlib.sha256((path+'\n'+line).encode()).hexdigest()[:20]
            passages[key]=dict(path=path,text=line)

    def link(target,phrase,session='initial-casting'):
        hits=[key for key,row in passages.items() if session in row['path'] and phrase in row['text']]
        if len(hits)!=1:
            raise ValueError('Review changed session passage for '+target)
        origins[target]=hits[0]

    for name,phrase in {
        'walt-jr-swap':'silent actor swap:', 'garage-finale':'The Garage Finale:',
        'dr-phil-hank':'Three distinct Hank', 'howie-gloves':'Three distinct Hank',
        'kuby-magic-prop':"Kuby's fake magic:", 'seagal-gomez':"mumbling Gomez:",
        'cage-hector-bell':'The Salamanca Rule:', 'krazy-8-neck':'the bike lock:',
        'bogdan-eyebrows':'Instant consensus:',
    }.items():
        link('gag:'+name,phrase)
    link('lore:world:the-white-household','silent actor swap:')
    link('riff:riff-pilot-breakfast-switch','silent actor swap:')
    link('riff:riff-pilot-motivation','does he have cancer','pilot-episode')
    link('riff:riff-pilot-hank','instead of hank','pilot-episode')
    for g in data['gags']:
        key='gag:'+g['id']
        records[key]=dict(title=g['title'],body=g['core_bit'],characters=g['characters'],
                          gaps=g['gaps'],alternatives='',source=origins.get(key,''),
                          slots=['at:pilot-breakfast'] if key=='gag:walt-jr-swap' else [])
    for group in ['world','bible']:
        parts=re.split(r'^#{1,3} +(.+)$',data['lore'][group],flags=re.M)
        for title,body in zip(parts[1::2],parts[2::2]):
            if not body.strip():
                continue
            key='lore:'+group+':'+slug(title)
            if key in records:
                raise ValueError(key)
            records[key]=dict(title=title.replace('*',''),body=body.strip(),characters='',gaps='',
                              alternatives='',source=origins.get(key,''),slots=[])
    for c in data['casting']:
        key='cast:'+slug(c['character'])
        outcomes[key]=dict(title=c['character'],status=c['status'],href='#casting/'+key[5:])
        if c['character'] in ['Walter White','Jesse Pinkman','Skyler White','Walter White Jr.',
                              'Hank Schrader','Gustavo Fring','Marie Schrader']:
            link(key,'Core group-image lineup:')
    for d in data['decisions']:
        key='decision:'+d['id']
        outcomes[key]=dict(title=d['title'],status=d['status'],href='#decisions/'+d['id'])
        ref={'001':'walt-jr-swap','002':'garage-finale','003':'dr-phil-hank',
             '004':'kuby-magic-prop','005':'krazy-8-neck','006':'cage-hector-bell'}.get(d['id'][:3])
        if ref:
            origins[key]=origins['gag:'+ref]
    for sc in data['scripts']:
        key='script:'+slug(sc['rel_path'])
        outcomes[key]=dict(title=sc['title'],status='Draft',href='#scripts/'+key[7:])
        ref={'walt-jr-switch':'walt-jr-swap','garage-finale':'garage-finale'}.get(Path(sc['rel_path']).stem)
        if ref:
            origins[key]=origins['gag:'+ref]
    pilot=next(e for e in data['episodes'] if e['id']=='bb-s01e01')
    slots={'episode':'Pilot · Entire episode'}
    for scene in pilot['scenes']:
        act=scene['act']
        slots['act:'+slug(act)]=act+' · Entire act'
        for mode,label in [('before','Before'),('at','In'),('after','After')]:
            slots[mode+':'+scene['id']]=f"{act} · {label} {scene['title']}"
        for r in scene['riffs']:
            outcomes['riff:'+r['id']]=dict(title=r['title'],status=r['status'],href='#episode/bb-s01e01/'+scene['id'])
    return dict(records=records,passages=passages,slots=slots,origins=origins,outcomes=outcomes)


if __name__=='__main__':
    data=json.JSONDecoder().raw_decode((ROOT/'build/index.html').read_text(encoding='utf8').split('const DATA = ',1)[1])[0]
    board=build(data)
    print('Board inventory', {k:len(v) for k,v in board.items()})
    print('Field limits', {k:max(len(r[k]) for r in board['records'].values()) for k in ('title','body','characters','gaps')})
    (ROOT/'hosted-room/worker/board.js').write_text('const boardSeed='+json.dumps(board)+';\n',encoding='utf8')
